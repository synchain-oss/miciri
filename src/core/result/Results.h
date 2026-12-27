// SPDX-License-Identifier: GPL-3.0-or-later
//
// 分析结果的形状。每项结果由四块组成：
//   measures    连续量（dB、Hz、秒、次数），double 精度，只含算术类型；golden 只锁这一块
//   verdict     档位判定，由 measures 加 thresholds.json 的阈值得出；改阈值只动它，不动 measures
//   confidence  可信，或“再测一次”加原因
//   evidence    证据标记（时间段、频率、电平），给证据波形和详情用
// 不依赖 JUCE。字段名的 camelCase 就是桥快照里的字段名（见 docs/contracts/RESULT.md 与 BRIDGE.md）。
// 各项的算法在各自的模块里：level、noise、hum、channels、room、direction、voice，最该改与距离标尺在 decide。
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <type_traits>
#include <vector>

#include "result/Enums.h"
#include "voice/VoiceBandwidth.h"
#include "voice/VoiceLowCut.h"

namespace miciri::core
{
struct Confidence
{
    Reliability level = Reliability::Trusted;
    RetestReason reason = RetestReason::None; // level 为 Trusted 时必须是 None
};
constexpr Confidence trusted()
{
    return {};
}
// 再测必须带原因：传入 None 时退化为 Ambiguous，保证界面总有一句话可说
constexpr Confidence retest(RetestReason why)
{
    return {Reliability::Retest, why == RetestReason::None ? RetestReason::Ambiguous : why};
}
constexpr bool isConsistent(Confidence c)
{
    return (c.level == Reliability::Trusted) == (c.reason == RetestReason::None);
}

enum class EvidenceKind : std::uint8_t
{
    DigitalClip,
    FlatTop,
    HumPeak,
    ZeroRun,
    Click,
    Plosive,
    Sibilant
};
struct EvidenceMark
{
    EvidenceKind kind = EvidenceKind::DigitalClip;
    double startSec = 0.0; // 相对该步开始的采样计时
    double endSec = 0.0;
    double value = 0.0; // 取决于 kind：电平 dB、频率 Hz、比值 dB
    int channel = -1; // 0 左，1 右，-1 与声道无关
};
struct Evidence
{
    std::vector<EvidenceMark> marks;
};

// 只检查可平凡复制与标准布局；成员是否全是数值，C++ 无法枚举，
// 由评审和 golden 把关。
template<class T>
inline constexpr bool isMeasures = std::is_trivially_copyable_v<T> && std::is_standard_layout_v<T>;

template<class Measures, class Verdict>
struct Result
{
    static_assert(isMeasures<Measures>, "measures must stay plain numbers so a golden can lock them");
    Measures measures{};
    Verdict verdict{};
    Confidence confidence{};
    Evidence evidence{};
};

// ---- 无信号诊断 ----
// 这里只放由样本算出的量。“没有回调”时没有样本，它靠墙钟判断，不进 measures（否则 golden 会依赖时序）：
// 距上次回调的秒数在桥快照的 connect.callbackAgeSec，由编辑器的定时器读心跳得出，state 的 no-callback 也由那一侧给出。
struct NoSignalMeasures
{
    double zeroSeconds = 0.0; // 末尾全 0 的时长（幅度不超过 no_signal.silent_amplitude 的当作 0）
    double maxFrameDbfs = 0.0;
    double p10FrameDbfs = 0.0;
    double riseDb = 0.0; // maxFrame 减 P10
};
struct NoSignalVerdict
{
    SignalState state = SignalState::Waiting;
};
using NoSignalResult = Result<NoSignalMeasures, NoSignalVerdict>;

// ---- 声道检查（只在立体声轨上做；单声道轨没有这项结果）----
struct ChannelsMeasures
{
    double floorDbfsL = 0.0;
    double floorDbfsR = 0.0;
    double activeDbfsL = 0.0;
    double activeDbfsR = 0.0;
    double deltaDb = 0.0; // 两路活跃电平差，L 减 R
    double weakRiseDb = 0.0; // 较弱一路说话时比自己底噪高多少
    double sumOverFloorDb = 0.0; // (L+R) 比两路底噪之和高多少
    double diffOverFloorDb = 0.0; // (L-R) 同上
    bool usedFallback = false; // 没有停顿可估底噪，走了相对信号的回退阈值
};
struct ChannelsVerdict
{
    ChannelCase kind = ChannelCase::Undetermined;
    ChannelStatus statusL = ChannelStatus::Unknown;
    ChannelStatus statusR = ChannelStatus::Unknown;
    AnalysedChannel analysedChannel = AnalysedChannel::Left; // 之后的测试只分析这一路，不把两路相加
};
using ChannelsResult = Result<ChannelsMeasures, ChannelsVerdict>;

// ---- 增益：数字削波与模拟平顶分开计数，平顶最多到琥珀 ----
struct GainMeasures
{
    double samplePeakDbfsL = 0.0;
    double samplePeakDbfsR = 0.0;
    double truePeakDbfsL = 0.0;
    double truePeakDbfsR = 0.0;
    double loudnessLkfs = 0.0; // 活跃段 K 加权响度
    std::int64_t digitalClipRunsL = 0; // 连续超过阈值的段数（主判据）
    std::int64_t digitalClipRunsR = 0;
    std::int64_t flatPlateauPeaksL = 0; // 落在同一平台电平上的波峰数（辅助判据）
    std::int64_t flatPlateauPeaksR = 0;
};
struct GainVerdict
{
    GainBand band = GainBand::Good;
    bool digitalClip = false; // 任一声道有数字削波：红，点亮削波灯
    bool maybeFlatTop = false; // 只写“可能削波”，不点灯，不单独变红
};
using GainResult = Result<GainMeasures, GainVerdict>;

// ---- 噪声 ----
struct NoiseMeasures
{
    double noiseDbfs = 0.0; // 全频，信息项，不分档；也是电平管上底噪区间的上沿
    double noiseDbfsA = 0.0; // A 加权，注明不是 dBA
    double snrDb = 0.0; // A 加权 SNR，唯一的分档依据
    double noisePeakDbfs = 0.0; // 全频最响一帧，电平管悬停时的峰值线
};
struct NoiseVerdict
{
    NoiseBand band = NoiseBand::Good;
};
using NoiseResult = Result<NoiseMeasures, NoiseVerdict>;

// ---- 电流声 ----
struct HumMeasures
{
    double fundamentalHz = 0.0; // 啸叫时是那条窄峰的频率
    double overFloorDb = 0.0; // 峰高出本底；电流声的严重度看它（见 HumVerdict::slight）
    // 单位是百分比（0 到 100）。只作信息，不参与任何判定：宽带噪声越大，同样的电流声占比越小。
    double energySharePct = 0.0; // 占噪声能量的百分比
    double highestHarmonicHz = 0.0;
    double levelDbfs = 0.0; // 电流声成分的均值，电平管上区间的上沿
    double peakDbfs = 0.0; // 电平管悬停时的峰值线
};
struct HumVerdict
{
    HumKind kind = HumKind::None;
    // hum、buzz：overFloorDb 低于 hum.slight_below_over_floor_db，或 levelDbfs 低于 hum.slight_below_dbfs，
    // 仍报，标“轻微”，不进“最该改”
    bool slight = false;
};
using HumResult = Result<HumMeasures, HumVerdict>;

// ---- 设备处理：只作横幅，不进“最该改” ----
struct DeviceProcessingMeasures
{
    double longestZeroMs = 0.0; // 夹在非零样本之间的最长数字零（听不见的样本当作 0）
    std::int64_t zeroRuns = 0;
};
struct DeviceProcessingVerdict
{
    bool detected = false;
};
using DeviceProcessingResult = Result<DeviceProcessingMeasures, DeviceProcessingVerdict>;

// ---- 房间与位置（拍手）----
struct ReverbMeasures
{
    std::array<double, 4> t20Sec{}; // 500、1k、2k、4k；该频带给不出值时为 0
    double tMidSec = 0.0; // (500 + 1k) / 2；两个频带都有值才有，否则为 0
    std::array<double, 4> bandPnrDb{}; // 各频带峰噪比的中位数（有噪声参考的每一下）
    std::array<double, 4> bandR2{}; // 各频带留下的几下拟合 R² 的中位数
    double repeatMaxOverMin = 0.0; // 去掉偏离中位数的几下之后，各频带留下的最大比最小，取最差的频带
};
struct ReverbVerdict
{
    ReverbBand band = ReverbBand::Normal;
    // 门限（尾部数字零或骤降）只作废那一下的那个频带；本标志表示门限作废的太多，主指标给不出（再测原因 gate-detected）
    bool gated = false;
};
using ReverbResult = Result<ReverbMeasures, ReverbVerdict>;

// ---- 位置步的四项（D/R、喷麦、齿音、口水音）：三档 ----
// severity 的 light、moderate、heavy
// 就是界面上的“优秀、一般、较差”。档界是经验值（direct_ratio、plosive、sibilance、click 里的
// moderate_*、heavy_*），不是由实录分档得出，没有验证为质量界线；四项都不进“最该改”。 D/R
// 越高越好，其余三项越低越好；正好落在线上算较好的一档。
constexpr Severity gradeAbove(double v, double moderateAbove, double heavyAbove)
{
    return v > heavyAbove ? Severity::Heavy : v > moderateAbove ? Severity::Moderate : Severity::Light;
}
constexpr Severity gradeBelow(double v, double moderateBelow, double heavyBelow)
{
    return v < heavyBelow ? Severity::Heavy : v < moderateBelow ? Severity::Moderate : Severity::Light;
}
// 喷麦：最重的一下定档；较差还要至少 heavyMinEvents 个音节超过较差的线，只有一下超过算一般（防偶然一下误判）
constexpr Severity gradePlosive(double worst, std::int64_t overHeavy, double moderateAbove, double heavyAbove,
                                double heavyMinEvents)
{
    const Severity s = gradeAbove(worst, moderateAbove, heavyAbove);
    return s == Severity::Heavy && static_cast<double>(overHeavy) < heavyMinEvents ? Severity::Moderate : s;
}

// D/R：拍手相对扫频的偏移随房间与位置变化，档位只是起始判断；也用于重测位置之后的“上次 → 现在”（见距离标尺）
struct DirectRatioMeasures
{
    double drDb = 0.0;
    bool lowerBoundOnly = false; // 尾部测不到时只报下限：真值只会更高
};
struct DirectRatioVerdict
{
    Severity severity = Severity::Light;
    // 只有下限、且下限低于优秀的线时不分档（真值可能在任何一档）；下限达到优秀的线时按优秀。为 false 时 severity
    // 不是判定
    bool graded = false;
};
using DirectRatioResult = Result<DirectRatioMeasures, DirectRatioVerdict>;

// 喷麦：读数取最重的一下；只有一下超过较差的线算一般，较差要至少两下（plosive.heavy_min_events）。另给超过两条线的
// 音节数，让人分得清偶尔一下还是习惯
struct PlosiveMeasures
{
    double worstRatioDb = 0.0; // 取最大值，不取中位数
    std::int64_t events = 0;
    // 最重的那一下（worstRatioDb 所在的音节）在起音峰值窗口里的宽带样本峰值，dBFS，电平管外的圆点。
    // 不滤波：喷麦的爆发主要在低频，电平管量的是整段信号的峰值。events 为 0 时不是测量值，留默认的 0：先看 events
    double loudestDbfs = 0.0;
};
struct PlosiveVerdict
{
    Severity severity = Severity::Light;
    bool lowSensitivity = false; // 低基频下检出率下降；低基频的界没有实录依据，现在不设
    std::int64_t eventsOverModerate = 0; // 超过一般那条线（plosive.moderate_above_db）的音节数
    std::int64_t eventsOverHeavy = 0; // 超过较差那条线（plosive.heavy_above_db）的音节数
};
using PlosiveResult = Result<PlosiveMeasures, PlosiveVerdict>;

struct SibilanceMeasures
{
    double midHighDb = 0.0; // 3-6 kHz
    double highDb = 0.0; // 6-12 kHz
    double effectiveBandwidthHz = 0.0;
    std::int64_t events = 0;
    // 6-12 kHz 对紧随其后的元音（200-4000 Hz）的比值，取有元音参考的擦音的中位数，分档按它。
    // 近讲效应让它随距离的方向不稳，不作距离证据（距离用同一增益下的电平）。vowelEvents 为 0 时不是测量值
    double highOverVowelDb = 0.0;
    std::int64_t vowelEvents = 0;
    // 最响的一次擦音的峰值，dBFS，电平管外的圆点：先在 3-6 kHz 频带的下沿高通（去掉紧挨着的元音、低频与浊擦音的基频），
    // 再取擦音所在各帧覆盖的样本里的峰值，各擦音取最大。events 为 0 时不是测量值，留默认的 0：先看 events
    double loudestDbfs = 0.0;
};
struct SibilanceVerdict
{
    Severity severity = Severity::Light;
    bool highBandDisabled = false; // 有效带宽不足，高频项关闭
    // 高频项关闭，或没有带元音参考的擦音时比不了，不分档。为 false 时 severity 不是判定
    bool graded = false;
};
using SibilanceResult = Result<SibilanceMeasures, SibilanceVerdict>;

struct ClickMeasures
{
    double perMinute = 0.0;
    // count 为 0 时下面两项不是测量值，留默认的 0：先看 count
    // “最响一次”是约 2 kHz 高通之后的峰值，不是整段信号的峰值
    double loudestRelDb = 0.0; // 最响一次相对本人语音
    double loudestDbfs = 0.0; // 最响一次的绝对电平，电平管外的圆点
    double analysedSeconds = 0.0;
    std::int64_t count = 0;
};
struct ClickVerdict
{
    Severity severity = Severity::Light; // 按每分钟次数；检出里仍有送气音（t、k）的误报
};
using ClickResult = Result<ClickMeasures, ClickVerdict>;

// ---- 方向 ----
struct DirectionMeasures
{
    std::array<double, 4> levelDb{}; // 四个方向，活跃段 K 加权中位数
    std::array<double, 4> brightnessDb{}; // 3-10 kHz 相对 300-1000 Hz
    int currentIndex = 0; // 用户当前的方向
    double bestOtherAdvantageDb = 0.0; // 最响的别的方向比当前方向响多少
};
struct DirectionVerdict
{
    DirectionCase kind = DirectionCase::Uncertain;
};
using DirectionResult = Result<DirectionMeasures, DirectionVerdict>;

// ---- 距离标尺：不给绝对判断 ----
// 第一次测试只有“可能离远了”这条弱提示（SNR 差，且有 T20）；重测位置之后看 D/R、喷麦、齿音的“上次 → 现在”，
// 变化超过各自的分辨力才算一个方向的迹象。口水音只作提示，不进标尺。
struct DistanceMeasures
{
    int closeEvidence = 0; // 指向“更近”的项数：D/R、喷麦、齿音
    int farEvidence = 0; // 指向“更远”的项数
    // 各项“现在减上次”，dB；对应的 *Sign 是 not-compared、gain-changed、room-changed 时不是测量值，留 0
    double drDeltaDb = 0.0;
    double plosiveDeltaDb = 0.0;
    double sibilanceDeltaDb = 0.0; // 6-12 kHz；有一次关了高频项时两次都用 3-6 kHz
    // 按 T20 估的经验距离上限（米）：临界距离公式，房间体积与指向性取典型值，是经验值；没有可用的 T20 时为 0
    double empiricalLimitM = 0.0;
};
struct DistanceVerdict
{
    DistanceCase kind = DistanceCase::Unknown;
    DistanceSign drSign = DistanceSign::NotCompared;
    DistanceSign plosiveSign = DistanceSign::NotCompared;
    DistanceSign sibilanceSign = DistanceSign::NotCompared;
};
using DistanceResult = Result<DistanceMeasures, DistanceVerdict>;

// 桥与工程格式固定为从 1 kHz 起的 26 个 1/6 倍频程带。
inline constexpr double kBandwidthCurveFromHz = 1000.0;
inline constexpr double kBandwidthCurveBandsPerOctave = 6.0;
inline constexpr std::size_t kBandwidthCurveBands = 26;
struct BandwidthMeasures
{
    double cutoffHz = 0.0;
    double marginDb = 0.0;
    std::array<double, kBandwidthCurveBands> levelDb{};
};
struct BandwidthVerdict
{
    BandwidthState state = BandwidthState::Unknown;
    BandwidthSource source = BandwidthSource::Noise;
    VoiceBandwidthCause cause = VoiceBandwidthCause::Unknown;
    VoiceBandwidthUnknown unknownReason = VoiceBandwidthUnknown::None;
    bool dark = false;
};
struct BandwidthResult : Result<BandwidthMeasures, BandwidthVerdict>
{
    std::optional<VoiceBandwidthMeasures> voice;
    VoiceLowCut lowCut;
};

// ---- 参考句对照：不进七步流程，各项缺测保留 NaN（快照写 null）----
struct PhraseResultMeasures
{
    double levelDeltaDb = std::numeric_limits<double>::quiet_NaN();
    double lowDeltaDb = std::numeric_limits<double>::quiet_NaN();
    double highDeltaDb = std::numeric_limits<double>::quiet_NaN();
    double alphaDeltaDb = std::numeric_limits<double>::quiet_NaN();
    double f0DeltaSemitones = std::numeric_limits<double>::quiet_NaN();
    double roomDeltaDb = std::numeric_limits<double>::quiet_NaN();
    double rate = std::numeric_limits<double>::quiet_NaN();
    double levelLimitDb = std::numeric_limits<double>::quiet_NaN();
    double lowLimitDb = std::numeric_limits<double>::quiet_NaN();
    double highLimitDb = std::numeric_limits<double>::quiet_NaN();
    double alphaLimitDb = std::numeric_limits<double>::quiet_NaN();
    std::int64_t takeIndex = 0; // 这次对照是第几遍（1 起）
    double f0LimitSemitones = std::numeric_limits<double>::quiet_NaN();
    double rateLimitLog2 = std::numeric_limits<double>::quiet_NaN();
};
struct PhraseResultVerdict
{
    PhraseState state = PhraseState::Unknown;
    PhraseUnknownReason unknownReason = PhraseUnknownReason::None;
    PhraseHint hint = PhraseHint::None;
    PhraseCheckStatuses checkStatuses{};
};
using PhraseResult = Result<PhraseResultMeasures, PhraseResultVerdict>;

// Session 持有的全部结果：没做过的步骤是空，过期与否由 StepStatus 表达，结果本身不改
struct AllResults
{
    std::optional<NoSignalResult> noSignal;
    std::optional<ChannelsResult> channels;
    std::optional<GainResult> gain;
    std::optional<NoiseResult> noise;
    std::optional<HumResult> hum;
    std::optional<DeviceProcessingResult> deviceProcessing;
    std::optional<ReverbResult> reverb;
    std::optional<DirectRatioResult> directRatio;
    std::optional<PlosiveResult> plosive;
    std::optional<SibilanceResult> sibilance;
    std::optional<ClickResult> click;
    std::optional<DirectionResult> direction;
    std::optional<DistanceResult> distance;
    std::optional<BandwidthResult> bandwidth;
    std::optional<PhraseResult> phrase;
};

// ---- 色调（档位到颜色的固定映射）----
Tone worse(Tone a, Tone b); // 红 > 琥珀 > 绿 > 无
Tone toneOf(const NoSignalVerdict& v);
Tone toneOf(const ChannelsVerdict& v);
Tone toneOf(const GainVerdict& v);
Tone toneOf(const NoiseVerdict& v);
Tone toneOf(const HumVerdict& v);
Tone toneOf(const ReverbVerdict& v);
Tone toneOf(const DirectRatioVerdict& v);
Tone toneOf(const PlosiveVerdict& v);
Tone toneOf(const SibilanceVerdict& v);
Tone toneOf(const ClickVerdict& v);
Tone toneOf(const DirectionVerdict& v);
Tone toneOf(const PhraseResultVerdict& v);
Tone toneOf(Severity s);
// 卡片的颜色：再测的结果没有结论，一律无色；可信时才按档位映射。toneOf 只看档位、不看置信度，
// 卡片与桥取颜色用这个。
template<class Measures, class Verdict>
Tone cardTone(const Result<Measures, Verdict>& r)
{
    return r.confidence.level == Reliability::Retest ? Tone::None : toneOf(r.verdict);
}
} // namespace miciri::core
