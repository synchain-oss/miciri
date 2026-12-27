// SPDX-License-Identifier: GPL-3.0-or-later
#include "session/Steps.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <deque>
#include <utility>

#include "channels/Channels.h"
#include "config/Thresholds.h"
#include "direction/Direction.h"
#include "hum/Hum.h"
#include "level/Dsp.h"
#include "level/Level.h"
#include "noise/Bandwidth.h"
#include "noise/Noise.h"
#include "room/Room.h"
#include "session/ProjectState.h"
#include "voice/Voice.h"

namespace miciri::session
{
using core::FlowNotice;
using core::StepPhase;

// ---- 编排 ----

StepScript::StepScript(const StepContext& ctx, AnalysisHook hook, bool recordEvidence)
    : ctx_(ctx), hook_(hook), recordEvidence_(recordEvidence), envelope_(ctx.sampleRate)
{
    if (manual())
    {
        guardFrames_ = framesFor(thr::session::click_guard_s);
        guardLeft_ = guardFrames_; // 第一段随这一步开始：开始那一下的点击也要丢掉
    }
}

EvidencePack StepScript::evidence(const core::AllResults& results) const
{
    EvidencePack pack;
    envelope_.finish(pack);
    pack.events = evidenceEvents(results);
    return pack;
}

void StepScript::addPhase(StepPhase phase, int rounds, double seconds)
{
    for (int r = 1; r <= rounds; ++r)
        plan_.push_back({phase, r, rounds, std::max<std::size_t>(1, framesFor(seconds))});
    updateLive();
}

void StepScript::addSegment(StepPhase phase, int round, int rounds, double seconds)
{
    plan_.push_back({phase, round, rounds, std::max<std::size_t>(1, framesFor(seconds))});
    updateLive();
}

void StepScript::disableInputGuard()
{
    guardFrames_ = guardLeft_ = 0;
}

void StepScript::addPasses(StepPhase phase, int passes, double secondsEach)
{
    if (manual())
        addPhase(phase, 1, std::max(1, passes) * secondsEach);
    else
        addPhase(phase, passes, secondsEach);
}

void StepScript::analysed() const
{
    if (hook_ != nullptr)
        hook_();
}

std::size_t StepScript::framesFor(double seconds) const
{
    return static_cast<std::size_t>(std::llround(std::max(0.0, seconds) * ctx_.sampleRate));
}

const double* StepScript::pick(const double* left, const double* right) const
{
    return ctx_.stereo && right != nullptr && ctx_.channel == core::AnalysedChannel::Right ? right : left;
}

double StepScript::progressSec() const
{
    return static_cast<double>(consumed_) / ctx_.sampleRate;
}

double StepScript::plannedSec() const
{
    std::size_t total = 0;
    for (const auto& s : plan_)
        total += s.frames;
    return static_cast<double>(total) / ctx_.sampleRate;
}

double StepScript::segmentSeconds() const
{
    return static_cast<double>(segmentForwarded_) / ctx_.sampleRate;
}

void StepScript::feed(const double* left, const double* right, std::size_t frames)
{
    auto skip = [&](std::size_t k) {
        left += k;
        right = right != nullptr ? right + k : nullptr;
        frames -= k;
    };
    while (frames > 0 && !done_ && segment_ < plan_.size())
    {
        if (noticeLeft_ > 0) // Auto 的倒数：这段音频丢掉，倒数完再清这一阶段收到的东西
        {
            const std::size_t k = std::min(frames, noticeLeft_);
            noticeLeft_ -= k;
            skip(k);
            if (noticeLeft_ == 0)
            {
                resetPhase(plan_[segment_].phase);
                live_.notice = FlowNotice::None;
            }
            updateLive();
            continue;
        }
        if (waiting_ || held_) // 待开始、收完停住：整块丢掉
            return;
        if (guardLeft_ > 0) // 刚开始：丢掉点击声
        {
            const std::size_t k = std::min(frames, guardLeft_);
            guardLeft_ -= k;
            skip(k);
            continue;
        }
        const Segment seg = plan_[segment_];
        const std::size_t k = std::min({frames, seg.frames - inSegment_, segmentFeedLimit()});
        delay(seg, left, right, k);
        inSegment_ += k;
        skip(k);
        const bool early = finishedEarly();
        if (inSegment_ == seg.frames && !early)
            plan_[segment_].frames += extendSegment(seg);
        if (inSegment_ == plan_[segment_].frames || early || segmentFilled(seg))
            closeSegment(seg, true, early);
        updateLive();
    }
}

void StepScript::waitForStart()
{
    if (!manual() || segment_ >= plan_.size())
        return;
    waiting_ = true;
    guardLeft_ = 0; // 点“开始”时 begin() 再放点击保护
    updateLive();
}

bool StepScript::begin()
{
    if (!manual() || done_ || !waiting_ || segment_ >= plan_.size())
        return false;
    waiting_ = false;
    guardLeft_ = guardFrames_;
    live_.notice = FlowNotice::None;
    updateLive();
    return true;
}

bool StepScript::end()
{
    if (!manual() || done_ || waiting_ || held_ || segment_ >= plan_.size() || !reached_)
        return false;
    const Segment seg = plan_[segment_];
    closeSegment(seg, false, false);
    updateLive();
    return true;
}

bool StepScript::backAllowed() const
{
    if (!manual() || done_ || held_ || segment_ == 0 || segment_ >= plan_.size())
        return false;
    const Segment& seg = plan_[segment_];
    return plan_[segment_ - 1].phase == seg.phase && canGoBack(seg);
}

// 回到上一段：正在收的这一段（不管是待开始还是收到一半）和上一段收到的都丢掉，回到上一段的待开始
bool StepScript::back()
{
    if (!backAllowed())
        return false;
    dropSegment(plan_[segment_]);
    retake(segment_ - 1, core::TakeAgain::Back);
    return true;
}

// 收完停住时重测最后一段：丢掉它，回到它的待开始
bool StepScript::redo()
{
    if (!manual() || done_ || !held_ || segment_ >= plan_.size())
        return false;
    held_ = false;
    retake(segment_, core::TakeAgain::Redo);
    return true;
}

// 收完停住时完成：照常做这一阶段的分析，进下一段（方向步可能追加确认的那一对）或收完这一步
bool StepScript::accept()
{
    if (!manual() || done_ || !held_ || segment_ >= plan_.size())
        return false;
    held_ = false;
    const Segment seg = plan_[segment_]; // 复制：这一阶段的分析可能往计划里追加段
    advance(seg, true, false);
    updateLive();
    return true;
}

void StepScript::markSegment()
{
    if (marks_.size() <= segment_)
        marks_.resize(segment_ + 1);
    marks_[segment_] = {consumed_, envelope_.here(), watch_};
}

// 第一段的起点没有记：它从这一步的开头收，就是默认的零位置
void StepScript::retake(std::size_t index, core::TakeAgain again)
{
    delayL_.clear();
    delayR_.clear();
    delayHead_ = 0;
    segment_ = index;
    const Segment& seg = plan_[segment_];
    dropSegment(seg);
    const SegmentMark m = index < marks_.size() ? marks_[index] : SegmentMark{};
    // 进度、证据包络和无信号观察一起退。万一记下的位置比现在晚，三者都不动
    if (envelope_.rewindTo(m.envelope))
    {
        consumed_ = m.consumed;
        rewindWatch(m.watch);
    }
    inSegment_ = 0;
    segmentForwarded_ = 0;
    reached_ = false;
    segmentBegins(seg);
    waiting_ = true;
    guardLeft_ = 0; // 点“开始”时 begin() 再放点击保护
    live_.notice = FlowNotice::None;
    live_.again = again;
    updateLive();
}

// 点击保护的延迟：样本先在这里放 guardFrames_ 帧，再送去分析。Auto 下没有延迟
void StepScript::delay(const Segment& seg, const double* left, const double* right, std::size_t frames)
{
    if (guardFrames_ == 0)
    {
        forward(seg, left, right, frames);
        return;
    }
    delayL_.insert(delayL_.end(), left, left + frames);
    if (right != nullptr)
        delayR_.insert(delayR_.end(), right, right + frames);
    const std::size_t held = delayL_.size() - delayHead_;
    if (held > guardFrames_)
    {
        const std::size_t out = held - guardFrames_;
        forward(seg, delayL_.data() + delayHead_, delayR_.empty() ? nullptr : delayR_.data() + delayHead_, out);
        delayHead_ += out;
    }
    if (delayHead_ >= guardFrames_) // 送走的攒够了再挪，摊下来每个样本只挪一次
    {
        delayL_.erase(delayL_.begin(), delayL_.begin() + static_cast<std::ptrdiff_t>(delayHead_));
        if (!delayR_.empty())
            delayR_.erase(delayR_.begin(), delayR_.begin() + static_cast<std::ptrdiff_t>(delayHead_));
        delayHead_ = 0;
    }
}

std::optional<core::NoSignalResult> StepScript::noSignal() const
{
    if (!watch_.closedOne && !done())
        return std::nullopt;
    return watch_.zeros.verdict(ctx_.sampleRate, {ctx_.signalSeenBefore});
}

void StepScript::forward(const Segment& seg, const double* left, const double* right, std::size_t frames)
{
    if (frames == 0)
        return;
    watch_.zeros.push(pick(left, right), frames); // 和读数一样只看分析的那一路
    if (recordEvidence_)
        envelope_.push(pick(left, right), frames);
    take(seg, left, right, frames);
    consumed_ += frames;
    segmentForwarded_ += frames;
}

void StepScript::closeSegment(const Segment& seg, bool keep, bool early)
{
    if (keep && delayL_.size() > delayHead_)
        forward(seg, delayL_.data() + delayHead_, delayR_.empty() ? nullptr : delayR_.data() + delayHead_,
                delayL_.size() - delayHead_);
    delayL_.clear();
    delayR_.clear();
    delayHead_ = 0;
    watch_.closedOne = true;
    segmentClosed(seg, !keep);
    const bool phaseEnds = early || segment_ + 1 == plan_.size() || plan_[segment_ + 1].phase != seg.phase;
    if (phaseEnds && !early && manual() && holdsAtEnd(seg.phase))
    {
        held_ = true; // 先停住：用户完成（accept）才做这一阶段的分析，也可以重测最后一段（redo）
        return;
    }
    advance(seg, phaseEnds, early);
}

void StepScript::advance(const Segment& seg, bool phaseEnds, bool early)
{
    if (phaseEnds)
    {
        // 重来有上限：一直重来不成，就按收到的音频往下走，由分析给出再测与原因
        const FlowNotice notice = endOfPhase(seg.phase);
        if (notice != FlowNotice::None && restarts_ < std::lround(thr::session::restarts_max))
        {
            ++restarts_;
            restartPhase(notice);
            return;
        }
    }
    inSegment_ = 0;
    segmentForwarded_ = 0;
    reached_ = false;
    segment_ = early ? plan_.size() : segment_ + 1;
    done_ = segment_ >= plan_.size();
    if (done_)
        return;
    if (plan_[segment_].phase != seg.phase)
    {
        envelope_.mark(); // 新阶段从这里开始：这一阶段重来时证据波形与进度退回这里
        phaseStart_ = consumed_;
        watchAtPhaseStart_ = watch_;
    }
    // 循环只保留当前遍的计划。已完成的段不再返回，也不收集证据包络。
    if (plan_[segment_].rounds == 0)
    {
        plan_.erase(plan_.begin(), plan_.begin() + static_cast<std::ptrdiff_t>(segment_));
        segment_ = 0;
    }
    live_.again = core::TakeAgain::None;
    markSegment();
    segmentBegins(plan_[segment_]);
    waiting_ = waitsBeforeSegment(plan_[segment_]);
}

// 退回时丢掉的样本里有信号，无信号观察就退回 at：被丢掉的响声不能挡住之后全静音的一遍。
// 丢掉的也全是静音（到现在为止没听到过信号）就照样算进去，丢掉的段也算收完：输入一直是静音时马上停测，
// 不必先重来几遍。这时不会误停，因为到现在为止分析看过的样本全是静音。
void StepScript::rewindWatch(const ZeroState& at)
{
    if (watch_.zeros.heard())
        watch_ = at;
}

// 回到这一阶段的第一遍，进度与证据波形也退回去。Auto：先倒数 notice_s
// 秒（这段音频丢掉），倒数完再清这一阶段收到的东西； Manual：马上清掉，回到待开始，提示留到用户再开始
void StepScript::restartPhase(FlowNotice notice)
{
    const StepPhase phase = plan_[segment_].phase;
    std::size_t first = segment_;
    while (first > 0 && plan_[first - 1].phase == phase)
        --first;
    segment_ = first;
    inSegment_ = 0;
    segmentForwarded_ = 0;
    reached_ = false;
    consumed_ = phaseStart_;
    rewindWatch(watchAtPhaseStart_);
    envelope_.rewind();
    live_.notice = notice;
    if (manual())
    {
        resetPhase(phase);
        segmentBegins(plan_[segment_]);
        waiting_ = true;
    }
    else
        noticeLeft_ = std::max<std::size_t>(1, framesFor(thr::session::notice_s));
    updateLive();
}

void StepScript::updateLive()
{
    if (segment_ >= plan_.size())
    {
        // 最后一段已经结束：没有可以开始或结束的段了
        live_.waiting = false;
        live_.canEnd = false;
        live_.held = false;
        live_.canBack = false;
        live_.need = core::PhaseNeed::None;
        live_.needLeft = 0.0;
        live_.heard = 0.0;
        return;
    }
    const Segment& seg = plan_[segment_];
    live_.phase = seg.phase;
    live_.round = seg.round;
    live_.rounds = seg.rounds;
    live_.phaseElapsedSec = static_cast<double>(inSegment_) / ctx_.sampleRate;
    live_.phaseDurationSec = static_cast<double>(seg.frames) / ctx_.sampleRate;
    if (seg.phase == StepPhase::Direction)
        live_.directionIndex = seg.round - 1;
    live_.noticeSec = static_cast<double>(noticeLeft_) / ctx_.sampleRate;
    live_.waiting = waiting_;
    // 够了就一直够：后面的音频改变了百分位，也不把已经能按的“结束”收回去。够了之后不再数（有声秒数每次要对全部帧
    // 重算百分位），heard 停在够了的那一刻
    if (!reached_)
    {
        const Need n = manual() ? need(seg) : Need{};
        reached_ = manual() && !waiting_ && n.left <= 0.0;
        live_.need = n.kind;
        live_.needLeft = reached_ ? 0.0 : std::max(0.0, n.left);
        live_.heard = n.heard;
    }
    live_.canEnd = manual() && !waiting_ && !held_ && reached_;
    live_.held = held_;
    live_.canBack = backAllowed();
}

namespace
{
void append(std::vector<double>& to, const double* from, std::size_t frames)
{
    to.insert(to.end(), from, from + frames);
}

int count(double v)
{
    return static_cast<int>(std::lround(v));
}

// 安静步最少要收多久，由两项分析自己的下限推出：电流声的 Welch 至少要 hum.min_segments 段
// （第一段一个窗长，之后每段多一个跳距），底噪至少要 noise.min_frames 帧。少于它们，结果就是 too-short
double quietMinSeconds()
{
    const double hum =
        thr::hum::welch_window_s * (1.0 + (thr::hum::min_segments - 1.0) * (1.0 - thr::hum::welch_overlap));
    const double noise = thr::noise::min_frames * thr::noise::frame_ms * 1e-3;
    return std::max(hum, noise);
}

core::BandwidthResult voiceBandwidth(const std::vector<double>& samples, double rate, core::BandwidthSource source)
{
    // 不依赖停顿的缺高频判据只在距离步开：连接步的输入可能不是人声（测试音、低次谐波、贝斯、电流声），
    // 那里“测不出”不能改判成“缺高频”
    core::VoiceBandwidthOptions options;
    options.noPauseLacking = source == core::BandwidthSource::Speech;
    const auto voice = core::analyseVoiceBandwidth(samples, rate, options);
    core::BandwidthResult result;
    result.verdict.source = source;
    result.verdict.cause = voice.cause;
    result.verdict.unknownReason = voice.unknownReason;
    result.verdict.dark = voice.dark;
    result.voice = voice.measures;
    result.lowCut = core::analyseVoiceLowCut(samples, rate);
    result.measures.levelDb.fill(core::dsp::powerToDb(0.0)); // 人声结果不带底噪频带读数
    if (voice.state == core::VoiceBandwidthState::Ok)
        result.verdict.state = core::BandwidthState::Ok;
    else if (voice.state == core::VoiceBandwidthState::Cutoff)
        result.verdict.state = core::BandwidthState::Cutoff;
    else if (voice.state == core::VoiceBandwidthState::Lacking)
        result.verdict.state = core::BandwidthState::Lacking;
    return result;
}

// ---- 接通：观察窗内的无信号诊断；立体声轨再做声道检查 ----
class ConnectStep final : public StepScript
{
public:
    ConnectStep(const StepContext& ctx, AnalysisHook hook) : StepScript(ctx, hook)
    {
        addPhase(StepPhase::None, 1, thr::no_signal::low_flat_window_s);
    }

    StepOutput finish() override
    {
        StepOutput out;
        const core::NoSignalContext nctx{ctx_.signalSeenBefore};
        const auto* louder = &left_;
        auto best = core::analyseNoSignal(left_, ctx_.sampleRate, nctx);
        analysed();
        if (ctx_.stereo)
        {
            // 无信号看有声音的那一路：取最响一帧更高的那一路
            auto other = core::analyseNoSignal(right_, ctx_.sampleRate, nctx);
            analysed();
            if (other.measures.maxFrameDbfs > best.measures.maxFrameDbfs)
            {
                best = other;
                louder = &right_;
            }
            out.results.channels = core::analyseChannels(left_, right_, ctx_.sampleRate);
            analysed();
        }
        out.signalSeen = best.verdict.state == core::SignalState::Ok;
        out.results.noSignal = best;
        out.noiseFloorRms = noiseFloor(*louder, best);
        if (*out.signalSeen)
        {
            out.results.bandwidth = voiceBandwidth(*louder, ctx_.sampleRate, core::BandwidthSource::Sentence);
            analysed();
        }
        return out;
    }

private:
    void take(const Segment&, const double* left, const double* right, std::size_t frames) override
    {
        append(left_, left, frames);
        if (ctx_.stereo && right != nullptr)
            append(right_, right, frames);
    }

    std::size_t extendSegment(const Segment& seg) override
    {
        namespace n = thr::no_signal;
        const auto base = framesFor(n::low_flat_window_s);
        const auto end = base + framesFor(n::connect_max_extra_s);
        if (seg.frames >= end)
            return 0;
        const auto frame = std::max(std::size_t{1}, framesFor(thr::channel_check::frame_ms * 1e-3));
        if (seg.frames == base)
        {
            floorL_ = activityFloor(left_, frame);
            floorR_ = activityFloor(right_, frame);
            const auto tail = std::min(base, framesFor(n::connect_tail_s));
            checkActivity(base - tail, base, frame);
            if (quietFrames_ >= tail)
                return 0;
        }
        else
            checkActivity(checked_, seg.frames, frame);

        checked_ = seg.frames;
        const auto pause = framesFor(n::connect_pause_s);
        return quietFrames_ >= pause ? 0 : std::min({frame, end - seg.frames, pause - quietFrames_});
    }

    // 给增益步平顶容差用的底噪：诊断读数里的 P10。诊断跳过了没有声音的帧，所以从第一帧有声音的开始，
    // 后面只要还有静音帧（噪声门把停顿关掉了），P10 就是说话声的电平，不当底噪给出去。
    // 开头的静音不算：可能只是监听开得晚
    std::optional<double> noiseFloor(const std::vector<double>& x, const core::NoSignalResult& r) const
    {
        const auto frame = framesFor(thr::no_signal::frame_ms * 1e-3);
        const auto heard =
            std::find_if(x.begin(), x.end(), [](double v) { return core::dsp::audibleOrZero(v) != 0.0; });
        if (frame == 0 || heard == x.end())
            return std::nullopt;
        const auto lead = static_cast<std::size_t>(heard - x.begin()) / frame;
        if (core::dsp::audibleFrames(x, frame).size() < x.size() / frame - lead)
            return std::nullopt;
        return std::sqrt(core::dsp::dbToPower(r.measures.p10FrameDbfs));
    }

    // 用观察窗内的低百分位估计各路底噪，沿用声道检查的分帧、相对门限。
    // 门限不低于诊断当作没有声音的那条线：噪声门慢慢关上时，低到听不见的尾巴不算还在说话，
    // 否则窗口一直延长，末尾攒够一段零就成了“信号断了”
    static double activityFloor(const std::vector<double>& samples, std::size_t frame)
    {
        core::dsp::FrameMeanSquare meter(frame);
        for (double x : samples)
            meter.add(core::dsp::finiteOrZero(x));
        return std::max(core::dsp::percentile(meter.frames(), thr::channel_check::floor_percentile) *
                            core::dsp::dbToPower(thr::channel_check::active_over_floor_db),
                        thr::no_signal::silent_amplitude * thr::no_signal::silent_amplitude);
    }

    static bool active(const std::vector<double>& samples, std::size_t start, std::size_t end, double floor)
    {
        if (samples.size() < end)
            return false;
        double power = 0.0;
        for (auto i = start; i < end; ++i)
        {
            const double x = core::dsp::finiteOrZero(samples[i]);
            power += x * x;
        }
        return power > floor * static_cast<double>(end - start);
    }

    void checkActivity(std::size_t start, std::size_t end, std::size_t frame)
    {
        while (start < end)
        {
            const auto next = std::min(start + frame, end);
            if (active(left_, start, next, floorL_) || active(right_, start, next, floorR_))
                quietFrames_ = 0;
            else
                quietFrames_ += next - start;
            start = next;
        }
    }

    std::vector<double> left_, right_;
    double floorL_ = 0.0, floorR_ = 0.0;
    std::size_t checked_ = 0, quietFrames_ = 0;
};

// ---- 增益：两路的峰值、削波与响度；顺带记下说话电平给安静步算 SNR ----
class GainStep final : public StepScript
{
public:
    GainStep(const StepContext& ctx, AnalysisHook hook)
        : StepScript(ctx, hook), gain_(ctx.sampleRate, ctx.stereo, core::GainContext{ctx.noiseFloorRms}),
          speech_(ctx.sampleRate)
    {
        addPhase(StepPhase::None, 1, thr::session::gain_s);
    }

    StepOutput finish() override
    {
        StepOutput out;
        out.results.gain = gain_.finish();
        analysed();
        out.speechLevelDbfsA = speech_.finish();
        analysed();
        return out;
    }

private:
    void take(const Segment&, const double* left, const double* right, std::size_t frames) override
    {
        gain_.push(left, ctx_.stereo ? right : nullptr, frames);
        speech_.push(pick(left, right), frames);
    }

    // 有声的秒数用说话电平的同一条活跃帧规则
    Need need(const Segment&) const override
    {
        const double voiced = speech_.activeSeconds();
        return {core::PhaseNeed::VoiceSeconds, thr::session::gain_min_voice_s - voiced, voiced};
    }

    core::GainAnalyser gain_;
    core::SpeechLevelAnalyser speech_;
};

// ---- 安静：底噪与 SNR、电流声、设备处理 ----
class QuietStep final : public StepScript
{
public:
    QuietStep(const StepContext& ctx, AnalysisHook hook)
        : StepScript(ctx, hook), noise_(ctx.sampleRate, core::NoiseContext{ctx.speechLevelDbfsA}), hum_(ctx.sampleRate)
    {
        addPhase(StepPhase::None, 1, thr::session::quiet_s);
    }

    StepOutput finish() override
    {
        StepOutput out;
        out.results.noise = noise_.finish();
        analysed();
        out.results.hum = hum_.finish();
        analysed();
        core::DeviceProcessingContext dctx;
        if (out.results.noise->confidence.level == core::Reliability::Trusted)
            dctx.noiseFloorDbfs = out.results.noise->measures.noiseDbfs;
        out.results.deviceProcessing = core::analyseDeviceProcessing(samples_, ctx_.sampleRate, dctx);
        analysed();
        out.results.bandwidth = core::analyseNoiseBandwidth(samples_, ctx_.sampleRate);
        analysed();
        return out;
    }

private:
    void take(const Segment&, const double* left, const double* right, std::size_t frames) override
    {
        const double* x = pick(left, right);
        noise_.push(x, frames);
        hum_.push(x, frames);
        append(samples_, x, frames);
    }

    Need need(const Segment&) const override
    {
        const double heard = segmentSeconds();
        return {core::PhaseNeed::Seconds, quietMinSeconds() - heard, heard};
    }

    core::NoiseAnalyser noise_;
    core::HumAnalyser hum_;
    std::vector<double> samples_;
};

// 一下拍手给用户看的判定：500 Hz 与 1 kHz（主指标 Tmid 的两个频带）都量出来才算有效；
// 有一个频带被门限作废算 truncated，峰噪比不够算 too-soft，其余（拟合差、衰减太短、没有噪声参考）算 noisy
core::ClapState clapState(const core::ReverbClap& clap)
{
    using core::ClapBandStatus;
    const ClapBandStatus a = clap.bands[0].status;
    const ClapBandStatus b = clap.bands[1].status;
    auto measured = [](ClapBandStatus s) { return s == ClapBandStatus::Valid || s == ClapBandStatus::Outlier; };
    if (measured(a) && measured(b))
        return core::ClapState::Valid;
    if (a == ClapBandStatus::Gated || b == ClapBandStatus::Gated)
        return core::ClapState::Truncated;
    if (a == ClapBandStatus::LowPnr || b == ClapBandStatus::LowPnr)
        return core::ClapState::TooSoft;
    return core::ClapState::Noisy;
}

// 实时显示的拍手（房间步的拍手、位置步的轻拍）只往后接（ClapAnalyser::findClapsAfter）：已经显示的几下原样留着，
// 不随后来更响的拍手重新挑，也不重新判；收尾时用已显示的几下（沿用显示时的分析）加上之后找到的几下
// （尾巴还没收完的也算）一起汇总。

// ---- 房间：边收边看拍手，凑够有效的几下或拍满上限就收尾；门限让整组作废时倒数后整步重来 ----
class RoomStep final : public StepScript
{
public:
    RoomStep(const StepContext& ctx, AnalysisHook hook)
        : StepScript(ctx, hook), capture_(std::make_unique<core::ClapAnalyser>(ctx.sampleRate, ctx.speechLevelDbfsA)),
          every_(framesFor(thr::session::live_clap_every_s))
    {
        addPhase(StepPhase::None, 1, thr::session::room_max_s);
    }

    StepOutput finish() override
    {
        StepOutput out;
        if (!final_)
        {
            final_ = capture_->finishReverb(capture_->findClapsAfter(shown_), live_.clapDetails);
            analysed();
        }
        out.results.reverb = final_->result;
        return out;
    }

private:
    void take(const Segment&, const double* left, const double* right, std::size_t frames) override
    {
        capture_->push(pick(left, right), frames);
        received_ += frames;
        sinceLook_ += frames;
        if (sinceLook_ >= every_)
        {
            sinceLook_ = 0;
            look();
        }
    }

    // 只报尾巴已经收完的几下，免得一下拍手还没衰减完就先被判成 noisy；报过的几下不收回、不改判定，
    // 计数和自动结束都按报出来的这几下
    void look()
    {
        const std::vector<core::ClapEvent> events = capture_->findClapsAfter(shown_);
        const auto analysis = capture_->finishReverb(events, live_.clapDetails);
        analysed();
        const double heard = static_cast<double>(received_) / ctx_.sampleRate;
        const auto most = static_cast<std::size_t>(count(thr::session::room_claps_max));
        for (std::size_t i = shown_.size(); i < analysis.claps.size() && shown_.size() < most; ++i)
        {
            const auto& clap = analysis.claps[i];
            if (clap.timeSec + thr::reverb::segment_after_s > heard)
                break;
            shown_.push_back(events[i]);
            live_.claps.push_back(clapState(clap));
            live_.clapDetails.push_back(clap);
        }
    }

    long valid() const
    {
        return static_cast<long>(std::count(live_.claps.begin(), live_.claps.end(), core::ClapState::Valid));
    }

    bool finishedEarly() const override
    {
        return valid() >= count(thr::session::room_claps_needed) ||
               live_.claps.size() >= static_cast<std::size_t>(count(thr::session::room_claps_max));
    }

    // 手动结束要 500 Hz 与 1 kHz 都还能各留下 reverb.repeat_min_kept 下：少于它，T20 一定给不出
    Need need(const Segment&) const override
    {
        const auto n = static_cast<double>(valid());
        return {core::PhaseNeed::Claps, thr::reverb::repeat_min_kept - n, n};
    }

    FlowNotice endOfPhase(StepPhase) override
    {
        final_ = capture_->finishReverb(capture_->findClapsAfter(shown_), live_.clapDetails);
        analysed();
        return final_->result.verdict.gated ? FlowNotice::Gated : FlowNotice::None;
    }

    void resetPhase(StepPhase) override
    {
        capture_ = std::make_unique<core::ClapAnalyser>(ctx_.sampleRate, ctx_.speechLevelDbfsA);
        shown_.clear();
        live_.claps.clear();
        live_.clapDetails.clear();
        received_ = 0;
        sinceLook_ = 0;
        final_.reset();
    }

    std::unique_ptr<core::ClapAnalyser> capture_;
    std::vector<core::ClapEvent> shown_; // 已经报给界面的几下，按先后
    std::size_t every_;
    std::size_t received_ = 0;
    std::size_t sinceLook_ = 0;
    std::optional<core::ReverbAnalysis> final_;
};

// ---- 位置：轻拍（D/R）→ 爆破音字表 → 齿音字表 → 自然念一段；口水音用字表加自然的一段一起分析 ----
// Manual 下各阶段的最低量：轻拍要 direct_ratio.min_clean_claps 下没削波、量得出的；两个字表各要 word_list_min_events
// 个音节（数的就是各自的分析找到的事件）；自然念要 natural_min_voice_s 秒有声。
// Manual 下自然念的长度是 session.natural_read_s（念完一遍就从头再念，到时间自己结束），Auto 下仍是
// click.analysis_window_s，宿主测试的时间轴不变；到时间有声秒数还不够也照样结束，口水音按收到的那些分析。
// Manual 下轻拍不按遍计时：一直听，凑够 session.soft_claps 下就自己进字表（用户在唱歌的位置，不用回来点“结束”），
// session.soft_clap_max_s 是上限；每一下的判定放在 live.taps，削波的那一下当场就请用户拍轻一点
class PositionStep final : public StepScript
{
public:
    PositionStep(const StepContext& ctx, AnalysisHook hook)
        : StepScript(ctx, hook), claps_(std::make_unique<core::ClapAnalyser>(ctx.sampleRate, ctx.speechLevelDbfsA)),
          natural_(ctx.sampleRate), clapEvery_(framesFor(thr::session::live_clap_every_s)),
          wordsEvery_(framesFor(thr::session::live_words_every_s))
    {
        if (manual())
            addPhase(StepPhase::SoftClap, 1, thr::session::soft_clap_max_s);
        else
            addPhase(StepPhase::SoftClap, count(thr::session::soft_claps), thr::session::soft_clap_round_s);
        addPasses(StepPhase::Plosive, count(thr::session::word_list_rounds), thr::session::word_list_round_s);
        addPasses(StepPhase::Sibilant, count(thr::session::word_list_rounds), thr::session::word_list_round_s);
        addPhase(StepPhase::Natural, 1, manual() ? thr::session::natural_read_s : thr::click::analysis_window_s);
    }

    StepOutput finish() override
    {
        StepOutput out;
        if (directRatio_)
            out.results.directRatio = directRatio_->result;
        out.results.plosive = core::analysePlosive(plosive_, ctx_.sampleRate);
        analysed();
        out.results.sibilance = core::analyseSibilance(sibilant_, ctx_.sampleRate);
        analysed();
        std::vector<double> speech;
        speech.reserve(plosive_.size() + sibilant_.size() + naturalTake_.size());
        speech.insert(speech.end(), plosive_.begin(), plosive_.end());
        speech.insert(speech.end(), sibilant_.begin(), sibilant_.end());
        speech.insert(speech.end(), naturalTake_.begin(), naturalTake_.end());
        out.results.click = core::analyseClicks(speech, ctx_.sampleRate);
        analysed();
        out.results.bandwidth = voiceBandwidth(speech, ctx_.sampleRate, core::BandwidthSource::Speech);
        analysed();
        // 三项分析各自从自己那段音频的开头计时，换算到这一步的时间轴（与证据波形同一条轴）。
        // 口水音分析的是三段拼起来的音频，按标记起点落在哪一段分别换算，不假定三段在轴上首尾相接
        moveMarks(out.results.plosive, [this](double) { return seconds(plosiveAt_); });
        moveMarks(out.results.sibilance, [this](double) { return seconds(sibilantAt_); });
        moveMarks(out.results.click, [this](double t) { return clickOffset(t); });
        return out;
    }

private:
    void take(const Segment& seg, const double* left, const double* right, std::size_t frames) override
    {
        const double* x = pick(left, right);
        switch (seg.phase)
        {
        case StepPhase::SoftClap:
            claps_->push(x, frames);
            softFrames_ += frames;
            if (manual() && (sinceLook_ += frames) >= clapEvery_)
            {
                sinceLook_ = 0;
                lookSoftClaps();
            }
            break;
        case StepPhase::Plosive:
            if (plosive_.empty())
                plosiveAt_ = heardFrames();
            append(plosive_, x, frames);
            countSyllables(plosive_, plosiveEvents_, frames, [](const std::vector<double>& s, double fs) {
                return core::analysePlosive(s, fs).measures.events;
            });
            break;
        case StepPhase::Sibilant:
            if (sibilant_.empty())
                sibilantAt_ = heardFrames();
            append(sibilant_, x, frames);
            countSyllables(sibilant_, sibilantEvents_, frames, [](const std::vector<double>& s, double fs) {
                return core::analyseSibilance(s, fs).measures.events;
            });
            break;
        default:
            if (naturalTake_.empty())
                naturalAt_ = heardFrames();
            append(naturalTake_, x, frames);
            if (manual())
                natural_.push(x, frames);
            break;
        }
    }

    Need need(const Segment& seg) const override
    {
        switch (seg.phase)
        {
        case StepPhase::SoftClap:
            return {core::PhaseNeed::Claps, thr::direct_ratio::min_clean_claps - cleanClaps_, cleanClaps_};
        case StepPhase::Plosive:
            return syllables(plosiveEvents_);
        case StepPhase::Sibilant:
            return syllables(sibilantEvents_);
        default:
            break;
        }
        const double voiced = natural_.activeSeconds();
        return {core::PhaseNeed::VoiceSeconds, thr::session::natural_min_voice_s - voiced, voiced};
    }

    static Need syllables(std::int64_t events)
    {
        const auto n = static_cast<double>(events);
        return {core::PhaseNeed::Syllables, thr::session::word_list_min_events - n, n};
    }

    void segmentBegins(const Segment& seg) override
    {
        sinceLook_ = 0;
        if (seg.phase != StepPhase::SoftClap)
            live_.taps.clear();
    }

    bool segmentFilled(const Segment& seg) const override
    {
        return manual() && seg.phase == StepPhase::SoftClap && cleanClaps_ >= thr::session::soft_claps;
    }

    // 轻拍：只报尾巴已经收完的几下，削波的、量不出直达声的不算数；报过的几下不收回、不改判定（和房间步一样）
    void lookSoftClaps()
    {
        const std::vector<core::ClapEvent> events = claps_->findClapsAfter(shownTaps_);
        const auto a = claps_->finishDirectRatio(events, shownTapDetails_);
        analysed();
        const double heard = static_cast<double>(softFrames_) / ctx_.sampleRate;
        for (std::size_t i = shownTaps_.size(); i < a.claps.size(); ++i)
        {
            const auto& c = a.claps[i];
            if (c.timeSec + thr::direct_ratio::segment_after_s > heard)
                break;
            using core::TapState;
            const TapState t = c.clipped ? TapState::Clipped : c.usable ? TapState::Valid : TapState::Unmeasured;
            shownTaps_.push_back(events[i]);
            shownTapDetails_.push_back(c);
            live_.taps.push_back(t);
            cleanClaps_ += t == TapState::Valid ? 1.0 : 0.0;
        }
    }

    // 字表：每隔 live_words_every_s 用这一遍字表自己的分析数一次音节，够了就不再数
    template<class F>
    void countSyllables(const std::vector<double>& take, std::int64_t& events, std::size_t frames, F analyse)
    {
        if (!manual() || events >= count(thr::session::word_list_min_events))
            return;
        sinceLook_ += frames;
        if (sinceLook_ < wordsEvery_)
            return;
        sinceLook_ = 0;
        events = analyse(take, ctx_.sampleRate);
        analysed();
    }

    // 没削波的几下不够时重拍：是削波刷掉的说“拍轻一点”。Manual 下凑够了才会自己结束、用户也要收够才能结束，
    // 走到这里不够只会是到了上限，这时拍得太少也重拍；Auto 下拍得太少照旧往下走，由 D/R 给出再测
    FlowNotice endOfPhase(StepPhase phase) override
    {
        if (phase != StepPhase::SoftClap)
            return FlowNotice::None;
        directRatio_ = claps_->finishDirectRatio(claps_->findClapsAfter(shownTaps_), shownTapDetails_);
        analysed();
        const auto& c = directRatio_->result.confidence;
        if (c.level != core::Reliability::Retest)
            return FlowNotice::None;
        if (c.reason == core::RetestReason::Clipped)
            return FlowNotice::ClapClipped;
        return manual() && c.reason == core::RetestReason::FewClaps ? FlowNotice::Redo : FlowNotice::None;
    }

    // 重来时丢掉这一阶段收到的音频，与进度、证据波形一起退回；这一段的起点在重新收到样本时再记。
    // 现在只有轻拍阶段会重来（endOfPhase 只对它要求重来），字表与自然朗读的分支目前跑不到，
    // 是给以后这些阶段也允许重来时准备的；到那时要补“重来之后标记与包络仍对得上”的用例
    void resetPhase(StepPhase phase) override
    {
        switch (phase)
        {
        case StepPhase::SoftClap:
            claps_ = std::make_unique<core::ClapAnalyser>(ctx_.sampleRate, ctx_.speechLevelDbfsA);
            shownTaps_.clear();
            shownTapDetails_.clear();
            directRatio_.reset();
            softFrames_ = 0;
            cleanClaps_ = 0.0;
            live_.taps.clear();
            break;
        case StepPhase::Plosive:
            plosive_.clear();
            plosiveEvents_ = 0;
            break;
        case StepPhase::Sibilant:
            sibilant_.clear();
            sibilantEvents_ = 0;
            break;
        default:
            naturalTake_.clear();
            natural_ = core::SpeechLevelAnalyser(ctx_.sampleRate);
            break;
        }
        sinceLook_ = 0;
    }

    double seconds(std::size_t frames) const { return static_cast<double>(frames) / ctx_.sampleRate; }

    // 拼起来的音频（爆破音字表、齿音字表、自然朗读）上的时刻 t 落在哪一段，就加那一段在这一步时间轴上的起点。
    // 三段现在总是首尾相接（这几个阶段不会重来），三个分支给出同一个平移量；不相接的情形目前跑不到，原因同 resetPhase
    double clickOffset(double t) const
    {
        const double p = seconds(plosive_.size());
        const double s = seconds(sibilant_.size());
        if (t < p)
            return seconds(plosiveAt_);
        if (t < p + s)
            return seconds(sibilantAt_) - p;
        return seconds(naturalAt_) - p - s;
    }

    // 标记的起止一起平移，平移量按起点算
    template<class R, class F>
    static void moveMarks(std::optional<R>& r, F offsetAt)
    {
        if (!r)
            return;
        for (auto& m : r->evidence.marks)
        {
            const double d = offsetAt(m.startSec);
            m.startSec += d;
            m.endSec += d;
        }
    }

    std::unique_ptr<core::ClapAnalyser> claps_;
    std::vector<core::ClapEvent> shownTaps_; // 已经报给界面的轻拍，按先后（Manual）
    std::vector<core::DirectRatioClap> shownTapDetails_; // 它们报出时的分析，收尾时沿用
    core::SpeechLevelAnalyser natural_; // 自然念的有声秒数（Manual）
    std::size_t clapEvery_, wordsEvery_;
    std::optional<core::DirectRatioAnalysis> directRatio_;
    std::vector<double> plosive_, sibilant_, naturalTake_;
    std::size_t plosiveAt_ = 0, sibilantAt_ = 0, naturalAt_ = 0; // 三段在这一步时间轴上的起点（帧）
    std::size_t softFrames_ = 0; // 轻拍阶段收到的帧
    std::size_t sinceLook_ = 0; // 距上次数拍手或音节收到的帧
    double cleanClaps_ = 0.0;
    std::int64_t plosiveEvents_ = 0, sibilantEvents_ = 0;
};

// ---- 方向：四个方向各唱一段；别的方向明显更响时追加确认，重唱当前方向与那个方向。
// 任一遍削波、或正面那一遍声音太小时 decideDirection 不比，直接出“无法得出结论”，不进确认 ----
class DirectionStep final : public StepScript
{
public:
    static constexpr int kCurrent = 0; // 用户开始时面对的方向就是当前方向
    static constexpr int kConfirmTakes = 2; // 确认重唱的那一对：当前方向、更响的那个方向

    // Manual 下第一个方向也等用户点“开始”：按下这一步的“开始”时用户还在电脑前，要先坐回去、摆好话筒。
    // Manual 下第 2 个方向起（确认的第 2 遍）可以回到上一个；四个方向（确认的两遍）收完先停住，用户完成才分析，
    // 也可以原地重测最后一个
    DirectionStep(const StepContext& ctx, AnalysisHook hook) : StepScript(ctx, hook), voice_(ctx.sampleRate)
    {
        addPhase(StepPhase::Direction, static_cast<int>(takes_.size()), thr::session::direction_take_s);
        waitForStart();
    }

    StepOutput finish() override
    {
        StepOutput out;
        out.results.direction = analysis_.result;
        out.direction = analysis_;
        return out;
    }

private:
    void take(const Segment& seg, const double* left, const double* right, std::size_t frames) override
    {
        const auto i = static_cast<std::size_t>(seg.round - 1);
        if (seg.phase == StepPhase::Confirm)
        {
            live_.directionIndex = seg.round == 1 ? kCurrent : analysis_.repeatIndex;
            append(confirm_[std::min<std::size_t>(i, 1)], pick(left, right), frames);
        }
        else
            append(audio_[std::min(i, audio_.size() - 1)], pick(left, right), frames);
        if (manual())
            voice_.push(pick(left, right), frames);
    }

    // 每个方向（确认的每一遍）各自要 direction_min_voice_s 秒有声
    Need need(const Segment&) const override
    {
        const double voiced = voice_.activeSeconds();
        return {core::PhaseNeed::VoiceSeconds, thr::session::direction_min_voice_s - voiced, voiced};
    }

    // 手动开始时，确认的每一遍朝哪个方向在这一段开始时就给出：待开始的卡片要先告诉用户转到哪里
    void segmentBegins(const Segment& seg) override
    {
        voice_ = core::SpeechLevelAnalyser(ctx_.sampleRate);
        if (manual() && seg.phase == StepPhase::Confirm)
            live_.directionIndex = seg.round == 1 ? kCurrent : analysis_.repeatIndex;
    }

    bool canGoBack(const Segment& seg) const override { return seg.round > 1; }
    bool holdsAtEnd(StepPhase) const override { return true; }

    void dropSegment(const Segment& seg) override
    {
        const auto i = static_cast<std::size_t>(seg.round - 1);
        if (seg.phase == StepPhase::Confirm)
            confirm_[std::min<std::size_t>(i, 1)].clear();
        else
            audio_[std::min(i, audio_.size() - 1)].clear();
    }

    FlowNotice endOfPhase(StepPhase phase) override
    {
        if (phase == StepPhase::Direction)
        {
            for (std::size_t i = 0; i < takes_.size(); ++i)
            {
                takes_[i] = core::measureDirectionTake(audio_[i], ctx_.sampleRate);
                analysed();
            }
            analysis_ = core::decideDirection(takes_, kCurrent);
            if (analysis_.needsRepeat)
                addPhase(StepPhase::Confirm, kConfirmTakes, thr::session::direction_take_s);
        }
        else if (phase == StepPhase::Confirm)
        {
            const auto current = core::measureDirectionTake(confirm_[0], ctx_.sampleRate);
            analysed();
            const auto other = core::measureDirectionTake(confirm_[1], ctx_.sampleRate);
            analysed();
            analysis_ = core::decideDirection(
                takes_, kCurrent,
                core::DirectionRepeat{current.levelDb, other.levelDb, current.overloaded || other.overloaded});
        }
        return FlowNotice::None;
    }

    std::array<core::DirectionTake, 4> takes_{};
    std::array<std::vector<double>, 4> audio_;
    std::array<std::vector<double>, kConfirmTakes> confirm_;
    core::DirectionAnalysis analysis_;
    core::SpeechLevelAnalyser voice_; // 当前这一段的有声秒数（Manual）
};
namespace phrase = thr::phrase;

StepContext phraseContext(StepContext ctx)
{
    ctx.control = PhaseControl::Manual;
    return ctx;
}

class PhraseStep final : public StepScript
{
public:
    PhraseStep(const StepContext& ctx, AnalysisHook hook, const PhraseReference* reference, core::PhraseChecks checks)
        : StepScript(phraseContext(ctx), hook, false),
          reference_(reference != nullptr ? *reference : PhraseReference{}), compare_(reference != nullptr),
          checks_(checks), vadFrames_(std::max<std::size_t>(1, framesFor(phrase::frame_ms / 1000.0)))
    {
        disableInputGuard();
        speech_.reserve(std::max<std::size_t>(1, framesFor(phrase::speech_max_s)));
        windowsDb_.reserve(framesFor(phrase::speech_max_s) / vadFrames_ + 1);
        addRound(1);
        if (!compare_)
            addRound(kReferenceRounds);
    }

    std::optional<IntermediatePhraseResult> takeIntermediatePhraseResult() override
    {
        if (results_.empty())
            return std::nullopt;
        auto result = std::move(results_.front());
        results_.pop_front();
        return result;
    }

    StepOutput finish() override
    {
        StepOutput out;
        if (compare_)
            return out;
        analysed();
        const auto match = core::alignPhrase(reference_.takeA, reference_.takeB).match;
        if (match == core::PhraseMatch::Match)
        {
            if (state::phraseRateFits(ctx_.sampleRate) && state::phraseTakeFits(reference_.takeA) &&
                state::phraseTakeFits(reference_.takeB))
            {
                reference_.sampleRate = ctx_.sampleRate;
                reference_.createdAtMs = std::chrono::duration_cast<std::chrono::milliseconds>(
                                             std::chrono::system_clock::now().time_since_epoch())
                                             .count();
                out.phraseRef = std::move(reference_);
            }
            else
                out.phraseRefError = core::PhraseRefError::InsufficientPoints;
        }
        else
            out.phraseRefError = match == core::PhraseMatch::Mismatch ? core::PhraseRefError::Mismatch
                                                                      : core::PhraseRefError::InsufficientPoints;
        return out;
    }

private:
    static constexpr int kReferenceRounds = static_cast<int>(phrase::reference_rounds);
    static_assert(kReferenceRounds == 2);

    void addRound(int round)
    {
        const int rounds = compare_ ? 0 : kReferenceRounds;
        addSegment(StepPhase::PhraseSpeech, round, rounds, phrase::speech_max_s);
    }

    bool waitsBeforeSegment(const Segment&) const override { return false; }

    Need need(const Segment&) const override
    {
        // 开头已丢掉 silence_drop_s，手动结束还会丢掉结尾点击保护，最低有效时长按两边都扣除后剩下的算
        const auto drop = framesFor(thr::session::click_guard_s);
        const auto kept = speech_.size() > drop ? speech_.size() - drop : 0;
        const double usable = static_cast<double>(kept) / ctx_.sampleRate;
        return {core::PhaseNeed::Seconds, phrase::speech_min_s - usable, usable};
    }

    std::size_t segmentFeedLimit() const override
    {
        const auto elapsed = framesFor(segmentSeconds());
        const auto drop = framesFor(phrase::silence_drop_s);
        return elapsed < drop ? drop - elapsed : vadFrames_ - vadUsed_;
    }

    static double samplePower(double sample)
    {
        const double x = std::clamp(core::dsp::finiteOrZero(sample), -1.0, 1.0);
        return x * x;
    }

    void take(const Segment&, const double* left, const double* right, std::size_t frames) override
    {
        const double* samples = pick(left, right);
        const auto elapsed = framesFor(segmentSeconds());
        const auto drop = framesFor(phrase::silence_drop_s);
        // 去掉前置安静段后，改在每遍朗读段开头丢掉 silence_drop_s，避开点开始时的点击声。
        const auto skip = elapsed < drop ? std::min(frames, drop - elapsed) : 0;
        const auto kept = frames - skip;
        if (kept == 0)
            return;
        const double* keptSamples = samples + skip;
        append(speech_, keptSamples, kept);
        for (std::size_t i = 0; i < kept; ++i)
            vadPower_ += samplePower(keptSamples[i]);
        vadUsed_ += kept;
        if (vadUsed_ == vadFrames_)
        {
            const double windowPower = vadPower_ / static_cast<double>(vadUsed_);
            const double windowDb = core::dsp::powerToDb(windowPower);
            // 数字静音的窗（宿主送零、上游噪声门、被归零的
            // NaN、只有听不见的残留）不更新最安静一窗，否则门限会一直落在绝对下限，
            // 底噪高于绝对下限时之后每一遍都等不到安静。它仍按安静窗计入。
            if (windowPower > thr::no_signal::silent_amplitude * thr::no_signal::silent_amplitude)
                quietestVadDb_ = std::min(quietestVadDb_, windowDb);
            else
                sawDigitalSilence_ = true;
            loudestVadDb_ = std::max(loudestVadDb_, windowDb);
            windowsDb_.push_back(windowDb);
            vadPower_ = 0.0;
            vadUsed_ = 0;
            classifyWindows();
        }
    }

    // 没有前置安静段，底噪只能从这次运行里最安静的一窗估，门限也就会随着录到的声音变：
    // - 最响和最安静的窗拉开 speech_vad_over_floor_db 以上之前，门限在所有窗之上，什么都不算有声。
    //   纯底噪（即使高于绝对下限）不会被当成说过话，之后一声清嗓再安静也不会提前结束。
    // - 拉开之后门限取最安静一窗往上 speech_vad_over_floor_db，信噪比不够两倍余量时取两者正中，
    //   这样信噪比只有约 20 dB 时底噪也不会被当成有声，说完后仍能等到安静。
    // - 绝对下限 speech_vad_floor_dbfs 托底。
    // 门限一变就按新门限把这一遍已收的窗整体重判，一开口就说话、还没录到安静窗时的那段话也照样算数。
    void classifyWindows()
    {
        const double spanDb = loudestVadDb_ - quietestVadDb_;
        const double over = phrase::speech_vad_over_floor_db;
        double gateDb = quietestVadDb_ + (spanDb >= over ? std::min(over, spanDb / 2.0) : over);
        // 这一遍出现过数字静音窗、而非零的窗之间又拉不开时，停顿多半是上游噪声门给的零：
        // 非零的只剩人声和门开关的过渡，按上面的规则什么都不算有声。这时离最响一窗两倍余量以内的非零窗都算有声。
        // 拉得开时照常按最安静一窗判：宿主中途送零而底噪一直在，底噪窗仍落在门限下面。
        if (sawDigitalSilence_ && spanDb < over)
            gateDb = loudestVadDb_ - 2.0 * over;
        gateDb = std::max(phrase::speech_vad_floor_dbfs, gateDb);
        const auto minRun = framesFor(phrase::speech_vad_min_voice_s);
        std::size_t run = 0;
        hasSpoken_ = false;
        quietFrames_ = 0;
        for (const double db : windowsDb_)
        {
            if (db >= gateDb)
            {
                run += vadFrames_;
                hasSpoken_ = hasSpoken_ || run >= minRun;
                quietFrames_ = 0;
            }
            else
            {
                run = 0;
                quietFrames_ += vadFrames_;
            }
        }
    }

    bool segmentFilled(const Segment& seg) const override
    {
        return seg.phase == StepPhase::PhraseSpeech && speech_.size() >= framesFor(phrase::speech_min_s) &&
               hasSpoken_ && quietFrames_ >= framesFor(phrase::speech_end_silence_s);
    }

    // 新一遍从朗读段开始收音：记下起点，这一遍的结果发布时据此判过期（第一遍从 0 开始）
    void segmentBegins(const Segment& seg) override
    {
        if (seg.phase == StepPhase::PhraseSpeech)
            takeStartFrame_ = heardFrames();
    }

    void segmentClosed(const Segment& seg, bool manualEnd) override
    {
        if (manualEnd)
        {
            const auto drop = framesFor(thr::session::click_guard_s);
            speech_.resize(speech_.size() - std::min(speech_.size(), drop));
        }
        analysed();
        auto take = core::analysePhraseTake(speech_, ctx_.sampleRate);
        speech_.clear();
        vadPower_ = 0.0;
        vadUsed_ = quietFrames_ = 0;
        windowsDb_.clear();
        sawDigitalSilence_ = false;
        hasSpoken_ = false;

        if (compare_)
        {
            const auto check = core::checkPhrase(reference_.takeA, reference_.takeB, take, checks_);
            const auto& d = check.delta;
            const auto& l = check.limit;
            core::PhraseResult result;
            result.verdict = {check.state, check.unknownReason, check.hint, check.statuses};
            result.measures = {d.levelDb, d.lowDb, d.highDb, d.alphaDb, d.f0Semitones, d.roomDb,      d.rate,
                               l.levelDb, l.lowDb, l.highDb, l.alphaDb, seg.round,     l.f0Semitones, l.rate};
            results_.push_back({std::move(result), takeStartFrame_});
            addRound(seg.round < std::numeric_limits<int>::max() ? seg.round + 1 : seg.round);
        }
        else if (seg.round == 1)
            reference_.takeA = std::move(take);
        else
            reference_.takeB = std::move(take);
    }

    PhraseReference reference_;
    bool compare_;
    core::PhraseChecks checks_;
    std::size_t vadFrames_;
    std::vector<double> speech_;
    std::deque<IntermediatePhraseResult> results_;
    std::uint64_t takeStartFrame_ = 0;
    double vadPower_ = 0.0;
    // 跨遍保留：同一次运行里底噪不变，前几遍的停顿也能帮后面的遍定门限
    double quietestVadDb_ = std::numeric_limits<double>::infinity();
    double loudestVadDb_ = -std::numeric_limits<double>::infinity();
    std::vector<double> windowsDb_; // 这一遍每个 VAD 窗的电平，门限变了就整体重判
    bool sawDigitalSilence_ = false; // 这一遍出现过数字静音窗
    std::size_t vadUsed_ = 0;
    std::size_t quietFrames_ = 0;
    bool hasSpoken_ = false;
};
} // namespace

std::unique_ptr<StepScript> makePhraseReferenceScript(const StepContext& ctx, AnalysisHook hook)
{
    return std::make_unique<PhraseStep>(ctx, hook, nullptr, core::kSpeechPhraseChecks);
}

std::unique_ptr<StepScript> makePhraseCompareScript(const StepContext& ctx, const PhraseReference& ref,
                                                    AnalysisHook hook, core::PhraseChecks checks)
{
    return std::make_unique<PhraseStep>(ctx, hook, &ref, checks);
}

std::unique_ptr<StepScript> makeScript(core::StepId id, const StepContext& ctx, AnalysisHook hook)
{
    switch (id)
    {
    case core::StepId::Connect: {
        StepContext automatic = ctx; // 接通只是一个观察窗，不分段、不等用户
        automatic.control = PhaseControl::Auto;
        return std::make_unique<ConnectStep>(automatic, hook);
    }
    case core::StepId::Gain:
        return std::make_unique<GainStep>(ctx, hook);
    case core::StepId::Quiet:
        return std::make_unique<QuietStep>(ctx, hook);
    case core::StepId::Room:
        return std::make_unique<RoomStep>(ctx, hook);
    case core::StepId::Position:
        return std::make_unique<PositionStep>(ctx, hook);
    case core::StepId::Direction:
        return std::make_unique<DirectionStep>(ctx, hook);
    }
    return nullptr;
}

double plannedSeconds(core::StepId id)
{
    StepContext ctx;
    const auto script = makeScript(id, ctx, nullptr);
    return script != nullptr ? script->plannedSec() : 0.0;
}
} // namespace miciri::session
