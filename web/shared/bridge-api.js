// SPDX-License-Identifier: GPL-3.0-or-later
//
// 桥契约：界面与 C++ 之间的消息名、状态枚举和快照字段，只有名字，不含传输与逻辑（传输层在 bridge.js）。
// 与 src/plugin/BridgeApi.h 是同一份契约，tests/contracts 逐项对拍，任何一边多一项、少一项或顺序不同都判红。
// 载荷语义、单位和版本规则见 docs/contracts/BRIDGE.md。
//
// 文法（对拍测试不执行本文件，只按这个文法读）：每个 export 都是 `export const 名字 = [ "字符串", ... ];`
// 或 `export const 名字 = 整数;`；字符串只含字母、数字、点、减号；不写表达式、展开、模板串；注释只用整行 // 。
// 扩展方式：同一版本内只追加（函数、事件、字段、枚举值只加在末尾）；改名、删除、调换顺序要升 BRIDGE_API_VERSION。

export const BRIDGE_API_VERSION = 7;

// 界面调原生
export const BRIDGE_FUNCTIONS = [
    "requestInitialState",
    "setLang",
    "setUiScale",
    "commitUiScale",
    "setGuideSeen",
    "setMicType",
    "startStep",
    "cancelStep",
    "reportChange",
    "dismissChannelPrompt",
    "openExternal",
    "showLicense",
    "clearClipLatch",
    "getEvidence",
    "startPhase",
    "endPhase",
    "backPhase",
    "redoPhase",
    "finishPhase",
    "setNav",
    "startPhraseRef",
    "startPhraseCheck",
    "stopPhraseLoop",
    "deletePhraseRef",
    "setPhraseChecks",
];

// 原生推给界面（纯下行，界面只订阅）
export const BRIDGE_EVENTS = ["miciri.state", "miciri.meters", "miciri.error"];

// 调用回执的失败原因
export const BRIDGE_REASONS = [
    "bad-lang",
    "bad-scale",
    "bad-step",
    "bad-arg",
    "no-pending",
    "scale-locked",
    "not-ready",
    "busy",
    "disabled",
    "no-evidence",
    "no-phase",
    "not-enough",
    "no-reference",
];

// 快照（miciri.state 的载荷，requestInitialState 的回执）
export const SNAPSHOT_ROOT = [
    "apiVersion",
    "lang",
    "uiScale",
    "guideSeen",
    "micType",
    "device",
    "connect",
    "steps",
    "results",
    "bands",
    "live",
    "fixes",
    "advice",
    "previous",
    "recommendedDistance",
    "nav",
    "restored",
    "phrase",
    "quietBandwidth",
    "speechBandwidth",
    "langChosen",
];
export const SNAPSHOT_DEVICE = ["sampleRate", "bufferSize", "layout", "hostName", "offlineRender"];
export const SNAPSHOT_CONNECT = [
    "signalState",
    "callbackAgeSec",
    "allZero",
    "noiseDbfs",
    "channelStatusL",
    "channelStatusR",
    "channelPrompt",
    "channelPromptDismissed",
    "analysedChannel",
    "bandwidth",
];
// steps.<StepId>.<字段>；invalidReason 取 ENUM_RETEST_REASON
export const SNAPSHOT_STEP = [
    "status",
    "progressSec",
    "durationSec",
    "invalidReason",
    "evidenceRev",
    "runs",
    "doneAtMs",
    "badGain",
];

// results.<区段>.<字段>：每个区段 = 该结果的连续量 + 档位 + RESULT_COMMON；字段名即 Result 结构的 camelCase 名
export const RESULT_SECTIONS = [
    "noSignal",
    "channels",
    "gain",
    "noise",
    "hum",
    "deviceProcessing",
    "reverb",
    "directRatio",
    "plosive",
    "sibilance",
    "click",
    "direction",
    "distance",
    "bandwidth",
    "phrase",
];
export const RESULT_COMMON = ["tone", "reliability", "retestReason", "stale"];
export const RESULT_NO_SIGNAL = ["zeroSeconds", "maxFrameDbfs", "p10FrameDbfs", "riseDb", "state"];
export const RESULT_CHANNELS = [
    "floorDbfsL",
    "floorDbfsR",
    "activeDbfsL",
    "activeDbfsR",
    "deltaDb",
    "weakRiseDb",
    "sumOverFloorDb",
    "diffOverFloorDb",
    "usedFallback",
    "kind",
    "statusL",
    "statusR",
    "analysedChannel",
];
export const RESULT_GAIN = [
    "samplePeakDbfsL",
    "samplePeakDbfsR",
    "truePeakDbfsL",
    "truePeakDbfsR",
    "loudnessLkfs",
    "digitalClipRunsL",
    "digitalClipRunsR",
    "flatPlateauPeaksL",
    "flatPlateauPeaksR",
    "band",
    "digitalClip",
    "maybeFlatTop",
];
export const RESULT_NOISE = ["noiseDbfs", "noiseDbfsA", "snrDb", "noisePeakDbfs", "band"];
export const RESULT_HUM = [
    "fundamentalHz",
    "overFloorDb",
    "energySharePct",
    "highestHarmonicHz",
    "levelDbfs",
    "peakDbfs",
    "kind",
    "slight",
];
export const RESULT_DEVICE_PROCESSING = ["longestZeroMs", "zeroRuns", "detected"];
export const RESULT_REVERB = ["t20Sec", "tMidSec", "bandPnrDb", "bandR2", "repeatMaxOverMin", "band", "gated"];
// 版本 3：位置步四项分三档，D/R 加 severity 与 graded，喷麦加超过两条线的音节数，齿音加 graded，去掉三项的 overReference
export const RESULT_DIRECT_RATIO = ["drDb", "lowerBoundOnly", "severity", "graded"];
export const RESULT_PLOSIVE = [
    "worstRatioDb",
    "events",
    "severity",
    "lowSensitivity",
    "eventsOverModerate",
    "eventsOverHeavy",
    // 追加：最重的那一下的宽带样本峰值（dBFS），电平管外的圆点；events 为 0 时不是测量值，旧工程读回为 null
    "loudestDbfs",
];
export const RESULT_SIBILANCE = [
    "midHighDb",
    "highDb",
    "effectiveBandwidthHz",
    "events",
    "severity",
    "highBandDisabled",
    "highOverVowelDb",
    "vowelEvents",
    "graded",
    // 追加：最响一次擦音高通后的样本峰值（dBFS），口径同上
    "loudestDbfs",
];
export const RESULT_CLICK = ["perMinute", "loudestRelDb", "loudestDbfs", "analysedSeconds", "count", "severity"];
export const RESULT_DIRECTION = [
    "levelDb",
    "brightnessDb",
    "currentIndex",
    "bestOtherAdvantageDb",
    "kind",
    "repeatIndex",
    "confirmedAdvantageDb",
];
export const RESULT_DISTANCE = [
    "closeEvidence",
    "farEvidence",
    "drDeltaDb",
    "plosiveDeltaDb",
    "sibilanceDeltaDb",
    "empiricalLimitM",
    "kind",
    "drSign",
    "plosiveSign",
    "sibilanceSign",
];

// miciri.meters 的载荷；单声道只用 L 一路
export const METER_FIELDS = ["levelDbfsL", "levelDbfsR", "peakDbfsL", "peakDbfsR", "clipLatchL", "clipLatchR"];

// 枚举的线上取值，顺序即 C++ 枚举的取值顺序
export const ENUM_SIGNAL_STATE = [
    "waiting",
    "ok",
    "no-callback",
    "all-zero-from-start",
    "all-zero-after-signal",
    "very-low-noise",
    "near-silence",
];
export const ENUM_CHANNEL_LAYOUT = ["mono", "stereo"];
export const ENUM_CHANNEL_STATUS = ["signal", "floor-only", "silent", "same-as-left", "unknown", "inverted-from-left"];
export const ENUM_CHANNEL_CASE = [
    "undetermined",
    "true-stereo",
    "one-silent",
    "one-dominant",
    "antiphase",
    "identical",
];
export const ENUM_CHANNEL_PROMPT = ["none", "one-silent", "one-silent-host", "one-dominant", "antiphase", "identical"];
export const ENUM_ANALYSED_CHANNEL = ["left", "right"];
export const ENUM_STEP_ID = ["connect", "gain", "quiet", "room", "position", "direction"];
export const ENUM_STEP_STATUS = ["idle", "running", "done", "invalid", "stale"];
export const ENUM_TONE = ["none", "green", "amber", "red"];
export const ENUM_RELIABILITY = ["trusted", "retest"];
export const ENUM_RETEST_REASON = [
    "none",
    "too-short",
    "overflow",
    "callback-gap",
    "rate-changed",
    "clipped",
    "low-pnr",
    "gate-detected",
    "unstable",
    "ambiguous",
    "few-claps",
    "device-processing",
    "voice-detected",
    "offline-render",
    "layout-changed",
    "too-quiet",
];
export const ENUM_GAIN_BAND = ["too-quiet", "quiet", "good", "loud", "too-loud"];
export const ENUM_NOISE_BAND = ["bad", "fair", "good"];
export const ENUM_HUM_KIND = ["none", "hum", "buzz", "whistle"];
export const ENUM_REVERB_BAND = ["dry", "normal", "boomy", "very-boomy"];
export const ENUM_SEVERITY = ["light", "moderate", "heavy"];
export const ENUM_DIRECTION_CASE = ["best", "maybe-reversed", "small-difference", "uncertain"];
export const ENUM_DISTANCE_CASE = ["unknown", "conflicting", "maybe-too-far", "closer", "farther", "no-change"];
export const ENUM_DISTANCE_SIGN = ["not-compared", "closer", "farther", "no-change", "gain-changed", "room-changed"];
export const ENUM_MIC_TYPE = ["unknown", "dynamic", "condenser", "usb", "headset"];
export const ENUM_CHANGE_KIND = ["gain", "position", "room"];

// 追加（流程页用）：档位边界，由阈值文件换算，界面不写死数字。键名是 thresholds.json 里同名键的 camelCase 形式
export const SNAPSHOT_BANDS = [
    "tpTooQuietDbfs",
    "tpQuietDbfs",
    "tpLoudDbfs",
    "tpTooLoudDbfs",
    "targetPeakDbfs",
    "snrBadBelowDb",
    "snrGoodAboveDb",
    "t20DryBelowS",
    "t20NormalBelowS",
    "t20BoomyBelowS",
    "clipAdviceDropDb",
    "t20BandsHz",
    "drResolutionDb",
    "plosiveResolutionDb",
    "sibilanceResolutionDb",
    "drModerateBelowDb",
    "drHeavyBelowDb",
    "plosiveModerateAboveDb",
    "plosiveHeavyAboveDb",
    "plosiveHeavyMinEvents",
    "sibilanceModerateAboveDb",
    "sibilanceHeavyAboveDb",
    "clickModeratePerMin",
    "clickHeavyPerMin",
    "voiceHfRatioLackingDb",
    "voiceSpectrumHz",
];
// 追加（流程页用）：正在进行的那一步的实时信息，同一时刻只有一步在跑，所以不按步骤分键
export const SNAPSHOT_LIVE = [
    "phase",
    "round",
    "rounds",
    "phaseElapsedSec",
    "phaseDurationSec",
    "claps",
    "clapsNeeded",
    "clapsMax",
    "directionIndex",
    "notice",
    "noticeSec",
    "clapDetails",
    "waiting",
    "canEnd",
    "need",
    "needLeft",
    "heard",
    "taps",
    "tapsNeeded",
    "held",
    "canBack",
    "again",
];
export const ENUM_STEP_PHASE = [
    "none",
    "soft-clap",
    "plosive",
    "sibilant",
    "natural",
    "direction",
    "confirm",
    "phrase-speech",
];
export const ENUM_CLAP_STATE = ["valid", "too-soft", "noisy", "truncated"];
export const ENUM_FLOW_NOTICE = ["none", "success", "spoiled", "clap-clipped", "too-quiet", "gated", "redo"];

// 追加（建议与“最该改”）：房间步每一下拍手的明细、建议、“最该改”的候选项
export const SNAPSHOT_CLAP_DETAIL = ["timeSec", "peakDbfs", "clipped", "bandStatus", "t20Sec"];
export const SNAPSHOT_ADVICE = ["room", "distance", "directionPrompt", "plosive", "sibilance", "click"];
export const ENUM_CLAP_BAND_STATUS = [
    "valid",
    "no-noise-reference",
    "short-decay",
    "gated",
    "low-pnr",
    "poor-fit",
    "outlier",
];
export const ENUM_ROOM_ADVICE = ["unknown", "good", "change-room-and-move-closer", "move-closer-then-treat"];
export const ENUM_DISTANCE_ADVICE = ["none", "move-closer"];
export const ENUM_DIRECTION_PROMPT = ["none", "stale", "main-button", "action-with-button", "card-button"];
export const ENUM_FIX_ITEM = ["no-signal", "digital-clip", "direction", "room", "hum", "gain", "noise"];

// 追加（证据波形）：getEvidence 的回执载荷（{ok: true, evidence}）、包络、事件与事件种类
export const EVIDENCE_PACK = ["stepId", "rev", "durationSec", "envelope", "events"];
export const EVIDENCE_ENVELOPE = ["hopSec", "min", "max"];
export const EVIDENCE_EVENT = ["kind", "timeSec", "durSec", "levelDb"];
export const EVIDENCE_EVENT_KINDS = ["plosive", "sibilance", "mouth"];
// 追加（参考值与推荐距离）：根上的 recommendedDistance（耳机麦为 null），喷麦、齿音、口水音超过参考值时的轻提示
export const SNAPSHOT_RECOMMENDED_DISTANCE = ["aroundLowCm", "aroundHighCm", "minCm", "maxCm"];
export const ENUM_PLOSIVE_ADVICE = ["none", "pop-filter-or-back-off"];
export const ENUM_SIBILANCE_ADVICE = ["none", "angle-soften-de-ess"];
export const ENUM_CLICK_ADVICE = ["none", "back-off-a-little", "drink-water"];
// 追加（手动开始与结束）：一段要收够什么才可以由用户结束（live.need）
export const ENUM_PHASE_NEED = ["none", "seconds", "voice-seconds", "claps", "syllables"];
// 追加（轻拍逐下）：手动开始时位置步每一下轻拍的判定（live.taps）
export const ENUM_TAP_STATE = ["valid", "clipped", "unmeasured"];
// 版本 4（回到上一个、重测最后一个）：手动开始时这一段是怎么来的（live.again）
export const ENUM_TAKE_AGAIN = ["none", "back", "redo"];
// 追加（重开窗口回到上次的页面）：根上的 nav 是页面经 setNav 上报、留在处理器里的页面级位置。
// page 取 ENUM_NAV_PAGE（步骤条上的六页加报告）；retest：这一轮重测是从报告发起的，每一步做完停在这一步的结果页、点继续后走完队列回报告；queue：之后还要做的几步（步骤名）；
// armed：正停在这一页的准备页等用户点开始；gainAck：用户在增益警告页按“仍要继续”时那一次增益结果的编号，没按过是 null；
// dirSeen：用户看过指向的“可选”提示卡，或已经打开过指向的准备页。
// setNav 的参数就是这个形状的对象
export const SNAPSHOT_NAV = ["page", "retest", "queue", "armed", "gainAck", "dirSeen"];
export const ENUM_NAV_PAGE = ["connect", "gain", "quiet", "room", "position", "direction", "report", "phrase"];
export const RESULT_BANDWIDTH = [
    "state",
    "cutoffHz",
    "source",
    "marginDb",
    "levelDb",
    "cause",
    "unknownReason",
    "hfRatioDb",
    "midOverNoiseDb",
    "hfOverNoiseDb",
    "sibilantFrames",
    "voiceCutoffHz",
    "lackingFromHz",
    "spectrumSpeechDb",
    "spectrumNoiseDb",
    "spectrumTone",
    "lowCutState",
    "lowCutReason",
    "lowCutHz",
    "f0Hz",
    "dark",
];
export const ENUM_BANDWIDTH_STATE = ["unknown", "ok", "cutoff", "lacking"];
export const ENUM_BANDWIDTH_SOURCE = ["noise", "speech", "sentence"];
export const ENUM_BANDWIDTH_CAUSE = ["unknown", "path", "mic"];
export const ENUM_BANDWIDTH_UNKNOWN = [
    "none",
    "sample-rate",
    "too-short",
    "no-pause",
    "few-sibilants",
    "low-level",
    "invalid-input",
    "hf-masked",
];
export const SNAPSHOT_PHRASE = [
    "mode",
    "status",
    "invalidReason",
    "hasReference",
    "refCreatedAtMs",
    "refSampleRate",
    "refError",
    "takeIndex",
    "loopSeq",
    "checks",
];
export const RESULT_PHRASE = [
    "state",
    "unknownReason",
    "hint",
    "levelDeltaDb",
    "lowDeltaDb",
    "highDeltaDb",
    "alphaDeltaDb",
    "f0DeltaSemitones",
    "roomDeltaDb",
    "rate",
    "levelLimitDb",
    "lowLimitDb",
    "highLimitDb",
    "alphaLimitDb",
    "takeIndex",
    "f0LimitSemitones",
    "rateLimitLog2",
    "distanceLevelLimitDb",
    "distanceLowSupportDb",
    "checkStatuses",
];
export const ENUM_PHRASE_STATE = ["unknown", "rejected", "consistent", "different"];
export const ENUM_PHRASE_HINT = ["none", "gain-changed", "closer", "farther"];
export const ENUM_PHRASE_UNKNOWN_REASON = ["none", "insufficient-points", "missing-measures"];
export const ENUM_PHRASE_MODE = ["none", "reference", "compare"];
export const ENUM_PHRASE_REF_ERROR = ["none", "mismatch", "insufficient-points", "changed-during"];
export const ENUM_SPECTRUM_TONE = ["none", "ok", "missing"];
export const ENUM_LOWCUT_STATE = ["unknown", "ok", "lowcut"];
export const ENUM_LOWCUT_REASON = [
    "none",
    "path",
    "voice",
    "no-pause",
    "no-voiced",
    "high-f0",
    "noise-masked",
    "low-level",
    "sample-rate",
    "too-short",
    "invalid-input",
];

export const ENUM_PHRASE_CHECK_ITEM = ["level", "distance", "low", "high", "alpha", "pitch", "rate"];
export const ENUM_PHRASE_CHECK_STATUS = ["unchecked", "pass", "fail", "unknown"];
