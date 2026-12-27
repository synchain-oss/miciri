// SPDX-License-Identifier: GPL-3.0-or-later
//
// 结果与桥共用的枚举，一处定义标识符与线上名字（界面看到的字符串）。MICIRI_DEFINE_ENUM(名, 列表) 生成：
//   enum class 名、k<名>Names（按取值顺序排列的线上名字）、toString(名)、
//   enumCount(名)（取值个数，读插件状态时查范围用）。
// 取值必须从 0 连续排列；新增取值只能追加在末尾，已有的不改名、不调换顺序，否则要升桥契约版本（见
// docs/contracts/BRIDGE.md）。 线上名字对应 web/shared/bridge-api.js 里同名的 ENUM_* 数组，由 tests/contracts 对拍。
// 插件 state 按序号存枚举：旧版本读到追加的取值，整份按比自己新处理、原样写回
// （docs/contracts/STATE.md），所以追加取值不用升 state 的 abi。
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string_view>

#define MICIRI_X_ID(id, wire) id,
#define MICIRI_X_NAME(id, wire) std::string_view{wire},
#define MICIRI_X_ONE(id, wire) +1

#define MICIRI_DEFINE_ENUM(Name, LIST)                                                                         \
    enum class Name : std::uint8_t                                                                             \
    {                                                                                                          \
        LIST(MICIRI_X_ID)                                                                                      \
    };                                                                                                         \
    inline constexpr std::array<std::string_view, (0 LIST(MICIRI_X_ONE))> k##Name##Names{LIST(MICIRI_X_NAME)}; \
    constexpr std::string_view toString(Name v)                                                                \
    {                                                                                                          \
        return k##Name##Names[static_cast<std::size_t>(v)];                                                    \
    }                                                                                                          \
    constexpr std::size_t enumCount(Name)                                                                      \
    {                                                                                                          \
        return k##Name##Names.size();                                                                          \
    }

namespace miciri::core
{
// 下面的宏列表按“一行一个取值”手工排版，不交给 clang-format：它会把长字符串字面量拆成两段
// clang-format off
// 无信号诊断（接通步）
#define MICIRI_ENUM_SignalState(X)                 \
    X(Waiting, "waiting")                          \
    X(Ok, "ok")                                    \
    X(NoCallback, "no-callback")                   \
    X(AllZeroFromStart, "all-zero-from-start")     \
    X(AllZeroAfterSignal, "all-zero-after-signal") \
    X(VeryLowNoise, "very-low-noise")              \
    X(NearSilence, "near-silence")
MICIRI_DEFINE_ENUM(SignalState, MICIRI_ENUM_SignalState)

// 声道布局与声道检查
#define MICIRI_ENUM_ChannelLayout(X) X(Mono, "mono") X(Stereo, "stereo")
MICIRI_DEFINE_ENUM(ChannelLayout, MICIRI_ENUM_ChannelLayout)
#define MICIRI_ENUM_ChannelStatus(X)  \
    X(Signal, "signal")               \
    X(FloorOnly, "floor-only")        \
    X(Silent, "silent")               \
    X(SameAsLeft, "same-as-left")     \
    X(Unknown, "unknown")             \
    X(InvertedFromLeft, "inverted-from-left")
MICIRI_DEFINE_ENUM(ChannelStatus, MICIRI_ENUM_ChannelStatus)
#define MICIRI_ENUM_ChannelCase(X)  \
    X(Undetermined, "undetermined") \
    X(TrueStereo, "true-stereo")    \
    X(OneSilent, "one-silent")      \
    X(OneDominant, "one-dominant")  \
    X(AntiPhase, "antiphase")       \
    X(Identical, "identical")
MICIRI_DEFINE_ENUM(ChannelCase, MICIRI_ENUM_ChannelCase)
// 界面上的提示：在 ChannelCase 之上加“宿主没有单声道轨”这一变体，由 Session 按宿主能力换算
#define MICIRI_ENUM_ChannelPrompt(X)    \
    X(None, "none")                     \
    X(OneSilent, "one-silent")          \
    X(OneSilentHost, "one-silent-host") \
    X(OneDominant, "one-dominant")      \
    X(AntiPhase, "antiphase")           \
    X(Identical, "identical")
MICIRI_DEFINE_ENUM(ChannelPrompt, MICIRI_ENUM_ChannelPrompt)
#define MICIRI_ENUM_AnalysedChannel(X) X(Left, "left") X(Right, "right")
MICIRI_DEFINE_ENUM(AnalysedChannel, MICIRI_ENUM_AnalysedChannel)

// 步骤与状态
#define MICIRI_ENUM_StepId(X) \
    X(Connect, "connect")     \
    X(Gain, "gain")           \
    X(Quiet, "quiet")         \
    X(Room, "room")           \
    X(Position, "position")   \
    X(Direction, "direction")
MICIRI_DEFINE_ENUM(StepId, MICIRI_ENUM_StepId)
#define MICIRI_ENUM_StepStatus(X) \
    X(Idle, "idle") X(Running, "running") X(Done, "done") X(Invalid, "invalid") X(Stale, "stale")
MICIRI_DEFINE_ENUM(StepStatus, MICIRI_ENUM_StepStatus)

// 色调、置信度与再测原因
#define MICIRI_ENUM_Tone(X) X(None, "none") X(Green, "green") X(Amber, "amber") X(Red, "red")
MICIRI_DEFINE_ENUM(Tone, MICIRI_ENUM_Tone)
#define MICIRI_ENUM_Reliability(X) X(Trusted, "trusted") X(Retest, "retest")
MICIRI_DEFINE_ENUM(Reliability, MICIRI_ENUM_Reliability)
#define MICIRI_ENUM_RetestReason(X)              \
    X(None, "none")                              \
    X(TooShort, "too-short")                     \
    X(Overflow, "overflow")                      \
    X(CallbackGap, "callback-gap")               \
    X(RateChanged, "rate-changed")               \
    X(Clipped, "clipped")                        \
    X(LowPnr, "low-pnr")                         \
    X(GateDetected, "gate-detected")             \
    X(Unstable, "unstable")                      \
    X(Ambiguous, "ambiguous")                    \
    X(FewClaps, "few-claps")                     \
    X(DeviceProcessing, "device-processing")     \
    X(VoiceDetected, "voice-detected")           \
    X(OfflineRender, "offline-render")           \
    X(LayoutChanged, "layout-changed")           \
    X(TooQuiet, "too-quiet")
MICIRI_DEFINE_ENUM(RetestReason, MICIRI_ENUM_RetestReason)

// 各项结果的档位
#define MICIRI_ENUM_GainBand(X) \
    X(TooQuiet, "too-quiet") X(Quiet, "quiet") X(Good, "good") X(Loud, "loud") X(TooLoud, "too-loud")
MICIRI_DEFINE_ENUM(GainBand, MICIRI_ENUM_GainBand)
#define MICIRI_ENUM_NoiseBand(X) X(Bad, "bad") X(Fair, "fair") X(Good, "good")
MICIRI_DEFINE_ENUM(NoiseBand, MICIRI_ENUM_NoiseBand)
#define MICIRI_ENUM_HumKind(X) X(None, "none") X(Hum, "hum") X(Buzz, "buzz") X(Whistle, "whistle")
MICIRI_DEFINE_ENUM(HumKind, MICIRI_ENUM_HumKind)
#define MICIRI_ENUM_ReverbBand(X) X(Dry, "dry") X(Normal, "normal") X(Boomy, "boomy") X(VeryBoomy, "very-boomy")
MICIRI_DEFINE_ENUM(ReverbBand, MICIRI_ENUM_ReverbBand)
// 喷麦、齿音、口水音共用的轻重三档
#define MICIRI_ENUM_Severity(X) X(Light, "light") X(Moderate, "moderate") X(Heavy, "heavy")
MICIRI_DEFINE_ENUM(Severity, MICIRI_ENUM_Severity)
#define MICIRI_ENUM_DirectionCase(X)           \
    X(Best, "best")                            \
    X(MaybeReversed, "maybe-reversed")         \
    X(SmallDifference, "small-difference")     \
    X(Uncertain, "uncertain")
MICIRI_DEFINE_ENUM(DirectionCase, MICIRI_ENUM_DirectionCase)
// 距离标尺。第一次测试只有一条弱提示 maybe-too-far；重测位置之后按 D/R、喷麦、齿音的“上次 → 现在”
// 给 closer、farther、no-change，几项方向不一致时是 conflicting；什么都说不出时是 unknown
#define MICIRI_ENUM_DistanceCase(X) \
    X(Unknown, "unknown")           \
    X(Conflicting, "conflicting")   \
    X(MaybeTooFar, "maybe-too-far") \
    X(Closer, "closer")             \
    X(Farther, "farther")           \
    X(NoChange, "no-change")
MICIRI_DEFINE_ENUM(DistanceCase, MICIRI_ENUM_DistanceCase)
// 距离标尺里一项读数的“上次 → 现在”。not-compared：没有上次、有一边要再测，或只知道下限、定不了方向；
// gain-changed：两次之间调过增益或声道布局变了，齿音的绝对电平不能比；room-changed：两次之间换了房间，三项都不比
#define MICIRI_ENUM_DistanceSign(X) \
    X(NotCompared, "not-compared")  \
    X(Closer, "closer")             \
    X(Farther, "farther")           \
    X(NoChange, "no-change")        \
    X(GainChanged, "gain-changed")  \
    X(RoomChanged, "room-changed")
MICIRI_DEFINE_ENUM(DistanceSign, MICIRI_ENUM_DistanceSign)

// 用户在界面上选的话筒类型（影响“增益偏低”要不要算问题、耳机麦要不要做方向测试）
#define MICIRI_ENUM_MicType(X) \
    X(Unknown, "unknown") X(Dynamic, "dynamic") X(Condenser, "condenser") X(Usb, "usb") X(Headset, "headset")
MICIRI_DEFINE_ENUM(MicType, MICIRI_ENUM_MicType)

// 用户说“我动过了”的三种：对应的结果按“过期规则”标过期
#define MICIRI_ENUM_ChangeKind(X) X(Gain, "gain") X(Position, "position") X(Room, "room")
MICIRI_DEFINE_ENUM(ChangeKind, MICIRI_ENUM_ChangeKind)

// 流程页用（追加）：一步之内的阶段、拍手逐下的判定、测试中的提示
#define MICIRI_ENUM_StepPhase(X)     \
    X(None, "none")                  \
    X(SoftClap, "soft-clap")         \
    X(Plosive, "plosive")            \
    X(Sibilant, "sibilant")          \
    X(Natural, "natural")            \
    X(Direction, "direction")        \
    X(Confirm, "confirm")            \
    X(PhraseSpeech, "phrase-speech")
MICIRI_DEFINE_ENUM(StepPhase, MICIRI_ENUM_StepPhase)
#define MICIRI_ENUM_ClapState(X) X(Valid, "valid") X(TooSoft, "too-soft") X(Noisy, "noisy") X(Truncated, "truncated")
MICIRI_DEFINE_ENUM(ClapState, MICIRI_ENUM_ClapState)
#define MICIRI_ENUM_FlowNotice(X)    \
    X(None, "none")                  \
    X(Success, "success")            \
    X(Spoiled, "spoiled")            \
    X(ClapClipped, "clap-clipped")   \
    X(TooQuiet, "too-quiet")         \
    X(Gated, "gated")                \
    X(Redo, "redo")
MICIRI_DEFINE_ENUM(FlowNotice, MICIRI_ENUM_FlowNotice)

// 建议与“最该改”（追加进桥）：原来定义在 room/Room.h 与 decide/Decide.h
// 一下拍手在一个频带里的情况，按判断顺序：先看有没有噪声参考与可拟合的衰减，再看门限，再看峰噪比与 R²；
// 有效的几下在汇总时还可能因偏离中位数被去掉。no-noise-reference：拍手前的噪声窗被录音开头截得短于 min_noise_ms；
// short-decay：衰减太短或不到 -25 dB
#define MICIRI_ENUM_ClapBandStatus(X)         \
    X(Valid, "valid")                         \
    X(NoNoiseReference, "no-noise-reference") \
    X(ShortDecay, "short-decay")              \
    X(Gated, "gated")                         \
    X(LowPnr, "low-pnr")                      \
    X(PoorFit, "poor-fit")                    \
    X(Outlier, "outlier")
MICIRI_DEFINE_ENUM(ClapBandStatus, MICIRI_ENUM_ClapBandStatus)
// 房间建议只看 T20。unknown：没有 T20 或要再测；good：干或正常，不提房间；
// change-room-and-move-closer：很混，先换地方或加吸声，同时靠近；move-closer-then-treat：偏混，录音时靠近一点，还不行再加吸声
#define MICIRI_ENUM_RoomAdvice(X)                             \
    X(Unknown, "unknown")                                     \
    X(Good, "good")                                           \
    X(ChangeRoomAndMoveCloser, "change-room-and-move-closer") \
    X(MoveCloserThenTreat, "move-closer-then-treat")
MICIRI_DEFINE_ENUM(RoomAdvice, MICIRI_ENUM_RoomAdvice)
// 距离的建议。move-closer：第一次测试的弱提示“可能离远了”。口水音的“退后一点”“喝点水”跟着口水音走，不在这里
#define MICIRI_ENUM_DistanceAdvice(X) X(None, "none") X(MoveCloser, "move-closer")
MICIRI_DEFINE_ENUM(DistanceAdvice, MICIRI_ENUM_DistanceAdvice)
// 方向测试的提示放在哪。none：耳机麦，或测过且没过期；stale：挪过位置且测过；main-button：T20 干或正常 + 可能离远了；
// action-with-button：动作里一条，加次要按钮；card-button：其余，方向卡上一个小按钮
#define MICIRI_ENUM_DirectionPrompt(X)        \
    X(None, "none")                           \
    X(Stale, "stale")                         \
    X(MainButton, "main-button")              \
    X(ActionWithButton, "action-with-button") \
    X(CardButton, "card-button")
MICIRI_DEFINE_ENUM(DirectionPrompt, MICIRI_ENUM_DirectionPrompt)
// “最该改”的候选项。no-signal 与 digital-clip 固定在前，其余按 影响 × 置信度 ÷ 修改代价 排序
#define MICIRI_ENUM_FixItem(X)     \
    X(NoSignal, "no-signal")       \
    X(DigitalClip, "digital-clip") \
    X(Direction, "direction")      \
    X(Room, "room")                \
    X(Hum, "hum")                  \
    X(Gain, "gain")                \
    X(Noise, "noise")
MICIRI_DEFINE_ENUM(FixItem, MICIRI_ENUM_FixItem)
// 追加（参考值；版本 3 起按三档）：喷麦、齿音、口水音较差时的提示，只在各自的卡上，不进“最该改”。
// pop-filter-or-back-off：加防喷罩，或在推荐距离范围内退后一点再测
#define MICIRI_ENUM_PlosiveAdvice(X) X(None, "none") X(PopFilterOrBackOff, "pop-filter-or-back-off")
MICIRI_DEFINE_ENUM(PlosiveAdvice, MICIRI_ENUM_PlosiveAdvice)
// angle-soften-de-ess：话筒偏开嘴的正前方 15-30°，s 念轻一点，录完用齿音消除；不建议退后，也不说再测对比
#define MICIRI_ENUM_SibilanceAdvice(X) X(None, "none") X(AngleSoftenDeEss, "angle-soften-de-ess")
MICIRI_DEFINE_ENUM(SibilanceAdvice, MICIRI_ENUM_SibilanceAdvice)
// back-off-a-little：在推荐距离范围内退后一点；drink-water：上一次位置步也超过、这次仍超过，喝点水（口干也会加重）
#define MICIRI_ENUM_ClickAdvice(X) X(None, "none") X(BackOffALittle, "back-off-a-little") X(DrinkWater, "drink-water")
MICIRI_DEFINE_ENUM(ClickAdvice, MICIRI_ENUM_ClickAdvice)
// 追加（手动开始与结束）：一段要收够什么才可以由用户结束。seconds 是这一段的秒数，voice-seconds 是其中有声的秒数，
// claps 是能用的拍手下数（房间：有效的；轻拍：没削波、可用的），syllables 是字表里听到的音节数；none 是没有下限
#define MICIRI_ENUM_PhaseNeed(X)       \
    X(None, "none")                    \
    X(Seconds, "seconds")              \
    X(VoiceSeconds, "voice-seconds")   \
    X(Claps, "claps")                  \
    X(Syllables, "syllables")
MICIRI_DEFINE_ENUM(PhaseNeed, MICIRI_ENUM_PhaseNeed)
// 追加（轻拍逐下）：手动开始时位置步每一下轻拍的判定。valid 没削波、量得出直达声，算进 D/R；clipped 削波了，不算；
// unmeasured 没削波但量不出（拍手前的噪声窗不够长，或直达能量不为正），也不算
#define MICIRI_ENUM_TapState(X) X(Valid, "valid") X(Clipped, "clipped") X(Unmeasured, "unmeasured")
MICIRI_DEFINE_ENUM(TapState, MICIRI_ENUM_TapState)
// 版本 4（回到上一个、重测最后一个）：手动开始时这一段是怎么来的。back 是用户从下一段回到它，redo 是收完这一阶段后
// 用户要重测最后一段；none 是照计划来的。换到下一段时回到 none
#define MICIRI_ENUM_TakeAgain(X) X(None, "none") X(Back, "back") X(Redo, "redo")
MICIRI_DEFINE_ENUM(TakeAgain, MICIRI_ENUM_TakeAgain)
#define MICIRI_ENUM_BandwidthState(X) X(Unknown, "unknown") X(Ok, "ok") X(Cutoff, "cutoff") X(Lacking, "lacking")
MICIRI_DEFINE_ENUM(BandwidthState, MICIRI_ENUM_BandwidthState)
#define MICIRI_ENUM_BandwidthSource(X) X(Noise, "noise") X(Speech, "speech") X(Sentence, "sentence")
MICIRI_DEFINE_ENUM(BandwidthSource, MICIRI_ENUM_BandwidthSource)
#define MICIRI_ENUM_VoiceBandwidthCause(X) X(Unknown, "unknown") X(Path, "path") X(Mic, "mic")
MICIRI_DEFINE_ENUM(VoiceBandwidthCause, MICIRI_ENUM_VoiceBandwidthCause)
// hf-masked 是追加的取值（只加在末尾，已存工程里的下标不变）：本应判正常，但 16 kHz 起各段人声都不高出停顿，
// 高频被底噪或嘶声盖住，分不清是正常人声还是截断
#define MICIRI_ENUM_VoiceBandwidthUnknown(X)                                                                         \
    X(None, "none") X(SampleRate, "sample-rate") X(TooShort, "too-short") X(NoPause, "no-pause")                         \
        X(FewSibilants, "few-sibilants") X(LowLevel, "low-level") X(InvalidInput, "invalid-input")                       \
            X(HfMasked, "hf-masked")
MICIRI_DEFINE_ENUM(VoiceBandwidthUnknown, MICIRI_ENUM_VoiceBandwidthUnknown)
// 参考句对照：结论、提示、测不出原因、当前模式、建参考失败原因
#define MICIRI_ENUM_PhraseState(X) \
    X(Unknown, "unknown") X(Rejected, "rejected") X(Consistent, "consistent") X(Different, "different")
MICIRI_DEFINE_ENUM(PhraseState, MICIRI_ENUM_PhraseState)
// GainChanged 已停用、不再产出；保留占位以维持已存工程 RSLT 参考句段里的枚举下标兼容。
#define MICIRI_ENUM_PhraseHint(X) \
    X(None, "none") X(GainChanged, "gain-changed") X(Closer, "closer") X(Farther, "farther")
MICIRI_DEFINE_ENUM(PhraseHint, MICIRI_ENUM_PhraseHint)
#define MICIRI_ENUM_PhraseUnknownReason(X) \
    X(None, "none") X(InsufficientPoints, "insufficient-points") X(MissingMeasures, "missing-measures")
MICIRI_DEFINE_ENUM(PhraseUnknownReason, MICIRI_ENUM_PhraseUnknownReason)
#define MICIRI_ENUM_PhraseMode(X) X(None, "none") X(Reference, "reference") X(Compare, "compare")
MICIRI_DEFINE_ENUM(PhraseMode, MICIRI_ENUM_PhraseMode)
#define MICIRI_ENUM_PhraseCheckItem(X) \
    X(Level, "level") X(Distance, "distance") X(Low, "low") X(High, "high") X(Alpha, "alpha") X(Pitch, "pitch") X(Rate, "rate")
MICIRI_DEFINE_ENUM(PhraseCheckItem, MICIRI_ENUM_PhraseCheckItem)

#define MICIRI_ENUM_PhraseCheckStatus(X) \
    X(Unchecked, "unchecked") X(Pass, "pass") X(Fail, "fail") X(Unknown, "unknown")
MICIRI_DEFINE_ENUM(PhraseCheckStatus, MICIRI_ENUM_PhraseCheckStatus)
using PhraseCheckStatuses = std::array<PhraseCheckStatus, kPhraseCheckItemNames.size()>;

#define MICIRI_ENUM_PhraseRefError(X) \
    X(None, "none") X(Mismatch, "mismatch") X(InsufficientPoints, "insufficient-points") X(ChangedDuring, "changed-during")
MICIRI_DEFINE_ENUM(PhraseRefError, MICIRI_ENUM_PhraseRefError)
// 人声 30 段频谱每段的色调：无色、正常、明显缺失
#define MICIRI_ENUM_SpectrumTone(X) X(None, "none") X(Ok, "ok") X(Missing, "missing")
MICIRI_DEFINE_ENUM(SpectrumTone, MICIRI_ENUM_SpectrumTone)

#define MICIRI_ENUM_LowCutState(X) X(Unknown, "unknown") X(Ok, "ok") X(LowCut, "lowcut")
MICIRI_DEFINE_ENUM(LowCutState, MICIRI_ENUM_LowCutState)
#define MICIRI_ENUM_LowCutReason(X)                                                                                   \
    X(None, "none") X(Path, "path") X(Voice, "voice") X(NoPause, "no-pause") X(NoVoiced, "no-voiced")                     \
        X(HighF0, "high-f0") X(NoiseMasked, "noise-masked") X(LowLevel, "low-level")                                    \
        X(SampleRate, "sample-rate") X(TooShort, "too-short") X(InvalidInput, "invalid-input")
MICIRI_DEFINE_ENUM(LowCutReason, MICIRI_ENUM_LowCutReason)
// clang-format on
} // namespace miciri::core
