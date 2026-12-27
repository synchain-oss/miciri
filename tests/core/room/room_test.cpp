// SPDX-License-Identifier: GPL-3.0-or-later
//
// 房间 T20 与位置 D/R：已知 T60 的衰减噪声给解析真值；门限只作废那一下的那个频带；重复性按偏离中位数；
// 削波不影响 T20、D/R 只用没削波的几下；与分块方式无关。
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cmath>
#include <limits>
#include <optional>

#include "config/Thresholds.h"
#include "core/room/ClapSynth.h"
#include "room/Butterworth.h"
#include "room/Room.h"

using namespace miciri;
using namespace miciri::testing;
using core::ClapBandStatus;

namespace
{
int countStatus(const core::ReverbAnalysis& a, ClapBandStatus st)
{
    int n = 0;
    for (const auto& c : a.claps)
        n += static_cast<int>(
            std::count_if(c.bands.begin(), c.bands.end(), [st](const core::ClapBand& b) { return b.status == st; }));
    return n;
}

// 把 [from, to) 秒的样本全部置为严格数字零（门限关上）
void zeroOut(std::vector<double>& x, double fs, double from, double to)
{
    std::fill(x.begin() + static_cast<std::ptrdiff_t>(from * fs), x.begin() + static_cast<std::ptrdiff_t>(to * fs),
              0.0);
}
} // namespace

TEST_CASE("band filters put the band edges at -3 dB at every rate")
{
    for (double fs : kRates)
        for (double fc : thr::reverb::bands_hz)
        {
            INFO("fs " << fs << " fc " << fc);
            const auto f = core::dsp::makeButterworthBandpass(4, fc / std::sqrt(2.0), fc * std::sqrt(2.0), fs);
            CHECK(f.stages().size() == 4);
            CHECK(f.magnitudeDb(fc / std::sqrt(2.0), fs) == within(-3.0103, 0.01));
            CHECK(f.magnitudeDb(fc * std::sqrt(2.0), fs) == within(-3.0103, 0.01));
            CHECK(f.magnitudeDb(fc / 4.0, fs) < -40.0);
        }
}

TEST_CASE("T20 recovers a known T60 in every band at every rate")
{
    // 衰减噪声的每一次实现都有随机起伏（500 Hz 倍频带最窄，单下约 ±5%），所以取四段独立录音的平均来对真值；
    // 500 Hz 放宽到 8%，其余 5%。同一批录音里一次门限也不许误报。
    for (double fs : {44100.0, 48000.0, 96000.0, 192000.0})
        for (double t60 : {0.2, 0.4, 0.8})
        {
            INFO("fs " << fs << " T60 " << t60);
            std::array<double, 4> sum{};
            double tMid = 0.0;
            for (std::uint64_t seed = 1; seed <= 4; ++seed)
            {
                ClapTrain c;
                c.fs = fs;
                c.seed = seed;
                c.t60 = [t60](int) { return t60; };
                const core::ReverbAnalysis a = core::analyseReverb(makeClaps(c), fs);
                REQUIRE(a.claps.size() == 8);
                REQUIRE(a.result.confidence.level == core::Reliability::Trusted);
                CHECK(countStatus(a, ClapBandStatus::Gated) == 0);
                for (std::size_t b = 0; b < 4; ++b)
                    sum[b] += a.result.measures.t20Sec[b] / 4.0;
                tMid += a.result.measures.tMidSec / 4.0;
            }
            CHECK(sum[0] == within(t60, 0.08 * t60));
            for (std::size_t b = 1; b < 4; ++b)
                CHECK(sum[b] == within(t60, 0.05 * t60));
            CHECK(tMid == within(t60, 0.05 * t60));
        }
}

TEST_CASE("T20 bands follow the starting thresholds")
{
    const auto bandFor = [](double t60) {
        ClapTrain c;
        c.t60 = [t60](int) { return t60; };
        return core::analyseReverb(makeClaps(c), c.fs).result.verdict.band;
    };
    CHECK(bandFor(0.18) == core::ReverbBand::Dry);
    CHECK(bandFor(0.35) == core::ReverbBand::Normal);
    CHECK(bandFor(0.55) == core::ReverbBand::Boomy);
    CHECK(bandFor(0.9) == core::ReverbBand::VeryBoomy);
}

TEST_CASE("a strong direct sound is not taken for a gate")
{
    for (double fs : {44100.0, 96000.0})
    {
        ClapTrain c;
        c.fs = fs;
        c.tailGain = 0.004; // 直达比尾巴强得多（近处拍手）
        c.t60 = [](int) { return 0.2; };
        CHECK(countStatus(core::analyseReverb(makeClaps(c), fs), ClapBandStatus::Gated) == 0);
    }
}

TEST_CASE("digital zeros in one tail void only that clap, not the whole set")
{
    ClapTrain c;
    std::vector<double> x = makeClaps(c);
    zeroOut(x, c.fs, clapTime(c, 3) + 0.12, clapTime(c, 3) + 1.0);
    const core::ReverbAnalysis a = core::analyseReverb(x, c.fs);
    for (std::size_t i = 0; i < a.claps.size(); ++i)
        for (const auto& b : a.claps[i].bands)
            CHECK((b.status == ClapBandStatus::Gated) == (i == 3));
    CHECK(a.result.confidence.level == core::Reliability::Trusted);
    CHECK(a.result.verdict.gated == false);
    CHECK(a.result.measures.tMidSec == within(0.4, 0.02));

    // 零段里留着前级插件的极小残留（约 -200 dBFS）：照样认得出。整套结果里尾巴突然掉下去也会判门限，
    // 所以零段本身另外核对；没有零段的那几下不受影响
    core::ClapCapture capture(c.fs);
    std::vector<double> tail = x;
    mix(tail, whiteNoise(tail.size(), fromDb(-200.0), 7));
    capture.push(tail.data(), tail.size());
    CHECK(capture.zeroRunWithin(clapTime(c, 3) + 0.2, clapTime(c, 3) + 0.9));
    CHECK_FALSE(capture.zeroRunWithin(clapTime(c, 2), clapTime(c, 3)));
    mix(x, whiteNoise(x.size(), fromDb(-200.0), 7));
    const core::ReverbAnalysis residue = core::analyseReverb(x, c.fs);
    REQUIRE(residue.claps.size() == a.claps.size());
    for (std::size_t i = 0; i < residue.claps.size(); ++i)
        for (const auto& b : residue.claps[i].bands)
            CHECK((b.status == ClapBandStatus::Gated) == (i == 3));
}

TEST_CASE("a gate in one band voids only that band")
{
    // 尾巴分成低频（350-1400 Hz）与高频（3.4-5 kHz）两部分，只有高频那部分在 100 ms 后被压掉 60 dB
    ClapTrain c;
    c.tailGain = 0.0;
    std::vector<double> x = makeClaps(c);
    ClapTrain tail = c;
    tail.direct = 0.0;
    tail.tailGain = 0.02;
    tail.noiseRms = 0.0;
    std::vector<double> low = makeClaps(tail);
    tail.seed = 99;
    tail.tailShape = [](int, double t) { return t < 0.1 ? 1.0 : 1e-3; };
    std::vector<double> high = makeClaps(tail);
    auto lowFilter = core::dsp::makeButterworthBandpass(4, 350.0, 1400.0, c.fs);
    auto highFilter = core::dsp::makeButterworthBandpass(4, 3400.0, 5000.0, c.fs);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] += lowFilter.process(low[i]) + highFilter.process(high[i]);

    const core::ReverbAnalysis a = core::analyseReverb(x, c.fs);
    REQUIRE(a.claps.size() == 8);
    for (const auto& clap : a.claps)
    {
        CHECK(clap.bands[0].status == ClapBandStatus::Valid);
        CHECK(clap.bands[1].status == ClapBandStatus::Valid);
        CHECK(clap.bands[3].status == ClapBandStatus::Gated);
    }
    CHECK(a.result.confidence.level == core::Reliability::Trusted);
    CHECK(a.result.verdict.gated == false);
    CHECK(a.result.measures.t20Sec[3] == 0.0);
    CHECK(a.result.measures.tMidSec == within(0.4, 0.04));
}

TEST_CASE("gates in most claps leave the main bands short and mark the result gated")
{
    ClapTrain c;
    std::vector<double> x = makeClaps(c);
    for (int i = 0; i < 6; ++i)
        zeroOut(x, c.fs, clapTime(c, i) + 0.12, clapTime(c, i) + 1.0);
    const core::ReverbAnalysis a = core::analyseReverb(x, c.fs);
    CHECK(a.result.confidence.level == core::Reliability::Retest);
    CHECK(a.result.confidence.reason == core::RetestReason::GateDetected);
    CHECK(a.result.verdict.gated);
    CHECK(core::toneOf(a.result.verdict) == core::Tone::None);
    CHECK(core::cardTone(a.result) == core::Tone::None);
}

TEST_CASE("one gated clap among noisy ones is reported as noise, not as a gate")
{
    ClapTrain c;
    c.noiseRms = c.tailGain * fromDb(-25.0);
    std::vector<double> x = makeClaps(c);
    zeroOut(x, c.fs, clapTime(c, 2) + 0.12, clapTime(c, 2) + 1.0);
    const core::ReverbAnalysis a = core::analyseReverb(x, c.fs);
    CHECK(countStatus(a, ClapBandStatus::Gated) > 0);
    CHECK(a.result.confidence.reason == core::RetestReason::LowPnr);
    CHECK_FALSE(a.result.verdict.gated);
}

TEST_CASE("a very reverberant room: tail peaks are not taken for new claps")
{
    // 直达只比尾巴起点高 10 dB，T60 1.5 s：半秒处的尾巴峰值仍高过“最响减 25 dB”，但前面总有同样响的尾巴，没有起音
    ClapTrain c;
    c.direct = c.tailGain * fromDb(10.0);
    c.t60 = [](int) { return 1.5; };
    const core::ReverbAnalysis a = core::analyseReverb(makeClaps(c), c.fs);
    REQUIRE(a.claps.size() == 8);
    for (int i = 0; i < 8; ++i)
        CHECK(a.claps[static_cast<std::size_t>(i)].timeSec == within(clapTime(c, i), 0.01));
    REQUIRE(a.result.confidence.level == core::Reliability::Trusted);
    CHECK(a.result.measures.tMidSec == within(1.5, 0.08 * 1.5));
    CHECK(a.result.verdict.band == core::ReverbBand::VeryBoomy);
}

TEST_CASE("repeatability drops claps far from the median, not the whole band")
{
    SECTION("a wide but consistent spread is kept (max/min above 1.4)")
    {
        ClapTrain c;
        c.t60 = [](int i) { return i % 2 ? 0.47 : 0.33; };
        const core::ReverbAnalysis a = core::analyseReverb(makeClaps(c), c.fs);
        CHECK(a.result.confidence.level == core::Reliability::Trusted);
        CHECK(countStatus(a, ClapBandStatus::Outlier) == 0);
        CHECK(a.result.measures.repeatMaxOverMin > 1.4);
    }
    SECTION("two wild claps are dropped as outliers")
    {
        ClapTrain c;
        c.t60 = [](int i) { return i == 2 || i == 5 ? 0.9 : 0.4; };
        const core::ReverbAnalysis a = core::analyseReverb(makeClaps(c), c.fs);
        CHECK(a.result.confidence.level == core::Reliability::Trusted);
        for (const auto& b : a.claps[2].bands)
            CHECK(b.status == ClapBandStatus::Outlier);
        CHECK(a.result.measures.tMidSec == within(0.4, 0.02));
    }
    SECTION("no three claps agree")
    {
        ClapTrain c;
        c.claps = 5;
        c.t60 = [](int i) { return std::array<double, 5>{0.2, 0.28, 0.45, 0.7, 1.0}[static_cast<std::size_t>(i)]; };
        const core::ReverbAnalysis a = core::analyseReverb(makeClaps(c), c.fs);
        CHECK(a.result.confidence.reason == core::RetestReason::Unstable);
        CHECK(a.result.verdict.gated == false);
    }
}

TEST_CASE("too few claps and too little peak-to-noise ask for a retest")
{
    ClapTrain few;
    few.claps = 2;
    const core::ReverbAnalysis two = core::analyseReverb(makeClaps(few), few.fs);
    CHECK(two.result.confidence.reason == core::RetestReason::FewClaps);
    // 再测的结果没有结论：档位还是默认的“正常”（绿），卡片必须无色
    CHECK(core::toneOf(two.result.verdict) == core::Tone::Green);
    CHECK(core::cardTone(two.result) == core::Tone::None);

    ClapTrain noisy;
    noisy.noiseRms = noisy.tailGain * fromDb(-25.0);
    const core::ReverbAnalysis a = core::analyseReverb(makeClaps(noisy), noisy.fs);
    CHECK(a.result.confidence.reason == core::RetestReason::LowPnr);
    CHECK(a.result.measures.bandPnrDb[0] < thr::reverb::band_pnr_min_db);
}

TEST_CASE("clipping the direct sound leaves T20 alone")
{
    // 削波的噪声猝发作直达；尾巴调响一些，让直达与尾巴的比例和正常拍手相近
    ClapTrain c;
    c.direct = 0.0;
    c.tailGain = 0.3;
    std::vector<double> x = makeClaps(c);
    Rng rng(5);
    for (int i = 0; i < c.claps; ++i)
    {
        const auto at = static_cast<std::size_t>(clapTime(c, i) * c.fs);
        for (std::size_t n = 0; n < 48; ++n)
            x[at + n] += 4.0 * rng.gauss();
    }
    for (double& v : x)
        v = std::clamp(v, -1.0, 1.0); // 像转换器一样整段限幅
    const core::ReverbAnalysis a = core::analyseReverb(x, c.fs);
    REQUIRE(a.claps.size() == 8);
    for (const auto& clap : a.claps)
        CHECK(clap.clipped);
    CHECK(a.result.confidence.level == core::Reliability::Trusted);
    CHECK(a.result.measures.tMidSec == within(0.4, 0.04));
}

TEST_CASE("D/R matches the analytic ratio and its bands")
{
    for (double fs : {44100.0, 48000.0, 96000.0})
        for (double target : {-2.0, 8.0, 18.0})
        {
            INFO("fs " << fs << " D/R " << target);
            ClapTrain c;
            c.fs = fs;
            c.claps = 5;
            c.tailDelayMs = 15.0; // 尾巴整个落在直达窗之后
            c.tailGain = 0.002;
            c.t60 = [](int) { return 0.4; };
            // 直达能量 direct^2，尾巴能量由解析式给出：按目标比值反推直达幅度
            c.direct = std::sqrt(tailEnergyFrom(c, 0.4, 0.0) * std::pow(10.0, target / 10.0));
            const core::DirectRatioAnalysis a = core::analyseDirectRatio(makeClaps(c), fs);
            REQUIRE(a.result.confidence.level == core::Reliability::Trusted);
            CHECK(a.result.measures.drDb == within(target, 1.0));
            CHECK_FALSE(a.result.measures.lowerBoundOnly);
            // 三个目标各落在一档里，离线都够远：−2 较差、+8 一般、+18 优秀
            const core::Tone want = target < 0.0    ? core::Tone::Red
                                    : target < 10.0 ? core::Tone::Amber
                                                    : core::Tone::Green;
            CHECK(a.result.verdict.graded);
            CHECK(core::cardTone(a.result) == want);
        }
}

TEST_CASE("D/R uses only the clean claps")
{
    ClapTrain c;
    c.claps = 5;
    c.tailDelayMs = 15.0;
    c.tailGain = 0.002;
    c.direct = std::sqrt(tailEnergyFrom(c, 0.4, 0.0) * std::pow(10.0, 1.0));
    std::vector<double> x = makeClaps(c);
    const auto clip = [&](int i) {
        const auto at = static_cast<std::size_t>(clapTime(c, i) * c.fs);
        for (std::size_t n = 0; n < 24; ++n)
            x[at + n] = n % 2 ? -1.0 : 1.0;
    };
    clip(1);
    clip(3);
    const core::DirectRatioAnalysis a = core::analyseDirectRatio(x, c.fs);
    REQUIRE(a.claps.size() == 5);
    CHECK(a.claps[1].clipped);
    CHECK(a.claps[3].clipped);
    CHECK(a.result.evidence.marks.size() == 2);
    CHECK(a.result.confidence.level == core::Reliability::Trusted);
    CHECK(a.result.measures.drDb == within(10.0, 1.0));

    for (int i : {0, 2, 4})
        clip(i);
    const core::DirectRatioAnalysis all = core::analyseDirectRatio(x, c.fs);
    CHECK(all.result.confidence.reason == core::RetestReason::Clipped);
    CHECK(core::cardTone(all.result) == core::Tone::None);

    // 只拍了一下：就算它削波了，不够数的原因也是拍得太少
    ClapTrain one = c;
    one.claps = 1;
    std::vector<double> single = makeClaps(one);
    const auto at = static_cast<std::size_t>(clapTime(one, 0) * one.fs);
    for (std::size_t n = 0; n < 24; ++n)
        single[at + n] = n % 2 ? -1.0 : 1.0;
    CHECK(core::analyseDirectRatio(single, one.fs).result.confidence.reason == core::RetestReason::FewClaps);
}

TEST_CASE("an unmeasurable tail gives only a lower bound")
{
    ClapTrain c;
    c.claps = 4;
    c.tailGain = 1e-6; // 尾巴比底噪还低
    const core::DirectRatioAnalysis a = core::analyseDirectRatio(makeClaps(c), c.fs);
    CHECK(a.result.measures.lowerBoundOnly);
    // 只知道下限也照样给出，前后对比时它只排除一个方向；档位与 gradeDirectRatio 一致
    CHECK(a.result.confidence.level == core::Reliability::Trusted);
    const auto v = core::gradeDirectRatio(a.result.measures);
    CHECK(a.result.verdict.graded == v.graded);
    CHECK(a.result.verdict.severity == v.severity);
}

TEST_CASE("D/R grades: higher is better, a value on a line takes the better grade")
{
    namespace d = thr::direct_ratio;
    const auto grade = [](double db, bool lower = false) {
        return core::gradeDirectRatio(core::DirectRatioMeasures{db, lower});
    };
    CHECK(d::moderate_below_db > d::heavy_below_db);
    for (const auto& v : {grade(d::moderate_below_db + 3.0), grade(d::moderate_below_db)})
    {
        CHECK(v.graded);
        CHECK(v.severity == core::Severity::Light);
        CHECK(core::toneOf(v) == core::Tone::Green);
    }
    for (const auto& v : {grade(d::moderate_below_db - 0.1), grade(d::heavy_below_db)})
    {
        CHECK(v.graded);
        CHECK(v.severity == core::Severity::Moderate);
        CHECK(core::toneOf(v) == core::Tone::Amber);
    }
    const auto poor = grade(d::heavy_below_db - 0.1);
    CHECK(poor.graded);
    CHECK(poor.severity == core::Severity::Heavy);
    CHECK(core::toneOf(poor) == core::Tone::Red);
}

TEST_CASE("a D/R lower bound is graded only when it already reaches the good line")
{
    namespace d = thr::direct_ratio;
    const auto good = core::gradeDirectRatio(core::DirectRatioMeasures{d::moderate_below_db, true});
    CHECK(good.graded);
    CHECK(good.severity == core::Severity::Light);
    // 下限低于优秀的线：真值可能在任何一档，不分档、无色
    for (double db : {d::moderate_below_db - 0.1, d::heavy_below_db - 3.0})
    {
        const auto v = core::gradeDirectRatio(core::DirectRatioMeasures{db, true});
        CHECK_FALSE(v.graded);
        CHECK(core::toneOf(v) == core::Tone::None);
    }
}

TEST_CASE("a faint tail longer than the SNR window still gives a true lower bound")
{
    // 底噪与尾巴都用带内的稳态正弦，块能量没有随机起伏。尾巴功率是底噪的 2.6 倍：前 50 ms 高出噪声不到 6 dB，
    // 只算下限；但它持续约 0.3 s、一直高于截断线，尾部能量的上限必须覆盖测到的整段尾巴，D/R 才真的是下限。
    const double fs = 48000.0;
    const double pi = 3.14159265358979323846;
    const double noiseAmp = 1e-4;
    const double tailAmp = noiseAmp * std::sqrt(2.6);
    const double tailSec = 0.295;
    const double direct = 0.5;
    ClapTrain c;
    c.claps = 4;
    std::vector<double> x(static_cast<std::size_t>((clapTime(c, c.claps - 1) + c.gapSec) * fs));
    for (std::size_t n = 0; n < x.size(); ++n)
        x[n] = noiseAmp * std::sin(2.0 * pi * 3000.0 * static_cast<double>(n) / fs);
    for (int i = 0; i < c.claps; ++i)
    {
        const auto at = static_cast<std::size_t>(clapTime(c, i) * fs);
        x[at] += direct;
        const auto from = at + static_cast<std::size_t>(0.010 * fs);
        for (std::size_t n = 0; n < static_cast<std::size_t>(tailSec * fs); ++n)
            x[from + n] += tailAmp * std::sin(2.0 * pi * 2000.0 * static_cast<double>(n) / fs);
    }
    // 真值：直达脉冲经同一个带通的能量，对直达窗之后的整段尾巴能量
    auto band = core::dsp::makeButterworthBandpass(static_cast<int>(thr::clap::filter_order),
                                                   thr::direct_ratio::band_hz[0], thr::direct_ratio::band_hz[1], fs);
    double directEnergy = 0.0;
    for (int n = 0; n < 4800; ++n)
    {
        const double y = band.process(n == 0 ? direct : 0.0);
        directEnergy += y * y;
    }
    const double tailEnergy = 0.5 * tailAmp * tailAmp * (tailSec - 0.002) * fs;
    const double truth = 10.0 * std::log10(directEnergy / tailEnergy);

    const core::DirectRatioAnalysis a = core::analyseDirectRatio(x, fs);
    REQUIRE(a.result.measures.lowerBoundOnly);
    CHECK(a.result.measures.drDb < truth - 0.3);
    CHECK(a.result.measures.drDb > truth - 2.0);
}

TEST_CASE("results do not depend on how the samples are split into blocks")
{
    ClapTrain c;
    c.fs = 96000.0;
    c.claps = 4;
    const std::vector<double> x = makeClaps(c);
    core::ClapAnalyser blocks(c.fs);
    feedInRandomBlocks(blocks, x, 11);
    const core::ReverbAnalysis whole = core::analyseReverb(x, c.fs);
    const core::ReverbAnalysis split = blocks.finishReverb();
    for (std::size_t b = 0; b < 4; ++b)
        CHECK(split.result.measures.t20Sec[b] == whole.result.measures.t20Sec[b]);
    CHECK(blocks.finishDirectRatio().result.measures.drDb == core::analyseDirectRatio(x, c.fs).result.measures.drDb);
}

TEST_CASE("the speech-level bar keeps a small sound before the first clap out, and a bar above the claps finds none")
{
    ClapTrain c;
    c.fs = 48000.0;
    c.claps = 2;
    c.leadSec = 3.0;
    c.noiseRms = 3e-4;
    std::vector<double> x = makeClaps(c); // 3 s、5 s 两下，直达约 -6 dBFS
    x[static_cast<std::size_t>(0.4 * c.fs)] += 0.04; // 点一下鼠标，约 -28 dBFS：离拍手不到 clap.rel_db
    const auto find = [&](std::size_t frames, std::optional<double> speech) {
        core::ClapAnalyser a(c.fs, speech);
        a.push(x.data(), frames);
        return a.findClaps();
    };
    const double speech = -20.0; // 线在说话电平加 clap.voice_rel_db：鼠标声在下面，拍手在上面
    REQUIRE(speech + thr::clap::voice_rel_db > -28.0);
    REQUIRE(speech + thr::clap::voice_rel_db < -6.0);

    CHECK(find(x.size(), std::nullopt).size() == 3);
    const auto barred = find(x.size(), speech);
    REQUIRE(barred.size() == 2);
    CHECK(static_cast<double>(barred[0].index) / c.fs > 2.9);

    // 只收到第一下拍手之前：没有线时鼠标声自己就是最响的一下，被当成拍手；有线时一下都不拣
    const auto before = static_cast<std::size_t>(2.5 * c.fs);
    CHECK(find(before, std::nullopt).size() == 1);
    CHECK(find(before, speech).empty());

    // 线高过拍手的峰值时一下都不拣
    CHECK(find(x.size(), 10.0 - thr::clap::voice_rel_db).empty());
}

TEST_CASE("later claps are appended after the shown ones, never more than one analysis holds")
{
    ClapTrain c;
    c.fs = 48000.0;
    c.claps = 4;
    const std::vector<double> x = makeClaps(c);
    core::ClapAnalyser a(c.fs);
    a.push(x.data(), x.size());
    const auto all = a.findClaps();
    REQUIRE(all.size() == 4);
    CHECK(a.findClapsAfter({}).size() == 4);

    // 已显示前两下：后面只接后两下
    const auto two = a.findClapsAfter({all[0], all[1]});
    REQUIRE(two.size() == 4);
    CHECK(two[2].index == all[2].index);
    CHECK(two[3].index == all[3].index);

    // 显示过的一下后来不再被找到（门槛抬高了）也留在前面
    const core::ClapEvent gone{static_cast<std::size_t>(0.1 * c.fs), -40.0, false};
    const auto kept = a.findClapsAfter({gone});
    REQUIRE(kept.size() == 5);
    CHECK(kept[0].index == gone.index);

    // 合计不超过 clap.max_count
    std::vector<core::ClapEvent> many;
    for (std::size_t i = 0; i + 1 < static_cast<std::size_t>(thr::clap::max_count); ++i)
        many.push_back({i * 10, -40.0, false});
    const auto capped = a.findClapsAfter(many);
    REQUIRE(capped.size() == static_cast<std::size_t>(thr::clap::max_count));
    CHECK(capped.back().index == all[0].index);
}

TEST_CASE("claps already shown keep their analysis when the set is summarised again")
{
    ClapTrain c;
    c.fs = 48000.0;
    c.claps = 4;
    const std::vector<double> x = makeClaps(c);
    core::ClapAnalyser a(c.fs);
    a.push(x.data(), x.size());
    const auto events = a.findClaps();
    const core::ReverbAnalysis fresh = a.finishReverb();
    REQUIRE(fresh.claps.size() == 4);

    // 显示时第一下的 500 Hz 量不出：汇总照它算，不再重算这一下
    std::vector<core::ReverbClap> shown{fresh.claps[0]};
    shown[0].bands[0].status = core::ClapBandStatus::PoorFit;
    const core::ReverbAnalysis kept = a.finishReverb(events, shown);
    REQUIRE(kept.claps.size() == 4);
    CHECK(kept.claps[0].bands[0].status == core::ClapBandStatus::PoorFit);
    for (std::size_t i = 1; i < 4; ++i)
        CHECK(kept.claps[i].bands[0].t20Sec == fresh.claps[i].bands[0].t20Sec);

    // 偏离中位数是汇总时标的：显示时标成 outlier 的频带回到 valid 重新汇总
    shown[0] = fresh.claps[0];
    shown[0].bands[1].status = core::ClapBandStatus::Outlier;
    CHECK(a.finishReverb(events, shown).result.measures.t20Sec[1] == fresh.result.measures.t20Sec[1]);

    // 时刻对不上的不沿用，按 events 重算
    shown[0] = fresh.claps[1];
    shown[0].bands[0].status = core::ClapBandStatus::PoorFit;
    CHECK(a.finishReverb(events, shown).claps[0].bands[0].status == fresh.claps[0].bands[0].status);

    const core::DirectRatioAnalysis dr = a.finishDirectRatio();
    REQUIRE(dr.claps.size() == 4);
    std::vector<core::DirectRatioClap> shownDr{dr.claps[0]};
    shownDr[0].usable = false;
    CHECK_FALSE(a.finishDirectRatio(events, shownDr).claps[0].usable);
}

namespace
{
bool finite(const core::ReverbMeasures& m)
{
    bool ok = std::isfinite(m.tMidSec) && std::isfinite(m.repeatMaxOverMin);
    for (std::size_t b = 0; b < 4; ++b)
        ok = ok && std::isfinite(m.t20Sec[b]) && std::isfinite(m.bandPnrDb[b]) && std::isfinite(m.bandR2[b]);
    return ok;
}
} // namespace

TEST_CASE("degenerate input ends in a definite retest, never NaN")
{
    const double fs = 48000.0;
    const std::vector<std::vector<double>> inputs{
        {}, // 空
        std::vector<double>(static_cast<std::size_t>(5 * fs), 0.0), // 整段数字静音
        whiteNoise(static_cast<std::size_t>(0.05 * fs), 1e-3, 3), // 比分析窗还短
        std::vector<double>(static_cast<std::size_t>(fs), std::numeric_limits<double>::quiet_NaN()),
        std::vector<double>(static_cast<std::size_t>(fs), std::numeric_limits<double>::infinity()),
    };
    for (std::size_t i = 0; i < inputs.size(); ++i)
    {
        INFO("input " << i);
        const core::ReverbAnalysis r = core::analyseReverb(inputs[i], fs);
        CHECK(r.result.confidence.reason == core::RetestReason::FewClaps);
        CHECK(finite(r.result.measures));
        const core::DirectRatioAnalysis d = core::analyseDirectRatio(inputs[i], fs);
        CHECK(d.result.confidence.reason == core::RetestReason::FewClaps);
        CHECK(std::isfinite(d.result.measures.drDb));
    }
}

TEST_CASE("NaN and Inf inside a recording count as zero samples")
{
    ClapTrain c;
    c.claps = 5;
    std::vector<double> x = makeClaps(c);
    const std::vector<double> clean = x;
    for (int i = 0; i < 4; ++i)
    {
        const auto at = static_cast<std::size_t>((clapTime(c, i) + 1.7) * c.fs);
        x[at] = std::numeric_limits<double>::quiet_NaN();
        x[at + 7] = -std::numeric_limits<double>::infinity();
    }
    const core::ReverbAnalysis a = core::analyseReverb(x, c.fs);
    REQUIRE(a.result.confidence.level == core::Reliability::Trusted);
    CHECK(finite(a.result.measures));
    CHECK(a.result.measures.tMidSec == within(0.4, 0.04));
    const core::DirectRatioAnalysis d = core::analyseDirectRatio(x, c.fs);
    CHECK(d.result.measures.drDb == within(core::analyseDirectRatio(clean, c.fs).result.measures.drDb, 0.1));
}

TEST_CASE("a low sample rate still covers every band")
{
    ClapTrain c;
    c.fs = 22050.0;
    const core::ReverbAnalysis a = core::analyseReverb(makeClaps(c), c.fs);
    REQUIRE(a.result.confidence.level == core::Reliability::Trusted);
    for (double v : a.result.measures.t20Sec)
        CHECK(v == within(0.4, 0.08 * 0.4));
    c.claps = 4;
    c.tailDelayMs = 15.0;
    c.tailGain = 0.002;
    c.direct = std::sqrt(tailEnergyFrom(c, 0.4, 0.0) * std::pow(10.0, 0.8));
    CHECK(core::analyseDirectRatio(makeClaps(c), c.fs).result.measures.drDb == within(8.0, 1.0));
}
