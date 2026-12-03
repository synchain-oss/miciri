// SPDX-License-Identifier: GPL-3.0-or-later
#include "voice/VoiceBandwidth.h"

#include <algorithm>
#include <array>
#include <cmath>

#include "config/Thresholds.h"
#include "voice/VoiceDsp.h"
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

double db(double power)
{
    return 10.0 * std::log10(std::max(power, b::db_floor_power));
}

std::size_t framesForMs(double ms, double sampleRate)
{
    // 毫秒折成帧数，四舍五入。先乘后除：48 kHz 下 40 ms 恰为 7.5 帧，经 hop 毫秒数再除会因舍入落到 7.4999…
    return static_cast<std::size_t>(std::floor(ms * sampleRate / (b::hop * 1000.0) + 0.5));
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
    std::vector<double> clean;
    const auto* input = &samples;
    if (hasInvalidSamples)
    {
        clean.resize(samples.size());
        std::transform(samples.begin(), samples.end(), clean.begin(), dsp::finiteOrZero);
        input = &clean;
    }

    auto spec = voice::spectrogramSamples(*input, sampleRate, nfft, hop);
    const auto band = [binHz = spec.binHz](const std::vector<double>& spectrum, const std::array<double, 2>& hz) {
        return voice::integrateBand(spectrum, binHz, hz[0], hz[1]);
    };

    // 共用短时谱给出 |X|²；这里换算成单边功率谱密度，频带积分时再乘 bin 宽。
    const double psdScale = 2.0 / (sampleRate * spec.windowPower);
    std::vector<double> wide(frames);
    std::vector<double> wideDb(frames);
    for (std::size_t t = 0; t < frames; ++t)
    {
        for (double& v : spec.power[t])
            v *= psdScale;
        wide[t] = band(spec.power[t], b::wide_band_hz);
        if (!std::isfinite(wide[t]))
        {
            result.unknownReason = VoiceBandwidthUnknown::LowLevel;
            return result;
        }
        wideDb[t] = db(wide[t]);
    }

    const double activeGate = dsp::percentile(wideDb, b::active_pct) - b::active_within_db;
    const double quietGate = dsp::percentile(wideDb, b::quiet_pct);
    std::vector<double> active(spec.power.front().size());
    std::vector<double> noise(active.size());
    double activeWide = 0.0;
    double quietWide = 0.0;
    auto& m = result.measures;
    for (std::size_t t = 0; t < frames; ++t)
    {
        const auto& spectrum = spec.power[t];
        if (wideDb[t] >= activeGate)
        {
            ++m.activeFrames;
            activeWide += wide[t];
            for (std::size_t k = 0; k < active.size(); ++k)
                active[k] += spectrum[k];
        }
        if (wideDb[t] <= quietGate)
        {
            ++m.quietFrames;
            quietWide += wide[t];
            for (std::size_t k = 0; k < noise.size(); ++k)
                noise[k] += spectrum[k];
        }
    }
    for (std::size_t k = 0; k < active.size(); ++k)
    {
        active[k] /= m.activeFrames;
        noise[k] /= m.quietFrames;
    }
    m.quietGapDb = db(activeWide / m.activeFrames) - db(quietWide / m.quietFrames);

    const double noiseSibilant = band(noise, b::sibilant_band_hz);
    std::vector<bool> on(frames);
    for (std::size_t t = 0; t < frames; ++t)
    {
        const auto& spectrum = spec.power[t];
        const double h = band(spectrum, b::sibilant_band_hz);
        // 全零帧（数字静音）不算擦音：安静帧也是全零时噪声参考为 0，三条比较对全零帧会恒成立
        on[t] = wide[t] > 0.0 && h >= b::sibilant_over_noise_ratio * noiseSibilant &&
                h >= b::sibilant_over_low_ratio * band(spectrum, b::sibilant_low_band_hz) &&
                h >= b::sibilant_over_mid_ratio * band(spectrum, b::sibilant_mid_band_hz);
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

    if (m.quietFrames < b::quiet_min_frames || m.quietGapDb < b::quiet_gap_min_db)
        result.unknownReason = VoiceBandwidthUnknown::NoPause;
    else if (m.sibilantFrames < b::sibilant_min_frames)
        result.unknownReason = VoiceBandwidthUnknown::FewSibilants;
    else if (hasInvalidSamples)
        result.unknownReason = VoiceBandwidthUnknown::LowLevel;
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
    return result;
}
} // namespace miciri::core
