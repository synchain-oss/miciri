// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <array>
#include <cmath>

#include "Synth.h"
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

TEST_CASE("安静步：门限关上的一段里有前级插件的残留时，带宽读数不变")
{
    constexpr double fs = 48000.0;
    auto gated = lowpass(whiteNoise(static_cast<std::size_t>(2.0 * fs), 0.001, 42), fs, 8000.0);
    quantize(gated);
    std::fill(gated.begin() + static_cast<std::ptrdiff_t>(0.5 * fs),
              gated.begin() + static_cast<std::ptrdiff_t>(1.7 * fs), 0.0);
    auto residue = gated;
    mix(residue, whiteNoise(residue.size(), fromDb(-200.0), 43));
    const auto want = analyseNoiseBandwidth(gated, fs);
    const auto got = analyseNoiseBandwidth(residue, fs);
    REQUIRE(want.verdict.state == BandwidthState::Cutoff);
    CHECK(got.verdict.state == want.verdict.state);
    CHECK(got.measures.cutoffHz == within(want.measures.cutoffHz, 1.0));
    for (std::size_t i = 0; i < want.measures.levelDb.size(); ++i)
        CHECK(got.measures.levelDb[i] == within(want.measures.levelDb[i], 0.01));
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
