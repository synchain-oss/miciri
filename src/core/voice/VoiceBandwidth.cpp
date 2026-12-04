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
} // namespace voice

namespace
{
namespace b = thr::voice_bandwidth;

static_assert(b::spectrum_nominal_hz.size() == kVoiceSpectrumBands);

// 30 段 1/3 倍频程表（k = -16..13）里的关键频段索引
constexpr std::size_t kBand200 = 9;
constexpr std::size_t kBand1000 = 16;
constexpr std::size_t kBand2500 = 20;
constexpr std::size_t kBand3150 = 21;
constexpr std::size_t kBand4000 = 22;
constexpr std::size_t kBand6300 = 24;
constexpr std::size_t kBand12500 = 27;
constexpr std::size_t kBand16k = 28;
constexpr std::size_t kFitBands = kBand16k - kBand1000 + 1; // 1.0–16 kHz 共 13 段
constexpr std::size_t kFitMidFirst = 2; // 相对 1 kHz：1.6 kHz
constexpr std::size_t kFitMidLast = 5; // 相对 1 kHz：3.15 kHz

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

double computeLackingFromHz(const VoiceBandwidth& r, const std::array<double, kVoiceSpectrumBands>& speechDb,
                            const std::array<double, kVoiceSpectrumBands>& noiseDb)
{
    if (r.state == VoiceBandwidthState::Cutoff ||
        (r.state == VoiceBandwidthState::Lacking && r.cause == VoiceBandwidthCause::Path && r.measures.cutoffHz > 0.0))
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
    double sRef = speechDb[kBand200];
    for (std::size_t i = kBand200 + 1; i <= kBand1000; ++i)
        sRef = std::max(sRef, speechDb[i]);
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

VoiceBandwidth analyseVoiceBandwidth(const std::vector<double>& samples, double sampleRate)
{
    VoiceBandwidth result;
    if (!std::isfinite(sampleRate) || sampleRate < b::min_sample_rate_hz)
    {
        result.unknownReason = VoiceBandwidthUnknown::SampleRate;
        return result;
    }

    const auto nfft = static_cast<std::size_t>(b::nfft);
    const auto hop = static_cast<std::size_t>(b::hop);
    const std::size_t frames = samples.size() < nfft ? 0 : (samples.size() - nfft) / hop + 1;
    if (frames < static_cast<std::size_t>(b::min_frames))
    {
        result.unknownReason = VoiceBandwidthUnknown::TooShort;
        return result;
    }

    // 非有限样本按 core 的约定清零，保留读数，但这次录音不据此确认带宽。
    const bool hasInvalidSamples =
        std::any_of(samples.begin(), samples.end(), [](double x) { return !std::isfinite(x); });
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
            return result;
        }
        bands[t] = {wide, band(spectrum, b::sibilant_band_hz), band(spectrum, b::sibilant_low_band_hz),
                    band(spectrum, b::sibilant_mid_band_hz)};
    }

    std::vector<double> wideDb(frames);
    std::transform(bands.begin(), bands.end(), wideDb.begin(), [](const FrameBands& f) { return db(f.wide); });
    const double activeGate = dsp::percentile(wideDb, b::active_pct) - b::active_within_db;
    const double quietGate = dsp::percentile(std::move(wideDb), b::quiet_pct);
    std::vector<double> active(spectrum.size());
    std::vector<double> noise(active.size());
    std::array<std::vector<double>, kFitBands> quietFitDb;
    double activeWide = 0.0;
    double quietWide = 0.0;
    auto& m = result.measures;
    for (std::size_t t = 0; t < frames; ++t)
    {
        computeSpectrum(t * hop);
        const double level = db(bands[t].wide);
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
        }
    }
    for (std::size_t k = 0; k < active.size(); ++k)
    {
        active[k] /= m.activeFrames;
        noise[k] /= m.quietFrames;
    }
    const double wideQuietDb = db(quietWide / m.quietFrames);
    m.quietGapDb = db(activeWide / m.activeFrames) - wideQuietDb;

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

    if (hasInvalidSamples)
        result.unknownReason = VoiceBandwidthUnknown::InvalidInput;
    else if (m.quietFrames < b::quiet_min_frames || m.quietGapDb < b::quiet_gap_min_db)
        result.unknownReason = VoiceBandwidthUnknown::NoPause;
    else
    {
        const double detectedCutoff =
            bandValid[kBand16k] ? detectPathCutoff(wideQuietDb, nP50, m.spectrumSpeechDb, fEx) : 0.0;
        if (detectedCutoff > 0.0 && detectedCutoff < b::cutoff_lacking_below_hz)
        {
            result.state = VoiceBandwidthState::Lacking;
            result.cause = VoiceBandwidthCause::Path;
            m.cutoffHz = detectedCutoff;
        }
        else
        {
            if (m.sibilantFrames < b::sibilant_min_frames)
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
            else if (m.hfRatioDb >= b::hf_ratio_boundary_db && m.hfOverNoiseDb >= b::ok_hf_over_noise_min_db)
                result.state = VoiceBandwidthState::Ok;
            else
                result.unknownReason = VoiceBandwidthUnknown::LowLevel;

            // 10–15 kHz 的路径截断看的是底噪，不依赖擦音和电平：可覆盖原有未知理由，并把正常/未知改判为高频异常。
            if (detectedCutoff >= b::cutoff_lacking_below_hz)
            {
                m.cutoffHz = detectedCutoff;
                result.cause = VoiceBandwidthCause::Path;
                result.unknownReason = VoiceBandwidthUnknown::None;
                if (result.state != VoiceBandwidthState::Lacking)
                    result.state = VoiceBandwidthState::Cutoff;
            }
        }
        m.lackingFromHz = computeLackingFromHz(result, m.spectrumSpeechDb, m.spectrumNoiseDb);
        m.spectrumTone = computeSpectrumTone(result, fEx);
    }
    return result;
}
} // namespace miciri::core
