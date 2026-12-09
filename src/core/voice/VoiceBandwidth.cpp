// SPDX-License-Identifier: GPL-3.0-or-later
#include "voice/VoiceBandwidth.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <utility>

#include "config/Thresholds.h"
#include "level/Dsp.h"
#include "voice/VoiceBandwidthDetail.h"

namespace miciri::core
{
namespace voice
{
double integrateBand(const std::vector<double>& density, double binHz, double loHz, double hiHz)
{
    double sum = 0.0;
    for (std::size_t k = 0; k < density.size(); ++k)
    {
        const double index = static_cast<double>(k);
        const double left = (index - 0.5) * binHz;
        const double right = (index + 0.5) * binHz;
        if (left >= hiHz)
            break;
        const double overlap = std::clamp(std::min(right, hiHz) - std::max(left, loHz), 0.0, binHz);
        if (overlap > 0.0)
            sum += density[k] * binHz * (overlap / binHz);
    }
    return sum;
}

int countSibilantFrames(const std::vector<bool>& on, std::size_t minFrames, std::size_t gapFrames)
{
    int count = 0;
    std::size_t first = on.size();
    std::size_t last = on.size();
    for (std::size_t i = 0; i < on.size(); ++i)
    {
        if (!on[i])
            continue;
        if (first == on.size() || i - last > gapFrames + 1)
        {
            if (first != on.size() && last - first + 1 >= minFrames)
                count += static_cast<int>(last - first + 1);
            first = i;
        }
        last = i;
    }
    if (first != on.size() && last - first + 1 >= minFrames)
        count += static_cast<int>(last - first + 1);
    return count;
}

CleanRunResult findCleanRuns(const std::vector<bool>& cand, std::size_t minFrames, std::size_t maxGapFrames)
{
    CleanRunResult out;
    out.mask.assign(cand.size(), false);
    std::size_t first = cand.size();
    std::size_t last = cand.size();
    const auto flush = [&]() {
        if (first == cand.size())
            return;
        const std::size_t len = last - first + 1;
        out.maxRunFrames = std::max(out.maxRunFrames, len);
        if (len >= minFrames)
        {
            for (std::size_t k = first; k <= last; ++k)
                out.mask[k] = true;
            out.cleanFrames += len;
        }
    };
    for (std::size_t i = 0; i < cand.size(); ++i)
    {
        if (!cand[i])
            continue;
        if (first == cand.size() || i - last > maxGapFrames + 1)
        {
            flush();
            first = i;
        }
        last = i;
    }
    flush();
    return out;
}
} // namespace voice

namespace
{
namespace b = thr::voice_bandwidth;

static_assert(b::spectrum_nominal_hz.size() == kVoiceSpectrumBands);

constexpr std::size_t spectrumBandIndex(double nominalHz)
{
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
        if (kVoiceSpectrumHz[i] == nominalHz)
            return i;
    return kVoiceSpectrumBands;
}

// 30 段 1/3 倍频程表（k = -16..13）里的关键频段索引；参考段与平稳门频段由 thresholds.json 推出。
constexpr std::size_t kBand200 = spectrumBandIndex(b::spectrum_ref_band_hz[0]);
constexpr std::size_t kBand1000 = spectrumBandIndex(b::spectrum_ref_band_hz[1]);
constexpr std::size_t kBand2500 = 20;
constexpr std::size_t kBand3150 = 21;
constexpr std::size_t kBand4000 = 22;
constexpr std::size_t kBand6300 = 24;
constexpr std::size_t kBand12500 = 27;
constexpr std::size_t kBand16k = 28;
constexpr std::size_t kBandIqrFirst = spectrumBandIndex(b::pause_guard_iqr_band_hz[0]);
constexpr std::size_t kBandIqrLast = spectrumBandIndex(b::pause_guard_iqr_band_hz[1]);
constexpr std::size_t kIqrBands = kBandIqrLast - kBandIqrFirst + 1;
static_assert(kBand200 < kVoiceSpectrumBands && kBand1000 < kVoiceSpectrumBands && kBand200 <= kBand1000);
static_assert(kBandIqrFirst < kVoiceSpectrumBands && kBandIqrLast < kVoiceSpectrumBands &&
              kBandIqrFirst <= kBandIqrLast);
// 步骤 3c、步骤 7 否决用到的频段索引，由 thresholds.json 推出。
constexpr std::size_t kBandEdgeDeadFirst = spectrumBandIndex(b::edge_dead_start_hz[0]);
constexpr std::size_t kBandEdgeDeadLast = spectrumBandIndex(b::edge_dead_start_hz[1]);
constexpr std::size_t kBandEdgeMidFirst = spectrumBandIndex(b::edge_mid_band_hz[0]);
constexpr std::size_t kBandEdgeMidLast = spectrumBandIndex(b::edge_mid_band_hz[1]);
constexpr std::size_t kBandOkVetoFirst = spectrumBandIndex(b::ok_veto_min_hz);
// 死带起点往下要看两段活带，所以起点至少是第 3 段
static_assert(kBandEdgeDeadFirst >= 3 && kBandEdgeDeadFirst <= kBandEdgeDeadLast &&
              kBandEdgeDeadLast < kVoiceSpectrumBands);
static_assert(kBandEdgeMidFirst <= kBandEdgeMidLast && kBandEdgeMidLast < kVoiceSpectrumBands);
static_assert(kBandOkVetoFirst < kVoiceSpectrumBands);
constexpr std::size_t kFitBands = kBand16k - kBand1000 + 1; // 1.0–16 kHz 共 13 段
constexpr std::size_t kFitMidFirst = 2; // 相对 1 kHz：1.6 kHz
constexpr std::size_t kFitMidLast = 5; // 相对 1 kHz：3.15 kHz

// 28 段 1/12 倍频程表（4–19 kHz，k = 24..51）的栅格结构
constexpr std::size_t kTopBands = 28;
constexpr int kTopFirstExp = 24;
constexpr double kTopBandsPerDecade = 40.0;

struct FrameBands
{
    double wide;
    double high;
    double low;
    double mid;
};

double db(double power)
{
    return 10.0 * std::log10(std::max(power, b::db_floor_power));
}

std::size_t framesForMs(double ms, double sampleRate)
{
    // 毫秒折成帧数，四舍五入。先乘后除：48 kHz 下 40 ms 恰为 7.5 帧，经 hop 毫秒数再除会因舍入落到 7.4999…
    return static_cast<std::size_t>(std::floor(ms * sampleRate / (b::hop * 1000.0) + 0.5));
}

double median3(double x, double y, double z)
{
    return std::max(std::min(x, y), std::min(std::max(x, y), z));
}

double stdDev(const std::vector<double>& values)
{
    if (values.empty())
        return std::numeric_limits<double>::quiet_NaN();
    double sum = 0.0;
    for (double v : values)
        sum += v;
    const double mean = sum / static_cast<double>(values.size());
    double var = 0.0;
    for (double v : values)
    {
        const double d = v - mean;
        var += d * d;
    }
    return std::sqrt(var / static_cast<double>(values.size()));
}

} // namespace

namespace voice
{
bool hasNonFiniteSamples(const std::vector<double>& samples)
{
    return std::any_of(samples.begin(), samples.end(), [](double x) { return !std::isfinite(x); });
}

CleanRunResult findBandwidthCleanRuns(const std::vector<double>& wideDb, std::size_t minFrames)
{
    const double floor = dsp::percentile(wideDb, b::pause_guard_floor_pct) + b::pause_guard_floor_margin_db;
    std::vector<bool> candidates(wideDb.size());
    for (std::size_t t = 0; t < wideDb.size(); ++t)
        candidates[t] = wideDb[t] <= floor;
    const auto maxGapFrames = static_cast<std::size_t>(std::llround(b::pause_guard_max_gap_frames));
    return findCleanRuns(candidates, minFrames, maxGapFrames);
}

double interquartileRange(std::vector<double> values)
{
    if (values.empty())
        return std::numeric_limits<double>::quiet_NaN();
    std::sort(values.begin(), values.end());
    const auto atPct = [&values](double pct) {
        const double pos = pct / 100.0 * static_cast<double>(values.size() - 1);
        const auto lo = static_cast<std::size_t>(std::floor(pos));
        const std::size_t hi = std::min(lo + 1, values.size() - 1);
        return values[lo] + (values[hi] - values[lo]) * (pos - static_cast<double>(lo));
    };
    return atPct(75.0) - atPct(25.0);
}

void evaluatePauseGuard(PauseGuardDiagnostics& pg, const std::vector<double>& wideDb, std::vector<double> bandIqrs,
                        double voicePower, double totalPower, double vshareMaxDb)
{
    pg.wdbStdDb = stdDev(wideDb);
    pg.bandIqrDb = dsp::median(std::move(bandIqrs));
    pg.vshare4kDb = db(voicePower / std::max(totalPower, b::db_floor_power));
    pg.passed = pg.cleanFrames >= pg.minFrames && pg.wdbStdDb <= b::pause_guard_wdb_std_max_db &&
                pg.bandIqrDb <= b::pause_guard_band_iqr_max_db && pg.vshare4kDb <= vshareMaxDb;
}
} // namespace voice

namespace
{
bool solve3x3(std::array<std::array<double, 3>, 3> a, std::array<double, 3> rhs, std::array<double, 3>& out)
{
    for (std::size_t col = 0; col < 3; ++col)
    {
        std::size_t pivot = col;
        for (std::size_t row = col + 1; row < 3; ++row)
            if (std::fabs(a[row][col]) > std::fabs(a[pivot][col]))
                pivot = row;
        if (std::fabs(a[pivot][col]) <= 1e-12)
            return false;
        std::swap(a[col], a[pivot]);
        std::swap(rhs[col], rhs[pivot]);
        for (std::size_t row = col + 1; row < 3; ++row)
        {
            const double factor = a[row][col] / a[col][col];
            for (std::size_t k = col; k < 3; ++k)
                a[row][k] -= factor * a[col][k];
            rhs[row] -= factor * rhs[col];
        }
    }
    for (int row = 2; row >= 0; --row)
    {
        const auto r = static_cast<std::size_t>(row);
        double sum = rhs[r];
        for (std::size_t k = r + 1; k < 3; ++k)
            sum -= a[r][k] * out[k];
        out[r] = sum / a[r][r];
        if (!std::isfinite(out[r]))
            return false;
    }
    return true;
}

double detectPathCutoff(double wideQuietDb, const std::array<double, kFitBands>& nP50,
                        const std::array<double, kVoiceSpectrumBands>& speechDb,
                        const std::array<double, kVoiceSpectrumBands>& fEx)
{
    // 底噪接近数字零时不靠底噪判截断，避免量化地板造成误报。
    if (wideQuietDb <= b::cutoff_noise_wide_min_dbfs)
        return 0.0;
    std::vector<double> midNoise;
    midNoise.reserve(kFitMidLast - kFitMidFirst + 1);
    for (std::size_t j = kFitMidFirst; j <= kFitMidLast; ++j)
        midNoise.push_back(nP50[j]);
    if (dsp::median(std::move(midNoise)) <= b::cutoff_noise_mid_min_dbfs)
        return 0.0;

    // 1.0–16 kHz 内部 11 段做 3 点中值去尖峰，削弱窄带干扰峰对折线拟合的影响。
    std::array<double, kFitBands> m = nP50;
    for (std::size_t j = 1; j + 1 < kFitBands; ++j)
        m[j] = median3(nP50[j - 1], nP50[j], nP50[j + 1]);

    // 高端掉进平的量化地板时，从 16 kHz 往低频裁掉平坦底，避免把滚降斜率拉平。
    double maxLow = m[0];
    for (std::size_t j = 1; j + 1 < kFitBands; ++j)
        maxLow = std::max(maxLow, m[j]);
    const auto minLeft = static_cast<std::size_t>(b::cutoff_fit_min_left_points);
    const auto minRight = static_cast<std::size_t>(b::cutoff_fit_min_right_points);
    const std::size_t minJ = minLeft + minRight;
    std::size_t jBot = kFitBands - 1;
    if (maxLow - m.back() >= b::cutoff_trim_drop_min_db)
    {
        for (std::size_t j = kFitBands - 1; j >= minJ; --j)
        {
            if (m[j - 1] - m.back() < b::cutoff_trim_floor_span_db && m[j - 1] - m[j] < b::cutoff_trim_step_max_db)
                jBot = j - 1;
            else
                break;
        }
    }

    std::array<double, kFitBands> x{};
    for (std::size_t j = 0; j < kFitBands; ++j)
        x[j] = std::log2(fEx[kBand1000 + j] / 1000.0);

    struct Fit
    {
        bool found = false;
        double rss = std::numeric_limits<double>::infinity();
        double a = 0.0;
        double sL = 0.0;
        double sR = 0.0;
        double xc = 0.0;
        double fcHinge = 0.0;
    } best;

    const int hingeCount = static_cast<int>(b::cutoff_hinge_count);
    for (int idx = 1; idx <= hingeCount; ++idx)
    {
        const double fcHinge =
            b::cutoff_hinge_base_hz * std::pow(2.0, static_cast<double>(idx) / b::cutoff_hinge_steps_per_oct);
        const double xc = std::log2(fcHinge / 1000.0);
        std::size_t nLeft = 0;
        std::size_t nRight = 0;
        std::array<std::array<double, 3>, 3> g{};
        std::array<double, 3> rhs{};
        for (std::size_t j = 0; j <= jBot; ++j)
        {
            const double dx = x[j] - xc;
            if (dx <= 0.0)
                ++nLeft;
            else
                ++nRight;
            const std::array<double, 3> phi{1.0, std::min(dx, 0.0), std::max(dx, 0.0)};
            for (std::size_t r = 0; r < 3; ++r)
            {
                rhs[r] += phi[r] * m[j];
                for (std::size_t c = 0; c < 3; ++c)
                    g[r][c] += phi[r] * phi[c];
            }
        }
        if (nLeft < minLeft || nRight < minRight)
            continue;
        std::array<double, 3> theta{};
        if (!solve3x3(g, rhs, theta))
            continue;
        const double a = theta[0];
        const double sL = theta[1];
        const double sR = theta[2];
        if (std::fabs(sL) > b::cutoff_fit_left_slope_max_db_oct || !(sR < sL))
            continue;
        double rss = 0.0;
        for (std::size_t j = 0; j <= jBot; ++j)
        {
            const double dx = x[j] - xc;
            const double pred = a + sL * std::min(dx, 0.0) + sR * std::max(dx, 0.0);
            const double err = m[j] - pred;
            rss += err * err;
        }
        if (rss < best.rss)
            best = {true, rss, a, sL, sR, xc, fcHinge};
    }
    if (!best.found)
        return 0.0;

    std::array<double, kFitBands> att{};
    for (std::size_t j = 0; j < kFitBands; ++j)
        att[j] = best.a + best.sL * (x[j] - best.xc) - m[j];

    double cutoffHz = best.fcHinge;
    for (std::size_t j = 1; j < kFitBands; ++j)
    {
        if (fEx[kBand1000 + j] >= b::cutoff_search_hinge_frac * best.fcHinge && att[j - 1] < b::cutoff_attenuation_db &&
            att[j] >= b::cutoff_attenuation_db)
        {
            const double frac = (b::cutoff_attenuation_db - att[j - 1]) / (att[j] - att[j - 1]);
            cutoffHz = 1000.0 * std::pow(2.0, x[j - 1] + frac * (x[j] - x[j - 1]));
            break;
        }
    }

    double speechRefMax = speechDb[kBand200];
    for (std::size_t i = kBand200 + 1; i <= kBand2500; ++i)
        speechRefMax = std::max(speechRefMax, speechDb[i]);
    const bool triggered =
        att.back() >= b::cutoff_att_16k_min_db && (best.sL - best.sR) >= b::cutoff_slope_diff_min_db_oct &&
        (-best.sR) >= b::cutoff_right_slope_min_db_oct && (best.a - m.back()) >= b::cutoff_hinge_drop_min_db &&
        best.fcHinge <= b::cutoff_hinge_max_hz && cutoffHz < b::cutoff_detect_max_hz &&
        (speechDb[kBand16k] - speechRefMax) <= b::cutoff_speech_16k_max_db;
    return triggered ? cutoffHz : 0.0;
}

double speechRefDb(const std::array<double, kVoiceSpectrumBands>& speechDb)
{
    double sRef = speechDb[kBand200];
    for (std::size_t i = kBand200 + 1; i <= kBand1000; ++i)
        sRef = std::max(sRef, speechDb[i]);
    return sRef;
}

double medianSlice(const std::array<double, kTopBands>& a, std::size_t first, std::size_t last)
{
    return dsp::median(std::vector<double>(a.begin() + static_cast<std::ptrdiff_t>(first),
                                           a.begin() + static_cast<std::ptrdiff_t>(last + 1)));
}

struct HingeFit
{
    bool found = false;
    double rss = std::numeric_limits<double>::infinity();
    double a = 0.0;
    double sL = 0.0;
    double sR = 0.0;
    double xc = 0.0;
    double fcHinge = 0.0;
};

// 在 1/12 倍频程网格 [0..jBot] 上遍历候选拐点，解连续两段折线的 3×3 最小二乘。
HingeFit fitTopCutHinge(const std::array<double, kTopBands>& y, const std::array<double, kTopBands>& x,
                        const std::array<double, kTopBands>& fEx, std::size_t jBot, std::size_t hFirst,
                        std::size_t hLast, std::size_t minLeft, std::size_t minRight, double minSL, double maxSL)
{
    HingeFit best;
    for (std::size_t h = hFirst; h <= hLast; ++h)
    {
        const double xc = x[h];
        std::size_t nLeft = 0;
        std::size_t nRight = 0;
        std::array<std::array<double, 3>, 3> g{};
        std::array<double, 3> rhs{};
        for (std::size_t j = 0; j <= jBot; ++j)
        {
            const double dx = x[j] - xc;
            if (dx <= 0.0)
                ++nLeft;
            else
                ++nRight;
            const std::array<double, 3> phi{1.0, std::min(dx, 0.0), std::max(dx, 0.0)};
            for (std::size_t r = 0; r < 3; ++r)
            {
                rhs[r] += phi[r] * y[j];
                for (std::size_t c = 0; c < 3; ++c)
                    g[r][c] += phi[r] * phi[c];
            }
        }
        if (nLeft < minLeft || nRight < minRight)
            continue;
        std::array<double, 3> theta{};
        if (!solve3x3(g, rhs, theta))
            continue;
        const double a = theta[0];
        const double sL = theta[1];
        const double sR = theta[2];
        if (sL < minSL || sL > maxSL || !(sR < sL))
            continue;
        double rss = 0.0;
        for (std::size_t j = 0; j <= jBot; ++j)
        {
            const double dx = x[j] - xc;
            const double err = y[j] - (a + sL * std::min(dx, 0.0) + sR * std::max(dx, 0.0));
            rss += err * err;
        }
        if (rss < best.rss)
            best = {true, rss, a, sL, sR, xc, fEx[h]};
    }
    return best;
}

double findAttCrossingHz(const std::array<double, kTopBands>& att, const std::array<double, kTopBands>& x,
                         const std::array<double, kTopBands>& fEx, std::size_t lastIdx, double minHz, double targetDb)
{
    for (std::size_t j = 1; j <= lastIdx; ++j)
    {
        if (fEx[j] >= minHz && att[j - 1] < targetDb && att[j] >= targetDb)
        {
            const double frac = (targetDb - att[j - 1]) / (att[j] - att[j - 1]);
            return 1000.0 * std::pow(2.0, x[j - 1] + frac * (x[j] - x[j - 1]));
        }
    }
    return 0.0;
}

struct NoiseCliff12
{
    bool aa16Flag = false;
    double cutoffHz = 0.0;
};

// 1/12 倍频程底噪高段悬崖检测：10–15.75 kHz 归步骤 3b 路径异常，≥15.75 kHz 置抗混叠屏蔽标志。
NoiseCliff12 detectNoiseCliff12(double wideQuietDb, const std::array<double, kTopBands>& n12P50,
                                const std::array<double, kTopBands>& s12, const std::array<double, kTopBands>& x12,
                                const std::array<double, kTopBands>& fEx12, double sRef)
{
    const std::size_t noiseMidLast = voice::topBandIndex(b::topcut_noise_mid_max_hz);
    if (wideQuietDb <= b::cutoff_noise_wide_min_dbfs ||
        medianSlice(n12P50, 0, noiseMidLast) <= b::cutoff_noise_mid_min_dbfs)
        return {};

    // 内部 26 段 3 点中值去尖峰，削弱窄带干扰峰对高段悬崖折线的影响。
    std::array<double, kTopBands> mn = n12P50;
    for (std::size_t j = 1; j + 1 < kTopBands; ++j)
        mn[j] = median3(n12P50[j - 1], n12P50[j], n12P50[j + 1]);

    const std::size_t lowLast = voice::topBandIndex(b::topcut_low_max_hz);
    const std::size_t noiseTrimMin = voice::topBandIndex(b::topcut_noise_trim_min_hz);
    double maxLow = mn[0];
    for (std::size_t j = 1; j <= lowLast; ++j)
        maxLow = std::max(maxLow, mn[j]);
    std::size_t jBot = kTopBands - 1;
    if (maxLow - mn.back() >= b::cutoff_trim_drop_min_db)
    {
        for (std::size_t j = kTopBands - 1; j > noiseTrimMin; --j)
        {
            if (mn[j - 1] - mn.back() < b::cutoff_trim_floor_span_db &&
                mn[j - 1] - mn[j] < b::topcut_noise_trim_step_max_db)
                jBot = j - 1;
            else
                break;
        }
    }

    const HingeFit best = fitTopCutHinge(mn, x12, fEx12, jBot, voice::topBandIndex(b::topcut_hinge_search_min_hz),
                                         voice::topBandIndex(b::topcut_noise_hinge_search_max_hz),
                                         static_cast<std::size_t>(b::topcut_fit_min_left_points),
                                         static_cast<std::size_t>(b::topcut_noise_fit_min_right_points),
                                         -b::cutoff_fit_left_slope_max_db_oct, b::cutoff_fit_left_slope_max_db_oct);
    if (!best.found)
        return {};

    std::array<double, kTopBands> att{};
    for (std::size_t j = 0; j < kTopBands; ++j)
        att[j] = best.a + best.sL * (x12[j] - best.xc) - mn[j];

    const double fc6 =
        findAttCrossingHz(att, x12, fEx12, kTopBands - 1, b::topcut_noise_search_hinge_frac * best.fcHinge,
                          b::topcut_noise_attenuation_db);
    const double speechTopRel =
        medianSlice(s12, voice::topBandIndex(b::topcut_noise_speech_top_min_hz), kTopBands - 1) - sRef;
    const bool cliff =
        att.back() >= b::topcut_noise_att_top_min_db && (best.sL - best.sR) >= b::topcut_noise_slope_diff_min_db_oct &&
        (-best.sR) >= b::topcut_noise_right_slope_min_db_oct && (best.a - mn.back()) >= b::cutoff_hinge_drop_min_db &&
        speechTopRel <= b::topcut_noise_speech_top_max_db;
    if (!cliff)
        return {};
    if (fc6 >= b::topcut_noise_aa_min_hz)
        return {true, 0.0};
    if (fc6 >= b::cutoff_lacking_below_hz)
        return {false, fc6};
    return {};
}

struct NoiseConfirm12
{
    double speechTopRelDb = std::numeric_limits<double>::quiet_NaN();
    double speechTopDropDb = std::numeric_limits<double>::quiet_NaN();
    double topSnrDb = std::numeric_limits<double>::quiet_NaN();
    bool confirmed = false;
};

// 步骤 3b 人声顶端确认：高底噪且底噪自身在高频下滑时，需由 17.8–18.8 kHz 人声明显衰减或贴近底噪来印证截断。
NoiseConfirm12 confirmNoiseTopCut12(const std::array<double, kTopBands>& s12,
                                    const std::array<double, kTopBands>& noise12, double sRef)
{
    const std::size_t topFirst = voice::topBandIndex(b::topcut_noise_speech_top_min_hz);
    const std::size_t leftLast = voice::topBandIndex(b::topcut_speech_left_snr_max_hz);
    const double speechTop = medianSlice(s12, topFirst, kTopBands - 1);
    const double speechTopRel = speechTop - sRef;
    const double speechTopDrop = medianSlice(s12, 0, leftLast) - speechTop;
    const double topSnrDb = speechTop - medianSlice(noise12, topFirst, kTopBands - 1);
    // 读数非有限时无从确认，按栅格无效同样处理：照旧放行，不让这道门悄悄吞掉截断
    const bool readingsFinite = std::isfinite(speechTopRel) && std::isfinite(speechTopDrop) && std::isfinite(topSnrDb);
    const bool branchA = speechTopRel <= b::topcut_noise_confirm_speech_top_max_db &&
                         speechTopDrop >= b::topcut_noise_confirm_speech_drop_min_db;
    const bool branchB = topSnrDb <= b::topcut_noise_confirm_top_snr_max_db;
    return {speechTopRel, speechTopDrop, topSnrDb, !readingsFinite || branchA || branchB};
}

// 1/12 倍频程说话谱上端截止检测（步骤 6，归因话筒）；若底噪已检出 ≥16 kHz 抗混叠则直接跳过。
voice::TopCutDiagnostics detectSpeechTopCut12(bool aa16Flag, double noiseCutoffHz,
                                              const std::array<double, kTopBands>& s12,
                                              const std::array<double, kTopBands>& n12,
                                              const std::array<double, kTopBands>& x12,
                                              const std::array<double, kTopBands>& fEx12, double sRef)
{
    voice::TopCutDiagnostics d;
    d.aa16Flag = aa16Flag;
    d.noiseCutoffHz = noiseCutoffHz;
    if (aa16Flag)
        return d;

    // 安全去噪偏置：带内信噪比达标才扣底噪并留残余下限，避免低信噪比段扣出虚假深谷。
    std::array<double, kTopBands> snr{};
    std::array<double, kTopBands> cleanDb{};
    for (std::size_t j = 0; j < kTopBands; ++j)
    {
        snr[j] = s12[j] - n12[j];
        const double pn = std::pow(10.0, n12[j] / 10.0);
        const double pc = snr[j] >= b::topcut_speech_snr_valid_min_db
                              ? std::max(std::pow(10.0, s12[j] / 10.0) - pn, b::topcut_speech_denoise_floor_frac * pn)
                              : pn;
        cleanDb[j] = db(pc);
    }
    std::array<double, kTopBands> ms = cleanDb;
    for (std::size_t j = 1; j + 1 < kTopBands; ++j)
        ms[j] = median3(cleanDb[j - 1], cleanDb[j], cleanDb[j + 1]);

    // 底噪裁剪：从高端回退至 11.2 kHz，留首个底噪锚点后再裁掉平坦尾，防底噪把止带斜率拉平。
    const std::size_t speechTrimMin = voice::topBandIndex(b::topcut_speech_trim_min_hz);
    const std::size_t lowLast = voice::topBandIndex(b::topcut_low_max_hz);
    std::size_t jBot = kTopBands - 1;
    for (std::size_t j = kTopBands - 1; j > speechTrimMin; --j)
    {
        if (snr[j] < b::topcut_speech_snr_valid_min_db && snr[j - 1] < b::topcut_speech_snr_valid_min_db)
            jBot = j - 1;
        else
            break;
    }
    double maxLow = ms[0];
    for (std::size_t j = 1; j <= lowLast; ++j)
        maxLow = std::max(maxLow, ms[j]);
    const std::size_t jAnchor = jBot;
    if (maxLow - ms[jAnchor] >= b::cutoff_trim_drop_min_db)
    {
        for (std::size_t j = jAnchor; j > speechTrimMin; --j)
        {
            if (ms[j - 1] - ms[jAnchor] < b::cutoff_trim_floor_span_db &&
                ms[j - 1] - ms[j] < b::topcut_speech_trim_step_max_db)
                jBot = j - 1;
            else
                break;
        }
    }

    const std::size_t leftSnrLast = voice::topBandIndex(b::topcut_speech_left_snr_max_hz);
    const std::size_t highNoiseFirst = voice::topBandIndex(b::topcut_speech_high_noise_min_hz);
    d.leftSnrDb = medianSlice(snr, 0, leftSnrLast);
    d.headroomDb = medianSlice(s12, 0, leftSnrLast) - medianSlice(n12, highNoiseFirst, kTopBands - 1);

    const HingeFit best =
        fitTopCutHinge(ms, x12, fEx12, jBot, voice::topBandIndex(b::topcut_hinge_search_min_hz),
                       voice::topBandIndex(b::topcut_speech_hinge_search_max_hz),
                       static_cast<std::size_t>(b::topcut_fit_min_left_points),
                       static_cast<std::size_t>(b::topcut_speech_fit_min_right_points),
                       b::topcut_speech_left_slope_min_db_oct, b::topcut_speech_left_slope_max_db_oct);
    if (!best.found)
        return d;

    const double sLEff = std::min(best.sL, 0.0);
    const double sLNat = std::min(best.sL, b::topcut_speech_nat_slope_cap_db_oct);
    std::array<double, kTopBands> att{};
    std::array<double, kTopBands> attNat{};
    for (std::size_t j = 0; j < kTopBands; ++j)
    {
        const double dx = x12[j] - best.xc;
        att[j] = best.a + sLEff * dx - ms[j];
        attNat[j] = best.a + sLNat * dx - ms[j];
    }
    const double topCutHz = findAttCrossingHz(
        attNat, x12, fEx12, jBot, b::topcut_speech_search_hinge_frac * best.fcHinge, b::topcut_speech_attenuation_db);

    d.slopeDiffDbOct = sLEff - best.sR;
    d.rightSlopeDbOct = -best.sR;
    d.attBotDb = att[jBot];
    d.att16kDb = att[voice::topBandIndex(b::topcut_speech_att_16k_hz)];
    d.botRelDb = ms[jBot] - sRef;
    d.hingeHz = best.fcHinge;
    d.topCutHz = topCutHz;
    d.triggered = d.leftSnrDb >= b::topcut_speech_left_snr_min_db && d.headroomDb >= b::topcut_speech_headroom_min_db &&
                  d.slopeDiffDbOct >= b::topcut_speech_slope_diff_min_db_oct &&
                  d.rightSlopeDbOct >= b::topcut_speech_right_slope_min_db_oct &&
                  d.attBotDb >= b::topcut_speech_att_bot_min_db && d.att16kDb >= b::topcut_speech_att_16k_min_db &&
                  d.botRelDb <= b::topcut_speech_bot_rel_max_db && d.hingeHz <= b::topcut_speech_hinge_max_hz &&
                  topCutHz >= b::cutoff_lacking_below_hz && topCutHz < b::topcut_speech_detect_max_hz;
    return d;
}

// 步骤 3a 人声落差确认：截止下方与上方的 1/3 倍频程人声段中位数之差。真的音频路径截断时人声在截止以上也陡降；
// 只把停顿高频压下去的降噪会在停顿谱上造出假断崖，人声却没有落差。任一侧没有段时为 NaN，按不确认处理。
double pathSpeechDropDb(const std::array<double, kVoiceSpectrumBands>& speechDb,
                        const std::array<double, kVoiceSpectrumBands>& fEx,
                        const std::array<bool, kVoiceSpectrumBands>& bandValid, double cutoffHz)
{
    std::vector<double> below;
    std::vector<double> above;
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        if (std::isfinite(speechDb[i]) && fEx[i] >= cutoffHz / b::path_confirm_below_div[0] &&
            fEx[i] <= cutoffHz / b::path_confirm_below_div[1])
            below.push_back(speechDb[i]);
        if (bandValid[i] && fEx[i] >= b::path_confirm_above_mult[0] * cutoffHz &&
            fEx[i] <= b::path_confirm_above_mult[1] * cutoffHz)
            above.push_back(speechDb[i]);
    }
    if (below.empty() || above.empty())
        return std::numeric_limits<double>::quiet_NaN();
    return dsp::median(std::move(below)) - dsp::median(std::move(above));
}

struct SpeechEdge
{
    bool detected = false;
    std::size_t deadStart = 0;
    std::size_t top = 0;
    double midSnrDb = std::numeric_limits<double>::quiet_NaN();
    double fcHz = 0.0;
};

// 步骤 3c：人声谱减底噪谱从最高有效段往低频连成的“死带”（人声不再高出停顿）。截止之后叠加的嘶声会把停顿谱的断崖填平，
// 3a/3b 都看不见，但人声在截止以上同样不再高出停顿；死带起点落在 4–10 kHz 段、下方两段人声明显高出停顿、
// 中频信噪比够高时，在过渡带内插出人声余量降到一半的频率作截止估计。
SpeechEdge detectSpeechEdge(const std::array<double, kVoiceSpectrumBands>& speechDb,
                            const std::array<double, kVoiceSpectrumBands>& noiseDb,
                            const std::array<double, kVoiceSpectrumBands>& fEx)
{
    SpeechEdge e;
    std::array<double, kVoiceSpectrumBands> snr;
    snr.fill(std::numeric_limits<double>::quiet_NaN()); // 无效段为 NaN：不当成死带，也过不了活带检查
    bool anyValid = false;
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        if (!std::isfinite(speechDb[i]) || !std::isfinite(noiseDb[i]))
            continue;
        snr[i] = speechDb[i] - noiseDb[i];
        e.top = i;
        anyValid = true;
    }
    if (!anyValid || e.top < kBandEdgeMidLast)
        return e;
    std::size_t d = e.top + 1;
    while (d >= 1 && snr[d - 1] <= b::edge_dead_max_db)
        --d;
    e.deadStart = d;
    std::vector<double> mid;
    for (std::size_t i = kBandEdgeMidFirst; i <= kBandEdgeMidLast; ++i)
        if (std::isfinite(snr[i]))
            mid.push_back(snr[i]);
    if (mid.empty())
        return e;
    e.midSnrDb = dsp::median(std::move(mid));
    const auto minBands = static_cast<std::size_t>(b::edge_dead_min_bands);
    if (d > e.top || e.top - d + 1 < minBands || d < kBandEdgeDeadFirst || d > kBandEdgeDeadLast)
        return e;
    for (std::size_t i = d; i <= e.top; ++i)
        if (!(snr[i] >= b::edge_dead_min_db))
            return e;
    if (!(snr[d - 2] >= b::edge_alive2_min_db) || !(snr[d - 3] >= b::edge_alive3_min_db) ||
        !(e.midSnrDb >= b::edge_mid_snr_min_db))
        return e;
    const double half = snr[d - 2] * b::edge_cross_frac;
    double fc = fEx[d - 1];
    for (std::size_t i = d - 2; i < d; ++i)
    {
        if (snr[i] >= half && half > snr[i + 1])
        {
            const double t = (snr[i] - half) / (snr[i] - snr[i + 1]);
            fc = std::exp2(std::log2(fEx[i]) + t * (std::log2(fEx[i + 1]) - std::log2(fEx[i])));
            break;
        }
    }
    e.detected = true;
    e.fcHz = fc;
    return e;
}

// 步骤 7 否决：16 kHz 起的各有效段人声都不高出停顿时，高频被底噪或嘶声盖住，不能确认是正常人声。
bool okVetoedByMaskedTop(const std::array<double, kVoiceSpectrumBands>& speechDb,
                         const std::array<double, kVoiceSpectrumBands>& noiseDb,
                         const std::array<bool, kVoiceSpectrumBands>& bandValid)
{
    bool any = false;
    for (std::size_t i = kBandOkVetoFirst; i < kVoiceSpectrumBands; ++i)
    {
        if (!bandValid[i])
            continue;
        any = true;
        if (!(speechDb[i] - noiseDb[i] <= b::ok_veto_top_snr_max_db))
            return false;
    }
    return any;
}

// 名义中心落在 [loHz, hiHz] 内的有效人声段中位数，相对 S_ref；没有有效段时为 NaN。
double speechBandMedianRel(const std::array<double, kVoiceSpectrumBands>& speechDb, const std::array<double, 2>& hz,
                           double sRef)
{
    std::vector<double> v;
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
        if (kVoiceSpectrumHz[i] >= hz[0] && kVoiceSpectrumHz[i] <= hz[1] && std::isfinite(speechDb[i]))
            v.push_back(speechDb[i]);
    if (v.empty())
        return std::numeric_limits<double>::quiet_NaN();
    return dsp::median(std::move(v)) - sRef;
}

// 无停顿判据报缺高频时的起点：从 12.5 kHz 往 4 kHz 回溯连续“比参考低过门槛”的最低一段，回溯不到时取第一组的首段。
double noPauseLackingFromHz(const std::array<double, kVoiceSpectrumBands>& speechDb, double sRef)
{
    double fromHz = 0.0;
    for (std::size_t i = kBand12500; i >= kBand4000; --i)
    {
        if (std::isfinite(speechDb[i]) && speechDb[i] - sRef <= b::nopause_lacking_rel_max_db)
            fromHz = kVoiceSpectrumHz[i];
        else
            break;
    }
    return fromHz > 0.0 ? fromHz : b::nopause_m58_band_hz[0];
}

double computeLackingFromHz(const VoiceBandwidth& r, const std::array<double, kVoiceSpectrumBands>& speechDb,
                            const std::array<double, kVoiceSpectrumBands>& noiseDb)
{
    // cutoff 与带截止估计的 lacking（3a 路径截断、3c 人声边缘）都从截止估计起算
    if (r.state == VoiceBandwidthState::Cutoff ||
        (r.state == VoiceBandwidthState::Lacking && r.measures.cutoffHz > 0.0))
        return r.measures.cutoffHz;
    if (r.state != VoiceBandwidthState::Lacking)
        return 0.0;

    // 话筒滚降或原因不明的缺高频，从 12.5 kHz 往 4 kHz 回溯连续不足的高频段起点。
    double midMax = speechDb[kBand3150];
    for (std::size_t i = kBand3150 + 1; i <= kBand6300; ++i)
        midMax = std::max(midMax, speechDb[i]);
    double fromHz = 0.0;
    for (std::size_t i = kBand12500; i >= kBand4000; --i)
    {
        if (speechDb[i] - noiseDb[i] < b::lacking_snr_below_db || speechDb[i] - midMax < b::lacking_drop_below_db)
            fromHz = kVoiceSpectrumHz[i];
        else
            break;
    }
    return fromHz > 0.0 ? fromHz : b::lacking_fallback_hz;
}

std::array<SpectrumTone, kVoiceSpectrumBands> computeSpectrumTone(const VoiceBandwidth& r,
                                                                  const std::array<double, kVoiceSpectrumBands>& fEx)
{
    std::array<SpectrumTone, kVoiceSpectrumBands> tones{};
    const auto& speechDb = r.measures.spectrumSpeechDb;
    const auto& noiseDb = r.measures.spectrumNoiseDb;
    const double sRef = speechRefDb(speechDb);
    const bool hasCutoffRange = (r.state == VoiceBandwidthState::Lacking || r.state == VoiceBandwidthState::Cutoff) &&
                                r.measures.lackingFromHz > 0.0;
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        if (!std::isfinite(speechDb[i]) || !std::isfinite(noiseDb[i]))
            continue;
        const bool aboveLacking = hasCutoffRange && fEx[i] >= b::tone_missing_cutoff_frac * r.measures.lackingFromHz;
        const bool deepDip = kVoiceSpectrumHz[i] >= b::tone_missing_band_hz[0] &&
                             kVoiceSpectrumHz[i] <= b::tone_missing_band_hz[1] &&
                             speechDb[i] - sRef < b::tone_missing_rel_below_db;
        if (aboveLacking || deepDip)
            tones[i] = SpectrumTone::Missing;
        else if (speechDb[i] - noiseDb[i] >= b::tone_ok_snr_min_db && speechDb[i] - sRef >= b::tone_ok_rel_min_db)
            tones[i] = SpectrumTone::Ok;
    }
    return tones;
}
} // namespace

namespace voice
{
std::size_t topBandIndex(double hz)
{
    if (!std::isfinite(hz) || hz <= 0.0)
        return 0;
    const long long j = std::llround(kTopBandsPerDecade * std::log10(hz / 1000.0)) - kTopFirstExp;
    return static_cast<std::size_t>(std::clamp<long long>(j, 0, static_cast<long long>(kTopBands - 1)));
}

BandwidthAnalysis analyseVoiceBandwidthWithDiag(const std::vector<double>& samples, double sampleRate,
                                                const VoiceBandwidthOptions& options)
{
    BandwidthAnalysis analysis;
    auto& result = analysis.result;
    if (!std::isfinite(sampleRate) || sampleRate < b::min_sample_rate_hz)
    {
        result.unknownReason = VoiceBandwidthUnknown::SampleRate;
        return analysis;
    }

    const auto nfft = static_cast<std::size_t>(b::nfft);
    const auto hop = static_cast<std::size_t>(b::hop);
    const std::size_t frames = samples.size() < nfft ? 0 : (samples.size() - nfft) / hop + 1;
    if (frames < static_cast<std::size_t>(b::min_frames))
    {
        result.unknownReason = VoiceBandwidthUnknown::TooShort;
        return analysis;
    }

    // 非有限样本按 core 的约定清零，保留读数，但这次录音不据此确认带宽。
    const bool hasInvalidSamples = hasNonFiniteSamples(samples);
    std::vector<double> window(nfft);
    double windowPower = 0.0;
    for (std::size_t i = 0; i < nfft; ++i)
    {
        // 与 spectrogramSamples 使用同一对称汉宁窗和平方和累加顺序。
        window[i] = 0.5 - 0.5 * std::cos(2.0 * dsp::kPi * static_cast<double>(i) / static_cast<double>(nfft - 1));
        windowPower += window[i] * window[i];
    }
    const double binHz = sampleRate / static_cast<double>(nfft);
    const auto band = [binHz](const std::vector<double>& spectrum, const std::array<double, 2>& hz) {
        return voice::integrateBand(spectrum, binHz, hz[0], hz[1]);
    };

    // 30 段 1/3 倍频程的精确中心与频带边界；下界抬到 0.5 * binHz 以跳过 DC 频点（k = 0）。
    const double halfBand = std::pow(10.0, 1.0 / 20.0);
    const double nyquist = 0.5 * sampleRate;
    const double maxCenterHz = b::spectrum_max_rate_frac * sampleRate;
    std::array<double, kVoiceSpectrumBands> fEx{};
    std::array<std::array<double, 2>, kVoiceSpectrumBands> specEdges{};
    std::array<bool, kVoiceSpectrumBands> bandValid{};
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        const int exp = kVoiceSpectrumFirstExponent + static_cast<int>(i);
        fEx[i] = 1000.0 * std::pow(10.0, static_cast<double>(exp) / 10.0);
        bandValid[i] = fEx[i] <= maxCenterHz;
        specEdges[i] = {std::max(fEx[i] / halfBand, 0.5 * binHz), std::min(fEx[i] * halfBand, nyquist)};
    }

    // 28 段 1/12 倍频程（4–19 kHz）：44.1 kHz 时顶端上沿 19386 Hz <= 0.45*fs，与 48 kHz 同栅格。
    const double halfBand12 = std::pow(10.0, 1.0 / (2.0 * kTopBandsPerDecade));
    std::array<double, kTopBands> fEx12{};
    std::array<double, kTopBands> x12{};
    std::array<std::array<double, 2>, kTopBands> edges12{};
    for (std::size_t j = 0; j < kTopBands; ++j)
    {
        const int exp = kTopFirstExp + static_cast<int>(j);
        fEx12[j] = 1000.0 * std::pow(10.0, static_cast<double>(exp) / kTopBandsPerDecade);
        x12[j] = std::log2(fEx12[j] / 1000.0);
        edges12[j] = {std::max(fEx12[j] / halfBand12, 0.5 * binHz), std::min(fEx12[j] * halfBand12, nyquist)};
    }
    const bool topGridValid = fEx12.back() * halfBand12 <= maxCenterHz;

    // 两遍复用单帧缓冲。先算 |X|²，再换算成单边功率谱密度。
    const double psdScale = 2.0 / (sampleRate * windowPower);
    std::vector<double> frame(nfft);
    std::vector<double> spectrum(nfft / 2 + 1);
    const auto computeSpectrum = [&](std::size_t start) {
        for (std::size_t i = 0; i < nfft; ++i)
            frame[i] = dsp::finiteOrZero(samples[start + i]) * window[i];
        dsp::powerSpectrum(frame.data(), nfft, spectrum);
        for (double& v : spectrum)
            v *= psdScale;
    };

    std::vector<FrameBands> bands(frames);
    for (std::size_t t = 0; t < frames; ++t)
    {
        computeSpectrum(t * hop);
        const double wide = band(spectrum, b::wide_band_hz);
        if (!std::isfinite(wide))
        {
            result.unknownReason = VoiceBandwidthUnknown::InvalidInput;
            return analysis;
        }
        bands[t] = {wide, band(spectrum, b::sibilant_band_hz), band(spectrum, b::sibilant_low_band_hz),
                    band(spectrum, b::sibilant_mid_band_hz)};
    }

    std::vector<double> wideDb(frames);
    std::transform(bands.begin(), bands.end(), wideDb.begin(), [](const FrameBands& f) { return db(f.wide); });
    const double activeGate = dsp::percentile(wideDb, b::active_pct) - b::active_within_db;
    const double quietGate = dsp::percentile(wideDb, b::quiet_pct);
    const std::size_t minCleanFrames = framesForMs(b::pause_guard_min_run_ms, sampleRate);
    const CleanRunResult cleanRuns = findBandwidthCleanRuns(wideDb, minCleanFrames);

    std::vector<double> active(spectrum.size());
    std::vector<double> noise(active.size());
    std::vector<double> cleanNoise(active.size());
    std::array<std::vector<double>, kFitBands> quietFitDb;
    std::array<std::vector<double>, kTopBands> quiet12Db;
    std::array<std::vector<double>, kIqrBands> cleanIqrDb;
    std::array<std::vector<double>, kFitBands> cleanFitDb;
    std::array<std::vector<double>, kTopBands> clean12Db;
    std::vector<double> cleanWdb;
    cleanWdb.reserve(cleanRuns.cleanFrames);
    double activeWide = 0.0;
    double quietWide = 0.0;
    double cleanWide = 0.0;
    auto& m = result.measures;
    for (std::size_t t = 0; t < frames; ++t)
    {
        computeSpectrum(t * hop);
        const double level = wideDb[t];
        if (level >= activeGate)
        {
            ++m.activeFrames;
            activeWide += bands[t].wide;
            for (std::size_t k = 0; k < active.size(); ++k)
                active[k] += spectrum[k];
        }
        if (level <= quietGate)
        {
            ++m.quietFrames;
            quietWide += bands[t].wide;
            for (std::size_t k = 0; k < noise.size(); ++k)
                noise[k] += spectrum[k];
            if (bandValid[kBand16k])
                for (std::size_t j = 0; j < kFitBands; ++j)
                    quietFitDb[j].push_back(db(band(spectrum, specEdges[kBand1000 + j])));
            if (topGridValid)
                for (std::size_t j = 0; j < kTopBands; ++j)
                    quiet12Db[j].push_back(db(band(spectrum, edges12[j])));
        }
        if (cleanRuns.mask[t])
        {
            cleanWide += bands[t].wide;
            cleanWdb.push_back(level);
            for (std::size_t k = 0; k < cleanNoise.size(); ++k)
                cleanNoise[k] += spectrum[k];
            for (std::size_t j = 0; j < kIqrBands; ++j)
                cleanIqrDb[j].push_back(db(band(spectrum, specEdges[kBandIqrFirst + j])));
            if (bandValid[kBand16k])
                for (std::size_t j = 0; j < kFitBands; ++j)
                    cleanFitDb[j].push_back(db(band(spectrum, specEdges[kBand1000 + j])));
            if (topGridValid)
                for (std::size_t j = 0; j < kTopBands; ++j)
                    clean12Db[j].push_back(db(band(spectrum, edges12[j])));
        }
    }
    for (std::size_t k = 0; k < active.size(); ++k)
    {
        active[k] /= m.activeFrames;
        noise[k] /= m.quietFrames;
    }
    const double wideQuietDb = db(quietWide / m.quietFrames);
    m.quietGapDb = db(activeWide / m.activeFrames) - wideQuietDb;

    auto& pg = analysis.pauseGuard;
    pg.cleanFrames = static_cast<int>(cleanRuns.cleanFrames);
    pg.minFrames = static_cast<int>(minCleanFrames);
    pg.maxRunMs = static_cast<double>(cleanRuns.maxRunFrames) * (b::hop * 1000.0 / sampleRate);
    std::array<double, kFitBands> nP50Clean{};
    std::array<double, kTopBands> n12P50Clean{};
    if (cleanRuns.cleanFrames > 0)
    {
        const double cleanCount = static_cast<double>(cleanRuns.cleanFrames);
        for (double& v : cleanNoise)
            v /= cleanCount;
        pg.wideCleanDb = db(cleanWide / cleanCount);
        std::vector<double> iqrs;
        iqrs.reserve(kIqrBands);
        for (std::size_t j = 0; j < kIqrBands; ++j)
            iqrs.push_back(interquartileRange(std::move(cleanIqrDb[j])));
        const double cleanVoice = band(cleanNoise, b::pause_guard_vshare_voice_band_hz);
        const double cleanLow4k = band(cleanNoise, b::pause_guard_vshare_total_band_hz);
        // 四道停顿防护门同时满足才信任洁净安静段，避免将尾音、混响或换气误认作平稳底噪。
        evaluatePauseGuard(pg, cleanWdb, std::move(iqrs), cleanVoice, cleanLow4k, b::pause_guard_vshare_4k_max_db);
        if (bandValid[kBand16k])
            for (std::size_t j = 0; j < kFitBands; ++j)
                nP50Clean[j] = dsp::median(std::move(cleanFitDb[j]));
        if (topGridValid)
            for (std::size_t j = 0; j < kTopBands; ++j)
                n12P50Clean[j] = dsp::median(std::move(clean12Db[j]));
    }

    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        if (!bandValid[i])
            continue;
        m.spectrumSpeechDb[i] = db(band(active, specEdges[i]));
        m.spectrumNoiseDb[i] = db(band(noise, specEdges[i]));
    }
    std::array<double, kFitBands> nP50{};
    if (bandValid[kBand16k])
        for (std::size_t j = 0; j < kFitBands; ++j)
            nP50[j] = dsp::median(std::move(quietFitDb[j]));
    std::array<double, kTopBands> s12{};
    std::array<double, kTopBands> n12{};
    std::array<double, kTopBands> n12P50{};
    if (topGridValid)
    {
        for (std::size_t j = 0; j < kTopBands; ++j)
        {
            s12[j] = db(band(active, edges12[j]));
            n12[j] = db(band(noise, edges12[j]));
            n12P50[j] = dsp::median(std::move(quiet12Db[j]));
        }
    }

    const double noiseSibilant = band(noise, b::sibilant_band_hz);
    std::vector<bool> on(frames);
    for (std::size_t t = 0; t < frames; ++t)
    {
        const auto& f = bands[t];
        // 全零帧（数字静音）不算擦音：安静帧也是全零时噪声参考为 0，三条比较对全零帧会恒成立
        on[t] = f.wide > 0.0 && f.high >= b::sibilant_over_noise_ratio * noiseSibilant &&
                f.high >= b::sibilant_over_low_ratio * f.low && f.high >= b::sibilant_over_mid_ratio * f.mid;
    }
    m.sibilantFrames = voice::countSibilantFrames(on, framesForMs(b::sibilant_min_ms, sampleRate),
                                                  framesForMs(b::sibilant_gap_ms, sampleRate));

    const double noiseMid = band(noise, b::mid_band_hz);
    const double noiseHf = band(noise, b::hf_band_hz);
    const double mid = std::max(band(active, b::mid_band_hz) - noiseMid, b::noise_subtraction_floor_frac * noiseMid);
    const double hf = std::max(band(active, b::hf_band_hz) - noiseHf, b::noise_subtraction_floor_frac * noiseHf);
    const double noiseHfDb = db(noiseHf);
    m.hfRatioDb = db(hf) - db(mid);
    m.midOverNoiseDb = db(mid) - noiseHfDb;
    m.hfOverNoiseDb = db(hf) - noiseHfDb;
    m.noiseTiltDb = noiseHfDb - db(noiseMid);

    auto& edge = analysis.edge;
    bool judged = false; // 走到了完整判定（停顿检查之后），色调与缺失起点照常计算
    if (hasInvalidSamples)
        result.unknownReason = VoiceBandwidthUnknown::InvalidInput;
    else if (m.quietFrames < b::quiet_min_frames || m.quietGapDb < b::quiet_gap_min_db)
        result.unknownReason = VoiceBandwidthUnknown::NoPause;
    else
    {
        judged = true;
        const double sRef = speechRefDb(m.spectrumSpeechDb);
        // 停顿防护通过时，3a/3b 改用洁净安静帧统计量；未通过时跳过 3a，3b 仍用最低 20% 帧并在触发时将归因留空。
        const double cutoffWideDb = pg.passed ? pg.wideCleanDb : wideQuietDb;
        const auto& cutoffNP50 = pg.passed ? nP50Clean : nP50;
        const auto& cutoffN12P50 = pg.passed ? n12P50Clean : n12P50;
        const double p1Fc =
            bandValid[kBand16k] ? detectPathCutoff(cutoffWideDb, cutoffNP50, m.spectrumSpeechDb, fEx) : 0.0;
        const NoiseCliff12 n12Cliff =
            topGridValid ? detectNoiseCliff12(cutoffWideDb, cutoffN12P50, s12, x12, fEx12, sRef) : NoiseCliff12{};
        if (topGridValid)
            analysis.topCut = detectSpeechTopCut12(n12Cliff.aa16Flag, n12Cliff.cutoffHz, s12, n12, x12, fEx12, sRef);

        // 完整判定顺序：3a 路径 < 10 kHz（仅停顿防护通过，需人声落差确认）→ 3b 噪声上端 10–15.75 kHz（需人声顶端确认）→
        // 3c 人声高出停顿的边缘（停顿可信时）→ 4 擦音不足 → 5 原缺高频 → 6 说话谱上端截止 →
        // 7 正常（16 kHz 起人声不高出停顿时改报高频被盖住）→ 8 低电平（停顿不足或最低 20% 混进人声时改报缺少停顿）。
        // 最后 9 不依赖停顿的极端缺高频：本要报缺少停顿、低电平或擦音不足时才看，且只在选项 noPauseLacking 开时生效。
        bool topCutConfirmed = true;
        if (topGridValid)
        {
            const NoiseConfirm12 nc = confirmNoiseTopCut12(s12, cutoffN12P50, sRef);
            analysis.topCut.noiseConfirmSpeechTopRelDb = nc.speechTopRelDb;
            analysis.topCut.noiseConfirmSpeechTopDropDb = nc.speechTopDropDb;
            analysis.topCut.noiseConfirmTopSnrDb = nc.topSnrDb;
            topCutConfirmed = nc.confirmed;
        }
        bool pathCut = pg.passed && p1Fc > 0.0 && p1Fc < b::cutoff_lacking_below_hz;
        if (pathCut)
        {
            edge.pathDropDb = pathSpeechDropDb(m.spectrumSpeechDb, fEx, bandValid, p1Fc);
            pathCut = edge.pathDropDb >= b::path_confirm_drop_min_db; // NaN 不确认
        }
        const SpeechEdge se = detectSpeechEdge(m.spectrumSpeechDb, m.spectrumNoiseDb, fEx);
        edge.edgeGate = pg.passed && wideQuietDb - pg.wideCleanDb <= b::pause_guard_low_level_diff_db;
        edge.edgeDetected = se.detected;
        edge.deadStart = se.deadStart;
        edge.top = se.top;
        edge.midSnrDb = se.midSnrDb;
        edge.edgeFcHz = se.fcHz;
        if (pathCut)
        {
            result.state = VoiceBandwidthState::Lacking;
            result.cause = VoiceBandwidthCause::Path;
            m.cutoffHz = p1Fc;
        }
        else if (topCutConfirmed && (n12Cliff.cutoffHz > 0.0 || p1Fc >= b::cutoff_lacking_below_hz))
        {
            result.state = VoiceBandwidthState::Cutoff;
            result.cause = pg.passed ? VoiceBandwidthCause::Path : VoiceBandwidthCause::Unknown;
            m.cutoffHz = n12Cliff.cutoffHz > 0.0 ? n12Cliff.cutoffHz : p1Fc;
        }
        else if (edge.edgeGate && se.detected)
        {
            // 嘶声可能来自设备也可能来自通路，归因留空
            result.state =
                se.fcHz < b::cutoff_lacking_below_hz ? VoiceBandwidthState::Lacking : VoiceBandwidthState::Cutoff;
            result.cause = VoiceBandwidthCause::Unknown;
            m.cutoffHz = se.fcHz;
        }
        else if (m.sibilantFrames < b::sibilant_min_frames)
            result.unknownReason = VoiceBandwidthUnknown::FewSibilants;
        else if (m.hfRatioDb < b::hf_ratio_boundary_db &&
                 m.midOverNoiseDb + b::hf_ratio_boundary_db >= b::lacking_margin_db)
        {
            result.state = VoiceBandwidthState::Lacking;
            if (noiseHf > b::cause_min_noise_power && noiseMid > b::cause_min_noise_power)
            {
                if (m.noiseTiltDb < b::cause_path_below_db)
                    result.cause = VoiceBandwidthCause::Path;
                else if (m.noiseTiltDb >= b::cause_mic_at_least_db)
                    result.cause = VoiceBandwidthCause::Mic;
            }
        }
        else if (analysis.topCut.triggered)
        {
            result.state = VoiceBandwidthState::Cutoff;
            result.cause = VoiceBandwidthCause::Mic;
            m.cutoffHz = analysis.topCut.topCutHz;
        }
        else if (m.hfRatioDb >= b::hf_ratio_boundary_db && m.hfOverNoiseDb >= b::ok_hf_over_noise_min_db)
        {
            edge.okVetoed = okVetoedByMaskedTop(m.spectrumSpeechDb, m.spectrumNoiseDb, bandValid);
            if (edge.okVetoed)
                result.unknownReason = VoiceBandwidthUnknown::HfMasked;
            else
            {
                result.state = VoiceBandwidthState::Ok;
                result.dark = m.hfRatioDb < b::dark_hint_below_db;
            }
        }
        else if (!pg.passed || wideQuietDb - pg.wideCleanDb > b::pause_guard_low_level_diff_db)
            result.unknownReason = VoiceBandwidthUnknown::NoPause;
        else
            result.unknownReason = VoiceBandwidthUnknown::LowLevel;
    }

    // 不依赖停顿的极端缺高频：只看说话谱本身（底噪只会让它偏高，不会造成误报），5–8 kHz 与 10–12.5 kHz 两组人声
    // 都比 200–1000 Hz 峰值低过门槛才判缺。只在本要报缺少停顿、低电平或擦音不足时生效，不推翻其他结论。
    if (options.noPauseLacking && !hasInvalidSamples)
    {
        const double sRef = speechRefDb(m.spectrumSpeechDb);
        edge.m58Db = speechBandMedianRel(m.spectrumSpeechDb, b::nopause_m58_band_hz, sRef);
        edge.m1012Db = speechBandMedianRel(m.spectrumSpeechDb, b::nopause_m1012_band_hz, sRef);
        const bool open = result.state == VoiceBandwidthState::Unknown &&
                          (result.unknownReason == VoiceBandwidthUnknown::NoPause ||
                           result.unknownReason == VoiceBandwidthUnknown::LowLevel ||
                           result.unknownReason == VoiceBandwidthUnknown::FewSibilants);
        edge.noPauseLacking = open && edge.m58Db <= b::nopause_lacking_rel_max_db &&
                              (!std::isfinite(edge.m1012Db) || edge.m1012Db <= b::nopause_lacking_rel_max_db);
        if (edge.noPauseLacking)
        {
            result.state = VoiceBandwidthState::Lacking;
            result.cause = VoiceBandwidthCause::Unknown;
            result.unknownReason = VoiceBandwidthUnknown::None;
            m.cutoffHz = 0.0;
        }
    }
    if (edge.noPauseLacking)
        m.lackingFromHz = noPauseLackingFromHz(m.spectrumSpeechDb, speechRefDb(m.spectrumSpeechDb));
    else if (judged)
        m.lackingFromHz = computeLackingFromHz(result, m.spectrumSpeechDb, m.spectrumNoiseDb);
    if (judged || edge.noPauseLacking)
        m.spectrumTone = computeSpectrumTone(result, fEx);
    return analysis;
}
} // namespace voice

VoiceBandwidth analyseVoiceBandwidth(const std::vector<double>& samples, double sampleRate,
                                     const VoiceBandwidthOptions& options)
{
    return voice::analyseVoiceBandwidthWithDiag(samples, sampleRate, options).result;
}
} // namespace miciri::core
