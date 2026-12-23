// SPDX-License-Identifier: GPL-3.0-or-later
//
// Session：步骤状态机、采集、结果与过期规则。不依赖 JUCE，所有权归处理器；编辑器只读快照，可随时销毁重建。
//
// 线程：
//   - 音频线程只碰 tap()（见 AudioTap.h）。
//   - 控制函数（prepare、startStep、startPhase、endPhase、cancelStep、reportChange 等）在消息线程或宿主的准备线程上调，
//     由一把控制锁串行化；要停工作线程时先放开状态锁再 join，工作线程发布结果只拿状态锁，不会互等。
//   - 工作线程只在一步进行中存在：开始一步时创建，这一步收完、分析完就退出。空闲时没有线程、音频线程只做一次原子读。
//   - 一段的开始与结束（Manual，见 Steps.h）：控制函数只按最近发布的 live 判断能不能做，再置一个标志；
//     工作线程在喂下一块之前执行，所以计时仍按采样计数。等开始的那一段可以一直等，期间收到的音频丢掉。
//
// 保护：
//   - 验证宿主与宿主报离线渲染时不开始测试（startStep 回 Disabled）。
//   - 测试中宿主报离线渲染、或音频到得明显快于实时（有的宿主关掉“通知插件离线渲染”后离线渲染也报实时），
//     这一步作废（offline-render）。环满（overflow）、没有回调（callback-gap）、声道数变了（layout-changed）同样作废。
//   - 采样率变化：当前步作废（rate-changed），已有结果全部标过期。声道布局变化：按过期规则处理。
//
// 工程状态（save、restore，格式见 ProjectState.h）：恢复时进行中的一步先按取消处理；结果原样恢复、过期标记按存的，
// 之后宿主 prepare 的采样率或声道数和测量时不同，照上面的规则处理。
#pragma once

#include <array>
#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

#include "decide/Decide.h"
#include "result/Results.h"
#include "session/AudioTap.h"
#include "session/Evidence.h"
#include "session/Steps.h"

namespace miciri::session
{
inline constexpr std::size_t kStepCount = core::kStepIdNames.size();

// 结果区段，顺序与桥契约的 RESULT_SECTIONS 相同（会话测试对拍）
enum class Section : std::uint8_t
{
    NoSignal,
    Channels,
    Gain,
    Noise,
    Hum,
    DeviceProcessing,
    Reverb,
    DirectRatio,
    Plosive,
    Sibilance,
    Click,
    Direction,
    Distance,
    Bandwidth,
    Phrase,
    Count
};
inline constexpr std::size_t kSectionCount = static_cast<std::size_t>(Section::Count);
using SectionSet = std::array<bool, kSectionCount>;

// 过期规则（docs/contracts/RESULT.md）：用户说“我动过了”时，哪几项结果过期
SectionSet staleOnChange(core::ChangeKind kind);
// 声道布局变化时过期的几项
SectionSet staleOnLayoutChange();

// 安静、房间、位置三步的结论建立在增益上。这一步做完的那一刻增益没过关时为真：没有增益结果、增益已过期、削波（含疑似）、
// 过低或过高；安静步还包括偏低（信噪比用的是增益步量到的说话电平）。别的步骤恒为假。results、stale 是那一刻的。
// 增益之后重测合格也改变不了这一次是怎么测的，所以记在这一步上，直到它自己重测。和界面的锁是同一套规则，见
// docs/contracts/BRIDGE.md 的“增益没过关时的警告页”
bool measuredUnderBadGain(core::StepId step, const core::AllResults& results, const SectionSet& stale);
// 哪一步产出这一项；不属于六步流程的区段（参考句对照）为空
std::optional<core::StepId> producerOf(Section s);
// 前面几步留给后面几步的量，跟着过期规则一起作废：增益一项过期，说话电平与底噪都是旧链路上量的，
// 不能再拿来算 SNR 或平顶容差（后面的步拿不到就按再测处理）
void forgetStale(StepContext& ctx, const SectionSet& stale);
// 上一次与这一次位置步之间，用户报过的改动（距离标尺的“上次 → 现在”要看）
struct ChangesBetween
{
    bool gain = false; // 调过增益或声道布局变了：齿音的绝对电平不能比
    bool room = false; // 换了房间：三项都不比
};
// 记下两次位置步之间报过的改动。位置步进行中报的改动同时落在下一段间隔里：这一次的音频有一段在改动之后，
// 下一次拿它当“上次”也不能比
class PositionChangeLog
{
public:
    void report(const ChangesBetween& c, bool positionRunning);
    void positionStarted();
    // 一次位置步做完：返回它与上一次位置步之间报过的改动，并从这一次起重新记
    ChangesBetween positionDone();
    // 工程状态：上一次位置步做完以来报过的改动（进行中那一次的另一份不存，恢复时按取消处理）
    ChangesBetween sinceLast() const { return since_; }
    void restore(const ChangesBetween& since)
    {
        since_ = since;
        during_ = ChangesBetween{};
    }

private:
    ChangesBetween since_; // 上一次位置步做完以来
    ChangesBetween during_; // 进行中的这一次位置步开始以来
};
// 距离标尺。重测位置之后由 D/R、喷麦、齿音的“上次 → 现在”合成：previous 里的这三项就是上一次位置步的；
// 一项都比不了时，当前、可信的噪声档位为差且有当前、可信的 T20，才给“可能离远了”的弱提示。
// 位置步没做过、也给不出提示时为空。
std::optional<core::DistanceResult> deriveDistance(const core::AllResults& results, const core::AllResults& previous,
                                                   const ChangesBetween& changes, const SectionSet& stale);
// 每完成一步都重算距离：重测了位置、或结论（kind、置信度）变了，被换下来的那次进 previous.distance；
// 重算后没有距离时 previous.distance 一并撤掉（和声道一样，不留只有“上次”的项）
void refreshDistance(core::AllResults& results, core::AllResults& previous, core::StepId completed,
                     const ChangesBetween& changes, const SectionSet& stale);

struct SavedState; // 存进工程的那一份，见 ProjectState.h

struct HostTraits
{
    bool validationHost = false; // 插件验证工具：不开始测试
    bool noMonoTracks = false; // 宿主的轨道都是立体声（没有单声道轨），影响声道提示的说法
};

struct StepState
{
    core::StepStatus status = core::StepStatus::Idle; // 这里只有 Idle、Running、Done、Invalid；过期在快照时由区段算出
    core::RetestReason invalidReason = core::RetestReason::None;
    double progressSec = 0.0;
};

// 参考句对照的独立页面状态与参考元数据，对应桥快照的 phrase
struct PhraseView
{
    core::PhraseChecks checks = core::kSpeechPhraseChecks;
    core::PhraseMode mode = core::PhraseMode::None;
    core::StepStatus status = core::StepStatus::Idle;
    core::RetestReason invalidReason = core::RetestReason::None;
    bool hasReference = false;
    std::int64_t refCreatedAtMs = 0;
    double refSampleRate = 0.0;
    core::PhraseRefError refError = core::PhraseRefError::None;
    std::int64_t takeIndex = 0;
    std::uint64_t loopSeq =
        0; // 当前 results.phrase 所属对照循环的序号（会话内单调递增，区分新一轮第 1 遍与旧循环第 1 遍）
};

// 带宽区段的三份来源：连接步例句、位置步朗读、安静步底噪；Session 由它们合成区段结果
struct BandwidthTake
{
    std::optional<core::BandwidthResult> result;
    bool stale = false;
    bool lowCutStale = false;
};

struct BandwidthInputs
{
    BandwidthTake sentence, speech, noise;
    bool sentenceLatest = false;
    bool lowCutSentenceLatest = false;
};

// 一份一致的读数，给快照用
struct SessionView
{
    std::array<StepState, kStepCount> steps{};
    std::array<double, kStepCount> durationSec{};
    std::array<std::uint64_t, kStepCount> runs{}; // 每步做完过几次（作废、取消的不算）
    std::array<std::uint64_t, kStepCount> evidenceRev{}; // 每步现有证据的 rev，没有证据为 0
    std::array<std::int64_t, kStepCount> doneAtMs{}; // 每步最近一次做完的墙钟时刻（Unix 毫秒），没做完过为 0
    std::array<bool, kStepCount> badGain{}; // 每步最近一次做完时增益没过关（measuredUnderBadGain）
    bool restored = false; // 结果来自工程状态，恢复之后还没有新做完接通以外的任何一步
    core::AllResults results;
    core::AllResults previous; // 每一项被新结果换下来之前的那一次（“上次→现在”），跟着工程状态存
    // 连接页显示最近一次例句的尝试（测不出时区段仍保留更早的结论）；安静步页只画底噪的那份；
    // 距离页只用本步朗读的那份，高频、低频与频谱图来自同一遍录音
    BandwidthTake sentenceBandwidth, quietBandwidth, speechBandwidth;
    std::optional<core::DirectionAnalysis> direction; // 最近一次方向步的分析：确认的那一对与较小的优势
    SectionSet stale{};
    Live live;
    PhraseView phrase;
    bool running = false;
    bool offlineRender = false; // 本次或上次测试判出的离线渲染（宿主自己报的由处理器另给）
    bool channelPromptDismissed = false;
    bool noMonoTracks = false;
};

class Session
{
public:
    enum class Start : std::uint8_t
    {
        Ok,
        Busy, // 已有一步在跑
        Disabled, // 验证宿主、离线渲染，或还没 prepare
        Failed, // 分配采集环或起线程失败；状态已回滚
        NoReference, // 参考句对照时还没有建好的参考
    };
    enum class Phase : std::uint8_t
    {
        Ok,
        NoPhase, // 没有一步在跑，或这一段不在等开始（startPhase）、不在进行（endPhase）、不能回到上一段（backPhase）、
                 // 没有收完停住（redoPhase、finishPhase），或是 Auto
        NotEnough, // 这一段还没收够最低量
    };

    explicit Session(AnalysisHook hook = nullptr);
    ~Session();
    Session(const Session&) = delete;
    Session& operator=(const Session&) = delete;

    AudioTap& tap() noexcept { return tap_; }

    // ---- 控制（消息线程或宿主的准备线程）----
    void setHostTraits(const HostTraits& traits);
    void prepare(double sampleRate, int channels);
    // hostOffline：宿主此刻报离线渲染（处理器从音频线程读到的最近一块）
    Start startStep(core::StepId id, bool hostOffline = false);
    // 参考句对照：建参考（两遍对齐）与循环对照；与常规步骤共用采集与工作线程、互斥运行
    Start startPhraseRef(bool hostOffline = false);
    Start startPhraseCheck(bool hostOffline = false);
    // 结束参考句循环对照：保留最近一遍已出的对照结果；没有循环对照在跑时回 NoPhase
    Phase stopPhraseLoop();
    // 删除已存的参考句特征（同时清掉对照结果）；参考句运行中回 Busy
    Start deletePhraseRef();
    enum class SetPhraseChecks
    {
        Ok,
        Busy,
        BadArg
    };
    SetPhraseChecks setPhraseChecks(core::PhraseChecks checks);
    // 之后开始的步骤按哪种方式分段（见 Steps.h）；进行中的那一步不变
    void setPhaseControl(PhaseControl control);
    Phase startPhase();
    Phase endPhase();
    // 方向步（Manual）：回到上一段；收完停住时重测最后一段、完成这一阶段（见 Steps.h）。和 startPhase
    // 一样只按最近发布的 live 判断，在喂下一块之前执行
    Phase backPhase();
    Phase redoPhase();
    Phase finishPhase();
    void cancelStep();
    // 正在跑的是 id 这一步才取消，判断与取消在同一把控制锁里；编辑器关窗时用它停掉接通观察
    void cancelIfRunning(core::StepId id);
    void reportChange(core::ChangeKind kind);
    void dismissChannelPrompt();

    // ---- 读（任何线程）----
    SessionView view() const;
    // 状态每变一次加一；编辑器据此决定要不要推快照
    std::uint64_t version() const noexcept { return version_.load(std::memory_order_acquire); }
    bool running() const;
    // 后面几步会用到的量（测试与快照用）
    StepContext context() const;
    std::optional<PhraseReference> phraseRef() const;
    // 这一步最近一次做完时的证据波形，没做完过为空。存下的那份不再改动，调用方可以放开锁慢慢读。
    // 生命周期：只在做完一步时换成新的一份，rev 加 1（每步各自单调，从 1
    // 起）；作废、取消、过期（用户说动过了、换了房间、
    // 采样率或声道数变了）都不动它，和这一步留着的旧结果一致。它跟着结果存进工程状态（restore 时 rev 的取法见下）。
    std::shared_ptr<const EvidencePack> evidence(core::StepId id) const;

    // ---- 工程状态（见 ProjectState.h）----
    // 存的那一份，任何线程可调；进行中的一步按它开始前的状态。话筒类型与不认识的块由调用方补
    SavedState save() const;
    // 换成存的那一份（控制函数，可以在 prepare 之前、一步进行中或连续多次调用）。进行中的一步先按取消处理；
    // 证据 rev 取 max(存的 rev, 这一步此前的 rev + 1)，打开着的界面按 (步, rev) 缓存的证据不会和恢复的撞上
    void restore(const SavedState& saved);
    // 存进工程的内容改了：做完一步、一步作废、用户报改动、关声道提示（真关掉那一次）。插件层据此告诉宿主工程改了
    // （宿主关工程时才会提示保存）。恢复工程状态、宿主 prepare、取消、live 的更新都不算；接通观察做完也不算（界面开窗后
    // 自己开的，结果随下一次改动一起存）。可能在工作线程上调，调时不拿着
    // 会话的锁；要很快返回，不许回调会话。任何线程都可以换、可以清（给空的）：返回时正在进行的那次调用已经结束，
    // 之后只调新的。处理器析构时先清掉它，工作线程收尾时就不会再往析构中的处理器上排消息
    void setEditListener(std::function<void()> listener)
    {
        const std::lock_guard<std::mutex> lock(editLock_);
        onEdit_ = std::move(listener);
    }

private:
    friend struct SessionTestAccess; // 测试不起线程、把一步的产出直接交给 complete()；只在 tests/ 里定义
    struct Worker;
    void signalStop();
    void cancelLocked(); // 调用方已拿着控制锁
    // 宿主的采样率或声道数和结果测量时不同：按过期规则处理（调用方拿着状态锁，进行中的一步已经作废）
    void hostChanged(bool rateChanged, bool layoutChanged);
    void expireBandwidth(bool voice);
    void mergeBandwidth();
    bool reapWorker();
    Start startPhrase(core::PhraseMode mode, bool hostOffline);
    void run(Worker& w);
    void publishLive(const StepScript& script);
    void publishPhraseResult(const Worker& w, IntermediatePhraseResult&& mid);
    void invalidate(core::StepId id, core::RetestReason why);
    void noSignalStop(core::StepId id, core::NoSignalResult&& ns);
    void invalidatePhrase(core::RetestReason why);
    void complete(core::StepId id, StepOutput&& out);
    void completePhrase(core::PhraseMode mode, StepOutput&& out);
    void finishPhraseLoop();
    void bump() noexcept { version_.fetch_add(1, std::memory_order_acq_rel); }
    // 调用方不拿着会话的锁；监听者很快返回、不回调会话，所以拿着 editLock_ 调它不会死锁
    void edited() const
    {
        const std::lock_guard<std::mutex> lock(editLock_);
        if (onEdit_)
            onEdit_();
    }

    AnalysisHook hook_;
    mutable std::mutex editLock_; // 保护 onEdit_：换、清与调用互斥
    std::function<void()> onEdit_;
    std::array<double, kStepCount> planned_{}; // 各步的计划时长，构造时算好
    AudioTap tap_;
    std::mutex control_; // 串行化控制函数；持有它时可以 join 工作线程
    mutable std::mutex state_; // 保护下面的状态；工作线程发布时只拿它
    std::unique_ptr<Worker> worker_;

    // ---- 以下由 state_ 保护 ----
    HostTraits traits_;
    bool prepared_ = false; // 宿主 prepare 过；之前恢复的工程状态只带来测量时的采样率与声道数，不能开始测试
    double sampleRate_ = 0.0; // 宿主的；prepare 之前是工程状态里测量时的
    int channels_ = 0;
    std::array<StepState, kStepCount> steps_{};
    std::optional<core::StepId> current_;
    StepState before_; // 当前步开始前的状态，取消时恢复
    core::PhraseMode currentPhrase_ = core::PhraseMode::None;
    PhraseView phrase_;
    PhraseView phraseBefore_; // 参考句开始前的状态，取消时恢复
    std::optional<core::PhraseResult> phraseResultBefore_;
    bool phraseStaleBefore_ = false;
    std::uint64_t phraseLoopCounter_ = 0; // 会话内对照循环的计数，只增不减；取消不回退，免得新一轮与旧一轮同号
    std::optional<PhraseReference> phraseRef_;
    PhaseControl phaseControl_ = PhaseControl::Auto;
    core::AllResults results_;
    core::AllResults previous_;
    std::optional<core::DirectionAnalysis> direction_;
    std::array<std::uint64_t, kStepCount> runs_{};
    std::array<std::uint64_t, kStepCount> evidenceRev_{}; // 每步发过的最大 rev，只增不减（恢复成没有证据时也不回退）
    std::array<std::shared_ptr<const EvidencePack>, kStepCount> evidence_{};
    std::array<std::int64_t, kStepCount> doneAtMs_{};
    std::array<bool, kStepCount> badGain_{};
    bool restored_ = false;
    SectionSet stale_{};
    BandwidthInputs bandwidth_;
    BandwidthTake sentenceAttempt_;
    bool voiceBandwidthChangedDuring_ = false;
    SectionSet changedDuring_{}; // 当前常规步骤期间，用户上报的改动让哪些产出过期
    std::uint64_t phraseFramesAtLastChange_ = 0; // 对照循环最近一次相关改动时，采集环已收到的帧数
    bool phraseChangedInRun_ = false; // 参考句运行期间是否报过改动，供取消回滚和建参考收尾使用
    Live live_;
    double runningPlannedSec_ = 0.0; // 进行中那一步此刻的计划时长（方向步追加确认后会变长）
    StepContext context_;
    bool offlineRender_ = false;
    bool channelPromptDismissed_ = false;
    PositionChangeLog positionChanges_;
    ChangesBetween betweenPositions_; // previous 与 results 里那两次位置步之间报过的改动
    std::atomic<std::uint64_t> version_{0};
};

// 快照 JSON：键是 steps、results、bands、live、connect、offlineRender、fixes、advice、previous、recommendedDistance、
// restored，字段名与顺序按桥契约（BridgeApi.h）。编辑器把它并进 miciri.state，再补上墙钟给的 callbackAgeSec。
std::string snapshotJson(const SessionView& view, core::MicType mic = core::MicType::Unknown);
} // namespace miciri::session
