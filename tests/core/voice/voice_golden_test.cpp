// SPDX-License-Identifier: GPL-3.0-or-later
//
// 人声三项的 golden：几段固定种子的合成信号，把 measures 逐项锁在下面的表里。档位不进 golden（改阈值不该让它变红）。
// 输入避开阈值边界，所以平台间的舍入差异不会翻转计数。DSP 数值有意改变时，按失败信息里的新值改表，
// 并在 PR 里写明新旧差异。
#include <catch2/catch_test_macros.hpp>

#include <cmath>
#include <fstream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

#include "core/voice/VoiceSynth.h"
#include "core/voice/VoiceBandwidthSynth.h"
#include "voice/Voice.h"
#include "voice/VoiceBandwidth.h"

using namespace miciri;
using namespace miciri::testing;

namespace
{
// 绝对误差 1e-4（dB、Hz、秒）加相对误差 1e-6；计数类字段因此仍是精确比较
constexpr double kAbsTol = 1e-4;
constexpr double kRelTol = 1e-6;

using Values = std::vector<std::pair<std::string, double>>;

Values measure()
{
    const double fs = 48000.0;
    Values v;
    const auto p = core::analysePlosive(wordList(fs, {-200.0, 8.0, -200.0, 2.0, -200.0, 12.0}), fs);
    v.emplace_back("plosive.worstRatioDb", p.measures.worstRatioDb);
    v.emplace_back("plosive.events", static_cast<double>(p.measures.events));
    v.emplace_back("plosive.loudestDbfs", p.measures.loudestDbfs);

    std::vector<double> s = whiteNoise(static_cast<std::size_t>(5.0 * fs), 3e-5, 81);
    addSineBand(s, fs, 100.0, 9000.0, 50.0, 0.05, 0.3, 0.9, 82);
    for (int i = 0; i < 4; ++i)
        addNoiseBurst(s, fs, 1.4 + 0.9 * i, 0.12 + 0.03 * i, 0.02 * (i + 1), 90 + static_cast<std::uint64_t>(i));
    const auto sib = core::analyseSibilance(s, fs);
    v.emplace_back("sibilance.midHighDb", sib.measures.midHighDb);
    v.emplace_back("sibilance.highDb", sib.measures.highDb);
    v.emplace_back("sibilance.effectiveBandwidthHz", sib.measures.effectiveBandwidthHz);
    v.emplace_back("sibilance.events", static_cast<double>(sib.measures.events));
    v.emplace_back("sibilance.loudestDbfs", sib.measures.loudestDbfs);
    // 擦音后面跟着元音：6-12 kHz 对元音的比值（分档用）
    std::vector<double> sv = whiteNoise(static_cast<std::size_t>(5.0 * fs), 3e-5, 95);
    for (int i = 0; i < 4; ++i)
    {
        addNoiseBurst(sv, fs, 0.4 + 1.1 * i, 0.14, 0.03, 96 + static_cast<std::uint64_t>(i));
        addVowel(sv, fs, 0.6 + 1.1 * i, 0.3, 130.0 + 10.0 * i, 0.04 * (i + 1));
    }
    const auto sibVowel = core::analyseSibilance(sv, fs);
    v.emplace_back("sibilance.highOverVowelDb", sibVowel.measures.highOverVowelDb);
    v.emplace_back("sibilance.vowelEvents", static_cast<double>(sibVowel.measures.vowelEvents));

    std::vector<double> c = whiteNoise(static_cast<std::size_t>(6.0 * fs), 1e-4, 91);
    for (int i = 0; i < 5; ++i)
        addVowel(c, fs, 0.4 + 1.1 * i, 0.35, 125.0 + 15.0 * i, 0.12, 0.03);
    for (int i = 0; i < 4; ++i)
        addTick(c, fs, 0.95 + 1.1 * i, 0.03 * (i + 1));
    const auto cl = core::analyseClicks(c, fs);
    v.emplace_back("click.count", static_cast<double>(cl.measures.count));
    v.emplace_back("click.perMinute", cl.measures.perMinute);
    v.emplace_back("click.loudestDbfs", cl.measures.loudestDbfs);
    v.emplace_back("click.loudestRelDb", cl.measures.loudestRelDb);
    v.emplace_back("click.analysedSeconds", cl.measures.analysedSeconds);
    return v;
}

// 期望值：由本文件在 48 kHz 上生成
const Values kGolden{
    {"plosive.worstRatioDb", 17.9464915157},
    {"plosive.events", 6.0},
    {"plosive.loudestDbfs", 1.52624335431},
    {"sibilance.midHighDb", -35.8715245976},
    {"sibilance.highDb", -32.6307838659},
    {"sibilance.effectiveBandwidthHz", 23500.0},
    {"sibilance.events", 4.0},
    {"sibilance.loudestDbfs", -10.685760998},
    {"sibilance.highOverVowelDb", -9.85130907526},
    {"sibilance.vowelEvents", 4.0},
    {"click.count", 4.0},
    {"click.perMinute", 40.0},
    {"click.loudestDbfs", -21.4053231159},
    {"click.loudestRelDb", 8.06381155524},
    {"click.analysedSeconds", 6.0},
};
} // namespace

TEST_CASE("人声 golden：measures 与锁定的值一致", "[voice][golden]")
{
    const Values actual = measure();
    REQUIRE(actual.size() == kGolden.size());
    for (std::size_t i = 0; i < actual.size(); ++i)
    {
        std::ostringstream shown;
        shown.precision(12);
        shown << actual[i].first << " = " << actual[i].second;
        INFO(shown.str());
        CHECK(actual[i].first == kGolden[i].first);
        CHECK(std::fabs(actual[i].second - kGolden[i].second) <= kAbsTol + kRelTol * std::fabs(kGolden[i].second));
    }
}

TEST_CASE("人声带宽 golden：5 项 dB 和 3 项帧数与参考值一致", "[voice][golden]")
{
    const auto speech = bandwidthSpeech();
    auto full = speech;
    addBandwidthFloor(full);
    auto mic = bandwidthLowpass(speech, 4, 6000.0);
    addBandwidthFloor(mic);
    auto path = bandwidthLowpass(full, 16, 7000.0);

    std::ifstream golden("tests/golden/dsp/voice_bandwidth.txt");
    REQUIRE(golden.is_open());
    std::string header;
    std::getline(golden, header);
    for (const auto* x : {&full, &mic, &path})
    {
        const auto m = core::analyseVoiceBandwidth(*x, kVoiceBandwidthRate).measures;
        std::string label;
        REQUIRE(golden >> label);
        INFO(label);
        for (double value : {m.hfRatioDb, m.midOverNoiseDb, m.hfOverNoiseDb, m.noiseTiltDb, m.quietGapDb})
        {
            double expected = 0.0;
            REQUIRE(golden >> expected);
            CHECK(value == within(expected, kAbsTol));
        }
        for (int value : {m.sibilantFrames, m.activeFrames, m.quietFrames})
        {
            int expected = 0;
            REQUIRE(golden >> expected);
            CHECK(value == expected);
        }
    }
}
