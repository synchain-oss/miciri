// SPDX-License-Identifier: GPL-3.0-or-later
//
// 桥契约的 C++ 一侧：消息名、状态枚举和快照字段，和 web/shared/bridge-api.js 是同一份契约，tests/contracts 逐项对拍。
// 不依赖 JUCE（纯标准库加 core 的枚举），所以契约测试在只建 core 的构建里也能编。
// 枚举的线上名字来自 core/result/Enums.h（一处定义）；其余名字在这里写一次，JS 侧写一次，对拍保证相同。
// 版本与扩展规则见 docs/contracts/BRIDGE.md：同一版本内只追加，改名、删除、调换顺序要升 kApiVersion。
#pragma once

#include <array>
#include <cstddef>
#include <string_view>
#include <vector>

#include "result/Enums.h"

namespace miciri::bridge
{
// 版本 6：参考句去掉前置安静段（删去 StepPhase::PhraseSilence）以及底噪差、增益差读数（gainDb、silenceDeltaDb、
// silenceLimitDb、silenceReliable）
// 版本 7：参考句可选确认项，结论随勾选重判。
inline constexpr int kApiVersion = 7;

template<class... S>
constexpr std::array<std::string_view, sizeof...(S)> names(S... s)
{
    return {std::string_view(s)...};
}

// 表名与 bridge-api.js 里的 export 名逐字相同
inline constexpr auto kFunctions =
    names("requestInitialState", "setLang", "setUiScale", "commitUiScale", "setGuideSeen", "setMicType", "startStep",
          "cancelStep", "reportChange", "dismissChannelPrompt", "openExternal", "showLicense", "clearClipLatch",
          "getEvidence", "startPhase", "endPhase", "backPhase", "redoPhase", "finishPhase", "setNav", "startPhraseRef",
          "startPhraseCheck", "stopPhraseLoop", "deletePhraseRef", "setPhraseChecks");
inline constexpr auto kEvents = names("miciri.state", "miciri.meters", "miciri.error");
inline constexpr auto kReasons =
    names("bad-lang", "bad-scale", "bad-step", "bad-arg", "no-pending", "scale-locked", "not-ready", "busy", "disabled",
          "no-evidence", "no-phase", "not-enough", "no-reference");

inline constexpr auto kSnapshotRoot =
    names("apiVersion", "lang", "uiScale", "guideSeen", "micType", "device", "connect", "steps", "results", "bands",
          "live", "fixes", "advice", "previous", "recommendedDistance", "nav", "restored", "phrase", "quietBandwidth",
          "speechBandwidth", "langChosen");
inline constexpr auto kSnapshotDevice = names("sampleRate", "bufferSize", "layout", "hostName", "offlineRender");
inline constexpr auto kSnapshotConnect =
    names("signalState", "callbackAgeSec", "allZero", "noiseDbfs", "channelStatusL", "channelStatusR", "channelPrompt",
          "channelPromptDismissed", "analysedChannel", "bandwidth");
inline constexpr auto kSnapshotStep =
    names("status", "progressSec", "durationSec", "invalidReason", "evidenceRev", "runs", "doneAtMs", "badGain");

inline constexpr auto kResultSections =
    names("noSignal", "channels", "gain", "noise", "hum", "deviceProcessing", "reverb", "directRatio", "plosive",
          "sibilance", "click", "direction", "distance", "bandwidth", "phrase");
inline constexpr auto kResultCommon = names("tone", "reliability", "retestReason", "stale");
inline constexpr auto kResultNoSignal = names("zeroSeconds", "maxFrameDbfs", "p10FrameDbfs", "riseDb", "state");
inline constexpr auto kResultChannels =
    names("floorDbfsL", "floorDbfsR", "activeDbfsL", "activeDbfsR", "deltaDb", "weakRiseDb", "sumOverFloorDb",
          "diffOverFloorDb", "usedFallback", "kind", "statusL", "statusR", "analysedChannel");
inline constexpr auto kResultGain =
    names("samplePeakDbfsL", "samplePeakDbfsR", "truePeakDbfsL", "truePeakDbfsR", "loudnessLkfs", "digitalClipRunsL",
          "digitalClipRunsR", "flatPlateauPeaksL", "flatPlateauPeaksR", "band", "digitalClip", "maybeFlatTop");
inline constexpr auto kResultNoise = names("noiseDbfs", "noiseDbfsA", "snrDb", "noisePeakDbfs", "band");
inline constexpr auto kResultHum = names("fundamentalHz", "overFloorDb", "energySharePct", "highestHarmonicHz",
                                         "levelDbfs", "peakDbfs", "kind", "slight");
inline constexpr auto kResultDeviceProcessing = names("longestZeroMs", "zeroRuns", "detected");
inline constexpr auto kResultReverb =
    names("t20Sec", "tMidSec", "bandPnrDb", "bandR2", "repeatMaxOverMin", "band", "gated");
// 版本 3：位置步四项分三档，D/R 加 severity 与 graded，喷麦加超过两条线的音节数，齿音加 graded，去掉三项的
// overReference
inline constexpr auto kResultDirectRatio = names("drDb", "lowerBoundOnly", "severity", "graded");
// 喷麦、齿音末尾追加 loudestDbfs：最响一次的峰值（dBFS），电平管外的圆点
inline constexpr auto kResultPlosive = names("worstRatioDb", "events", "severity", "lowSensitivity",
                                             "eventsOverModerate", "eventsOverHeavy", "loudestDbfs");
inline constexpr auto kResultSibilance =
    names("midHighDb", "highDb", "effectiveBandwidthHz", "events", "severity", "highBandDisabled", "highOverVowelDb",
          "vowelEvents", "graded", "loudestDbfs");
inline constexpr auto kResultClick =
    names("perMinute", "loudestRelDb", "loudestDbfs", "analysedSeconds", "count", "severity");
inline constexpr auto kResultDirection = names("levelDb", "brightnessDb", "currentIndex", "bestOtherAdvantageDb",
                                               "kind", "repeatIndex", "confirmedAdvantageDb");
inline constexpr auto kResultDistance =
    names("closeEvidence", "farEvidence", "drDeltaDb", "plosiveDeltaDb", "sibilanceDeltaDb", "empiricalLimitM", "kind",
          "drSign", "plosiveSign", "sibilanceSign");
inline constexpr auto kResultBandwidth =
    names("state", "cutoffHz", "source", "marginDb", "levelDb", "cause", "unknownReason", "hfRatioDb", "midOverNoiseDb",
          "hfOverNoiseDb", "sibilantFrames", "voiceCutoffHz", "lackingFromHz", "spectrumSpeechDb", "spectrumNoiseDb",
          "spectrumTone", "lowCutState", "lowCutReason", "lowCutHz", "f0Hz", "dark");
inline constexpr auto kResultPhrase = names(
    "state", "unknownReason", "hint", "levelDeltaDb", "lowDeltaDb", "highDeltaDb", "alphaDeltaDb", "f0DeltaSemitones",
    "roomDeltaDb", "rate", "levelLimitDb", "lowLimitDb", "highLimitDb", "alphaLimitDb", "takeIndex", "f0LimitSemitones",
    "rateLimitLog2", "distanceLevelLimitDb", "distanceLowSupportDb", "checkStatuses");

inline constexpr auto kMeterFields =
    names("levelDbfsL", "levelDbfsR", "peakDbfsL", "peakDbfsR", "clipLatchL", "clipLatchR");

// 追加（流程页用）：档位边界与正在进行的那一步的实时信息，字段含义见 docs/contracts/BRIDGE.md
inline constexpr auto kSnapshotBands = names(
    "tpTooQuietDbfs", "tpQuietDbfs", "tpLoudDbfs", "tpTooLoudDbfs", "targetPeakDbfs", "snrBadBelowDb", "snrGoodAboveDb",
    "t20DryBelowS", "t20NormalBelowS", "t20BoomyBelowS", "clipAdviceDropDb", "t20BandsHz", "drResolutionDb",
    "plosiveResolutionDb", "sibilanceResolutionDb", "drModerateBelowDb", "drHeavyBelowDb", "plosiveModerateAboveDb",
    "plosiveHeavyAboveDb", "plosiveHeavyMinEvents", "sibilanceModerateAboveDb", "sibilanceHeavyAboveDb",
    "clickModeratePerMin", "clickHeavyPerMin", "voiceHfRatioLackingDb", "voiceSpectrumHz");
inline constexpr auto kSnapshotLive =
    names("phase", "round", "rounds", "phaseElapsedSec", "phaseDurationSec", "claps", "clapsNeeded", "clapsMax",
          "directionIndex", "notice", "noticeSec", "clapDetails", "waiting", "canEnd", "need", "needLeft", "heard",
          "taps", "tapsNeeded", "held", "canBack", "again");
// 追加（建议与“最该改”）：房间步每一下拍手的明细、建议
inline constexpr auto kSnapshotClapDetail = names("timeSec", "peakDbfs", "clipped", "bandStatus", "t20Sec");
inline constexpr auto kSnapshotAdvice = names("room", "distance", "directionPrompt", "plosive", "sibilance", "click");
// 追加（推荐距离）：根上的 recommendedDistance，耳机麦为 null
inline constexpr auto kSnapshotRecommendedDistance = names("aroundLowCm", "aroundHighCm", "minCm", "maxCm");
// 追加（重开窗口回到上次的页面）：根上的 nav 是页面经 setNav 上报、留在处理器里的位置。
// 页面 id 是步骤条上的六页加报告，前六项与步骤同名同序（NavState.h 钉住）。含义见 docs/contracts/BRIDGE.md
inline constexpr auto kSnapshotNav = names("page", "retest", "queue", "armed", "gainAck", "dirSeen");
inline constexpr auto kNavPageNames =
    names("connect", "gain", "quiet", "room", "position", "direction", "report", "phrase");
// 追加（参考句对照）：根上的 phrase 承载独立页面的运行状态与参考句元数据
inline constexpr auto kSnapshotPhrase = names("mode", "status", "invalidReason", "hasReference", "refCreatedAtMs",
                                              "refSampleRate", "refError", "takeIndex", "loopSeq", "checks");
// 追加（证据波形）：getEvidence 的回执载荷与事件种类，含义见 docs/contracts/BRIDGE.md
inline constexpr auto kEvidencePack = names("stepId", "rev", "durationSec", "envelope", "events");
inline constexpr auto kEvidenceEnvelope = names("hopSec", "min", "max");
inline constexpr auto kEvidenceEvent = names("kind", "timeSec", "durSec", "levelDb");
inline constexpr auto kEvidenceEventKinds = names("plosive", "sibilance", "mouth");

// 对拍用的登记表：JS 的 export 名 -> 该表的内容
struct Table
{
    std::string_view name;
    const std::string_view* data;
    std::size_t size;
};

template<std::size_t N>
constexpr Table table(std::string_view name, const std::array<std::string_view, N>& items)
{
    return {name, items.data(), N};
}

inline std::vector<Table> contractTables()
{
    namespace c = miciri::core;
    return {
        table("BRIDGE_FUNCTIONS", kFunctions),
        table("BRIDGE_EVENTS", kEvents),
        table("BRIDGE_REASONS", kReasons),
        table("SNAPSHOT_ROOT", kSnapshotRoot),
        table("SNAPSHOT_DEVICE", kSnapshotDevice),
        table("SNAPSHOT_CONNECT", kSnapshotConnect),
        table("SNAPSHOT_STEP", kSnapshotStep),
        table("RESULT_SECTIONS", kResultSections),
        table("RESULT_COMMON", kResultCommon),
        table("RESULT_NO_SIGNAL", kResultNoSignal),
        table("RESULT_CHANNELS", kResultChannels),
        table("RESULT_GAIN", kResultGain),
        table("RESULT_NOISE", kResultNoise),
        table("RESULT_HUM", kResultHum),
        table("RESULT_DEVICE_PROCESSING", kResultDeviceProcessing),
        table("RESULT_REVERB", kResultReverb),
        table("RESULT_DIRECT_RATIO", kResultDirectRatio),
        table("RESULT_PLOSIVE", kResultPlosive),
        table("RESULT_SIBILANCE", kResultSibilance),
        table("RESULT_CLICK", kResultClick),
        table("RESULT_DIRECTION", kResultDirection),
        table("RESULT_DISTANCE", kResultDistance),
        table("METER_FIELDS", kMeterFields),
        table("ENUM_SIGNAL_STATE", c::kSignalStateNames),
        table("ENUM_CHANNEL_LAYOUT", c::kChannelLayoutNames),
        table("ENUM_CHANNEL_STATUS", c::kChannelStatusNames),
        table("ENUM_CHANNEL_CASE", c::kChannelCaseNames),
        table("ENUM_CHANNEL_PROMPT", c::kChannelPromptNames),
        table("ENUM_ANALYSED_CHANNEL", c::kAnalysedChannelNames),
        table("ENUM_STEP_ID", c::kStepIdNames),
        table("ENUM_STEP_STATUS", c::kStepStatusNames),
        table("ENUM_TONE", c::kToneNames),
        table("ENUM_RELIABILITY", c::kReliabilityNames),
        table("ENUM_RETEST_REASON", c::kRetestReasonNames),
        table("ENUM_GAIN_BAND", c::kGainBandNames),
        table("ENUM_NOISE_BAND", c::kNoiseBandNames),
        table("ENUM_HUM_KIND", c::kHumKindNames),
        table("ENUM_REVERB_BAND", c::kReverbBandNames),
        table("ENUM_SEVERITY", c::kSeverityNames),
        table("ENUM_DIRECTION_CASE", c::kDirectionCaseNames),
        table("ENUM_DISTANCE_CASE", c::kDistanceCaseNames),
        table("ENUM_DISTANCE_SIGN", c::kDistanceSignNames),
        table("ENUM_MIC_TYPE", c::kMicTypeNames),
        table("ENUM_CHANGE_KIND", c::kChangeKindNames),
        table("SNAPSHOT_BANDS", kSnapshotBands),
        table("SNAPSHOT_LIVE", kSnapshotLive),
        table("ENUM_STEP_PHASE", c::kStepPhaseNames),
        table("ENUM_CLAP_STATE", c::kClapStateNames),
        table("ENUM_FLOW_NOTICE", c::kFlowNoticeNames),
        table("SNAPSHOT_CLAP_DETAIL", kSnapshotClapDetail),
        table("SNAPSHOT_ADVICE", kSnapshotAdvice),
        table("ENUM_CLAP_BAND_STATUS", c::kClapBandStatusNames),
        table("ENUM_ROOM_ADVICE", c::kRoomAdviceNames),
        table("ENUM_DISTANCE_ADVICE", c::kDistanceAdviceNames),
        table("ENUM_DIRECTION_PROMPT", c::kDirectionPromptNames),
        table("ENUM_FIX_ITEM", c::kFixItemNames),
        table("EVIDENCE_PACK", kEvidencePack),
        table("EVIDENCE_ENVELOPE", kEvidenceEnvelope),
        table("EVIDENCE_EVENT", kEvidenceEvent),
        table("EVIDENCE_EVENT_KINDS", kEvidenceEventKinds),
        table("SNAPSHOT_RECOMMENDED_DISTANCE", kSnapshotRecommendedDistance),
        table("ENUM_PLOSIVE_ADVICE", c::kPlosiveAdviceNames),
        table("ENUM_SIBILANCE_ADVICE", c::kSibilanceAdviceNames),
        table("ENUM_CLICK_ADVICE", c::kClickAdviceNames),
        table("ENUM_PHASE_NEED", c::kPhaseNeedNames),
        table("ENUM_TAP_STATE", c::kTapStateNames),
        table("ENUM_TAKE_AGAIN", c::kTakeAgainNames),
        table("SNAPSHOT_NAV", kSnapshotNav),
        table("ENUM_NAV_PAGE", kNavPageNames),
        table("RESULT_BANDWIDTH", kResultBandwidth),
        table("ENUM_BANDWIDTH_STATE", c::kBandwidthStateNames),
        table("ENUM_BANDWIDTH_SOURCE", c::kBandwidthSourceNames),
        table("ENUM_BANDWIDTH_CAUSE", c::kVoiceBandwidthCauseNames),
        table("ENUM_BANDWIDTH_UNKNOWN", c::kVoiceBandwidthUnknownNames),
        table("SNAPSHOT_PHRASE", kSnapshotPhrase),
        table("RESULT_PHRASE", kResultPhrase),
        table("ENUM_PHRASE_STATE", c::kPhraseStateNames),
        table("ENUM_PHRASE_HINT", c::kPhraseHintNames),
        table("ENUM_PHRASE_UNKNOWN_REASON", c::kPhraseUnknownReasonNames),
        table("ENUM_PHRASE_MODE", c::kPhraseModeNames),
        table("ENUM_PHRASE_REF_ERROR", c::kPhraseRefErrorNames),
        table("ENUM_SPECTRUM_TONE", c::kSpectrumToneNames),
        table("ENUM_LOWCUT_STATE", c::kLowCutStateNames),
        table("ENUM_LOWCUT_REASON", c::kLowCutReasonNames),
        table("ENUM_PHRASE_CHECK_ITEM", c::kPhraseCheckItemNames),
        table("ENUM_PHRASE_CHECK_STATUS", c::kPhraseCheckStatusNames),
    };
}
} // namespace miciri::bridge
