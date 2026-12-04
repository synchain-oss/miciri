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
    const auto band = [binHz = sampleRate / static_cast<double>(nfft)](const std::vector<double>& spectrum,
                                                                       const std::array<double, 2>& hz) {
        return voice::integrateBand(spectrum, binHz, hz[0], hz[1]);
    };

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
    else if (m.hfRatioDb >= b::hf_ratio_boundary_db && m.hfOverNoiseDb >= b::ok_hf_over_noise_min_db)
        result.state = VoiceBandwidthState::Ok;
    else
        result.unknownReason = VoiceBandwidthUnknown::LowLevel;
    return result;
}
} // namespace miciri::core
