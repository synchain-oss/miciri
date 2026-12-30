// SPDX-License-Identifier: GPL-3.0-or-later
//
// 噪声与说话电平：已知电平的正弦、事件污染下 P10 的稳健性、连着说与没有停顿时的底线、采样率与分块无关。
#include <catch2/catch_test_macros.hpp>

#include <functional>

#include "core/level/Synth.h"
#include "level/Level.h"
#include "noise/Noise.h"

using namespace miciri;
using namespace miciri::testing;

TEST_CASE("noise level of a known sine, weighted and unweighted, at every rate")
{
    for (double fs : kRates)
    {
        INFO("fs " << fs);
        const double unweighted = 20.0 * std::log10(0.01 / std::sqrt(2.0));
        // 100 Hz 的 A 加权是 -19.1 dB（标准表）
        const core::NoiseResult low = core::analyseNoise(sine(fs, 100.0, 0.01, 3.0), fs);
        CHECK(low.measures.noiseDbfs == within(unweighted, 0.05));
        CHECK(low.measures.noiseDbfsA == within(unweighted - 19.1, 0.15));
        CHECK(low.measures.noisePeakDbfs == within(unweighted, 0.1));
        // 1 kHz 处加权为 0
        const core::NoiseResult mid = core::analyseNoise(sine(fs, 1000.0, 0.01, 3.0), fs);
        CHECK(mid.measures.noiseDbfsA == within(mid.measures.noiseDbfs, 0.05));
    }
}

TEST_CASE("P10 ignores coughs, door slams and keyboard clicks")
{
    const double fs = 48000.0;
    const std::size_t n = static_cast<std::size_t>(10 * fs);
    const std::vector<double> clean = lowpassNoise(fs, n, fromDb(-60.0), 1500.0, 2);
    std::vector<double> polluted = clean;
    for (int i = 0; i < 10; ++i)
    {
        const std::vector<double> burst = whiteNoise(static_cast<std::size_t>(0.2 * fs), fromDb(-30.0), 100 + i);
        const auto start = static_cast<std::size_t>((0.5 + 0.95 * i) * fs);
        for (std::size_t k = 0; k < burst.size(); ++k)
            polluted[start + k] += burst[k];
    }
    const core::NoiseResult a = core::analyseNoise(clean, fs);
    const core::NoiseResult b = core::analyseNoise(polluted, fs);
    CHECK(b.measures.noiseDbfsA == within(a.measures.noiseDbfsA, 0.5));
    CHECK(b.measures.noiseDbfs == within(a.measures.noiseDbfs, 0.5));
    // 最响一帧不被忽略：峰值线要看得到咳嗽
    CHECK(b.measures.noisePeakDbfs > a.measures.noisePeakDbfs + 15.0);
}

TEST_CASE("the same noise reads the same at every sample rate")
{
    const core::NoiseResult reference =
        core::analyseNoise(lowpassNoise(48000.0, 6 * 48000, fromDb(-50.0), 1500.0, 7), 48000.0);
    for (double fs : kRates)
    {
        INFO("fs " << fs);
        const core::NoiseResult r =
            core::analyseNoise(lowpassNoise(fs, static_cast<std::size_t>(6 * fs), fromDb(-50.0), 1500.0, 7), fs);
        CHECK(r.measures.noiseDbfs == within(reference.measures.noiseDbfs, 0.5));
        CHECK(r.measures.noiseDbfsA == within(reference.measures.noiseDbfsA, 0.5));
    }
}

TEST_CASE("SNR is speech minus noise and picks the band from the thresholds")
{
    const double fs = 48000.0;
    const std::vector<double> noise = lowpassNoise(fs, 6 * 48000, fromDb(-60.0), 1500.0, 3);
    const double floorA = core::analyseNoise(noise, fs).measures.noiseDbfsA;
    const std::vector<std::pair<double, core::NoiseBand>> cases{
        {50.0, core::NoiseBand::Good}, {40.0, core::NoiseBand::Fair}, {20.0, core::NoiseBand::Bad}};
    for (const auto& [snr, band] : cases)
    {
        core::NoiseContext context;
        context.speechLevelDbfsA = floorA + snr;
        const core::NoiseResult r = core::analyseNoise(noise, fs, context);
        INFO("snr " << snr);
        CHECK(r.measures.snrDb == within(snr, 1e-9));
        CHECK(r.verdict.band == band);
        CHECK(core::isConsistent(r.confidence));
        CHECK(r.confidence.level == core::Reliability::Trusted);
    }
    // 没有说话电平就算不出 SNR：不假装有档
    CHECK(core::analyseNoise(noise, fs).confidence.level == core::Reliability::Retest);
}

TEST_CASE("speech level of 1 kHz bursts is their RMS, at every rate")
{
    for (double fs : kRates)
    {
        INFO("fs " << fs);
        // 0.3 秒底噪、0.3 秒 1 kHz 幅度 0.1（RMS -23.01 dBFS），交替；边界与 50 ms 帧对齐
        std::vector<double> x = whiteNoise(static_cast<std::size_t>(6 * fs), 1e-5, 5);
        const auto burst = static_cast<std::size_t>(0.3 * fs);
        for (int i = 1; i < 20; i += 2)
        {
            const std::vector<double> tone = sine(fs, 1000.0, 0.1, 0.3);
            for (std::size_t k = 0; k < burst; ++k)
                x[static_cast<std::size_t>(i) * burst + k] += tone[k];
        }
        const std::optional<double> level = core::speechLevelDbfsA(x, fs);
        REQUIRE(level.has_value());
        CHECK(*level == within(20.0 * std::log10(0.1 / std::sqrt(2.0)), 0.2));
    }
    CHECK_FALSE(core::speechLevelDbfsA({}, 48000.0).has_value());
}

TEST_CASE("voiced seconds count the frames the speech level uses, at every rate")
{
    for (double fs : kRates)
    {
        INFO("fs " << fs);
        // 同上：十段 0.3 秒的 1 kHz 夹在底噪之间，有声的正好 3 秒
        std::vector<double> x = whiteNoise(static_cast<std::size_t>(6 * fs), 1e-5, 5);
        const auto burst = static_cast<std::size_t>(0.3 * fs);
        for (int i = 1; i < 20; i += 2)
        {
            const std::vector<double> tone = sine(fs, 1000.0, 0.1, 0.3);
            for (std::size_t k = 0; k < burst; ++k)
                x[static_cast<std::size_t>(i) * burst + k] += tone[k];
        }
        core::SpeechLevelAnalyser speech(fs);
        CHECK(speech.activeSeconds() == 0.0);
        speech.push(x.data(), x.size());
        CHECK(speech.activeSeconds() == within(3.0, 0.1));
        // 一直不变的声音没有停顿可比：不算有声（和说话电平一样拿不到读数）
        core::SpeechLevelAnalyser flat(fs);
        const std::vector<double> hum = sine(fs, 1000.0, 0.1, 3.0);
        flat.push(hum.data(), hum.size());
        CHECK(flat.activeSeconds() == 0.0);
    }
}

namespace
{
struct SpeechReading
{
    std::optional<double> levelDb;
    double seconds = 0.0;
};

SpeechReading speechOf(const std::vector<double>& x, double fs)
{
    core::SpeechLevelAnalyser speech(fs);
    speech.push(x.data(), x.size());
    return {speech.finish(), speech.activeSeconds()};
}

// 从 startSec 起截 8 秒
std::vector<double> eightSeconds(const std::vector<double>& x, double fs, double startSec)
{
    const auto from = static_cast<std::ptrdiff_t>(std::llround(startSec * fs));
    return {x.begin() + from, x.begin() + from + static_cast<std::ptrdiff_t>(8.0 * fs)};
}

// 1 kHz 音，峰值 0.1（RMS -23 dBFS），相对电平随时间走（gainDb 给 dB），垫上白噪声底噪
std::vector<double> toneWithEnvelope(double fs, double seconds, double floorDbfs, std::uint64_t seed,
                                     const std::function<double(double)>& gainDb)
{
    std::vector<double> x = sine(fs, 1000.0, 0.1, seconds);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] *= fromDb(gainDb(static_cast<double>(i) / fs));
    mix(x, whiteNoise(x.size(), fromDb(floorDbfs), seed));
    return x;
}

constexpr double kSilent = -200.0; // 音停掉，只剩底噪

// 连着念，9 秒：每个音节 0.2 秒，电平依次低 0、3、6、2、8 dB，音节后 50 毫秒再低 12 dB，每 8 个音节停 0.1 秒
std::vector<double> runOnSpeech(double fs)
{
    return toneWithEnvelope(fs, 9.0, -60.0, 51, [](double t) {
        constexpr double levels[] = {0.0, -3.0, -6.0, -2.0, -8.0};
        const auto group = static_cast<int>(t / 2.1); // 8 个音节加一次停顿
        const double inGroup = t - 2.1 * group;
        const auto k = static_cast<int>(inGroup / 0.25);
        if (k >= 8)
            return kSilent;
        const double level = levels[(8 * group + k) % 5];
        return inGroup - 0.25 * k < 0.2 ? level : level - 12.0;
    });
}
} // namespace

TEST_CASE("speech read without pauses still counts the quieter syllables")
{
    // 防什么：停顿不到一成时 P10 落在说话上，按它取底线只剩最响的几帧，说话电平读高（这里 -25.3 到 -23.0 dBFS）、
    // 有声只有 0 到 5 秒，读数还随起点跳
    // -26.7 是这段信号不看底线、只按最响往下 15 dB（speech_within_top_db）取帧时的读数；改了那个阈值，这里要跟着重算
    const double fs = 48000.0;
    const std::vector<double> x = runOnSpeech(fs);
    for (int i = 0; i <= 27; ++i)
    {
        const double start = 0.037 * i;
        INFO("start " << start);
        const SpeechReading r = speechOf(eightSeconds(x, fs, start), fs);
        REQUIRE(r.levelDb.has_value());
        CHECK(*r.levelDb == within(-26.7, 0.5));
        CHECK(r.seconds > 6.9);
    }
}

TEST_CASE("speech read without pauses reads the same at other sample rates and however it is cut into blocks")
{
    const SpeechReading reference = speechOf(eightSeconds(runOnSpeech(48000.0), 48000.0, 0.0), 48000.0);
    REQUIRE(reference.levelDb.has_value());
    for (double fs : {44100.0, 96000.0})
    {
        INFO("fs " << fs);
        const std::vector<double> x = eightSeconds(runOnSpeech(fs), fs, 0.0);
        const SpeechReading whole = speechOf(x, fs);
        REQUIRE(whole.levelDb.has_value());
        CHECK(*whole.levelDb == within(*reference.levelDb, 0.3));
        CHECK(whole.seconds == within(reference.seconds, 0.3));
        core::SpeechLevelAnalyser chunked(fs);
        feedInRandomBlocks(chunked, x, 23);
        CHECK(chunked.finish() == whole.levelDb);
        CHECK(chunked.activeSeconds() == whole.seconds);
    }
}

TEST_CASE("a hum that drops out is not speech")
{
    // 防什么：断开的几帧把 P1 拉到零，电流声整段比它高得多。电流声本身几乎没有起伏，断得很短时最响比 P10 高不到
    // 8 dB，不换底线。去掉跨度那一条，起点在 0.01 秒时读成 7.2 秒有声
    const double fs = 48000.0;
    std::vector<double> x =
        humSignal(fs, 9.0, 50.0, {0, -3, -6, -9, -12, -15, -18, -21, -24, -27}, std::pow(10.0, -4.8));
    mix(x, whiteNoise(x.size(), fromDb(-60.0), 52));
    for (int i = 0; i < 17; ++i) // 每 0.5 秒断 60 毫秒
        std::fill_n(x.begin() + static_cast<std::ptrdiff_t>((0.2 + 0.5 * i) * fs), static_cast<std::size_t>(0.06 * fs),
                    0.0);
    for (double start : {0.0, 0.01, 0.02, 0.03, 0.04})
    {
        INFO("start " << start);
        const SpeechReading r = speechOf(eightSeconds(x, fs, start), fs);
        CHECK_FALSE(r.levelDb.has_value());
        CHECK(r.seconds == 0.0);
    }
}

TEST_CASE("noise that swells evenly is not read as speech without pauses")
{
    // 防什么：每次起伏深浅一样的噪声，谷数够、跨度也够，但没有比 P10 低得多的帧。
    // 去掉 P1 比 P10 低 3 dB 那一条，有声从 1.3 秒变 2.4 秒。
    // 底线正好压在噪声的起伏上，有声几秒随噪声的样子变，这里用固定的一段
    const double fs = 48000.0;
    std::vector<double> x = whiteNoise(static_cast<std::size_t>(8.0 * fs), fromDb(-40.0), 3);
    for (std::size_t i = 0; i < x.size(); ++i) // 每秒起伏 2 次，深 12 dB
        x[i] *= fromDb(-6.0 * (1.0 + std::sin(2.0 * kPi * 2.0 * static_cast<double>(i) / fs)));
    CHECK(speechOf(x, fs).seconds == within(1.3, 0.4));
}

TEST_CASE("a slowly swelling tone with a few dropouts is not read as speech without pauses")
{
    // 防什么：慢慢起伏的长音断了三下，跨度和低处都够，谷只有三四个；去掉谷数那一条，有声从约 3 秒变 7.75 秒
    const double fs = 48000.0;
    const std::vector<double> x = toneWithEnvelope(fs, 8.0, -60.0, 54, [](double t) {
        for (double gap : {1.0, 4.0, 7.0})
            if (t >= gap && t < gap + 0.08)
                return -40.0;
        return -7.0 + 7.0 * std::cos(2.0 * kPi * 0.4 * t);
    });
    CHECK(speechOf(x, fs).seconds == within(3.1, 0.3));
}

TEST_CASE("a fall counts as a dip only once the level has come back up")
{
    // 防什么：谷要升回 6 dB 才算。七处短停顿加段尾一次没升回的下落是 7 个谷，不换底线；
    // 声音一回来就是 8 个，那几段低 12 dB 的帧也算有声
    const double fs = 48000.0;
    const auto sentence = [&](double seconds) {
        return toneWithEnvelope(fs, seconds, -60.0, 55, [](double t) {
            const double u = std::fmod(t + 1e-9, 1.0); // 每秒一处：低 12 dB 的 0.15 秒接 0.05 秒停顿
            return u < 0.8 ? 0.0 : u < 0.95 ? -12.0 : kSilent;
        });
    };
    CHECK(speechOf(sentence(8.0), fs).seconds == within(6.4, 0.1));
    CHECK(speechOf(sentence(8.1), fs).seconds == within(7.7, 0.1));
}

TEST_CASE("sentences with pauses in a noisy room keep the noise out of the speech level")
{
    // 防什么：信噪比 12 dB 时停顿里的底噪离最响不到 15 dB；不看底线只按最响往下取，停顿也算有声，变 7.5 秒
    const double fs = 48000.0;
    const std::vector<double> x = toneWithEnvelope(fs, 8.0, -35.0, 56, [](double t) {
        const double u = t - 0.1;
        return u >= 0.0 && std::fmod(u, 0.62) < 0.4 ? 0.0 : kSilent; // 0.4 秒一句，停 0.22 秒
    });
    const SpeechReading r = speechOf(x, fs);
    REQUIRE(r.levelDb.has_value());
    CHECK(*r.levelDb == within(-23.1, 0.2));
    CHECK(r.seconds == within(5.45, 0.3));
}

TEST_CASE("too little audio is flagged for a retest")
{
    const double fs = 48000.0;
    core::NoiseContext context;
    context.speechLevelDbfsA = -20.0;
    const core::NoiseResult r = core::analyseNoise(lowpassNoise(fs, 24000, fromDb(-60.0), 1500.0, 1), fs, context);
    CHECK(r.confidence.level == core::Reliability::Retest);
    CHECK(r.confidence.reason == core::RetestReason::TooShort);
    CHECK(core::analyseNoise({}, fs, context).confidence.reason == core::RetestReason::TooShort);
}

TEST_CASE("noise does not depend on how the audio is cut into blocks, and survives NaN")
{
    for (double fs : {44100.0, 96000.0})
    {
        INFO("fs " << fs);
        std::vector<double> x = lowpassNoise(fs, static_cast<std::size_t>(4 * fs), fromDb(-55.0), 1500.0, 9);
        core::NoiseContext context;
        context.speechLevelDbfsA = -25.0;
        const core::NoiseResult whole = core::analyseNoise(x, fs, context);
        core::NoiseAnalyser chunked(fs, context);
        feedInRandomBlocks(chunked, x, 21);
        const core::NoiseResult parts = chunked.finish();
        CHECK(parts.measures.noiseDbfs == whole.measures.noiseDbfs);
        CHECK(parts.measures.noiseDbfsA == whole.measures.noiseDbfsA);
        CHECK(parts.measures.noisePeakDbfs == whole.measures.noisePeakDbfs);

        core::SpeechLevelAnalyser speech(fs);
        feedInRandomBlocks(speech, x, 22);
        CHECK(speech.finish() == core::speechLevelDbfsA(x, fs));

        x[500] = std::nan("");
        x[501] = HUGE_VAL;
        CHECK(std::isfinite(core::analyseNoise(x, fs, context).measures.noiseDbfsA));
    }
}

TEST_CASE("strictly zero frames are not a quiet floor: a gated recording keeps its real noise reading")
{
    const double fs = 48000.0;
    std::vector<double> live = voice(fs, 8.0, fromDb(-20.0), 41, 0.5);
    mix(live, lowpassNoise(fs, live.size(), fromDb(-60.0), 2000.0, 42));
    std::vector<double> gated = live;
    for (double startSec : {1.0, 3.0, 5.0}) // 三段半秒的严格零，占全长近两成，超过 P10 的份额
        std::fill_n(gated.begin() + static_cast<std::ptrdiff_t>(startSec * fs), static_cast<std::size_t>(0.5 * fs),
                    0.0);

    const core::NoiseResult reference = core::analyseNoise(live, fs);
    const core::NoiseResult r = core::analyseNoise(gated, fs);
    CHECK(r.measures.noiseDbfs > -100.0);
    CHECK(r.measures.noiseDbfs == within(reference.measures.noiseDbfs, 1.5));
    CHECK(r.measures.noiseDbfsA == within(reference.measures.noiseDbfsA, 1.5));
    CHECK(r.measures.noisePeakDbfs == within(reference.measures.noisePeakDbfs, 0.5));

    // 底噪读数没有被拖到 -300 dB，所以设备处理看得见这三段零
    core::DeviceProcessingContext context;
    context.noiseFloorDbfs = r.measures.noiseDbfs;
    const core::DeviceProcessingResult device = core::analyseDeviceProcessing(gated, fs, context);
    CHECK(device.measures.zeroRuns == 3);
    CHECK(device.verdict.detected);

    // 零段里留着前级插件的极小残留（约 -200 dBFS）时，读数不变
    std::vector<double> residue = gated;
    mix(residue, whiteNoise(residue.size(), fromDb(-200.0), 43));
    const core::NoiseResult same = core::analyseNoise(residue, fs);
    CHECK(same.measures.noiseDbfs == within(r.measures.noiseDbfs, 1e-6));
    CHECK(same.measures.noiseDbfsA == within(r.measures.noiseDbfsA, 1e-6));
}
