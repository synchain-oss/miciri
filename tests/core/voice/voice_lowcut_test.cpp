// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators.hpp>

#include <fstream>
#include <limits>
#include <string>

#include "VoiceBandwidthSynth.h"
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

std::vector<double> voiceOnlyHighpass(double fs)
{
    const auto samples = makeTake(fs);
    const auto noise = whiteNoise(samples.size(), 0.001, 27);
    const auto filteredNoise = highpass(noise, 8, 400.0, fs);
    auto x = highpass(samples, 8, 400.0, fs);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] += noise[i] - filteredNoise[i];
    return x;
}

std::vector<double> telephoneTake(double fs)
{
    return voice::filtered(voice::bandpass(4, 300.0, 3400.0, fs), makeTake(fs));
}

// 偏低频的底噪：白噪声上叠 1 kHz 与 60 Hz 两路一阶低通噪声，停顿里 80–200 Hz 的能量多。
// 低切把这一段切掉后，200–1000 Hz 在 80–4000 Hz 里的占比随之升高，正好越过高频分析的谱形门。
std::vector<double> lowFloorTake(double fs, double f0)
{
    const auto n = static_cast<std::size_t>(4.0 * fs);
    auto x = whiteNoise(n, 0.001, 27);
    const auto mid = lowpassNoise(fs, n, 0.0015, 1000.0, 41);
    const auto rumble = lowpassNoise(fs, n, 0.002, 60.0, 43);
    for (std::size_t i = 0; i < n; ++i)
        x[i] += mid[i] + rumble[i];
    addVowel(x, fs, 0.4, 0.9, f0 * 0.97, 0.3, 0.04);
    addVowel(x, fs, 1.6, 0.9, f0, 0.3, 0.04);
    addVowel(x, fs, 2.8, 0.9, f0 * 1.03, 0.3, 0.04);
    return x;
}
} // namespace

TEST_CASE("人声低频缺失检出陡峭高通")
{
    const double fs = GENERATE(16000.0, 44100.0, 48000.0, 96000.0, 176400.0, 192000.0);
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
}

TEST_CASE("人声低频区分采样率、长度和非法样本缺测")
{
    constexpr double fs = 8000.0;
    auto x = makeTake(fs);
    CHECK(analyseVoiceLowCut(x, fs - 1.0).reason == LowCutReason::SampleRate);
    CHECK(analyseVoiceLowCut(x, std::numeric_limits<double>::infinity()).reason == LowCutReason::SampleRate);
    CHECK(analyseVoiceLowCut({}, fs).reason == LowCutReason::TooShort);
    x.back() = std::numeric_limits<double>::infinity();
    CHECK(analyseVoiceLowCut(x, fs).reason == LowCutReason::InvalidInput);
    x.back() = std::numeric_limits<double>::quiet_NaN();
    CHECK(analyseVoiceLowCut(x, fs).reason == LowCutReason::InvalidInput);
}

TEST_CASE("人声低频在 96 kHz 以上使用更长的窗和帧移")
{
    constexpr std::size_t minSamples = 8192 + 9 * 2048;
    const std::vector<double> shortTake(minSamples - 1, 0.0);
    const std::vector<double> longTake(minSamples, 0.0);
    CHECK(analyseVoiceLowCut(shortTake, 96000.0).reason == LowCutReason::NoPause);
    CHECK(analyseVoiceLowCut(shortTake, 96001.0).reason == LowCutReason::TooShort);
    CHECK(analyseVoiceLowCut(shortTake, 192000.0).reason == LowCutReason::TooShort);
    CHECK(analyseVoiceLowCut(longTake, 192000.0).reason == LowCutReason::NoPause);
}

TEST_CASE("底噪未经高通时从人声谱检出低频缺失")
{
    constexpr double fs = 48000.0;
    const auto r = analyseVoiceLowCut(voiceOnlyHighpass(fs), fs);
    REQUIRE(r.state == LowCutState::LowCut);
    CHECK(r.reason == LowCutReason::Voice);
    CHECK(std::abs(std::log2(r.lowCutHz / 400.0)) <= 1.0 / 3.0);
}

TEST_CASE("人声低频缺失检出窄带并从基频开始上色")
{
    constexpr double fs = 16000.0;
    const auto r = analyseVoiceLowCut(telephoneTake(fs), fs);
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
    const double fs = GENERATE(48000.0, 176400.0, 192000.0);
    CAPTURE(fs);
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

TEST_CASE("偏低频的底噪被低切后，停顿防护不挡底噪判据")
{
    // 8 阶高通：底噪偏低频时，缓的高通会把测得的 3 dB 交点往下拖，这里只考防护，不考交点。
    constexpr double fs = 48000.0;
    const double f0 = GENERATE(170.0, 190.0);
    CAPTURE(f0);
    const auto x = lowFloorTake(fs, f0);
    const auto plain = analyseVoiceLowCut(x, fs);
    CHECK(plain.state == LowCutState::Ok);
    CHECK(std::abs(plain.f0Hz - f0) < 10.0);

    const auto r = analyseVoiceLowCut(highpass(x, 8, 300.0, fs), fs);
    REQUIRE(r.state == LowCutState::LowCut);
    CHECK(r.reason == LowCutReason::Path);
    CHECK(std::abs(std::log2(r.lowCutHz / 300.0)) <= 1.0 / 3.0);
    CHECK(r.lowCutHz >= 260.0);
}

TEST_CASE("底噪判据的截止不高出基频足够多时不报")
{
    // 停顿里若全是人声，底噪谱的下沿就是人声自己的基频；截止必须像人声判据一样高出基频 15% 以上。
    constexpr double fs = 48000.0;
    // 8 阶 270 Hz 高通在白噪声底噪上测得约 300 Hz，低于 280 Hz 基频的 1.15 倍。
    const auto r = analyseVoiceLowCut(highpass(makeTake(fs, 280.0), 8, 270.0, fs), fs);
    CAPTURE(r.lowCutHz, r.f0Hz);
    CHECK(r.state != LowCutState::LowCut);
    CHECK(r.reason == LowCutReason::HighF0);
    CHECK(std::abs(r.f0Hz - 280.0) < 10.0);
}

TEST_CASE("没有低切结论时参考频带以下不画缺失")
{
    // 高基频的合成朗读过陡的高通：基频以下被压到比 200–1000 Hz 的峰值低 52 dB 以上（330 Hz 基频过 8 阶 400 Hz
    // 时 100–160 Hz 即如此）。这段朗读的停顿不到 200 ms，底噪判据不跑，人声判据因基频偏高不下结论。
    // 这时参考频带及以下的频段不能画成缺失：那一段的缺失只由低切着色给出，且总配着文字。
    constexpr double fs = kVoiceBandwidthRate;
    const auto [order, f0, cut] = GENERATE(table<int, double, double>({{4, 260.0, 300.0}, {8, 330.0, 400.0}}));
    CAPTURE(order, f0, cut);
    auto take = bandwidthSpeech(true, true, f0);
    addBandwidthFloor(take);
    const auto x = highpass(take, order, cut, fs);
    const auto lowCut = analyseVoiceLowCut(x, fs);
    CHECK(lowCut.state == LowCutState::Unknown);
    CHECK(lowCut.reason == LowCutReason::HighF0);
    const auto bandwidth = analyseVoiceBandwidth(x, fs);
    REQUIRE(bandwidth.state != VoiceBandwidthState::Unknown);
    auto tones = bandwidth.measures.spectrumTone;
    tintVoiceLowCut(lowCut, tones);
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
    {
        CAPTURE(kVoiceSpectrumHz[i]);
        if (kVoiceSpectrumHz[i] <= 1000.0)
            CHECK(tones[i] != SpectrumTone::Missing);
    }
}

TEST_CASE("人声低频 golden：结论、理由与频率读数一致", "[voice][golden]")
{
    const std::pair<std::string_view, VoiceLowCut> cases[] = {
        {"path-48k-4-300", analyseVoiceLowCut(highpass(makeTake(48000.0), 4, 300.0, 48000.0), 48000.0)},
        {"path-96k-8-400", analyseVoiceLowCut(highpass(makeTake(96000.0), 8, 400.0, 96000.0), 96000.0)},
        {"telephone-16k", analyseVoiceLowCut(telephoneTake(16000.0), 16000.0)},
        {"voice-48k", analyseVoiceLowCut(voiceOnlyHighpass(48000.0), 48000.0)},
        {"full-48k", analyseVoiceLowCut(makeTake(48000.0), 48000.0)},
        {"high-f0-48k", analyseVoiceLowCut(makeTake(48000.0, 260.0), 48000.0)},
        {"path-192k-4-300", analyseVoiceLowCut(highpass(makeTake(192000.0), 4, 300.0, 192000.0), 192000.0)},
    };
    std::ifstream golden("tests/golden/dsp/voice_lowcut.txt");
    REQUIRE(golden.is_open());
    std::string header;
    std::getline(golden, header);
    constexpr double kToleranceHz = 0.0001;
    for (const auto& [name, actual] : cases)
    {
        INFO(name);
        std::string label, state, reason;
        double lowCutHz = 0.0, f0Hz = 0.0;
        REQUIRE(golden >> label >> state >> reason >> lowCutHz >> f0Hz);
        CHECK(label == name);
        CHECK(toString(actual.state) == state);
        CHECK(toString(actual.reason) == reason);
        CHECK(actual.lowCutHz == within(lowCutHz, kToleranceHz));
        CHECK(actual.f0Hz == within(f0Hz, kToleranceHz));
    }
    std::string extra;
    CHECK_FALSE(static_cast<bool>(golden >> extra));
}
