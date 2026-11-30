// SPDX-License-Identifier: GPL-3.0-or-later
//
// 工程状态（插件 state）：做满全部步骤后存、读回另一个
// Session，快照与证据逐项相同；坏数据、截断、超长长度、不认识的块、 比自己新的 abi 与空数据；prepare
// 之前、一步进行中、连续两次恢复，恢复后采样率不同全部过期，证据 rev 只增不减；按版本号缓存。 各步用合成信号直接喂
// StepScript（不起线程），产出经测试入口交给 Session，和工作线程做完一步走同一个 complete()。
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <mutex>
#include <random>
#include <string>
#include <thread>
#include <vector>

#include "config/Thresholds.h"
#include "core/level/Synth.h"
#include "core/room/ClapSynth.h"
#include "core/voice/VoiceSynth.h"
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
            if (id == StepId::Position)
                s.positionChanges_.positionStarted();
        }
        s.complete(id, std::move(out));
    }
};
} // namespace miciri::session

namespace
{
using session::SessionTestAccess;
constexpr double kFs = 48000.0;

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
    // 枚举越界、布尔不是 0 与 1、非有限数
    CHECK(refused(withChunk(small, "STEP", Bytes{1, 9})));
    CHECK(refused(withChunk(small, "STAL", Bytes{1, 2})));
    Bytes nan{0, 0, 0, 0, 0, 0, 0, 0xF8, 0x7F};
    CHECK(refused(withChunk(small, "SESS", Bytes(nan.begin() + 1, nan.end()))));
    // 未来的标志位、abi 为 0
    b = small;
    put32(b, 8, 2);
    CHECK(refused(b));
    b = small;
    put32(b, 4, 0);
    CHECK(refused(b));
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
    const Bytes saved = keeper.save(s, core::MicType::Usb);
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
    CHECK(keeper.save(s, core::MicType::Dynamic) == newer); // 在这一版里新做的也不覆盖它
    keeper.load(s, state.data(), state.size());
    CHECK(keeper.save(s, core::MicType::Dynamic) != newer);
}

TEST_CASE("restoring before prepare, during a step, and twice in a row")
{
    const Bytes full = fullState();
    session::StateKeeper keeper;
    {
        // prepare 之前：结果在，不能开始测试；同样的采样率不过期，不同的全部过期
        session::Session s;
        CHECK(keeper.load(s, full.data(), full.size()) == core::MicType::Condenser);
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
        const Bytes mid = keeper.save(s, core::MicType::Unknown);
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

TEST_CASE("the keeper serialises again only when the session or the mic type changed")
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
    const Bytes a = keeper.save(s, core::MicType::Unknown);
    const Bytes b = keeper.save(s, core::MicType::Unknown);
    CHECK(a == b);
    CHECK(encodes == 1);
    keeper.save(s, core::MicType::Headset);
    CHECK(encodes == 2);
    s.reportChange(core::ChangeKind::Gain);
    keeper.save(s, core::MicType::Headset);
    CHECK(encodes == 3);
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
