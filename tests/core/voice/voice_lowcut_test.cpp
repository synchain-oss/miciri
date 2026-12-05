// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators.hpp>

#include <limits>

#include "VoiceSynth.h"
#include "voice/VoiceDsp.h"
#include "voice/VoiceLowCut.h"

using namespace miciri::core;
using namespace miciri::testing;

namespace
{
std::vector<double> makeTake(double fs, double f0 = 120.0, bool pause = true)
{
    auto x = whiteNoise(static_cast<std::size_t>(4.0 * fs), 0.001, 27);
    if (pause)
    {
        addVowel(x, fs, 0.4, 0.9, f0 * 0.97, 0.3, 0.04);
        addVowel(x, fs, 1.6, 0.9, f0, 0.3, 0.04);
        addVowel(x, fs, 2.8, 0.9, f0 * 1.03, 0.3, 0.04);
    }
    else
        addVowel(x, fs, 0.0, 4.0, f0, 0.3);
    return x;
}

std::vector<double> highpass(std::vector<double> x, int order, double cutoff, double fs)
{
    if (order > 1)
        return voice::filtered(voice::highpass(order, cutoff, fs), x);
    const double k = std::tan(kPi * cutoff / fs);
    const double b = 1.0 / (1.0 + k);
    double previousIn = 0.0;
    double previousOut = 0.0;
    for (double& v : x)
    {
        const double out = b * (v - previousIn) + (2.0 * b - 1.0) * previousOut;
        previousIn = v;
        previousOut = out;
        v = out;
    }
    return x;
}
} // namespace

TEST_CASE("人声低频缺失检出陡峭高通")
{
    const double fs = GENERATE(16000.0, 44100.0, 48000.0, 96000.0);
    const int order = GENERATE(4, 8);
    const double cutoff = GENERATE(300.0, 400.0);
    CAPTURE(fs, order, cutoff);
    const auto r = analyseVoiceLowCut(highpass(makeTake(fs), order, cutoff, fs), fs);
    REQUIRE(r.state == LowCutState::LowCut);
    CHECK(std::abs(std::log2(r.lowCutHz / cutoff)) <= 1.0 / 3.0);
    CHECK(r.lowCutHz >= 260.0);
    CHECK(std::abs(r.f0Hz - 120.0) < 5.0);
}

TEST_CASE("人声低频分析支持 8 kHz")
{
    constexpr double fs = 8000.0;
    const auto x = highpass(makeTake(fs), 4, 400.0, fs);
    const auto r = analyseVoiceLowCut(x, fs);
    REQUIRE(r.state == LowCutState::LowCut);
    CHECK(std::abs(std::log2(r.lowCutHz / 400.0)) <= 1.0 / 3.0);
    CHECK(analyseVoiceLowCut(x, fs - 1.0).reason == LowCutReason::NoPause);
    auto invalid = x;
    invalid.back() = std::numeric_limits<double>::infinity();
    CHECK(analyseVoiceLowCut(invalid, fs).reason == LowCutReason::NoPause);
}

TEST_CASE("底噪未经高通时从人声谱检出低频缺失")
{
    constexpr double fs = 48000.0;
    const auto samples = makeTake(fs);
    const auto noise = whiteNoise(samples.size(), 0.001, 27);
    const auto filteredNoise = highpass(noise, 8, 400.0, fs);
    auto x = highpass(samples, 8, 400.0, fs);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] += noise[i] - filteredNoise[i];
    const auto r = analyseVoiceLowCut(x, fs);
    REQUIRE(r.state == LowCutState::LowCut);
    CHECK(r.reason == LowCutReason::Voice);
    CHECK(std::abs(std::log2(r.lowCutHz / 400.0)) <= 1.0 / 3.0);
}

TEST_CASE("人声低频缺失检出窄带并从基频开始上色")
{
    constexpr double fs = 16000.0;
    const auto x = voice::filtered(voice::bandpass(4, 300.0, 3400.0, fs), makeTake(fs));
    const auto r = analyseVoiceLowCut(x, fs);
    REQUIRE(r.state == LowCutState::LowCut);
    std::array<SpectrumTone, kVoiceSpectrumBands> tones{};
    tones.back() = SpectrumTone::Missing;
    tintVoiceLowCut(r, tones);
    CHECK(tones[6] == SpectrumTone::None); // 100 Hz
    CHECK(tones[7] == SpectrumTone::Missing); // 125 Hz
    CHECK(tones[10] == SpectrumTone::Missing); // 250 Hz
    CHECK(tones[13] == SpectrumTone::None); // 500 Hz
    CHECK(tones.back() == SpectrumTone::Missing);

    tones.fill(SpectrumTone::None);
    auto withoutPitch = r;
    withoutPitch.f0Hz = 0.0;
    tintVoiceLowCut(withoutPitch, tones);
    CHECK(tones[5] == SpectrumTone::None);
    CHECK(tones[6] == SpectrumTone::Missing);
}

TEST_CASE("人声低频缺失排除低截止和缓滚降")
{
    constexpr double fs = 48000.0;
    const auto x = makeTake(fs);
    CHECK(analyseVoiceLowCut(x, fs).state == LowCutState::Ok);
    CHECK(analyseVoiceLowCut(highpass(x, 4, 150.0, fs), fs).state != LowCutState::LowCut);
    CHECK(analyseVoiceLowCut(highpass(x, 4, 200.0, fs), fs).state != LowCutState::LowCut);
    CHECK(analyseVoiceLowCut(highpass(x, 4, 250.0, fs), fs).state != LowCutState::LowCut);
    CHECK(analyseVoiceLowCut(highpass(x, 1, 300.0, fs), fs).state != LowCutState::LowCut);
    CHECK(analyseVoiceLowCut(highpass(x, 2, 300.0, fs), fs).state != LowCutState::LowCut);
}

TEST_CASE("人声低频缺失保护高基频、无停顿及被遮蔽的输入")
{
    constexpr double fs = 48000.0;
    const auto highPitch = analyseVoiceLowCut(makeTake(fs, 260.0), fs);
    CHECK(highPitch.state == LowCutState::Unknown);
    CHECK(highPitch.reason == LowCutReason::HighF0);
    CHECK(std::abs(highPitch.f0Hz - 260.0) < 10.0);
    const auto continuous = analyseVoiceLowCut(makeTake(fs, 120.0, false), fs);
    CHECK(continuous.state == LowCutState::Unknown);
    CHECK(continuous.reason == LowCutReason::NoPause);

    auto x = makeTake(fs);
    const auto noise = voice::filtered(voice::bandpass(4, 50.0, 120.0, fs), whiteNoise(x.size(), 0.001, 27));
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] += (fromDb(25.0) - 1.0) * noise[i];
    CHECK(analyseVoiceLowCut(x, fs).state != LowCutState::LowCut);
}
