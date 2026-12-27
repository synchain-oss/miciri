// SPDX-License-Identifier: GPL-3.0-or-later
//
// 无信号诊断与设备处理：各个状态的最小例子，零段长度的边界，首尾零段与 16 bit 量化零的误报防护。
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <limits>
#include <map>

#include "config/Thresholds.h"
#include "core/level/Synth.h"
#include "level/Dsp.h"
#include "level/Level.h"

using namespace miciri;
using namespace miciri::testing;

namespace
{
constexpr double kFs = 48000.0;

std::vector<double> zeros(double seconds, double fs = kFs)
{
    return std::vector<double>(static_cast<std::size_t>(seconds * fs), 0.0);
}

std::vector<double> concat(std::vector<double> a, const std::vector<double>& b)
{
    a.insert(a.end(), b.begin(), b.end());
    return a;
}
} // namespace

TEST_CASE("ZeroWatch: all-zero analysed audio gives the same verdict as analyseNoSignal")
{
    const auto clean = zeros(thr::no_signal::strict_zero_window_s);
    auto x = clean;
    x[0] = -0.0;
    x[1] = std::numeric_limits<double>::quiet_NaN();
    x[2] = std::numeric_limits<double>::infinity();
    x[3] = 1e-20;
    x[4] = -thr::no_signal::silent_amplitude; // 幅度不超过它的都按 0 算
    core::ZeroWatch watch;
    for (std::size_t i = 0; i < x.size() - 1; i += 517)
        watch.push(x.data() + i, std::min<std::size_t>(517, x.size() - 1 - i));
    CHECK_FALSE(watch.verdict(kFs, {}));
    watch.push(&x.back(), 1);
    for (bool seen : {false, true})
    {
        const auto expected = core::analyseNoSignal(x, kFs, {seen});
        CHECK(expected.verdict.state == core::analyseNoSignal(clean, kFs, {seen}).verdict.state);
        const auto ns = watch.verdict(kFs, {seen});
        REQUIRE(ns);
        CHECK(ns->measures.zeroSeconds == expected.measures.zeroSeconds);
        CHECK(ns->measures.maxFrameDbfs == expected.measures.maxFrameDbfs);
        CHECK(ns->measures.p10FrameDbfs == expected.measures.p10FrameDbfs);
        CHECK(ns->measures.riseDb == expected.measures.riseDb);
        CHECK(ns->verdict.state == expected.verdict.state);
        CHECK(ns->confidence.level == expected.confidence.level);
        CHECK(ns->confidence.reason == expected.confidence.reason);
        CHECK(ns->evidence.marks.empty());
    }

    // 刚高过它的一个样本就算有信号
    core::ZeroWatch heard;
    const double sample = 1.01 * thr::no_signal::silent_amplitude;
    heard.push(&sample, 1);
    heard.push(clean.data(), clean.size());
    CHECK_FALSE(heard.verdict(kFs, {}));
}

TEST_CASE("ZeroWatch: a constant DC input is no signal, as in analyseNoSignal")
{
    for (double c : {0.01, -0.5, 1e-20})
    {
        CAPTURE(c);
        const std::vector<double> x(static_cast<std::size_t>(kFs * thr::no_signal::strict_zero_window_s), c);
        core::ZeroWatch watch;
        for (std::size_t i = 0; i < x.size(); i += 333)
            watch.push(x.data() + i, std::min<std::size_t>(333, x.size() - i));
        const auto expected = core::analyseNoSignal(x, kFs, {true});
        const auto ns = watch.verdict(kFs, {true});
        REQUIRE(ns);
        CHECK(ns->verdict.state == core::SignalState::AllZeroAfterSignal);
        CHECK(ns->verdict.state == expected.verdict.state);
        CHECK(ns->measures.zeroSeconds == expected.measures.zeroSeconds);
        CHECK(ns->measures.maxFrameDbfs == Catch::Approx(expected.measures.maxFrameDbfs));
        CHECK(ns->measures.p10FrameDbfs == Catch::Approx(expected.measures.p10FrameDbfs));
        CHECK(ns->measures.riseDb == Catch::Approx(expected.measures.riseDb).margin(1e-9));
    }
    // 直流上出现一个不同的值就不算
    std::vector<double> x(static_cast<std::size_t>(kFs * thr::no_signal::strict_zero_window_s), 0.01);
    x[x.size() / 2] = 0.02;
    core::ZeroWatch watch;
    watch.push(x.data(), x.size());
    CHECK_FALSE(watch.verdict(kFs, {}));
}

TEST_CASE("no-signal: a residue nobody can hear counts as zero")
{
    // -200 dBFS：前面的插件旁通之后实测留下的残留
    for (double dbfs : {-340.0, -200.0, -180.0})
    {
        CAPTURE(dbfs);
        const auto x = whiteNoise(static_cast<std::size_t>(1.5 * kFs), fromDb(dbfs), 3);
        const auto r = core::analyseNoSignal(x, kFs);
        CHECK(r.verdict.state == core::SignalState::AllZeroFromStart);
        CHECK(r.measures.zeroSeconds == Catch::Approx(1.5));
        CHECK(core::analyseNoSignal(x, kFs, {true}).verdict.state == core::SignalState::AllZeroAfterSignal);
        core::ZeroWatch watch;
        watch.push(x.data(), x.size());
        REQUIRE(watch.verdict(kFs, {}));
        CHECK(watch.verdict(kFs, {})->verdict.state == core::SignalState::AllZeroFromStart);
        // 先有声音，后来只剩残留
        CHECK(core::analyseNoSignal(concat(voice(kFs, 3.0, 0.05, 1), x), kFs).verdict.state ==
              core::SignalState::AllZeroAfterSignal);
    }
    // 接着的声卡总有底噪，再安静的也不会被当成没有信号
    for (double dbfs : {-90.0, -115.0, -125.0, -133.0, -140.0})
    {
        CAPTURE(dbfs);
        const auto x = whiteNoise(static_cast<std::size_t>(6 * kFs), fromDb(dbfs), 3);
        const auto r = core::analyseNoSignal(x, kFs);
        CHECK(r.verdict.state == core::SignalState::VeryLowNoise);
        CHECK(r.measures.p10FrameDbfs == within(dbfs, 0.5)); // 电平按原样本算，不因为有的样本听不见而偏低
        core::ZeroWatch watch;
        watch.push(x.data(), x.size());
        CHECK_FALSE(watch.verdict(kFs, {}));
    }
}

TEST_CASE("no-signal: pauses that a gate or noise reduction only turns down are still sound")
{
    // 噪声门、降噪常把停顿压低 60 到 100 dB，不归零：说完停几秒，不能当成信号断了
    for (double dbfs : {-140.0, -150.0, -160.0, -170.0})
    {
        CAPTURE(dbfs);
        std::vector<double> x = concat(voice(kFs, 3.0, 0.05, 1), zeros(3.0));
        mix(x, whiteNoise(x.size(), fromDb(dbfs), 9));
        const auto r = core::analyseNoSignal(x, kFs);
        CHECK(r.verdict.state == core::SignalState::Ok);
        CHECK(r.measures.zeroSeconds < 0.5);
    }
    // 24 位的样本只要不是 0 就算有声音：3 秒里只有最小一档的抖动
    std::vector<double> dither = concat(voice(kFs, 3.0, 0.05, 1), zeros(3.0));
    for (std::size_t i = static_cast<std::size_t>(3 * kFs); i < dither.size(); i += 101)
        dither[i] = (i % 2 ? 1.0 : -1.0) / 8388608.0;
    CHECK(core::analyseNoSignal(dither, kFs).verdict.state == core::SignalState::Ok);
}

TEST_CASE("no-signal: a constant offset with a residue on top is still constant")
{
    // 静音的设备送一个不变的非零值，前面的插件再叠上听不见的残留
    std::vector<double> x(static_cast<std::size_t>(2 * kFs), 1.0 / 32768.0);
    mix(x, whiteNoise(x.size(), fromDb(-200.0), 4));
    CHECK(core::analyseNoSignal(x, kFs).verdict.state == core::SignalState::AllZeroFromStart);
    core::ZeroWatch watch;
    watch.push(x.data(), x.size());
    REQUIRE(watch.verdict(kFs, {}));
    CHECK(watch.verdict(kFs, {})->verdict.state == core::SignalState::AllZeroFromStart);
}

TEST_CASE("no-signal: strictly all zero")
{
    const core::NoSignalResult fresh = core::analyseNoSignal(zeros(1.5), kFs);
    CHECK(fresh.verdict.state == core::SignalState::AllZeroFromStart);
    CHECK(fresh.measures.zeroSeconds == within(1.5, 1e-9));

    core::NoSignalContext seen;
    seen.signalSeenBefore = true;
    CHECK(core::analyseNoSignal(zeros(1.5), kFs, seen).verdict.state == core::SignalState::AllZeroAfterSignal);

    // 不到 1 秒还不能下结论
    CHECK(core::analyseNoSignal(zeros(0.5), kFs).verdict.state == core::SignalState::Waiting);
    // 太短的窗口也一样
    CHECK(core::analyseNoSignal(zeros(0.05), kFs).verdict.state == core::SignalState::Waiting);
}

TEST_CASE("no-signal: signal that ends in strict zeros, and a constant offset")
{
    const std::vector<double> dropped = concat(voice(kFs, 3.0, 0.05, 1), zeros(2.0));
    const core::NoSignalResult r = core::analyseNoSignal(dropped, kFs);
    CHECK(r.verdict.state == core::SignalState::AllZeroAfterSignal);
    CHECK(r.measures.zeroSeconds >= 2.0);

    // 整段常数直流和全零同样处理
    CHECK(core::analyseNoSignal(std::vector<double>(static_cast<std::size_t>(2 * kFs), 1e-3), kFs).verdict.state ==
          core::SignalState::AllZeroFromStart);
}

TEST_CASE("no-signal: a quiet but alive input is not all-zero")
{
    // 每半秒一个 ±1 LSB（16 bit）：不是严格全零，也不会被当成有信号
    std::vector<double> sparse = zeros(6.0);
    for (std::size_t i = 1; i <= 11; ++i)
        sparse[i * static_cast<std::size_t>(kFs / 2)] = (i % 2 ? 1.0 : -1.0) / 32768.0;
    const core::NoSignalResult r = core::analyseNoSignal(sparse, kFs);
    CHECK(r.verdict.state == core::SignalState::VeryLowNoise);
    CHECK(r.measures.zeroSeconds < 1.0);

    // 底噪 -90 dBFS、没人说话：整窗 6 秒才下结论
    const std::vector<double> floorOnly = whiteNoise(static_cast<std::size_t>(6 * kFs), fromDb(-90.0), 1);
    CHECK(core::analyseNoSignal(floorOnly, kFs).verdict.state == core::SignalState::VeryLowNoise);
    const std::vector<double> shortWindow(floorOnly.begin(), floorOnly.begin() + static_cast<std::ptrdiff_t>(3 * kFs));
    CHECK(core::analyseNoSignal(shortWindow, kFs).verdict.state == core::SignalState::Waiting);
}

TEST_CASE("no-signal: speech over a floor is fine, at every rate")
{
    for (double fs : kRates)
    {
        std::vector<double> x = voice(fs, 6.0, fromDb(-30.0), 3, 1.0);
        mix(x, whiteNoise(x.size(), fromDb(-75.0), 4));
        const core::NoSignalResult r = core::analyseNoSignal(x, fs);
        INFO("fs " << fs);
        CHECK(r.verdict.state == core::SignalState::Ok);
        CHECK(r.measures.riseDb > 20.0);
        CHECK(r.measures.maxFrameDbfs == within(r.measures.p10FrameDbfs + r.measures.riseDb, 1e-9));
    }
}

TEST_CASE("no-signal: NaN and Inf do not break the window")
{
    std::vector<double> x = voice(kFs, 6.0, fromDb(-30.0), 3, 1.0);
    x[10] = std::nan("");
    x[20] = HUGE_VAL;
    const core::NoSignalResult r = core::analyseNoSignal(x, kFs);
    CHECK(r.verdict.state == core::SignalState::Ok);
    CHECK(std::isfinite(r.measures.maxFrameDbfs));
}

TEST_CASE("device processing: the 50 ms boundary is ceil(50 ms * fs) samples, at every rate")
{
    const std::map<double, std::size_t> runs{{44100.0, 2205}, {48000.0, 2400},  {88200.0, 4410},
                                             {96000.0, 4800}, {176400.0, 8820}, {192000.0, 9600}};
    core::DeviceProcessingContext context;
    context.noiseFloorDbfs = -60.0;
    for (const auto& [fs, minRun] : runs)
    {
        INFO("fs " << fs);
        const std::vector<double> body(static_cast<std::size_t>(fs), 0.1);
        for (std::size_t length : {minRun - 1, minRun})
        {
            const std::vector<double> x = concat(concat(body, std::vector<double>(length, 0.0)), body);
            const core::DeviceProcessingResult r = core::analyseDeviceProcessing(x, fs, context);
            CHECK(r.verdict.detected == (length == minRun));
            CHECK(r.measures.zeroRuns == (length == minRun ? 1 : 0));
            if (length == minRun)
            {
                CHECK(r.measures.longestZeroMs == within(50.0, 0.03));
                REQUIRE(r.evidence.marks.size() == 1);
                CHECK(r.evidence.marks[0].kind == core::EvidenceKind::ZeroRun);
            }
        }
    }
}

TEST_CASE("device processing: leading and trailing zeros and an all-zero input are not evidence")
{
    core::DeviceProcessingContext context;
    context.noiseFloorDbfs = -60.0;
    const std::vector<double> body(static_cast<std::size_t>(kFs), 0.1);
    const std::vector<double> edges = concat(concat(zeros(0.3), body), zeros(4.0));
    const core::DeviceProcessingResult r = core::analyseDeviceProcessing(edges, kFs, context);
    CHECK_FALSE(r.verdict.detected);
    CHECK(r.measures.zeroRuns == 0);
    CHECK_FALSE(core::analyseDeviceProcessing(zeros(2.0), kFs, context).verdict.detected);
}

TEST_CASE("device processing: zeros that 16-bit quantisation of a very quiet floor produces are not evidence")
{
    // 每 0.2 秒一个 LSB，其余都是严格零：16 bit 的量化格点上，底噪远低于 -107 dBFS
    auto sparse = [](double lsb) {
        std::vector<double> x = zeros(2.2);
        for (std::size_t i = 0; i <= 10; ++i)
            x[i * static_cast<std::size_t>(kFs / 5)] = (i % 2 ? 1.0 : -1.0) * lsb;
        return x;
    };
    const core::DeviceProcessingResult quantised = core::analyseDeviceProcessing(sparse(1.0 / 32768.0), kFs);
    CHECK(quantised.measures.zeroRuns > 0); // 连续量照常给出
    CHECK_FALSE(quantised.verdict.detected);
    // 同样的稀疏分布但不在 16 bit 格点上（24 bit 的最小一档）：防护不适用
    CHECK(core::analyseDeviceProcessing(sparse(1.0 / 8388608.0), kFs).verdict.detected);
    // 样本上叠着前级插件的残留（约 -200 dBFS）时，量化零的防护照样有效
    std::vector<double> residue = sparse(1.0 / 32768.0);
    mix(residue, whiteNoise(residue.size(), fromDb(-200.0), 6));
    const core::DeviceProcessingResult withResidue = core::analyseDeviceProcessing(residue, kFs);
    CHECK(withResidue.measures.zeroRuns == quantised.measures.zeroRuns);
    CHECK_FALSE(withResidue.verdict.detected);
}

TEST_CASE("device processing: a live floor far below any interface is not a gate")
{
    // 24 bit 量化的白噪声，RMS 只有一两格：样本大多很小，但没有成段的零
    for (double dbfs : {-129.0, -131.0, -133.0})
    {
        CAPTURE(dbfs);
        std::vector<double> x = whiteNoise(static_cast<std::size_t>(8 * kFs), fromDb(dbfs), 12);
        for (double& v : x)
            v = std::round(v * 8388608.0) / 8388608.0;
        const core::DeviceProcessingResult r = core::analyseDeviceProcessing(x, kFs);
        CHECK(r.measures.zeroRuns == 0);
        CHECK_FALSE(r.verdict.detected);
    }
}

TEST_CASE("clearing silence zeroes inaudible samples and leaves the rest alone")
{
    const double t = thr::no_signal::silent_amplitude;
    const std::vector<double> x{0.1, t, -t, 1.01 * t, -1.01 * t, 1e-10, 0.0, std::nan(""), HUGE_VAL, -1.0 / 8388608.0};
    CHECK(core::dsp::clearSilence(x) ==
          std::vector<double>{0.1, 0.0, 0.0, 1.01 * t, -1.01 * t, 0.0, 0.0, 0.0, 0.0, -1.0 / 8388608.0});
    CHECK(core::dsp::clearSilence({}).empty());
}

TEST_CASE("device processing: a gate is still seen when a residue nobody can hear sits in its zeros")
{
    core::DeviceProcessingContext context;
    context.noiseFloorDbfs = -60.0;
    const std::vector<double> body(static_cast<std::size_t>(kFs), 0.1);
    std::vector<double> x = concat(concat(body, zeros(0.3)), body);
    mix(x, whiteNoise(x.size(), fromDb(-200.0), 5));
    const core::DeviceProcessingResult r = core::analyseDeviceProcessing(x, kFs, context);
    CHECK(r.verdict.detected);
    CHECK(r.measures.zeroRuns == 1);
    CHECK(r.measures.longestZeroMs == within(300.0, 0.1));
}

TEST_CASE("no-signal: a quiet talker who speaks most of the time is not mistaken for a dead input")
{
    // 底噪 -90 dBFS，说话只比底噪高约 10 dB（仍低于绝对阈值），并且七成时间都在说：
    // 起伏要对着 P10 量；对着中位数量，“一直在说话”就成了“没有起伏”
    for (double fs : {44100.0, 48000.0, 96000.0})
    {
        INFO("fs " << fs);
        std::vector<double> x = whiteNoise(static_cast<std::size_t>(6.0 * fs), fromDb(-90.0), 1);
        const std::vector<double> talk = whiteNoise(x.size(), fromDb(-80.0), 2);
        for (std::size_t i = 0; i < x.size(); ++i)
            if (std::fmod(static_cast<double>(i) / fs, 1.0) < 0.7)
                x[i] += talk[i];
        const core::NoSignalResult r = core::analyseNoSignal(x, fs);
        CHECK(r.measures.maxFrameDbfs < -70.0);
        CHECK(r.measures.riseDb > 9.0);
        CHECK(r.verdict.state == core::SignalState::Ok);
        // 对照：只有底噪、没人说话，才是“可能没接话筒”
        CHECK(core::analyseNoSignal(whiteNoise(x.size(), fromDb(-90.0), 1), fs).verdict.state ==
              core::SignalState::VeryLowNoise);
    }
}

TEST_CASE("device processing: NaN and Inf count as zero, so they neither split a zero run nor defeat the 16-bit guard")
{
    core::DeviceProcessingContext context;
    context.noiseFloorDbfs = -60.0;
    const std::vector<double> body(static_cast<std::size_t>(kFs), 0.1);
    std::vector<double> gap = zeros(0.06);
    gap[1000] = std::numeric_limits<double>::quiet_NaN();
    gap[2000] = std::numeric_limits<double>::infinity();
    const core::DeviceProcessingResult r = core::analyseDeviceProcessing(concat(concat(body, gap), body), kFs, context);
    CHECK(r.verdict.detected);
    CHECK(r.measures.zeroRuns == 1);
    CHECK(r.measures.longestZeroMs == within(60.0, 0.03));

    // 16 bit 量化零的防护也不被一个 Inf 破坏
    std::vector<double> sparse = zeros(2.2);
    for (std::size_t i = 0; i <= 10; ++i)
        sparse[i * static_cast<std::size_t>(kFs / 5)] = (i % 2 ? 1.0 : -1.0) / 32768.0;
    sparse[static_cast<std::size_t>(0.1 * kFs)] = std::numeric_limits<double>::infinity();
    CHECK_FALSE(core::analyseDeviceProcessing(sparse, kFs).verdict.detected);
}

TEST_CASE("device processing: the counts stay exact while the evidence marks are capped")
{
    core::DeviceProcessingContext context;
    context.noiseFloorDbfs = -60.0;
    std::vector<double> x;
    for (int i = 0; i < 100; ++i)
    {
        x = concat(x, std::vector<double>(static_cast<std::size_t>(0.1 * kFs), 0.1));
        x = concat(x, zeros(0.06));
    }
    x = concat(x, std::vector<double>(static_cast<std::size_t>(0.1 * kFs), 0.1));
    const core::DeviceProcessingResult r = core::analyseDeviceProcessing(x, kFs, context);
    CHECK(r.verdict.detected);
    CHECK(r.measures.zeroRuns == 100);
    CHECK(r.measures.longestZeroMs == within(60.0, 0.03));
    CHECK(r.evidence.marks.size() == 64);
    CHECK(r.evidence.marks.front().startSec < r.evidence.marks.back().startSec);
}
