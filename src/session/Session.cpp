// SPDX-License-Identifier: GPL-3.0-or-later
#include "session/Session.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <utility>
#include <vector>

#include "config/Thresholds.h"
#include "decide/Decide.h"
#include "level/Dsp.h"
#include "session/ProjectState.h"

namespace miciri::session
{
using core::RetestReason;
using core::StepId;
using core::StepStatus;
using Clock = std::chrono::steady_clock;

namespace
{
// 工作线程每次最多取多少帧、环空时睡多久。只影响取样的节奏，不影响任何测量（测量按采样计数）。
constexpr std::size_t kChunkFrames = 4096;
constexpr std::chrono::milliseconds kIdlePoll{10};

std::size_t index(StepId id)
{
    return static_cast<std::size_t>(id);
}

std::size_t index(Section s)
{
    return static_cast<std::size_t>(s);
}

void rejudgePhrase(core::PhraseResult& result, core::PhraseChecks checks)
{
    const auto& m = result.measures;
    const auto& v = result.verdict;
    const core::PhraseMeasures delta{m.levelDeltaDb,     m.lowDeltaDb,  m.highDeltaDb, m.alphaDeltaDb,
                                     m.f0DeltaSemitones, m.roomDeltaDb, m.rate};
    core::PhraseMeasures limit;
    limit.levelDb = m.levelLimitDb;
    limit.lowDb = m.lowLimitDb;
    limit.highDb = m.highLimitDb;
    limit.alphaDb = m.alphaLimitDb;
    limit.f0Semitones = m.f0LimitSemitones;
    limit.rate = m.rateLimitLog2;
    const auto check = core::judgePhrase({v.state, delta, limit, v.hint, v.unknownReason}, checks);
    result.verdict = {check.state, check.unknownReason, check.hint, check.statuses};
}

double secondsSince(Clock::time_point t0, Clock::time_point t)
{
    return std::chrono::duration<double>(t - t0).count();
}

bool present(const core::AllResults& r, Section s)
{
    switch (s)
    {
    case Section::NoSignal:
        return r.noSignal.has_value();
    case Section::Channels:
        return r.channels.has_value();
    case Section::Gain:
        return r.gain.has_value();
    case Section::Noise:
        return r.noise.has_value();
    case Section::Hum:
        return r.hum.has_value();
    case Section::DeviceProcessing:
        return r.deviceProcessing.has_value();
    case Section::Reverb:
        return r.reverb.has_value();
    case Section::DirectRatio:
        return r.directRatio.has_value();
    case Section::Plosive:
        return r.plosive.has_value();
    case Section::Sibilance:
        return r.sibilance.has_value();
    case Section::Click:
        return r.click.has_value();
    case Section::Direction:
        return r.direction.has_value();
    case Section::Bandwidth:
        return r.bandwidth.has_value();
    case Section::Phrase:
        return r.phrase.has_value();
    case Section::Distance:
        return r.distance.has_value();
    case Section::Count:
        break;
    }
    return false;
}

template<class T>
bool trusted(const std::optional<T>& r)
{
    return r && r->confidence.level == core::Reliability::Trusted;
}

SectionSet setOf(std::initializer_list<Section> items)
{
    SectionSet s{};
    for (Section i : items)
        s[index(i)] = true;
    return s;
}

void merge(ChangesBetween& into, const ChangesBetween& c)
{
    into.gain = into.gain || c.gain;
    into.room = into.room || c.room;
}

ChangesBetween changesOf(core::ChangeKind kind)
{
    return {kind == core::ChangeKind::Gain, kind == core::ChangeKind::Room};
}

core::DistanceReading readingOf(const std::optional<core::DirectRatioResult>& r)
{
    if (!trusted(r))
        return {};
    return {true, r->measures.drDb, r->measures.lowerBoundOnly};
}

core::DistanceReading readingOf(const std::optional<core::PlosiveResult>& r)
{
    if (!trusted(r))
        return {};
    return {true, r->measures.worstRatioDb, false};
}

// 两次里有一次关了高频项（有效带宽不够），两次都用 3-6 kHz，免得拿不同频带的电平相减
core::DistanceReading readingOf(const std::optional<core::SibilanceResult>& r, bool midHigh)
{
    if (!trusted(r))
        return {};
    return {true, midHigh ? r->measures.midHighDb : r->measures.highDb, false};
}

bool highBandOff(const std::optional<core::SibilanceResult>& r)
{
    return trusted(r) && r->verdict.highBandDisabled;
}
} // namespace

SectionSet staleOnChange(core::ChangeKind kind)
{
    switch (kind)
    {
    case core::ChangeKind::Gain: // 齿音给的是固定增益下的绝对电平，增益一变 A/B 比较就失效；距离要用 SNR 与齿音
        return setOf({Section::Gain, Section::Noise, Section::Hum, Section::Sibilance, Section::Distance,
                      Section::Bandwidth, Section::Phrase});
    case core::ChangeKind::Position:
        return setOf({Section::Gain, Section::Noise, Section::DirectRatio, Section::Plosive, Section::Sibilance,
                      Section::Click, Section::Direction, Section::Distance, Section::Bandwidth, Section::Phrase});
    case core::ChangeKind::Room:
        break;
    }
    SectionSet all{};
    all.fill(true);
    return all;
}

SectionSet staleOnLayoutChange()
{
    return setOf({Section::Gain, Section::Noise, Section::Hum, Section::Distance, Section::Bandwidth}); // 距离要用 SNR
}

bool measuredUnderBadGain(StepId step, const core::AllResults& r, const SectionSet& stale)
{
    if (step != StepId::Quiet && step != StepId::Room && step != StepId::Position)
        return false;
    if (!r.gain || stale[index(Section::Gain)] || r.gain->verdict.digitalClip || r.gain->verdict.maybeFlatTop)
        return true;
    const auto band = r.gain->verdict.band;
    return band == core::GainBand::TooQuiet || band == core::GainBand::TooLoud ||
           (step == StepId::Quiet && band == core::GainBand::Quiet);
}

void forgetStale(StepContext& ctx, const SectionSet& stale)
{
    if (stale[static_cast<std::size_t>(Section::Gain)])
    {
        ctx.speechLevelDbfsA.reset();
        ctx.noiseFloorRms = 0.0;
    }
}

std::optional<StepId> producerOf(Section s)
{
    switch (s)
    {
    case Section::NoSignal:
    case Section::Channels:
        return StepId::Connect;
    case Section::Gain:
        return StepId::Gain;
    case Section::Noise:
    case Section::Hum:
    case Section::DeviceProcessing:
        return StepId::Quiet;
    case Section::Reverb:
        return StepId::Room;
    case Section::Direction:
        return StepId::Direction;
    case Section::DirectRatio:
    case Section::Plosive:
    case Section::Sibilance:
    case Section::Click:
    case Section::Distance:
        return StepId::Position;
    case Section::Bandwidth:
    case Section::Phrase:
    case Section::Count:
        break;
    }
    return std::nullopt;
}

void PositionChangeLog::report(const ChangesBetween& c, bool positionRunning)
{
    merge(since_, c);
    if (positionRunning)
        merge(during_, c);
}

void PositionChangeLog::positionStarted()
{
    during_ = ChangesBetween{};
}

ChangesBetween PositionChangeLog::positionDone()
{
    const ChangesBetween between = since_;
    since_ = during_;
    during_ = ChangesBetween{};
    return between;
}

std::optional<core::DistanceResult> deriveDistance(const core::AllResults& r, const core::AllResults& previous,
                                                   const ChangesBetween& changes, const SectionSet& stale)
{
    core::DistanceEvidence e;
    e.drBefore = readingOf(previous.directRatio);
    e.drNow = readingOf(r.directRatio);
    e.plosiveBefore = readingOf(previous.plosive);
    e.plosiveNow = readingOf(r.plosive);
    const bool midHigh = highBandOff(previous.sibilance) || highBandOff(r.sibilance);
    e.sibilanceBefore = readingOf(previous.sibilance, midHigh);
    e.sibilanceNow = readingOf(r.sibilance, midHigh);
    e.gainChanged = changes.gain;
    e.roomChanged = changes.room;
    // 弱提示只用当前、可信的噪声与 T20：过期的说的是改动之前的链路或房间
    e.snrBad = trusted(r.noise) && !stale[index(Section::Noise)] && r.noise->verdict.band == core::NoiseBand::Bad;
    e.tMidSec = trusted(r.reverb) && !stale[index(Section::Reverb)] ? r.reverb->measures.tMidSec : 0.0;
    core::DistanceResult d = core::decideDistance(e);
    const bool positionDone = r.directRatio || r.plosive || r.sibilance;
    if (!positionDone && d.verdict.kind == core::DistanceCase::Unknown)
        return std::nullopt;
    return d;
}

void refreshDistance(core::AllResults& r, core::AllResults& previous, StepId completed, const ChangesBetween& changes,
                     const SectionSet& stale)
{
    auto old = r.distance;
    r.distance = deriveDistance(r, previous, changes, stale);
    if (!r.distance)
        previous.distance.reset();
    else if (old && (completed == StepId::Position || r.distance->verdict.kind != old->verdict.kind ||
                     r.distance->confidence.level != old->confidence.level))
        previous.distance = std::move(old);
}

struct Session::Worker
{
    StepId id = StepId::Connect;
    core::PhraseMode phraseMode = core::PhraseMode::None;
    std::unique_ptr<StepScript> script;
    double sampleRate = 0.0;
    Clock::time_point armedAt;
    std::atomic<bool> stop{false};
    std::atomic<bool> stopLoop{false}; // 参考句对照：结束循环并保留最近一遍结果
    std::atomic<bool> exited{false}; // run() 已经返回：之后不再碰采集环与状态，join 不会等
    std::atomic<bool> begin{false}; // 用户要开始在等开始的那一段，工作线程喂下一块之前执行
    std::atomic<bool> end{false}; // 用户要结束正在进行的那一段
    std::atomic<bool> back{false}; // 用户要回到上一段
    std::atomic<bool> redo{false}; // 用户要重测收完停住的最后一段
    std::atomic<bool> accept{false}; // 用户要完成收完停住的这一阶段
    std::thread thread;
};

Session::Session(AnalysisHook hook) : hook_(hook)
{
    for (std::size_t i = 0; i < kStepCount; ++i)
        planned_[i] = plannedSeconds(static_cast<StepId>(i));
}

Session::~Session()
{
    const std::lock_guard<std::mutex> control(control_);
    signalStop();
    if (worker_ != nullptr && worker_->thread.joinable())
        worker_->thread.join(); // 只有卸载时会等一次整段分析
}

void Session::setHostTraits(const HostTraits& traits)
{
    const std::lock_guard<std::mutex> lock(state_);
    traits_ = traits;
    bump();
}

// 让工作线程停下、撤销采集，但不等它：整段分析不可中断，控制函数（含宿主的 prepareToPlay）不能被它拖住。
// 它收到停止后不再改状态；complete、invalidate、publishLive 也只认 current_。
void Session::signalStop()
{
    if (worker_ == nullptr)
        return;
    worker_->stop.store(true, std::memory_order_release);
    tap_.disarm();
}

// 回收工作线程，回收不了就返回 false：一步正在跑，或被叫停的那一步可能还在整段分析里（不等它）。
// 自己收尾的那一步（complete、invalidate 之后）马上就退出，等它一下。
// 只有这里之后才会重新 arm 采集环，所以旧线程不会和新的一步抢环。
bool Session::reapWorker()
{
    if (worker_ == nullptr)
        return true;
    if (!worker_->exited.load(std::memory_order_acquire) &&
        (worker_->stop.load(std::memory_order_acquire) || running()))
        return false;
    if (worker_->thread.joinable())
        worker_->thread.join();
    worker_.reset();
    return true;
}

void Session::prepare(double sampleRate, int channels)
{
    const std::lock_guard<std::mutex> control(control_);
    bool rateChanged = false;
    bool layoutChanged = false;
    {
        const std::lock_guard<std::mutex> lock(state_);
        prepared_ = true;
        rateChanged = sampleRate_ > 0.0 && sampleRate != sampleRate_;
        layoutChanged = channels_ > 0 && channels != channels_;
        if (!rateChanged && !layoutChanged && sampleRate_ > 0.0)
            return;
    }
    std::optional<StepId> voided;
    core::PhraseMode voidedPhrase = core::PhraseMode::None;
    if (worker_ != nullptr)
    {
        if (worker_->phraseMode != core::PhraseMode::None)
            voidedPhrase = worker_->phraseMode;
        else
            voided = worker_->id;
        signalStop();
    }
    const std::lock_guard<std::mutex> lock(state_);
    if (voided && current_ == voided)
    {
        StepState& s = steps_[index(*voided)];
        s.status = StepStatus::Invalid;
        s.invalidReason = rateChanged ? RetestReason::RateChanged : RetestReason::LayoutChanged;
        current_.reset();
        live_ = Live{};
    }
    if (voidedPhrase != core::PhraseMode::None && currentPhrase_ == voidedPhrase)
    {
        phrase_.mode = core::PhraseMode::None;
        phrase_.status = StepStatus::Invalid;
        phrase_.invalidReason = rateChanged ? RetestReason::RateChanged : RetestReason::LayoutChanged;
        currentPhrase_ = core::PhraseMode::None;
        live_ = Live{};
    }
    sampleRate_ = sampleRate;
    channels_ = std::max(1, channels);
    hostChanged(rateChanged, layoutChanged);
    bump();
}

void Session::hostChanged(bool rateChanged, bool layoutChanged)
{
    SectionSet hit{};
    if (layoutChanged)
        hit = staleOnLayoutChange();
    if (rateChanged)
        hit.fill(true);
    for (std::size_t i = 0; i < kSectionCount; ++i)
        if (i != index(Section::Bandwidth) && hit[i] && present(results_, static_cast<Section>(i)))
            stale_[i] = true;
    if (rateChanged || layoutChanged)
        expireBandwidth(true);
    forgetStale(context_, hit);
    if (layoutChanged) // 声像规则会改变电平：之后的齿音不能和之前的比
        positionChanges_.report(ChangesBetween{true, false}, false); // 进行中的那一步已经作废
    if (layoutChanged)
    {
        // 声道提示跟着布局走：撤掉，之后的单声道分析用左路
        results_.channels.reset();
        previous_.channels.reset();
        stale_[index(Section::Channels)] = false;
        context_.channel = core::AnalysedChannel::Left;
        channelPromptDismissed_ = false;
    }
}

Session::Start Session::startStep(StepId id, bool hostOffline)
{
    const std::lock_guard<std::mutex> control(control_);
    if (!reapWorker())
        return Start::Busy; // 一步正在跑，或刚取消、作废的那一步还在收尾

    auto worker = std::make_unique<Worker>();
    int channels = 1;
    {
        const std::lock_guard<std::mutex> lock(state_);
        if (current_ || currentPhrase_ != core::PhraseMode::None)
            return Start::Busy;
        if (traits_.validationHost || hostOffline || !prepared_ || sampleRate_ <= 0.0)
            return Start::Disabled;
        StepContext ctx = context_;
        ctx.sampleRate = sampleRate_;
        ctx.stereo = channels_ >= 2;
        ctx.control = phaseControl_;
        worker->id = id;
        worker->sampleRate = sampleRate_;
        worker->script = makeScript(id, ctx, hook_);
        channels = channels_;
        before_ = steps_[index(id)];
        steps_[index(id)] = StepState{StepStatus::Running, RetestReason::None, 0.0};
        current_ = id;
        changedDuring_ = SectionSet{};
        voiceBandwidthChangedDuring_ = false;
        if (id == StepId::Position)
            positionChanges_.positionStarted();
        offlineRender_ = false;
        live_ = worker->script->live();
        runningPlannedSec_ = worker->script->plannedSec();
    }
    // 分配环、起线程都可能失败：失败就回滚，不让这一步一直停在进行中，也不把异常抛给宿主
    try
    {
        tap_.arm(worker->sampleRate, channels, thr::session::capture_buffer_s);
        worker->armedAt = Clock::now();
        worker->thread = std::thread([this, w = worker.get()] {
            run(*w);
            w->exited.store(true, std::memory_order_release);
        });
    }
    catch (...)
    {
        tap_.disarm();
        const std::lock_guard<std::mutex> lock(state_);
        steps_[index(id)] = before_;
        current_.reset();
        live_ = Live{};
        bump();
        return Start::Failed;
    }
    worker_ = std::move(worker);
    bump();
    return Start::Ok;
}

Session::Start Session::startPhraseRef(bool hostOffline)
{
    return startPhrase(core::PhraseMode::Reference, hostOffline);
}

Session::Start Session::startPhraseCheck(bool hostOffline)
{
    return startPhrase(core::PhraseMode::Compare, hostOffline);
}

Session::Start Session::startPhrase(core::PhraseMode mode, bool hostOffline)
{
    const std::lock_guard<std::mutex> control(control_);
    if (!reapWorker())
        return Start::Busy;

    auto worker = std::make_unique<Worker>();
    int channels = 1;
    {
        const std::lock_guard<std::mutex> lock(state_);
        if (current_ || currentPhrase_ != core::PhraseMode::None)
            return Start::Busy;
        if (traits_.validationHost || hostOffline || !prepared_ || sampleRate_ <= 0.0)
            return Start::Disabled;
        // 核心只分析这个范围内的采样率；超出时直接不让开始，免得每遍都“测不出”
        if (sampleRate_ < thr::phrase::sample_rate_hz[0] || sampleRate_ > thr::phrase::sample_rate_hz[1])
            return Start::Disabled;
        if (mode == core::PhraseMode::Compare && !phraseRef_)
            return Start::NoReference;
        StepContext ctx = context_;
        ctx.sampleRate = sampleRate_;
        ctx.stereo = channels_ >= 2;
        worker->phraseMode = mode;
        worker->sampleRate = sampleRate_;
        try
        {
            worker->script = mode == core::PhraseMode::Reference
                                 ? makePhraseReferenceScript(ctx, hook_)
                                 : makePhraseCompareScript(ctx, *phraseRef_, hook_, phrase_.checks);
        }
        catch (...)
        {
            return Start::Failed; // 按段长预留内存失败：状态还没动过
        }
        channels = channels_;
        phraseBefore_ = phrase_;
        phraseResultBefore_ = results_.phrase;
        phraseStaleBefore_ = stale_[index(Section::Phrase)];
        currentPhrase_ = mode;
        phrase_.mode = mode;
        phrase_.status = StepStatus::Running;
        phrase_.invalidReason = RetestReason::None;
        phrase_.refError = core::PhraseRefError::None;
        if (mode == core::PhraseMode::Compare)
            ++phraseLoopCounter_;
        changedDuring_ = SectionSet{};
        phraseFramesAtLastChange_ = 0;
        voiceBandwidthChangedDuring_ = false;
        phraseChangedInRun_ = false;
        offlineRender_ = false;
        live_ = worker->script->live();
        runningPlannedSec_ = worker->script->plannedSec();
    }
    try
    {
        tap_.arm(worker->sampleRate, channels, thr::session::capture_buffer_s);
        worker->armedAt = Clock::now();
        worker->thread = std::thread([this, w = worker.get()] {
            run(*w);
            w->exited.store(true, std::memory_order_release);
        });
    }
    catch (...)
    {
        tap_.disarm();
        const std::lock_guard<std::mutex> lock(state_);
        phrase_ = phraseBefore_;
        results_.phrase = phraseResultBefore_;
        stale_[index(Section::Phrase)] = phraseStaleBefore_;
        currentPhrase_ = core::PhraseMode::None;
        live_ = Live{};
        bump();
        return Start::Failed;
    }
    worker_ = std::move(worker);
    bump();
    return Start::Ok;
}

Session::Phase Session::stopPhraseLoop()
{
    const std::lock_guard<std::mutex> control(control_);
    const std::lock_guard<std::mutex> lock(state_);
    if (currentPhrase_ != core::PhraseMode::Compare || worker_ == nullptr)
        return Phase::NoPhase;
    worker_->stopLoop.store(true, std::memory_order_release);
    return Phase::Ok;
}

Session::Start Session::deletePhraseRef()
{
    const std::lock_guard<std::mutex> control(control_);
    bool changed = false;
    {
        const std::lock_guard<std::mutex> lock(state_);
        if (currentPhrase_ != core::PhraseMode::None)
            return Start::Busy;
        changed = phraseRef_.has_value() || results_.phrase.has_value();
        phraseRef_.reset();
        results_.phrase.reset();
        previous_.phrase.reset();
        stale_[index(Section::Phrase)] = false;
        const auto checks = phrase_.checks;
        phrase_ = PhraseView{};
        phrase_.checks = checks;
        bump();
    }
    if (changed)
        edited();
    return Start::Ok;
}

Session::SetPhraseChecks Session::setPhraseChecks(core::PhraseChecks checks)
{
    if (!core::validPhraseChecks(checks))
        return SetPhraseChecks::BadArg;
    const std::lock_guard<std::mutex> control(control_);
    {
        const std::lock_guard<std::mutex> lock(state_);
        if (current_ || currentPhrase_ != core::PhraseMode::None)
            return SetPhraseChecks::Busy;
        if (phrase_.checks == checks)
            return SetPhraseChecks::Ok;
        phrase_.checks = checks;
        if (results_.phrase)
            rejudgePhrase(*results_.phrase, checks);
        bump();
    }
    edited();
    return SetPhraseChecks::Ok;
}

void Session::setPhaseControl(PhaseControl control)
{
    const std::lock_guard<std::mutex> lock(state_);
    phaseControl_ = control;
}

// 只看最近一次发布的 live：工作线程执行时这一段若已经变了（到了上限、换成下一段），StepScript 自己会拒绝
Session::Phase Session::startPhase()
{
    const std::lock_guard<std::mutex> control(control_);
    const std::lock_guard<std::mutex> lock(state_);
    if ((!current_ && currentPhrase_ == core::PhraseMode::None) || worker_ == nullptr || !live_.waiting)
        return Phase::NoPhase;
    worker_->begin.store(true, std::memory_order_release);
    return Phase::Ok;
}

Session::Phase Session::endPhase()
{
    const std::lock_guard<std::mutex> control(control_);
    const std::lock_guard<std::mutex> lock(state_);
    // 收完停住时没有在进行的一段：回 no-phase，不是 not-enough
    if ((!current_ && currentPhrase_ == core::PhraseMode::None) || worker_ == nullptr || live_.waiting || live_.held ||
        live_.need == core::PhaseNeed::None)
        return Phase::NoPhase;
    if (!live_.canEnd)
        return Phase::NotEnough;
    worker_->end.store(true, std::memory_order_release);
    return Phase::Ok;
}

Session::Phase Session::backPhase()
{
    const std::lock_guard<std::mutex> control(control_);
    const std::lock_guard<std::mutex> lock(state_);
    if (!current_ || worker_ == nullptr || !live_.canBack)
        return Phase::NoPhase;
    worker_->back.store(true, std::memory_order_release);
    return Phase::Ok;
}

Session::Phase Session::redoPhase()
{
    const std::lock_guard<std::mutex> control(control_);
    const std::lock_guard<std::mutex> lock(state_);
    if (!current_ || worker_ == nullptr || !live_.held)
        return Phase::NoPhase;
    worker_->redo.store(true, std::memory_order_release);
    return Phase::Ok;
}

Session::Phase Session::finishPhase()
{
    const std::lock_guard<std::mutex> control(control_);
    const std::lock_guard<std::mutex> lock(state_);
    if (!current_ || worker_ == nullptr || !live_.held)
        return Phase::NoPhase;
    worker_->accept.store(true, std::memory_order_release);
    return Phase::Ok;
}

void Session::cancelStep()
{
    const std::lock_guard<std::mutex> control(control_);
    cancelLocked();
}

void Session::cancelIfRunning(StepId id)
{
    const std::lock_guard<std::mutex> control(control_);
    {
        const std::lock_guard<std::mutex> lock(state_);
        if (current_ != id)
            return;
    }
    cancelLocked(); // 拿着控制锁：其间不会有别的一步开始；这一步自己收完了，下面也只是空操作
}

void Session::cancelLocked()
{
    signalStop();
    const std::lock_guard<std::mutex> lock(state_);
    if (currentPhrase_ != core::PhraseMode::None)
    {
        phrase_ = phraseBefore_;
        results_.phrase = std::move(phraseResultBefore_);
        // 运行期间报告过的改动不能因为取消而消失：恢复的旧结果照样算过期
        const std::size_t ps = index(Section::Phrase);
        stale_[ps] = results_.phrase.has_value() && (phraseStaleBefore_ || phraseChangedInRun_);
        currentPhrase_ = core::PhraseMode::None;
        live_ = Live{};
        bump();
        return;
    }
    if (!current_)
        return; // 已经收尾（或被作废）的那一步不再恢复
    steps_[index(*current_)] = before_;
    current_.reset();
    live_ = Live{};
    bump();
}

void Session::reportChange(core::ChangeKind kind)
{
    std::unique_lock<std::mutex> lock(state_);
    if (currentPhrase_ != core::PhraseMode::None)
        phraseChangedInRun_ = true;
    const SectionSet hit = staleOnChange(kind);
    if (currentPhrase_ == core::PhraseMode::Compare && hit[index(Section::Phrase)] && tap_.armed())
        phraseFramesAtLastChange_ = tap_.framesArrived();
    for (std::size_t i = 0; i < kSectionCount; ++i)
    {
        if (i != index(Section::Bandwidth) && hit[i] && present(results_, static_cast<Section>(i)))
            stale_[i] = true;
        // 正在跑的那一步拿的是开始时的上下文，收到的音频也有一段在改动之前：它这几项的产出一到就是过期的
        if (hit[i] && current_)
            changedDuring_[i] = true;
    }
    if (hit[index(Section::Bandwidth)])
    {
        const bool voice = kind != core::ChangeKind::Gain;
        expireBandwidth(voice);
        voiceBandwidthChangedDuring_ |= voice && current_.has_value();
    }
    forgetStale(context_, hit);
    positionChanges_.report(changesOf(kind), current_ == StepId::Position);
    bump();
    lock.unlock();
    // 重复报同一个改动也通知（存的没变）：不逐项比对改前改后，以后多存一项漏比了就会少通知、丢掉没存的改动
    edited();
}

void Session::dismissChannelPrompt()
{
    {
        const std::lock_guard<std::mutex> lock(state_);
        if (channelPromptDismissed_) // 已经关了：存的没变，不让宿主把工程标成改过
            return;
        channelPromptDismissed_ = true;
        bump();
    }
    edited();
}

bool Session::running() const
{
    const std::lock_guard<std::mutex> lock(state_);
    return current_.has_value() || currentPhrase_ != core::PhraseMode::None;
}

StepContext Session::context() const
{
    const std::lock_guard<std::mutex> lock(state_);
    return context_;
}

std::optional<PhraseReference> Session::phraseRef() const
{
    const std::lock_guard<std::mutex> lock(state_);
    return phraseRef_;
}

SessionView Session::view() const
{
    SessionView v;
    v.durationSec = planned_;
    const std::lock_guard<std::mutex> lock(state_);
    v.steps = steps_;
    v.runs = runs_;
    for (std::size_t i = 0; i < kStepCount; ++i)
        v.evidenceRev[i] = evidence_[i] ? evidence_[i]->rev : 0;
    v.doneAtMs = doneAtMs_;
    v.badGain = badGain_;
    v.restored = restored_;
    v.results = results_;
    v.previous = previous_;
    v.sentenceBandwidth = sentenceAttempt_;
    if (v.sentenceBandwidth.result && v.sentenceBandwidth.lowCutStale)
        v.sentenceBandwidth.result->lowCut = {};
    v.quietBandwidth = bandwidth_.noise;
    v.speechBandwidth = bandwidth_.speech;
    if (v.speechBandwidth.result && v.speechBandwidth.lowCutStale)
        v.speechBandwidth.result->lowCut = {};
    v.direction = direction_;
    v.stale = stale_;
    v.live = live_;
    v.phrase = phrase_;
    v.running = current_.has_value() || currentPhrase_ != core::PhraseMode::None;
    if (current_)
        v.durationSec[index(*current_)] = std::max(v.durationSec[index(*current_)], runningPlannedSec_);
    v.offlineRender = offlineRender_;
    v.channelPromptDismissed = channelPromptDismissed_;
    v.noMonoTracks = traits_.noMonoTracks;
    return v;
}

std::shared_ptr<const EvidencePack> Session::evidence(StepId id) const
{
    const std::lock_guard<std::mutex> lock(state_);
    return evidence_[index(id)];
}

SavedState Session::save() const
{
    SavedState s;
    const std::lock_guard<std::mutex> lock(state_);
    s.sampleRate = sampleRate_;
    s.channels = channels_;
    s.steps = steps_;
    if (current_) // 进行中的一步按它开始前的状态存，它的采集与 live 不存
        s.steps[index(*current_)] = before_;
    s.runs = runs_;
    s.doneAtMs = doneAtMs_;
    s.badGain = badGain_;
    s.evidence = evidence_;
    s.results = results_;
    s.previous = previous_;
    s.bandwidth = bandwidth_;
    s.direction = direction_;
    s.stale = stale_;
    s.context = context_;
    s.sincePosition = positionChanges_.sinceLast();
    s.betweenPositions = betweenPositions_;
    s.channelPromptDismissed = channelPromptDismissed_;
    s.phraseRef = phraseRef_;
    s.phraseChecks = phrase_.checks;
    return s;
}

void Session::restore(const SavedState& saved)
{
    const std::lock_guard<std::mutex> control(control_);
    cancelLocked(); // 一步进行中：先按取消处理，工作线程收到停止后不再改状态
    const std::lock_guard<std::mutex> lock(state_);
    bool any = false;
    for (std::size_t i = 0; i < kStepCount; ++i)
    {
        const StepState& st = saved.steps[i];
        steps_[i] = st.status == StepStatus::Done || st.status == StepStatus::Invalid ? st : StepState{};
        runs_[i] = saved.runs[i];
        doneAtMs_[i] = saved.doneAtMs[i];
        badGain_[i] = saved.badGain[i];
        any = any || (saved.runs[i] > 0 && i != index(StepId::Connect));
        evidence_[i].reset();
        if (const auto& pack = saved.evidence[i])
        {
            auto copy = std::make_shared<EvidencePack>(*pack);
            copy->step = static_cast<StepId>(i);
            copy->rev = std::max<std::uint64_t>(pack->rev, evidenceRev_[i] + 1);
            evidenceRev_[i] = copy->rev;
            evidence_[i] = std::move(copy);
        }
    }
    results_ = saved.results;
    previous_ = saved.previous;
    direction_ = saved.direction;
    stale_ = saved.stale;
    bandwidth_ = saved.bandwidth;
    sentenceAttempt_ = bandwidth_.sentence;
    mergeBandwidth();
    context_ = saved.context;
    positionChanges_.restore(saved.sincePosition);
    betweenPositions_ = saved.betweenPositions;
    channelPromptDismissed_ = saved.channelPromptDismissed;
    phraseRef_ = saved.phraseRef;
    if (!phraseRef_)
    {
        // 参考缺失、损坏或版本更新时，对照结果没有可依附的参考，不单独显示
        results_.phrase.reset();
        previous_.phrase.reset();
        stale_[index(Section::Phrase)] = false;
    }
    phrase_ = PhraseView{};
    if (core::validPhraseChecks(saved.phraseChecks))
        phrase_.checks = saved.phraseChecks;
    if (phraseRef_)
    {
        phrase_.hasReference = true;
        phrase_.refCreatedAtMs = phraseRef_->createdAtMs;
        phrase_.refSampleRate = phraseRef_->sampleRate;
    }
    if (results_.phrase)
    {
        phrase_.status = StepStatus::Done;
        phrase_.takeIndex = results_.phrase->measures.takeIndex;
        auto& result = *results_.phrase;
        const auto& v = result.verdict;
        if (v.checkStatuses == core::PhraseCheckStatuses{} && v.state != core::PhraseState::Rejected &&
            v.unknownReason != core::PhraseUnknownReason::InsufficientPoints)
        {
            // 旧结果的音高和语速已有读数，用已存参考补齐两项容差。
            const auto& ref = *phraseRef_;
            const auto limits =
                core::phraseLimits(core::comparePhrase(ref.takeA, ref.takeB, core::alignPhrase(ref.takeA, ref.takeB)));
            result.measures.f0LimitSemitones = limits.f0Semitones;
            result.measures.rateLimitLog2 = limits.rate;
        }
        rejudgePhrase(result, phrase_.checks);
    }
    changedDuring_ = SectionSet{};
    voiceBandwidthChangedDuring_ = false;
    live_ = Live{};
    offlineRender_ = false;
    restored_ = any; // 只做过接通不算：报告上没有它的卡
    // prepare 之前：先记下测量时的采样率与声道数，prepare 时照常比较；之后：直接和宿主的比
    if (!prepared_)
    {
        sampleRate_ = saved.sampleRate;
        channels_ = saved.channels;
    }
    else
        hostChanged(saved.sampleRate > 0.0 && saved.sampleRate != sampleRate_,
                    saved.channels > 0 && saved.channels != channels_);
    bump();
}

// ---- 工作线程 ----

void Session::run(Worker& w)
{
    const auto channels = static_cast<std::size_t>(tap_.channels());
    std::vector<float> interleaved(kChunkFrames * channels);
    std::vector<double> left(kChunkFrames);
    std::vector<double> right(channels > 1 ? kChunkFrames : 0);
    auto lastAudio = w.armedAt;
    // 宿主送来的音频是否明显快于实时：宿主在离线渲染却没有告诉插件
    auto fasterThanRealtime = [&](Clock::time_point now) {
        const double audio = static_cast<double>(tap_.framesArrived()) / w.sampleRate;
        return audio > secondsSince(w.armedAt, now) * thr::session::realtime_ratio_max;
    };
    const bool measurement = w.phraseMode == core::PhraseMode::None && w.id != StepId::Connect;
    std::optional<RetestReason> fail;
    while (!fail)
    {
        if (w.stop.load(std::memory_order_acquire))
            break;
        if (w.phraseMode == core::PhraseMode::Compare && w.stopLoop.load(std::memory_order_acquire))
            break;
        if (tap_.offline())
            fail = RetestReason::OfflineRender;
        else if (tap_.overflowed()) // 环满：多半是音频来得太快，否则是本线程被拖住了
            fail = fasterThanRealtime(Clock::now()) ? RetestReason::OfflineRender : RetestReason::Overflow;
        else if (tap_.layoutMismatch())
            fail = RetestReason::LayoutChanged;
        if (fail)
            break;
        if (measurement && w.script->noSignal())
        {
            // 多段的步骤收完第一段就可能到这里，还没轮到下面的速度检查；离线渲染照样作废，优先于全零诊断
            if (fasterThanRealtime(Clock::now()))
                fail = RetestReason::OfflineRender;
            break;
        }
        // 用户的意图：在喂下一块之前执行。回到上一段、重测与完成先于开始（先回去再开始）；结束、完成可能让这一步收完
        const bool back = w.back.exchange(false, std::memory_order_acq_rel);
        const bool redo = w.redo.exchange(false, std::memory_order_acq_rel);
        const bool accept = w.accept.exchange(false, std::memory_order_acq_rel);
        const bool begin = w.begin.exchange(false, std::memory_order_acq_rel);
        const bool end = w.end.exchange(false, std::memory_order_acq_rel);
        if (back || redo || accept || begin || end)
        {
            if (back)
                w.script->back();
            if (redo)
                w.script->redo();
            if (accept)
                w.script->accept();
            if (begin)
                w.script->begin();
            if (end)
                w.script->end();
            while (auto mid = w.script->takeIntermediatePhraseResult())
            {
                if (fasterThanRealtime(Clock::now()))
                {
                    fail = RetestReason::OfflineRender;
                    break;
                }
                publishPhraseResult(w, std::move(*mid));
            }
            if (fail)
                break;
            if (w.script->done())
            {
                if (fasterThanRealtime(Clock::now()))
                    fail = RetestReason::OfflineRender;
                break;
            }
            publishLive(*w.script);
        }
        const std::size_t n = tap_.pop(interleaved.data(), kChunkFrames);
        const auto now = Clock::now();
        if (n == 0)
        {
            if (secondsSince(lastAudio, now) > thr::no_signal::no_callback_s)
                fail = RetestReason::CallbackGap;
            else
                std::this_thread::sleep_for(kIdlePoll);
            continue;
        }
        lastAudio = now;
        for (std::size_t i = 0; i < n; ++i)
        {
            left[i] = interleaved[i * channels];
            if (channels > 1)
                right[i] = interleaved[i * channels + 1];
        }
        w.script->feed(left.data(), channels > 1 ? right.data() : nullptr, n);
        auto mid = w.script->takeIntermediatePhraseResult();
        // feed 里可能刚做完一遍参考句分析（耗时）；墙钟要在它之后重取，否则分析期间到达的音频会被算成快于实时
        const auto fed = Clock::now();
        // 收尾时一定查；中途要等观察窗够长，免得大缓冲的头一块误判
        if (fasterThanRealtime(fed) &&
            (mid || w.script->done() || secondsSince(w.armedAt, fed) >= thr::session::realtime_check_min_s))
        {
            fail = RetestReason::OfflineRender;
            break;
        }
        for (; mid; mid = w.script->takeIntermediatePhraseResult())
            publishPhraseResult(w, std::move(*mid));
        if (w.script->done())
            break;
        publishLive(*w.script);
    }
    tap_.disarm();
    if (w.stop.load(std::memory_order_acquire))
        return; // 取消或重新准备：状态由控制一侧处理
    if (w.phraseMode != core::PhraseMode::None)
    {
        if (fail)
        {
            invalidatePhrase(*fail);
            return;
        }
        if (w.phraseMode == core::PhraseMode::Compare && w.stopLoop.load(std::memory_order_acquire))
        {
            finishPhraseLoop();
            return;
        }
        StepOutput out = w.script->finish();
        if (!w.stop.load(std::memory_order_acquire))
            completePhrase(w.phraseMode, std::move(out));
        return;
    }
    if (fail)
    {
        invalidate(w.id, *fail);
        return;
    }
    // 最后一段可能直接结束循环，作废和取消都优先于全零诊断。
    if (measurement)
    {
        if (auto ns = w.script->noSignal())
        {
            noSignalStop(w.id, std::move(*ns));
            return;
        }
    }
    StepOutput out = w.script->finish();
    out.evidence = std::make_shared<EvidencePack>(w.script->evidence(out.results));
    out.evidence->step = w.id;
    if (!w.stop.load(std::memory_order_acquire))
        complete(w.id, std::move(out));
}

void Session::publishLive(const StepScript& script)
{
    const std::lock_guard<std::mutex> lock(state_);
    if (!current_ && currentPhrase_ == core::PhraseMode::None)
        return;
    live_ = script.live();
    if (current_)
        steps_[index(*current_)].progressSec = script.progressSec();
    runningPlannedSec_ = script.plannedSec();
    bump();
}

void Session::publishPhraseResult(const Worker& w, IntermediatePhraseResult&& mid)
{
    std::unique_lock<std::mutex> lock(state_);
    // 已被叫停（取消或重新准备）的循环不再发布：叫停先置 stop 再 disarm，
    // 之后到达的改动因采集环已停而没有记下帧数，这时发布会把这一遍误标成不过期
    if (currentPhrase_ != core::PhraseMode::Compare || w.stop.load(std::memory_order_acquire))
        return;
    results_.phrase = std::move(mid.result);
    // 前一遍发布时下一遍的朗读段可能已开始收音，同一次改动可让两遍都过期。
    stale_[index(Section::Phrase)] = phraseFramesAtLastChange_ > mid.startFrame;
    phrase_.takeIndex = results_.phrase->measures.takeIndex;
    phrase_.loopSeq = phraseLoopCounter_;
    bump();
    lock.unlock();
    edited();
}

void Session::invalidatePhrase(RetestReason why)
{
    std::unique_lock<std::mutex> lock(state_);
    if (currentPhrase_ == core::PhraseMode::None)
        return;
    phrase_.mode = core::PhraseMode::None;
    phrase_.status = StepStatus::Invalid;
    phrase_.invalidReason = why;
    currentPhrase_ = core::PhraseMode::None;
    live_ = Live{};
    if (why == RetestReason::OfflineRender)
        offlineRender_ = true;
    bump();
    lock.unlock();
    edited();
}

void Session::finishPhraseLoop()
{
    const std::lock_guard<std::mutex> lock(state_);
    if (currentPhrase_ != core::PhraseMode::Compare)
        return;
    phrase_.mode = core::PhraseMode::None;
    phrase_.status = results_.phrase ? StepStatus::Done : StepStatus::Idle;
    phrase_.invalidReason = RetestReason::None;
    currentPhrase_ = core::PhraseMode::None;
    live_ = Live{};
    if (results_.phrase)
        live_.notice = core::FlowNotice::Success;
    bump();
}

void Session::completePhrase(core::PhraseMode mode, StepOutput&& out)
{
    std::unique_lock<std::mutex> lock(state_);
    if (currentPhrase_ != mode)
        return;
    bool changed = false;
    if (mode == core::PhraseMode::Reference)
    {
        if (phraseChangedInRun_)
        {
            out.phraseRef.reset();
            out.phraseRefError = core::PhraseRefError::ChangedDuring;
        }
        if (out.phraseRef)
        {
            phraseRef_ = std::move(out.phraseRef);
            phrase_.hasReference = true;
            phrase_.refCreatedAtMs = phraseRef_->createdAtMs;
            phrase_.refSampleRate = phraseRef_->sampleRate;
            phrase_.refError = core::PhraseRefError::None;
            phrase_.status = StepStatus::Done;
            phrase_.invalidReason = RetestReason::None;
            phrase_.takeIndex = 0;
            phrase_.loopSeq = 0;
            results_.phrase.reset();
            previous_.phrase.reset();
            stale_[index(Section::Phrase)] = false;
            live_ = Live{};
            live_.notice = core::FlowNotice::Success;
            changed = true;
        }
        else
        {
            phrase_.refError = out.phraseRefError == core::PhraseRefError::None
                                   ? core::PhraseRefError::InsufficientPoints
                                   : out.phraseRefError;
            phrase_.status = StepStatus::Invalid;
            phrase_.invalidReason = RetestReason::None;
            live_ = Live{};
        }
    }
    else
    {
        // 对照循环正常不会走到这里（它只由停止或取消收尾）；万一走到，也按“停止循环”收好
        phrase_.status = results_.phrase ? StepStatus::Done : StepStatus::Idle;
        phrase_.invalidReason = RetestReason::None;
        live_ = Live{};
    }
    phrase_.mode = core::PhraseMode::None;
    currentPhrase_ = core::PhraseMode::None;
    bump();
    lock.unlock();
    if (changed)
        edited();
}

void Session::noSignalStop(StepId id, core::NoSignalResult&& ns)
{
    const std::lock_guard<std::mutex> lock(state_);
    if (current_ != id)
        return;
    steps_[index(id)] = before_;
    current_.reset();
    live_ = Live{};
    if (results_.noSignal) // 和 complete() 里的 take() 一样：没有当前诊断时不清掉已有的“上次”
        previous_.noSignal = std::move(results_.noSignal);
    results_.noSignal = std::move(ns);
    stale_[index(Section::NoSignal)] = false;
    bump();
}

void Session::invalidate(StepId id, RetestReason why)
{
    std::unique_lock<std::mutex> lock(state_);
    if (current_ != id)
        return;
    StepState& s = steps_[index(id)];
    s.status = StepStatus::Invalid;
    s.invalidReason = why;
    current_.reset();
    live_ = Live{};
    if (why == RetestReason::OfflineRender)
        offlineRender_ = true;
    bump();
    lock.unlock();
    edited(); // 状态与作废原因跟着工程存
}

void Session::expireBandwidth(bool voice)
{
    auto expire = [](BandwidthTake& take) { take.stale = take.result.has_value(); };
    expire(bandwidth_.noise);
    if (voice)
    {
        expire(bandwidth_.sentence);
        expire(bandwidth_.speech);
        expire(sentenceAttempt_);
        bandwidth_.sentence.lowCutStale = bandwidth_.sentence.stale;
        bandwidth_.speech.lowCutStale = bandwidth_.speech.stale;
        sentenceAttempt_.lowCutStale = sentenceAttempt_.stale;
    }
    mergeBandwidth();
}

namespace
{
// 一份人声分析里还有效（未过期）的低频结论（正常或缺失）；没有时为空
std::optional<core::VoiceLowCut> keptLowCut(const BandwidthTake& take)
{
    if (!take.result || take.lowCutStale || take.result->lowCut.state == core::LowCutState::Unknown)
        return std::nullopt;
    return take.result->lowCut;
}
} // namespace

void Session::mergeBandwidth()
{
    using core::BandwidthState;
    auto& combined = results_.bandwidth;
    if (!combined && !bandwidth_.sentence.result && !bandwidth_.speech.result && !bandwidth_.noise.result)
        return;
    const auto& latest = bandwidth_.sentenceLatest ? bandwidth_.sentence : bandwidth_.speech;
    const auto& earlier = bandwidth_.sentenceLatest ? bandwidth_.speech : bandwidth_.sentence;
    const auto& noise = bandwidth_.noise;
    const bool cutoff = noise.result && noise.result->verdict.state == BandwidthState::Cutoff;
    const BandwidthTake* selected = nullptr;
    for (bool stale : {false, true})
    {
        for (const auto* take : {&latest, &earlier})
            if (take->stale == stale && take->result &&
                (take->result->verdict.state == BandwidthState::Ok ||
                 take->result->verdict.state == BandwidthState::Cutoff ||
                 take->result->verdict.state == BandwidthState::Lacking))
            {
                selected = take;
                break;
            }
        if (!selected && cutoff && noise.stale == stale)
            selected = &noise;
        if (selected)
            break;
    }
    stale_[index(Section::Bandwidth)] = selected && selected->stale;
    combined = selected ? *selected->result : core::BandwidthResult{};
    if (!selected)
        combined->measures.levelDb.fill(core::dsp::powerToDb(0.0)); // 没有底噪读数：各带按契约为 -300 dBFS
    // 选中的是人声 Cutoff 时不带出底噪截止频率，避免界面按底噪截止误读频率或错给输入链路建议。
    const bool voiceCutoff = selected != &noise && combined->verdict.state == BandwidthState::Cutoff;
    combined->measures.cutoffHz = !voiceCutoff && cutoff && !noise.stale ? noise.result->measures.cutoffHz : 0.0;
    if (combined->verdict.state == BandwidthState::Lacking &&
        combined->verdict.cause == core::VoiceBandwidthCause::Unknown && cutoff && !noise.stale)
        combined->verdict.cause = core::VoiceBandwidthCause::Path;
    if (combined->verdict.state == BandwidthState::Unknown && latest.result)
        combined->verdict.unknownReason = latest.result->verdict.unknownReason;

    // 低频与高频同一规则：先取最近一份未过期、给出结论（正常或缺失）的人声分析；都没有结论时才取最近一份的缺测理由。
    // 后一遍判断不了，不会把前一遍测出的低频缺失抹掉。
    combined->lowCut = {};
    const auto& lowLatest = bandwidth_.lowCutSentenceLatest ? bandwidth_.sentence : bandwidth_.speech;
    const auto& lowEarlier = bandwidth_.lowCutSentenceLatest ? bandwidth_.speech : bandwidth_.sentence;
    const auto pickLowCut = [&](bool verdictOnly) {
        for (const auto* take : {&lowLatest, &lowEarlier})
        {
            if (take->lowCutStale || !take->result)
                continue;
            const auto& low = take->result->lowCut;
            if (verdictOnly ? low.state != core::LowCutState::Unknown : low.reason != core::LowCutReason::None)
            {
                combined->lowCut = low;
                return true;
            }
        }
        return false;
    };
    if (!pickLowCut(true))
        pickLowCut(false);
}

void Session::complete(StepId id, StepOutput&& out)
{
    std::unique_lock<std::mutex> lock(state_);
    if (current_ != id)
        return;
    core::AllResults& r = results_;
    // 换下来的旧结果留作“上次”，跟着工程状态存
    auto take = [this](auto& to, auto& from, auto& before, Section s) {
        if (from)
        {
            if (to)
                before = std::move(to);
            to = std::move(from);
            stale_[index(s)] = changedDuring_[index(s)];
        }
    };
    core::AllResults& o = out.results;
    take(r.noSignal, o.noSignal, previous_.noSignal, Section::NoSignal);
    take(r.channels, o.channels, previous_.channels, Section::Channels);
    take(r.gain, o.gain, previous_.gain, Section::Gain);
    take(r.noise, o.noise, previous_.noise, Section::Noise);
    take(r.hum, o.hum, previous_.hum, Section::Hum);
    take(r.deviceProcessing, o.deviceProcessing, previous_.deviceProcessing, Section::DeviceProcessing);
    take(r.reverb, o.reverb, previous_.reverb, Section::Reverb);
    take(r.directRatio, o.directRatio, previous_.directRatio, Section::DirectRatio);
    take(r.plosive, o.plosive, previous_.plosive, Section::Plosive);
    take(r.sibilance, o.sibilance, previous_.sibilance, Section::Sibilance);
    take(r.click, o.click, previous_.click, Section::Click);
    take(r.direction, o.direction, previous_.direction, Section::Direction);
    bool bandwidthEdited = false;
    const auto oldLowCut = r.bandwidth ? r.bandwidth->lowCut : core::VoiceLowCut{};
    if (id == StepId::Connect)
        sentenceAttempt_ = {o.bandwidth, o.bandwidth.has_value() && voiceBandwidthChangedDuring_,
                            o.bandwidth.has_value() && voiceBandwidthChangedDuring_};
    if (o.bandwidth &&
        (id != StepId::Connect || o.bandwidth->verdict.state != core::BandwidthState::Unknown ||
         !bandwidth_.sentence.result || bandwidth_.sentence.result->verdict.state == core::BandwidthState::Unknown))
    {
        const auto old = r.bandwidth ? r.bandwidth->verdict : core::BandwidthVerdict{};
        const bool wasStale = stale_[index(Section::Bandwidth)];
        const auto state = o.bandwidth->verdict.state;
        if (id == StepId::Quiet)
            bandwidth_.noise = {std::move(o.bandwidth), changedDuring_[index(Section::Bandwidth)]};
        else if (id == StepId::Position)
        {
            bandwidth_.speech = {std::move(o.bandwidth), voiceBandwidthChangedDuring_, voiceBandwidthChangedDuring_};
            bandwidth_.sentenceLatest = false;
            bandwidth_.lowCutSentenceLatest = false;
        }
        else
        {
            const auto earlierLow = keptLowCut(bandwidth_.sentence);
            bandwidth_.sentence = sentenceAttempt_;
            bandwidth_.sentenceLatest = true;
            bandwidth_.lowCutSentenceLatest = true;
            if (earlierLow && bandwidth_.sentence.result &&
                bandwidth_.sentence.result->lowCut.state == core::LowCutState::Unknown)
            {
                bandwidth_.sentence.result->lowCut = *earlierLow; // 这一遍判断不了：保留前一遍的低频结论
                bandwidth_.sentence.lowCutStale = false;
            }
        }
        previous_.bandwidth = r.bandwidth;
        mergeBandwidth();
        // 过期的结论被同样的新结论替换时，区段也变了：工程里存的过期标志要跟着清掉
        bandwidthEdited = state != core::BandwidthState::Unknown &&
                          (old.state != r.bandwidth->verdict.state || old.cause != r.bandwidth->verdict.cause ||
                           old.dark != r.bandwidth->verdict.dark || (wasStale && !stale_[index(Section::Bandwidth)]));
    }
    else if (id == StepId::Connect && o.bandwidth && bandwidth_.sentence.result &&
             (o.bandwidth->lowCut.state != core::LowCutState::Unknown ||
              (o.bandwidth->lowCut.reason != core::LowCutReason::None && !keptLowCut(bandwidth_.sentence))))
    {
        previous_.bandwidth = r.bandwidth;
        bandwidth_.sentence.result->lowCut = o.bandwidth->lowCut;
        bandwidth_.sentence.lowCutStale = sentenceAttempt_.lowCutStale;
        bandwidth_.lowCutSentenceLatest = true;
        mergeBandwidth();
    }
    if (r.bandwidth)
    {
        const auto& low = r.bandwidth->lowCut;
        // 与高频同一规则：只有低频给出结论（正常或缺失）且与之前不同才算工程改动，缺测理由变了不算
        bandwidthEdited = bandwidthEdited || (low.state != core::LowCutState::Unknown &&
                                              (oldLowCut.state != low.state || oldLowCut.reason != low.reason));
    }
    if (id == StepId::Position)
        betweenPositions_ = positionChanges_.positionDone();
    refreshDistance(r, previous_, id, betweenPositions_, stale_); // 距离每完成一步都重算，规则见 Session.h
    // 距离过期：它用到的位置结果有一项过期（挪过位置、调过增益、换了房间），或这一步进行中报过让它过期的改动。
    // 提示只用当前的噪声与 T20，它们不会让距离过期
    const auto staleInput = [this, &r](Section s) { return present(r, s) && stale_[index(s)]; };
    stale_[index(Section::Distance)] =
        r.distance.has_value() && (changedDuring_[index(Section::Distance)] || staleInput(Section::DirectRatio) ||
                                   staleInput(Section::Plosive) || staleInput(Section::Sibilance));
    if (out.direction)
        direction_ = out.direction;

    // 后面几步要用的量；这一步进行中增益一项过期了，量到的电平就不留
    const bool levelsHold = !changedDuring_[index(Section::Gain)];
    if (out.speechLevelDbfsA && levelsHold)
        context_.speechLevelDbfsA = out.speechLevelDbfsA;
    if (out.signalSeen && *out.signalSeen)
        context_.signalSeenBefore = true;
    if (id == StepId::Connect)
    {
        context_.noiseFloorRms = levelsHold && trusted(r.noSignal)
                                     ? std::sqrt(core::dsp::dbToPower(r.noSignal->measures.p10FrameDbfs))
                                     : 0.0;
        context_.channel = trusted(r.channels) ? r.channels->verdict.analysedChannel : core::AnalysedChannel::Left;
    }

    // 证据跟着这一步最新的结果走：只有做完才换。做完的时刻给报告写“测于”（工作线程可以读墙钟，音频线程不行）。
    // 接通观察是界面在没有信号时自己开的，做完它不算重测过：报告上读回来的结果仍是上次的
    ++runs_[index(id)];
    doneAtMs_[index(id)] =
        std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch())
            .count();
    badGain_[index(id)] = measuredUnderBadGain(id, r, stale_);
    if (id != StepId::Connect)
        restored_ = false;
    if (out.evidence)
    {
        out.evidence->rev = ++evidenceRev_[index(id)];
        evidence_[index(id)] = std::move(out.evidence);
    }

    StepState& s = steps_[index(id)];
    s.status = StepStatus::Done;
    s.invalidReason = RetestReason::None;
    Live kept;
    if (id == StepId::Room) // 房间步结束后保留，失败页要画每一下的判定
    {
        kept.claps = live_.claps;
        kept.clapDetails = live_.clapDetails;
    }
    current_.reset();
    live_ = std::move(kept);
    live_.notice = core::FlowNotice::Success;
    bump();
    lock.unlock();
    // 接通由界面自行发起，只有带宽的状态、原因改变或过期的区段重新有效才算工程改动。
    if (id != StepId::Connect || bandwidthEdited)
        edited();
}
} // namespace miciri::session
