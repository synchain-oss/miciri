// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>

#include "config/Thresholds.h"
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

std::array<double, 7> values(const PhraseMeasures& m)
{
    return {m.levelDb, m.lowDb, m.highDb, m.alphaDb, m.f0Semitones, m.roomDb, m.rate};
}

TEST_CASE("参考句自比与容差下限")
{
    const auto a = analysePhraseTake(sentence(48000), 48000);
    const auto result = checkPhrase(a, a, a);
    REQUIRE(result.state == PhraseState::Consistent);
    const auto delta = values(result.delta);
    for (std::size_t i = 0; i < delta.size() - 1; ++i)
        CHECK(delta[i] == within(0.0, 1e-9));
    CHECK(result.delta.rate == within(1.0, 1e-9));
    const std::array<double, 4> expected{2.5, 2.5, 2.5, 3.0};
    const auto limits = values(result.limit);
    for (std::size_t i = 0; i < expected.size(); ++i)
        CHECK(limits[i] == expected[i]);
    CHECK(result.limit.f0Semitones == 1.0);
    CHECK(std::isnan(result.limit.roomDb));
    CHECK(result.limit.rate == 0.25);
    CHECK(std::isnan(a.silenceLevelDb));
    CHECK(a.silenceEffectiveSec == 0.0);
    CHECK(std::isnan(a.silenceIqrDb));
    CHECK(result.hint == PhraseHint::None);
}

TEST_CASE("参考句只改增益不出远近提示，带频带变化时给出远近提示并覆盖采样率两端")
{
    for (double fs : {22050.0, 192000.0})
    {
        CAPTURE(fs);
        const auto speech = sentence(fs);
        const auto a = analysePhraseTake(speech, fs);
        for (double db : {-6.0, 6.0})
        {
            CAPTURE(db);
            // 只改增益（整体电平变化、谱形不变）不应触发远近提示
            const auto gain = checkPhrase(a, a, analysePhraseTake(scaled(speech, db), fs));
            CHECK(gain.state == PhraseState::Different);
            CHECK(gain.delta.levelDb == within(db, 0.2));
            CHECK(gain.delta.lowDb == within(0.0, 0.1));
            CHECK(gain.delta.highDb == within(0.0, 0.1));
            CHECK(gain.hint == PhraseHint::None);

            // 电平变化叠加同向低频变化时触发远近提示（无需安静段）
            const double shelf = std::copysign(2.0, db);
            const auto changedSpeech = scaled(highShelf(speech, fs, -shelf, 350.0), db + shelf);
            const auto distance = checkPhrase(a, a, analysePhraseTake(changedSpeech, fs));
            CHECK(distance.state == PhraseState::Different);
            CHECK(distance.delta.lowDb == within(shelf, 0.5));
            CHECK(distance.hint == (db > 0 ? PhraseHint::Closer : PhraseHint::Farther));
        }
    }
}

TEST_CASE("参考句区分句子和谱形，容许语速与首尾空白变化")
{
    constexpr double fs = 48000;
    const auto a = analysePhraseTake(sentence(fs), fs);
    const auto other = analysePhraseTake(sentence(fs, true), fs);
    CHECK(checkPhrase(a, a, other).state == PhraseState::Rejected);
    const auto faster = analysePhraseTake(sentence(fs, false, 1.15, 0.6, 0.7), fs);
    const auto speed = checkPhrase(a, a, faster);
    // 默认勾选（说话）含语速：快 15% 仍在容差里
    CHECK(speed.state == PhraseState::Consistent);
    CHECK(speed.statuses[static_cast<std::size_t>(PhraseCheckItem::Rate)] == PhraseCheckStatus::Pass);
    CHECK(speed.delta.rate == within(1.15, 0.04));
    const auto shelf = checkPhrase(a, a, analysePhraseTake(highShelf(sentence(fs), fs, -4.0), fs));
    CHECK(shelf.state == PhraseState::Different);
    CHECK(shelf.delta.highDb == within(-4.0, 0.8));
    CHECK(shelf.hint == PhraseHint::None);
}

TEST_CASE("参考句排除削波配对")
{
    constexpr double fs = 48000;
    auto speech = sentence(fs);
    const auto a = analysePhraseTake(speech, fs);
    addTick(speech, fs, 0.31, 1.2);
    const auto b = analysePhraseTake(speech, fs);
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
    const auto speech = sentence(fs);
    const auto a = analysePhraseTake(speech, fs);
    const auto b = analysePhraseTake(scaled(speech, 2.5), fs);
    const auto take = analysePhraseTake(scaled(speech, 3.0), fs);
    const auto result = checkPhrase(a, b, take);
    CHECK(result.limit.levelDb == within(5.0, 0.05));
    CHECK(result.delta.levelDb == within(1.75, 0.05));
    CHECK(result.state == PhraseState::Consistent);
}

TEST_CASE("参考句空输入和无语音返回测不出")
{
    constexpr double fs = 48000;
    const auto silence = quiet(fs);
    const auto a = analysePhraseTake(sentence(fs), fs);
    const auto empty = analysePhraseTake({}, fs);
    const auto silent = analysePhraseTake(silence, fs);
    CHECK(empty.bandDb.empty());
    CHECK(silent.bandDb.empty());
    const auto shortTake = analysePhraseTake(sine(fs, 140, 0.15, 0.16), fs);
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
    const auto a = analysePhraseTake(speech, fs);
    const auto alignment = alignPhrase(a, a);
    REQUIRE(alignment.sameSentence);
    auto b = a;
    b.wordTails.clear();
    const auto result = checkPhrase(a, a, b);
    CHECK(result.state == PhraseState::Consistent);
    CHECK(std::isnan(result.delta.roomDb));
    for (const auto& bands : a.bandDb)
        CHECK(std::all_of(bands.begin(), bands.end(), [](double db) { return std::isfinite(db); }));
    for (double d : values(result.delta))
        CHECK_FALSE(std::isinf(d));
    for (double d : values(result.limit))
        CHECK_FALSE(std::isinf(d));
}

TEST_CASE("参考句低频比、alpha 和词尾差的方向与数值")
{
    auto a = analysePhraseTake(sentence(48000), 48000);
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
    const auto a = analysePhraseTake(sine(fs, 180.0, 0.1, 1.0), fs);
    auto b = analysePhraseTake(sine(fs, 180.0 * std::exp2(2.0 / 12.0), 0.1, 1.0), fs);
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
    const auto a = analysePhraseTake(speech, fs);
    CHECK(std::isnan(a.f0MedianSemitones));
    CHECK(checkPhrase(a, a, a).unknownReason == PhraseUnknownReason::MissingMeasures);
    CHECK(checkPhrase(a, a, a, kSingingPhraseChecks).state == PhraseState::Consistent);
    CHECK(alignPhrase(a, a).cleanPoints >= 70);
}

TEST_CASE("参考句跨采样率共用频带，超出共同范围时缺测")
{
    const auto sample = [](double fs) {
        // 垫一层很低的底噪：数字静音不算底噪，没有基频的平稳频带要靠看得出的底噪才算活跃
        auto speech = whiteNoise(static_cast<std::size_t>(fs), 0.00004, 41);
        addSineBand(speech, fs, 150, 3250, 50, 0.035, 0.05, 0.95, 42);
        return analysePhraseTake(speech, fs);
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
    auto louder = a;
    for (double& db : louder.levelDb)
        db += 6.0;
    const auto changed = checkPhrase(a, a, louder);
    CHECK(changed.state == PhraseState::Different);
    CHECK(changed.unknownReason == PhraseUnknownReason::None);
    CHECK(changed.delta.levelDb == within(6.0, 0.1));
    CHECK(std::isnan(changed.delta.highDb));
    CHECK(changed.hint == PhraseHint::None);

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

TEST_CASE("参考句无安静段按百分位定活跃阈值，旧工程带安静字段的参考可照常对照")
{
    constexpr double fs = 48000;
    const auto speech = sentence(fs);
    const auto refA = analysePhraseTake(speech, fs);
    const auto refB = analysePhraseTake(sentence(fs, false, 1.03), fs);
    REQUIRE(alignPhrase(refA, refB).sameSentence);

    // 模拟旧工程读回的参考（带历史安静段字段），与无安静段的新录音对照应结论一致
    auto legacyA = refA;
    auto legacyB = refB;
    legacyA.silenceLevelDb = legacyB.silenceLevelDb = -72.0;
    legacyA.silenceEffectiveSec = legacyB.silenceEffectiveSec = 2.7;
    legacyA.silenceIqrDb = legacyB.silenceIqrDb = 1.2;

    const auto sameTake = analysePhraseTake(sentence(fs, false, 0.98), fs);
    const auto closerTake = analysePhraseTake(scaled(highShelf(speech, fs, -2.0, 350.0), 8.0), fs);
    const auto sameFresh = checkPhrase(refA, refB, sameTake);
    const auto sameLegacy = checkPhrase(legacyA, legacyB, sameTake);
    CHECK(sameFresh.state == PhraseState::Consistent);
    CHECK(sameLegacy.state == sameFresh.state);
    CHECK(sameLegacy.delta.levelDb == within(sameFresh.delta.levelDb, 1e-9));

    const auto closerFresh = checkPhrase(refA, refB, closerTake);
    const auto closerLegacy = checkPhrase(legacyA, legacyB, closerTake);
    CHECK(closerFresh.state == PhraseState::Different);
    CHECK(closerFresh.hint == PhraseHint::Closer);
    CHECK(closerLegacy.state == closerFresh.state);
    CHECK(closerLegacy.hint == closerFresh.hint);
}

TEST_CASE("参考句底噪高于绝对下限时纯底噪建不成参考，底噪里的朗读照常对照")
{
    constexpr double fs = 48000;
    // 底噪约 -55 dBFS，高于 speech_vad_floor_dbfs：活跃帧阈值要按这一遍自己的底噪抬起来
    const auto noise = [&](double seconds, std::uint64_t seed) {
        return whiteNoise(static_cast<std::size_t>(seconds * fs), 0.0018, seed);
    };
    REQUIRE(20.0 * std::log10(0.0018) > miciri::thr::phrase::speech_vad_floor_dbfs);

    SECTION("pure noise takes report insufficient points")
    {
        const auto a = analysePhraseTake(noise(3.0, 71), fs);
        const auto b = analysePhraseTake(noise(3.0, 72), fs);
        const auto ab = alignPhrase(a, b);
        CHECK(ab.match == PhraseMatch::InsufficientPoints);
        CHECK_FALSE(ab.sameSentence);
        CHECK(checkPhrase(a, b, analysePhraseTake(noise(3.0, 73), fs)).state == PhraseState::Unknown);
    }

    SECTION("digital silence inside a pure noise take does not make the floor look visible")
    {
        // 开头 10% 是宿主送的零：零不进底噪估计，否则第 5 百分位落到 -300 dB，底噪又会全判成活跃
        // 第二遍换成前级插件的残留（约 -200 dBFS），听不见，一样不进
        for (const double fill : {0.0, 1e-10})
        {
            CAPTURE(fill);
            const auto withZeros = [&](std::uint64_t seed) {
                auto x = noise(3.0, seed);
                for (std::size_t i = 0; i < static_cast<std::size_t>(0.3 * fs); ++i)
                    x[i] = i % 2 ? fill : -fill;
                return x;
            };
            const auto a = analysePhraseTake(withZeros(74), fs);
            const auto b = analysePhraseTake(withZeros(75), fs);
            CHECK(alignPhrase(a, b).match == PhraseMatch::InsufficientPoints);
        }
    }

    SECTION("reading with pauses gated to exact zeros by an upstream noise gate stays consistent")
    {
        // 上游噪声门：10 ms 一块，低于门限的块整块置零，停顿和朗读前后都是精确的零
        const auto gated = [&](double rate) {
            auto x = sentence(fs, false, rate, 0.5, 0.5);
            const auto block = static_cast<std::size_t>(0.01 * fs);
            for (std::size_t start = 0; start < x.size(); start += block)
            {
                const auto stop = std::min(x.size(), start + block);
                double power = 0.0;
                for (auto i = start; i < stop; ++i)
                    power += x[i] * x[i];
                if (power / static_cast<double>(stop - start) < 1e-6)
                    std::fill(x.begin() + static_cast<std::ptrdiff_t>(start),
                              x.begin() + static_cast<std::ptrdiff_t>(stop), 0.0);
            }
            return x;
        };
        const auto a = analysePhraseTake(gated(1.0), fs);
        const auto b = analysePhraseTake(gated(1.03), fs);
        REQUIRE(alignPhrase(a, b).sameSentence);
        const auto check = checkPhrase(a, b, analysePhraseTake(gated(0.98), fs));
        CHECK(check.unknownReason != PhraseUnknownReason::InsufficientPoints);
        CHECK(check.state == PhraseState::Consistent);
    }

    SECTION("reading inside the raised noise floor with 1 s of noise in front stays consistent")
    {
        const auto noisySentence = [&](double rate, std::uint64_t seed) {
            auto x = sentence(fs, false, rate, 1.0, 0.3);
            const auto n = noise(static_cast<double>(x.size()) / fs + 0.01, seed);
            for (std::size_t i = 0; i < x.size(); ++i)
                x[i] += n[i];
            return x;
        };
        const auto a = analysePhraseTake(noisySentence(1.0, 81), fs);
        const auto b = analysePhraseTake(noisySentence(1.03, 82), fs);
        REQUIRE(alignPhrase(a, b).sameSentence);
        CHECK(checkPhrase(a, b, analysePhraseTake(noisySentence(0.98, 83), fs)).state == PhraseState::Consistent);
    }
}

TEST_CASE("参考句电平变化需要同向频带证据")
{
    constexpr double fs = 48000;
    const auto speech = sentence(fs);
    const auto a = analysePhraseTake(speech, fs);
    const auto levelSmall = checkPhrase(a, a, analysePhraseTake(scaled(speech, 3.0), fs));
    CHECK(levelSmall.state == PhraseState::Different);
    CHECK(levelSmall.hint == PhraseHint::None);
    const auto softer = checkPhrase(a, a, analysePhraseTake(scaled(speech, -5.0), fs));
    CHECK(softer.state == PhraseState::Different);
    CHECK(softer.delta.levelDb == within(-5.0, 0.1));
    CHECK(softer.delta.lowDb == within(0.0, 0.1));
    CHECK(softer.delta.highDb == within(0.0, 0.1));
    CHECK(softer.hint == PhraseHint::None);
    const auto brighter = analysePhraseTake(scaled(highShelf(speech, fs, 2.0), 6.0), fs);
    CHECK(checkPhrase(a, a, brighter).hint == PhraseHint::None);
    const auto duller = analysePhraseTake(scaled(highShelf(speech, fs, -2.0), -6.0), fs);
    CHECK(checkPhrase(a, a, duller).hint == PhraseHint::None);
}

TEST_CASE("词尾仅作读数，音高变化参与判定")
{
    const auto a = analysePhraseTake(sentence(48000), 48000);
    auto b = a;
    REQUIRE_FALSE(b.wordTails.empty());
    for (auto& tail : b.wordTails)
        tail.second += 8.0;
    for (double& pitch : b.f0Semitones)
        pitch += 3.0;
    const auto result = checkPhrase(a, a, b);
    CHECK(result.state == PhraseState::Different);
    CHECK(result.delta.roomDb == within(8.0, 0.01));
    CHECK(result.delta.f0Semitones == within(3.0, 0.01));
    for (double& level : b.levelDb)
        level += 6.0;
    const auto singing = checkPhrase(a, a, b, kSingingPhraseChecks);
    CHECK(singing.delta.levelDb == within(6.0, 0.01));
    CHECK(singing.state == PhraseState::Consistent);
}

TEST_CASE("参考句确认项逐项判定，唱歌预设忽略音量和音高")
{
    const auto idx = [](PhraseCheckItem item) { return static_cast<std::size_t>(item); };
    PhraseCheck measured;
    measured.unknownReason = PhraseUnknownReason::None;
    measured.delta = {0, 0, 0, 0, 0, 0, 1};
    measured.limit = phraseLimits(measured.delta);
    const std::array<PhraseMeasures, 7> failing{{
        {8, 0, 0, 0, 0, 0, 1},
        {8, 2, 0, 0, 0, 0, 1},
        {0, 8, 0, 0, 0, 0, 1},
        {0, 0, 8, 0, 0, 0, 1},
        {0, 0, 0, 8, 0, 0, 1},
        {0, 0, 0, 0, 8, 0, 1},
        {0, 0, 0, 0, 0, 0, 0.8},
    }};
    for (std::size_t i = 0; i < failing.size(); ++i)
    {
        CAPTURE(i);
        const auto item = static_cast<PhraseCheckItem>(i);
        const auto selected = phraseCheckBit(item);
        const auto passed = judgePhrase(measured, selected);
        CHECK(passed.state == PhraseState::Consistent);
        CHECK(passed.statuses[i] == PhraseCheckStatus::Pass);
        auto changed = measured;
        changed.delta = failing[i];
        const auto failed = judgePhrase(changed, selected);
        CHECK(failed.state == PhraseState::Different);
        CHECK(failed.statuses[i] == PhraseCheckStatus::Fail);
        CHECK(std::count(failed.statuses.begin(), failed.statuses.end(), PhraseCheckStatus::Unchecked) == 6);
        CHECK(failed.hint == (item == PhraseCheckItem::Distance ? PhraseHint::Closer : PhraseHint::None));
    }

    measured.delta.levelDb = 8;
    measured.delta.f0Semitones = 2;
    const auto speech = judgePhrase(measured, kSpeechPhraseChecks);
    CHECK(speech.state == PhraseState::Different);
    CHECK(judgePhrase(speech, kSingingPhraseChecks).state == PhraseState::Consistent);
    CHECK(judgePhrase(measured, 0).state == PhraseState::Unknown);

    measured.delta.highDb = 2;
    CHECK(judgePhrase(measured, kSingingPhraseChecks).hint == PhraseHint::None);
    measured.delta.lowDb = std::numeric_limits<double>::quiet_NaN();
    const auto missing = judgePhrase(measured, kSingingPhraseChecks);
    CHECK(missing.state == PhraseState::Unknown);
    CHECK(missing.statuses[idx(PhraseCheckItem::Distance)] == PhraseCheckStatus::Unknown);

    auto referenceDelta = measured.delta;
    referenceDelta.rate = 0.8;
    CHECK(phraseLimits(referenceDelta).rate == within(2 * std::abs(std::log2(0.8)), 1e-9));
    CHECK(phraseLimits(referenceDelta).f0Semitones == 4.0);
}

TEST_CASE("说话预设勾选全部确认项，只有语速超出容差也判不一致")
{
    CHECK(kSpeechPhraseChecks == kAllPhraseChecks);
    CHECK(kSingingPhraseChecks != kSpeechPhraseChecks);
    PhraseCheck measured;
    measured.unknownReason = PhraseUnknownReason::None;
    measured.delta = {0, 0, 0, 0, 0, 0, 1};
    measured.limit = phraseLimits(measured.delta);
    const auto same = judgePhrase(measured, kSpeechPhraseChecks);
    CHECK(same.state == PhraseState::Consistent);
    CHECK(std::count(same.statuses.begin(), same.statuses.end(), PhraseCheckStatus::Pass) ==
          static_cast<std::ptrdiff_t>(kPhraseCheckItemNames.size()));

    measured.delta.rate = 0.8;
    const auto rate = static_cast<std::size_t>(PhraseCheckItem::Rate);
    const auto slower = judgePhrase(measured, kSpeechPhraseChecks);
    CHECK(slower.state == PhraseState::Different);
    CHECK(slower.statuses[rate] == PhraseCheckStatus::Fail);
    CHECK(slower.hint == PhraseHint::None);
    // 熄灭语速后只作读数，不影响结论
    const auto sixItems = static_cast<PhraseChecks>(kSpeechPhraseChecks ^ phraseCheckBit(PhraseCheckItem::Rate));
    const auto withoutRate = judgePhrase(measured, sixItems);
    CHECK(withoutRate.state == PhraseState::Consistent);
    CHECK(withoutRate.statuses[rate] == PhraseCheckStatus::Unchecked);
}

TEST_CASE("参考句语音非有限样本按零处理")
{
    constexpr double fs = 48000;
    auto speech = sentence(fs);
    speech[15000] = std::numeric_limits<double>::infinity();
    speech[20000] = std::numeric_limits<double>::quiet_NaN();
    const auto a = analysePhraseTake(speech, fs);
    speech[15000] = speech[20000] = 0.0;
    const auto b = analysePhraseTake(speech, fs);
    CHECK(a.bandDb == b.bandDb);
    CHECK(a.levelDb == b.levelDb);
    CHECK(a.f0MedianSemitones == b.f0MedianSemitones);
}

TEST_CASE("参考句大比例削波排除差值并报告点数不足")
{
    const auto a = analysePhraseTake(sine(48000, 180, 0.1, 1.0), 48000);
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
    auto speech = sentence(fs, false, 1.0, 0.6, 0.6);
    const auto a = analysePhraseTake(speech, fs);
    addTick(speech, fs, 0.1, 1.1);
    addTick(speech, fs, 2.9, 1.1);
    const auto b = analysePhraseTake(speech, fs);
    CHECK(a.bandDb.size() == b.bandDb.size());
    CHECK(alignPhrase(a, b).sameSentence);
}

TEST_CASE("参考句保存活跃标志并容纳非有限谱值")
{
    const auto a = analysePhraseTake(sentence(48000), 48000);
    const auto aa = alignPhrase(a, a);
    REQUIRE(aa.sameSentence);
    auto b = a;
    b.silenceLevelDb = -10.0;
    CHECK(alignPhrase(a, b).cost == within(0.0, 1e-9));
    b.bandDb.front()[0] = std::numeric_limits<double>::quiet_NaN();
    b.bandDb.back()[1] = std::numeric_limits<double>::infinity();
    CHECK(std::isfinite(alignPhrase(a, b).cost));
}
} // namespace
