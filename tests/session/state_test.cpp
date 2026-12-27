// SPDX-License-Identifier: GPL-3.0-or-later
//
// 工程状态（插件 state）：做满全部步骤后存、读回另一个 Session，快照与证据逐项相同。
// 坏数据、截断、超长长度、不认识的块、比自己新的 abi 与空数据；界面停的那一页（PAGE）的存取与它的例外。
// prepare 之前、一步进行中、连续两次恢复，恢复后采样率不同全部过期，证据 rev 只增不减；按版本号缓存。
// 各步用合成信号直接喂 StepScript（不起线程），产出经测试入口交给 Session，和工作线程做完一步走同一个 complete()。
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <limits>
#include <mutex>
#include <random>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "config/Thresholds.h"
#include "core/level/Synth.h"
#include "core/room/ClapSynth.h"
#include "level/Dsp.h"
#include "core/voice/VoiceSynth.h"
#include "session/MiniJson.h"
#include "session/ProjectState.h"
#include "session/Session.h"
#include "session/Steps.h"

using namespace miciri;
using namespace miciri::testing;
using core::StepId;
using core::StepStatus;
using Bytes = std::vector<std::uint8_t>;

namespace miciri::session
{
// 不起线程，把一步的产出交给 Session：和 startStep 开始一步时一样记下开始前的状态，再走工作线程收尾的 complete()
struct SessionTestAccess
{
    static void complete(Session& s, StepId id, StepOutput out)
    {
        {
            const std::lock_guard<std::mutex> lock(s.state_);
            const auto i = static_cast<std::size_t>(id);
            s.before_ = s.steps_[i];
            s.steps_[i] = StepState{StepStatus::Running, core::RetestReason::None, 0.0};
            s.current_ = id;
            s.changedDuring_ = SectionSet{};
            s.voiceBandwidthChangedDuring_ = false;
            if (id == StepId::Position)
                s.positionChanges_.positionStarted();
        }
        s.complete(id, std::move(out));
    }
    // 一步进行中被工作线程作废
    static void invalidate(Session& s, StepId id, core::RetestReason why)
    {
        {
            const std::lock_guard<std::mutex> lock(s.state_);
            s.before_ = s.steps_[static_cast<std::size_t>(id)];
            s.current_ = id;
        }
        s.invalidate(id, why);
    }
    static void noSignalStop(Session& s, StepId id, core::NoSignalResult ns)
    {
        {
            const std::lock_guard<std::mutex> lock(s.state_);
            auto& step = s.steps_[static_cast<std::size_t>(id)];
            s.before_ = step;
            step = StepState{StepStatus::Running, core::RetestReason::None, 0.0};
            s.current_ = id;
        }
        s.noSignalStop(id, std::move(ns));
    }
};
} // namespace miciri::session

namespace
{
using session::SessionTestAccess;
constexpr double kFs = 48000.0;
// 不带页面：存出来的是 PAGE 之前的格式（没有 PAGE 块）
const std::string kNoPage;

std::vector<double> padded(std::vector<double> x, double seconds, std::uint64_t seed)
{
    const auto n = static_cast<std::size_t>(std::llround(kFs * seconds));
    const auto pad = whiteNoise(n, 1e-4, seed);
    for (std::size_t i = x.size(); i < n; ++i)
        x.push_back(pad[i]);
    x.resize(n);
    return x;
}

// 一步按计划喂完（自动推进），右路是左路的一半；喂完信号还没收完就补底噪
session::StepOutput run(StepId id, const std::vector<double>& x, const session::StepContext& base = {})
{
    session::StepContext ctx = base;
    ctx.sampleRate = kFs;
    ctx.stereo = true;
    auto s = session::makeScript(id, ctx, nullptr);
    auto feed = [&s](const std::vector<double>& v) {
        std::vector<double> right(v.size());
        std::transform(v.begin(), v.end(), right.begin(), [](double a) { return 0.5 * a; });
        for (std::size_t i = 0; i < v.size() && !s->done(); i += 997)
        {
            const std::size_t n = std::min<std::size_t>(997, v.size() - i);
            s->feed(v.data() + i, right.data() + i, n);
        }
    };
    feed(x);
    for (int k = 0; k < 200 && !s->done(); ++k)
        feed(whiteNoise(static_cast<std::size_t>(kFs), 1e-4, 900 + static_cast<std::uint64_t>(k)));
    REQUIRE(s->done());
    auto out = s->finish();
    out.evidence = std::make_shared<session::EvidencePack>(s->evidence(out.results));
    out.evidence->step = id;
    return out;
}

std::vector<double> positionSignal()
{
    ClapTrain c;
    c.fs = kFs;
    c.claps = static_cast<int>(thr::session::soft_claps);
    c.leadSec = 0.4;
    c.gapSec = thr::session::soft_clap_round_s;
    c.direct = 0.3;
    std::vector<double> x = makeClaps(c);
    x.resize(static_cast<std::size_t>(std::llround(thr::session::soft_claps * thr::session::soft_clap_round_s * kFs)));
    const double listSec = thr::session::word_list_rounds * thr::session::word_list_round_s;
    std::vector<double> pops(16, -200.0);
    pops[3] = 10.0;
    pops[9] = 14.0;
    const auto words = padded(wordList(kFs, pops), listSec, 61);
    x.insert(x.end(), words.begin(), words.end());
    std::vector<double> hiss = whiteNoise(static_cast<std::size_t>(8.0 * kFs), 3e-5, 21);
    for (int i = 0; i < 6; ++i)
    {
        addNoiseBurst(hiss, kFs, 0.5 + 1.2 * i, 0.15, 0.05, 100 + static_cast<std::uint64_t>(i));
        addVowel(hiss, kFs, 0.7 + 1.2 * i, 0.3, 140.0, 0.3);
    }
    const auto sib = padded(hiss, listSec, 62);
    x.insert(x.end(), sib.begin(), sib.end());
    std::vector<double> natural = whiteNoise(static_cast<std::size_t>(thr::click::analysis_window_s * kFs), 1e-4, 51);
    for (int i = 0; i < 8; ++i)
        addVowel(natural, kFs, 0.5 + 1.0 * i, 0.3, 130.0 + 10.0 * i, 0.1, 0.03);
    for (int i = 0; i < 5; ++i)
        addTick(natural, kFs, 1.05 + 1.0 * i, 0.05);
    x.insert(x.end(), natural.begin(), natural.end());
    return x;
}

std::vector<double> roomSignal()
{
    ClapTrain c;
    c.fs = kFs;
    c.claps = 8;
    c.gapSec = 2.0;
    return makeClaps(c);
}

std::vector<double> directionSignal()
{
    std::vector<double> x;
    const double take = thr::session::direction_take_s;
    for (int i = 0; i < 6; ++i)
    {
        const auto v = voice(kFs, take, i == 0 ? 0.1 : 0.03, 40 + static_cast<std::uint64_t>(i));
        x.insert(x.end(), v.begin(), v.end());
    }
    return x;
}

// 做满全部步骤：六步各一次，挪过位置后重测位置与增益（有“上次”、距离与 runs 2），再报调过增益（有过期），关掉声道提示
void fillAllSteps(session::Session& s)
{
    s.prepare(kFs, 2);
    SessionTestAccess::complete(s, StepId::Connect,
                                run(StepId::Connect, voice(kFs, thr::no_signal::low_flat_window_s + 0.5, 0.1, 5)));
    SessionTestAccess::complete(s, StepId::Gain,
                                run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6), s.context()));
    SessionTestAccess::complete(
        s, StepId::Quiet,
        run(StepId::Quiet, whiteNoise(static_cast<std::size_t>(thr::session::quiet_s * kFs), 1e-4, 7), s.context()));
    SessionTestAccess::complete(s, StepId::Room, run(StepId::Room, roomSignal(), s.context()));
    SessionTestAccess::complete(s, StepId::Position, run(StepId::Position, positionSignal(), s.context()));
    SessionTestAccess::complete(s, StepId::Direction, run(StepId::Direction, directionSignal(), s.context()));
    s.reportChange(core::ChangeKind::Position);
    SessionTestAccess::complete(s, StepId::Gain,
                                run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.05, 8), s.context()));
    SessionTestAccess::complete(s, StepId::Position, run(StepId::Position, positionSignal(), s.context()));
    s.reportChange(core::ChangeKind::Gain);
    s.dismissChannelPrompt();
}

// 快照里 live 不存、restored 只在恢复的那一边为真：比较时把这两项拿掉，其余逐字节相同
std::string comparable(const session::Session& s, core::MicType mic)
{
    auto v = s.view();
    v.live = session::Live{};
    v.restored = false;
    return session::snapshotJson(v, mic);
}

void sameEvidence(const session::Session& a, const session::Session& b)
{
    for (std::size_t i = 0; i < session::kStepCount; ++i)
    {
        const auto pa = a.evidence(static_cast<StepId>(i));
        const auto pb = b.evidence(static_cast<StepId>(i));
        REQUIRE((pa == nullptr) == (pb == nullptr));
        if (pa)
            CHECK(session::evidenceJson(*pa) == session::evidenceJson(*pb));
    }
}

const Bytes& fullState()
{
    static const Bytes bytes = [] {
        session::Session s;
        fillAllSteps(s);
        auto saved = s.save();
        saved.mic = core::MicType::Condenser;
        return session::state::encode(saved);
    }();
    return bytes;
}

// 一份很小的状态：增益与位置各一次，证据包截短，逐位翻转、逐个长度截断时跑得完
Bytes smallState()
{
    session::Session s;
    s.prepare(kFs, 1);
    auto gain = run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6));
    gain.evidence->min.resize(4);
    gain.evidence->max.resize(4);
    SessionTestAccess::complete(s, StepId::Gain, std::move(gain));
    auto saved = s.save();
    session::EvidencePack p;
    p.rev = 1;
    p.durationSec = 1.0;
    p.hopSec = 0.5;
    p.min = {-3, -1};
    p.max = {4, 2};
    p.events = {{session::EvidenceEventKind::Plosive, 0.2, 0.1, 9.0}};
    saved.evidence[static_cast<std::size_t>(StepId::Position)] = std::make_shared<session::EvidencePack>(p);
    saved.stale[static_cast<std::size_t>(session::Section::Gain)] = true;
    return session::state::encode(saved);
}

void put32(Bytes& b, std::size_t at, std::uint32_t v)
{
    for (int i = 0; i < 4; ++i)
        b[at + static_cast<std::size_t>(i)] = static_cast<std::uint8_t>(v >> (8 * i));
}

std::uint32_t get32(const Bytes& b, std::size_t at)
{
    std::uint32_t v = 0;
    for (int i = 0; i < 4; ++i)
        v |= static_cast<std::uint32_t>(b[at + static_cast<std::size_t>(i)]) << (8 * i);
    return v;
}

// 不压缩的一份里有几块
std::size_t chunksIn(const Bytes& b)
{
    std::size_t n = 0;
    for (std::size_t at = 16; at + 8 <= b.size(); ++n)
        at += 8 + get32(b, at + 4);
    return n;
}

Bytes withChunk(Bytes state, const char (&id)[5], const Bytes& data)
{
    state.insert(state.end(), id, id + 4);
    const std::size_t at = state.size();
    state.resize(at + 4);
    put32(state, at, static_cast<std::uint32_t>(data.size()));
    state.insert(state.end(), data.begin(), data.end());
    put32(state, 12, static_cast<std::uint32_t>(state.size() - 16)); // 头里块的总长
    return state;
}

// 在末尾追加 n 个字节的小端整数（有符号的按补码）、一个 f64
void appendLe(Bytes& b, std::uint64_t v, int n)
{
    for (int i = 0; i < n; ++i)
        b.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

void appendF64(Bytes& b, double v)
{
    std::uint64_t bits = 0;
    std::memcpy(&bits, &v, sizeof bits);
    appendLe(b, bits, 8);
}

bool blank(const session::Session& s)
{
    const auto v = s.view();
    const bool noRuns = std::all_of(v.runs.begin(), v.runs.end(), [](auto r) { return r == 0; });
    return noRuns && !v.results.gain && !v.results.noSignal && !v.restored;
}

std::uint64_t revOf(const session::Session& s, StepId id)
{
    return s.view().evidenceRev[static_cast<std::size_t>(id)];
}
} // namespace

TEST_CASE("a no-signal stop keeps earlier results and flips the connect diagnosis")
{
    session::Session s;
    s.prepare(kFs, 2);
    SessionTestAccess::complete(s, StepId::Connect,
                                run(StepId::Connect, voice(kFs, thr::no_signal::low_flat_window_s + 0.5, 0.1, 5)));
    for (double level : {0.05, 0.1})
        SessionTestAccess::complete(s, StepId::Gain,
                                    run(StepId::Gain, voice(kFs, thr::session::gain_s, level, 6), s.context()));
    const auto before = s.view();
    REQUIRE(before.results.gain);
    REQUIRE(before.previous.gain);
    const auto evidence = s.evidence(StepId::Gain);
    const std::vector<double> zeros(static_cast<std::size_t>(kFs * thr::no_signal::strict_zero_window_s));
    for (auto id : {StepId::Gain, StepId::Quiet})
    {
        SessionTestAccess::noSignalStop(s, id, core::analyseNoSignal(zeros, kFs, {s.context().signalSeenBefore}));
        const auto v = s.view();
        CHECK(v.steps[static_cast<std::size_t>(StepId::Gain)].status == StepStatus::Done);
        CHECK(v.steps[static_cast<std::size_t>(StepId::Quiet)].status == StepStatus::Idle);
        CHECK_FALSE(v.results.noise);
        CHECK(v.runs == before.runs);
        CHECK(v.evidenceRev == before.evidenceRev);
        CHECK(v.doneAtMs == before.doneAtMs);
        CHECK(s.evidence(StepId::Gain) == evidence);
        REQUIRE(v.results.noSignal);
        CHECK(v.results.noSignal->verdict.state == core::SignalState::AllZeroAfterSignal);
        auto expected = v;
        expected.results.gain = before.results.gain;
        expected.previous.gain = before.previous.gain;
        const auto json = session::snapshotJson(v);
        CHECK(json == session::snapshotJson(expected));
        const auto j = JsonReader(json).parse();
        CHECK(j["connect"]["signalState"].text == "all-zero-after-signal");
        CHECK(j["connect"]["allZero"].flag);
        REQUIRE_FALSE(j["fixes"].items.empty());
        CHECK(j["fixes"].items.front().text == "no-signal");
    }
    session::Session restored;
    restored.restore(s.save());
    CHECK(comparable(restored, core::MicType::Dynamic) == comparable(s, core::MicType::Dynamic));
    sameEvidence(s, restored);
}

TEST_CASE("a connect check that heard almost nothing is a no-signal diagnosis, and reads back as it was")
{
    session::Session s;
    s.prepare(kFs, 1);
    const auto connect = [&](const std::vector<double>& x) {
        SessionTestAccess::complete(s, StepId::Connect, run(StepId::Connect, x, s.context()));
        return JsonReader(session::snapshotJson(s.view())).parse();
    };
    const auto dead =
        whiteNoise(static_cast<std::size_t>((thr::no_signal::low_flat_window_s + 0.5) * kFs), fromDb(-90.0), 5);
    const auto check = [](const JsonNode& j) {
        CHECK(j["connect"]["signalState"].text == "near-silence");
        CHECK_FALSE(j["connect"]["allZero"].flag);
        CHECK(j["results"]["noSignal"]["tone"].text == "red");
        REQUIRE_FALSE(j["fixes"].items.empty());
        CHECK(j["fixes"].items.front().text == "no-signal");
    };
    check(connect(dead));
    CHECK_FALSE(s.context().signalSeenBefore);

    session::Session restored;
    restored.restore(s.save());
    CHECK(comparable(restored, core::MicType::Dynamic) == comparable(s, core::MicType::Dynamic));
    check(JsonReader(session::snapshotJson(restored.view())).parse());

    // 听到过信号之后再测，仍是几乎没有声音，不说成信号断了；以前听到过的记录留着
    connect(voice(kFs, thr::no_signal::low_flat_window_s + 0.5, 0.1, 5));
    CHECK(s.context().signalSeenBefore);
    check(connect(dead));
    CHECK(s.context().signalSeenBefore);
}

TEST_CASE("a state with every step done reads back into a new session with the same snapshot and evidence")
{
    session::Session a;
    fillAllSteps(a);
    const auto v = a.view();
    // 做满的这一份真的什么都有：上次、距离、方向分析、过期、两次的步骤、做完的时刻、证据事件
    REQUIRE(v.previous.gain);
    REQUIRE(v.previous.plosive);
    REQUIRE(v.results.distance);
    REQUIRE(v.results.channels);
    REQUIRE(v.results.bandwidth);
    REQUIRE(v.direction);
    REQUIRE(v.stale[static_cast<std::size_t>(session::Section::Gain)]);
    REQUIRE(v.runs[static_cast<std::size_t>(StepId::Position)] == 2);
    for (std::size_t i = 0; i < session::kStepCount; ++i)
        REQUIRE(v.doneAtMs[i] > 0);
    REQUIRE_FALSE(a.evidence(StepId::Position)->events.empty());

    auto saved = a.save();
    saved.mic = core::MicType::Dynamic;
    const Bytes bytes = session::state::encode(saved);
    std::cout << "full state: " << bytes.size() << " bytes uncompressed\n";

    session::SavedState back;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), back) == session::state::Read::Loaded);
    CHECK(back.mic == core::MicType::Dynamic);
    CHECK(back.sampleRate == kFs);
    CHECK(back.channels == 2);
    CHECK(back.sincePosition.gain);
    CHECK(back.betweenPositions.gain == saved.betweenPositions.gain);
    CHECK(back.context.speechLevelDbfsA == saved.context.speechLevelDbfsA);
    CHECK(back.context.noiseFloorRms == saved.context.noiseFloorRms);
    CHECK(back.context.channel == saved.context.channel);
    CHECK(back.context.signalSeenBefore == saved.context.signalSeenBefore);
    CHECK(back.channelPromptDismissed);
    CHECK(back.unknown.empty());
    // 喷麦、齿音的最响一次（块尾追加的字段）是测出来的值，原样读回
    REQUIRE(v.results.plosive);
    REQUIRE(v.results.sibilance);
    REQUIRE(v.results.plosive->measures.events > 0);
    REQUIRE(v.results.sibilance->measures.events > 0);
    CHECK(back.results.plosive->measures.loudestDbfs == v.results.plosive->measures.loudestDbfs);
    CHECK(back.results.sibilance->measures.loudestDbfs == v.results.sibilance->measures.loudestDbfs);
    CHECK(back.previous.plosive->measures.loudestDbfs == v.previous.plosive->measures.loudestDbfs);
    CHECK(std::isfinite(v.results.plosive->measures.loudestDbfs));
    CHECK(v.results.sibilance->measures.loudestDbfs < 0.0);

    session::Session b;
    b.restore(back);
    CHECK(comparable(b, core::MicType::Dynamic) == comparable(a, core::MicType::Dynamic));
    sameEvidence(a, b);
    CHECK(b.view().restored);
    const auto ca = a.context(), cb = b.context();
    CHECK(ca.speechLevelDbfsA == cb.speechLevelDbfsA);
    CHECK(ca.noiseFloorRms == cb.noiseFloorRms);
    // 写回去也是同样的字节
    auto again = b.save();
    again.mic = core::MicType::Dynamic;
    CHECK(session::state::encode(again) == bytes);

    // 接通观察是界面在没有信号时自己开的：做完它，结果仍是读回来的那一份
    b.prepare(kFs, 2);
    SessionTestAccess::complete(b, StepId::Connect,
                                run(StepId::Connect, voice(kFs, thr::no_signal::low_flat_window_s + 0.5, 0.1, 9)));
    CHECK(b.view().restored);
    // 恢复之后的改动记录照常工作：再测一次位置，这一次与上一次之间就是存下的“上次位置步以来调过增益”
    SessionTestAccess::complete(b, StepId::Position, run(StepId::Position, positionSignal(), b.context()));
    const auto after = b.save();
    CHECK(after.betweenPositions.gain);
    CHECK_FALSE(after.sincePosition.gain);
    CHECK_FALSE(b.view().restored);
}

namespace
{
session::StepOutput bandwidthOutput(core::BandwidthSource source, core::BandwidthState state, double hz = 0.0)
{
    session::StepOutput out;
    auto& r = out.results.bandwidth.emplace();
    r.verdict = {state, source};
    r.measures.cutoffHz = hz;
    return out;
}
} // namespace

TEST_CASE("the speech bandwidth snapshot follows the distance take", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    session::Session s;
    s.prepare(kFs, 1);
    const auto snapshot = [&s] { return JsonReader(session::snapshotJson(s.view())).parse(); };
    const auto sentence = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Lacking);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(snapshot()["speechBandwidth"].kind == JsonNode::Kind::Null);

    auto speech = bandwidthOutput(BandwidthSource::Speech, BandwidthState::Unknown);
    speech.results.bandwidth->voice.emplace();
    speech.results.bandwidth->lowCut = {core::LowCutState::LowCut, core::LowCutReason::Path, 311.0, 120.0};
    SessionTestAccess::complete(s, StepId::Position, speech);
    const auto fresh = snapshot();
    const auto& bw = fresh["speechBandwidth"];
    CHECK(bw.keys() == fresh["connect"]["bandwidth"].keys());
    CHECK(bw["source"].text == "speech");
    CHECK(bw["state"].text == "unknown");
    CHECK(bw["lowCutState"].text == "lowcut");
    CHECK(bw["lowCutReason"].text == "path");
    CHECK(bw["lowCutHz"].number == 311.0);
    CHECK_FALSE(bw["stale"].flag);
    CHECK(fresh["results"]["bandwidth"]["source"].text == "sentence");

    s.reportChange(core::ChangeKind::Position);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    const auto expired = snapshot();
    const auto& stale = expired["speechBandwidth"];
    CHECK(stale["stale"].flag);
    CHECK(stale["lowCutState"].text == "unknown");
    CHECK(stale["lowCutReason"].text == "none");
    CHECK(stale["lowCutHz"].kind == JsonNode::Kind::Null);
    CHECK(stale["f0Hz"].kind == JsonNode::Kind::Null);
    CHECK_FALSE(expired["results"]["bandwidth"]["stale"].flag);
}

TEST_CASE("有声的结论优先于安静底噪，底噪正常不能判人声正常", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    session::Session s;
    SessionTestAccess::complete(s, StepId::Quiet, bandwidthOutput(BandwidthSource::Noise, BandwidthState::Ok));
    REQUIRE(s.view().results.bandwidth);
    CHECK(s.view().results.bandwidth->verdict.state == BandwidthState::Unknown);
    SessionTestAccess::complete(s, StepId::Quiet,
                                bandwidthOutput(BandwidthSource::Noise, BandwidthState::Cutoff, 8000.0));
    CHECK(s.view().results.bandwidth->verdict.state == BandwidthState::Cutoff);
    SessionTestAccess::complete(s, StepId::Position, bandwidthOutput(BandwidthSource::Speech, BandwidthState::Ok));
    CHECK(s.view().results.bandwidth->verdict.state == BandwidthState::Ok);
    CHECK(s.view().results.bandwidth->verdict.source == BandwidthSource::Speech);

    // 人声 10–15 kHz 的高频异常（Cutoff）同样会被带宽区段选中，并保留人声来源与新读数。
    auto voiceCutoff = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Cutoff);
    voiceCutoff.results.bandwidth->verdict.cause = core::VoiceBandwidthCause::Path;
    auto& vm = voiceCutoff.results.bandwidth->voice.emplace();
    vm.cutoffHz = 12300.0;
    vm.lackingFromHz = 12300.0;
    vm.spectrumSpeechDb.fill(-32.0);
    vm.spectrumSpeechDb.back() = std::numeric_limits<double>::quiet_NaN();
    vm.spectrumNoiseDb.fill(-74.0);
    vm.spectrumNoiseDb.back() = std::numeric_limits<double>::quiet_NaN();
    vm.spectrumTone.fill(core::SpectrumTone::Ok);
    vm.spectrumTone[28] = core::SpectrumTone::Missing;
    vm.spectrumTone.back() = core::SpectrumTone::None;
    SessionTestAccess::complete(s, StepId::Connect, voiceCutoff);
    REQUIRE(s.view().results.bandwidth);
    CHECK(s.view().results.bandwidth->verdict.state == BandwidthState::Cutoff);
    CHECK(s.view().results.bandwidth->verdict.source == BandwidthSource::Sentence);
    CHECK(s.view().results.bandwidth->verdict.cause == core::VoiceBandwidthCause::Path);
    CHECK(s.view().results.bandwidth->measures.cutoffHz == 0.0); // 人声 Cutoff 不带出底噪截止频率
    REQUIRE(s.view().results.bandwidth->voice);
    CHECK(s.view().results.bandwidth->voice->cutoffHz == 12300.0);
    CHECK(s.view().results.bandwidth->voice->lackingFromHz == 12300.0);

    // 保存并读回：新读数（含 NaN 频段与色调）完整还原。
    const Bytes savedBytes = session::state::encode(s.save());
    session::SavedState decoded;
    REQUIRE(session::state::decode(savedBytes.data(), savedBytes.size(), decoded) == session::state::Read::Loaded);
    session::Session restored;
    restored.restore(decoded);
    const auto& rb = restored.view().results.bandwidth;
    REQUIRE((rb && rb->voice));
    CHECK(rb->verdict.state == BandwidthState::Cutoff);
    CHECK(rb->verdict.source == BandwidthSource::Sentence);
    CHECK(rb->measures.cutoffHz == 0.0);
    CHECK(rb->voice->cutoffHz == 12300.0);
    CHECK(rb->voice->lackingFromHz == 12300.0);
    CHECK(rb->voice->spectrumSpeechDb[0] == -32.0);
    CHECK(std::isnan(rb->voice->spectrumSpeechDb.back()));
    CHECK(rb->voice->spectrumNoiseDb[0] == -74.0);
    CHECK(std::isnan(rb->voice->spectrumNoiseDb.back()));
    CHECK(rb->voice->spectrumTone[28] == core::SpectrumTone::Missing);
    CHECK(rb->voice->spectrumTone.back() == core::SpectrumTone::None);

    // 对照：人声 Lacking 加未过期的底噪 Cutoff 时，仍保留底噪截止频率并把未知原因补成 Path。
    SessionTestAccess::complete(s, StepId::Connect,
                                bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Lacking));
    REQUIRE(s.view().results.bandwidth);
    CHECK(s.view().results.bandwidth->verdict.state == BandwidthState::Lacking);
    CHECK(s.view().results.bandwidth->verdict.source == BandwidthSource::Sentence);
    CHECK(s.view().results.bandwidth->verdict.cause == core::VoiceBandwidthCause::Path);
    CHECK(s.view().results.bandwidth->measures.cutoffHz == 8000.0);
}

TEST_CASE("不含末尾频谱扩展的旧人声带宽块可正常读回，新字段取默认值", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    using core::VoiceBandwidthCause;
    using core::VoiceBandwidthUnknown;
    constexpr auto bw = static_cast<std::uint8_t>(session::Section::Bandwidth);
    auto appendVoiceOld = [](Bytes& d, VoiceBandwidthCause cause, double hfRatio, int sibFrames) {
        d.push_back(static_cast<std::uint8_t>(cause));
        d.push_back(static_cast<std::uint8_t>(VoiceBandwidthUnknown::None));
        d.push_back(1); // hasVoice
        d.push_back(0x1F); // 5 项有限掩码
        appendF64(d, hfRatio);
        appendF64(d, 40.0);
        appendF64(d, 10.0);
        appendF64(d, -5.0);
        appendF64(d, 30.0);
        appendLe(d, static_cast<std::uint32_t>(sibFrames), 4);
        appendLe(d, 100u, 4);
        appendLe(d, 40u, 4);
    };
    // 手写带旧人声块尾（无 30 段频谱扩展）的 RSLT 块
    Bytes block{0, bw, 0, 0, 0};
    appendF64(block, 0.0);
    appendF64(block, 0.0);
    for (std::size_t i = 0; i < core::kBandwidthCurveBands; ++i)
        appendF64(block, -300.0);
    block.push_back(static_cast<std::uint8_t>(BandwidthState::Lacking));
    block.push_back(static_cast<std::uint8_t>(BandwidthSource::Sentence));
    block.push_back(0); // legacyQuiet
    appendVoiceOld(block, VoiceBandwidthCause::Mic, -39.5, 24);
    block.push_back(1); // sentenceLatest
    block.push_back(1); // sentence present
    block.push_back(0); // stale
    block.push_back(static_cast<std::uint8_t>(BandwidthState::Lacking));
    appendVoiceOld(block, VoiceBandwidthCause::Mic, -39.5, 24);
    block.push_back(0); // speech absent
    block.push_back(0); // noise absent

    const Bytes bytes = withChunk(session::state::encode({}), "RSLT", block);
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    session::Session reopened;
    reopened.restore(saved);
    const auto& r = reopened.view().results.bandwidth;
    REQUIRE((r && r->voice));
    CHECK(r->verdict.state == BandwidthState::Lacking);
    CHECK(r->verdict.cause == VoiceBandwidthCause::Mic);
    CHECK(r->voice->hfRatioDb == -39.5);
    CHECK(r->voice->sibilantFrames == 24);
    CHECK(r->voice->cutoffHz == 0.0);
    CHECK(r->voice->lackingFromHz == 0.0);
    CHECK(std::isnan(r->voice->spectrumSpeechDb[0]));
    CHECK(std::isnan(r->voice->spectrumNoiseDb[0]));
    CHECK(r->voice->spectrumTone[0] == core::SpectrumTone::None);
    CHECK(r->lowCut.state == core::LowCutState::Unknown);
    CHECK(r->lowCut.reason == core::LowCutReason::None);
    CHECK(r->lowCut.lowCutHz == 0.0);
    CHECK(r->lowCut.f0Hz == 0.0);

    // 旧格式也可能已经带有频谱扩展，末尾仍没有低频读数。
    for (int take = 0; take < 2; ++take)
    {
        appendF64(block, 12000.0);
        appendF64(block, 12000.0);
        for (int spectrum = 0; spectrum < 2; ++spectrum)
        {
            appendLe(block, 0u, 4);
            for (std::size_t i = 0; i < core::kVoiceSpectrumBands; ++i)
                appendF64(block, 0.0);
        }
        block.insert(block.end(), core::kVoiceSpectrumBands, static_cast<std::uint8_t>(core::SpectrumTone::Missing));
    }
    const Bytes withSpectrum = withChunk(session::state::encode({}), "RSLT", block);
    REQUIRE(session::state::decode(withSpectrum.data(), withSpectrum.size(), saved) == session::state::Read::Loaded);
    reopened.restore(saved);
    const auto spectrumResult = reopened.view().results.bandwidth;
    REQUIRE((spectrumResult && spectrumResult->voice));
    CHECK(spectrumResult->voice->cutoffHz == 12000.0);
    CHECK(spectrumResult->voice->spectrumTone[0] == core::SpectrumTone::Missing);
    CHECK(spectrumResult->lowCut.state == core::LowCutState::Unknown);
    CHECK(spectrumResult->lowCut.reason == core::LowCutReason::None);
}

TEST_CASE("人声偏暗提示随区段、独立测量和上次结果读回", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    session::Session s;
    auto sentence = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Ok);
    sentence.results.bandwidth->voice.emplace().hfRatioDb = -22.0;
    auto speech = bandwidthOutput(BandwidthSource::Speech, BandwidthState::Ok);
    speech.results.bandwidth->voice.emplace().hfRatioDb = -29.0;
    speech.results.bandwidth->verdict.dark = true;
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    SessionTestAccess::complete(s, StepId::Position, speech);
    SessionTestAccess::complete(s, StepId::Position, speech);
    const auto bytes = session::state::encode(s.save());
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    REQUIRE(saved.results.bandwidth);
    CHECK(saved.results.bandwidth->verdict.dark);
    session::Session reopened;
    reopened.restore(saved);
    const auto snapshot = JsonReader(session::snapshotJson(reopened.view())).parse();
    CHECK(snapshot["results"]["bandwidth"]["dark"].flag);
    CHECK(snapshot["speechBandwidth"]["dark"].flag);
    CHECK_FALSE(snapshot["connect"]["bandwidth"]["dark"].flag);
    CHECK(snapshot["previous"]["bandwidth"]["dark"].flag);
}

TEST_CASE("偏暗扩展之前的正常人声结果读回时没有偏暗提示", "[bandwidth-merge]")
{
    session::SavedState original;
    auto& previous = original.previous.bandwidth.emplace();
    previous.verdict.state = core::BandwidthState::Ok;
    previous.verdict.source = core::BandwidthSource::Sentence;
    previous.voice.emplace().hfRatioDb = -29.0;
    previous.verdict.dark = true;
    auto bytes = session::state::encode(original);
    // 这份工程只有一个 RSLT，位于末尾。移除最后一字节并修正块长与总长。
    std::size_t last = 16;
    while (last + 8 + get32(bytes, last + 4) < bytes.size())
        last += 8 + get32(bytes, last + 4);
    REQUIRE(std::string(bytes.begin() + last, bytes.begin() + last + 4) == "RSLT");
    REQUIRE(bytes.back() == 1);
    put32(bytes, last + 4, get32(bytes, last + 4) - 1);
    bytes.pop_back();
    put32(bytes, 12, static_cast<std::uint32_t>(bytes.size() - 16));
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    REQUIRE(saved.previous.bandwidth);
    CHECK(saved.previous.bandwidth->verdict.state == core::BandwidthState::Ok);
    CHECK_FALSE(saved.previous.bandwidth->verdict.dark);
}

TEST_CASE("偏暗扩展拒绝高频不是正常却带偏暗标记的工程字节", "[bandwidth-merge]")
{
    session::SavedState original;
    auto& previous = original.previous.bandwidth.emplace();
    previous.verdict.state = core::BandwidthState::Lacking;
    previous.verdict.source = core::BandwidthSource::Sentence;
    previous.voice.emplace().hfRatioDb = -36.0;
    auto bytes = session::state::encode(original);
    // 正例对照：原样读回，末字节就是这份结果的偏暗标记，写的是 0
    session::SavedState read;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), read) == session::state::Read::Loaded);
    REQUIRE(bytes.back() == 0);
    bytes.back() = 1;
    CHECK(session::state::decode(bytes.data(), bytes.size(), read) == session::state::Read::Blank);
}

TEST_CASE("低频扩展拒绝结论、理由或截止频率不一致的工程字节", "[bandwidth-merge]")
{
    using core::LowCutReason;
    using core::LowCutState;
    session::SavedState original;
    auto& result = original.previous.bandwidth.emplace();
    result.lowCut = {LowCutState::LowCut, LowCutReason::Path, 311.0, 120.0};
    const auto bytes = session::state::encode(original);
    session::SavedState read;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), read) == session::state::Read::Loaded);

    // 替换上次带宽结果的 18 字节低频扩展，保留其后的偏暗标记。
    const auto rewrite = [&bytes](const core::VoiceLowCut& low) {
        auto out = bytes;
        out.resize(out.size() - 19);
        out.push_back(static_cast<std::uint8_t>(low.state));
        out.push_back(static_cast<std::uint8_t>(low.reason));
        appendF64(out, low.lowCutHz);
        appendF64(out, low.f0Hz);
        out.push_back(bytes.back());
        return out;
    };
    // 正例对照：同样的手法写回自洽的值照常读回，证明替换的确实是低频字段
    const core::VoiceLowCut valid[] = {
        {LowCutState::LowCut, LowCutReason::Voice, 287.5, 118.0},
        {LowCutState::Ok, LowCutReason::None, 0.0, 121.0},
        {LowCutState::Unknown, LowCutReason::SampleRate, 0.0, 0.0},
    };
    for (const auto& low : valid)
    {
        CAPTURE(core::toString(low.state), core::toString(low.reason), low.lowCutHz);
        const auto good = rewrite(low);
        session::SavedState back;
        REQUIRE(session::state::decode(good.data(), good.size(), back) == session::state::Read::Loaded);
        REQUIRE(back.previous.bandwidth);
        const auto& got = back.previous.bandwidth->lowCut;
        CHECK(got.state == low.state);
        CHECK(got.reason == low.reason);
        CHECK(got.lowCutHz == low.lowCutHz);
        CHECK(got.f0Hz == low.f0Hz);
    }
    const core::VoiceLowCut invalid[] = {
        {LowCutState::LowCut, LowCutReason::None, 311.0, 120.0}, {LowCutState::LowCut, LowCutReason::Path, 0.0, 120.0},
        {LowCutState::Ok, LowCutReason::Path, 0.0, 120.0},       {LowCutState::Ok, LowCutReason::NoPause, 0.0, 0.0},
        {LowCutState::Unknown, LowCutReason::Voice, 0.0, 120.0},
    };
    for (const auto& low : invalid)
    {
        CAPTURE(core::toString(low.state), core::toString(low.reason), low.lowCutHz);
        const auto bad = rewrite(low);
        CHECK(session::state::decode(bad.data(), bad.size(), read) == session::state::Read::Blank);
    }
}

TEST_CASE("低频缺失独立于高频结果并随工程读回", "[bandwidth-merge]")
{
    session::Session s;
    s.prepare(kFs, 1);
    auto sentence = bandwidthOutput(core::BandwidthSource::Sentence, core::BandwidthState::Lacking);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    auto lowOnly = bandwidthOutput(core::BandwidthSource::Sentence, core::BandwidthState::Unknown);
    lowOnly.results.bandwidth->voice.emplace();
    lowOnly.results.bandwidth->lowCut = {core::LowCutState::LowCut, core::LowCutReason::Path, 311.0, 120.0};
    SessionTestAccess::complete(s, StepId::Connect, lowOnly);
    auto view = s.view();
    REQUIRE(view.results.bandwidth);
    CHECK(view.results.bandwidth->verdict.state == core::BandwidthState::Lacking);
    CHECK(view.results.bandwidth->lowCut.state == core::LowCutState::LowCut);

    const auto bytes = session::state::encode(s.save());
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    session::Session reopened;
    reopened.restore(saved);
    view = reopened.view();
    REQUIRE(view.results.bandwidth);
    const auto& lowCut = view.results.bandwidth->lowCut;
    CHECK(lowCut.state == core::LowCutState::LowCut);
    CHECK(lowCut.reason == core::LowCutReason::Path);
    CHECK(lowCut.lowCutHz == 311.0);
    CHECK(lowCut.f0Hz == 120.0);
    CHECK(view.sentenceBandwidth.result->lowCut.lowCutHz == 311.0);
    reopened.reportChange(core::ChangeKind::Position);
    view = reopened.view();
    CHECK(view.results.bandwidth->lowCut.state == core::LowCutState::Unknown);
    REQUIRE(view.sentenceBandwidth.result);
    CHECK(view.sentenceBandwidth.result->lowCut.state == core::LowCutState::Unknown);
    CHECK(view.sentenceBandwidth.result->lowCut.reason == core::LowCutReason::None);
    CHECK(view.sentenceBandwidth.result->lowCut.lowCutHz == 0.0);
    CHECK(view.sentenceBandwidth.result->lowCut.f0Hz == 0.0);
    lowOnly.results.bandwidth->lowCut = {core::LowCutState::Ok, core::LowCutReason::None, 0.0, 121.0};
    SessionTestAccess::complete(reopened, StepId::Connect, lowOnly);
    view = reopened.view();
    CHECK(view.results.bandwidth->verdict.state == core::BandwidthState::Lacking);
    CHECK(view.stale[static_cast<std::size_t>(session::Section::Bandwidth)]);
    CHECK(view.results.bandwidth->lowCut.state == core::LowCutState::Ok);
    CHECK(view.results.bandwidth->lowCut.f0Hz == 121.0);
}

TEST_CASE("低频判断不了时保留前面的低频结论，也不通知宿主", "[bandwidth-merge]")
{
    using core::LowCutReason;
    using core::LowCutState;
    session::Session s;
    s.prepare(kFs, 1);
    int edits = 0;
    s.setEditListener([&] { ++edits; });
    const auto lowCutOf = [&s] { return s.view().results.bandwidth->lowCut; };
    auto connect = bandwidthOutput(core::BandwidthSource::Sentence, core::BandwidthState::Unknown);
    connect.results.bandwidth->voice.emplace();

    // 只有缺测理由：不算工程改动
    connect.results.bandwidth->lowCut = {LowCutState::Unknown, LowCutReason::NoPause, 0.0, 0.0};
    SessionTestAccess::complete(s, StepId::Connect, connect);
    CHECK(edits == 0);
    CHECK(lowCutOf().reason == LowCutReason::NoPause);

    connect.results.bandwidth->lowCut = {LowCutState::LowCut, LowCutReason::Path, 305.0, 118.0};
    SessionTestAccess::complete(s, StepId::Connect, connect);
    CHECK(edits == 1);
    // 高频测不出、低频也判断不了的一遍：前面的低频缺失还在，也不通知
    connect.results.bandwidth->lowCut = {LowCutState::Unknown, LowCutReason::HighF0, 0.0, 240.0};
    SessionTestAccess::complete(s, StepId::Connect, connect);
    CHECK(edits == 1);
    CHECK(lowCutOf().state == LowCutState::LowCut);
    CHECK(lowCutOf().lowCutHz == 305.0);

    // 高频有结论的一遍替换了例句，但低频判断不了：低频缺失仍保留
    auto lacking = bandwidthOutput(core::BandwidthSource::Sentence, core::BandwidthState::Lacking);
    lacking.results.bandwidth->lowCut = {LowCutState::Unknown, LowCutReason::NoPause, 0.0, 0.0};
    SessionTestAccess::complete(s, StepId::Connect, lacking);
    CHECK(lowCutOf().state == LowCutState::LowCut);

    // 后做的朗读判断不了，不压过例句里的结论；朗读给出结论时取最近的结论
    auto speech = bandwidthOutput(core::BandwidthSource::Speech, core::BandwidthState::Unknown);
    speech.results.bandwidth->lowCut = {LowCutState::Unknown, LowCutReason::NoiseMasked, 0.0, 0.0};
    SessionTestAccess::complete(s, StepId::Position, speech);
    CHECK(lowCutOf().state == LowCutState::LowCut);
    speech.results.bandwidth->lowCut = {LowCutState::Ok, LowCutReason::None, 0.0, 119.0};
    SessionTestAccess::complete(s, StepId::Position, speech);
    CHECK(lowCutOf().state == LowCutState::Ok);
}

TEST_CASE("例句和朗读取最近的人声结论，安静断崖可独立回退", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    using core::VoiceBandwidthCause;
    using core::VoiceBandwidthUnknown;
    const auto bw = static_cast<std::size_t>(session::Section::Bandwidth);
    session::Session s;
    s.prepare(kFs, 2);
    auto noise = bandwidthOutput(BandwidthSource::Noise, BandwidthState::Cutoff, 8000.0);
    auto sentence = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Lacking);
    sentence.results.bandwidth->voice.emplace().hfRatioDb = -40.0;
    auto speech = bandwidthOutput(BandwidthSource::Speech, BandwidthState::Ok);
    auto unknown = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Unknown);
    unknown.results.bandwidth->verdict.unknownReason = VoiceBandwidthUnknown::LowLevel;
    auto verdict = [&s] { return s.view().results.bandwidth->verdict; };

    SessionTestAccess::complete(s, StepId::Quiet, noise);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(verdict().cause == VoiceBandwidthCause::Path);
    CHECK(s.view().results.bandwidth->measures.cutoffHz == 8000.0);
    SessionTestAccess::complete(s, StepId::Position, speech);
    CHECK(verdict().source == BandwidthSource::Speech);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(verdict().source == BandwidthSource::Sentence);
    SessionTestAccess::complete(s, StepId::Connect, unknown);
    CHECK(verdict().state == BandwidthState::Lacking);
    CHECK(s.view().sentenceBandwidth.result->verdict.unknownReason == VoiceBandwidthUnknown::LowLevel);

    // 重开仍知道哪份人声更新，也能独立使底噪过期。
    const Bytes bytes = session::state::encode(s.save());
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    s.restore(saved);
    CHECK(verdict().source == BandwidthSource::Sentence);
    CHECK(s.view().results.bandwidth->voice->hfRatioDb == -40.0);
    CHECK(std::isnan(s.view().results.bandwidth->voice->midOverNoiseDb));
    s.reportChange(core::ChangeKind::Gain);
    CHECK_FALSE(s.view().stale[bw]);
    CHECK(verdict().cause == VoiceBandwidthCause::Unknown);
    CHECK(s.view().results.bandwidth->measures.cutoffHz == 0.0);

    s.reportChange(core::ChangeKind::Position);
    CHECK(s.view().stale[bw]);
    CHECK(verdict().source == BandwidthSource::Sentence);
    SessionTestAccess::complete(s, StepId::Quiet, noise);
    CHECK_FALSE(s.view().stale[bw]);
    CHECK(verdict().state == BandwidthState::Cutoff);
    s.reportChange(core::ChangeKind::Gain);
    CHECK(s.view().stale[bw]);
    CHECK(verdict().source == BandwidthSource::Sentence);
    SessionTestAccess::complete(s, StepId::Position, speech);
    CHECK_FALSE(s.view().stale[bw]);
    CHECK(verdict().source == BandwidthSource::Speech);
    s.prepare(kFs, 1);
    CHECK(s.view().stale[bw]);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK_FALSE(s.view().stale[bw]);
    s.prepare(kFs * 2, 1);
    CHECK(s.view().stale[bw]);
}

TEST_CASE("接通的人声高频结论或提示变化时通知宿主", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    using core::VoiceBandwidthCause;
    using core::VoiceBandwidthUnknown;
    session::Session s;
    int edits = 0;
    s.setEditListener([&] { ++edits; });
    auto unknown = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Unknown);
    unknown.results.bandwidth->verdict.unknownReason = VoiceBandwidthUnknown::LowLevel;
    SessionTestAccess::complete(s, StepId::Connect, unknown);
    CHECK(edits == 0);
    CHECK(s.view().results.bandwidth->measures.levelDb.front() == core::dsp::powerToDb(0.0));
    CHECK(s.view().results.bandwidth->verdict.unknownReason == VoiceBandwidthUnknown::LowLevel);
    auto speech = bandwidthOutput(BandwidthSource::Speech, BandwidthState::Unknown);
    speech.results.bandwidth->verdict.unknownReason = VoiceBandwidthUnknown::NoPause;
    SessionTestAccess::complete(s, StepId::Position, speech);
    CHECK(s.view().results.bandwidth->verdict.unknownReason == VoiceBandwidthUnknown::NoPause);
    edits = 0;

    auto sentence = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Lacking);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(edits == 1);
    sentence.results.bandwidth->voice.emplace().hfRatioDb = -42.0;
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(edits == 1);
    sentence.results.bandwidth->verdict.cause = VoiceBandwidthCause::Mic;
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(edits == 2);
    SessionTestAccess::complete(s, StepId::Connect, unknown);
    CHECK(edits == 2);
    CHECK(s.view().results.bandwidth->verdict.cause == VoiceBandwidthCause::Mic);

    // 挪位置让结论过期，再测出同样的结论：区段重新有效，工程里的过期标志要跟着更新
    const auto bw = static_cast<std::size_t>(session::Section::Bandwidth);
    s.reportChange(core::ChangeKind::Position);
    REQUIRE(s.view().stale[bw]);
    const int beforeFresh = edits;
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK_FALSE(s.view().stale[bw]);
    CHECK(edits == beforeFresh + 1);
    SessionTestAccess::complete(s, StepId::Connect, sentence);
    CHECK(edits == beforeFresh + 1);

    auto ok = bandwidthOutput(BandwidthSource::Sentence, BandwidthState::Ok);
    SessionTestAccess::complete(s, StepId::Connect, ok);
    const int beforeDark = edits;
    ok.results.bandwidth->verdict.dark = true;
    SessionTestAccess::complete(s, StepId::Connect, ok);
    CHECK(edits == beforeDark + 1);
}

TEST_CASE("旧带宽块只保留底噪断崖", "[bandwidth-merge]")
{
    using core::BandwidthSource;
    using core::BandwidthState;
    constexpr auto bw = static_cast<std::uint8_t>(session::Section::Bandwidth);
    for (const auto source : {BandwidthSource::Noise, BandwidthSource::Speech})
        for (const auto state : {BandwidthState::Ok, BandwidthState::Cutoff, BandwidthState::Unknown})
        {
            // 手写旧块，覆盖末尾没有扩展字段、只有旧朗读备用读数的情况。
            Bytes block{0, bw, 0, 0, 0}; // 当前位置、区段、过期、可信度、再测原因
            appendF64(block, 8000.0);
            appendF64(block, 10.0);
            for (std::size_t i = 0; i < core::kBandwidthCurveBands; ++i)
                appendF64(block, -70.0);
            block.push_back(static_cast<std::uint8_t>(state));
            block.push_back(static_cast<std::uint8_t>(source));
            block.push_back(source == BandwidthSource::Speech ? 1 : 0);
            if (source == BandwidthSource::Speech)
                for (std::size_t i = 0; i <= core::kBandwidthCurveBands; ++i)
                    appendF64(block, -80.0);
            const Bytes bytes = withChunk(session::state::encode({}), "RSLT", block);
            session::SavedState saved;
            REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
            session::Session reopened;
            reopened.restore(saved);
            const auto result = reopened.view().results.bandwidth;
            REQUIRE(result);
            const bool cutoff = source == BandwidthSource::Noise && state == BandwidthState::Cutoff;
            CHECK(result->verdict.state == (cutoff ? BandwidthState::Cutoff : BandwidthState::Unknown));
            CHECK(result->measures.cutoffHz == (cutoff ? 8000.0 : 0.0));
        }
}

TEST_CASE("读回旧工程的底噪结果时带宽区段为空")
{
    session::SavedState old;
    old.steps[static_cast<std::size_t>(StepId::Quiet)].status = StepStatus::Done;
    old.results.noise.emplace().measures.noiseDbfs = -63.0;
    const auto bytes = session::state::encode(old);
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    REQUIRE(saved.results.noise);
    CHECK(saved.results.noise->measures.noiseDbfs == -63.0);
    CHECK_FALSE(saved.results.bandwidth);
}

TEST_CASE("a restored session still knows the room changed between its last two position steps")
{
    // 两次位置步之间换过房间：距离不拿两次比。读回来之后做完别的一步、距离重算时，用的仍是存下的那份改动记录
    session::Session a;
    a.prepare(kFs, 2);
    SessionTestAccess::complete(a, StepId::Position, run(StepId::Position, positionSignal(), a.context()));
    a.reportChange(core::ChangeKind::Room);
    SessionTestAccess::complete(a, StepId::Position, run(StepId::Position, positionSignal(), a.context()));
    REQUIRE(a.save().betweenPositions.room);
    session::Session b;
    b.restore(a.save());
    b.prepare(kFs, 2);
    const auto gain = [] { return run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6)); };
    SessionTestAccess::complete(a, StepId::Gain, gain());
    SessionTestAccess::complete(b, StepId::Gain, gain());
    const auto da = a.view().results.distance;
    const auto db = b.view().results.distance;
    REQUIRE((da && db));
    CHECK(db->verdict.kind == da->verdict.kind);
    CHECK(db->confidence.level == da->confidence.level);
    CHECK(db->confidence.reason == da->confidence.reason);
}

TEST_CASE("empty, foreign, random, flipped and truncated bytes start blank without crashing")
{
    session::Session s;
    session::StateKeeper keeper;
    const Bytes full = fullState();
    keeper.load(s, full.data(), full.size());
    REQUIRE_FALSE(blank(s));

    keeper.load(s, nullptr, 0);
    CHECK(blank(s));
    keeper.load(s, full.data(), full.size());
    const char text[] = "not a state";
    keeper.load(s, reinterpret_cast<const std::uint8_t*>(text), sizeof text);
    CHECK(blank(s));

    std::mt19937 rng(7);
    for (int k = 0; k < 200; ++k)
    {
        Bytes junk(static_cast<std::size_t>(rng() % 4096));
        for (auto& b : junk)
            b = static_cast<std::uint8_t>(rng());
        if (k % 2 == 0 && junk.size() >= 16) // 一半带着对的魔数与 abi，往块里走
        {
            std::copy(full.begin(), full.begin() + 8, junk.begin());
            put32(junk, 8, 0);
            put32(junk, 12, static_cast<std::uint32_t>(junk.size() - 16));
        }
        session::SavedState out;
        const auto r = session::state::decode(junk.data(), junk.size(), out);
        CHECK(r != session::state::Read::Newer);
    }

    // 小的那一份：每个长度截断都读不出；每一位翻转都不崩，读得出的照常恢复、出快照
    const Bytes small = smallState();
    session::SavedState out;
    REQUIRE(session::state::decode(small.data(), small.size(), out) == session::state::Read::Loaded);
    for (std::size_t n = 0; n < small.size(); ++n)
    {
        INFO("truncated to " << n);
        CHECK(session::state::decode(small.data(), n, out) == session::state::Read::Blank);
        // 头里的总长也跟着改：块在边界上断开的是一份合法的短状态，断在块中间的读不出
        if (n < 16)
            continue;
        Bytes t(small.begin(), small.begin() + static_cast<std::ptrdiff_t>(n));
        put32(t, 12, static_cast<std::uint32_t>(n - 16));
        if (session::state::decode(t.data(), t.size(), out) == session::state::Read::Loaded)
        {
            session::Session r;
            r.restore(out);
            CHECK_FALSE(session::snapshotJson(r.view(), out.mic).empty());
        }
    }
    std::size_t loaded = 0;
    for (std::size_t bit = 0; bit < small.size() * 8; ++bit)
    {
        Bytes flipped = small;
        flipped[bit / 8] ^= static_cast<std::uint8_t>(1u << (bit % 8));
        if (session::state::decode(flipped.data(), flipped.size(), out) != session::state::Read::Loaded)
            continue;
        ++loaded;
        session::Session t;
        t.restore(out);
        CHECK_FALSE(session::snapshotJson(t.view(), out.mic).empty());
    }
    CHECK(loaded > 0); // 浮点数的低位翻转仍是合法的值

    // 大的那一份：抽一部分位翻转、截断
    for (int k = 0; k < 300; ++k)
    {
        Bytes flipped = full;
        const std::size_t bit = rng() % (full.size() * 8);
        flipped[bit / 8] ^= static_cast<std::uint8_t>(1u << (bit % 8));
        if (session::state::decode(flipped.data(), flipped.size(), out) == session::state::Read::Loaded)
        {
            session::Session t;
            t.restore(out);
            CHECK_FALSE(session::snapshotJson(t.view(), out.mic).empty());
        }
        const std::size_t n = rng() % full.size();
        CHECK(session::state::decode(full.data(), n, out) == session::state::Read::Blank);
    }
}

TEST_CASE("lengths beyond their limits are refused before anything is allocated")
{
    const Bytes small = smallState();
    session::SavedState out;
    auto refused = [&out](const Bytes& b) {
        return session::state::decode(b.data(), b.size(), out) == session::state::Read::Blank;
    };
    Bytes b = small;
    put32(b, 12, 0xFFFFFFFFu); // 块的总长
    CHECK(refused(b));
    b = small;
    put32(b, 16 + 4, 0xFFFFFFFFu); // 第一块的长度
    CHECK(refused(b));
    // 证据包：格数、事件数超上限或超过块里剩下的字节
    auto evid = [&small](std::uint32_t cells, std::uint32_t events) {
        Bytes d{0, 1, 0, 0, 0, 0, 0, 0, 0};
        d.resize(9 + 16, 0);
        d.resize(d.size() + 4);
        put32(d, d.size() - 4, cells);
        d.resize(d.size() + std::min<std::size_t>(cells, 8) * 4);
        d.resize(d.size() + 4);
        put32(d, d.size() - 4, events);
        return withChunk(small, "EVID", d);
    };
    CHECK(refused(evid(0xFFFFFFFFu, 0)));
    CHECK(refused(evid(1u << 20, 0)));
    CHECK(refused(evid(2, 0xFFFFFFFFu)));
    CHECK(refused(evid(2, 3))); // 说有 3 个事件，块里一个也没有
    CHECK_FALSE(refused(evid(2, 0)));
    // 状态是进行中、布尔（过期标志）不是 0 与 1、置信度自相矛盾（要再测却没有原因）、非有限数
    CHECK(refused(withChunk(small, "STEP", Bytes{1, static_cast<std::uint8_t>(StepStatus::Running)})));
    const auto gain = static_cast<std::uint8_t>(session::Section::Gain);
    CHECK(refused(withChunk(small, "RSLT", Bytes{0, gain, 2})));
    CHECK(
        refused(withChunk(small, "RSLT", Bytes{0, gain, 0, static_cast<std::uint8_t>(core::Reliability::Retest), 0})));
    Bytes nan{0, 0, 0, 0, 0, 0, 0, 0xF8, 0x7F};
    CHECK(refused(withChunk(small, "SESS", Bytes(nan.begin() + 1, nan.end()))));
    // abi 为 0
    b = small;
    put32(b, 4, 0);
    CHECK(refused(b));
}

TEST_CASE("the sample rate and channel count measured with the results come as a pair, in a sensible range")
{
    // 采样率大于 0 而声道数为 0 的一份读回来之后，宿主按同一个采样率 prepare 时提前返回，声道数一直是 0：
    // 立体声宿主推来的块声道数对不上、全被拒收，每一步都测不成。两者成对：都为 0（prepare 之前存的，没有测量条件），
    // 或者采样率在 1 kHz 到 1 MHz、声道数 1 到 64；别的是坏数据，从空白开始
    using session::state::Read;
    const Bytes small = smallState();
    session::SavedState out;
    auto read = [&out](const Bytes& b) { return session::state::decode(b.data(), b.size(), out); };
    // 只有采样率与声道数的 SESS（其余字段缺着留默认值），接在原来那块后面，以后一块为准
    auto sess = [&small](double rate, std::uint32_t channels) {
        Bytes d;
        appendF64(d, rate);
        appendLe(d, channels, 4);
        return withChunk(small, "SESS", d);
    };
    CHECK(read(sess(kFs, 0)) == Read::Blank);
    CHECK(read(sess(0.0, 2)) == Read::Blank);
    CHECK(read(sess(-kFs, 2)) == Read::Blank);
    CHECK(read(sess(999.0, 1)) == Read::Blank);
    CHECK(read(sess(1.0e6 + 1.0, 2)) == Read::Blank);
    CHECK(read(sess(1.0e300, 2)) == Read::Blank);
    CHECK(read(sess(kFs, 65)) == Read::Blank);
    CHECK(read(sess(0.0, 0)) == Read::Loaded);
    CHECK(out.results.gain);
    CHECK(read(sess(1000.0, 1)) == Read::Loaded);
    CHECK(read(sess(1.0e6, 64)) == Read::Loaded);
    CHECK(out.sampleRate == 1.0e6);
    CHECK(out.channels == 64);

    // 只有一半的那份读不出：之后宿主 prepare 的声道数照常记下，立体声的一步按两路收
    session::Session s;
    session::StateKeeper keeper;
    const Bytes half = sess(kFs, 0);
    keeper.load(s, half.data(), half.size());
    s.prepare(kFs, 2);
    REQUIRE(s.startStep(StepId::Gain) == session::Session::Start::Ok);
    CHECK(s.tap().channels() == 2);
    s.cancelStep();

    // 写的一侧不写出读不回的：缺一半、采样率不是有限的正数时写成没有测量条件（0 与 0），超出范围的夹进范围
    struct Case
    {
        double rate;
        int channels;
        double wantRate;
        int wantChannels;
    };
    const double nan = std::numeric_limits<double>::quiet_NaN();
    for (const Case c : {Case{kFs, 0, 0.0, 0}, Case{0.0, 2, 0.0, 0}, Case{-1.0, 2, 0.0, 0}, Case{nan, 2, 0.0, 0},
                         Case{5.0e6, 2, 1.0e6, 2}, Case{100.0, 1, 1000.0, 1}, Case{kFs, 99, kFs, 64}})
    {
        INFO(c.rate << " Hz, " << c.channels << " channels");
        session::SavedState w;
        w.sampleRate = c.rate;
        w.channels = c.channels;
        const Bytes bytes = session::state::encode(w);
        REQUIRE(read(bytes) == Read::Loaded);
        CHECK(out.sampleRate == c.wantRate);
        CHECK(out.channels == c.wantChannels);
    }
}

TEST_CASE("direction indices and counts out of their range are bad data, not a newer version")
{
    // 下标与计数不是枚举。方向下标指 ×4 数组里的一格（-1 为没有），加一个方向要改数组的宽度、升 abi，
    // 所以同一个 abi 里越界的下标只能是坏的；负的计数哪一版都写不出来。都不按比自己新原样写回，整份不用。
    // 界面只挡负的下标：currentIndex 是 1000 会显示成“方向 1001”，负的计数也会原样显示
    using session::Section;
    using session::state::Read;
    const Bytes small = smallState();
    session::SavedState out;
    auto read = [&out](const Bytes& b) { return session::state::decode(b.data(), b.size(), out); };
    // 一项结果的块头：位置 0、区段、不过期、可信、没有再测原因
    auto rslt = [](Section s) { return Bytes{0, static_cast<std::uint8_t>(s), 0, 0, 0}; };
    // 方向：levelDb、brightnessDb 两个 f64×4，再是 currentIndex（i32）、bestOtherAdvantageDb、kind
    auto direction = [&](std::int32_t current, std::uint8_t kind = 0) {
        Bytes d = rslt(Section::Direction);
        d.resize(d.size() + 64);
        appendLe(d, static_cast<std::uint32_t>(current), 4);
        appendF64(d, 0.0);
        d.push_back(kind);
        return withChunk(small, "RSLT", d);
    };
    // 方向分析：needsRepeat，再是 repeatIndex（i32）
    auto dira = [&](std::int32_t repeat) {
        Bytes d{0};
        appendLe(d, static_cast<std::uint32_t>(repeat), 4);
        appendF64(d, 0.0);
        return withChunk(small, "DIRA", d);
    };
    // 喷麦：worstRatioDb，再是 events（i64）
    auto plosive = [&](std::int64_t events) {
        Bytes d = rslt(Section::Plosive);
        appendF64(d, 0.0);
        appendLe(d, static_cast<std::uint64_t>(events), 8);
        return withChunk(small, "RSLT", d);
    };
    // 距离：closeEvidence（i32）在最前
    auto distance = [&](std::int32_t close) {
        Bytes d = rslt(Section::Distance);
        appendLe(d, static_cast<std::uint32_t>(close), 4);
        return withChunk(small, "RSLT", d);
    };
    for (const int i : {-1, 0, 3})
    {
        INFO("index " << i);
        REQUIRE(read(direction(i)) == Read::Loaded);
        CHECK(out.results.direction->measures.currentIndex == i);
        REQUIRE(read(dira(i)) == Read::Loaded);
        CHECK(out.direction->repeatIndex == i);
    }
    for (const int i : {-2, 4, 1000, std::numeric_limits<std::int32_t>::min()})
    {
        INFO("index " << i);
        CHECK(read(direction(i)) == Read::Blank);
        CHECK(read(dira(i)) == Read::Blank);
    }
    // 和越界的枚举（新版本追加的方向判定）同时出现：仍是坏数据；只有越界的枚举才是比自己新
    const auto newKind = static_cast<std::uint8_t>(core::enumCount(core::DirectionCase{}));
    CHECK(read(direction(1000, newKind)) == Read::Blank);
    CHECK(read(direction(1, newKind)) == Read::Newer);

    REQUIRE(read(plosive(3)) == Read::Loaded);
    CHECK(out.results.plosive->measures.events == 3);
    CHECK(read(plosive(-1)) == Read::Blank);
    CHECK(read(plosive(std::numeric_limits<std::int64_t>::min())) == Read::Blank);
    CHECK(read(plosive((std::int64_t{1} << 53) + 1)) == Read::Blank); // 计数不超过 2^53，界面按 JS 的安全整数读
    REQUIRE(read(distance(2)) == Read::Loaded);
    CHECK(out.results.distance->measures.closeEvidence == 2);
    CHECK(read(distance(-1)) == Read::Blank);

    // 写的一侧不写出读不回的：越界的下标写成 -1（没有、不明），负的计数写成 0
    session::SavedState w;
    core::DirectionResult dr;
    dr.measures.currentIndex = 7;
    w.results.direction = dr;
    w.direction.emplace();
    w.direction->repeatIndex = -9;
    w.direction->result.measures.currentIndex = 4;
    core::PlosiveResult pr;
    pr.measures.events = -5;
    pr.verdict.eventsOverHeavy = -1;
    w.results.plosive = pr;
    core::DistanceResult dist;
    dist.measures.farEvidence = -1;
    w.results.distance = dist;
    const Bytes bytes = session::state::encode(w);
    REQUIRE(read(bytes) == Read::Loaded);
    CHECK(out.results.direction->measures.currentIndex == -1);
    CHECK(out.direction->repeatIndex == -1);
    CHECK(out.direction->result.measures.currentIndex == -1);
    CHECK(out.results.plosive->measures.events == 0);
    CHECK(out.results.plosive->verdict.eventsOverHeavy == 0);
    CHECK(out.results.distance->measures.farEvidence == 0);
}

TEST_CASE("the loudest plosive and sibilant peaks read back; an older block without them reads as not measured")
{
    // 喷麦、齿音块尾追加的最响一次：u8 位掩码（只用位 0）加一个 f64。旧版本写的块到 eventsOverHeavy、graded 为止，
    // 读回是 NaN（没量过，快照写 null、电平管不画），不当坏数据；不能读成 0：events 大于 0 时那是 0 dBFS 的圆点
    using session::Section;
    using session::state::Read;
    const Bytes small = smallState();
    session::SavedState out;
    auto read = [&out](const Bytes& b) { return session::state::decode(b.data(), b.size(), out); };
    auto rslt = [](Section s) { return Bytes{0, static_cast<std::uint8_t>(s), 0, 0, 0}; };
    constexpr std::uint8_t kLight = 0; // Severity::Light

    // 旧版本的喷麦块：worstRatioDb、events、severity、lowSensitivity、eventsOverModerate、eventsOverHeavy
    Bytes plosive = rslt(Section::Plosive);
    appendF64(plosive, 12.5);
    appendLe(plosive, 5, 8);
    plosive.push_back(kLight);
    plosive.push_back(0);
    appendLe(plosive, 1, 8);
    appendLe(plosive, 0, 8);
    // 旧版本的齿音块：midHighDb、highDb、effectiveBandwidthHz、events、highOverVowelDb、vowelEvents、severity、
    // highBandDisabled、graded
    Bytes sibilance = rslt(Section::Sibilance);
    for (const double v : {-30.0, -28.0, 16000.0})
        appendF64(sibilance, v);
    appendLe(sibilance, 6, 8);
    appendF64(sibilance, -6.0);
    appendLe(sibilance, 6, 8);
    sibilance.push_back(kLight);
    sibilance.push_back(0);
    sibilance.push_back(1);
    REQUIRE(read(withChunk(withChunk(small, "RSLT", plosive), "RSLT", sibilance)) == Read::Loaded);
    CHECK(out.results.plosive->measures.worstRatioDb == 12.5);
    CHECK(out.results.plosive->measures.events == 5);
    CHECK(std::isnan(out.results.plosive->measures.loudestDbfs));
    CHECK(out.results.sibilance->measures.events == 6);
    CHECK(out.results.sibilance->verdict.graded);
    CHECK(std::isnan(out.results.sibilance->measures.loudestDbfs));
    // 读回的旧工程接着存：没量过的写成位 0 为 0，再读还是没量过
    REQUIRE(read(session::state::encode(out)) == Read::Loaded);
    CHECK(std::isnan(out.results.plosive->measures.loudestDbfs));
    CHECK(std::isnan(out.results.sibilance->measures.loudestDbfs));

    // 新块：位 0 为 1 读回原值，为 0 是没量过；块尾再多出来的字节（以后的版本追加的）不看
    auto tail = [](Bytes block, std::uint8_t mask, double v) {
        block.push_back(mask);
        appendF64(block, v);
        return block;
    };
    REQUIRE(read(withChunk(small, "RSLT", tail(plosive, 1, -2.5))) == Read::Loaded);
    CHECK(out.results.plosive->measures.loudestDbfs == -2.5);
    REQUIRE(read(withChunk(small, "RSLT", tail(sibilance, 1, -17.25))) == Read::Loaded);
    CHECK(out.results.sibilance->measures.loudestDbfs == -17.25);
    REQUIRE(read(withChunk(small, "RSLT", tail(plosive, 0, 0.0))) == Read::Loaded);
    CHECK(std::isnan(out.results.plosive->measures.loudestDbfs));
    auto longer = tail(plosive, 1, -2.5);
    longer.push_back(7);
    REQUIRE(read(withChunk(small, "RSLT", longer)) == Read::Loaded);
    CHECK(out.results.plosive->measures.loudestDbfs == -2.5);
    // 位掩码用了别的位、尾巴只写了一半、值不是有限数：哪一版都写不出来，是坏数据
    CHECK(read(withChunk(small, "RSLT", tail(plosive, 2, -2.5))) == Read::Blank);
    CHECK(read(withChunk(small, "RSLT", tail(plosive, 1, std::numeric_limits<double>::infinity()))) == Read::Blank);
    Bytes half = plosive;
    half.push_back(1);
    appendLe(half, 0, 4);
    CHECK(read(withChunk(small, "RSLT", half)) == Read::Blank);

    // 写的一侧：有值的原样写，非有限数写成没量过；“上次”那一份同样
    session::SavedState w;
    core::PlosiveResult pr;
    pr.measures.events = 4;
    pr.measures.loudestDbfs = -3.25;
    w.results.plosive = pr;
    w.previous.plosive = pr;
    core::SibilanceResult sr;
    sr.measures.events = 6;
    sr.measures.loudestDbfs = std::numeric_limits<double>::quiet_NaN();
    w.results.sibilance = sr;
    REQUIRE(read(session::state::encode(w)) == Read::Loaded);
    CHECK(out.results.plosive->measures.loudestDbfs == -3.25);
    CHECK(out.previous.plosive->measures.loudestDbfs == -3.25);
    CHECK(std::isnan(out.results.sibilance->measures.loudestDbfs));
}

TEST_CASE("a step's done time below 0 or beyond 2^53 is bad data, and the writer keeps it inside")
{
    // 做完的时刻是 Unix 毫秒的 i64：负的、超过 2^53 的（界面按 JS 的安全整数读）哪一版都写不出来，整份不用
    using session::state::Read;
    const Bytes small = smallState();
    session::SavedState out;
    auto read = [&out](const Bytes& b) { return session::state::decode(b.data(), b.size(), out); };
    const auto quiet = static_cast<std::size_t>(StepId::Quiet);
    const auto gain = static_cast<std::size_t>(StepId::Gain);
    // 安静步做完一次：步骤、状态、作废原因、进度秒、做完过几次（n），再是做完的时刻（i64）
    auto step = [&](std::int64_t doneAtMs) {
        Bytes d{static_cast<std::uint8_t>(StepId::Quiet), static_cast<std::uint8_t>(StepStatus::Done),
                static_cast<std::uint8_t>(core::RetestReason::None)};
        appendF64(d, 0.0);
        appendLe(d, 1, 8);
        appendLe(d, static_cast<std::uint64_t>(doneAtMs), 8);
        return withChunk(small, "STEP", d);
    };
    constexpr std::int64_t kSafe = std::int64_t{1} << 53;
    for (const std::int64_t at : {std::int64_t{0}, std::int64_t{1764460800000}, kSafe})
    {
        INFO("doneAtMs " << at);
        REQUIRE(read(step(at)) == Read::Loaded);
        CHECK(out.doneAtMs[quiet] == at);
    }
    for (const std::int64_t at : {std::int64_t{-1}, kSafe + 1, std::numeric_limits<std::int64_t>::min(),
                                  std::numeric_limits<std::int64_t>::max()})
    {
        INFO("doneAtMs " << at);
        CHECK(read(step(at)) == Read::Blank);
    }

    // 写的一侧夹进 0 到 2^53（电脑时钟再离谱也一样），写出来的读得回
    session::SavedState w;
    w.doneAtMs[quiet] = -5;
    w.doneAtMs[gain] = std::numeric_limits<std::int64_t>::max();
    const Bytes bytes = session::state::encode(w);
    REQUIRE(read(bytes) == Read::Loaded);
    CHECK(out.doneAtMs[quiet] == 0);
    CHECK(out.doneAtMs[gain] == kSafe);
}

TEST_CASE("a step remembers that the gain was not settled when it was measured, until it is measured again")
{
    using core::GainBand;
    constexpr std::array kAfterGain{StepId::Quiet, StepId::Room, StepId::Position};
    const auto marks = [&kAfterGain](const session::Session& s) {
        std::array<bool, 3> out{};
        for (std::size_t i = 0; i < out.size(); ++i)
            out[i] = s.view().badGain[static_cast<std::size_t>(kAfterGain[i])];
        return out;
    };
    const auto measureGain = [](session::Session& s, GainBand band, bool clip = false, bool flat = false) {
        session::StepOutput out;
        out.results.gain = core::GainResult{};
        out.results.gain->verdict = {band, clip, flat};
        SessionTestAccess::complete(s, StepId::Gain, std::move(out));
    };
    const auto measureRest = [&kAfterGain](session::Session& s) {
        for (const auto id : kAfterGain)
            SessionTestAccess::complete(s, id, {});
    };
    constexpr std::array<bool, 3> kNone{};
    constexpr std::array<bool, 3> kAll{true, true, true};

    // 做完的那一刻增益是什么样，就记什么样；偏低只影响安静步，偏高不算
    struct Case
    {
        GainBand band;
        bool clip, flat;
        std::array<bool, 3> want;
    };
    for (const auto& c : {Case{GainBand::TooQuiet, false, false, kAll}, Case{GainBand::Quiet, false, false, {true}},
                          Case{GainBand::Good, false, false, kNone}, Case{GainBand::Loud, false, false, kNone},
                          Case{GainBand::TooLoud, false, false, kAll}, Case{GainBand::Good, true, false, kAll},
                          Case{GainBand::Good, false, true, kAll}})
    {
        INFO("band " << static_cast<int>(c.band) << " clip " << c.clip << " flat " << c.flat);
        session::Session s;
        s.prepare(kFs, 1);
        measureGain(s, c.band, c.clip, c.flat);
        measureRest(s);
        CHECK(marks(s) == c.want);
        CHECK_FALSE(s.view().badGain[static_cast<std::size_t>(StepId::Gain)]);
        // 增益之后重测合格，不管几次，都改变不了它们是怎么测的
        for (int k = 0; k < 3; ++k)
            measureGain(s, GainBand::Good);
        CHECK(marks(s) == c.want);
        // 自己重测才清掉
        SessionTestAccess::complete(s, StepId::Room, {});
        CHECK(marks(s) == std::array<bool, 3>{c.want[0], false, c.want[2]});
    }

    session::Session s;
    s.prepare(kFs, 1);
    measureRest(s);
    CHECK(marks(s) == kAll); // 还没测过增益
    SessionTestAccess::complete(s, StepId::Direction, {});
    CHECK_FALSE(s.view().badGain[static_cast<std::size_t>(StepId::Direction)]); // 指向在增益之前做，不看增益
    measureGain(s, GainBand::Good);
    measureRest(s);
    CHECK(marks(s) == kNone);
    // 合格时测的，之后增益测坏过一次再测好：测的时候是好的，不记
    measureGain(s, GainBand::TooQuiet);
    measureGain(s, GainBand::Good);
    CHECK(marks(s) == kNone);
    // 报过调增益、没重测增益就接着测
    s.reportChange(core::ChangeKind::Gain);
    CHECK(marks(s) == kNone);
    SessionTestAccess::complete(s, StepId::Position, {});
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    measureGain(s, GainBand::Good);
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    // 作废不算重测过
    SessionTestAccess::invalidate(s, StepId::Position, core::RetestReason::TooShort);
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    // 因没有声音停下、宿主改采样率、开始又取消，也都不算
    const auto runs = s.view().runs;
    const std::vector<double> zeros(static_cast<std::size_t>(kFs * thr::no_signal::strict_zero_window_s));
    SessionTestAccess::noSignalStop(s, StepId::Position, core::analyseNoSignal(zeros, kFs, {true}));
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    s.prepare(2.0 * kFs, 1);
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    REQUIRE(s.startStep(StepId::Position) == session::Session::Start::Ok); // 真的起线程：开始时清掉的，取消也回不来
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    s.cancelStep();
    CHECK(marks(s) == std::array<bool, 3>{false, false, true});
    CHECK(s.view().runs == runs);

    // 跟着快照出去，也跟着工程存
    const auto root = JsonReader(session::snapshotJson(s.view())).parse();
    CHECK(root["steps"]["position"]["badGain"].flag);
    CHECK_FALSE(root["steps"]["room"]["badGain"].flag);
    const Bytes bytes = session::state::encode(s.save());
    session::SavedState saved;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), saved) == session::state::Read::Loaded);
    session::Session back;
    back.restore(saved);
    CHECK(marks(back) == marks(s));
}

TEST_CASE("an older step chunk without the gain mark reads as not marked; a value other than 0 and 1 is bad data")
{
    using session::state::Read;
    const Bytes small = smallState();
    const auto quiet = static_cast<std::size_t>(StepId::Quiet);
    // 安静步做完一次，块尾接 tail
    const auto read = [&small](const Bytes& tail, session::SavedState& out) {
        Bytes d{static_cast<std::uint8_t>(StepId::Quiet), static_cast<std::uint8_t>(StepStatus::Done),
                static_cast<std::uint8_t>(core::RetestReason::None)};
        appendF64(d, 0.0);
        appendLe(d, 1, 8);
        appendLe(d, 1764460800000, 8);
        d.insert(d.end(), tail.begin(), tail.end());
        const Bytes b = withChunk(small, "STEP", d);
        return session::state::decode(b.data(), b.size(), out);
    };
    for (const auto& [tail, want] : {std::pair{Bytes{}, false}, std::pair{Bytes{0}, false}, std::pair{Bytes{1}, true}})
    {
        session::SavedState out;
        REQUIRE(read(tail, out) == Read::Loaded);
        CHECK(out.runs[quiet] == 1);
        CHECK(out.badGain[quiet] == want);
    }
    session::SavedState out;
    CHECK(read(Bytes{2}, out) == Read::Blank);
}

TEST_CASE("unknown chunks are kept and written back; a newer abi is not read and its bytes go back unchanged")
{
    const Bytes data{1, 2, 3, 4, 5};
    const Bytes state = withChunk(smallState(), "ZZZZ", data);
    session::Session s;
    session::StateKeeper keeper;
    keeper.load(s, state.data(), state.size());
    REQUIRE(s.view().results.gain);
    s.reportChange(core::ChangeKind::Room); // 改过之后再存，不认识的块仍在
    const Bytes saved = keeper.save(s, core::MicType::Usb, kNoPage);
    session::SavedState out;
    REQUIRE(session::state::decode(saved.data(), saved.size(), out) == session::state::Read::Loaded);
    REQUIRE(out.unknown.size() == 1);
    CHECK(std::string(out.unknown[0].id.begin(), out.unknown[0].id.end()) == "ZZZZ");
    CHECK(out.unknown[0].data == data);
    CHECK(out.mic == core::MicType::Usb);
    CHECK(out.stale[static_cast<std::size_t>(session::Section::Gain)]);

    // 以后的区段、步骤、位置：整块原样保留
    const Bytes later = withChunk(withChunk(smallState(), "RSLT", Bytes{0, 200, 1, 2}), "STEP", Bytes{77, 0});
    REQUIRE(session::state::decode(later.data(), later.size(), out) == session::state::Read::Loaded);
    CHECK(out.unknown.size() == 2);

    Bytes newer = fullState();
    put32(newer, 4, session::state::kAbi + 1);
    newer.resize(newer.size() / 2); // 新版本的内容是什么都无所谓
    keeper.load(s, newer.data(), newer.size());
    CHECK(blank(s));
    SessionTestAccess::complete(s, StepId::Gain, run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6)));
    CHECK(keeper.save(s, core::MicType::Dynamic, kNoPage) == newer); // 在这一版里新做的也不覆盖它
    keeper.load(s, state.data(), state.size());
    CHECK(keeper.save(s, core::MicType::Dynamic, kNoPage) != newer);
}

TEST_CASE("an enum value or a header flag this version does not know means a newer version wrote it: kept as it is")
{
    // 新版本可以在同一个 abi 里给枚举追加取值、在头里加标志位。这一版读到不认识的，不能当坏数据从空白开始、
    // 存盘时把新版本存的结果冲掉：按比自己新处理，原样写回
    const Bytes small = smallState();
    const Bytes step{static_cast<std::uint8_t>(StepId::Quiet), static_cast<std::uint8_t>(StepStatus::Invalid),
                     static_cast<std::uint8_t>(core::enumCount(core::RetestReason{}))};
    Bytes sess(8 + 4, 0); // 采样率 0、声道数 0，再是话筒类型
    sess.push_back(static_cast<std::uint8_t>(core::enumCount(core::MicType{})));
    Bytes evid{static_cast<std::uint8_t>(StepId::Room), 1, 0, 0, 0, 0, 0, 0, 0}; // 步骤、rev 1
    evid.resize(evid.size() + 16 + 4, 0); // 时长、格宽、0 格
    evid.insert(evid.end(), {1, 0, 0, 0, static_cast<std::uint8_t>(session::EvidenceEventKind::Count)});
    evid.resize(evid.size() + 24, 0);
    // 再测原因是新的：这一版读成没有原因，置信度看着自相矛盾，也仍按新版本算
    const Bytes rslt{0, static_cast<std::uint8_t>(session::Section::Gain), 0,
                     static_cast<std::uint8_t>(core::Reliability::Retest),
                     static_cast<std::uint8_t>(core::enumCount(core::RetestReason{}))};
    // 没有这个取值的版本读到追加的信号状态，走的也是这条路
    Bytes signal{0, static_cast<std::uint8_t>(session::Section::NoSignal), 0,
                 static_cast<std::uint8_t>(core::Reliability::Trusted), 0};
    signal.resize(signal.size() + 4 * 8, 0); // 四个读数
    signal.push_back(static_cast<std::uint8_t>(core::enumCount(core::SignalState{})));
    Bytes flagged = small;
    put32(flagged, 8, 2);
    for (const Bytes& newer :
         {withChunk(small, "STEP", step), withChunk(small, "SESS", sess), withChunk(small, "EVID", evid),
          withChunk(small, "RSLT", rslt), withChunk(small, "RSLT", signal), flagged})
    {
        session::SavedState out;
        CHECK(session::state::decode(newer.data(), newer.size(), out) == session::state::Read::Newer);
        session::Session s;
        session::StateKeeper keeper;
        keeper.load(s, newer.data(), newer.size());
        CHECK(blank(s));
        s.reportChange(core::ChangeKind::Gain);
        s.dismissChannelPrompt();
        CHECK(keeper.save(s, core::MicType::Dynamic, kNoPage) == newer);
    }
    // 新版本也写不出来的毛病（过期标志是 2）先于越界的枚举：是坏数据，从空白开始
    Bytes both = rslt;
    both[2] = 2;
    session::SavedState out;
    const Bytes bad = withChunk(small, "RSLT", both);
    CHECK(session::state::decode(bad.data(), bad.size(), out) == session::state::Read::Blank);
}

TEST_CASE("what this version writes it can read back, even with unknown chunks up to the read limits")
{
    // 读进来时没超上限的不认识的块，加上这一版新做的结果就可能超：写的一侧丢掉放不下的不认识的块，不写出自己读不回的
    const Bytes small = smallState();
    Bytes many = small; // 块数正好到上限
    while (chunksIn(many) < 1024)
        many = withChunk(many, "ZZZZ", Bytes{});
    const Bytes big =
        withChunk(small, "ZZZZ", Bytes(session::state::kMaxBytes - (small.size() - 16) - 8)); // 总长正好到上限
    for (const Bytes* b : {static_cast<const Bytes*>(&many), &big})
    {
        session::SavedState out;
        REQUIRE(session::state::decode(b->data(), b->size(), out) == session::state::Read::Loaded);
        session::Session s;
        session::StateKeeper keeper;
        keeper.load(s, b->data(), b->size());
        s.prepare(kFs, 1);
        SessionTestAccess::complete(s, StepId::Quiet,
                                    run(StepId::Quiet,
                                        whiteNoise(static_cast<std::size_t>(thr::session::quiet_s * kFs), 1e-4, 7),
                                        s.context()));
        const Bytes saved = keeper.save(s, core::MicType::Usb, kNoPage);
        REQUIRE(session::state::decode(saved.data(), saved.size(), out) == session::state::Read::Loaded);
        CHECK(out.results.gain);
        CHECK(out.results.noise);
        if (b == &many)
            CHECK(chunksIn(saved) == 1024); // 放得下的照样留着
        else
            CHECK(out.unknown.empty());
    }
}

TEST_CASE("restoring before prepare, during a step, and twice in a row")
{
    const Bytes full = fullState();
    session::StateKeeper keeper;
    {
        // prepare 之前：结果在，不能开始测试；同样的采样率不过期，不同的全部过期
        session::Session s;
        CHECK(keeper.load(s, full.data(), full.size()).mic == core::MicType::Condenser);
        CHECK(s.view().results.gain);
        CHECK(s.startStep(StepId::Gain) == session::Session::Start::Disabled);
        const auto before = s.view().stale;
        s.prepare(kFs, 2);
        CHECK(s.view().stale == before);
        CHECK_FALSE(before[static_cast<std::size_t>(session::Section::Reverb)]);
        s.prepare(44100.0, 2);
        const auto v = s.view();
        for (const auto sec : {session::Section::NoSignal, session::Section::Reverb, session::Section::Direction,
                               session::Section::Click})
            CHECK(v.stale[static_cast<std::size_t>(sec)]);
        CHECK(v.restored); // 过期不等于做完了新的一步
    }
    {
        // 恢复时宿主已经 prepare 过：采样率不同立刻全部过期；声道数不同按布局规则（撤掉声道提示）
        session::Session s;
        s.prepare(96000.0, 2);
        keeper.load(s, full.data(), full.size());
        CHECK(s.view().stale[static_cast<std::size_t>(session::Section::Reverb)]);
        session::Session m;
        m.prepare(kFs, 1);
        keeper.load(m, full.data(), full.size());
        const auto v = m.view();
        CHECK_FALSE(v.results.channels);
        CHECK_FALSE(v.stale[static_cast<std::size_t>(session::Section::Reverb)]);
    }
    {
        // 一步进行中：先按取消处理，这一步回到恢复的状态，工作线程停下，之后可以再开始
        session::Session s;
        s.prepare(kFs, 2);
        REQUIRE(s.startStep(StepId::Room) == session::Session::Start::Ok);
        keeper.load(s, full.data(), full.size());
        CHECK_FALSE(s.running());
        CHECK(s.view().steps[static_cast<std::size_t>(StepId::Room)].status == StepStatus::Done);
        const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(10);
        auto r = s.startStep(StepId::Room);
        while (r == session::Session::Start::Busy && std::chrono::steady_clock::now() < until)
        {
            std::this_thread::sleep_for(std::chrono::milliseconds(5));
            r = s.startStep(StepId::Room);
        }
        CHECK(r == session::Session::Start::Ok);
        // 进行中存：按开始前的状态
        session::SavedState out;
        const Bytes mid = keeper.save(s, core::MicType::Unknown, kNoPage);
        REQUIRE(session::state::decode(mid.data(), mid.size(), out) == session::state::Read::Loaded);
        CHECK(out.steps[static_cast<std::size_t>(StepId::Room)].status == StepStatus::Done);
        s.cancelStep();
    }
    {
        // 连续两次：第二次的为准
        session::Session s;
        const Bytes small = smallState();
        keeper.load(s, full.data(), full.size());
        keeper.load(s, small.data(), small.size());
        const auto v = s.view();
        CHECK(v.results.gain);
        CHECK_FALSE(v.results.noSignal);
        CHECK(v.runs[static_cast<std::size_t>(StepId::Connect)] == 0);
    }
}

TEST_CASE("evidence rev never goes back across restores, so an open editor's cache cannot collide")
{
    session::Session s;
    s.prepare(kFs, 1);
    for (int k = 0; k < 3; ++k)
        SessionTestAccess::complete(s, StepId::Gain, run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6)));
    REQUIRE(revOf(s, StepId::Gain) == 3);

    const Bytes small = smallState(); // 增益的证据 rev 是 1
    session::StateKeeper keeper;
    keeper.load(s, small.data(), small.size());
    CHECK(revOf(s, StepId::Gain) == 4);
    REQUIRE(s.evidence(StepId::Gain) != nullptr);
    CHECK(s.evidence(StepId::Gain)->rev == 4);
    CHECK(revOf(s, StepId::Position) == 1);
    keeper.load(s, nullptr, 0); // 没有证据：0，但发过的 rev 不收回
    CHECK(revOf(s, StepId::Gain) == 0);
    SessionTestAccess::complete(s, StepId::Gain, run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6)));
    CHECK(revOf(s, StepId::Gain) == 5);
    keeper.load(s, small.data(), small.size());
    CHECK(revOf(s, StepId::Gain) == 6);
    CHECK(revOf(s, StepId::Position) == 2);
}

TEST_CASE("the keeper serialises again only when the session, the mic type or the page changed")
{
    static int encodes = 0;
    encodes = 0;
    auto counting = [](const std::uint8_t*, std::size_t) {
        ++encodes;
        return Bytes{}; // 不压缩，只数次数
    };
    session::Session s;
    session::StateKeeper keeper(counting, nullptr);
    s.prepare(kFs, 1);
    const Bytes a = keeper.save(s, core::MicType::Unknown, kNoPage);
    const Bytes b = keeper.save(s, core::MicType::Unknown, kNoPage);
    CHECK(a == b);
    CHECK(encodes == 1);
    keeper.save(s, core::MicType::Headset, kNoPage);
    CHECK(encodes == 2);
    s.reportChange(core::ChangeKind::Gain);
    keeper.save(s, core::MicType::Headset, kNoPage);
    CHECK(encodes == 3);
    // 只换了页面：会话的版本号不变，也要重算，否则存进工程的是换页之前的那一页
    const Bytes onReport = keeper.save(s, core::MicType::Headset, "report");
    CHECK(encodes == 4);
    CHECK(keeper.save(s, core::MicType::Headset, "report") == onReport);
    CHECK(encodes == 4);
    keeper.save(s, core::MicType::Headset, "gain");
    CHECK(encodes == 5);
}

TEST_CASE("the edit listener hears every change that is saved, and nothing else")
{
    // 插件层靠它告诉宿主工程改了：漏了，宿主关工程时不提示保存，新测的结果没存进去；多了（读工程、宿主 prepare、
    // live 的更新），没动过的工程也被标成改过
    int edits = 0;
    session::Session s;
    s.setEditListener([&edits] { ++edits; });
    const Bytes small = smallState();
    session::StateKeeper keeper;
    keeper.load(s, small.data(), small.size());
    s.prepare(kFs, 1);
    s.prepare(44100.0, 2); // 采样率、声道数变了：结果过期，但这是宿主的事
    CHECK(edits == 0);
    SessionTestAccess::complete(s, StepId::Gain, run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6)));
    CHECK(edits == 1);
    SessionTestAccess::invalidate(s, StepId::Quiet, core::RetestReason::Overflow);
    CHECK(edits == 2);
    s.reportChange(core::ChangeKind::Room);
    CHECK(edits == 3);
    s.dismissChannelPrompt();
    CHECK(edits == 4);
    // 已经关了再关：存的没变，不算（界面可能重发，宿主不该因此提示保存），版本号也不动
    const auto version = s.version();
    s.dismissChannelPrompt();
    CHECK(edits == 4);
    CHECK(s.version() == version);
    s.cancelStep(); // 没有进行中的一步
    keeper.load(s, small.data(), small.size());
    CHECK(edits == 4);
    CHECK(s.view().restored);
    // 自动接通没有得到带宽结论时，不因观察本身标记工程。
    SessionTestAccess::complete(s, StepId::Connect, run(StepId::Connect, {}));
    CHECK(edits == 4);
    SessionTestAccess::complete(s, StepId::Gain, run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6)));
    CHECK(edits == 5);
}

TEST_CASE("an evidence envelope value outside the read range is clamped when written, so the state still reads back")
{
    // 证据包本来就夹在 -1000..1000（Evidence.cpp），写的一侧再夹一次：哪天证据包的来源变了，存下的工程也不会整份读不回
    session::SavedState in;
    in.sampleRate = kFs;
    in.channels = 1;
    session::EvidencePack p;
    p.step = StepId::Gain;
    p.rev = 1;
    p.durationSec = 0.01;
    p.hopSec = 0.005;
    p.min = {-1200, -5};
    p.max = {1500, 7};
    in.evidence[static_cast<std::size_t>(StepId::Gain)] = std::make_shared<const session::EvidencePack>(p);
    const Bytes bytes = session::state::encode(in);
    session::SavedState out;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
    const auto& e = out.evidence[static_cast<std::size_t>(StepId::Gain)];
    REQUIRE(e);
    CHECK(e->min == std::vector<std::int16_t>{-1000, -5});
    CHECK(e->max == std::vector<std::int16_t>{1000, 7});
}

TEST_CASE("clearing the edit listener waits for a call in flight, and nothing is heard after it")
{
    // 处理器析构时先清掉它、再取消排着的消息。工作线程上做完的一步可能正在调它：清的那一刻要等这次调用返回，
    // 清完之后也不能再有调用，否则会往析构中的处理器上排消息
    session::Session s;
    s.prepare(kFs, 1);
    std::atomic<int> calls{0};
    std::atomic<bool> inside{false};
    std::atomic<bool> release{false};
    s.setEditListener([&calls, &inside, &release] {
        ++calls;
        inside = true;
        while (!release.load())
            std::this_thread::yield();
    });
    auto out = run(StepId::Gain, voice(kFs, thr::session::gain_s, 0.1, 6));
    std::thread worker([&s, &out] { SessionTestAccess::complete(s, StepId::Gain, std::move(out)); });
    while (!inside.load())
        std::this_thread::yield();
    std::atomic<bool> cleared{false};
    std::thread clearer([&s, &cleared] {
        s.setEditListener({});
        cleared = true;
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    CHECK_FALSE(cleared.load()); // 正在调的那次还没返回
    release = true;
    worker.join();
    clearer.join();
    CHECK(cleared.load());
    CHECK(calls == 1);
    s.reportChange(core::ChangeKind::Gain);
    CHECK(calls == 1);
}

TEST_CASE("restored means results other than the connect check came back")
{
    session::SavedState s;
    s.sampleRate = kFs;
    s.channels = 2;
    const auto connect = static_cast<std::size_t>(StepId::Connect);
    s.steps[connect].status = core::StepStatus::Done;
    s.runs[connect] = 3;
    session::Session a;
    a.restore(s);
    CHECK_FALSE(a.view().restored); // 只做过接通：报告上没有读回来的卡
    const auto quiet = static_cast<std::size_t>(StepId::Quiet);
    s.steps[quiet].status = core::StepStatus::Invalid;
    s.steps[quiet].invalidReason = core::RetestReason::DeviceProcessing;
    s.runs[quiet] = 1;
    a.restore(s);
    CHECK(a.view().restored);
    CHECK(a.view().steps[quiet].status == core::StepStatus::Invalid);
}

TEST_CASE("the page the window was on is saved by name, and reads back with the results")
{
    session::SavedState base;
    const Bytes small = smallState();
    REQUIRE(session::state::decode(small.data(), small.size(), base) == session::state::Read::Loaded);
    REQUIRE(base.page.empty()); // 没存页面的那一份：没有 PAGE 块
    for (const char* page : {"connect", "gain", "quiet", "room", "position", "direction", "report"})
    {
        INFO(page);
        base.page = page;
        const Bytes bytes = session::state::encode(base);
        CHECK(chunksIn(bytes) == chunksIn(small) + 1);
        CHECK(bytes.size() == small.size() + 8 + 1 + std::strlen(page)); // 块头、长度、名字（STATE.md 的“大小”）
        session::SavedState out;
        REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
        CHECK(out.page == page);
        CHECK(out.results.gain);
        CHECK(session::state::encode(out) == bytes); // 再存出来的字节相同
    }

    // 宿主取、给：页面经 StateKeeper 进出，和会话的结果在同一份里
    session::Session a;
    session::StateKeeper keeper;
    keeper.load(a, small.data(), small.size());
    const Bytes saved = keeper.save(a, core::MicType::Usb, "report");
    session::Session b;
    session::StateKeeper other;
    const auto loaded = other.load(b, saved.data(), saved.size());
    CHECK(loaded.page == "report");
    CHECK(loaded.mic == core::MicType::Usb);
    CHECK(b.view().results.gain);
    CHECK(b.view().restored);
    // 没存页面（PAGE 之前的格式）：页面为空，插件层回接通页；结果照常
    CHECK(other.load(b, small.data(), small.size()).page.empty());
    CHECK(b.view().results.gain);
    // 读不出的：页面也为空
    CHECK(other.load(b, nullptr, 0).page.empty());
    Bytes newer = saved;
    put32(newer, 4, session::state::kAbi + 1);
    CHECK(other.load(b, newer.data(), newer.size()).page.empty());
}

TEST_CASE("a bad or unknown page only loses the page, never the results")
{
    // 坏的页面块不让整份不用，也不算比自己新：只为一页的位置丢掉结果不值，以后加的页面也不该让旧版本整份不读
    const Bytes small = smallState();
    const auto chars = [](std::uint8_t n, const std::string& text) {
        Bytes b{n};
        b.insert(b.end(), text.begin(), text.end());
        return b;
    };
    struct Case
    {
        const char* what;
        Bytes data;
        std::string page;
    };
    const Case cases[] = {
        {"empty chunk", Bytes{}, ""},
        {"zero length", chars(0, ""), ""},
        {"length past the chunk", chars(9, "report"), ""},
        {"too long", chars(17, std::string(17, 'a')), ""},
        {"a control byte", chars(3, std::string{'g', static_cast<char>(1), 'n'}), ""},
        {"a space", chars(4, "ga n"), ""},
        {"not ASCII", Bytes{4, 0xC3, 0xA9, 'x', 'y'}, ""},
        {"a page this version does not know", chars(7, "mastery"), "mastery"},
        {"bytes after the name (a later field)",
         [&] {
             Bytes b = chars(6, "report");
             b.push_back(1);
             b.push_back(2);
             return b;
         }(),
         "report"},
    };
    for (const auto& c : cases)
    {
        INFO(c.what);
        const Bytes bytes = withChunk(small, "PAGE", c.data);
        session::SavedState out;
        REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
        CHECK(out.page == c.page);
        CHECK(out.results.gain);
        CHECK(out.unknown.empty()); // 认识的块：不原样带着，下次存的是那时的页面
        session::Session s;
        session::StateKeeper keeper;
        keeper.load(s, bytes.data(), bytes.size());
        CHECK(s.view().results.gain);
        CHECK(s.view().restored);
    }

    // 多于一块 PAGE（这一版不会写出来）：以最后一块为准。后面那块坏了，页面也为空，不留前面那块的名字
    struct Twice
    {
        const char* what;
        Bytes first;
        Bytes second;
        std::string page;
    };
    const Bytes report = chars(6, "report");
    const Bytes broken = chars(9, "report"); // 长度越过块尾
    const Twice twice[] = {
        {"good then good", report, chars(4, "gain"), "gain"},
        {"good then bad", report, broken, ""},
        {"bad then good", broken, report, "report"},
    };
    for (const auto& c : twice)
    {
        INFO(c.what);
        const Bytes bytes = withChunk(withChunk(small, "PAGE", c.first), "PAGE", c.second);
        session::SavedState out;
        REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
        CHECK(out.page == c.page);
        CHECK(out.results.gain);
        CHECK(out.unknown.empty());
    }

    // 写的一侧不写出读了也不用的名字：太长、带空格、空的都不写 PAGE 块
    session::SavedState base;
    REQUIRE(session::state::decode(small.data(), small.size(), base) == session::state::Read::Loaded);
    for (const std::string& page : {std::string(17, 'a'), std::string("ga n"), std::string()})
    {
        base.page = page;
        const Bytes bytes = session::state::encode(base);
        CHECK(chunksIn(bytes) == chunksIn(small));
        session::SavedState out;
        REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
        CHECK(out.page.empty());
    }
}

TEST_CASE("a direction result that was not compared because of the level guard reads back with its reason")
{
    // 指向排在增益前面之后，削波和声音太小会让这一项“无法得出结论”：原因随结果存进工程，重开还在。
    // 步骤编号和页面名没有动，所以改顺序之前存的工程照常读回（上面按名字存页面的用例已经覆盖）
    for (const auto why : {core::RetestReason::Clipped, core::RetestReason::TooQuiet})
    {
        INFO(core::toString(why));
        session::SavedState w;
        core::DirectionResult dr;
        dr.verdict.kind = core::DirectionCase::Uncertain;
        dr.confidence = core::retest(why);
        w.results.direction = dr;
        w.page = "direction";
        const Bytes bytes = session::state::encode(w);
        session::SavedState out;
        REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
        REQUIRE(out.results.direction);
        CHECK(out.results.direction->verdict.kind == core::DirectionCase::Uncertain);
        CHECK(out.results.direction->confidence.level == core::Reliability::Retest);
        CHECK(out.results.direction->confidence.reason == why);
        CHECK(out.page == "direction");
        CHECK(session::state::encode(out) == bytes);
    }
}
