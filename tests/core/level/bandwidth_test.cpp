// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <array>
#include <cmath>

#include "Synth.h"
#include "core/voice/VoiceSynth.h"
#include "noise/Bandwidth.h"

using namespace miciri::core;
using namespace miciri::testing;

namespace
{
// 各层独立随机值以倍频程间隔更新，叠加后功率随频率下降。
std::vector<double> pinkNoise(std::size_t count)
{
    Rng rng(143);
    std::array<double, 12> held{};
    std::vector<double> x(count);
    for (std::size_t i = 0; i < count; ++i)
    {
        double sum = 0.0;
        for (std::size_t j = 0; j < held.size(); ++j)
        {
            if (i % (std::size_t{1} << j) == 0)
                held[j] = rng.uniform() - 0.5;
            sum += held[j];
        }
        x[i] = 0.002 * sum;
    }
    return x;
}

// 居中卷积的线性相位低通。边缘用环绕取样，避免两端跳变污染测量。
std::vector<double> lowpass(const std::vector<double>& x, double fs, double hz)
{
    constexpr int half = 256;
    const double width = 2.0 * hz / fs;
    std::vector<double> taps;
    for (int j = -half; j <= half; ++j)
    {
        const double phase = kPi * j / half;
        const double window = 0.42 + 0.5 * std::cos(phase) + 0.08 * std::cos(2.0 * phase);
        taps.push_back(window * (j == 0 ? width : std::sin(kPi * j * width) / (kPi * j)));
    }
    std::vector<double> padded(x.end() - half, x.end());
    padded.insert(padded.end(), x.begin(), x.end());
    padded.insert(padded.end(), x.begin(), x.begin() + half);
    std::vector<double> y(x.size());
    for (std::size_t i = 0; i < x.size(); ++i)
        for (std::size_t k = 0; k < taps.size(); ++k)
            y[i] += taps[k] * padded[i + k];
    return y;
}

void quantize(std::vector<double>& x)
{
    constexpr double steps = 32768.0;
    Rng rng(321);
    for (double& sample : x)
    {
        const double first = rng.uniform();
        sample = std::round(sample * steps + first - rng.uniform()) / steps;
    }
}

std::vector<double> speech(double fs)
{
    auto x = whiteNoise(static_cast<std::size_t>(3.0 * fs), 1e-5, 17);
    for (double start : {0.4, 1.2, 2.0})
    {
        addNoiseBurst(x, fs, start, 0.24, 0.03, 84);
        addVowel(x, fs, start + 0.25, 0.25, 130.0, 0.03);
    }
    return x;
}
} // namespace

TEST_CASE("安静步能估计陡峭的高频截止")
{
    for (const double fs : {44100.0, 48000.0, 96000.0})
    {
        const auto white = whiteNoise(static_cast<std::size_t>(fs), 0.001, 42);
        for (const double hz : {4000.0, 8000.0, 11025.0, 16000.0})
        {
            CAPTURE(fs, hz);
            auto x = lowpass(white, fs, hz);
            quantize(x);
            const auto r = analyseNoiseBandwidth(x, fs);
            CHECK(r.verdict.state == BandwidthState::Cutoff);
            CHECK(r.verdict.source == BandwidthSource::Noise);
            CHECK(r.measures.cutoffHz == within(hz, 0.05 * hz));
        }
    }
    auto pink = lowpass(pinkNoise(48000), 48000.0, 8000.0);
    quantize(pink);
    const auto r = analyseNoiseBandwidth(pink, 48000.0);
    CHECK(r.verdict.state == BandwidthState::Cutoff);
    CHECK(r.measures.cutoffHz == within(8000.0, 400.0));
}

TEST_CASE("安静步按测量余量给结论")
{
    constexpr double fs = 48000.0;
    auto x = whiteNoise(48000, 0.001, 54);
    auto full = x;
    quantize(full);
    CHECK(analyseNoiseBandwidth(full, fs).verdict.state == BandwidthState::Ok);
    auto limited = lowpass(x, fs, 20000.0);
    quantize(limited);
    CHECK(analyseNoiseBandwidth(limited, fs).verdict.state == BandwidthState::Ok);
    auto wide = lowpass(whiteNoise(96000, 0.001, 54), 96000.0, 20000.0);
    quantize(wide);
    CHECK(analyseNoiseBandwidth(wide, 96000.0).verdict.state == BandwidthState::Ok);
    const auto low = lowpass(x, fs, 300.0);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] -= low[i];
    quantize(x);
    const auto r = analyseNoiseBandwidth(x, fs);
    CHECK(r.verdict.state == BandwidthState::Ok);
    CHECK(r.measures.marginDb >= 10.0);
    CHECK(r.measures.levelDb.front() > -150.0);
    auto faint = whiteNoise(48000, 2e-5, 42);
    quantize(faint);
    const auto weak = analyseNoiseBandwidth(faint, fs);
    CHECK(weak.verdict.state == BandwidthState::Unknown);
    CHECK(weak.measures.marginDb < 10.0);
    CHECK(analyseNoiseBandwidth(std::vector<double>(48000), fs).verdict.state == BandwidthState::Unknown);
}

TEST_CASE("朗读只能补报截止")
{
    constexpr double fs = 48000.0;
    auto x = speech(fs);
    auto limited = lowpass(x, fs, 11025.0);
    auto shelf = limited;
    for (std::size_t i = 0; i < x.size(); ++i)
        shelf[i] += 0.02 * x[i]; // 高频明显变弱，但仍高于停顿时的底噪
    quantize(shelf);
    CHECK(analyseSpeechBandwidth(shelf, fs).verdict.state == BandwidthState::Unknown);
    quantize(limited);
    const auto r = analyseSpeechBandwidth(limited, fs);
    CHECK(r.verdict.state == BandwidthState::Cutoff);
    CHECK(r.verdict.source == BandwidthSource::Speech);
    CHECK(r.measures.cutoffHz == within(11025.0, 0.05 * 11025.0));
    quantize(x);
    CHECK(analyseSpeechBandwidth(x, fs).verdict.state == BandwidthState::Unknown);
}

TEST_CASE("数字静音保留朗读帧的时间间隔", "[bandwidth-pauses]")
{
    auto reading = [](double duration, bool filtered) {
        constexpr double fs = 48000.0;
        constexpr std::size_t block = 12000;
        constexpr double onset = 0.05;
        constexpr std::ptrdiff_t filterTail = 144;
        std::vector<double> burst(block);
        addNoiseBurst(burst, fs, onset, duration, 0.03, 84);
        if (filtered)
            burst = lowpass(burst, fs, 11025.0);
        quantize(burst);
        std::vector<double> x(block);
        quantize(x); // 保留少量非零的安静帧，供停顿谱估计
        for (int i = 0; i < 12; ++i)
        {
            x.insert(x.end(), burst.begin() + static_cast<std::ptrdiff_t>(onset * fs) - filterTail,
                     burst.begin() + static_cast<std::ptrdiff_t>((onset + duration) * fs) + filterTail);
            x.resize(x.size() + block); // 噪声门后的停顿是精确数字零
        }
        return analyseSpeechBandwidth(x, fs);
    };
    const auto cut = reading(0.15, true);
    CHECK(cut.verdict.state == BandwidthState::Cutoff);
    CHECK(cut.measures.cutoffHz == within(11025.0, 0.05 * 11025.0));
    CHECK(reading(0.15, false).verdict.state == BandwidthState::Unknown);
    // 单个短擦音不够长，隔着数字静音的几段也不能拼成一个齿音。
    CHECK(reading(0.018, true).verdict.state == BandwidthState::Unknown);
}

TEST_CASE("安静步支持 22.05 与 192 kHz")
{
    for (const auto fs : {22050.0, 192000.0})
    {
        CAPTURE(fs);
        auto x = whiteNoise(static_cast<std::size_t>(fs), 0.001, 42);
        auto cut = lowpass(x, fs, 8000.0);
        quantize(cut);
        const auto r = analyseNoiseBandwidth(cut, fs);
        CHECK(r.verdict.state == BandwidthState::Cutoff);
        CHECK(r.measures.cutoffHz == within(8000.0, 400.0));
        quantize(x);
        CHECK(analyseNoiseBandwidth(x, fs).verdict.state == BandwidthState::Ok);
    }
}

TEST_CASE("192 kHz 朗读可跨频带分摊宽频点的功率", "[speech-rate-high]")
{
    constexpr double fs = 192000.0;
    constexpr double cutoffHz = 11025.0;
    auto x = speech(fs);
    auto cut = lowpass(x, fs, cutoffHz);
    quantize(cut);
    const auto r = analyseSpeechBandwidth(cut, fs);
    CAPTURE(r.measures.cutoffHz, r.measures.marginDb);
    CHECK(r.verdict.state == BandwidthState::Cutoff);
    CHECK(std::isfinite(r.measures.cutoffHz));
    // 2.5 kHz 附近的 1/12 倍频程带比 FFT 频点间距窄。本信号的截止误差约 43 Hz，容许一个频点间距。
    CHECK(r.measures.cutoffHz == within(cutoffHz, 187.5));

    quantize(x);
    CHECK(analyseSpeechBandwidth(x, fs).verdict.state == BandwidthState::Unknown);
}

TEST_CASE("22.05 kHz 朗读在缩短的信噪比频带上给出有限结果", "[speech-rate-low]")
{
    constexpr double fs = 22050.0;
    constexpr double cutoffHz = 8000.0;
    auto cut = lowpass(speech(fs), fs, cutoffHz);
    quantize(cut);
    const auto r = analyseSpeechBandwidth(cut, fs);
    CAPTURE(r.measures.cutoffHz, r.measures.marginDb);
    // 信噪比统计只到 0.9 × Nyquist（约 9.92 kHz）。这个样本的活跃帧信噪比充足，
    // 但 8 kHz 低通后的擦音未留下足够的合格齿音帧，因此测不出截止。
    CHECK(r.measures.marginDb >= 10.0);
    CHECK(r.verdict.state == BandwidthState::Unknown);
    CHECK(std::isfinite(r.measures.cutoffHz));
    CHECK(r.measures.cutoffHz == 0.0);
}
