// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include "core/level/Synth.h"
#include "voice/VoiceDsp.h"

namespace miciri::testing
{
inline constexpr double kVoiceBandwidthRate = 48000.0;

inline std::vector<double> bandwidthSpeech(bool sibilants = true, bool pauses = true, double f0 = 150.0)
{
    constexpr double fs = kVoiceBandwidthRate;
    constexpr std::size_t syllables = 4;
    constexpr std::size_t vowelSamples = 7680;
    constexpr std::size_t sibilantSamples = 7200;
    constexpr std::size_t pauseSamples = 7200;
    constexpr std::size_t rampSamples = 240;
    const std::size_t cell = vowelSamples + sibilantSamples + (pauses ? pauseSamples : 0);
    std::vector<double> out(syllables * cell);

    // 擦音以 4–9 kHz 为主，另混少量宽带分量保留高频。
    const auto noise = whiteNoise(out.size(), 1.0, 715);
    const auto band = core::voice::filtered(core::voice::bandpass(4, 4000.0, 9000.0, fs), noise);
    double peak = 0.0;
    for (std::size_t i = 0; i < out.size(); ++i)
    {
        const std::size_t pos = i % cell;
        if (pos >= vowelSamples + sibilantSamples)
            continue;
        const bool fricative = sibilants && pos >= vowelSamples;
        double value = 0.0;
        if (fricative)
            value = 0.8 * (band[i] + 0.12 * noise[i]);
        else
            for (int h = 1; h <= 12; ++h)
                value += std::sin(2.0 * kPi * f0 * h * static_cast<double>(i) / fs) / (h * h);

        const std::size_t start = fricative ? vowelSamples : 0;
        const std::size_t end = sibilants && !fricative ? vowelSamples : vowelSamples + sibilantSamples;
        const double ramp = static_cast<double>(std::min({pos - start, end - pos - 1, rampSamples})) / rampSamples;
        out[i] = ramp * value;
        peak = std::max(peak, std::abs(out[i]));
    }
    for (double& v : out)
        v *= fromDb(-12.0) / peak;
    return out;
}

inline void addBandwidthFloor(std::vector<double>& x)
{
    mix(x, whiteNoise(x.size(), 0.00025, 282));
}

// 在指定频率处为 -6 dB 的数字巴特沃斯低通，双线性变换前预畸变。
inline std::vector<double> bandwidthLowpass(const std::vector<double>& x, int order, double hz)
{
    const double corner = std::tan(kPi * hz / kVoiceBandwidthRate) / std::pow(std::pow(10.0, 0.6) - 1.0, 0.5 / order);
    const double omega = 2.0 * std::atan(corner);
    const double c = std::cos(omega);
    std::vector<core::dsp::Biquad> stages;
    for (int k = 0; k < order / 2; ++k)
    {
        const double alpha = std::sin(omega) * std::cos(kPi * (2 * k + 1) / (2 * order));
        const double a0 = 1.0 + alpha;
        const double b0 = (1.0 - c) / (2.0 * a0);
        stages.push_back({b0, 2.0 * b0, b0, -2.0 * c / a0, (1.0 - alpha) / a0});
    }
    return core::voice::filtered(core::dsp::BiquadCascade(std::move(stages)), x);
}
} // namespace miciri::testing
