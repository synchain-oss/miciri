// SPDX-License-Identifier: GPL-3.0-or-later
//
// 各步的编排：一步由若干“段”组成（阶段 × 第几遍），每段有按采样计数的时长上限；音频按到达顺序喂进来。
// 阶段结束时可以要求重来这一阶段（测试中的提示，比如轻拍削波了），一步最多重来 restarts_max 次，之后照常往下走，
// 由分析给出再测与原因。所有时长都是采样计数，与墙钟无关。
//
// 段怎么开始、怎么结束有两种（PhaseControl）：
//   - Auto：段首尾相接，喂满一段就进下一段；重来时先丢掉 notice_s 秒的音频作为倒数，再从这一阶段的第一遍重来。
//     宿主探针用它，时间轴与分析次数和手动开始之前一样。
//   - Manual：第一段随这一步开始，之后每段先“待开始”，用户 begin() 才开始收；收够这一段的最低量（need()）后用户可以
//   end()，
//     到时长上限照样自动结束；轻拍凑够了也自己结束（segmentFilled()）。待开始时收到的音频全部丢掉。重来时回到这一阶段的待开始，带着提示，不倒数。
//     用户的点击会被话筒录进去：开始后先丢掉 click_guard_s 秒；样本先经过同样长的延迟再送去分析，
//     用户结束时延迟里剩下的那段丢掉，到上限或自动收尾时照常全收。字表的几遍合成一段，一口气念完再结束。
//     子类允许时（方向步）还有两样：back() 回到上一段（丢掉正在收的和上一段收到的，回到上一段的待开始）；
//     一个阶段收完最后一段先停住（held），等用户 accept() 才做这一阶段的分析、往下走，或 redo() 重收最后一段。
//
// 本文件不涉及线程：Session 的工作线程把样本喂给 StepScript，单元测试也可以直接喂。
// 分析都在这里调 core 的函数；每调一次分析就调一次 hook（宿主探针的分析计数）。
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <limits>
#include <optional>
#include <vector>

#include "direction/Direction.h"
#include "level/Level.h"
#include "phrase/Phrase.h"
#include "result/Results.h"
#include "room/Room.h"
#include "session/Evidence.h"

namespace miciri::session
{
using AnalysisHook = void (*)() noexcept;

enum class PhaseControl : std::uint8_t
{
    Auto,
    Manual,
};

// 正在进行的那一步的实时信息，对应桥快照的 live
struct Live
{
    core::StepPhase phase = core::StepPhase::None;
    int round = 0; // 从 1 起；没在跑时为 0
    int rounds = 0;
    double phaseElapsedSec = 0.0; // 当前这一遍的已用与总时长
    double phaseDurationSec = 0.0;
    std::vector<core::ClapState> claps; // 房间步：每一下拍手的判定，按先后
    std::vector<core::ReverbClap> clapDetails; // 与 claps 一一对应：时间、峰值、是否削波、各频带的 T20 与状态
    int directionIndex = 0;
    core::FlowNotice notice = core::FlowNotice::None;
    double noticeSec = 0.0; // 提示剩余的秒数，到 0 就重来（Auto）；Manual 下恒为 0，提示留到用户再开始
    bool waiting = false; // 这一段在等用户开始（Manual）
    bool canEnd = false; // 这一段已收够最低量，用户可以结束（Manual）
    core::PhaseNeed need = core::PhaseNeed::None; // 最低量的单位
    double needLeft = 0.0; // 还差多少（秒或个），够了是 0
    double heard = 0.0; // 这一段已收到多少，单位同 need
    std::vector<core::TapState> taps; // 位置步的轻拍（Manual）：每一下的判定，按先后；别的阶段与 Auto 下为空
    bool held = false; // 这一阶段各段都收完了，等用户完成或重测最后一段（Manual，方向步）
    bool canBack = false; // 现在可以回到上一段（Manual，方向步每个阶段的第 2 段起）
    core::TakeAgain again = core::TakeAgain::None; // 这一段是回到上一个、还是重测最后一个来的
};

// 前面几步留下、后面几步要用的量。开始一步时整份复制给它，之后不再变
struct StepContext
{
    double sampleRate = 48000.0;
    bool stereo = false;
    core::AnalysedChannel channel = core::AnalysedChannel::Left; // 单声道分析用哪一路（声道检查给出）
    bool signalSeenBefore = false; // 之前的接通里听到过信号
    std::optional<double> speechLevelDbfsA; // 增益步说话的 A 加权活跃电平：安静步算
                                            // SNR；房间步和轻拍找拍手时加一条线（clap.voice_rel_db）
    double noiseFloorRms = 0.0; // 接通步的底噪（线性），增益步的平顶容差用；读不到为 0
    PhaseControl control = PhaseControl::Auto; // 接通步总是 Auto
};

// 建好的两遍参考句特征与元数据（只含数值特征，不含录音样本）
struct PhraseReference
{
    core::PhraseTake takeA;
    core::PhraseTake takeB;
    std::int64_t createdAtMs = 0; // Unix 毫秒
    double sampleRate = 0.0;
};

// 一步跑完的产出：只填这一步产生的那几项结果
struct StepOutput
{
    core::AllResults results;
    std::optional<double> speechLevelDbfsA;
    std::optional<bool> signalSeen;
    std::optional<double> noiseFloorRms; // 接通步的底噪（线性）；停顿里有静音帧时没有值，见 GainContext
    std::optional<core::DirectionAnalysis> direction; // 方向步：含确认的那一对与较小的优势，“最该改”要用
    std::shared_ptr<EvidencePack> evidence; // 证据波形（见 Evidence.h），工作线程在 finish() 之后生成
    std::optional<PhraseReference> phraseRef; // 参考句建参考成功时的两遍参考特征
    core::PhraseRefError phraseRefError = core::PhraseRefError::None; // 建参考失败原因
};

struct IntermediatePhraseResult
{
    core::PhraseResult result;
    // 这一遍朗读段第一个样本在本次采集里的帧号，从 0 起算，取自脚本已送去分析的帧数。
    // 对照循环没有倒数、待开始、点击保护和阶段重来，采集环一溢出整步就判失败，所以它和
    // AudioTap::framesArrived() 在同一条时间轴上，会话可以直接比较。以后给循环加上丢帧或回退，要改用采集环的帧号。
    std::uint64_t startFrame = 0;
};

class StepScript
{
public:
    virtual ~StepScript() = default;

    // 按到达顺序喂样本；right 在单声道时为空。done() 之后再喂的样本被忽略
    void feed(const double* left, const double* right, std::size_t frames);
    bool done() const { return done_; }
    std::optional<core::NoSignalResult> noSignal() const;
    // 用户的意图，只在 Manual 下有效：开始在等开始的那一段；结束正在进行、已收够最低量的那一段。做不到时返回
    // false、什么都不改
    bool begin();
    bool end();
    // 同样只在 Manual 下、子类允许时有效（见文件头）：回到上一段；停住时重测最后一段；停住时完成这一阶段
    bool back();
    bool redo();
    bool accept();
    // 收完之后做整段分析，只能调一次
    virtual StepOutput finish() = 0;
    // 循环对照每完成一遍产出的中间结果；取走后清空
    virtual std::optional<IntermediatePhraseResult> takeIntermediatePhraseResult() { return std::nullopt; }
    // 证据波形：分析那一路的包络加 results 里的事件；时间轴是这一步分析实际用到的样本（倒数与重来前的不算）
    EvidencePack evidence(const core::AllResults& results) const;

    const Live& live() const { return live_; }
    double progressSec() const;
    double plannedSec() const;

protected:
    struct Segment
    {
        core::StepPhase phase = core::StepPhase::None;
        int round = 1;
        int rounds = 1;
        std::size_t frames = 0;
    };
    // 一段的最低量：单位、还差多少、已有多少（单位相同）；left ≤ 0 就是够了。一段里够了之后不再回退
    struct Need
    {
        core::PhaseNeed kind = core::PhaseNeed::None;
        double left = 0.0;
        double heard = 0.0;
    };
    StepScript(const StepContext& ctx, AnalysisHook hook, bool recordEvidence = true);

    // 在计划末尾追加 rounds 遍、每遍 seconds 秒的阶段；每一遍是一段（方向步每个方向一段）
    void addPhase(core::StepPhase phase, int rounds, double seconds);
    // 在计划末尾追加指定遍号与总遍数的单段（参考句对照循环 rounds 为 0）
    void addSegment(core::StepPhase phase, int round, int rounds, double seconds);
    // 字表这类“念几遍”的阶段：Auto 下同 addPhase；Manual 下几遍合成一段，上限是总时长
    void addPasses(core::StepPhase phase, int passes, double secondsEach);
    bool manual() const { return ctx_.control == PhaseControl::Manual; }
    // 关闭 StepScript 公共的点击保护延迟（由子类自己处理朗读段丢开头与手动结束丢结尾）
    void disableInputGuard();
    // Manual 下第一段不随这一步开始，和后面各段一样等用户点“开始”（用户要先摆好话筒）；计划排好之后调。Auto 下不起作用
    void waitForStart();
    // 这一段已送去分析的秒数
    double segmentSeconds() const;
    void analysed() const;
    std::size_t framesFor(double seconds) const;
    const double* pick(const double* left, const double* right) const; // 单声道分析用的那一路
    // 这一步的时间轴上已送去分析的帧（不含倒数、待开始与点击保护，重来时退回）；在 take() 里就是这一块第一个样本的位置
    std::size_t heardFrames() const { return consumed_; }

    // 子类的钩子：样本落在哪一段；阶段收满时检查（返回非 None 的提示就重来这一阶段）；能否提前收尾
    virtual void take(const Segment& seg, const double* left, const double* right, std::size_t frames) = 0;
    virtual core::FlowNotice endOfPhase(core::StepPhase) { return core::FlowNotice::None; }
    virtual void resetPhase(core::StepPhase) {}
    virtual bool finishedEarly() const { return false; }
    // 走到段尾后可以增加采样数，继续收同一段。
    virtual std::size_t extendSegment(const Segment&) { return 0; }
    // 子类需要在每个检测窗结束时判断能否收尾，可以限制这次送入的帧数。
    virtual std::size_t segmentFeedLimit() const { return std::numeric_limits<std::size_t>::max(); }
    // 这一段不等上限、也不等用户点结束就收尾，进下一段。finishedEarly() 是整步收尾，这个只收这一段
    virtual bool segmentFilled(const Segment&) const { return false; }
    // 进到下一段之前是否先等 begin()（默认 Manual 下等待；参考句各段之间连续推进不等待）
    virtual bool waitsBeforeSegment(const Segment&) const { return manual(); }
    // 这一段刚收尾时通知子类；manualEnd 为真表示由用户手动 end() 结束
    virtual void segmentClosed(const Segment&, bool /*manualEnd*/) {}
    // 这一段的最低量（只在 Manual 下问）；一段换成下一段时先调 segmentBegins()，清掉按段记的量
    virtual Need need(const Segment&) const { return {}; }
    virtual void segmentBegins(const Segment&) {}
    // 回到上一段与收完停住（只在 Manual 下问）：这一段能不能回到同一阶段的上一段；这个阶段收完最后一段是否先停住；
    // 丢掉这一段收到的音频（回到上一段、重测时调，之后对要重收的那一段调 segmentBegins()）
    virtual bool canGoBack(const Segment&) const { return false; }
    virtual bool holdsAtEnd(core::StepPhase) const { return false; }
    virtual void dropSegment(const Segment&) {}

    StepContext ctx_;
    Live live_;

private:
    void updateLive();
    void restartPhase(core::FlowNotice notice);
    // 一段收尾：keep 为真时延迟里的样本照常送去分析（到上限、自动收尾），否则丢掉（用户结束）
    void closeSegment(const Segment& seg, bool keep, bool early);
    // 一段收完之后：阶段结束的检查（可能重来），再进下一段
    void advance(const Segment& seg, bool phaseEnds, bool early);
    // 记下当前这一段的起点；回到第 index 段的起点重收（回到上一段、重测最后一段）
    void markSegment();
    void retake(std::size_t index, core::TakeAgain again);
    bool backAllowed() const;
    void delay(const Segment& seg, const double* left, const double* right, std::size_t frames);
    void forward(const Segment& seg, const double* left, const double* right, std::size_t frames);

    AnalysisHook hook_;
    bool recordEvidence_;
    EnvelopeRecorder envelope_; // 与 take() 收到的样本同步：pick() 的那一路，阶段重来时一起退回
    std::vector<Segment> plan_;
    std::size_t segment_ = 0;
    std::size_t inSegment_ = 0; // 这一段收到的帧（含还在延迟里的），按它算时长上限
    std::size_t segmentForwarded_ = 0; // 这一段已送去分析的帧
    std::size_t consumed_ = 0; // 已送去分析的帧（不含倒数、待开始与点击保护）
    std::size_t phaseStart_ = 0; // 这一阶段开始时的 consumed_，重来时退回这里
    std::size_t noticeLeft_ = 0;
    long restarts_ = 0; // 这一步已经重来的次数
    bool done_ = false;
    // 无信号观察：阶段重来或重收一段时，丢掉的样本里有信号就随进度一起退回（见 rewindWatch）
    struct ZeroState
    {
        core::ZeroWatch zeros;
        bool closedOne = false; // 保留的样本里至少有一段已收完；丢掉的段不算
    };
    ZeroState watch_;
    ZeroState watchAtPhaseStart_; // phaseStart_ 处的观察状态
    void rewindWatch(const ZeroState& at);
    bool waiting_ = false;
    bool reached_ = false; // 这一段已收够最低量
    std::size_t guardFrames_ = 0; // 点击保护的帧数（Auto 为 0）
    std::size_t guardLeft_ = 0; // 开始后还要丢掉的帧
    std::vector<double> delayL_, delayR_; // 点击保护的延迟：[delayHead_, size) 是还没送去分析的样本
    std::size_t delayHead_ = 0;
    struct SegmentMark
    {
        std::size_t consumed = 0;
        EnvelopeRecorder::Mark envelope;
        ZeroState watch;
    };
    std::vector<SegmentMark> marks_; // 每一段开始收时的位置，按段号；回到上一段、重测时退回
    bool held_ = false; // 收完一个阶段的最后一段，等 accept() 或 redo()
};

std::unique_ptr<StepScript> makeScript(core::StepId id, const StepContext& ctx, AnalysisHook hook);
std::unique_ptr<StepScript> makePhraseReferenceScript(const StepContext& ctx, AnalysisHook hook);
std::unique_ptr<StepScript> makePhraseCompareScript(const StepContext& ctx, const PhraseReference& ref,
                                                    AnalysisHook hook,
                                                    core::PhraseChecks checks = core::kSpeechPhraseChecks);
// 一步的计划时长（准备页写“约 N 秒”）；方向步不含可能追加的确认
double plannedSeconds(core::StepId id);
} // namespace miciri::session
