// SPDX-License-Identifier: GPL-3.0-or-later
//
// 处理器的工程状态：A 按实时做完接通一步（音频经 processBlock 进采集环，工作线程分析），期间另一个线程反复取状态；
// B 在 prepare 之前读回，快照、证据与话筒类型都和 A 一致，之后 prepare 的采样率不同全部过期。块串经 zlib 压缩；
// 压缩数据坏了、比自己新的 abi、空数据。界面停的那一页跟着存：只存页面，读回后快照的 nav 就是它，没存、坏的回接通页，
// 窗口开着时不动；只换页不算改了工程。格式本身的测试在 tests/session/state_test.cpp。
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstring>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "config/Thresholds.h"
#include "core/level/Synth.h"
#include "plugin/BridgeSnapshot.h"
#include "plugin/MiciriProcessor.h"
#include "plugin/NavState.h"
#include "session/ProjectState.h"

namespace
{
using miciri::MiciriProcessor;
using miciri::core::StepId;
using Clock = std::chrono::steady_clock;
namespace session = miciri::session;
constexpr double kFs = 48000.0;

void configure(MiciriProcessor& p, int channels, double sampleRate)
{
    const auto set = channels == 1 ? juce::AudioChannelSet::mono() : juce::AudioChannelSet::stereo();
    juce::AudioProcessor::BusesLayout layout;
    layout.inputBuses.add(set);
    layout.outputBuses.add(set);
    REQUIRE(p.setBusesLayout(layout));
    p.prepareToPlay(sampleRate, 512);
}

// 按实时把立体声送进 processBlock（右路是左路的一半），直到这一步收完或送够 maxSec 秒；本线程扮演宿主的音频线程
void pumpUntilDone(MiciriProcessor& p, const std::vector<double>& x, double maxSec = 60.0)
{
    constexpr int kBlock = 512;
    juce::AudioBuffer<float> buf(2, kBlock);
    juce::MidiBuffer midi;
    const auto start = Clock::now();
    const auto until = start + std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(maxSec));
    for (std::size_t at = 0; p.session().running() && Clock::now() < until; at += kBlock)
    {
        for (int i = 0; i < kBlock; ++i)
        {
            const double v = at + static_cast<std::size_t>(i) < x.size() ? x[at + static_cast<std::size_t>(i)] : 0.0;
            buf.setSample(0, i, static_cast<float>(v));
            buf.setSample(1, i, static_cast<float>(0.5 * v));
        }
        p.processBlock(buf, midi);
        std::this_thread::sleep_until(start + std::chrono::duration<double>(static_cast<double>(at + kBlock) / kFs));
    }
}

std::string comparable(MiciriProcessor& p)
{
    auto v = p.session().view();
    v.live = session::Live{};
    v.restored = false;
    return session::snapshotJson(v, static_cast<miciri::core::MicType>(p.micType()));
}

std::uint32_t word(const juce::MemoryBlock& b, std::size_t at)
{
    const auto* p = static_cast<const std::uint8_t*>(b.getData());
    return static_cast<std::uint32_t>(p[at] | p[at + 1] << 8 | p[at + 2] << 16 | p[at + 3] << 24);
}

void setWord(juce::MemoryBlock& b, std::size_t at, std::uint32_t v)
{
    auto* p = static_cast<std::uint8_t*>(b.getData());
    for (std::size_t i = 0; i < 4; ++i)
        p[at + i] = static_cast<std::uint8_t>(v >> (8 * i));
}

// 宿主靠这个通知知道工程改了（VST3 里是 setDirty）：插件没有参数，结果变了只能这样告诉宿主，关工程时才会提示保存
struct DirtyCounter final : juce::AudioProcessorListener
{
    int dirty = 0;
    void audioProcessorParameterChanged(juce::AudioProcessor*, int, float) override {}
    void audioProcessorChanged(juce::AudioProcessor*, const ChangeDetails& details) override
    {
        if (details.nonParameterStateChanged)
            ++dirty;
    }
};

// 在测试线程（消息线程）上跑一会儿消息循环，让排着的通知送到
void dispatch()
{
    juce::MessageManager::getInstance()->runDispatchLoopUntil(50);
}

std::uint64_t runsOf(MiciriProcessor& p, StepId id)
{
    return p.session().view().runs[static_cast<std::size_t>(id)];
}

// 有结果与证据包的一份状态（不压缩），交给处理器后它再存出来的就是压缩的。page 为空时不存页面（PAGE 之前的格式）
session::SavedState gainDone(const std::string& page = {})
{
    session::SavedState s;
    s.sampleRate = kFs;
    s.channels = 2;
    s.mic = miciri::core::MicType::Usb;
    const auto gain = static_cast<std::size_t>(StepId::Gain);
    s.steps[gain].status = miciri::core::StepStatus::Done;
    s.runs[gain] = 1;
    s.doneAtMs[gain] = 1764513900000;
    s.results.gain = miciri::core::GainResult{};
    auto p = std::make_shared<session::EvidencePack>();
    p->step = StepId::Gain;
    p->rev = 1;
    p->durationSec = 4.0;
    p->hopSec = 0.002;
    for (int i = 0; i < 2000; ++i)
    {
        p->min.push_back(static_cast<std::int16_t>(-(i * 7) % 900));
        p->max.push_back(static_cast<std::int16_t>((i * 13) % 1000));
    }
    s.evidence[gain] = p;
    s.page = page;
    return s;
}

juce::MemoryBlock injectedState()
{
    const auto bytes = session::state::encode(gainDone());
    MiciriProcessor proc;
    proc.setStateInformation(bytes.data(), static_cast<int>(bytes.size()));
    REQUIRE(runsOf(proc, StepId::Gain) == 1);
    juce::MemoryBlock out;
    proc.getStateInformation(out);
    return out;
}
} // namespace

TEST_CASE("a step done in processor A comes back in processor B, before B is prepared", "[plugin]")
{
    const juce::ScopedJuceInitialiser_GUI gui;
    MiciriProcessor a;
    DirtyCounter dirtyA;
    a.addListener(&dirtyA);
    configure(a, 2, kFs);
    REQUIRE(a.setMicType(2)); // 电容
    dispatch();
    CHECK(dirtyA.dirty == 1); // 话筒类型跟着工程存：换了就是工程改了
    REQUIRE(a.setMicType(2));
    dispatch();
    CHECK(dirtyA.dirty == 1); // 没变不算
    REQUIRE(a.session().startStep(StepId::Connect) == session::Session::Start::Ok);
    // 宿主可能在别的线程上取状态：一步进行中反复取，存的是这一步开始前的状态
    juce::MemoryBlock during;
    std::atomic<bool> stop{false};
    std::thread saver([&] {
        while (!stop.load())
        {
            juce::MemoryBlock b;
            a.getStateInformation(b);
            if (a.session().running())
                during = b;
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
        }
    });
    const auto voice = miciri::testing::voice(kFs, miciri::thr::no_signal::low_flat_window_s + 3.0, 0.1, 5);
    // 进行中的 live 每帧都在变，但存进工程的没变（进行中的一步按开始前的状态存）：不通知
    const auto before = a.session().version();
    pumpUntilDone(a, voice, 1.0);
    dispatch();
    REQUIRE(a.session().running());
    CHECK(a.session().version() > before + 2);
    CHECK(dirtyA.dirty == 1);
    pumpUntilDone(a, voice);
    stop = true;
    saver.join();
    REQUIRE(runsOf(a, StepId::Connect) == 1);
    {
        // 这段合成人声测不出高频（没有齿音），但低频给出了“正常”：带宽结论变了，按规则算工程改动
        const auto view = a.session().view();
        REQUIRE(view.results.bandwidth);
        CHECK(view.results.bandwidth->verdict.state == miciri::core::BandwidthState::Unknown);
        CHECK(view.results.bandwidth->lowCut.state == miciri::core::LowCutState::Ok);
    }
    dispatch();
    CHECK(dirtyA.dirty == 2); // 接通做完本身不算改了工程，只有带宽给出新结论才算（这里是低频）
    // 改动可能发生在别的线程上（工作线程做完一步），通知总在消息线程上发；消息线程处理之前的几次改动并成一次
    std::thread([&a] { a.session().reportChange(miciri::core::ChangeKind::Gain); }).join();
    a.session().dismissChannelPrompt();
    dispatch();
    CHECK(dirtyA.dirty == 3);
    a.session().dismissChannelPrompt(); // 已经关了：存的没变，不算
    dispatch();
    CHECK(dirtyA.dirty == 3);
    a.removeListener(&dirtyA);
    juce::MemoryBlock state;
    a.getStateInformation(state);

    // 块串压缩了：标志位 1，解压后的总长比存的字节多
    REQUIRE(state.getSize() > 16);
    CHECK(std::memcmp(state.getData(), "MCRS", 4) == 0);
    CHECK(word(state, 4) == session::state::kAbi);
    CHECK(word(state, 8) == 1);
    CHECK(word(state, 12) > state.getSize());

    MiciriProcessor b;
    DirtyCounter dirtyB;
    b.addListener(&dirtyB);
    b.setStateInformation(state.getData(), static_cast<int>(state.getSize()));
    dispatch();
    CHECK(dirtyB.dirty == 0); // 读工程不算改了工程
    b.removeListener(&dirtyB);
    CHECK(b.micType() == 2);
    CHECK(comparable(b) == comparable(a));
    const auto ea = a.session().evidence(StepId::Connect);
    const auto eb = b.session().evidence(StepId::Connect);
    REQUIRE((ea && eb));
    CHECK(session::evidenceJson(*ea) == session::evidenceJson(*eb));
    CHECK_FALSE(b.session().view().restored); // 只做过接通：报告上没有读回来的卡，不算
    CHECK_FALSE(a.session().view().restored);
    // 写回去是同样的字节，再取一次也一样（按版本号缓存）
    juce::MemoryBlock again, third;
    b.getStateInformation(again);
    b.getStateInformation(third);
    CHECK(again == state);
    CHECK(third == state);

    // 一步进行中取到的：按开始前的状态，接通还没做过
    MiciriProcessor c;
    REQUIRE(during.getSize() > 16);
    c.setStateInformation(during.getData(), static_cast<int>(during.getSize()));
    CHECK(c.micType() == 2);
    CHECK(runsOf(c, StepId::Connect) == 0);
    CHECK_FALSE(c.session().view().restored);

    // prepare 之后的采样率和测量时不同：全部过期
    configure(b, 2, 44100.0);
    const auto v = b.session().view();
    CHECK(v.stale[static_cast<std::size_t>(session::Section::NoSignal)]);
    CHECK(v.stale[static_cast<std::size_t>(session::Section::Channels)]);
}

TEST_CASE("corrupt compressed data, a newer abi and empty data are handled without loading", "[plugin]")
{
    const juce::ScopedJuceInitialiser_GUI gui; // 换话筒类型会排一条“工程改了”的通知
    const juce::MemoryBlock state = injectedState();
    REQUIRE(word(state, 8) == 1); // 压缩了
    auto blankAfter = [](const juce::MemoryBlock& bytes) {
        MiciriProcessor p;
        REQUIRE(p.setMicType(1));
        p.setStateInformation(bytes.getData(), static_cast<int>(bytes.getSize()));
        return runsOf(p, StepId::Gain) == 0 && p.micType() == 0 && !p.session().view().results.gain;
    };
    CHECK_FALSE(blankAfter(state));
    {
        // 读回来的增益结果：报告页顶写“工程里存的上次结果”；prepare 的采样率和测量时不同，过期但仍是读回来的那一份
        MiciriProcessor p;
        p.setStateInformation(state.getData(), static_cast<int>(state.getSize()));
        CHECK(p.session().view().restored);
        CHECK(p.session().view().doneAtMs[static_cast<std::size_t>(StepId::Gain)] == 1764513900000);
        configure(p, 2, 44100.0);
        const auto v = p.session().view();
        CHECK(v.stale[static_cast<std::size_t>(session::Section::Gain)]);
        CHECK(v.restored);
    }
    juce::MemoryBlock b = state;
    setWord(b, 12, word(state, 12) + 1); // 解出来比说的少
    CHECK(blankAfter(b));
    b = state;
    setWord(b, 12, word(state, 12) - 1); // 比说的多
    CHECK(blankAfter(b));
    b = state;
    b.setSize(state.getSize() - 7); // 截断
    CHECK(blankAfter(b));
    b = state;
    std::memset(static_cast<char*>(b.getData()) + 16, 0x5A, 8); // 压缩流的开头坏了
    CHECK(blankAfter(b));
    CHECK(blankAfter(juce::MemoryBlock()));

    // 比自己新的 abi：不读，取状态时原样写回，在这一版里换了话筒类型也不覆盖它
    juce::MemoryBlock newer = state;
    setWord(newer, 4, session::state::kAbi + 1);
    MiciriProcessor p;
    p.setStateInformation(newer.getData(), static_cast<int>(newer.getSize()));
    CHECK(runsOf(p, StepId::Gain) == 0);
    REQUIRE(p.setMicType(3));
    juce::MemoryBlock out;
    p.getStateInformation(out);
    CHECK(out == newer);
    // 下一次给的是这一版能读的，就照常
    p.setStateInformation(state.getData(), static_cast<int>(state.getSize()));
    CHECK(p.micType() == static_cast<int>(miciri::core::MicType::Usb));
    p.getStateInformation(out);
    CHECK(out == state);
}

namespace
{
miciri::nav::State navAt(miciri::nav::Page page)
{
    miciri::nav::State s;
    s.page = page;
    return s;
}

juce::MemoryBlock bytesOf(const session::SavedState& s)
{
    const auto b = session::state::encode(s);
    return {b.data(), b.size()};
}

void give(MiciriProcessor& p, const juce::MemoryBlock& b)
{
    p.setStateInformation(b.getData(), static_cast<int>(b.getSize()));
}
} // namespace

TEST_CASE("the page the window was on goes with the project, and only the page", "[plugin][nav]")
{
    const juce::ScopedJuceInitialiser_GUI gui;
    namespace nav = miciri::nav;
    using nav::Page;

    // A 停在报告：存工程，B 读回后快照（重开窗口的首份，探针那份也一样）的 nav 是报告，不是重测
    MiciriProcessor a;
    configure(a, 2, kFs);
    give(a, bytesOf(gainDone()));
    a.setNavState(navAt(Page::Report));
    juce::MemoryBlock state;
    a.getStateInformation(state);
    MiciriProcessor b;
    give(b, state);
    const miciri::SnapshotUi ui{"zh", 1.0, true};
    for (const auto& snapshot : {miciri::buildBridgeSnapshot(b, "Host", &ui, 0.5),
                                 miciri::buildBridgeSnapshot(b, "Host", nullptr, std::nullopt)})
    {
        const auto n = snapshot.getProperty("nav", {});
        CHECK(n.getProperty("page", {}).toString() == "report");
        CHECK_FALSE(static_cast<bool>(n.getProperty("retest", true)));
        CHECK(static_cast<bool>(snapshot.getProperty("restored", false)));
    }
    CHECK(runsOf(b, StepId::Gain) == 1);

    // 每一页都来回得了
    for (const auto page :
         {Page::Connect, Page::Gain, Page::Quiet, Page::Room, Page::Position, Page::Direction, Page::Report})
    {
        INFO(static_cast<int>(page));
        a.setNavState(navAt(page));
        juce::MemoryBlock bytes;
        a.getStateInformation(bytes); // 会话没变、只换了页：缓存按页面重算
        MiciriProcessor c;
        give(c, bytes);
        CHECK(c.navState() == navAt(page));
    }

    // 只存页面：从报告发起的重测、队列、停在准备页等开始、增益警告页按过“仍要继续”、看过指向的提示卡，读回来都不在
    nav::State retest;
    retest.page = Page::Quiet;
    retest.retest = true;
    retest.armed = true;
    retest.queue = {StepId::Room};
    retest.gainAck = 1;
    retest.dirSeen = true;
    a.setNavState(retest);
    REQUIRE(a.navState() == retest);
    a.getStateInformation(state);
    give(b, state);
    CHECK(b.navState() == navAt(Page::Quiet));

    // 只换页不告诉宿主工程改了（不为翻页提示保存），但下次取状态就是新的那一页
    DirtyCounter dirty;
    a.addListener(&dirty);
    a.setNavState(navAt(Page::Room));
    a.setNavState(navAt(Page::Report));
    dispatch();
    CHECK(dirty.dirty == 0);
    a.removeListener(&dirty);
    a.getStateInformation(state);
    give(b, state);
    CHECK(b.navState().page == Page::Report);
}

TEST_CASE("an old state without a page, or a page this version cannot use, opens on the connect page", "[plugin][nav]")
{
    const juce::ScopedJuceInitialiser_GUI gui;
    namespace nav = miciri::nav;
    using nav::Page;
    // 处理器先记着别的页面：给状态整份换掉，页面也跟着换成读回来的（这里是接通页），结果照常读回
    for (const auto& [what, page] : {std::pair<const char*, std::string>{"no page saved", ""},
                                     {"a page this version does not know", "mastery"},
                                     {"a page name in the wrong case", "Report"}})
    {
        INFO(what);
        MiciriProcessor p;
        p.setNavState(navAt(Page::Report));
        give(p, bytesOf(gainDone(page)));
        CHECK(p.navState() == navAt(Page::Connect));
        CHECK(runsOf(p, StepId::Gain) == 1);
        CHECK(p.session().view().restored);
    }
    // 读不出的工程：会话从空白开始，页面也回接通页
    MiciriProcessor p;
    p.setNavState(navAt(Page::Gain));
    give(p, juce::MemoryBlock());
    CHECK(p.navState() == navAt(Page::Connect));
}

TEST_CASE("while the window is open, a state from the host leaves the page alone", "[plugin][nav]")
{
    const juce::ScopedJuceInitialiser_GUI gui;
    namespace nav = miciri::nav;
    using nav::Page;
    // 撤销、载入预设时窗口开着：页面不跟着跳，处理器也不改记着的页面，关窗再开不会落在用户没停过的页面上
    const auto onReport = bytesOf(gainDone("report"));
    MiciriProcessor p;
    p.editorOpened();
    p.setNavState(navAt(Page::Gain));
    give(p, onReport);
    CHECK(p.navState() == navAt(Page::Gain));
    CHECK(runsOf(p, StepId::Gain) == 1); // 结果照样读回
    p.editorClosed();
    give(p, onReport);
    CHECK(p.navState() == navAt(Page::Report));
}
