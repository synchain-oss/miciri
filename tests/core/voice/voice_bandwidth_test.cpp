// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <limits>

#include "VoiceBandwidthSynth.h"
#include "config/Thresholds.h"
#include "voice/VoiceBandwidth.h"
#include "voice/VoiceBandwidthDetail.h"

using namespace miciri::core;
using namespace miciri::testing;
namespace b = miciri::thr::voice_bandwidth;

TEST_CASE("人声带宽按人声判缺高频，按底噪区分原因")
{
    auto x = bandwidthSpeech();
    SECTION("全频带")
    {
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Ok);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.hfRatioDb >= -25.0);
        CHECK(r.measures.hfRatioDb <= 0.0);
    }
    SECTION("四阶低通只作用于人声")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Mic);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
    }
    SECTION("陡低通作用于人声和底噪")
    {
        addBandwidthFloor(x);
        x = bandwidthLowpass(x, 16, 7000.0);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Path);
    }
    SECTION("数字静音不足以归因")
    {
        const auto r = analyseVoiceBandwidth(bandwidthLowpass(x, 4, 6000.0), kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
    }
    SECTION("底噪谱比落在两个归因档界之间")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        mix(x, bandwidthLowpass(whiteNoise(x.size(), 0.00025, 282), 4, 9500.0));
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.measures.noiseTiltDb > b::cause_path_below_db);
        CHECK(r.measures.noiseTiltDb < b::cause_mic_at_least_db);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
    }
    SECTION("谱比低于档界但中频余量不足")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        for (double& v : x)
            v *= fromDb(-23.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.measures.hfRatioDb < b::hf_ratio_boundary_db);
        CHECK(r.measures.midOverNoiseDb + b::hf_ratio_boundary_db < b::lacking_margin_db);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::LowLevel);
    }
    SECTION("低电平人声不足以确认缺高频")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        for (double& v : x)
            v *= fromDb(-30.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(
            (r.unknownReason == VoiceBandwidthUnknown::LowLevel || r.unknownReason == VoiceBandwidthUnknown::NoPause));
    }
}

TEST_CASE("人声带宽的缺测与保护条件")
{
    SECTION("无擦音")
    {
        auto x = bandwidthSpeech(false);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::FewSibilants);
    }
    SECTION("无停顿")
    {
        auto x = bandwidthSpeech(true, false);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::NoPause);
    }
    SECTION("低采样率优先于长度")
    {
        const auto r = analyseVoiceBandwidth({}, 32000.0);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::SampleRate);
        CHECK(std::isnan(r.measures.hfRatioDb));
        CHECK(r.measures.activeFrames == 0);
    }
    SECTION("不足两帧")
    {
        const auto r = analyseVoiceBandwidth(std::vector<double>(1279), kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::TooShort);
        CHECK(std::isnan(r.measures.quietGapDb));
        CHECK(r.measures.quietFrames == 0);
        const auto twoFrames = analyseVoiceBandwidth(std::vector<double>(1280), kVoiceBandwidthRate);
        CHECK(twoFrames.unknownReason == VoiceBandwidthUnknown::NoPause);
        CHECK(twoFrames.measures.quietFrames == 2);
    }
    SECTION("全零与非有限样本")
    {
        const auto r = analyseVoiceBandwidth(std::vector<double>(48000), kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::NoPause);
        CHECK(r.measures.sibilantFrames == 0); // 噪声参考为 0 时全零帧不能算擦音

        auto x = bandwidthSpeech();
        addBandwidthFloor(x);
        x[100] = std::numeric_limits<double>::quiet_NaN();
        x[1000] = std::numeric_limits<double>::infinity();
        const auto invalid = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(invalid.state == VoiceBandwidthState::Unknown);
        CHECK(invalid.unknownReason == VoiceBandwidthUnknown::InvalidInput);
        x[100] = x[1000] = 0.0;
        const auto clean = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(invalid.measures.hfRatioDb == clean.measures.hfRatioDb);

        std::vector<double> quiet(48000);
        quiet[100] = std::numeric_limits<double>::infinity();
        CHECK(analyseVoiceBandwidth(quiet, kVoiceBandwidthRate).unknownReason == VoiceBandwidthUnknown::InvalidInput);

        quiet[100] = std::numeric_limits<double>::max();
        const auto overflow = analyseVoiceBandwidth(quiet, kVoiceBandwidthRate);
        CHECK(overflow.state == VoiceBandwidthState::Unknown);
        CHECK(overflow.unknownReason == VoiceBandwidthUnknown::InvalidInput);
    }
}

TEST_CASE("擦音段按真帧间的空隙合并，并计入中间帧")
{
    using voice::countSibilantFrames;
    CHECK(countSibilantFrames({1, 1, 1, 0, 0, 0, 1, 1}, 8, 3) == 8);
    CHECK(countSibilantFrames({1, 1, 1, 0, 0, 0, 0, 1, 1}, 8, 3) == 0);
    CHECK(countSibilantFrames(std::vector<bool>(7, true), 8, 3) == 0);
    CHECK(countSibilantFrames(std::vector<bool>(8, true), 8, 3) == 8);
}

TEST_CASE("百分位线性插值，频带两端按比例积分")
{
    CHECK(dsp::percentile({30.0, 0.0, 10.0}, 75.0) == 20.0);
    // 频带覆盖三个 bin 的 1/4、全部、1/2，bin 宽为 10 Hz。
    CHECK(voice::integrateBand({2.0, 4.0, 8.0}, 10.0, 2.5, 20.0) == 85.0);
}

TEST_CASE("人声带宽扣底噪后两带均保留功率下限")
{
    // 正好每个 hop 重复，所有帧的功率谱相同，活动谱减底噪谱为零。
    const auto period = whiteNoise(256, 0.001, 321);
    std::vector<double> x(48000);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] = period[i % period.size()];
    const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
    CHECK(r.measures.hfOverNoiseDb == within(10.0 * std::log10(0.05), 1e-9));
    CHECK(r.measures.hfRatioDb == within(r.measures.noiseTiltDb, 1e-9));
}
