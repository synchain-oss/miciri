// SPDX-License-Identifier: GPL-3.0-or-later
//
// 各步的编排（不起线程，直接喂样本）、过期规则、距离标尺的“不比”处理、位置四项的三档与快照 JSON 的形状。
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <functional>
#include <string>
#include <vector>

#include "config/Thresholds.h"
#include "core/level/Synth.h"
#include "core/room/ClapSynth.h"
#include "level/Dsp.h"
#include "core/voice/VoiceBandwidthSynth.h"
#include "core/voice/VoiceSynth.h"
#include "plugin/BridgeApi.h"
#include "session/MiniJson.h"
#include "session/Advice.h"
#include "session/Session.h"
#include "session/Steps.h"

using namespace miciri;
using namespace miciri::testing;
using core::FlowNotice;
using core::StepId;
using core::StepPhase;

namespace
{
// 方向步里“明显更响”的那一遍：比 0.05 响 7.6 dB（超过确认重测的触发界线），真峰值仍在增益步“太响”的界线之下，
// 否则电平保护会把它当成削波，不进确认
constexpr double kLouder = 0.12;
std::atomic<int> gAnalyses{0};
void countAnalysis() noexcept
{
    gAnalyses.fetch_add(1);
}

session::StepContext mono(double fs = 48000.0)
{
    session::StepContext c;
    c.sampleRate = fs;
    return c;
}

// 分成不规则的小块喂，模拟宿主的回调
void feedAll(session::StepScript& s, const std::vector<double>& x, std::size_t block = 517)
{
    for (std::size_t i = 0; i < x.size() && !s.done(); i += block)
        s.feed(x.data() + i, nullptr, std::min(block, x.size() - i));
}

std::vector<double> silence(double fs, double seconds)
{
    return std::vector<double>(static_cast<std::size_t>(std::llround(fs * seconds)), 0.0);
}

// 一整阶段的轻拍，每一下都削波
std::vector<double> clippedSoftClaps(double fs)
{
    ClapTrain c;
    c.fs = fs;
    c.claps = static_cast<int>(thr::session::soft_claps);
    c.leadSec = 0.6;
    c.gapSec = thr::session::soft_clap_round_s;
    std::vector<double> claps = makeClaps(c);
    for (int i = 0; i < c.claps; ++i)
    {
        const auto at = static_cast<std::size_t>(clapTime(c, i) * fs);
        for (std::size_t n = 0; n < 24; ++n)
            claps[at + n] = n % 2 ? -1.0 : 1.0;
    }
    claps.resize(
        static_cast<std::size_t>(std::llround(thr::session::soft_claps * thr::session::soft_clap_round_s * fs)));
    return claps;
}

template<std::size_t N>
std::vector<std::string> names(const std::array<std::string_view, N>& t)
{
    return {t.begin(), t.end()};
}

template<std::size_t N>
std::vector<std::string> withCommon(const std::array<std::string_view, N>& t)
{
    auto v = names(t);
    for (auto c : bridge::kResultCommon)
        v.emplace_back(c);
    return v;
}
} // namespace

TEST_CASE("connect hands the gain step a noise floor only when the pauses were heard")
{
    const double fs = 48000.0;
    const auto connect = [&](const std::vector<double>& x) {
        auto s = session::makeScript(StepId::Connect, mono(fs), nullptr);
        feedAll(*s, x);
        REQUIRE(s->done());
        return s->finish().noiseFloorRms;
    };
    const auto speech = [&](double floorRms) {
        auto x = voice(fs, 4.0, 0.1, 21);
        x.resize(static_cast<std::size_t>(fs * (thr::no_signal::low_flat_window_s + 5.0)));
        mix(x, whiteNoise(x.size(), floorRms, 22));
        return x;
    };
    const auto open = connect(speech(fromDb(-80.0)));
    REQUIRE(open);
    CHECK(20.0 * std::log10(*open) == within(-80.0, 3.0));

    // 停顿被噪声门关成零、或只剩前级插件的残留：剩下的帧只有说话声，不当底噪
    for (const double residue : {0.0, 1e-10})
    {
        CAPTURE(residue);
        CHECK_FALSE(connect(speech(residue)));
    }

    // 只有开头是零（监听开得晚），后面的停顿都有底噪：照常给
    auto late = speech(fromDb(-80.0));
    std::fill(late.begin(), late.begin() + static_cast<std::ptrdiff_t>(0.8 * fs), 0.0);
    const auto afterLead = connect(late);
    REQUIRE(afterLead);
    CHECK(20.0 * std::log10(*afterLead) == within(-80.0, 3.0));
}

TEST_CASE("connect judges the channel that has sound, even when the other one sits on a larger DC offset")
{
    const double fs = 48000.0;
    const double seconds = thr::no_signal::low_flat_window_s + 1.0;
    auto speech = voice(fs, seconds, fromDb(-45.0), 21, 1.0);
    mix(speech, whiteNoise(speech.size(), fromDb(-80.0), 22));
    auto dead = whiteNoise(speech.size(), fromDb(-100.0), 23);
    auto offset = dead;
    for (double& v : offset)
        v += 0.1; // 直流比说话最响的一帧还高
    const auto connect = [&](const std::vector<double>& left, const std::vector<double>& right) {
        auto ctx = mono(fs);
        ctx.stereo = true;
        auto s = session::makeScript(StepId::Connect, ctx, nullptr);
        for (std::size_t i = 0; i < left.size() && !s->done(); i += 517)
            s->feed(left.data() + i, right.data() + i, std::min<std::size_t>(517, left.size() - i));
        REQUIRE(s->done());
        return s->finish();
    };
    for (const auto& quiet : {dead, offset})
        for (const auto& out : {connect(speech, quiet), connect(quiet, speech)})
        {
            CHECK(out.results.noSignal->verdict.state == core::SignalState::Ok);
            CHECK(out.signalSeen == true);
        }

    // 两个声道都几乎没有声音：没听到信号，也不分析带宽
    const auto out = connect(dead, offset);
    CHECK(out.results.noSignal->verdict.state == core::SignalState::NearSilence);
    CHECK(out.signalSeen == false);
    CHECK_FALSE(out.results.bandwidth);
}

TEST_CASE("the noise step keeps measuring a room whose floor is below the near-silence line")
{
    // 安静步里 -90 dBFS 的底噪是正常结果：只有全零才停测
    const double fs = 48000.0;
    auto s = session::makeScript(StepId::Quiet, mono(fs), nullptr);
    const auto x = whiteNoise(static_cast<std::size_t>(s->live().phaseDurationSec * fs), fromDb(-90.0), 24);
    for (std::size_t i = 0; i < x.size() && !s->done(); i += 517)
    {
        s->feed(x.data() + i, nullptr, std::min<std::size_t>(517, x.size() - i));
        REQUIRE_FALSE(s->noSignal());
    }
    REQUIRE(s->done());
    const auto out = s->finish();
    REQUIRE(out.results.noise);
    CHECK(out.results.noise->measures.noiseDbfs == within(-90.0, 0.5));
    CHECK_FALSE(out.results.noSignal);
}

TEST_CASE("connect stops soon after speech when an upstream gate fades to nothing")
{
    // 门限先关着，读到快满 6 秒才停，之后按指数慢慢关到零。尾巴低到听不见就算停了，不能一直等到末尾攒够一秒的零
    const double fs = 48000.0;
    for (const double release : {0.05, 0.1, 0.15, 0.2, 0.3})
        for (const double end : {5.1, 5.4, 5.8})
        {
            CAPTURE(release, end);
            auto x = voice(fs, 11.0, 0.1, 31);
            mix(x, whiteNoise(x.size(), fromDb(-65.0), 32));
            for (std::size_t i = 0; i < x.size(); ++i)
            {
                const double t = static_cast<double>(i) / fs;
                x[i] *= t < 0.9 ? 0.0 : (t < end ? 1.0 : std::exp(-(t - end) / release));
            }
            auto s = session::makeScript(StepId::Connect, mono(fs), nullptr);
            feedAll(*s, x);
            REQUIRE(s->done());
            const auto out = s->finish();
            REQUIRE(out.results.noSignal);
            CHECK(out.results.noSignal->verdict.state == core::SignalState::Ok);
        }
}

TEST_CASE("a measurement step fed digital silence reports no signal once a segment closes")
{
    const double fs = 16000.0;
    using session::PhaseControl;
    for (auto control : {PhaseControl::Auto, PhaseControl::Manual})
    {
        auto ctx = mono(fs);
        ctx.control = control;
        const bool manual = control == PhaseControl::Manual;
        for (auto id : {StepId::Gain, StepId::Quiet, StepId::Room, StepId::Position, StepId::Direction})
        {
            if (!manual && (id == StepId::Direction || id == StepId::Position))
                continue;
            CAPTURE(id, manual);
            auto s = session::makeScript(id, ctx, nullptr);
            if (id == StepId::Direction)
            {
                feedAll(*s, voice(fs, 2.0, 0.1, 1));
                REQUIRE(s->begin());
            }
            if (manual)
                feedAll(*s, whiteNoise(silence(fs, thr::session::click_guard_s).size(), 0.1, 3));
            auto x = silence(fs, s->live().phaseDurationSec);
            x.pop_back();
            feedAll(*s, x);
            CHECK_FALSE(s->noSignal());
            s->feed(x.data(), nullptr, 1);
            // Manual 的位置步轻拍太少会重来；丢掉的这一遍也全是静音，照样算进去，不必等重来几遍才停
            REQUIRE(s->noSignal());
            CHECK(s->noSignal()->measures.zeroSeconds == Catch::Approx(static_cast<double>(x.size() + 1) / fs));
        }
    }
    auto quiet = session::makeScript(StepId::Quiet, mono(fs), nullptr);
    feedAll(*quiet, whiteNoise(static_cast<std::size_t>(fs * thr::session::quiet_s), 1e-4, 4));
    REQUIRE(quiet->done());
    CHECK_FALSE(quiet->noSignal());

    auto ctx = mono(fs);
    ctx.control = PhaseControl::Manual;
    auto direction = session::makeScript(StepId::Direction, ctx, nullptr);
    feedAll(*direction, silence(fs, thr::session::direction_take_s));
    CHECK_FALSE(direction->noSignal());
    REQUIRE(direction->begin());
    feedAll(*direction, voice(fs, thr::session::direction_take_s + thr::session::click_guard_s, 0.1, 5));
    REQUIRE(direction->live().waiting);
    CHECK_FALSE(direction->noSignal());
}

TEST_CASE("going back to the first direction discards its signal before a silent retake")
{
    const double fs = 16000.0;
    auto ctx = mono(fs);
    ctx.control = session::PhaseControl::Manual;
    auto s = session::makeScript(StepId::Direction, ctx, nullptr);
    const double take = thr::session::direction_take_s + thr::session::click_guard_s;
    REQUIRE(s->begin());
    feedAll(*s, voice(fs, take, 0.1, 5));
    REQUIRE(s->back());
    CHECK_FALSE(s->noSignal());
    REQUIRE(s->begin());
    feedAll(*s, silence(fs, take));
    REQUIRE(s->live().waiting);
    const auto ns = s->noSignal();
    REQUIRE(ns);
    CHECK(ns->verdict.state == core::SignalState::AllZeroFromStart);
    CHECK(ns->measures.zeroSeconds == Catch::Approx(thr::session::direction_take_s));
}

TEST_CASE("a pause at the start of a retake does not count as a closed silent segment")
{
    // 丢掉的那一段也不算收完：重收的开头停顿超过全零窗口，但这一段还没收完，不停测
    const double fs = 16000.0;
    auto ctx = mono(fs);
    ctx.control = session::PhaseControl::Manual;
    auto s = session::makeScript(StepId::Direction, ctx, nullptr);
    const double take = thr::session::direction_take_s + thr::session::click_guard_s;
    REQUIRE(s->begin());
    feedAll(*s, voice(fs, take, 0.1, 5));
    REQUIRE(s->back());
    REQUIRE(s->begin());
    feedAll(*s, silence(fs, thr::session::click_guard_s + 1.5 * thr::no_signal::strict_zero_window_s));
    REQUIRE_FALSE(s->live().waiting);
    CHECK_FALSE(s->noSignal());
    feedAll(*s, voice(fs, take, 0.1, 6));
    REQUIRE(s->live().waiting);
    CHECK_FALSE(s->noSignal());
}

TEST_CASE("a kept first direction with signal prevents a no-signal verdict on a later silent direction")
{
    const double fs = 16000.0;
    auto ctx = mono(fs);
    ctx.control = session::PhaseControl::Manual;
    auto s = session::makeScript(StepId::Direction, ctx, nullptr);
    const double take = thr::session::direction_take_s + thr::session::click_guard_s;
    REQUIRE(s->begin());
    feedAll(*s, voice(fs, take, 0.1, 5));
    REQUIRE(s->begin());
    feedAll(*s, silence(fs, take));
    REQUIRE(s->live().waiting);
    CHECK_FALSE(s->noSignal());

    REQUIRE(s->back());
    REQUIRE(s->begin());
    feedAll(*s, silence(fs, take));
    REQUIRE(s->live().waiting);
    CHECK_FALSE(s->noSignal());
}

TEST_CASE("a stereo measurement step watches only the analysed channel for no signal")
{
    const double fs = 16000.0;
    for (auto id : {StepId::Gain, StepId::Quiet})
    {
        for (auto channel : {core::AnalysedChannel::Left, core::AnalysedChannel::Right})
        {
            for (bool analysedSilent : {true, false})
            {
                CAPTURE(id, channel == core::AnalysedChannel::Right, analysedSilent);
                auto ctx = mono(fs);
                ctx.stereo = true;
                ctx.channel = channel;
                auto s = session::makeScript(id, ctx, nullptr);
                const auto n = silence(fs, s->live().phaseDurationSec).size();
                const auto zero = std::vector<double>(n, 0.0);
                const auto noise = whiteNoise(n, 1e-3, 7);
                const bool rightSilent = (channel == core::AnalysedChannel::Right) == analysedSilent;
                const auto& l = rightSilent ? noise : zero;
                const auto& r = rightSilent ? zero : noise;
                for (std::size_t i = 0; i < n && !s->done(); i += 517)
                    s->feed(l.data() + i, r.data() + i, std::min<std::size_t>(517, n - i));
                REQUIRE(s->done());
                CHECK(static_cast<bool>(s->noSignal()) == analysedSilent);
            }
        }
    }
}

TEST_CASE("gain fed a DC offset or samples under the dB floor reports no signal")
{
    const double fs = 16000.0;
    for (double level : {0.01, 1e-20, -1.0})
    {
        CAPTURE(level);
        auto s = session::makeScript(StepId::Gain, mono(fs), nullptr);
        auto x = silence(fs, s->live().phaseDurationSec);
        if (level > 0)
            std::fill(x.begin(), x.end(), level);
        else
            x = whiteNoise(x.size(), 1e-17, 9); // 有起伏，但都在下限之下
        feedAll(*s, x);
        REQUIRE(s->done());
        const auto ns = s->noSignal();
        REQUIRE(ns);
        CHECK(ns->verdict.state == core::SignalState::AllZeroFromStart);
    }
}

TEST_CASE("planned step lengths come from the thresholds")
{
    using namespace thr::session;
    CHECK(session::plannedSeconds(StepId::Connect) == Catch::Approx(thr::no_signal::low_flat_window_s));
    CHECK(session::plannedSeconds(StepId::Gain) == Catch::Approx(gain_s));
    CHECK(session::plannedSeconds(StepId::Quiet) == Catch::Approx(quiet_s));
    CHECK(session::plannedSeconds(StepId::Room) == Catch::Approx(room_max_s));
    CHECK(session::plannedSeconds(StepId::Position) ==
          Catch::Approx(soft_claps * soft_clap_round_s + 2 * word_list_rounds * word_list_round_s +
                        thr::click::analysis_window_s));
    CHECK(session::plannedSeconds(StepId::Direction) == Catch::Approx(4 * direction_take_s));
}

TEST_CASE("a step ends exactly at its planned sample count, whatever the block size")
{
    const double fs = 44100.0;
    auto s = session::makeScript(StepId::Gain, mono(fs), nullptr);
    const auto planned = static_cast<std::size_t>(std::llround(thr::session::gain_s * fs));
    const auto x = sine(fs, 440.0, fromDb(-9.0), thr::session::gain_s + 1.0);
    std::vector<double> head(x.begin(), x.begin() + static_cast<std::ptrdiff_t>(planned - 1));
    feedAll(*s, head, 333);
    CHECK_FALSE(s->done());
    CHECK(s->live().phase == StepPhase::None);
    CHECK(s->live().phaseElapsedSec == Catch::Approx(static_cast<double>(planned - 1) / fs));
    s->feed(x.data() + planned - 1, nullptr, 2);
    CHECK(s->done());
    CHECK(s->progressSec() == Catch::Approx(thr::session::gain_s));

    gAnalyses = 0;
    auto counted = session::makeScript(StepId::Gain, mono(fs), countAnalysis);
    feedAll(*counted, x);
    const session::StepOutput out = counted->finish();
    REQUIRE(out.results.gain.has_value());
    CHECK(out.results.gain->measures.truePeakDbfsL == Catch::Approx(-9.0).margin(0.1));
    CHECK(gAnalyses > 0);
}

TEST_CASE("接通尾部仍有声音时等停顿，持续有声也有上限", "[bandwidth-window]")
{
    constexpr double fs = 48000.0;
    const double base = thr::no_signal::low_flat_window_s;
    auto s = session::makeScript(StepId::Connect, mono(fs), nullptr);
    feedAll(*s, silence(fs, base - 0.2));
    feedAll(*s, sine(fs, 440.0, 0.1, 0.2));
    CHECK_FALSE(s->done());
    feedAll(*s, sine(fs, 440.0, 0.1, 0.2));
    feedAll(*s, silence(fs, 0.39));
    CHECK_FALSE(s->done());
    feedAll(*s, silence(fs, 0.02));
    REQUIRE(s->done());
    CHECK(s->progressSec() == Catch::Approx(base + 0.6));
    CHECK(s->finish().signalSeen == true);

    auto capped = session::makeScript(StepId::Connect, mono(fs), nullptr);
    feedAll(*capped, silence(fs, base - 0.2));
    feedAll(*capped, sine(fs, 440.0, 0.1, 5.0), 8192);
    REQUIRE(capped->done());
    CHECK(capped->progressSec() == Catch::Approx(base + 4.0));

    auto quiet = session::makeScript(StepId::Connect, mono(fs), nullptr);
    feedAll(*quiet, silence(fs, base + 1.0));
    REQUIRE(quiet->done());
    CHECK(quiet->progressSec() == Catch::Approx(base));
}

TEST_CASE("接通高频使用无信号诊断选出的较响声道", "[bandwidth-window]")
{
    constexpr double fs = kVoiceBandwidthRate;
    auto ctx = mono(fs);
    ctx.stereo = true;
    auto right = bandwidthSpeech();
    right.resize(static_cast<std::size_t>((thr::no_signal::low_flat_window_s + 1.0) * fs));
    addBandwidthFloor(right);
    const auto left = sine(fs, 440.0, 0.001, thr::no_signal::low_flat_window_s + 1.0);
    auto step = session::makeScript(StepId::Connect, ctx, nullptr);
    step->feed(left.data(), right.data(), right.size());
    REQUIRE(step->done());
    const auto out = step->finish();
    REQUIRE(out.signalSeen == true);
    REQUIRE(out.results.bandwidth);
    CHECK(out.results.bandwidth->verdict.source == core::BandwidthSource::Sentence);
    CHECK(out.results.bandwidth->verdict.state == core::BandwidthState::Ok);
    CHECK(out.results.bandwidth->measures.levelDb.back() == core::dsp::powerToDb(0.0));
}

TEST_CASE("接通在人声高频采样率不足时仍给出低频结果", "[bandwidth-window]")
{
    constexpr double fs = 16000.0;
    auto x = whiteNoise(static_cast<std::size_t>((thr::no_signal::low_flat_window_s + 1.0) * fs), 0.001, 27);
    addVowel(x, fs, 0.4, 0.9, 116.4, 0.3, 0.04);
    addVowel(x, fs, 1.6, 0.9, 120.0, 0.3, 0.04);
    addVowel(x, fs, 2.8, 0.9, 123.6, 0.3, 0.04);
    x = core::voice::filtered(core::voice::bandpass(4, 300.0, 3400.0, fs), x);
    auto step = session::makeScript(StepId::Connect, mono(fs), nullptr);
    feedAll(*step, x);
    REQUIRE(step->done());
    const auto out = step->finish();
    REQUIRE(out.results.bandwidth);
    CHECK(out.results.bandwidth->verdict.unknownReason == core::VoiceBandwidthUnknown::SampleRate);
    CHECK(out.results.bandwidth->lowCut.state == core::LowCutState::LowCut);
    CHECK(out.results.bandwidth->lowCut.reason == core::LowCutReason::Path);
    CHECK(out.results.bandwidth->lowCut.lowCutHz >= thr::lowcut::lowcut_min_hz);
}

TEST_CASE("position step walks its phases and redoes clipped soft claps after a countdown")
{
    const double fs = 48000.0;
    auto s = session::makeScript(StepId::Position, mono(fs), nullptr);
    CHECK(s->live().phase == StepPhase::SoftClap);
    CHECK(s->live().rounds == static_cast<int>(thr::session::soft_claps));

    // 三下都削波的轻拍：阶段收满时要求重拍
    feedAll(*s, clippedSoftClaps(fs));
    CHECK(s->live().notice == FlowNotice::ClapClipped);
    CHECK(s->live().phase == StepPhase::SoftClap);
    CHECK(s->live().round == 1);
    CHECK(s->live().noticeSec == Catch::Approx(thr::session::notice_s).margin(1e-3));
    CHECK(s->progressSec() == Catch::Approx(0.0));

    // 倒数期间的音频丢掉；倒数完回到第一遍
    feedAll(*s, silence(fs, thr::session::notice_s));
    CHECK(s->live().notice == FlowNotice::None);
    CHECK(s->live().phase == StepPhase::SoftClap);

    // 这次干净地走完，进入爆破音字表
    feedAll(*s, silence(fs, thr::session::soft_claps * thr::session::soft_clap_round_s));
    CHECK(s->live().phase == StepPhase::Plosive);
    CHECK(s->live().round == 1);
    CHECK(s->live().rounds == static_cast<int>(thr::session::word_list_rounds));
    feedAll(*s, voice(fs, 2 * thr::session::word_list_rounds * thr::session::word_list_round_s, 0.1, 3));
    CHECK(s->live().phase == StepPhase::Natural);
    feedAll(*s, voice(fs, thr::click::analysis_window_s, 0.1, 4));
    CHECK(s->done());
    const auto out = s->finish();
    CHECK(out.results.plosive.has_value());
    CHECK(out.results.sibilance.has_value());
    CHECK(out.results.click.has_value());
}

TEST_CASE("a step restarts a phase at most restarts_max times, then carries on and lets the analysis say retest")
{
    const double fs = 48000.0;
    auto s = session::makeScript(StepId::Position, mono(fs), nullptr);
    const auto claps = clippedSoftClaps(fs);
    const auto restarts = static_cast<int>(thr::session::restarts_max);
    for (int i = 0; i < restarts; ++i)
    {
        feedAll(*s, claps);
        REQUIRE(s->live().notice == FlowNotice::ClapClipped);
        feedAll(*s, silence(fs, thr::session::notice_s));
    }
    feedAll(*s, claps);
    CHECK(s->live().notice == FlowNotice::None);
    CHECK(s->live().phase == StepPhase::Plosive);
    feedAll(*s,
            voice(fs,
                  2 * thr::session::word_list_rounds * thr::session::word_list_round_s + thr::click::analysis_window_s,
                  0.1, 7));
    REQUIRE(s->done());
    const auto out = s->finish();
    REQUIRE(out.results.directRatio.has_value());
    CHECK(out.results.directRatio->confidence.level == core::Reliability::Retest);
    CHECK(out.results.directRatio->confidence.reason == core::RetestReason::Clipped);
}

TEST_CASE("room step reports each clap and stops once enough are valid")
{
    const double fs = 48000.0;
    auto s = session::makeScript(StepId::Room, mono(fs), nullptr);
    ClapTrain c;
    c.fs = fs;
    c.claps = 8;
    feedAll(*s, makeClaps(c), 480);
    REQUIRE(s->done());
    const auto valid = std::count(s->live().claps.begin(), s->live().claps.end(), core::ClapState::Valid);
    CHECK(valid == static_cast<long>(thr::session::room_claps_needed));
    CHECK(s->progressSec() < thr::session::room_max_s);
    const auto out = s->finish();
    REQUIRE(out.results.reverb.has_value());
    CHECK(out.results.reverb->confidence.level == core::Reliability::Trusted);
}

// 第一下拍手之前先有点“开始”的鼠标声（约 -30 dBFS）和走到 1 米时的脚步声（约 -38 dBFS），然后是用力的拍手（直达 -6
// dBFS）
std::vector<double> clapsAfterSmallSounds(double fs)
{
    ClapTrain c;
    c.fs = fs;
    c.claps = static_cast<int>(thr::session::room_claps_needed);
    c.leadSec = 4.0;
    c.noiseRms = 3e-4;
    std::vector<double> x = makeClaps(c);
    addBurst(x, fs, 0.4, 0.03, 0.05, 21);
    addBurst(x, fs, 1.6, 0.012, 0.3, 22);
    return x;
}

// 按宿主的节奏喂，每块之后核对：已经显示的标记原样留在前面，计数和自动结束都按显示出来的这几下
std::vector<core::ReverbClap> feedWatchingMarks(session::StepScript& s, const std::vector<double>& x)
{
    std::vector<core::ClapState> states;
    std::vector<core::ReverbClap> shown;
    for (std::size_t i = 0; i < x.size() && !s.done(); i += 480)
    {
        s.feed(x.data() + i, nullptr, std::min<std::size_t>(480, x.size() - i));
        const auto& live = s.live();
        REQUIRE(live.claps.size() == live.clapDetails.size());
        REQUIRE(live.claps.size() >= states.size());
        CHECK(std::equal(states.begin(), states.end(), live.claps.begin()));
        for (std::size_t k = 0; k < shown.size(); ++k)
            CHECK(live.clapDetails[k].timeSec == shown[k].timeSec);
        const auto valid = std::count(live.claps.begin(), live.claps.end(), core::ClapState::Valid);
        CHECK(s.done() == (valid >= static_cast<long>(thr::session::room_claps_needed) ||
                           live.claps.size() >= static_cast<std::size_t>(thr::session::room_claps_max)));
        states = live.claps;
        shown = live.clapDetails;
    }
    return shown;
}

TEST_CASE("room step: with the gain step's speech level, small sounds before the first clap get no mark")
{
    const double fs = 48000.0;
    auto ctx = mono(fs);
    ctx.speechLevelDbfsA = -20.0; // 线在说话电平加 clap.voice_rel_db：鼠标声、脚步声在下面，拍手在上面
    auto s = session::makeScript(StepId::Room, ctx, nullptr);
    const auto shown = feedWatchingMarks(*s, clapsAfterSmallSounds(fs));
    REQUIRE(s->done());
    REQUIRE(shown.size() == static_cast<std::size_t>(thr::session::room_claps_needed));
    CHECK(shown.front().timeSec > 3.9);
    CHECK(std::count(s->live().claps.begin(), s->live().claps.end(), core::ClapState::Valid) ==
          static_cast<long>(thr::session::room_claps_needed));
}

TEST_CASE("room step: without a speech level, a mark once shown stays as it was when louder claps follow")
{
    // 没有增益结果时按原来的线找：拍手前的两下小声音会被当成太轻的拍手，但真拍手来了以后不再收回
    const double fs = 48000.0;
    auto s = session::makeScript(StepId::Room, mono(fs), nullptr);
    const auto shown = feedWatchingMarks(*s, clapsAfterSmallSounds(fs));
    REQUIRE(s->done());
    REQUIRE(shown.size() == static_cast<std::size_t>(thr::session::room_claps_needed) + 2);
    CHECK(s->live().claps[0] == core::ClapState::TooSoft);
    CHECK(s->live().claps[1] == core::ClapState::TooSoft);
    CHECK(shown[1].timeSec < 2.0);
    const auto out = s->finish();
    REQUIRE(out.results.reverb.has_value());
    CHECK(out.results.reverb->confidence.level == core::Reliability::Trusted);
}

TEST_CASE("room step: a real clap that is too soft still shows amber with a speech level")
{
    // 拍得轻、房间又不够安静：峰值在说话电平那条线以上，带内峰噪比不够，仍是“拍重一点”
    const double fs = 48000.0;
    auto ctx = mono(fs);
    ctx.speechLevelDbfsA = -30.0;
    auto s = session::makeScript(StepId::Room, ctx, nullptr);
    ClapTrain c;
    c.fs = fs;
    c.claps = 2;
    c.direct = 0.03;
    c.tailGain = 0.02 * c.direct / 0.5;
    c.noiseRms = 1e-3;
    REQUIRE(20.0 * std::log10(c.direct) > *ctx.speechLevelDbfsA + thr::clap::voice_rel_db);
    std::vector<double> x = makeClaps(c);
    const auto tail = whiteNoise(static_cast<std::size_t>(thr::reverb::segment_after_s * fs), c.noiseRms, 31);
    x.insert(x.end(), tail.begin(), tail.end()); // 最后一下的尾巴收完再看
    feedWatchingMarks(*s, x);
    REQUIRE(s->live().claps.size() == 2);
    CHECK(s->live().claps[0] == core::ClapState::TooSoft);
    CHECK(s->live().claps[1] == core::ClapState::TooSoft);
}

TEST_CASE("room step voids a gated set and reports no signal on a silent take after the countdown")
{
    const double fs = 48000.0;
    auto ctx = mono(fs);
    ctx.signalSeenBefore = true;
    auto s = session::makeScript(StepId::Room, ctx, nullptr);
    ClapTrain c;
    c.fs = fs;
    c.claps = static_cast<int>(thr::session::room_claps_max);
    std::vector<double> x = makeClaps(c);
    for (int i = 0; i < c.claps; ++i)
    {
        const auto from = static_cast<std::size_t>((clapTime(c, i) + 0.12) * fs);
        const auto to = std::min(x.size(), static_cast<std::size_t>((clapTime(c, i) + 1.0) * fs));
        for (std::size_t n = from; n < to; ++n)
            x[n] = 0.0;
    }
    x.resize(static_cast<std::size_t>(thr::session::room_max_s * fs), 0.0);
    // 喂到出现提示为止：拍满上限会提前收尾，否则到最长时长收尾
    for (std::size_t i = 0; i < x.size() && s->live().notice != FlowNotice::Gated; i += 480)
        s->feed(x.data() + i, nullptr, std::min<std::size_t>(480, x.size() - i));
    CHECK_FALSE(s->done());
    REQUIRE(s->live().notice == FlowNotice::Gated);
    CHECK(std::count(s->live().claps.begin(), s->live().claps.end(), core::ClapState::Truncated) > 0);
    feedAll(*s, silence(fs, thr::session::notice_s));
    CHECK(s->live().notice == FlowNotice::None);
    CHECK(s->live().claps.empty());
    CHECK_FALSE(s->noSignal());
    feedAll(*s, silence(fs, thr::session::room_max_s));
    REQUIRE(s->done());
    const auto ns = s->noSignal();
    REQUIRE(ns);
    CHECK(ns->verdict.state == core::SignalState::AllZeroAfterSignal);
    CHECK(ns->measures.zeroSeconds == Catch::Approx(thr::session::room_max_s));
}

TEST_CASE("direction step adds the confirming pair when another direction is clearly louder")
{
    const double fs = 48000.0;
    gAnalyses = 0;
    auto s = session::makeScript(StepId::Direction, mono(fs), countAnalysis);
    const double take = thr::session::direction_take_s;
    for (int d = 0; d < 4; ++d)
    {
        CHECK(s->live().directionIndex == d);
        const double level = d == 2 ? kLouder : 0.05; // 背面明显更响
        feedAll(*s, voice(fs, take, level, 10 + static_cast<std::uint64_t>(d)));
    }
    REQUIRE_FALSE(s->done());
    CHECK(gAnalyses == 4); // 每量一个方向计一次
    CHECK(s->live().phase == StepPhase::Confirm);
    CHECK(s->live().rounds == 2);
    CHECK(s->plannedSec() == Catch::Approx(6 * take));
    feedAll(*s, voice(fs, take, 0.05, 20));
    CHECK(s->live().directionIndex == 0);
    feedAll(*s, voice(fs, take, kLouder, 21));
    CHECK(s->done());
    CHECK(gAnalyses == 6); // 确认的两遍各计一次
    const auto out = s->finish();
    REQUIRE(out.results.direction.has_value());
    CHECK(out.results.direction->verdict.kind == core::DirectionCase::MaybeReversed);
}

// 方向步的电平保护：比的是四个方向的相对电平，增益没调好（削波、太小）时不比，结果是“无法得出结论”加原因
namespace
{
std::vector<double> clippedVoice(double fs, double seconds, std::uint64_t seed)
{
    std::vector<double> x = voice(fs, seconds, 0.5, seed);
    for (double& v : x)
        v = std::clamp(v * 4.0, -1.0, 1.0);
    return x;
}

// 四个方向各念一段，take(d) 给第 d 个方向的音频；返回这一步的方向结果
core::DirectionResult directionTakes(const std::function<std::vector<double>(int)>& take, bool* done = nullptr)
{
    const double fs = 48000.0;
    auto s = session::makeScript(StepId::Direction, mono(fs), nullptr);
    for (int d = 0; d < 4; ++d)
        feedAll(*s, take(d));
    if (done != nullptr)
        *done = s->done();
    const auto out = s->finish();
    REQUIRE(out.results.direction.has_value());
    return *out.results.direction;
}
} // namespace

TEST_CASE("direction step: normal takes are compared")
{
    const double fs = 48000.0;
    const double take = thr::session::direction_take_s;
    bool done = false;
    const auto r =
        directionTakes([&](int d) { return voice(fs, take, 0.05, 30 + static_cast<std::uint64_t>(d)); }, &done);
    CHECK(done);
    CHECK(r.confidence.level == core::Reliability::Trusted);
    CHECK(r.verdict.kind == core::DirectionCase::SmallDifference);
}

TEST_CASE("direction step: a clipped take in any direction makes the result inconclusive")
{
    const double fs = 48000.0;
    const double take = thr::session::direction_take_s;
    for (int bad = 0; bad < 4; ++bad)
    {
        INFO("clipped direction " << bad);
        bool done = false;
        // 背面（2）明显更响：没有保护时要进确认的那一对；削波时不比，直接出结果
        const auto r = directionTakes(
            [&](int d) {
                const auto seed = 40 + static_cast<std::uint64_t>(d);
                return d == bad ? clippedVoice(fs, take, seed) : voice(fs, take, d == 2 ? kLouder : 0.05, seed);
            },
            &done);
        CHECK(done);
        CHECK(r.verdict.kind == core::DirectionCase::Uncertain);
        CHECK(r.confidence.level == core::Reliability::Retest);
        CHECK(r.confidence.reason == core::RetestReason::Clipped);
    }
}

TEST_CASE("direction step: a front take that is too quiet makes the result inconclusive")
{
    const double fs = 48000.0;
    const double take = thr::session::direction_take_s;
    SECTION("the level is far too low")
    {
        bool done = false;
        const auto r =
            directionTakes([&](int d) { return voice(fs, take, 1e-4, 50 + static_cast<std::uint64_t>(d)); }, &done);
        CHECK(done);
        CHECK(r.verdict.kind == core::DirectionCase::Uncertain);
        CHECK(r.confidence.reason == core::RetestReason::TooQuiet);
    }
    SECTION("the voice cannot be told from the take's own quiet")
    {
        // 说话约 -40 dBFS，停顿里的底噪也差不多响：电平不算太低，但和安静段分不开
        const auto speech = [&](int d) {
            auto x = voice(fs, take, 0.01, 60 + static_cast<std::uint64_t>(d));
            mix(x, whiteNoise(x.size(), 0.006, 70 + static_cast<std::uint64_t>(d)));
            return x;
        };
        const auto measured = core::measureDirectionTake(speech(0), fs);
        REQUIRE(measured.active);
        REQUIRE(measured.levelDb > thr::direction::guard_min_level_dbfs);
        const auto r = directionTakes(speech);
        CHECK(r.verdict.kind == core::DirectionCase::Uncertain);
        CHECK(r.confidence.reason == core::RetestReason::TooQuiet);
    }
}

TEST_CASE("direction step: a clipped confirming take is inconclusive, not a reversal")
{
    const double fs = 48000.0;
    const double take = thr::session::direction_take_s;
    auto s = session::makeScript(StepId::Direction, mono(fs), nullptr);
    for (int d = 0; d < 4; ++d)
        feedAll(*s, voice(fs, take, d == 2 ? kLouder : 0.05, 80 + static_cast<std::uint64_t>(d)));
    REQUIRE_FALSE(s->done());
    REQUIRE(s->live().phase == StepPhase::Confirm);
    feedAll(*s, voice(fs, take, 0.05, 90));
    feedAll(*s, clippedVoice(fs, take, 91));
    REQUIRE(s->done());
    const auto out = s->finish();
    REQUIRE(out.results.direction.has_value());
    CHECK(out.results.direction->verdict.kind == core::DirectionCase::Uncertain);
    CHECK(out.results.direction->confidence.reason == core::RetestReason::Clipped);
}

TEST_CASE("expiry rules follow the contract")
{
    using session::Section;
    auto hit = [](core::ChangeKind k) {
        std::vector<Section> out;
        const auto set = session::staleOnChange(k);
        for (std::size_t i = 0; i < set.size(); ++i)
            if (set[i])
                out.push_back(static_cast<Section>(i));
        return out;
    };
    CHECK(hit(core::ChangeKind::Gain) == std::vector<Section>{Section::Gain, Section::Noise, Section::Hum,
                                                              Section::Sibilance, Section::Distance, Section::Bandwidth,
                                                              Section::Phrase});
    CHECK(hit(core::ChangeKind::Position) == std::vector<Section>{Section::Gain, Section::Noise, Section::DirectRatio,
                                                                  Section::Plosive, Section::Sibilance, Section::Click,
                                                                  Section::Direction, Section::Distance,
                                                                  Section::Bandwidth, Section::Phrase});
    CHECK(hit(core::ChangeKind::Room).size() == session::kSectionCount);
    const auto layout = session::staleOnLayoutChange();
    CHECK(layout[static_cast<std::size_t>(Section::Gain)]);
    CHECK(layout[static_cast<std::size_t>(Section::Hum)]);
    CHECK(layout[static_cast<std::size_t>(Section::Distance)]); // 距离的弱提示用 SNR
    CHECK(layout[static_cast<std::size_t>(Section::Bandwidth)]);
    CHECK_FALSE(layout[static_cast<std::size_t>(Section::Reverb)]);
}

TEST_CASE("a change forgets the levels measured on the old chain, so the quiet step cannot pass off a stale SNR")
{
    session::StepContext ctx = mono();
    ctx.speechLevelDbfsA = -20.0;
    ctx.noiseFloorRms = 1e-4;
    // 调增益、挪位置、换房间都让增益一项过期，三种都要忘掉
    for (const auto kind : {core::ChangeKind::Gain, core::ChangeKind::Position, core::ChangeKind::Room})
    {
        session::StepContext c = ctx;
        session::forgetStale(c, session::staleOnChange(kind));
        CHECK_FALSE(c.speechLevelDbfsA.has_value());
        CHECK(c.noiseFloorRms == 0.0);
    }
    session::StepContext kept = ctx;
    session::forgetStale(kept, session::SectionSet{});
    CHECK(kept.speechLevelDbfsA == ctx.speechLevelDbfsA);

    // 调增益后只重做安静步：没有新的说话电平，SNR 要再测，不当成新鲜可信的结果
    session::StepContext after = ctx;
    session::forgetStale(after, session::staleOnChange(core::ChangeKind::Gain));
    auto quiet = session::makeScript(StepId::Quiet, after, nullptr);
    feedAll(*quiet, voice(mono().sampleRate, thr::session::quiet_s, 0.001, 9));
    REQUIRE(quiet->done());
    const auto out = quiet->finish();
    REQUIRE(out.results.noise.has_value());
    CHECK(out.results.noise->confidence.level == core::Reliability::Retest);
}

TEST_CASE("graded position readings get a colour, ungraded ones get none")
{
    session::SessionView v;
    v.results.plosive = core::PlosiveResult{}; // 可信、severity 是最低档：优秀
    v.results.sibilance = core::SibilanceResult{}; // 默认没分档（比不了）
    v.results.click = core::ClickResult{};
    v.results.directRatio = core::DirectRatioResult{}; // 默认没分档
    const JsonNode root = JsonReader(session::snapshotJson(v)).parse();
    CHECK(root["results"]["plosive"]["tone"].text == "green");
    CHECK(root["results"]["sibilance"]["tone"].text == "none");
    CHECK(root["results"]["click"]["tone"].text == "green");
    CHECK(root["results"]["directRatio"]["tone"].text == "none");
    CHECK(root["results"]["plosive"]["severity"].text == "light");
    // 再测的结果没有结论，分了档也无色
    v.results.plosive->confidence = core::retest(core::RetestReason::TooShort);
    CHECK(JsonReader(session::snapshotJson(v)).parse()["results"]["plosive"]["tone"].text == "none");
}

namespace
{
// 一次位置步的三项读数
void position(core::AllResults& r, double drDb, double plosiveDb, double highDb, double midHighDb = -50.0)
{
    r.directRatio = core::DirectRatioResult{};
    r.directRatio->measures.drDb = drDb;
    r.plosive = core::PlosiveResult{};
    r.plosive->measures.worstRatioDb = plosiveDb;
    r.plosive->measures.events = 12;
    r.sibilance = core::SibilanceResult{};
    r.sibilance->measures.highDb = highDb;
    r.sibilance->measures.midHighDb = midHighDb;
    r.sibilance->measures.events = 20;
}
} // namespace

TEST_CASE("distance: the first test gives only the weak hint, and only from current, trusted results")
{
    core::AllResults r, previous;
    const session::SectionSet fresh{};
    CHECK_FALSE(session::deriveDistance(r, previous, {}, fresh).has_value()); // 什么都没做

    r.noise = core::NoiseResult{};
    r.noise->verdict.band = core::NoiseBand::Bad;
    r.reverb = core::ReverbResult{};
    r.reverb->measures.tMidSec = 0.3;
    auto d = session::deriveDistance(r, previous, {}, fresh);
    REQUIRE(d.has_value()); // 没做位置步也给提示
    CHECK(d->verdict.kind == core::DistanceCase::MaybeTooFar);
    CHECK(d->measures.empiricalLimitM == Catch::Approx(core::empiricalDistanceLimitM(0.3)));

    session::SectionSet stale{};
    stale[static_cast<std::size_t>(session::Section::Noise)] = true; // 调过增益：SNR 是旧链路上的
    CHECK_FALSE(session::deriveDistance(r, previous, {}, stale).has_value());
    r.reverb->confidence = core::retest(core::RetestReason::FewClaps);
    CHECK_FALSE(session::deriveDistance(r, previous, {}, fresh).has_value());
    r.reverb->confidence = core::trusted();
    r.noise->verdict.band = core::NoiseBand::Fair;
    CHECK_FALSE(session::deriveDistance(r, previous, {}, fresh).has_value());

    // 做过一次位置步、SNR 不差：有距离结果，但说不出什么
    position(r, 12.0, 4.0, -40.0);
    d = session::deriveDistance(r, previous, {}, fresh);
    REQUIRE(d.has_value());
    CHECK(d->verdict.kind == core::DistanceCase::Unknown);
}

TEST_CASE("distance: a position retest compares with the replaced results")
{
    namespace dt = thr::distance;
    core::AllResults r, previous;
    const session::SectionSet fresh{};
    position(previous, 12.0, 4.0, -40.0);
    // 挪近：D/R 升、喷麦升、齿音升
    position(r, 12.0 + dt::dr_resolution_db + 1.0, 4.0 + dt::plosive_resolution_db + 1.0,
             -40.0 + dt::sibilance_resolution_db + 1.0);
    auto d = session::deriveDistance(r, previous, {}, fresh);
    REQUIRE(d.has_value());
    CHECK(d->verdict.kind == core::DistanceCase::Closer);
    CHECK(d->measures.closeEvidence == 3);
    CHECK(d->measures.plosiveDeltaDb == Catch::Approx(dt::plosive_resolution_db + 1.0));

    // 调过增益：齿音不比，其余照比
    d = session::deriveDistance(r, previous, session::ChangesBetween{true, false}, fresh);
    CHECK(d->verdict.sibilanceSign == core::DistanceSign::GainChanged);
    CHECK(d->measures.closeEvidence == 2);
    // 换了房间：三项都不比
    d = session::deriveDistance(r, previous, session::ChangesBetween{false, true}, fresh);
    CHECK(d->verdict.kind == core::DistanceCase::Unknown);
    CHECK(d->verdict.drSign == core::DistanceSign::RoomChanged);

    // 上次要再测：那一项不比
    previous.plosive->confidence = core::retest(core::RetestReason::TooShort);
    d = session::deriveDistance(r, previous, {}, fresh);
    CHECK(d->verdict.plosiveSign == core::DistanceSign::NotCompared);
    CHECK(d->measures.closeEvidence == 2);

    // 有一次关了高频项：两次都用 3-6 kHz。高频升了很多，3-6 kHz 没动，所以没有明显变化
    previous.sibilance->verdict.highBandDisabled = true;
    previous.sibilance->measures.midHighDb = -50.0;
    d = session::deriveDistance(r, previous, {}, fresh);
    CHECK(d->verdict.sibilanceSign == core::DistanceSign::NoChange);
    CHECK(d->measures.sibilanceDeltaDb == Catch::Approx(0.0).margin(1e-12));
}

TEST_CASE("the replaced distance goes into previous only on a position retest or a changed verdict")
{
    core::AllResults r, previous;
    const session::SectionSet fresh{};
    position(r, 12.0, 4.0, -40.0);
    session::refreshDistance(r, previous, StepId::Position, {}, fresh); // 第一次没有旧值
    REQUIRE(r.distance.has_value());
    CHECK(r.distance->verdict.kind == core::DistanceCase::Unknown);
    CHECK_FALSE(previous.distance.has_value());

    // 别的步完成、结论没变：不记
    session::refreshDistance(r, previous, StepId::Room, {}, fresh);
    CHECK_FALSE(previous.distance.has_value());

    // 位置重测：换下来的那次进“上次”
    session::refreshDistance(r, previous, StepId::Position, {}, fresh);
    REQUIRE(previous.distance.has_value());
    CHECK(previous.distance->verdict.kind == core::DistanceCase::Unknown);

    // 结论变了：不是位置步也记（安静步做完，SNR 差，有 T20）
    previous.distance.reset();
    r.noise = core::NoiseResult{};
    r.noise->verdict.band = core::NoiseBand::Bad;
    r.reverb = core::ReverbResult{};
    r.reverb->measures.tMidSec = 0.3;
    session::refreshDistance(r, previous, StepId::Quiet, {}, fresh);
    REQUIRE(r.distance.has_value());
    CHECK(r.distance->verdict.kind == core::DistanceCase::MaybeTooFar);
    REQUIRE(previous.distance.has_value());
    CHECK(previous.distance->verdict.kind == core::DistanceCase::Unknown);

    // 重算后没有距离：“上次”一并撤掉
    r.directRatio.reset();
    r.plosive.reset();
    r.sibilance.reset();
    r.noise.reset();
    session::refreshDistance(r, previous, StepId::Room, {}, fresh);
    CHECK_FALSE(r.distance.has_value());
    CHECK_FALSE(previous.distance.has_value());
}

TEST_CASE("changes reported between two position runs, including during one, void the comparison")
{
    session::PositionChangeLog log;
    log.positionStarted();
    CHECK_FALSE(log.positionDone().gain); // 第一次
    log.report({true, false}, false); // 两次之间调了增益
    log.positionStarted();
    const session::ChangesBetween second = log.positionDone();
    CHECK(second.gain);
    CHECK_FALSE(second.room);
    // 第三次进行中换了房间：第三次对第二次不能比，第四次对第三次也不能比（第三次有一段在改动之后）
    log.positionStarted();
    log.report({false, true}, true);
    CHECK(log.positionDone().room);
    log.positionStarted();
    const session::ChangesBetween fourth = log.positionDone();
    CHECK(fourth.room);
    CHECK_FALSE(fourth.gain);
    // 之后没有改动：干净
    log.positionStarted();
    const session::ChangesBetween fifth = log.positionDone();
    CHECK_FALSE(fifth.room);
    CHECK_FALSE(fifth.gain);
}

TEST_CASE("snapshot JSON has exactly the contract's keys in the contract's order")
{
    session::SessionView v;
    v.results.noSignal = core::NoSignalResult{};
    v.results.channels = core::ChannelsResult{};
    v.results.gain = core::GainResult{};
    v.results.noise = core::NoiseResult{};
    v.results.hum = core::HumResult{};
    v.results.deviceProcessing = core::DeviceProcessingResult{};
    v.results.reverb = core::ReverbResult{};
    v.results.directRatio = core::DirectRatioResult{};
    v.results.plosive = core::PlosiveResult{};
    v.results.sibilance = core::SibilanceResult{};
    v.results.click = core::ClickResult{};
    v.results.direction = core::DirectionResult{};
    v.results.distance = core::DistanceResult{};
    v.results.bandwidth.emplace().measures.levelDb.fill(-80.5);
    v.results.phrase.emplace();
    v.live.claps = {core::ClapState::Valid, core::ClapState::Truncated};
    v.live.clapDetails = {core::ReverbClap{}, core::ReverbClap{}};
    v.live.taps = {core::TapState::Valid, core::TapState::Clipped};
    v.previous.gain = core::GainResult{};
    v.results.gain->confidence = core::retest(core::RetestReason::TooShort);
    v.steps[static_cast<std::size_t>(StepId::Gain)].status = core::StepStatus::Done;
    v.steps[static_cast<std::size_t>(StepId::Quiet)].status = core::StepStatus::Done;
    v.stale[static_cast<std::size_t>(session::Section::Hum)] = true;

    const JsonNode root = JsonReader(session::snapshotJson(v)).parse();
    CHECK(root.keys() == std::vector<std::string>{"steps", "results", "bands", "live", "connect", "offlineRender",
                                                  "fixes", "advice", "previous", "recommendedDistance", "restored",
                                                  "phrase", "quietBandwidth", "speechBandwidth"});
    CHECK(root["phrase"].keys() == names(bridge::kSnapshotPhrase));
    CHECK(root["recommendedDistance"].keys() == names(bridge::kSnapshotRecommendedDistance));
    CHECK(root["advice"].keys() == names(bridge::kSnapshotAdvice));
    CHECK(root["previous"].keys() == std::vector<std::string>{"gain"});
    CHECK(root["previous"]["gain"].keys() == withCommon(bridge::kResultGain));
    REQUIRE(root["live"]["clapDetails"].items.size() == 2);
    CHECK(root["live"]["clapDetails"].items[0].keys() == names(bridge::kSnapshotClapDetail));
    CHECK(root["live"]["clapDetails"].items[0]["bandStatus"].items.size() == thr::reverb::bands_hz.size());
    REQUIRE(root["live"]["taps"].items.size() == 2);
    CHECK(root["live"]["taps"].items[1].text == "clipped");
    CHECK(root["live"]["tapsNeeded"].number == Catch::Approx(thr::session::soft_claps));
    CHECK(root["steps"].keys() == names(core::kStepIdNames));
    for (const auto& step : root["steps"].members)
        CHECK(step.second.keys() == names(bridge::kSnapshotStep));
    CHECK(root["steps"]["gain"]["status"].text == "done");
    CHECK(root["steps"]["quiet"]["status"].text == "stale"); // 它产出的电流声过期了
    CHECK(root["results"].keys() == names(bridge::kResultSections));
    const auto& r = root["results"];
    CHECK(r["noSignal"].keys() == withCommon(bridge::kResultNoSignal));
    CHECK(r["channels"].keys() == withCommon(bridge::kResultChannels));
    CHECK(r["gain"].keys() == withCommon(bridge::kResultGain));
    CHECK(r["noise"].keys() == withCommon(bridge::kResultNoise));
    CHECK(r["hum"].keys() == withCommon(bridge::kResultHum));
    CHECK(r["deviceProcessing"].keys() == withCommon(bridge::kResultDeviceProcessing));
    CHECK(r["reverb"].keys() == withCommon(bridge::kResultReverb));
    CHECK(r["directRatio"].keys() == withCommon(bridge::kResultDirectRatio));
    CHECK(r["plosive"].keys() == withCommon(bridge::kResultPlosive));
    CHECK(r["sibilance"].keys() == withCommon(bridge::kResultSibilance));
    CHECK(r["click"].keys() == withCommon(bridge::kResultClick));
    CHECK(r["direction"].keys() == withCommon(bridge::kResultDirection));
    CHECK(r["distance"].keys() == withCommon(bridge::kResultDistance));
    CHECK(r["phrase"].keys() == withCommon(bridge::kResultPhrase));
    CHECK(r["bandwidth"].keys() == withCommon(bridge::kResultBandwidth));
    CHECK(r["bandwidth"]["state"].text == "unknown");
    CHECK(r["bandwidth"]["source"].text == "noise");
    CHECK(r["bandwidth"]["unknownReason"].text == "none");
    CHECK(r["bandwidth"]["sibilantFrames"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["voiceCutoffHz"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["lackingFromHz"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["spectrumSpeechDb"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["spectrumNoiseDb"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["spectrumTone"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["lowCutHz"].kind == JsonNode::Kind::Null);
    CHECK(r["bandwidth"]["dark"].kind == JsonNode::Kind::Bool);
    CHECK_FALSE(r["bandwidth"]["dark"].flag);
    REQUIRE(r["bandwidth"]["levelDb"].items.size() == 26);
    CHECK(r["bandwidth"]["levelDb"].items.back().number == -80.5);
    CHECK(r["reverb"]["t20Sec"].items.size() == 4);
    CHECK(r["gain"]["tone"].text == "none"); // 再测没有结论
    CHECK(r["gain"]["retestReason"].text == "too-short");
    CHECK(r["hum"]["stale"].flag);
    CHECK(root["bands"].keys() == names(bridge::kSnapshotBands));
    REQUIRE(root["bands"]["voiceSpectrumHz"].items.size() == core::kVoiceSpectrumBands);
    CHECK(root["bands"]["voiceSpectrumHz"].items.front().number == Catch::Approx(core::kVoiceSpectrumHz.front()));
    CHECK(root["bands"]["voiceSpectrumHz"].items.back().number == Catch::Approx(core::kVoiceSpectrumHz.back()));
    CHECK(root["bands"]["tpQuietDbfs"].number == Catch::Approx(thr::gain::tp_quiet_below_dbfs));
    CHECK(root["bands"]["drModerateBelowDb"].number == Catch::Approx(thr::direct_ratio::moderate_below_db));
    CHECK(root["bands"]["plosiveHeavyAboveDb"].number == Catch::Approx(thr::plosive::heavy_above_db));
    CHECK(root["bands"]["plosiveHeavyMinEvents"].number == Catch::Approx(thr::plosive::heavy_min_events));
    CHECK(root["bands"]["sibilanceModerateAboveDb"].number == Catch::Approx(thr::sibilance::moderate_above_db));
    CHECK(root["bands"]["clickHeavyPerMin"].number == Catch::Approx(thr::click::heavy_per_min));
    CHECK(root["live"].keys() == names(bridge::kSnapshotLive));
    CHECK(root["live"]["claps"].items.size() == 2);
    CHECK(root["live"]["claps"].items[1].text == "truncated");
    CHECK(root["live"]["clapsNeeded"].number == Catch::Approx(thr::session::room_claps_needed));
    // callbackAgeSec 由编辑器按墙钟补上，其余都在这里
    CHECK(root["connect"].keys() == names(bridge::kSnapshotConnect));

    // 区段枚举与契约的区段名一一对应：只把第 i 项标过期，快照里过期的就是第 i 个名字
    REQUIRE(session::kSectionCount == bridge::kResultSections.size());
    for (std::size_t i = 0; i < session::kSectionCount; ++i)
    {
        session::SessionView one = v;
        one.stale = {};
        one.stale[i] = true;
        const JsonNode res = JsonReader(session::snapshotJson(one)).parse()["results"];
        for (std::size_t k = 0; k < session::kSectionCount; ++k)
            CHECK(res[std::string(bridge::kResultSections[k])]["stale"].flag == (k == i));
    }

    // 有人声读数时，新追加的 5 项频谱与截断字段非 null 且数组长度为 30。
    auto withVoice = v;
    auto& vm = withVoice.results.bandwidth->voice.emplace();
    vm.cutoffHz = 12400.0;
    vm.lackingFromHz = 12400.0;
    vm.spectrumSpeechDb.fill(-35.0);
    vm.spectrumSpeechDb.back() = std::numeric_limits<double>::quiet_NaN();
    vm.spectrumNoiseDb.fill(-75.0);
    vm.spectrumTone.fill(core::SpectrumTone::Ok);
    vm.spectrumTone.back() = core::SpectrumTone::None;
    vm.spectrumTone[28] = core::SpectrumTone::Missing;
    withVoice.results.bandwidth->lowCut = {core::LowCutState::LowCut, core::LowCutReason::Voice, 310.0, 120.0};
    const JsonNode bwWithVoice = JsonReader(session::snapshotJson(withVoice)).parse()["results"]["bandwidth"];
    CHECK(bwWithVoice["voiceCutoffHz"].number == Catch::Approx(12400.0));
    CHECK(bwWithVoice["lackingFromHz"].number == Catch::Approx(12400.0));
    REQUIRE(bwWithVoice["spectrumSpeechDb"].items.size() == core::kVoiceSpectrumBands);
    CHECK(bwWithVoice["spectrumSpeechDb"].items.front().number == Catch::Approx(-35.0));
    CHECK(bwWithVoice["spectrumSpeechDb"].items.back().kind == JsonNode::Kind::Null);
    REQUIRE(bwWithVoice["spectrumNoiseDb"].items.size() == core::kVoiceSpectrumBands);
    REQUIRE(bwWithVoice["spectrumTone"].items.size() == core::kVoiceSpectrumBands);
    CHECK(bwWithVoice["spectrumTone"].items[28].text == "missing");
    CHECK(bwWithVoice["spectrumTone"].items[6].text == "ok");
    CHECK(bwWithVoice["spectrumTone"].items[7].text == "missing");
    CHECK(bwWithVoice["lowCutState"].text == "lowcut");
    CHECK(bwWithVoice["lowCutReason"].text == "voice");
    CHECK(bwWithVoice["lowCutHz"].number == 310.0);
    CHECK(bwWithVoice["f0Hz"].number == 120.0);
    CHECK(bwWithVoice["spectrumTone"].items.back().text == "none");

    withVoice.stale[static_cast<std::size_t>(session::Section::Bandwidth)] = true;
    const JsonNode staleHigh = JsonReader(session::snapshotJson(withVoice)).parse()["results"]["bandwidth"];
    REQUIRE(staleHigh["spectrumTone"].items.size() == core::kVoiceSpectrumBands);
    CHECK(staleHigh["spectrumTone"].items[28].text == "none");
    CHECK(staleHigh["spectrumTone"].items[6].text == "none");
    CHECK(staleHigh["spectrumTone"].items[7].text == "missing");
}

TEST_CASE("the fix list puts no-signal and digital clipping first, then sorts by impact x confidence / cost")
{
    session::SessionView v;
    auto& r = v.results;
    r.noSignal = core::NoSignalResult{};
    r.noSignal->verdict.state = core::SignalState::AllZeroFromStart;
    r.gain = core::GainResult{};
    r.gain->verdict.digitalClip = false;
    r.gain->verdict.band = core::GainBand::TooQuiet;
    r.noise = core::NoiseResult{};
    r.noise->verdict.band = core::NoiseBand::Bad;
    r.hum = core::HumResult{};
    r.hum->verdict.kind = core::HumKind::Buzz;
    r.reverb = core::ReverbResult{};
    r.reverb->verdict.band = core::ReverbBand::VeryBoomy;
    r.directRatio = core::DirectRatioResult{};
    // 喷麦较差也不占“最该改”、距离只作报告：就算填了较差与“可能离远了”也不进候选
    r.plosive = core::PlosiveResult{};
    r.plosive->verdict.severity = core::Severity::Heavy;
    r.distance = core::DistanceResult{};
    r.distance->verdict.kind = core::DistanceCase::MaybeTooFar;
    r.direction = core::DirectionResult{};
    r.direction->verdict.kind = core::DirectionCase::MaybeReversed;
    core::DirectionAnalysis a;
    a.result = *r.direction;
    a.repeatIndex = 2;
    a.confirmedAdvantageDb = thr::direction::priority_db;
    v.direction = a;

    using F = core::FixItem;
    // 默认的影响与代价排出来的就是规格的先后
    auto fixes = session::decideAdvice(v, core::MicType::Condenser).fixes;
    CHECK(fixes == std::vector<F>{F::NoSignal, F::Direction, F::Room, F::Hum, F::Gain, F::Noise});
    CHECK(session::decideAdvice(v, core::MicType::Condenser).room == core::RoomAdvice::ChangeRoomAndMoveCloser);
    // 房间只看 T20：D/R 缺了照样给建议
    r.directRatio.reset();
    CHECK(session::decideAdvice(v, core::MicType::Condenser).room == core::RoomAdvice::ChangeRoomAndMoveCloser);

    // 数字削波固定在前；增益不再单列，同一个原因不说两次
    r.gain->verdict.digitalClip = true;
    fixes = session::decideAdvice(v, core::MicType::Condenser).fixes;
    CHECK(fixes == std::vector<F>{F::NoSignal, F::DigitalClip, F::Direction, F::Room, F::Hum, F::Noise});

    // 要再测的、过期的、轻微的、没确认的都不进
    r.noise->confidence = core::retest(core::RetestReason::TooShort);
    r.hum->verdict.slight = true;
    v.direction->confirmedAdvantageDb = thr::direction::priority_db - 1.0;
    r.noSignal->verdict.state = core::SignalState::Ok;
    // 数字削波只看过期、不看置信度：增益这一步要再测，削波也已经发生
    r.gain->confidence = core::retest(core::RetestReason::TooShort);
    fixes = session::decideAdvice(v, core::MicType::Condenser).fixes;
    CHECK(fixes == std::vector<F>{F::DigitalClip, F::Room});
    v.stale[static_cast<std::size_t>(session::Section::Gain)] = true;
    CHECK(session::decideAdvice(v, core::MicType::Condenser).fixes == std::vector<F>{F::Room});
    // 房间过期或 T20 要再测：不进候选，建议也回到 unknown
    v.stale[static_cast<std::size_t>(session::Section::Reverb)] = true;
    CHECK(session::decideAdvice(v, core::MicType::Condenser).fixes.empty());
    CHECK(session::decideAdvice(v, core::MicType::Condenser).room == core::RoomAdvice::Unknown);
}

TEST_CASE("the direction prompt and the distance advice only read current, trusted results")
{
    session::SessionView v;
    auto& r = v.results;
    using P = core::DirectionPrompt;
    auto prompt = [&v](core::MicType mic) { return session::decideAdvice(v, mic).directionPrompt; };
    CHECK(prompt(core::MicType::Condenser) == P::CardButton);
    CHECK(prompt(core::MicType::Headset) == P::None);

    // 增益偏低：可信、当前的才把提示放到操作旁；过期的、要再测的不算
    r.gain = core::GainResult{};
    r.gain->verdict.band = core::GainBand::Quiet;
    CHECK(prompt(core::MicType::Condenser) == P::ActionWithButton);
    CHECK(prompt(core::MicType::Dynamic) == P::CardButton);
    v.stale[static_cast<std::size_t>(session::Section::Gain)] = true;
    CHECK(prompt(core::MicType::Condenser) == P::CardButton);
    v.stale[static_cast<std::size_t>(session::Section::Gain)] = false;
    r.gain->confidence = core::retest(core::RetestReason::TooShort);
    CHECK(prompt(core::MicType::Condenser) == P::CardButton);
    r.gain.reset();

    // 可能离远了 + T20 干或正常：主按钮，距离建议是靠近一点；距离过期或 T20 过期时都不算
    r.distance = core::DistanceResult{};
    r.distance->verdict.kind = core::DistanceCase::MaybeTooFar;
    r.reverb = core::ReverbResult{};
    r.reverb->verdict.band = core::ReverbBand::Normal;
    CHECK(prompt(core::MicType::Dynamic) == P::MainButton);
    CHECK(session::decideAdvice(v, core::MicType::Dynamic).distance == core::DistanceAdvice::MoveCloser);
    r.reverb->verdict.band = core::ReverbBand::Boomy;
    CHECK(prompt(core::MicType::Dynamic) == P::CardButton);
    r.reverb->verdict.band = core::ReverbBand::Dry;
    v.stale[static_cast<std::size_t>(session::Section::Reverb)] = true;
    CHECK(prompt(core::MicType::Dynamic) == P::CardButton);
    v.stale[static_cast<std::size_t>(session::Section::Reverb)] = false;
    v.stale[static_cast<std::size_t>(session::Section::Distance)] = true;
    CHECK(prompt(core::MicType::Dynamic) == P::CardButton);
    CHECK(session::decideAdvice(v, core::MicType::Dynamic).distance == core::DistanceAdvice::None);
    v.stale[static_cast<std::size_t>(session::Section::Distance)] = false;

    // 距离矛盾：可信时触发；要再测时不触发，距离建议也不给
    r.distance->verdict.kind = core::DistanceCase::Conflicting;
    CHECK(prompt(core::MicType::Dynamic) == P::ActionWithButton);
    CHECK(session::decideAdvice(v, core::MicType::Dynamic).distance == core::DistanceAdvice::None);
    r.distance->confidence = core::retest(core::RetestReason::TooShort);
    CHECK(prompt(core::MicType::Dynamic) == P::CardButton);
    CHECK(session::decideAdvice(v, core::MicType::Dynamic).distance == core::DistanceAdvice::None);
}

TEST_CASE("the direction pair is reported only while a re-sing is due or once it confirmed a reversal")
{
    session::SessionView v;
    v.results.direction = core::DirectionResult{};
    core::DirectionAnalysis a;
    a.repeatIndex = 2; // decideDirection 不进确认阶段也会填最响的别的方向
    auto direction = [&v, &a](core::DirectionCase kind, bool needsRepeat, double advantage) {
        v.results.direction->verdict.kind = kind;
        a.result = *v.results.direction;
        a.needsRepeat = needsRepeat;
        a.confirmedAdvantageDb = advantage;
        v.direction = a;
        return JsonReader(session::snapshotJson(v)).parse()["results"]["direction"];
    };
    const auto best = direction(core::DirectionCase::Best, false, 0.0);
    CHECK(best["repeatIndex"].number == -1.0);
    CHECK(best["confirmedAdvantageDb"].kind == JsonNode::Kind::Null);
    const auto due = direction(core::DirectionCase::Uncertain, true, 0.0);
    CHECK(due["repeatIndex"].number == 2.0);
    CHECK(due["confirmedAdvantageDb"].kind == JsonNode::Kind::Null);
    const auto unconfirmed = direction(core::DirectionCase::Uncertain, false, 0.0);
    CHECK(unconfirmed["repeatIndex"].number == -1.0);
    CHECK(unconfirmed["confirmedAdvantageDb"].kind == JsonNode::Kind::Null);
    const auto confirmed = direction(core::DirectionCase::MaybeReversed, false, 12.0);
    CHECK(confirmed["repeatIndex"].number == 2.0);
    CHECK(confirmed["confirmedAdvantageDb"].number == 12.0);
}

TEST_CASE("channel prompts follow the host: no mono tracks means no 'make it mono' advice")
{
    session::SessionView v;
    core::ChannelsResult ch;
    ch.verdict.kind = core::ChannelCase::Identical;
    v.results.channels = ch;
    auto prompt = [&]() { return JsonReader(session::snapshotJson(v)).parse()["connect"]["channelPrompt"].text; };
    CHECK(prompt() == "identical");
    v.noMonoTracks = true;
    CHECK(prompt() == "none");
    v.results.channels->verdict.kind = core::ChannelCase::OneDominant;
    CHECK(prompt() == "one-silent-host");
    v.results.channels->verdict.kind = core::ChannelCase::AntiPhase;
    CHECK(prompt() == "antiphase");
    v.results.channels->confidence = core::retest(core::RetestReason::TooShort);
    CHECK(prompt() == "none");
}

TEST_CASE("hints for poor plosives, sibilance and clicks stay on their own cards")
{
    session::SessionView v;
    auto& r = v.results;
    const auto advice = [&v] { return session::decideAdvice(v, core::MicType::Condenser); };
    r.plosive = core::PlosiveResult{};
    r.sibilance = core::SibilanceResult{};
    r.click = core::ClickResult{};
    CHECK(advice().plosive == core::PlosiveAdvice::None); // 优秀
    CHECK(advice().sibilance == core::SibilanceAdvice::None);
    CHECK(advice().click == core::ClickAdvice::None);

    // 一般也不提示
    r.plosive->verdict.severity = core::Severity::Moderate;
    r.sibilance->verdict = {core::Severity::Moderate, false, true};
    r.click->verdict.severity = core::Severity::Moderate;
    CHECK(advice().plosive == core::PlosiveAdvice::None);
    CHECK(advice().sibilance == core::SibilanceAdvice::None);
    CHECK(advice().click == core::ClickAdvice::None);

    // 齿音比不了（不分档）时，severity 不是判定，也不提示
    r.sibilance->verdict = {core::Severity::Heavy, false, false};
    CHECK(advice().sibilance == core::SibilanceAdvice::None);

    r.plosive->verdict.severity = core::Severity::Heavy;
    r.sibilance->verdict = {core::Severity::Heavy, false, true};
    r.click->verdict.severity = core::Severity::Heavy;
    CHECK(advice().plosive == core::PlosiveAdvice::PopFilterOrBackOff);
    CHECK(advice().sibilance == core::SibilanceAdvice::AngleSoftenDeEss);
    CHECK(advice().click == core::ClickAdvice::BackOffALittle);
    CHECK(advice().fixes.empty()); // 只是轻提示，不进“最该改”

    // 上一次位置步也较差（退后之后还多）：喝点水；上一次要再测时不算
    v.previous.click = core::ClickResult{};
    v.previous.click->verdict.severity = core::Severity::Heavy;
    CHECK(advice().click == core::ClickAdvice::DrinkWater);
    const JsonNode water = JsonReader(session::snapshotJson(v)).parse();
    CHECK(water["advice"]["click"].text == "drink-water");
    v.previous.click->confidence = core::retest(core::RetestReason::TooShort);
    CHECK(advice().click == core::ClickAdvice::BackOffALittle);

    // 过期或要再测的结果不给提示
    v.stale[static_cast<std::size_t>(session::Section::Sibilance)] = true;
    r.plosive->confidence = core::retest(core::RetestReason::TooShort);
    CHECK(advice().plosive == core::PlosiveAdvice::None);
    CHECK(advice().sibilance == core::SibilanceAdvice::None);

    const JsonNode root = JsonReader(session::snapshotJson(v)).parse();
    CHECK(root["advice"]["click"].text == "back-off-a-little");
    CHECK(root["results"]["click"]["severity"].text == "heavy");
    CHECK(root["results"]["click"]["tone"].text == "red");
}

TEST_CASE("the four position readings carry their grade and colour in the snapshot")
{
    session::SessionView v;
    auto& r = v.results;
    r.directRatio = core::DirectRatioResult{};
    r.directRatio->measures = {thr::direct_ratio::heavy_below_db - 1.0, false};
    r.directRatio->verdict = core::gradeDirectRatio(r.directRatio->measures);
    r.plosive = core::PlosiveResult{};
    r.plosive->verdict = {core::Severity::Moderate, false, 3, 0};
    r.sibilance = core::SibilanceResult{};
    r.click = core::ClickResult{};
    const auto at = [&v] { return JsonReader(session::snapshotJson(v)).parse()["results"]; };
    auto res = at();
    CHECK(res["directRatio"]["severity"].text == "heavy");
    CHECK(res["directRatio"]["graded"].flag);
    CHECK(res["directRatio"]["tone"].text == "red");
    CHECK(res["plosive"]["tone"].text == "amber");
    CHECK(res["plosive"]["eventsOverModerate"].number == Catch::Approx(3.0));
    CHECK(res["click"]["tone"].text == "green");
    // 齿音比不了、D/R 只有下限且低于优秀的线：不分档，无色
    CHECK_FALSE(res["sibilance"]["graded"].flag);
    CHECK(res["sibilance"]["tone"].text == "none");
    r.directRatio->measures = {thr::direct_ratio::moderate_below_db - 1.0, true};
    r.directRatio->verdict = core::gradeDirectRatio(r.directRatio->measures);
    res = at();
    CHECK_FALSE(res["directRatio"]["graded"].flag);
    CHECK(res["directRatio"]["tone"].text == "none");
    // 四项都不进“最该改”
    r.directRatio->measures = {thr::direct_ratio::heavy_below_db - 1.0, false};
    r.directRatio->verdict = core::gradeDirectRatio(r.directRatio->measures);
    r.plosive->verdict.severity = core::Severity::Heavy;
    r.click->verdict.severity = core::Severity::Heavy;
    CHECK(session::decideAdvice(v, core::MicType::Condenser).fixes.empty());
}

TEST_CASE("the recommended distance follows the mic type and is absent for a headset")
{
    namespace rd = thr::recommended_distance;
    const session::SessionView v;
    const auto of = [&v](core::MicType mic) { return JsonReader(session::snapshotJson(v, mic)).parse(); };
    for (const auto mic : {core::MicType::Condenser, core::MicType::Usb, core::MicType::Unknown})
    {
        const JsonNode d = of(mic)["recommendedDistance"];
        CHECK(d["aroundLowCm"].number == Catch::Approx(rd::condenser_around_cm));
        CHECK(d["aroundHighCm"].number == Catch::Approx(rd::condenser_around_cm));
        CHECK(d["minCm"].number == Catch::Approx(rd::condenser_range_cm[0]));
        CHECK(d["maxCm"].number == Catch::Approx(rd::condenser_range_cm[1]));
    }
    const JsonNode dynamic = of(core::MicType::Dynamic)["recommendedDistance"];
    CHECK(dynamic["aroundLowCm"].number == Catch::Approx(rd::dynamic_range_cm[0]));
    CHECK(dynamic["aroundHighCm"].number == Catch::Approx(rd::dynamic_range_cm[1]));
    CHECK(dynamic["maxCm"].number == Catch::Approx(rd::dynamic_range_cm[1]));
    CHECK(of(core::MicType::Headset)["recommendedDistance"].kind == JsonNode::Kind::Null);
    // 范围本身有序，“约”落在范围里
    CHECK(rd::condenser_range_cm[0] <= rd::condenser_around_cm);
    CHECK(rd::condenser_around_cm <= rd::condenser_range_cm[1]);
    CHECK(rd::dynamic_range_cm[0] < rd::dynamic_range_cm[1]);
}
