// SPDX-License-Identifier: GPL-3.0-or-later
//
// 宿主探针在消息线程上的那一半（只在测试构建里编进插件）。见 HostProbeRunner.h。
#include "HostProbeRunner.h"

#include <array>
#include <exception>
#include <initializer_list>
#include <string_view>

#include "BridgeApi.h"
#include "BridgeSnapshot.h"
#include "MiciriProcessor.h"
#include "session/Evidence.h"

namespace miciri
{
namespace
{
namespace fs = std::filesystem;

// 写失败、排队重试的文件最多留这么多份（输出目录一直写不进时不让内存涨下去）
constexpr std::size_t kPendingMax = 256;

constexpr const char* kBadStep = "bad-step";
constexpr const char* kBadArg = "bad-arg";
constexpr const char* kBusy = "busy";
constexpr const char* kDisabled = "disabled";
constexpr const char* kNoEvidence = "no-evidence";
constexpr const char* kNoPhase = "no-phase";
constexpr const char* kNoReference = "no-reference";
constexpr const char* kNotEnough = "not-enough";

constexpr bool isReason(std::string_view name)
{
    for (const auto& r : bridge::kReasons)
        if (r == name)
            return true;
    return false;
}
static_assert(isReason(kBadStep) && isReason(kBadArg) && isReason(kBusy) && isReason(kDisabled) &&
                  isReason(kNoEvidence) && isReason(kNoPhase) && isReason(kNoReference) && isReason(kNotEnough),
              "回执与桥相同：原因必须出现在 BridgeApi.h 的 kReasons 里");

probe::Reply startReply(session::Session::Start start)
{
    switch (start)
    {
    case session::Session::Start::Ok:
        return {};
    case session::Session::Start::Busy:
        return {false, kBusy};
    case session::Session::Start::NoReference:
        return {false, kNoReference};
    case session::Session::Start::Disabled:
    case session::Session::Start::Failed:
        return {false, kDisabled};
    }
    return {false, kDisabled};
}

juce::String wire(std::string_view v)
{
    return juce::String(v.data(), v.size());
}

// 参数是某个枚举的线上名字：返回下标，不认识返回 -1（与桥的判断相同）
template<std::size_t N>
int wireIndex(const std::string& arg, const std::array<std::string_view, N>& names)
{
    for (std::size_t i = 0; i < N; ++i)
        if (names[i] == arg)
            return static_cast<int>(i);
    return -1;
}

juce::var makeObject(std::initializer_list<std::pair<const char*, juce::var>> fields)
{
    auto* obj = new juce::DynamicObject();
    for (const auto& f : fields)
        obj->setProperty(f.first, f.second);
    return juce::var(obj);
}

juce::var parseJson(const std::string& text)
{
    return juce::JSON::parse(juce::String::fromUTF8(text.data(), static_cast<int>(text.size())));
}

juce::var orNull(const std::optional<double>& v)
{
    return v ? juce::var(*v) : juce::var();
}

juce::String pidSuffix()
{
    return "-pid" + juce::String(probe::currentPid()) + ".json";
}
} // namespace

std::unique_ptr<ProbeRunner> ProbeRunner::create(MiciriProcessor& processor, const std::atomic<std::uint64_t>& samples)
{
    try
    {
        auto reporter = probe::Reporter::fromEnvironment(probe::counters());
        auto script = probe::scriptPathFromEnvironment();
        auto out = probe::outputDirFromEnvironment();
        if (reporter == nullptr && !script && !out)
            return nullptr;
        return std::unique_ptr<ProbeRunner>(
            new ProbeRunner(processor, samples, std::move(reporter), std::move(script), std::move(out)));
    }
    catch (...)
    {
        return nullptr; // 探针出错不能让插件加载失败
    }
}

ProbeRunner::ProbeRunner(MiciriProcessor& processor, const std::atomic<std::uint64_t>& samples,
                         std::unique_ptr<probe::Reporter> reporter, std::optional<fs::path> scriptPath,
                         std::optional<fs::path> outDir)
    : processor_(processor), samples_(samples), reporter_(std::move(reporter)), outDir_(std::move(outDir)),
      hostName_(juce::PluginHostType().getHostDescription())
{
    if (scriptPath)
    {
        scripted_ = true;
        auto script = probe::loadScript(*scriptPath);
        scriptError_ = script.error; // 不可用的脚本一个动作也不执行，原因写进输出文件
        scriptActions_ = script.actions.size();
        scheduler_ = probe::Scheduler(std::move(script.actions));
        // 有脚本时按脚本分段：缺省 auto，各段首尾相接，宿主测试的时间轴与手动开始之前相同
        manualPhases_ = script.manualPhases;
        processor_.session().setPhaseControl(manualPhases_ ? session::PhaseControl::Manual
                                                           : session::PhaseControl::Auto);
    }
    if (scripted_ || outDir_)
        intervalMs_ = kActionIntervalMs;
    startTimer(intervalMs_);
}

ProbeRunner::~ProbeRunner()
{
    stopTimer();
    const std::lock_guard<std::mutex> lock(mutex_);
    if (reporter_ != nullptr)
        reporter_->flush();
    finalReport("destroy");
}

void ProbeRunner::prepared() noexcept
{
    const std::lock_guard<std::mutex> lock(mutex_);
    clock_.prepare(samples_.load(std::memory_order_relaxed), processor_.deviceInfo().sampleRate);
    if (reporter_ != nullptr)
        reporter_->flush();
}

void ProbeRunner::released() noexcept
{
    const std::lock_guard<std::mutex> lock(mutex_);
    if (reporter_ != nullptr)
        reporter_->flush();
    finalReport("release");
}

void ProbeRunner::timerCallback()
{
    const std::lock_guard<std::mutex> lock(mutex_);
    msSinceReport_ += intervalMs_;
    if (reporter_ != nullptr && msSinceReport_ >= probe::kWriteIntervalMs)
    {
        msSinceReport_ = 0;
        reporter_->tick();
    }
    if (!scripted_ && !outDir_)
        return;
    try
    {
        pollStep(); // 先收已经结束的那一步，再执行到期的动作
        pollPhrase();
        scheduler_.advance(processedSec(), [this](const probe::Action& a) { return execute(a); });
        flushPending();
    }
    catch (const std::exception& e)
    {
        noteError(e.what()); // 探针出错不影响插件：记下来，下一拍照常再来
    }
    catch (...)
    {
        noteError("unknown exception");
    }
}

void ProbeRunner::noteError(const char* what)
{
    ++errors_;
    lastError_ = what != nullptr ? what : "";
}

std::optional<double> ProbeRunner::processedSec() const
{
    return clock_.seconds(samples_.load(std::memory_order_relaxed));
}

// 回执与编辑器里的桥处理相同（见 MiciriEditor.cpp 的 handleBridgeCall）；只是不推快照
probe::Reply ProbeRunner::execute(const probe::Action& a)
{
    auto& s = processor_.session();
    switch (a.op)
    {
    case probe::Op::SetMicType:
        if (!processor_.setMicType(wireIndex(a.arg, core::kMicTypeNames)))
            return {false, kBadArg};
        return {};
    case probe::Op::StartStep: {
        const int index = wireIndex(a.arg, core::kStepIdNames);
        if (index < 0)
            return {false, kBadStep};
        // 先收已经结束的那一步。最近一眼还有一步在跑就回 busy（桥此刻也会这么回），下一拍再试：
        // 这样新的一步开始时，上一步的 step 文件一定已经写了，不会在动作执行到一半时补写
        pollStep();
        if (watch_)
            return {false, kBusy};
        const auto id = static_cast<core::StepId>(index);
        const auto runsBefore = s.view().runs[static_cast<std::size_t>(index)];
        switch (s.startStep(id, processor_.offlineRendering()))
        {
        case session::Session::Start::Busy:
            return {false, kBusy};
        case session::Session::Start::Disabled:
        case session::Session::Start::Failed:
        case session::Session::Start::NoReference:
            return {false, kDisabled};
        case session::Session::Start::Ok:
            break;
        }
        watch_ = Watch{id, runsBefore, false};
        return {};
    }
    case probe::Op::CancelStep:
        // 取消也会作废正在跑的参考句，并把结果恢复成开始前的样子：先把已经发布的那一遍写出来
        pollPhrase();
        if (watch_)
            watch_->cancelIssued = true;
        s.cancelStep();
        return {};
    case probe::Op::ReportChange: {
        const int index = wireIndex(a.arg, core::kChangeKindNames);
        if (index < 0)
            return {false, kBadArg};
        s.reportChange(static_cast<core::ChangeKind>(index));
        return {};
    }
    case probe::Op::DismissChannelPrompt:
        s.dismissChannelPrompt();
        return {};
    case probe::Op::StartPhase:
        // 手动开始时，上一段还在进行就回 busy、下一拍再试，脚本可以把 startPhase 写在上一段收完之前；
        // 自动推进时没有可以开始的段，直接回 no-phase，不拖住后面的动作
        switch (s.startPhase())
        {
        case session::Session::Phase::Ok:
            return {};
        case session::Session::Phase::NotEnough:
        case session::Session::Phase::NoPhase:
            break;
        }
        return {false, manualPhases_ && s.running() ? kBusy : kNoPhase};
    case probe::Op::EndPhase:
        switch (s.endPhase())
        {
        case session::Session::Phase::Ok:
            return {};
        case session::Session::Phase::NotEnough:
            return {false, kNotEnough};
        case session::Session::Phase::NoPhase:
            break;
        }
        return {false, kNoPhase};
    case probe::Op::BackPhase:
        // 回到上一段只在此刻能回时有效，不等：回 no-phase 记下，接着往下走
        return s.backPhase() == session::Session::Phase::Ok ? probe::Reply{} : probe::Reply{false, kNoPhase};
    case probe::Op::RedoPhase:
    case probe::Op::FinishPhase: {
        // 重测与完成只在方向步收完停住时有效。方向步正在收一段时回 busy、每一拍重试，脚本可以写在最后一段收完之前；
        // 别的步骤在跑、方向步在等开始时停不住（要的 startPhase 又排在它后面），
        // 当场回 no-phase，不拖住后面的动作
        const auto r = a.op == probe::Op::RedoPhase ? s.redoPhase() : s.finishPhase();
        if (r == session::Session::Phase::Ok)
            return {};
        const auto view = s.view();
        const bool collecting =
            view.steps[static_cast<std::size_t>(core::StepId::Direction)].status == core::StepStatus::Running &&
            !view.live.waiting;
        return {false, manualPhases_ && collecting ? kBusy : kNoPhase};
    }
    case probe::Op::StartPhraseRef:
    case probe::Op::StartPhraseCheck: {
        pollStep();
        pollPhrase();
        if (watch_ || phraseWatch_)
            return {false, kBusy};
        const bool ref = a.op == probe::Op::StartPhraseRef;
        const auto before = s.view().phrase;
        const auto reply = startReply(ref ? s.startPhraseRef(processor_.offlineRendering())
                                          : s.startPhraseCheck(processor_.offlineRendering()));
        if (reply.ok)
            phraseWatch_ = PhraseWatch{ref ? core::PhraseMode::Reference : core::PhraseMode::Compare, before.loopSeq,
                                       before.takeIndex};
        return reply;
    }
    case probe::Op::StopPhraseLoop:
        return s.stopPhraseLoop() == session::Session::Phase::Ok ? probe::Reply{} : probe::Reply{false, kNoPhase};
    case probe::Op::DeletePhraseRef:
        pollPhrase(); // 先写结束时的参考和结果，再让删除动作清掉它们
        return phraseWatch_ ? probe::Reply{false, kBusy} : startReply(s.deletePhraseRef());
    case probe::Op::SetNav: {
        const int index = wireIndex(a.arg, bridge::kNavPageNames);
        if (index < 0)
            return {false, kBadArg};
        if (!processor_.editorIsOpen())
            processor_.setNavState({static_cast<nav::Page>(index), false, false, {}, std::nullopt});
        return {};
    }
    }
    return {false, kBadArg};
}

// 看一眼 Session：盯着的那一步不在进行了就写它的 step
// 文件；没在盯、但有一步在跑（比如编辑器开着时从界面开始的），就开始盯它
void ProbeRunner::pollStep()
{
    const auto view = processor_.session().view();
    std::optional<core::StepId> running;
    for (std::size_t i = 0; i < session::kStepCount; ++i)
        if (view.steps[i].status == core::StepStatus::Running)
            running = static_cast<core::StepId>(i);
    if (watch_ && running != watch_->id)
        finishStep(view);
    if (!watch_ && running)
        watch_ = Watch{*running, view.runs[static_cast<std::size_t>(*running)], false};
}

void ProbeRunner::finishStep(const session::SessionView& view)
{
    const Watch w = *watch_;
    watch_.reset();
    ++stepFiles_;
    if (!outDir_)
        return;
    const int seq = ++outputSeq_;
    const auto i = static_cast<std::size_t>(w.id);
    // 做完过的次数涨了就是做完；没涨时，探针发过取消的算取消，否则看状态（作废，或被界面取消）
    const char* outcome = view.runs[i] > w.runsAtStart                        ? "done"
                          : w.cancelIssued                                    ? "cancelled"
                          : view.steps[i].status == core::StepStatus::Invalid ? "invalid"
                                                                              : "cancelled";
    auto content = header("step");
    if (auto* o = content.getDynamicObject())
    {
        o->setProperty("seq", seq);
        o->setProperty("step", wire(core::kStepIdNames[i]));
        o->setProperty("outcome", outcome);
        o->setProperty("snapshot", snapshot());
        o->setProperty("evidence", evidenceReply(w.id));
    }
    enqueue("step-" + wire(core::kStepIdNames[i]).toStdString() + "-" +
                juce::String(seq).paddedLeft('0', 3).toStdString() + pidSuffix().toStdString(),
            content);
}

void ProbeRunner::pollPhrase()
{
    const auto view = processor_.session().view();
    const auto& phrase = view.phrase;
    const bool running = phrase.status == core::StepStatus::Running;
    if (phraseWatch_ && !running)
    {
        writePhrase(view, "left-running");
        phraseWatch_.reset();
    }
    else if (phraseWatch_ && phraseWatch_->mode != phrase.mode)
    {
        // 上一次运行在两拍之间结束，另一种模式紧接着开始了（只有编辑器能这样开始，探针自己的开始动作会先收上一次）。
        // 会话里已经是新运行的状态，旧运行没有可写的收尾快照：不写文件，免得文件名和内容对不上。
        phraseWatch_.reset();
    }
    if (!running)
        return;
    if (!phraseWatch_)
        phraseWatch_ = PhraseWatch{phrase.mode, phrase.loopSeq, phrase.takeIndex};
    else if (phrase.mode == core::PhraseMode::Compare &&
             (phrase.loopSeq != phraseWatch_->loopSeq || phrase.takeIndex != phraseWatch_->takeIndex))
    {
        writePhrase(view, "take-published");
        phraseWatch_->loopSeq = phrase.loopSeq;
        phraseWatch_->takeIndex = phrase.takeIndex;
    }
}

void ProbeRunner::writePhrase(const session::SessionView& view, const char* completion)
{
    if (!outDir_)
        return;
    // 用判定结束的同一份会话快照，避免工作线程在两次读取之间发布下一遍。
    const auto state = parseJson(session::snapshotJson(view, static_cast<core::MicType>(processor_.micType())));
    const auto result = state.getProperty("results", {}).getProperty("phrase", {});
    const juce::String mode = phraseWatch_->mode == core::PhraseMode::Reference ? "ref" : "check";
    const int seq = ++outputSeq_;
    auto content = header("phrase");
    if (auto* o = content.getDynamicObject())
    {
        o->setProperty("seq", seq);
        o->setProperty("mode", mode);
        o->setProperty("phrase", state.getProperty("phrase", {}));
        o->setProperty("results", makeObject({{"phrase", result}}));
        o->setProperty("doneSec", content.getProperty("processedSec", {}));
        o->setProperty("completion", completion);
    }
    enqueue(("phrase-" + mode + "-" + juce::String(seq).paddedLeft('0', 3) + pidSuffix()).toStdString(), content);
}

// 快照：与编辑器同一个拼装函数，只是不带界面字段（lang、uiScale、guideSeen、langChosen）；
// 也没有墙钟的回调年龄，所以 connect.callbackAgeSec 是 Session 的占位值，fixes 里也没有“没有回调”
juce::var ProbeRunner::snapshot() const
{
    return buildBridgeSnapshot(processor_, hostName_, nullptr, std::nullopt);
}

// 与桥的 getEvidence 回执相同，只是去掉包络的逐格采样（min、max）：它由录音派生，除了跟着结果存进工程（STATE.md）
// 不写盘，探针的文件里也不写。包络只留格宽与格数；事件（时刻、时长、电平）是分析给出的数值，照写
juce::var ProbeRunner::evidenceReply(core::StepId id) const
{
    const auto pack = processor_.session().evidence(id);
    if (pack == nullptr)
        return probe::toVar(probe::Reply{false, kNoEvidence});
    const auto evidence = parseJson(session::evidenceJson(*pack));
    if (auto* o = evidence.getDynamicObject())
        o->setProperty("envelope",
                       makeObject({{"hopSec", pack->hopSec}, {"cells", static_cast<int>(pack->min.size())}}));
    return makeObject({{"ok", true}, {"evidence", evidence}});
}

juce::var ProbeRunner::scriptVar() const
{
    const char* state = !scripted_ ? "none" : scriptError_.empty() ? "ok" : "error";
    auto v = makeObject({{"state", state},
                         {"actions", static_cast<int>(scriptActions_)},
                         {"remaining", static_cast<int>(scheduler_.remaining())}});
    if (!scriptError_.empty())
        v.getDynamicObject()->setProperty("error", juce::String(scriptError_));
    return v;
}

// step 与 final 文件共有的字段
juce::var ProbeRunner::header(const char* kind) const
{
    return makeObject({{"schema", probe::kSchemaVersion},
                       {"kind", kind},
                       {"pid", static_cast<juce::int64>(probe::currentPid())},
                       {"processedSec", orNull(processedSec())},
                       {"script", scriptVar()},
                       {"errors", errors_},
                       {"lastError", errors_ > 0 ? juce::var(juce::String(lastError_)) : juce::var()},
                       {"pendingWrites", static_cast<int>(pending_.size())}});
}

void ProbeRunner::finalReport(const char* reason)
{
    if (!outDir_)
        return;
    try
    {
        pollStep(); // 刚结束的那一步先写它自己的文件
        pollPhrase();
        auto content = header("final");
        if (auto* o = content.getDynamicObject())
        {
            o->setProperty("reason", reason);
            o->setProperty("stepFiles", stepFiles_);
            o->setProperty("snapshot", snapshot());
        }
        enqueue("final" + pidSuffix().toStdString(), content);
        flushPending();
    }
    catch (const std::exception& e)
    {
        noteError(e.what());
    }
    catch (...)
    {
        noteError("unknown exception");
    }
}

// 动作日志放在最后（正在等的那个、已执行的全部），便于人读
void ProbeRunner::enqueue(const std::string& fileName, const juce::var& content)
{
    if (auto* o = content.getDynamicObject())
    {
        const auto& waiting = scheduler_.waiting();
        o->setProperty("waiting", waiting ? probe::toVar(*waiting) : juce::var());
        o->setProperty("actions", probe::actionsVar(scheduler_));
    }
    if (pending_.size() >= kPendingMax) // 输出目录一直写不进：丢掉最早的一份，记进错误，输出里看得见
    {
        noteError(("output queue full, dropped " + pending_.front().first.filename().string()).c_str());
        pending_.erase(pending_.begin());
    }
    pending_.emplace_back(*outDir_ / fs::path(fileName), juce::JSON::toString(content).toStdString() + "\n");
    flushPending();
}

// 按先后写；写不进的（目录不存在、被占着）连同它后面的留到下一拍，保证同名文件后写的覆盖先写的
void ProbeRunner::flushPending()
{
    std::size_t written = 0;
    while (written < pending_.size() && probe::writeFileSerialized(pending_[written].first, pending_[written].second))
        ++written;
    pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(written));
}
} // namespace miciri
