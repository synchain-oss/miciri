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

std::vector<double> highShelf(std::vector<double> x, double fs, double db, double hz = 4000.0)
{
    // 二阶高架，斜率参数 S = 1。
    const double a = std::pow(10.0, db / 40.0);
    const double w = 2.0 * kPi * hz / fs;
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
    const std::array<double, 5> expected{2.5, 2.5, 2.5, 2.5, 3.0};
    const auto limits = values(result.limit);
    for (std::size_t i = 0; i < expected.size(); ++i)
        CHECK(limits[i] == expected[i]);
    CHECK(std::isnan(result.limit.f0Semitones));
    CHECK(std::isnan(result.limit.roomDb));
    CHECK(std::isnan(result.limit.rate));
    CHECK(result.delta.silenceReliable);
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
            const double shelf = std::copysign(2.0, db);
            const auto changedSpeech = scaled(highShelf(speech, fs, -shelf, 350.0), db + shelf);
            const auto distance = checkPhrase(a, a, analysePhraseTake(silence, changedSpeech, fs));
            CHECK(distance.state == PhraseState::Different);
            CHECK(distance.delta.lowDb == within(shelf, 0.5));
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
        clean += a.active[i] && b.active[j] && !a.clipped[i] && !b.clipped[j];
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
    CHECK(result.limit.levelDb == within(5.0, 0.05));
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
    CHECK(checkPhrase(a, empty, a).state == PhraseState::Unknown);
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
    CHECK(std::isnan(result.limit.silenceDb));
    CHECK_FALSE(result.delta.silenceReliable);
    for (const auto& bands : a.bandDb)
        CHECK(std::all_of(bands.begin(), bands.end(), [](double db) { return std::isfinite(db); }));
    for (double d : values(result.delta))
        CHECK_FALSE(std::isinf(d));
    for (double d : values(result.limit))
        CHECK_FALSE(std::isinf(d));
}

TEST_CASE("参考句低频比、alpha 和词尾差的方向与数值")
{
    auto a = analysePhraseTake(quiet(48000), sentence(48000), 48000);
    for (auto& bands : a.bandDb)
    {
        bands.fill(-180.0);
        bands[0] = bands[9] = -20.0;
    }
    auto b = a;
    for (auto& bands : b.bandDb)
        bands[0] += 4.0;
    REQUIRE_FALSE(b.wordTails.empty());
    for (auto& tail : b.wordTails)
        tail.second += 3.0;
    const auto delta = comparePhrase(a, b, alignPhrase(a, b));
    CHECK(delta.lowDb == within(4.0, 0.01));
    CHECK(delta.alphaDb == within(-4.0, 0.01));
    CHECK(delta.roomDb == within(3.0, 0.01));
}

TEST_CASE("参考句用配对基频测半音差")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto a = analysePhraseTake(silence, sine(fs, 180.0, 0.1, 1.0), fs);
    auto b = analysePhraseTake(silence, sine(fs, 180.0 * std::exp2(2.0 / 12.0), 0.1, 1.0), fs);
    CHECK(b.f0MedianSemitones - a.f0MedianSemitones == within(2.0, 0.05));
    // 总体基频读数不参与沿路径的配对。
    b.f0MedianSemitones += 6.0;
    CHECK(comparePhrase(a, b, alignPhrase(a, b)).f0Semitones == within(2.0, 0.05));
}

TEST_CASE("参考句允许无基频的活跃语音")
{
    constexpr double fs = 48000;
    std::vector<double> speech(static_cast<std::size_t>(fs));
    addHiss(speech, fs, 0.1, 0.8, 0.025, 41);
    const auto a = analysePhraseTake(quiet(fs), speech, fs);
    CHECK(std::isnan(a.f0MedianSemitones));
    CHECK(checkPhrase(a, a, a).state == PhraseState::Consistent);
    CHECK(alignPhrase(a, a).cleanPoints >= 70);
}

TEST_CASE("参考句跨采样率共用频带，超出共同范围时缺测")
{
    const auto sample = [](double fs) {
        std::vector<double> speech(static_cast<std::size_t>(fs));
        addSineBand(speech, fs, 150, 3250, 50, 0.035, 0.05, 0.95, 42);
        return analysePhraseTake(quiet(fs), speech, fs);
    };
    const auto a = sample(8000), b = sample(48000);
    const auto fit = alignPhrase(a, b);
    CAPTURE(fit.cost, fit.cleanPoints);
    REQUIRE(fit.sameSentence);
    const auto delta = comparePhrase(a, b, fit);
    CHECK(std::isnan(delta.highDb));
    CHECK(delta.levelDb == within(0.0, 0.35));
    const auto missingHigh = checkPhrase(a, a, a);
    CHECK(missingHigh.state == PhraseState::Unknown);
    CHECK(missingHigh.unknownReason == PhraseUnknownReason::MissingMeasures);
    CHECK(std::isnan(missingHigh.delta.highDb));
    CHECK(std::isnan(missingHigh.limit.highDb));
    auto gain = a;
    for (double& db : gain.levelDb)
        db += 6.0;
    gain.silenceLevelDb += 6.0;
    const auto changed = checkPhrase(a, a, gain);
    CHECK(changed.state == PhraseState::Different);
    CHECK(changed.unknownReason == PhraseUnknownReason::None);
    CHECK(changed.delta.levelDb == within(6.0, 0.1));
    CHECK(std::isnan(changed.delta.highDb));
    CHECK(changed.hint == PhraseHint::GainChanged);

    const auto c = sample(16000);
    const auto shared = alignPhrase(c, b);
    REQUIRE(shared.sameSentence);
    auto brighter = b;
    for (auto& bands : brighter.bandDb)
        bands.back() += 50.0; // 该带完全高于共同的 7.2 kHz 上限。
    CHECK(alignPhrase(c, brighter).cost == within(shared.cost, 1e-9));
    const double high = comparePhrase(c, b, shared).highDb;
    REQUIRE(std::isfinite(high));
    CHECK(comparePhrase(c, brighter, shared).highDb == within(high, 1e-9));
}

TEST_CASE("参考句底噪单动及电平小幅变化不给原因")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto speech = sentence(fs);
    const auto a = analysePhraseTake(silence, speech, fs);
    const auto noise = checkPhrase(a, a, analysePhraseTake(scaled(silence, 2.75), speech, fs));
    CHECK(noise.state == PhraseState::Different);
    CHECK(noise.hint == PhraseHint::None);
    const auto level = checkPhrase(a, a, analysePhraseTake(silence, scaled(speech, 3), fs));
    CHECK(level.state == PhraseState::Different);
    CHECK(level.hint == PhraseHint::None);
}

TEST_CASE("参考句安静段缺测时保留其他判定")
{
    constexpr double fs = 48000;
    const auto speech = sentence(fs);
    const auto a = analysePhraseTake(quiet(fs), speech, fs);
    const auto b = analysePhraseTake({}, speech, fs);
    const auto same = checkPhrase(a, b, a);
    CHECK(same.state == PhraseState::Consistent);
    CHECK(std::isnan(same.delta.silenceDb));
    CHECK(std::isnan(same.limit.silenceDb));
    CHECK_FALSE(same.delta.silenceReliable);

    const auto louder = analysePhraseTake({}, scaled(speech, 6.0), fs);
    const auto changed = checkPhrase(a, a, louder);
    CHECK(changed.state == PhraseState::Different);
    CHECK(std::isnan(changed.delta.silenceDb));
    CHECK_FALSE(changed.delta.silenceReliable);
    CHECK(changed.hint == PhraseHint::None);
}

TEST_CASE("参考句电平变化需要同向频带证据")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto speech = sentence(fs);
    const auto a = analysePhraseTake(silence, speech, fs);
    const auto softer = checkPhrase(a, a, analysePhraseTake(silence, scaled(speech, -5.0), fs));
    CHECK(softer.state == PhraseState::Different);
    CHECK(softer.delta.levelDb == within(-5.0, 0.1));
    CHECK(softer.delta.lowDb == within(0.0, 0.1));
    CHECK(softer.delta.highDb == within(0.0, 0.1));
    CHECK(softer.hint == PhraseHint::None);
    const auto brighter = analysePhraseTake(silence, scaled(highShelf(speech, fs, 2.0), 6.0), fs);
    CHECK(checkPhrase(a, a, brighter).hint == PhraseHint::Closer);
}

TEST_CASE("安静段过短或不平稳时关闭原因提示")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto speech = sentence(fs);
    auto burst = silence;
    addNoiseBurst(burst, fs, 0.2, 0.85, 0.001, 81);
    const std::vector<double> shortSilence(silence.begin(), silence.begin() + static_cast<std::ptrdiff_t>(fs));
    const auto a = analysePhraseTake(silence, speech, fs);
    const std::array<const std::vector<double>*, 2> quietParts{&shortSilence, &burst};
    for (const auto* quietPart : quietParts)
    {
        const auto badRef = analysePhraseTake(*quietPart, speech, fs);
        CHECK(badRef.silenceEffectiveSec == within(static_cast<double>(quietPart->size()) / fs, 0.001));
        CHECK((badRef.silenceIqrDb > 4.0) == (quietPart == &burst));
        for (const double gain : {-6.0, 6.0})
        {
            const auto test = analysePhraseTake(scaled(*quietPart, gain), scaled(speech, gain), fs);
            const auto result = checkPhrase(badRef, badRef, test);
            CHECK(result.state == PhraseState::Different);
            CHECK(result.hint == PhraseHint::None);
            CHECK_FALSE(result.delta.silenceReliable);
            CHECK(result.delta.silenceDb == within(gain, 0.1));
        }
    }
    const auto shortRef = analysePhraseTake(shortSilence, speech, fs);
    const auto shortGain = analysePhraseTake(scaled(shortSilence, 6), scaled(speech, 6), fs);
    const auto gainWithShortTake = checkPhrase(a, a, shortGain);
    CHECK(gainWithShortTake.delta.silenceDb == within(6.0, 0.1));
    CHECK_FALSE(gainWithShortTake.delta.silenceReliable);
    CHECK(gainWithShortTake.hint == PhraseHint::None);
    const auto closer = analysePhraseTake(silence, scaled(highShelf(speech, fs, -2.0, 350.0), 8.0), fs);
    REQUIRE(checkPhrase(a, a, closer).hint == PhraseHint::Closer);
    const auto distance = checkPhrase(a, shortRef, closer);
    CHECK(distance.hint == PhraseHint::None);
    CHECK_FALSE(distance.delta.silenceReliable);
    CHECK_FALSE(comparePhrase(a, shortRef, alignPhrase(a, shortRef)).silenceReliable);
}

TEST_CASE("词尾与基频的变化仅作读数")
{
    const auto a = analysePhraseTake(quiet(48000), sentence(48000), 48000);
    auto b = a;
    REQUIRE_FALSE(b.wordTails.empty());
    for (auto& tail : b.wordTails)
        tail.second += 8.0;
    for (double& pitch : b.f0Semitones)
        pitch += 3.0;
    const auto result = checkPhrase(a, a, b);
    CHECK(result.state == PhraseState::Consistent);
    CHECK(result.delta.roomDb == within(8.0, 0.01));
    CHECK(result.delta.f0Semitones == within(3.0, 0.01));
}

TEST_CASE("参考句语音及安静段非有限样本按零处理")
{
    constexpr double fs = 48000;
    auto speech = sentence(fs);
    auto silence = quiet(fs);
    for (auto* samples : {&speech, &silence})
    {
        (*samples)[15000] = std::numeric_limits<double>::infinity();
        (*samples)[20000] = std::numeric_limits<double>::quiet_NaN();
    }
    const auto a = analysePhraseTake(silence, speech, fs);
    for (auto* samples : {&speech, &silence})
        (*samples)[15000] = (*samples)[20000] = 0.0;
    const auto b = analysePhraseTake(silence, speech, fs);
    CHECK(a.bandDb == b.bandDb);
    CHECK(a.levelDb == b.levelDb);
    CHECK(a.silenceLevelDb == b.silenceLevelDb);
    CHECK(a.f0MedianSemitones == b.f0MedianSemitones);
}

TEST_CASE("参考句大比例削波排除差值并报告点数不足")
{
    const auto a = analysePhraseTake(quiet(48000), sine(48000, 180, 0.1, 1.0), 48000);
    const auto path = alignPhrase(a, a);
    REQUIRE(path.sameSentence);
    auto b = a;
    for (std::size_t i = 0; i < b.levelDb.size() * 3 / 4; ++i)
    {
        b.clipped[i] = 1;
        b.levelDb[i] += 20.0;
        b.bandDb[i][0] += 30.0;
    }
    // 固定路径单独检验差值统计，避免对齐拒绝掩盖这条断言。
    CHECK(comparePhrase(a, b, path).levelDb == within(0.0, 1e-9));
    CHECK(comparePhrase(a, b, path).lowDb == within(0.0, 1e-9));
    const auto fit = alignPhrase(a, b);
    CHECK_FALSE(fit.sameSentence);
    CHECK(fit.match == PhraseMatch::InsufficientPoints);
    const auto result = checkPhrase(a, a, b);
    CHECK(result.state == PhraseState::Unknown);
    CHECK(result.unknownReason == PhraseUnknownReason::InsufficientPoints);
}

TEST_CASE("参考句首尾削波尖峰不延长有效范围")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    auto speech = sentence(fs, false, 1.0, 0.6, 0.6);
    const auto a = analysePhraseTake(silence, speech, fs);
    addTick(speech, fs, 0.1, 1.1);
    addTick(speech, fs, 2.9, 1.1);
    const auto b = analysePhraseTake(silence, speech, fs);
    CHECK(a.bandDb.size() == b.bandDb.size());
    CHECK(alignPhrase(a, b).sameSentence);
}

TEST_CASE("参考句保存活跃标志并容纳非有限谱值")
{
    const auto a = analysePhraseTake(quiet(48000), sentence(48000), 48000);
    const auto aa = alignPhrase(a, a);
    REQUIRE(aa.sameSentence);
    auto b = a;
    b.silenceLevelDb += 90.0;
    CHECK(alignPhrase(a, b).cost == within(0.0, 1e-9));
    b.bandDb.front()[0] = std::numeric_limits<double>::quiet_NaN();
    b.bandDb.back()[1] = std::numeric_limits<double>::infinity();
    CHECK(std::isfinite(alignPhrase(a, b).cost));
}
} // namespace
