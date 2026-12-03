// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <array>
#include <limits>

#include "core/phrase/Phrase.h"
#include "core/voice/VoiceSynth.h"
#include "level/Dsp.h"

namespace
{
using namespace miciri::core;
using namespace miciri::testing;

std::vector<double> scaled(std::vector<double> x, double db)
{
    for (double& sample : x)
        sample *= fromDb(db);
    return x;
}

std::vector<double> quiet(double fs)
{
    return whiteNoise(static_cast<std::size_t>(3.0 * fs), 0.00004, 12);
}

// 伸缩音节和停顿的包络，保留基频与共振位置。
std::vector<double> sentence(double fs, bool other = false, double rate = 1.0, double lead = 0.2, double end = 0.3)
{
    constexpr std::array<double, 4> pitch{120, 160, 140, 180};
    constexpr std::array<double, 4> formant{480, 1920, 840, 2880};
    const auto n = static_cast<std::size_t>((lead + 1.98 / rate + end) * fs);
    auto x = whiteNoise(n, 0.00004, 91);
    for (std::size_t i = 0; i < pitch.size(); ++i)
    {
        const auto phoneme = other ? pitch.size() - 1 - i : i;
        const double start = lead + 0.51 * static_cast<double>(i) / rate;
        const double hz = other && i == 1 ? 210.0 : pitch[phoneme];
        const double length = 0.29 / rate;
        addVowel(x, fs, start, length, hz, 0.12);
        addSineBand(x, fs, formant[phoneme], formant[phoneme] + 3 * hz, hz, 0.42, start, start + length, 53);
        addSineBand(x, fs, 40 * hz + 1900, 40 * hz + 2500, hz, 0.28, start, start + length, 64);
        addHiss(x, fs, start + length, 0.07 / rate, 0.017, 31 + phoneme);
    }
    return x;
}

std::vector<double> highShelf(std::vector<double> x, double fs, double db)
{
    // 二阶高架，4 kHz 中点，斜率参数 S = 1。
    const double a = std::pow(10.0, db / 40.0);
    const double w = 2.0 * kPi * 4000.0 / fs;
    const double c = std::cos(w), s = std::sin(w) * std::sqrt(2.0 * a);
    const double plus = a + 1.0, minus = a - 1.0;
    const double d = plus - minus * c + s;
    dsp::BiquadCascade filter(
        {{a * (plus + minus * c + s) / d, -2.0 * a * (minus + plus * c) / d, a * (plus + minus * c - s) / d,
          2.0 * (minus - plus * c) / d, (plus - minus * c - s) / d}});
    for (double& sample : x)
        sample = filter.process(sample);
    return x;
}

std::array<double, 8> values(const PhraseMeasures& m)
{
    return {m.levelDb, m.silenceDb, m.lowDb, m.highDb, m.alphaDb, m.f0Semitones, m.roomDb, m.rate};
}

TEST_CASE("参考句自比与容差下限")
{
    const auto a = analysePhraseTake(quiet(48000), sentence(48000), 48000);
    const auto result = checkPhrase(a, a, a);
    REQUIRE(result.state == PhraseState::Consistent);
    const auto delta = values(result.delta);
    for (std::size_t i = 0; i < delta.size() - 1; ++i)
        CHECK(delta[i] == within(0.0, 1e-9));
    CHECK(result.delta.rate == within(1.0, 1e-9));
    const std::array<double, 8> expected{1.5, 1.5, 1.5, 1.5, 1.5, 0.75, 2.0, std::numeric_limits<double>::quiet_NaN()};
    const auto limits = values(result.limit);
    for (std::size_t i = 0; i < limits.size() - 1; ++i)
        CHECK(limits[i] == expected[i]);
    CHECK(std::isnan(result.limit.rate));
    CHECK(result.hint == PhraseHint::None);
    CHECK(std::isnan(result.gainDb));
}

TEST_CASE("参考句区分增益与距离，覆盖采样率两端")
{
    for (double fs : {22050.0, 192000.0})
    {
        CAPTURE(fs);
        const auto silence = quiet(fs);
        const auto speech = sentence(fs);
        const auto a = analysePhraseTake(silence, speech, fs);
        for (double db : {-6.0, 6.0})
        {
            CAPTURE(db);
            const auto gain = checkPhrase(a, a, analysePhraseTake(scaled(silence, db), scaled(speech, db), fs));
            CHECK(gain.state == PhraseState::Different);
            CHECK(gain.hint == PhraseHint::GainChanged);
            CHECK(gain.gainDb == within(db, 0.5));
            const auto distance = checkPhrase(a, a, analysePhraseTake(silence, scaled(speech, db), fs));
            CHECK(distance.state == PhraseState::Different);
            CHECK(distance.hint == (db > 0 ? PhraseHint::Closer : PhraseHint::Farther));
            CHECK(std::isnan(distance.gainDb));
        }
    }
}

TEST_CASE("参考句区分句子和谱形，容许语速与首尾空白变化")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto a = analysePhraseTake(silence, sentence(fs), fs);
    const auto other = analysePhraseTake(silence, sentence(fs, true), fs);
    CHECK(checkPhrase(a, a, other).state == PhraseState::Rejected);
    const auto faster = analysePhraseTake(silence, sentence(fs, false, 1.15, 0.6, 0.7), fs);
    const auto speed = checkPhrase(a, a, faster);
    CHECK(speed.state == PhraseState::Consistent);
    CHECK(speed.delta.rate == within(1.15, 0.04));
    const auto shelf = checkPhrase(a, a, analysePhraseTake(silence, highShelf(sentence(fs), fs, -4.0), fs));
    CHECK(shelf.state == PhraseState::Different);
    CHECK(shelf.delta.highDb == within(-4.0, 0.8));
    CHECK(shelf.hint == PhraseHint::None);
}

TEST_CASE("参考句排除削波配对")
{
    constexpr double fs = 48000;
    auto speech = sentence(fs);
    const auto silence = quiet(fs);
    const auto a = analysePhraseTake(silence, speech, fs);
    addTick(speech, fs, 0.31, 1.2);
    const auto b = analysePhraseTake(silence, speech, fs);
    const auto alignment = alignPhrase(a, b);
    REQUIRE(alignment.sameSentence);
    CHECK(std::count(b.clipped.begin(), b.clipped.end(), 1) > 0);
    std::size_t clean = 0, excluded = 0;
    for (const auto& [i, j] : alignment.path)
    {
        clean += a.voiced[i] && b.voiced[j] && !a.clipped[i] && !b.clipped[j];
        excluded += b.clipped[j] != 0;
    }
    CHECK(excluded > 0);
    CHECK(alignment.cleanPoints == clean);
    CHECK(comparePhrase(a, b, alignment).levelDb == within(0.0, 0.1));
}

TEST_CASE("参考两遍有电平差时提高容差并对差值取平均")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto speech = sentence(fs);
    const auto a = analysePhraseTake(silence, speech, fs);
    const auto b = analysePhraseTake(silence, scaled(speech, 2.5), fs);
    const auto take = analysePhraseTake(silence, scaled(speech, 3.0), fs);
    const auto result = checkPhrase(a, b, take);
    CHECK(result.limit.levelDb == within(2.5, 0.05));
    CHECK(result.delta.levelDb == within(1.75, 0.05));
    CHECK(result.state == PhraseState::Consistent);
}

TEST_CASE("参考句空输入和无语音返回测不出")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto a = analysePhraseTake(silence, sentence(fs), fs);
    const auto empty = analysePhraseTake({}, {}, fs);
    const auto silent = analysePhraseTake(silence, silence, fs);
    CHECK(empty.bandDb.empty());
    CHECK(silent.bandDb.empty());
    const auto shortTake = analysePhraseTake(silence, sine(fs, 140, 0.15, 0.16), fs);
    CHECK(checkPhrase(a, a, shortTake).state == PhraseState::Unknown);
    CHECK(checkPhrase(a, a, silent).state == PhraseState::Unknown);
    const auto result = checkPhrase(empty, empty, empty);
    CHECK(result.state == PhraseState::Unknown);
    for (double d : values(result.delta))
        CHECK(std::isnan(d));
    CHECK(std::isnan(alignPhrase(empty, empty).cost));
}

TEST_CASE("参考句输出不含无穷，缺词尾时保留缺测")
{
    constexpr double fs = 48000;
    auto speech = sentence(fs);
    speech[0] = std::numeric_limits<double>::infinity();
    speech[1] = std::numeric_limits<double>::quiet_NaN();
    const auto a = analysePhraseTake({}, speech, fs);
    const auto alignment = alignPhrase(a, a);
    REQUIRE(alignment.sameSentence);
    auto b = a;
    b.wordTails.clear();
    const auto result = checkPhrase(a, a, b);
    CHECK(result.state == PhraseState::Consistent);
    CHECK(std::isnan(result.delta.roomDb));
    CHECK(std::isnan(result.delta.silenceDb));
    for (const auto& bands : a.bandDb)
        CHECK(std::all_of(bands.begin(), bands.end(), [](double db) { return std::isfinite(db); }));
    for (double d : values(result.delta))
        CHECK_FALSE(std::isinf(d));
    for (double d : values(result.limit))
        CHECK_FALSE(std::isinf(d));
}
} // namespace
