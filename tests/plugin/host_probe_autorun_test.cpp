// SPDX-License-Identifier: GPL-3.0-or-later
//
// 带探针的处理器跑自动操作脚本（本目标定义 MICIRI_HOST_PROBE）：没有编辑器，假宿主在另一个线程上按块喂音频，
// 测试线程跑消息循环（探针的定时器在那里执行动作、写文件），再读输出目录里的文件。
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <functional>
#include <string>
#include <thread>

#include "HostProbeTestSupport.h"
#include "config/Thresholds.h"
#include "core/voice/VoiceSynth.h"
#include "plugin/HostProbe.h"
#include "plugin/MiciriProcessor.h"

namespace
{
namespace fs = std::filesystem;
namespace probe = miciri::probe;
using miciri::MiciriProcessor;
using namespace miciri::probe_test;
using Clock = std::chrono::steady_clock;

constexpr double kRate = 48000.0;
constexpr int kBlock = 480; // 10 ms：秒数整除，样本秒好算

void configure(MiciriProcessor& p)
{
    juce::AudioProcessor::BusesLayout layout;
    layout.inputBuses.add(juce::AudioChannelSet::stereo());
    layout.outputBuses.add(juce::AudioChannelSet::stereo());
    REQUIRE(p.setBusesLayout(layout));
    p.prepareToPlay(kRate, kBlock);
}

void writeText(const fs::path& file, const std::string& text)
{
    std::ofstream out(file, std::ios::binary);
    out << text;
}

// 喂 blocks 块正弦（两路不同的相位，像一个说话的声音那样有内容）；speed 是相对实时的倍数，0 表示尽快
void feed(MiciriProcessor& p, int blocks, double speed, std::atomic<bool>* stop = nullptr)
{
    juce::AudioBuffer<float> b(2, kBlock);
    juce::MidiBuffer midi;
    const auto start = Clock::now();
    static std::int64_t phase = 0;
    for (int n = 0; n < blocks && (stop == nullptr || !stop->load()); ++n)
    {
        for (int ch = 0; ch < 2; ++ch)
            for (int i = 0; i < kBlock; ++i)
                b.getWritePointer(ch)[i] = static_cast<float>(
                    0.1 * std::sin(2.0 * 3.141592653589793 * 220.0 * static_cast<double>(phase + i) / kRate + ch));
        phase += kBlock;
        p.processBlock(b, midi);
        if (speed > 0.0)
            std::this_thread::sleep_until(start + std::chrono::duration<double>((n + 1) * kBlock / (kRate * speed)));
    }
}

// 在测试线程上跑消息循环，直到条件成立或超时
bool dispatchUntil(const std::function<bool()>& ok, int timeoutMs)
{
    const auto until = Clock::now() + std::chrono::milliseconds(timeoutMs);
    while (Clock::now() < until)
    {
        if (ok())
            return true;
        juce::MessageManager::getInstance()->runDispatchLoopUntil(20);
    }
    return ok();
}

void dispatchFor(int ms)
{
    juce::MessageManager::getInstance()->runDispatchLoopUntil(ms);
}

std::string pidFile(const std::string& stem)
{
    return stem + "-pid" + std::to_string(probe::currentPid()) + ".json";
}

juce::var at(const juce::var& v, std::initializer_list<const char*> path)
{
    juce::var cur = v;
    for (const char* key : path)
        cur = cur.getProperty(key, {});
    return cur;
}

juce::String str(const juce::var& v, std::initializer_list<const char*> path)
{
    return at(v, path).toString();
}

// 喂完一段音频后等分析线程收尾的上限：留足余量，负载高的机器上也不会因为慢一点就判失败
constexpr int kPhraseWaitMs = 5000;

// 按接近实时的速度喂合成信号，同时让探针定时器在测试线程照常执行。
void feedPhraseAudio(MiciriProcessor& p, const std::vector<double>& samples)
{
    juce::AudioBuffer<float> b(2, kBlock);
    juce::MidiBuffer midi;
    const auto start = Clock::now();
    for (std::size_t i = 0; i < samples.size(); i += kBlock)
    {
        const auto n = std::min(samples.size() - i, static_cast<std::size_t>(kBlock));
        b.setSize(2, static_cast<int>(n), false, false, true);
        for (int ch = 0; ch < 2; ++ch)
            for (std::size_t j = 0; j < n; ++j)
                b.getWritePointer(ch)[j] = static_cast<float>(samples[i + j]);
        p.processBlock(b, midi);
        dispatchFor(1);
        std::this_thread::sleep_until(start +
                                      std::chrono::duration<double>(static_cast<double>(i + n) / (kRate * 1.2)));
    }
}
} // namespace

TEST_CASE("the probe navigates while closed and records reference and comparison takes", "[plugin][probe][autorun]")
{
    using namespace miciri;
    EnvCleanup cleanup;
    TempDir scriptDir;
    TempDir out;
    const auto script = scriptDir.path() / "script.json";
    const auto finalFile = out.path() / pidFile("final");
    const auto refFile = out.path() / pidFile("phrase-ref-002");
    const auto takeOne = out.path() / pidFile("phrase-check-003");
    const auto takeTwo = out.path() / pidFile("phrase-check-004");
    const auto stopFile = out.path() / pidFile("phrase-check-005");
    writeText(script, R"({"schema":1,"actions":[
        {"at":0,"do":"setNav","arg":"gain"},
        {"at":0,"do":"stopPhraseLoop"},
        {"at":0.02,"do":"setNav","arg":"phrase"},
        {"at":0.02,"do":"startStep","arg":"connect"},
        {"at":0.02,"do":"cancelStep"},
        {"at":0.02,"do":"startPhraseRef"},
        {"at":0.02,"do":"startPhraseCheck"},
        {"at":21,"do":"stopPhraseLoop"},
        {"at":21,"do":"deletePhraseRef"},
        {"at":21,"do":"startPhraseCheck"}]})");
    setEnvVar(kScriptEnv, script);
    setEnvVar(kOutEnv, out.path());
    juce::ScopedJuceInitialiser_GUI gui;
    MiciriProcessor p;
    configure(p);

    const nav::State initial{nav::Page::Room, true, true, {core::StepId::Gain}, 2};
    p.setNavState(initial);
    p.editorOpened();
    feed(p, 1, 0.0);
    dispatchFor(150);
    p.editorClosed();
    CHECK(p.navState() == initial);
    feed(p, 1, 0.0);
    REQUIRE(
        dispatchUntil([&] { return p.session().view().phrase.mode == core::PhraseMode::Reference; }, kPhraseWaitMs));
    const nav::State phrase{nav::Page::Phrase, false, false, {}, std::nullopt};
    CHECK(p.navState() == phrase);
    CHECK(fs::exists(out.path() / pidFile("step-connect-001")));

    const double speechAt = thr::phrase::silence_drop_s + 0.2;
    auto take = testing::whiteNoise(static_cast<std::size_t>((thr::phrase::silence_drop_s + 4.8) * kRate), 0.00004, 12);
    for (int i = 0; i < 4; ++i)
    {
        const double start = speechAt + i * 0.87;
        const double hz = 120.0 + i * 20.0;
        testing::addVowel(take, kRate, start, 0.72, hz, 0.12);
        testing::addSineBand(take, kRate, 6400.0, 7000.0, hz, 0.28, start, start + 0.72, 64);
    }
    feedPhraseAudio(p, take);
    feedPhraseAudio(p, take);
    REQUIRE(dispatchUntil([&] { return fs::exists(refFile); }, kPhraseWaitMs));
    const auto ref = parseFile(refFile);
    CHECK(static_cast<bool>(at(ref, {"phrase", "hasReference"})));
    CHECK(str(ref, {"phrase", "status"}) == "done");
    CHECK(at(ref, {"results", "phrase"}).isVoid());
    REQUIRE(dispatchUntil([&] { return p.session().view().phrase.mode == core::PhraseMode::Compare; }, kPhraseWaitMs));

    feedPhraseAudio(p, take);
    REQUIRE(dispatchUntil([&] { return fs::exists(takeOne); }, kPhraseWaitMs));
    feedPhraseAudio(p, take);
    REQUIRE(dispatchUntil([&] { return fs::exists(takeTwo); }, kPhraseWaitMs));
    CHECK(intField(at(parseFile(takeOne), {"phrase"}), "takeIndex") == 1);
    CHECK(intField(at(parseFile(takeTwo), {"phrase"}), "takeIndex") == 2);
    CHECK(str(parseFile(takeTwo), {"completion"}) == "take-published");

    feedPhraseAudio(p, std::vector<double>(static_cast<std::size_t>(kRate)));
    REQUIRE(dispatchUntil([&] { return fs::exists(stopFile); }, kPhraseWaitMs));
    const auto stopped = parseFile(stopFile);
    CHECK(str(stopped, {"completion"}) == "left-running");
    CHECK(str(stopped, {"phrase", "status"}) == "done");
    CHECK(at(stopped, {"results", "phrase"}).isObject());
    CHECK(static_cast<double>(at(stopped, {"doneSec"})) >= 21.0);
    REQUIRE(dispatchUntil([&] { return !p.session().view().phrase.hasReference; }, kPhraseWaitMs));
    // 等 worker 退出并让脚本记完最后一个回执，再写 final。
    dispatchFor(150);
    p.releaseResources();
    const auto final = parseFile(finalFile);
    const auto* actions = at(final, {"actions"}).getArray();
    REQUIRE(actions != nullptr);
    REQUIRE(actions->size() == 10);
    CHECK(str((*actions)[1], {"reply", "reason"}) == "no-phase");
    CHECK(intField((*actions)[6], "busyReplies") > 0);
    CHECK(static_cast<bool>(at((*actions)[7], {"reply", "ok"})));
    CHECK(static_cast<bool>(at((*actions)[8], {"reply", "ok"})));
    CHECK(str((*actions)[9], {"reply", "reason"}) == "no-reference");
}

TEST_CASE("without an editor, the script runs the steps by processed time and each finished step is written",
          "[plugin][probe][autorun]")
{
    EnvCleanup cleanup;
    TempDir scriptDir;
    TempDir out;
    const auto script = scriptDir.path() / "script.json";
    // gain 在 connect 进行中就到期：回 busy，等 connect 结束再开始；随后立即取消
    writeText(script, R"({"schema":1,"actions":[
        {"at":0,"do":"setMicType","arg":"condenser"},
        {"at":0.1,"do":"startStep","arg":"connect"},
        {"at":0.2,"do":"startStep","arg":"gain"},
        {"at":0.3,"do":"cancelStep"}]})");
    setEnvVar(kScriptEnv, script);
    setEnvVar(kOutEnv, out.path());
    juce::ScopedJuceInitialiser_GUI gui;

    const auto connectFile = out.path() / pidFile("step-connect-001");
    const auto gainFile = out.path() / pidFile("step-gain-002");
    const auto finalFile = out.path() / pidFile("final");
    {
        MiciriProcessor p;
        configure(p);
        CHECK(fs::is_empty(out.path())); // 构造与 prepare 都不写 step/final 文件

        // 接通步要 6 秒音频；按 1.25 倍实时喂（快于实时 1.5 倍以上会被判成离线渲染而作废）
        std::atomic<bool> stop{false};
        std::thread audio([&] { feed(p, 800, 1.25, &stop); });
        const bool both = dispatchUntil([&] { return fs::exists(gainFile); }, 30000);
        stop = true;
        audio.join();
        REQUIRE(both);

        const auto connect = parseFile(connectFile);
        REQUIRE(connect.isObject());
        CHECK(intField(connect, "schema") == 1);
        CHECK(str(connect, {"kind"}) == "step");
        CHECK(str(connect, {"step"}) == "connect");
        CHECK(intField(connect, "seq") == 1);
        CHECK(intField(connect, "pid") == probe::currentPid());
        CHECK(str(connect, {"outcome"}) == "done");
        CHECK(static_cast<double>(connect.getProperty("processedSec", 0)) >= 6.1);
        CHECK(str(connect, {"script", "state"}) == "ok");
        // 快照：与桥同一份 Session JSON，这一步做完了；没有编辑器才有的界面字段
        CHECK(str(connect, {"snapshot", "steps", "connect", "status"}) == "done");
        CHECK(static_cast<int>(at(connect, {"snapshot", "steps", "connect", "runs"})) == 1);
        CHECK(str(connect, {"snapshot", "micType"}) == "condenser");
        CHECK(static_cast<double>(at(connect, {"snapshot", "device", "sampleRate"})) == kRate);
        CHECK(at(connect, {"snapshot", "results", "noSignal"}).isObject());
        CHECK_FALSE(at(connect, {"snapshot"}).getDynamicObject()->hasProperty("lang"));
        // 证据：与 getEvidence 的回执相同
        CHECK(static_cast<bool>(at(connect, {"evidence", "ok"})));
        CHECK(str(connect, {"evidence", "evidence", "stepId"}) == "connect");
        // 包络的逐格采样是录音派生的波形，不写进探针文件（只跟着结果存进工程）：只留格宽与格数
        const auto envelope = at(connect, {"evidence", "evidence", "envelope"});
        CHECK(static_cast<int>(envelope.getProperty("cells", 0)) > 0);
        CHECK(static_cast<double>(envelope.getProperty("hopSec", 0)) > 0.0);
        CHECK_FALSE(envelope.getDynamicObject()->hasProperty("min"));
        CHECK_FALSE(envelope.getDynamicObject()->hasProperty("max"));
        CHECK(intField(connect, "errors") == 0);
        CHECK(at(connect, {"lastError"}).isVoid());
        CHECK(intField(connect, "pendingWrites") == 0);
        // 动作日志：前两个执行完；gain 在等，已经回过 busy
        const auto* actions = at(connect, {"actions"}).getArray();
        REQUIRE(actions != nullptr);
        REQUIRE(actions->size() == 2);
        CHECK(str((*actions)[0], {"do"}) == "setMicType");
        CHECK(static_cast<bool>(at((*actions)[0], {"reply", "ok"})));
        CHECK(static_cast<double>(at((*actions)[1], {"doneSec"})) >= 0.1);
        CHECK(str(connect, {"waiting", "arg"}) == "gain");
        CHECK(static_cast<int>(at(connect, {"waiting", "busyReplies"})) >= 1);

        const auto gain = parseFile(gainFile);
        REQUIRE(gain.isObject());
        CHECK(str(gain, {"outcome"}) == "cancelled");
        CHECK(str(gain, {"snapshot", "steps", "gain", "status"}) == "idle");
        CHECK(str(gain, {"snapshot", "steps", "connect", "status"}) == "done");
        CHECK_FALSE(static_cast<bool>(at(gain, {"evidence", "ok"})));
        CHECK(str(gain, {"evidence", "reason"}) == "no-evidence");
        const auto* all = at(gain, {"actions"}).getArray();
        REQUIRE(all != nullptr);
        REQUIRE(all->size() == 4);
        CHECK(static_cast<int>(at((*all)[2], {"busyReplies"})) >= 1);
        CHECK(static_cast<double>(at((*all)[2], {"doneSec"})) >= 6.1); // 等到 connect 收尾才开始
        CHECK(static_cast<bool>(at((*all)[2], {"reply", "ok"})));
        CHECK(at(gain, {"waiting"}).isVoid());

        p.releaseResources();
        const auto fin = parseFile(finalFile);
        REQUIRE(fin.isObject());
        CHECK(str(fin, {"kind"}) == "final");
        CHECK(str(fin, {"reason"}) == "release");
        CHECK(intField(fin, "stepFiles") == 2);
        CHECK(static_cast<int>(at(fin, {"script", "remaining"})) == 0);
        CHECK(at(fin, {"actions"}).getArray()->size() == 4);
    }
    CHECK(str(parseFile(finalFile), {"reason"}) == "destroy"); // 析构时再写一次
}

TEST_CASE("an unusable script runs nothing and the final file says why", "[plugin][probe][autorun]")
{
    EnvCleanup cleanup;
    TempDir scriptDir;
    TempDir out;
    const auto script = scriptDir.path() / "script.json";
    writeText(script, R"({"schema":1,"actions":[{"at":0,"do":"setMicType","arg":"usb"},{"at":0.1,"do":"fly"}]})");
    setEnvVar(kScriptEnv, script);
    setEnvVar(kOutEnv, out.path());
    juce::ScopedJuceInitialiser_GUI gui;

    MiciriProcessor p;
    configure(p);
    feed(p, 50, 0.0);
    dispatchFor(300);
    p.releaseResources();
    CHECK(p.micType() == 0); // 合规的第一个动作也没执行
    CHECK_FALSE(p.session().running());

    const auto fin = parseFile(out.path() / pidFile("final"));
    REQUIRE(fin.isObject());
    CHECK(str(fin, {"script", "state"}) == "error");
    CHECK(str(fin, {"script", "error"}).contains("unknown action"));
    CHECK(at(fin, {"actions"}).getArray()->isEmpty());
    CHECK(intField(fin, "stepFiles") == 0);
    CHECK(str(fin, {"snapshot", "micType"}) == "unknown");
}

TEST_CASE("actions wait for processed samples, not for the wall clock", "[plugin][probe][autorun]")
{
    EnvCleanup cleanup;
    TempDir scriptDir;
    const auto script = scriptDir.path() / "script.json";
    writeText(script, R"({"schema":1,"actions":[{"at":0.5,"do":"setMicType","arg":"dynamic"}]})");
    setEnvVar(kScriptEnv, script); // 只给脚本、不给输出目录：照样执行
    juce::ScopedJuceInitialiser_GUI gui;

    MiciriProcessor p;
    configure(p);
    dispatchFor(700); // 墙钟过了 0.5 秒，但一个样本都没处理
    CHECK(p.micType() == 0);
    feed(p, 40, 0.0); // 0.4 秒
    dispatchFor(300);
    CHECK(p.micType() == 0);
    feed(p, 10, 0.0); // 一共 0.5 秒
    CHECK(dispatchUntil([&] { return p.micType() != 0; }, 2000));
    CHECK(p.micType() == 1); // dynamic
}

TEST_CASE("with automatic phases, the phase actions are answered no-phase at once and hold nothing up",
          "[plugin][probe][autorun]")
{
    EnvCleanup cleanup;
    TempDir scriptDir;
    TempDir out;
    const auto script = scriptDir.path() / "script.json";
    // 不写 phases：增益步一直在跑（要 8 秒），startPhase 不回 busy、不等这一步跑完
    writeText(script, R"({"schema":1,"actions":[
        {"at":0,"do":"startStep","arg":"gain"},
        {"at":0.3,"do":"startPhase"},
        {"at":0.4,"do":"endPhase"},
        {"at":0.45,"do":"backPhase"},
        {"at":0.5,"do":"redoPhase"},
        {"at":0.55,"do":"finishPhase"},
        {"at":0.6,"do":"cancelStep"}]})");
    setEnvVar(kScriptEnv, script);
    setEnvVar(kOutEnv, out.path());
    juce::ScopedJuceInitialiser_GUI gui;
    {
        MiciriProcessor p;
        configure(p);
        std::atomic<bool> stop{false};
        std::thread audio([&] { feed(p, 150, 1.25, &stop); });
        const bool all = dispatchUntil([&] { return fs::exists(out.path() / pidFile("step-gain-001")); }, 10000);
        stop = true;
        audio.join();
        REQUIRE(all);
        p.releaseResources();
    }
    const auto fin = parseFile(out.path() / pidFile("final"));
    REQUIRE(fin.isObject());
    const auto* actions = at(fin, {"actions"}).getArray();
    REQUIRE(actions != nullptr);
    REQUIRE(actions->size() == 7);
    for (int i = 1; i <= 5; ++i)
    {
        CHECK(str((*actions)[i], {"reply", "reason"}) == "no-phase");
        CHECK(static_cast<int>(at((*actions)[i], {"busyReplies"})) == 0);
    }
    // 没有等增益步跑完（约 8 秒）。不卡在下一个动作的 0.6 秒：动作在消息线程上按拍执行，
    // 慢的 runner 上会比排定的样本秒晚几十毫秒，离 0.55 秒排定的这一个只有 0.05 秒余量
    CHECK(static_cast<double>(at((*actions)[1], {"doneSec"})) < 0.6);
    CHECK(static_cast<double>(at((*actions)[5], {"doneSec"})) < 2.0);
    CHECK(static_cast<bool>(at((*actions)[6], {"reply", "ok"})));
    CHECK(str(fin, {"snapshot", "steps", "gain", "status"}) == "idle"); // 是取消的，不是跑完的
}

TEST_CASE("a script with manual phases hands the session manual phases, and the replies say so",
          "[plugin][probe][autorun]")
{
    EnvCleanup cleanup;
    TempDir scriptDir;
    TempDir out;
    const auto script = scriptDir.path() / "script.json";
    // 增益步的第一段随 startStep 开始：0.5 秒时还没收够有声秒数，也没有在等开始的一段。
    // finishPhase 写在增益步里：只有方向步会停住，当场回 no-phase，不等这一步跑完
    writeText(script, R"({"schema":1,"phases":"manual","actions":[
        {"at":0,"do":"startStep","arg":"gain"},
        {"at":0.5,"do":"endPhase"},
        {"at":0.55,"do":"finishPhase"},
        {"at":0.6,"do":"startPhase"},
        {"at":0.65,"do":"backPhase"},
        {"at":0.7,"do":"cancelStep"}]})");
    setEnvVar(kScriptEnv, script);
    setEnvVar(kOutEnv, out.path());
    juce::ScopedJuceInitialiser_GUI gui;
    {
        MiciriProcessor p;
        configure(p);
        std::atomic<bool> stop{false};
        std::thread audio([&] { feed(p, 150, 1.25, &stop); });
        const bool all = dispatchUntil([&] { return fs::exists(out.path() / pidFile("step-gain-001")); }, 10000);
        stop = true;
        audio.join();
        REQUIRE(all);
        p.releaseResources();
    }
    const auto fin = parseFile(out.path() / pidFile("final"));
    REQUIRE(fin.isObject());
    CHECK(str(fin, {"script", "state"}) == "ok");
    const auto* actions = at(fin, {"actions"}).getArray();
    REQUIRE(actions != nullptr);
    REQUIRE(actions->size() == 6);
    CHECK(static_cast<bool>(at((*actions)[0], {"reply", "ok"})));
    CHECK(str((*actions)[1], {"reply", "reason"}) == "not-enough"); // 自动推进时这里是 no-phase
    CHECK(str((*actions)[2], {"reply", "reason"}) == "no-phase");
    CHECK(static_cast<int>(at((*actions)[2], {"busyReplies"})) == 0);
    CHECK(str((*actions)[3], {"reply", "reason"}) == "no-phase");
    CHECK(str((*actions)[4], {"reply", "reason"}) == "no-phase"); // 增益步没有上一段，不等
    CHECK(static_cast<bool>(at((*actions)[5], {"reply", "ok"})));
}
