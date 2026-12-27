// SPDX-License-Identifier: GPL-3.0-or-later
//
// 喷麦：起音切音节、同音节瞬态比、一遍字表取最大值。
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cmath>
#include <limits>

#include "config/Thresholds.h"
#include "core/voice/VoiceSynth.h"
#include "voice/Voice.h"

using namespace miciri;
using namespace miciri::testing;

namespace
{
constexpr double kNone = -200.0; // 这个字不喷
// 不喷的字比值接近 0：合成基线跨基频在 1 dB 以内，这里留 1 dB 余量
constexpr double kCleanMaxDb = 2.0;
// 一个喷的字：爆发比元音的低频高 kPopDb，比值要明显高出不喷的字（不要求等于 kPopDb，起音窗与元音参考都会摊薄一点）
constexpr double kPopDb = 10.0;
constexpr double kPoppedMinDb = 6.0;

std::vector<double> listWithOnePop(double popDb)
{
    std::vector<double> pops(12, kNone);
    pops[7] = popDb;
    return pops;
}

std::vector<double> listWithTwoPops(double popDb)
{
    std::vector<double> pops = listWithOnePop(popDb);
    pops[3] = popDb;
    return pops;
}

// 碰到话筒架的闷响：hz 的正弦，2 ms 起、按时间常数 tau 指数衰减，长 seconds。能量几乎全在 100 Hz 以下
void addThump(std::vector<double>& x, double fs, double startSec, double seconds, double hz, double amplitude,
              double tau)
{
    const auto start = static_cast<std::size_t>(startSec * fs);
    const auto length = static_cast<std::size_t>(seconds * fs);
    for (std::size_t i = 0; i < length && start + i < x.size(); ++i)
    {
        const double t = static_cast<double>(i) / fs;
        const double attack = t < 0.002 ? 0.5 - 0.5 * std::cos(kPi * t / 0.002) : 1.0;
        x[start + i] += amplitude * attack * std::exp(-t / tau) * std::sin(2.0 * kPi * hz * t);
    }
}

// 第 i 个音节（字表里起音在 0.5 + 1.1 i 秒）前后一段里不滤波的样本峰值，dBFS。这一段从起音前 30 ms 到起音后
// 200 ms，盖住分析用的起音峰值窗口（起音前 20 ms 到起音后 150 ms 再加一帧），爆发和元音的开头都在里面
double syllablePeakDbfs(const std::vector<double>& x, double fs, int i)
{
    const double t = 0.5 + 1.1 * static_cast<double>(i);
    const auto from = static_cast<std::size_t>((t - 0.03) * fs);
    const auto to = std::min(x.size(), static_cast<std::size_t>((t + 0.2) * fs));
    double peak = 0.0;
    for (std::size_t k = from; k < to; ++k)
        peak = std::max(peak, std::fabs(x[k]));
    return 20.0 * std::log10(peak);
}

double medianRatio(const std::vector<core::PlosiveEvent>& events)
{
    std::vector<double> r;
    for (const auto& e : events)
        r.push_back(e.ratioDb);
    std::sort(r.begin(), r.end());
    return r.empty() ? 0.0 : r[r.size() / 2];
}
} // namespace

TEST_CASE("喷麦：每个音节一个事件，不喷的字比值接近 0", "[voice][plosive]")
{
    const double fs = 48000.0;
    const auto x = wordList(fs, std::vector<double>(12, kNone));
    const auto events = core::plosiveEvents(x, fs);
    REQUIRE(events.size() == 12);
    for (std::size_t i = 0; i < events.size(); ++i)
    {
        INFO("syllable " << i << " ratio " << events[i].ratioDb);
        CHECK(std::fabs(events[i].ratioDb) < kCleanMaxDb);
        CHECK(events[i].startSec == within(0.5 + 1.1 * static_cast<double>(i), 0.05));
    }
    const auto r = core::analysePlosive(x, fs);
    CHECK(r.verdict.severity == core::Severity::Light);
    CHECK(r.confidence.level == core::Reliability::Trusted);
    CHECK(r.measures.worstRatioDb < kCleanMaxDb);
}

TEST_CASE("喷麦：录音停在最后一个音节中间时，证据不越过录音结尾", "[voice][plosive]")
{
    const double fs = 48000.0;
    auto x = wordList(fs, listWithOnePop(kPopDb));
    x.resize(static_cast<std::size_t>((0.5 + 1.1 * 11.0 + 0.25) * fs));
    const double seconds = static_cast<double>(x.size()) / fs;
    const auto events = core::plosiveEvents(x, fs);
    REQUIRE(events.size() == 12);
    for (const auto& e : events)
        CHECK(e.endSec <= seconds);
    for (const auto& m : core::analysePlosive(x, fs).evidence.marks)
        CHECK(m.endSec <= seconds);
}

TEST_CASE("喷麦：字之间被噪声门关成静音时，间隔短也不漏字", "[voice][plosive]")
{
    const double fs = 48000.0;
    // 字之间是数字零，或只有前级插件的残留（约 -200 dBFS）
    for (const double residue : {0.0, 1e-10})
        for (const double gap : {0.21, 0.23, 0.25, 0.4})
        {
            CAPTURE(residue, gap);
            std::vector<double> x(static_cast<std::size_t>((0.5 + 6.0 * (0.3 + gap)) * fs), 0.0);
            for (int i = 0; i < 6; ++i)
                addVowel(x, fs, 0.5 + i * (0.3 + gap), 0.3, 140.0, 0.3);
            mix(x, whiteNoise(x.size(), residue, 13));
            CHECK(core::plosiveEvents(x, fs).size() == 6);
        }
}

TEST_CASE("喷麦：读数取一遍字表的最大值，一个喷的字就够", "[voice][plosive]")
{
    const double fs = 48000.0;
    const auto x = wordList(fs, listWithOnePop(kPopDb));
    const auto events = core::plosiveEvents(x, fs);
    REQUIRE(events.size() == 12);
    const auto r = core::analysePlosive(x, fs);
    INFO("worst " << r.measures.worstRatioDb << " median " << medianRatio(events));
    // 只有第 8 个字喷：最大值落在它上面，中位数仍接近 0（取中位数就会漏掉）
    CHECK(r.measures.worstRatioDb == within(events[7].ratioDb, 1e-12));
    CHECK(r.measures.worstRatioDb > kPoppedMinDb);
    CHECK(medianRatio(events) < kCleanMaxDb);
    // 档位按最重的那一下（较差还要至少两下超过较差的线）
    CHECK(r.verdict.severity == core::gradePlosive(r.measures.worstRatioDb, r.verdict.eventsOverHeavy,
                                                   thr::plosive::moderate_above_db, thr::plosive::heavy_above_db,
                                                   thr::plosive::heavy_min_events));
    CHECK(r.measures.events == 12);
    REQUIRE_FALSE(r.evidence.marks.empty());
    CHECK(r.evidence.marks[7].kind == core::EvidenceKind::Plosive);
}

TEST_CASE("喷麦：电平管上的最响一次是最重那一下的宽带样本峰值", "[voice][plosive]")
{
    const double fs = 48000.0;
    // 第 8 个字喷（爆发约 0.75 满刻度，远高于元音约 0.26）：读数就是这个音节起音附近不滤波的样本峰值。
    // 48 kHz 不抽取，分析用的样本就是输入本身，所以和直接量的峰值逐位相同（容差 1e-9 dB 只留给对数的舍入）
    auto x = wordList(fs, listWithOnePop(8.0));
    const auto popped = core::analysePlosive(x, fs);
    const double expected = syllablePeakDbfs(x, fs, 7);
    INFO("loudest " << popped.measures.loudestDbfs << " expected " << expected);
    CHECK(popped.measures.loudestDbfs == within(expected, 1e-9));
    CHECK(popped.measures.loudestDbfs > 20.0 * std::log10(0.3) + 4.0); // 是爆发的峰值，不是元音的

    // 第 4 个字不喷、元音却响得多（约 1.5 满刻度，整段最响的样本在它上面）：读数仍取最重的那一下（第 8 个字），
    // 不取峰值最大的音节，也不取整段的峰值
    addVowel(x, fs, 0.5 + 1.1 * 3.0 + 0.02, 0.3, 140.0, 1.5);
    const auto loudVowel = core::analysePlosive(x, fs);
    REQUIRE(loudVowel.measures.events == 12);
    CHECK(loudVowel.measures.worstRatioDb == within(popped.measures.worstRatioDb, 1e-9));
    CHECK(loudVowel.measures.loudestDbfs == within(expected, 1e-9));
    CHECK(syllablePeakDbfs(x, fs, 3) > loudVowel.measures.loudestDbfs + 3.0);
}

TEST_CASE("喷麦：爆发越强比值越大", "[voice][plosive]")
{
    const double fs = 48000.0;
    double previous = -std::numeric_limits<double>::infinity();
    for (double popDb : {-6.0, 0.0, 6.0, 12.0})
    {
        const auto r = core::analysePlosive(wordList(fs, listWithOnePop(popDb)), fs);
        INFO("pop " << popDb << " dB -> worst " << r.measures.worstRatioDb);
        CHECK(r.measures.worstRatioDb > previous + 3.0);
        previous = r.measures.worstRatioDb;
    }
}

TEST_CASE("喷麦：后面没有元音的低频闷响不算音节", "[voice][plosive]")
{
    // 一遍字表念完，再录 2.5 s 底噪；其中一份在字表结束 0.6 s 后碰一下话筒架：0.28 s、60 Hz、逐渐衰减的闷响，
    // 几乎全在 100 Hz 以下，后面只有底噪。它有起音，元音窗里却只有闷响的尾巴和底噪，不能当成一次很重的喷麦
    const double fs = 48000.0;
    auto quiet = wordList(fs, std::vector<double>(12, kNone));
    const double listEnd = static_cast<double>(quiet.size()) / fs;
    const auto tail = whiteNoise(static_cast<std::size_t>(2.5 * fs), 1e-4, 23);
    quiet.insert(quiet.end(), tail.begin(), tail.end());
    auto bumped = quiet;
    const double thumpAt = listEnd + 0.6;
    addThump(bumped, fs, thumpAt, 0.28, 60.0, 0.02, 0.06);

    const auto before = core::analysePlosive(quiet, fs);
    const auto after = core::analysePlosive(bumped, fs);
    INFO("worst " << before.measures.worstRatioDb << " -> " << after.measures.worstRatioDb << ", events "
                  << before.measures.events << " -> " << after.measures.events);
    REQUIRE(before.measures.events == 12);
    CHECK(before.measures.worstRatioDb < kCleanMaxDb); // 字都不喷：闷响要是算进来，最大值会落在它上面
    CHECK(after.measures.events == before.measures.events);
    CHECK(after.measures.worstRatioDb == within(before.measures.worstRatioDb, 0.05));
    for (const auto& e : core::plosiveEvents(bumped, fs))
        CHECK(e.startSec < thumpAt - 0.3);
}

TEST_CASE("喷麦：底噪高、刚过起音门限的真实音节照样算", "[voice][plosive]")
{
    // 底噪抬到约 -40 dBFS：起音刚好高出底噪 20 dB 以上，元音频带比底噪高约 25 dB
    const double fs = 48000.0;
    auto x = wordList(fs, listWithOnePop(kPopDb));
    const auto noise = whiteNoise(x.size(), 0.01, 29);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] += noise[i];
    const auto r = core::analysePlosive(x, fs);
    INFO("worst " << r.measures.worstRatioDb);
    CHECK(r.measures.events == 12);
    CHECK(r.measures.worstRatioDb > kPoppedMinDb);
}

TEST_CASE("喷麦：按最重的一下分三档，较差要至少两下，并数出超过两条线的音节", "[voice][plosive]")
{
    namespace p = thr::plosive;
    const double fs = 48000.0;
    const auto clean = core::analysePlosive(wordList(fs, std::vector<double>(12, kNone)), fs);
    CHECK(clean.verdict.severity == core::Severity::Light);
    CHECK(clean.verdict.eventsOverModerate == 0);
    CHECK(clean.verdict.eventsOverHeavy == 0);
    CHECK(core::toneOf(clean.verdict) == core::Tone::Green);
    // 一个字喷：落在一般里，离两条线都够远
    const auto fair = core::analysePlosive(wordList(fs, listWithOnePop(5.0)), fs);
    INFO("fair worst " << fair.measures.worstRatioDb);
    CHECK(fair.measures.worstRatioDb > p::moderate_above_db + 1.0);
    CHECK(fair.measures.worstRatioDb < p::heavy_above_db - 1.0);
    CHECK(fair.verdict.severity == core::Severity::Moderate);
    CHECK(fair.verdict.eventsOverModerate == 1);
    CHECK(fair.verdict.eventsOverHeavy == 0);
    CHECK(core::toneOf(fair.verdict) == core::Tone::Amber);
    // 只有一下重喷：最重的一下超过较差的线，但只有这一下，算一般（防偶然一下误判）
    const auto once = core::analysePlosive(wordList(fs, listWithOnePop(20.0)), fs);
    INFO("once worst " << once.measures.worstRatioDb);
    CHECK(once.measures.worstRatioDb > p::heavy_above_db + 1.0);
    CHECK(once.verdict.severity == core::Severity::Moderate);
    CHECK(once.verdict.eventsOverModerate == 1);
    CHECK(once.verdict.eventsOverHeavy == 1);
    CHECK(core::toneOf(once.verdict) == core::Tone::Amber);
    CHECK(once.measures.events == 12);
    // 两下重喷才到较差，其余的字照样不喷
    const auto poor = core::analysePlosive(wordList(fs, listWithTwoPops(20.0)), fs);
    INFO("poor worst " << poor.measures.worstRatioDb);
    CHECK(poor.measures.worstRatioDb > p::heavy_above_db + 1.0);
    CHECK(poor.verdict.severity == core::Severity::Heavy);
    CHECK(poor.verdict.eventsOverModerate == 2);
    CHECK(poor.verdict.eventsOverHeavy == 2);
    CHECK(core::toneOf(poor.verdict) == core::Tone::Red);
    CHECK(poor.measures.events == 12);
    // 整遍只有一个字、而且它超过较差的线：也只有一下，算一般
    const auto single = core::analysePlosive(wordList(fs, std::vector<double>{20.0}), fs);
    INFO("single worst " << single.measures.worstRatioDb);
    CHECK(single.measures.events == 1);
    CHECK(single.verdict.eventsOverHeavy == 1);
    CHECK(single.verdict.severity == core::Severity::Moderate);
}

TEST_CASE("喷麦：分档的边界值", "[voice][plosive][grade]")
{
    namespace p = thr::plosive;
    const auto grade = [](double worst, std::int64_t overHeavy) {
        return core::gradePlosive(worst, overHeavy, p::moderate_above_db, p::heavy_above_db, p::heavy_min_events);
    };
    const auto minEvents = static_cast<std::int64_t>(p::heavy_min_events);
    REQUIRE(minEvents == 2);
    // 正好落在线上算较好的一档
    CHECK(grade(p::moderate_above_db, 0) == core::Severity::Light);
    CHECK(grade(std::nextafter(p::moderate_above_db, 100.0), 0) == core::Severity::Moderate);
    CHECK(grade(p::heavy_above_db, 0) == core::Severity::Moderate);
    // 超过较差的线：差一下不到较差，够了就是较差
    const double over = std::nextafter(p::heavy_above_db, 100.0);
    CHECK(grade(over, minEvents - 1) == core::Severity::Moderate);
    CHECK(grade(over, minEvents) == core::Severity::Heavy);
    CHECK(grade(over, minEvents + 5) == core::Severity::Heavy);
    // 计数和最大值对不上（没有音节超过）时只按最大值，不升到较差
    CHECK(grade(over, 0) == core::Severity::Moderate);
}

TEST_CASE("喷麦：同一段录音整体衰减不改变比值", "[voice][plosive]")
{
    const double fs = 48000.0;
    const auto loud = core::analysePlosive(wordList(fs, listWithOnePop(8.0)), fs);
    const auto soft = core::analysePlosive(wordList(fs, listWithOnePop(8.0), 0.25), fs);
    CHECK(soft.measures.events == loud.measures.events);
    CHECK(soft.measures.worstRatioDb == within(loud.measures.worstRatioDb, 0.5));
    // 最响一次是绝对电平：跟着整体衰减走 12.04 dB（乘 0.25 在浮点里是精确的，容差只留给对数的舍入）
    CHECK(loud.measures.loudestDbfs - soft.measures.loudestDbfs == within(-20.0 * std::log10(0.25), 1e-6));
}

TEST_CASE("喷麦：各采样率结果一致", "[voice][plosive]")
{
    const auto reference = core::analysePlosive(wordList(48000.0, listWithOnePop(8.0)), 48000.0).measures;
    for (double fs : kRates)
    {
        const auto r = core::analysePlosive(wordList(fs, listWithOnePop(8.0)), fs);
        INFO("fs " << fs << " worst " << r.measures.worstRatioDb << " loudest " << r.measures.loudestDbfs);
        CHECK(r.measures.events == 12);
        CHECK(r.measures.worstRatioDb == within(reference.worstRatioDb, 1.0));
        // 峰值在爆发的 60 Hz 上：换采样率、高于 48 kHz 先抽取都只挪一点采样点的位置，留 0.5 dB
        CHECK(r.measures.loudestDbfs == within(reference.loudestDbfs, 0.5));
    }
}

TEST_CASE("喷麦：没有起音时要求再测，NaN 与 Inf 不让分析失效", "[voice][plosive]")
{
    const double fs = 48000.0;
    const auto quiet = core::analysePlosive(whiteNoise(static_cast<std::size_t>(3.0 * fs), 1e-4, 3), fs);
    CHECK(quiet.measures.events == 0);
    CHECK(quiet.confidence.level == core::Reliability::Retest);
    CHECK(quiet.confidence.reason == core::RetestReason::TooShort);
    CHECK(quiet.measures.loudestDbfs == 0.0); // 0 次：不是测量值，留默认的 0（上层先看 events）

    auto x = wordList(fs, listWithOnePop(kPopDb));
    const auto clean = core::analysePlosive(x, fs);
    x[static_cast<std::size_t>(0.2 * fs)] = std::numeric_limits<double>::quiet_NaN();
    x[static_cast<std::size_t>(0.3 * fs)] = std::numeric_limits<double>::infinity();
    const auto dirty = core::analysePlosive(x, fs);
    CHECK(std::isfinite(dirty.measures.worstRatioDb));
    CHECK(dirty.measures.events == clean.measures.events);
    CHECK(dirty.measures.loudestDbfs == within(clean.measures.loudestDbfs, 1e-9)); // 坏样本当 0，不进峰值
}

TEST_CASE("喷麦：22.05 kHz 也能切出音节", "[voice][plosive]")
{
    const double fs = 22050.0;
    const auto r = core::analysePlosive(wordList(fs, listWithOnePop(kPopDb)), fs);
    CHECK(r.measures.events == 12);
    CHECK(r.measures.worstRatioDb > kPoppedMinDb);
}
