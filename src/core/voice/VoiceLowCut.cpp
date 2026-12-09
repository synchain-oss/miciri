// SPDX-License-Identifier: GPL-3.0-or-later
#include "voice/VoiceLowCut.h"

#include <algorithm>
#include <cmath>
#include <complex>
#include <limits>
#include <utility>

#include <pocketfft_hdronly.h>

#include "config/Thresholds.h"
#include "voice/VoiceBandwidthDetail.h"
#include "voice/VoiceDsp.h"

namespace miciri::core
{
namespace
{
namespace l = thr::lowcut;
namespace b = thr::voice_bandwidth;

constexpr std::size_t kBands = 33;
constexpr double kBandsPerDecade = 20.0;
constexpr int kFirstExponent = -28;
constexpr double kMissing = std::numeric_limits<double>::quiet_NaN();
using Curve = std::array<double, kBands>;

constexpr std::size_t lowCutBandIndex(double hz)
{
    // 10^(0.5 / 20)：半个频段，用各段上边界把名义中心频率映射到原网格。
    constexpr double halfBand = 1.0592537251772889;
    double upperHz = 1000.0 * halfBand;
    for (int i = kFirstExponent; i < 0; ++i)
        upperHz /= halfBand * halfBand;
    for (std::size_t i = 0; i < kBands; ++i, upperHz *= halfBand * halfBand)
        if (hz < upperHz)
            return i;
    return kBands;
}

constexpr std::size_t kMidFirst = lowCutBandIndex(l::mid_ref_band_hz[0]);
constexpr std::size_t kMidEnd = lowCutBandIndex(l::mid_ref_band_hz[1]) + 1;
static_assert(kMidFirst < kMidEnd && kMidEnd <= kBands);

double db(double power)
{
    return 10.0 * std::log10(std::max(power, l::db_floor_power));
}

double spectrumCenter(std::size_t i)
{
    return 1000.0 * std::pow(10.0, (kVoiceSpectrumFirstExponent + static_cast<double>(i)) / 10.0);
}

struct BandGrid
{
    Curve hz{};
    Curve x{};

    BandGrid()
    {
        for (std::size_t i = 0; i < kBands; ++i)
        {
            hz[i] = 1000.0 * std::pow(10.0, (static_cast<double>(i) + kFirstExponent) / kBandsPerDecade);
            x[i] = std::log2(hz[i] / 100.0);
        }
    }

    Curve levels(const std::vector<double>& psd, double binHz) const
    {
        Curve out{};
        const double halfBand = std::pow(10.0, 0.5 / kBandsPerDecade);
        for (std::size_t i = 0; i < kBands; ++i)
            out[i] = db(voice::integrateBand(psd, binHz, std::max(hz[i] / halfBand, 0.5 * binHz), hz[i] * halfBand));
        return out;
    }
};

double midMax(const Curve& curve)
{
    return *std::max_element(curve.begin() + kMidFirst, curve.begin() + kMidEnd);
}

double interpolate(const Curve& curve, double hz)
{
    const double index =
        std::clamp(std::log10(hz / 1000.0) * kBandsPerDecade - kFirstExponent, 0.0, static_cast<double>(kBands - 1));
    const auto lo = std::min(static_cast<std::size_t>(index), kBands - 2);
    const double frac = index - static_cast<double>(lo);
    return curve[lo] * (1.0 - frac) + curve[lo + 1] * frac;
}

struct Harmonics
{
    double f0 = 0.0;
    std::size_t voicedFrames = 0;
    double fundamental = kMissing;
    Curve relative{};
    Curve snr{};

    Harmonics()
    {
        relative.fill(kMissing);
        snr.fill(kMissing);
    }
};

// 在白化谱的自相关中取达到峰值比例的第一个局部峰，用抛物线细化峰位。
double pitch(const std::vector<double>& psd, const std::vector<double>& noise, std::size_t lowBin, std::size_t highBin,
             double effectiveRate, std::vector<std::complex<double>>& weights, std::vector<double>& ac)
{
    const double peak = *std::max_element(psd.begin() + lowBin, psd.begin() + highBin);
    for (std::size_t k = lowBin; k < highBin; ++k)
    {
        const double floor = std::max({noise[k], l::db_floor_power, peak * l::wacf_floor_fraction});
        const double w = std::log1p(std::max(psd[k] - l::wacf_noise_ratio * floor, 0.0) / floor);
        weights[k] = w * w;
    }
    pocketfft::c2r<double>({ac.size()}, {sizeof(std::complex<double>)}, {sizeof(double)}, 0, false, weights.data(),
                           ac.data(), 1.0 / static_cast<double>(ac.size()));
    const double norm = std::max(ac[0], l::db_floor_power);
    const auto lo = std::max<std::size_t>(2, static_cast<std::size_t>(effectiveRate / l::pitch_range_hz[1]));
    const auto hi =
        std::min(ac.size() / 2 - 2, static_cast<std::size_t>(std::ceil(effectiveRate / l::pitch_range_hz[0])));
    const auto localPeak = [&ac](std::size_t k) { return ac[k] > ac[k - 1] && ac[k] >= ac[k + 1]; };
    double maximum = 0.0;
    for (std::size_t k = lo + 1; k < hi; ++k)
        if (localPeak(k))
            maximum = std::max(maximum, ac[k] / norm);
    if (maximum < l::wacf_peak_min)
        return 0.0;

    for (std::size_t k = lo + 1; k < hi; ++k)
    {
        if (!localPeak(k) || ac[k] / norm < l::wacf_first_peak_fraction * maximum)
            continue;
        const double curvature = (ac[k - 1] - 2.0 * ac[k] + ac[k + 1]) / norm;
        const double offset =
            curvature < -1e-12 ? std::clamp(0.5 * ((ac[k - 1] - ac[k + 1]) / norm) / curvature, -0.5, 0.5) : 0.0;
        return effectiveRate / (static_cast<double>(k) + offset);
    }
    return 0.0;
}

struct Partial
{
    double hz;
    double level;
    double snr;
};

Harmonics estimateHarmonics(const voice::Spectrogram& spec, const std::vector<double>& noise,
                            const std::vector<std::size_t>& active, double sampleRate)
{
    Harmonics out;
    const double df = spec.binHz;
    const auto lowBin = static_cast<std::size_t>(l::wacf_band_hz[0] / df);
    const auto highBin = std::min(
        noise.size(),
        static_cast<std::size_t>(std::ceil(std::min(l::wacf_band_hz[1], l::max_rate_fraction * sampleRate) / df)));
    if (highBin <= lowBin + static_cast<std::size_t>(l::wacf_min_bins))
        return out;

    auto inverseSize = std::min(spec.frameLength, static_cast<std::size_t>(l::wacf_fft));
    while (inverseSize / 2 + 1 <= highBin && inverseSize < spec.frameLength)
        inverseSize *= 2;
    const double effectiveRate = df * static_cast<double>(inverseSize);
    std::vector<std::complex<double>> weights(inverseSize / 2 + 1);
    std::vector<double> ac(inverseSize);
    std::vector<double> frequencies;
    std::vector<std::pair<std::size_t, double>> voiced;
    for (const auto frame : active)
    {
        const double f = pitch(spec.power[frame], noise, lowBin, highBin, effectiveRate, weights, ac);
        if (f > 0.0)
        {
            voiced.emplace_back(frame, f);
            frequencies.push_back(f);
        }
    }
    out.voicedFrames = voiced.size();
    if (voiced.size() < l::pitch_min_frames)
        return out;
    out.f0 = dsp::median(std::move(frequencies));

    const auto inlier = [&out](const auto& frame) {
        return frame.second >= out.f0 * l::pitch_inlier_ratio[0] && frame.second <= out.f0 * l::pitch_inlier_ratio[1];
    };
    const bool useInliers = std::count_if(voiced.begin(), voiced.end(), inlier) >= l::harmonic_inlier_min_frames;
    std::array<std::vector<double>, kBands> relative;
    std::array<std::vector<double>, kBands> snr;
    std::vector<double> fundamental;
    const double maxHz = std::min(l::harmonic_max_hz, l::max_rate_fraction * sampleRate);
    const auto bins = std::min(noise.size(), static_cast<std::size_t>(std::ceil(maxHz / df)) + 4);
    for (const auto& frame : voiced)
    {
        if (useInliers && !inlier(frame))
            continue;
        const auto& psd = spec.power[frame.first];
        std::array<Partial, static_cast<std::size_t>(l::harmonic_count)> partials{};
        for (std::size_t h = 0; h < partials.size(); ++h)
        {
            const double hz = frame.second * static_cast<double>(h + 1);
            const bool valid = hz <= maxHz && hz >= 2.0 * df;
            if (!valid && h != 0)
                continue;
            const auto center = std::clamp(static_cast<std::size_t>(std::nearbyint(hz / df)), std::size_t{2}, bins - 3);
            const auto k = static_cast<std::size_t>(
                std::max_element(psd.begin() + center - 1, psd.begin() + center + 2) - psd.begin());
            const double signal = psd[k - 1] + psd[k] + psd[k + 1];
            const double background = std::max(noise[k - 1], l::db_floor_power) +
                                      std::max(noise[k], l::db_floor_power) + std::max(noise[k + 1], l::db_floor_power);
            partials[h] = {valid ? hz : 0.0, db(std::max(signal - background, l::harmonic_noise_fraction * background)),
                           db(signal / background)};
        }
        if (std::count_if(partials.begin(), partials.end(), [](const Partial& p) { return p.hz > 0.0; }) <
            l::harmonic_min_valid)
            continue;

        const Partial* reference = nullptr;
        const Partial* fallback = nullptr;
        for (std::size_t h = 0; h < partials.size(); ++h)
        {
            const auto& p = partials[h];
            if (p.hz >= l::harmonic_ref_hz[0] && p.hz <= l::harmonic_ref_hz[1] &&
                (!reference || p.level > reference->level))
                reference = &p;
            if (h > 0 && p.hz > 0.0 && (!fallback || p.level > fallback->level))
                fallback = &p;
        }
        if (!reference)
            reference = fallback;
        if (!reference || reference->snr < l::harmonic_ref_min_snr_db)
            continue;

        // H1 的兜底仍使用夹紧后的频点，谐波曲线只收有效的频点。
        fundamental.push_back(partials[0].level - reference->level);
        for (const auto& p : partials)
        {
            if (p.hz <= 0.0)
                continue;
            const auto i =
                static_cast<int>(std::nearbyint(std::log10(p.hz / 1000.0) * kBandsPerDecade - kFirstExponent));
            if (i >= 0 && i < static_cast<int>(kBands))
            {
                relative[i].push_back(p.level - reference->level);
                snr[i].push_back(p.snr);
            }
        }
    }
    if (fundamental.size() < l::harmonic_min_frames)
        return out;
    out.fundamental = dsp::median(std::move(fundamental));
    for (std::size_t i = 0; i < kBands; ++i)
    {
        if (relative[i].size() < l::harmonic_bin_min_count)
            continue;
        out.relative[i] = dsp::median(std::move(relative[i]));
        out.snr[i] = dsp::median(std::move(snr[i]));
    }
    return out;
}

struct Point
{
    double x;
    double y;
    double snr;
};

struct Hinge
{
    double cutoff = 0.0;
    double slope = 0.0;
    double attenuation = 0.0;
};

Hinge fitHinge(const BandGrid& grid, const std::vector<Point>& points, std::size_t first,
               const std::array<double, 2>& candidates, const std::array<double, 2>& rightSlope, double minRight)
{
    const auto count = points.size() - first;
    if (count < l::fit_min_left_points + minRight)
        return {};

    double best = std::numeric_limits<double>::infinity();
    double xc = 0.0, a = 0.0, left = 0.0, right = 0.0;
    constexpr double epsilon = 1e-9;
    const double minHinge = points[first].x + std::log2(l::fit_hinge_min_ratio);
    for (auto i = static_cast<std::size_t>(candidates[0]); i <= static_cast<std::size_t>(candidates[1]); ++i)
    {
        const double knot = grid.x[i];
        if (knot <= minHinge)
            continue;
        int nL = 0, nR = 0;
        double u = 0.0, v = 0.0, uu = epsilon, vv = epsilon, y = 0.0, uy = 0.0, vy = 0.0;
        for (std::size_t j = first; j < points.size(); ++j)
        {
            const auto& p = points[j];
            const double d = p.x - knot;
            const double ul = std::min(d, 0.0);
            const double ur = std::max(d, 0.0);
            nL += d <= epsilon;
            nR += d >= -epsilon;
            u += ul;
            v += ur;
            uu += ul * ul;
            vv += ur * ur;
            y += p.y;
            uy += ul * p.y;
            vy += ur * p.y;
        }
        if (nL < l::fit_min_left_points || nR < minRight)
            continue;
        // 两侧基函数的乘积恒为零，消去两侧斜率后直接解公共截距。
        const double denominator = static_cast<double>(count) - u * u / uu - v * v / vv;
        if (denominator <= epsilon)
            continue;
        const double offset = (y - u * uy / uu - v * vy / vv) / denominator;
        const double sl = (uy - u * offset) / uu;
        const double sr = (vy - v * offset) / vv;
        if (sl <= 0.0 || sl <= sr || sr < rightSlope[0] || sr > rightSlope[1])
            continue;
        double rss = 0.0;
        for (std::size_t j = first; j < points.size(); ++j)
        {
            const double d = points[j].x - knot;
            const double error = points[j].y - (offset + sl * std::min(d, 0.0) + sr * std::max(d, 0.0));
            rss += error * error;
        }
        if (rss < best)
        {
            best = rss;
            xc = knot;
            a = offset;
            left = sl;
            right = sr;
        }
    }
    if (!std::isfinite(best))
        return {};

    Curve att{};
    double maxAtt = -std::numeric_limits<double>::infinity();
    for (std::size_t j = first; j < points.size(); ++j)
    {
        att[j] = a + right * (points[j].x - xc) - points[j].y;
        if (points[j].x <= xc + 1e-6)
            maxAtt = std::max(maxAtt, att[j]);
    }
    double crossing = xc;
    const double start = xc + std::log2(l::fit_crossing_start_ratio);
    for (std::size_t j = points.size() - 1; j > first; --j)
    {
        if (points[j].x <= start && att[j] < l::fit_crossing_db && att[j - 1] >= l::fit_crossing_db)
        {
            const double frac = (l::fit_crossing_db - att[j]) / std::max(att[j - 1] - att[j], epsilon);
            crossing = points[j].x + frac * (points[j - 1].x - points[j].x);
            break;
        }
    }
    return {100.0 * std::exp2(crossing), left, maxAtt};
}

void medianSmooth(std::vector<Point>& points)
{
    auto copy = points;
    for (std::size_t i = 1; i + 1 < points.size(); ++i)
    {
        const double a = copy[i - 1].y, b = copy[i].y, c = copy[i + 1].y;
        points[i].y = std::max(std::min(a, b), std::min(std::max(a, b), c));
    }
}

double maxLevel(const std::vector<Point>& points, std::size_t first)
{
    return std::max_element(points.begin() + first, points.end(),
                            [](const Point& a, const Point& b) { return a.y < b.y; })
        ->y;
}

Hinge noiseHinge(const BandGrid& grid, const Curve& noise)
{
    if (dsp::median(std::vector<double>(noise.begin() + kMidFirst, noise.begin() + kMidEnd)) <=
        l::noise_passband_min_db)
        return {};
    std::vector<Point> points;
    for (std::size_t i = 0; i < kMidEnd; ++i)
        if (grid.hz[i] >= l::noise_fit_min_hz)
            points.push_back({grid.x[i], noise[i], 0.0});
    medianSmooth(points);
    std::size_t first = 0;
    if (maxLevel(points, 0) - points[0].y >= l::noise_tail_rise_db)
        while (first + l::fit_noise_smoothing_min_points < points.size() &&
               points[first + 1].y - points[0].y < l::noise_tail_from_start_db &&
               points[first + 1].y - points[first].y < l::noise_tail_step_db)
            ++first;
    return fitHinge(grid, points, first, l::fit_noise_hinge_bins, l::fit_noise_right_slope_db_oct,
                    l::fit_min_right_points);
}

Hinge speechHinge(const BandGrid& grid, const Curve& cleaned, const Curve& snr, double f0)
{
    std::vector<Point> points;
    const double low = std::max(l::speech_fit_min_hz, l::speech_fit_f0_ratio * f0) * l::fit_edge_ratio[0];
    const double high = l::speech_fit_max_hz * l::fit_edge_ratio[1];
    for (std::size_t i = 0; i < kBands; ++i)
        if (grid.hz[i] >= low && grid.hz[i] <= high)
            points.push_back({grid.x[i], cleaned[i], snr[i]});
    medianSmooth(points);

    std::size_t first = 0;
    while (first + l::fit_speech_trim_min_points < points.size() && points[first].snr < l::band_min_snr_db &&
           points[first + 1].snr < l::band_min_snr_db)
        ++first;
    if (first + l::fit_speech_trim_min_points < points.size() &&
        maxLevel(points, first) - points[first].y >= l::speech_tail_rise_db)
        while (first + l::fit_speech_trim_min_points < points.size() &&
               points[first + 1].y - points[first].y < l::speech_tail_step_db &&
               points[first + 1].y - points[0].y < l::speech_tail_from_start_db)
            ++first;
    return fitHinge(grid, points, first, l::fit_speech_hinge_bins, l::fit_voice_right_slope_db_oct,
                    l::fit_min_right_points);
}

Hinge harmonicHinge(const BandGrid& grid, const Harmonics& harmonics)
{
    std::vector<Point> points;
    for (std::size_t i = 0; i < kBands; ++i)
        if (grid.hz[i] <= l::harmonic_fit_max_hz * l::fit_edge_ratio[1] && std::isfinite(harmonics.relative[i]))
            points.push_back({grid.x[i], harmonics.relative[i], harmonics.snr[i]});
    std::size_t first = 0;
    while (first + l::fit_harmonic_trim_min_points < points.size() && points[first].snr < l::band_min_snr_db &&
           points[first + 1].snr < l::band_min_snr_db)
        ++first;
    return fitHinge(grid, points, first, l::fit_harmonic_hinge_bins, l::fit_voice_right_slope_db_oct,
                    l::fit_harmonic_min_right_points);
}

VoiceLowCut classifyVoice(const BandGrid& grid, const Curve& speech, const Curve& noise, const Harmonics& harmonics)
{
    const double f0 = harmonics.f0;
    if (f0 <= 0.0 || harmonics.voicedFrames < l::min_voiced_frames)
        return {LowCutState::Unknown, LowCutReason::NoVoiced, 0.0, f0};

    Curve snr{}, cleaned{}, relative{};
    for (std::size_t i = 0; i < kBands; ++i)
    {
        snr[i] = speech[i] - noise[i];
        const double s = std::pow(10.0, speech[i] / 10.0);
        const double n = std::pow(10.0, noise[i] / 10.0);
        cleaned[i] = db(snr[i] >= l::band_min_snr_db ? std::max(s - n, l::band_noise_fraction * n) : n);
    }
    const double ref = midMax(cleaned);
    for (std::size_t i = 0; i < kBands; ++i)
        relative[i] = cleaned[i] - ref;
    const double checkHz = std::max(l::check_min_hz, f0);
    const bool highF0 = f0 > l::high_f0_hz;
    if (ref - interpolate(noise, checkHz) >= l::check_min_headroom_db &&
        interpolate(relative, checkHz) <= l::check_max_rel_db &&
        (highF0 || interpolate(relative, checkHz * l::check_upper_ratio) <= l::check_upper_max_rel_db))
    {
        double local = 0.0;
        int count = 0;
        for (std::size_t i = 0; i < kBands; ++i)
        {
            if (grid.hz[i] >= checkHz * l::harmonic_local_ratio[0] &&
                grid.hz[i] <= checkHz * l::harmonic_local_ratio[1] && std::isfinite(harmonics.relative[i]))
            {
                local += harmonics.relative[i];
                ++count;
            }
        }
        const bool harmonicsAgree = count > 0 ? local / count <= l::harmonic_local_max_db
                                              : harmonics.fundamental <= l::harmonic_fundamental_max_db;
        if (harmonicsAgree)
        {
            const auto sp = speechHinge(grid, cleaned, snr, f0);
            const auto hm = harmonicHinge(grid, harmonics);
            const bool hasSpeech =
                sp.slope >= l::voice_min_slope_db_oct && sp.attenuation >= l::speech_min_attenuation_db;
            const bool hasHarm =
                hm.slope >= l::voice_min_slope_db_oct && hm.attenuation >= l::harmonic_min_attenuation_db;
            const double cutoff = hasSpeech && hasHarm ? std::sqrt(sp.cutoff * hm.cutoff)
                                  : hasSpeech          ? sp.cutoff
                                  : hasHarm            ? hm.cutoff
                                                       : 0.0;
            if ((sp.cutoff == 0.0 || sp.slope >= l::speech_guard_min_slope_db_oct) &&
                cutoff >= std::max({l::voice_fit_min_hz, l::voice_min_f0_ratio * f0, l::lowcut_min_hz}))
                return {LowCutState::LowCut, LowCutReason::Voice, cutoff, f0};
        }
    }

    if (highF0)
        return {LowCutState::Unknown, LowCutReason::HighF0, 0.0, f0};
    if (interpolate(snr, checkHz) >= l::ok_min_snr_db)
        return {LowCutState::Ok, LowCutReason::None, 0.0, f0};
    return {LowCutState::Unknown,
            midMax(snr) >= l::masked_mid_min_snr_db ? LowCutReason::NoiseMasked : LowCutReason::LowLevel, 0.0, f0};
}

std::vector<double> meanSpectrum(const voice::Spectrogram& spec, const std::vector<std::size_t>& frames)
{
    std::vector<double> out(spec.power.front().size());
    for (const auto frame : frames)
        for (std::size_t k = 0; k < out.size(); ++k)
            out[k] += spec.power[frame][k];
    for (double& v : out)
        v /= static_cast<double>(frames.size());
    return out;
}

Curve medianCleanBands(const BandGrid& grid, const voice::Spectrogram& spec, const std::vector<std::size_t>& clean)
{
    std::array<std::vector<double>, kBands> levels;
    for (const auto frame : clean)
    {
        const auto row = grid.levels(spec.power[frame], spec.binHz);
        for (std::size_t i = 0; i < kBands; ++i)
            levels[i].push_back(row[i]);
    }
    Curve out{};
    for (std::size_t i = 0; i < kBands; ++i)
        out[i] = dsp::median(std::move(levels[i]));
    return out;
}

bool trustsCleanNoise(const voice::Spectrogram& spec, const std::vector<std::size_t>& frames,
                      const std::vector<double>& cleanNoise, const std::vector<double>& wideDb, int minFrames,
                      double maxHz)
{
    voice::PauseGuardDiagnostics guard;
    guard.minFrames = minFrames;
    guard.cleanFrames = static_cast<int>(frames.size());
    std::vector<double> levels;
    for (const auto frame : frames)
        levels.push_back(wideDb[frame]);
    std::vector<double> iqrs;
    const double halfBand = std::pow(10.0, 1.0 / 20.0);
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        const double center = spectrumCenter(i);
        if (kVoiceSpectrumHz[i] < b::pause_guard_iqr_band_hz[0] ||
            kVoiceSpectrumHz[i] > b::pause_guard_iqr_band_hz[1] || center > maxHz)
            continue;
        std::vector<double> band;
        for (const auto frame : frames)
            band.push_back(db(voice::integrateBand(spec.power[frame], spec.binHz, center / halfBand,
                                                   std::min(center * halfBand, spec.binHz * spec.frameLength / 2.0))));
        iqrs.push_back(voice::interquartileRange(std::move(band)));
    }
    // 平稳门（宽带标准差、分频段四分位距）与高频分析同一套；谱形门换成低切自己的一份。
    // 高频那份看 200–1000 Hz 在 80–4000 Hz 里的占比，分辨人声与底噪主要靠底噪在 200 Hz 以下比人声多。
    // 可 200 Hz 以下正是低切切掉的那一段：低切把它切掉，占比就被抬过门槛，防护反而挡住了要找的低切。
    // 这里分子、分母都从人声频带的下沿起算，低切只会从两者减去同一份功率，占比只降不升，不会因低切而不放行。
    // 代价是“停顿里全是人声”与“偏低频的底噪”之间的余量变小，所以底噪判据另要求截止高出基频（见调用处）。
    const double voicePower = voice::integrateBand(cleanNoise, spec.binHz, b::pause_guard_vshare_voice_band_hz[0],
                                                   b::pause_guard_vshare_voice_band_hz[1]);
    const double abovePower = voice::integrateBand(cleanNoise, spec.binHz, b::pause_guard_vshare_voice_band_hz[0],
                                                   std::min(b::pause_guard_vshare_total_band_hz[1], maxHz));
    voice::evaluatePauseGuard(guard, levels, std::move(iqrs), voicePower, abovePower);
    return guard.cleanFrames >= guard.minFrames && guard.wdbStdDb <= b::pause_guard_wdb_std_max_db &&
           guard.bandIqrDb <= b::pause_guard_band_iqr_max_db && guard.vshare4kDb <= l::pause_vshare_max_db;
}
} // namespace

VoiceLowCut analyseVoiceLowCut(const std::vector<double>& samples, double sampleRate)
{
    if (!std::isfinite(sampleRate) || sampleRate < l::min_sample_rate_hz)
        return {LowCutState::Unknown, LowCutReason::SampleRate};
    // 窗长与帧移同步翻倍，192 kHz 与 96 kHz 的帧间隔和频点间距相同。
    const std::size_t size = sampleRate > l::large_fft_max_rate_hz    ? 3
                             : sampleRate >= l::large_fft_min_rate_hz ? 2
                             : sampleRate > l::small_fft_max_rate_hz  ? 1
                                                                      : 0;
    const auto nfft = static_cast<std::size_t>(l::nfft[size]);
    const auto hop = static_cast<std::size_t>(l::hop[size]);
    if (samples.size() < nfft + (static_cast<std::size_t>(l::min_frames) - 1) * hop)
        return {LowCutState::Unknown, LowCutReason::TooShort};
    constexpr VoiceLowCut invalidInput{LowCutState::Unknown, LowCutReason::InvalidInput};
    if (voice::hasNonFiniteSamples(samples))
        return invalidInput;

    auto spec = voice::spectrogramSamples(samples, sampleRate, nfft, hop);
    const double maxHz = l::max_rate_fraction * sampleRate;
    const auto widePower = [&](const std::vector<double>& spectrum) {
        return voice::integrateBand(spectrum, spec.binHz, l::wide_band_hz[0], std::min(l::wide_band_hz[1], maxHz));
    };
    std::vector<double> wideDb;
    const double scale = 2.0 / (sampleRate * spec.windowPower);
    for (auto& row : spec.power)
    {
        for (double& p : row)
        {
            p *= scale;
            if (!std::isfinite(p))
                return invalidInput;
        }
        const double power = widePower(row);
        if (!std::isfinite(power))
            return invalidInput;
        wideDb.push_back(db(power));
    }

    constexpr VoiceLowCut noPause{LowCutState::Unknown, LowCutReason::NoPause};
    const double activeGate = dsp::percentile(wideDb, l::active_pct) - l::active_within_db;
    const double quietGate = dsp::percentile(wideDb, l::quiet_pct);
    const auto minRun =
        static_cast<std::size_t>(std::min(std::nearbyint(b::pause_guard_min_run_ms / (spec.hopSeconds * 1000.0)),
                                          static_cast<double>(wideDb.size() + 1)));
    const auto cleanRuns = voice::findBandwidthCleanRuns(wideDb, minRun);
    std::vector<std::size_t> active, quiet, clean;
    for (std::size_t t = 0; t < wideDb.size(); ++t)
    {
        if (wideDb[t] >= activeGate)
            active.push_back(t);
        if (wideDb[t] <= quietGate)
            quiet.push_back(t);
        if (cleanRuns.mask[t])
            clean.push_back(t);
    }
    if (active.size() < l::min_active_frames || quiet.size() < l::min_quiet_frames)
        return noPause;

    const auto speech = meanSpectrum(spec, active);
    auto noise = meanSpectrum(spec, quiet);
    double wideNoiseDb = db(widePower(noise));
    const auto minClean = std::max(static_cast<std::size_t>(l::clean_min_frames), minRun);
    bool guardPassed = false;
    if (clean.size() >= minClean)
    {
        auto cleanNoise = meanSpectrum(spec, clean);
        const double cleanDb = db(widePower(cleanNoise));
        guardPassed = trustsCleanNoise(spec, clean, cleanNoise, wideDb, static_cast<int>(minClean), maxHz);
        if (cleanDb < wideNoiseDb - l::clean_noise_advantage_db)
        {
            wideNoiseDb = cleanDb;
            noise = std::move(cleanNoise);
        }
    }
    if (db(widePower(speech)) - wideNoiseDb < l::min_quiet_gap_db)
        return noPause;

    const BandGrid grid;
    const auto harmonics = estimateHarmonics(spec, noise, active, sampleRate);
    if (guardPassed)
    {
        // 截止要像人声判据一样高出基频：停顿里若全是说话人自己的声音，底噪谱的下沿就落在基频附近。
        // 基频测不出时（没有够多的有声帧）不加这一条。
        const auto fit = noiseHinge(grid, medianCleanBands(grid, spec, clean));
        const double minHz = std::max({l::path_fit_min_hz, l::lowcut_min_hz, l::voice_min_f0_ratio * harmonics.f0});
        if (fit.cutoff >= minHz && fit.slope >= l::path_min_slope_db_oct &&
            fit.attenuation >= l::path_min_attenuation_db)
            return {LowCutState::LowCut, LowCutReason::Path, fit.cutoff, harmonics.f0};
    }
    return classifyVoice(grid, grid.levels(speech, spec.binHz), grid.levels(noise, spec.binHz), harmonics);
}

void tintVoiceLowCut(const VoiceLowCut& lowCut, std::array<SpectrumTone, kVoiceSpectrumBands>& tones)
{
    if (lowCut.state != LowCutState::LowCut)
        return;
    const double bottom = lowCut.f0Hz > 0.0 ? lowCut.f0Hz * l::tint_min_f0_ratio : l::tint_fallback_hz;
    const double top = lowCut.lowCutHz * l::tint_max_cutoff_ratio;
    for (std::size_t i = 0; i < tones.size(); ++i)
    {
        const double center = spectrumCenter(i);
        if (center >= bottom && center <= top)
            tones[i] = SpectrumTone::Missing;
    }
}
} // namespace miciri::core
