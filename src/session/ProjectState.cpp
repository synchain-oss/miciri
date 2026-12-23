// SPDX-License-Identifier: GPL-3.0-or-later
//
// 插件状态的格式（docs/contracts/STATE.md）：16 字节的头（魔数、abi、标志、块的总长）加一串块，每块是四个字节的名字、
// 32 位长度和内容，整数一律小端。块内的字段按固定顺序写，读写共用同一份字段清单；以后只在块的末尾追加字段、或者加新块：
// 读的一侧读到块尾还缺的字段留默认值，块尾多出来的字节不看，不认识的块原样留着下次写回。
// 枚举越界、头里有不认识的标志位，是新版本在同一个 abi 里追加的取值或标志：
// 按比自己新处理（不读、原样写回），不当坏数据。界面停的那一页（PAGE）例外：坏了、不认得只让它为空（回接通页），
// 不让整份不读，也不当比自己新。
#include "session/ProjectState.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <string>
#include <type_traits>
#include <utility>

#include "config/Thresholds.h"
#include "level/Dsp.h"

namespace miciri::session
{
namespace
{
using Bytes = std::vector<std::uint8_t>;
using core::StepStatus;

constexpr std::array<char, 4> kMagic{'M', 'C', 'R', 'S'};
constexpr std::uint32_t kFlagDeflated = 1; // 块串经过 zlib 压缩
constexpr std::size_t kHeaderBytes = 16;
// 每个长度、个数的上限：坏数据最多让读的一侧分配这么多
constexpr std::uint64_t kMaxCount = std::uint64_t{1} << 53; // runs、rev、时刻：界面按 JS 的安全整数读
constexpr std::uint32_t kMaxCells = 1u << 16;
constexpr std::uint32_t kMaxEvents = 1u << 12;
constexpr std::size_t kEventBytes = 25;
constexpr std::size_t kMaxChunks = 1024;
constexpr std::uint32_t kMaxChannels = 64;
// 测量时的采样率：宿主实际用的 8 kHz 到 768 kHz 都在里面，留了余量。旧版本把范围外的当坏数据，所以放宽要升 abi
constexpr double kMinRate = 1000.0;
constexpr double kMaxRate = 1.0e6;
// 包络每格的取值范围（千分之一满刻度），读写两侧共用
constexpr std::int16_t kEnvelopeLimit = 1000;
// 方向的个数：方向下标指 levelDb、brightnessDb 里的一格。加一个方向要改这两个数组的宽度（升 abi），下标的范围跟着它
constexpr int kDirections = static_cast<int>(std::tuple_size<decltype(core::DirectionMeasures::levelDb)>::value);
static_assert(std::tuple_size<decltype(core::DirectionMeasures::brightnessDb)>::value ==
              static_cast<std::size_t>(kDirections));
// 这一版自己写的块至多这么多（SESS、PAGE、每步的 STEP 与 EVID、每项结果的两个 RSLT、DIRA 与它的 RSLT），
// 总长按证据包和参考句特征的上限计；读的上限只会被不认识的块撑破
constexpr std::size_t kOwnChunksMax =
    2 + 2 * kStepCount + 2 * kSectionCount + 2; // 参考句只有最新结果，省下的一块给 PHRF
constexpr std::size_t kEvidenceMaxBytes = 8 + 33 + std::size_t{kMaxCells} * 4 + std::size_t{kMaxEvents} * kEventBytes;
constexpr std::size_t kPhraseTakeHeaderBytes = 55;
constexpr std::size_t kPhraseFrameBytes = 2 * core::kPhraseBands + 5;
constexpr std::size_t kPhraseTailBytes = 6;
constexpr std::size_t kPhraseRefMaxBytes = 8 + 17 +
                                           2 * (kPhraseTakeHeaderBytes + state::kMaxPhraseFrames * kPhraseFrameBytes +
                                                4 + state::kMaxPhraseTails * kPhraseTailBytes);
static_assert(core::kPhraseBands <= state::kMaxPhraseBands);
static_assert(static_cast<std::uint8_t>(Section::Phrase) == 14);
// 单遍朗读最多产生 speech_max_s / hop_ms 帧；上限留出余量，正常建出的参考不会在保存时超限
static_assert(state::kMaxPhraseFrames >=
              static_cast<std::uint32_t>(thr::phrase::speech_max_s * 1000.0 / thr::phrase::hop_ms) + 128u);
static_assert(kOwnChunksMax < kMaxChunks &&
              kStepCount * kEvidenceMaxBytes + kPhraseRefMaxBytes + (1 << 16) < state::kMaxBytes);

constexpr std::array<char, 4> fourcc(const char (&s)[5])
{
    return {s[0], s[1], s[2], s[3]};
}
constexpr auto kSess = fourcc("SESS"); // 采样率、声道数、话筒类型、后面几步要用的量、位置步之间的改动
constexpr auto kStep = fourcc("STEP"); // 每步一块：状态、做完过几次、做完的时刻、做完时增益没过关的标记
constexpr auto kRslt = fourcc("RSLT"); // 每项结果一块，过期标志跟着它（以后加的区段，标志也跟着它自己的块原样带回）
constexpr auto kDira = fourcc("DIRA"); // 方向分析
constexpr auto kEvid = fourcc("EVID"); // 每步的证据包
constexpr auto kPhrf = fourcc("PHRF"); // 两遍参考句的量化特征
constexpr auto kPage = fourcc("PAGE"); // 界面停在哪一页：长度加名字（存名字不存下标，见 pageFits）

// RSLT 的第一个字节：这一项在哪
enum class Slot : std::uint8_t
{
    Results,
    Previous,
    Direction, // 方向分析里的那份结果
    Count
};
constexpr std::size_t enumCount(EvidenceEventKind)
{
    return static_cast<std::size_t>(EvidenceEventKind::Count);
}
constexpr std::size_t enumCount(Slot)
{
    return static_cast<std::size_t>(Slot::Count);
}

// i32 的字段各有自己的范围，字段清单里包一层、读写共用：方向下标（-1 为没有或不明）与计数（≥ 0）。
// 它们不是枚举：方向下标的范围是格式的一部分（见 kDirections），负的计数哪一版都写不出来，所以读到范围外是坏数据，
// 不按比自己新处理。写的时候范围外的写成 fallback（核心产不出来，只是不写出自己读不回的）
struct Ranged
{
    int& v;
    int lo;
    int hi;
    int fallback;
};
Ranged dirIndex(int& v)
{
    return {v, -1, kDirections - 1, -1};
}
Ranged nonNegative(int& v)
{
    return {v, 0, std::numeric_limits<int>::max(), 0};
}

// 写：字段按类型定宽（布尔、枚举 1 字节，int 4 字节，计数与 double 8 字节）
class Out
{
public:
    Bytes bytes;
    template<class... T>
    void operator()(const T&... v)
    {
        (put(v), ...);
    }

private:
    void raw(std::uint64_t v, int n)
    {
        for (int i = 0; i < n; ++i)
            bytes.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
    }
    void put(std::uint8_t v) { raw(v, 1); }
    void put(bool v) { raw(v ? 1 : 0, 1); }
    void put(std::uint16_t v) { raw(v, 2); }
    void put(std::int16_t v) { raw(static_cast<std::uint16_t>(v), 2); }
    void put(std::uint32_t v) { raw(v, 4); }
    void put(int v) { raw(static_cast<std::uint32_t>(v), 4); }
    void put(std::uint64_t v) { raw(std::min(v, kMaxCount), 8); } // 计数：不写出读的一侧不收的值
    // 这个格式里的 i64 都是计数或时刻：写成 0 到 2^53（电脑时钟再离谱也一样）
    void put(std::int64_t v)
    {
        raw(static_cast<std::uint64_t>(std::clamp<std::int64_t>(v, 0, static_cast<std::int64_t>(kMaxCount))), 8);
    }
    void put(const Ranged& r) { put(r.v >= r.lo && r.v <= r.hi ? r.v : r.fallback); }
    // 核心不产出非有限数（dB 下限是 -300）；万一有，写成 0，免得整份读不回来
    void put(double v)
    {
        std::uint64_t bits = 0;
        const double x = std::isfinite(v) ? v : 0.0;
        std::memcpy(&bits, &x, sizeof bits);
        raw(bits, 8);
    }
    template<class E, std::enable_if_t<std::is_enum_v<E>, int> = 0>
    void put(E v)
    {
        raw(static_cast<std::uint8_t>(v), 1);
    }
    template<std::size_t N>
    void put(const std::array<double, N>& v)
    {
        for (const double x : v)
            put(x);
    }
    template<class E, std::size_t N, std::enable_if_t<std::is_enum_v<E>, int> = 0>
    void put(const std::array<E, N>& v)
    {
        for (const E x : v)
            put(x);
    }
};

// 读一块。块尾还缺的字段留默认值（旧版本写得少）；值不合法（布尔不是 0 与 1、非有限数、64 位的计数与时刻不在
// 0 到 2^53、i32 不在自己的范围）时 bad 置位，整份不用。枚举越界时 newer 置位：那是新版本追加的取值，整份按比自己新处理
class In
{
public:
    In(const std::uint8_t* p, std::size_t n) : p_(p), end_(p + n) {}
    bool bad = false;
    bool newer = false;
    std::size_t left() const { return static_cast<std::size_t>(end_ - p_); }
    // 字段是左值；i32 的字段包着一层 Ranged（临时对象），所以按转发引用收
    template<class... T>
    void operator()(T&&... v)
    {
        (get(v), ...);
    }
    // n 个原样的字节；剩下的不够时什么也不读，返回 false
    bool text(std::string& out, std::size_t n)
    {
        if (left() < n)
            return false;
        out.assign(reinterpret_cast<const char*>(p_), n);
        p_ += n;
        return true;
    }

private:
    bool raw(std::uint64_t& x, std::size_t n)
    {
        if (left() < n)
            return false;
        x = 0;
        for (std::size_t i = 0; i < n; ++i)
            x |= static_cast<std::uint64_t>(p_[i]) << (8 * i);
        p_ += n;
        return true;
    }
    template<class T, class U>
    void set(T& v, bool ok, U x)
    {
        if (ok)
            v = static_cast<T>(x);
        else
            bad = true;
    }
    void get(bool& v)
    {
        if (std::uint64_t x = 0; raw(x, 1))
            set(v, x <= 1, x == 1);
    }
    // 整数按自己的宽度读，有符号的按补码。这个格式里的 64 位整数都是计数或时刻：0 到 2^53
    // （i64 的负数按补码读出来远大于 2^53，同一条比较就挡住了）
    template<class T, std::enable_if_t<std::is_integral_v<T> && !std::is_same_v<T, bool>, int> = 0>
    void get(T& v)
    {
        static_assert(!std::is_same_v<T, int>, "i32 的字段用 dirIndex 或 nonNegative 包一层，写明范围");
        std::uint64_t x = 0;
        if (!raw(x, sizeof(T)))
            return;
        if constexpr (sizeof(T) == 8)
            set(v, x <= kMaxCount, x);
        else
            v = static_cast<T>(static_cast<std::make_unsigned_t<T>>(x));
    }
    void get(const Ranged& r)
    {
        if (std::uint64_t x = 0; raw(x, 4))
        {
            const auto i = static_cast<int>(static_cast<std::uint32_t>(x));
            set(r.v, i >= r.lo && i <= r.hi, i);
        }
    }
    void get(double& v)
    {
        double d = 0.0;
        if (std::uint64_t x = 0; raw(x, 8))
        {
            std::memcpy(&d, &x, sizeof d);
            set(v, std::isfinite(d), d);
        }
    }
    template<class E, std::enable_if_t<std::is_enum_v<E>, int> = 0>
    void get(E& v)
    {
        if (std::uint64_t x = 0; raw(x, 1))
        {
            if (x < enumCount(E{}))
                v = static_cast<E>(x);
            else
                newer = true;
        }
    }
    template<std::size_t N>
    void get(std::array<double, N>& v)
    {
        for (double& x : v)
            get(x);
    }
    template<class E, std::size_t N, std::enable_if_t<std::is_enum_v<E>, int> = 0>
    void get(std::array<E, N>& v)
    {
        for (E& x : v)
            get(x);
    }
    const std::uint8_t* p_;
    const std::uint8_t* end_;
};

// ---- 字段清单：同一份既写也读。顺序一旦写定不改，新字段加在末尾 ----

template<class A>
void fields(A& a, core::NoSignalResult& r)
{
    auto& m = r.measures;
    a(m.zeroSeconds, m.maxFrameDbfs, m.p10FrameDbfs, m.riseDb, r.verdict.state);
}
template<class A>
void fields(A& a, core::ChannelsResult& r)
{
    auto& m = r.measures;
    auto& v = r.verdict;
    a(m.floorDbfsL, m.floorDbfsR, m.activeDbfsL, m.activeDbfsR, m.deltaDb, m.weakRiseDb, m.sumOverFloorDb,
      m.diffOverFloorDb, m.usedFallback, v.kind, v.statusL, v.statusR, v.analysedChannel);
}
template<class A>
void fields(A& a, core::GainResult& r)
{
    auto& m = r.measures;
    a(m.samplePeakDbfsL, m.samplePeakDbfsR, m.truePeakDbfsL, m.truePeakDbfsR, m.loudnessLkfs, m.digitalClipRunsL,
      m.digitalClipRunsR, m.flatPlateauPeaksL, m.flatPlateauPeaksR, r.verdict.band, r.verdict.digitalClip,
      r.verdict.maybeFlatTop);
}
template<class A>
void fields(A& a, core::NoiseResult& r)
{
    auto& m = r.measures;
    a(m.noiseDbfs, m.noiseDbfsA, m.snrDb, m.noisePeakDbfs, r.verdict.band);
}
template<class A>
void fields(A& a, core::HumResult& r)
{
    auto& m = r.measures;
    a(m.fundamentalHz, m.overFloorDb, m.energySharePct, m.highestHarmonicHz, m.levelDbfs, m.peakDbfs, r.verdict.kind,
      r.verdict.slight);
}
template<class A>
void fields(A& a, core::DeviceProcessingResult& r)
{
    a(r.measures.longestZeroMs, r.measures.zeroRuns, r.verdict.detected);
}
template<class A>
void fields(A& a, core::ReverbResult& r)
{
    auto& m = r.measures;
    a(m.t20Sec, m.tMidSec, m.bandPnrDb, m.bandR2, m.repeatMaxOverMin, r.verdict.band, r.verdict.gated);
}
template<class A>
void fields(A& a, core::DirectRatioResult& r)
{
    a(r.measures.drDb, r.measures.lowerBoundOnly, r.verdict.severity, r.verdict.graded);
}
// 喷麦、齿音块尾追加的“最响一次”峰值（loudestDbfs）：u8 有限数值位掩码（只用位 0）加一个 f64，非有限数写 0、位 0 为 0。
// 旧版本写的块到这里就完了：读成 NaN（没量过），快照写 null，电平管不画圆点。不能留默认的 0：
// 那是 0 dBFS，events 又大于 0，圆点会画到管顶。位掩码的读写规则与别处一样走 finiteFields，这里只多“块尾缺失”这一步
template<class Mask, std::size_t N>
void finiteFields(Out& out, const std::array<double*, N>& values);
template<class Mask, std::size_t N>
void finiteFields(In& in, const std::array<double*, N>& values);

void loudestTail(Out& out, double& loudestDbfs)
{
    finiteFields<std::uint8_t>(out, std::array{&loudestDbfs});
}
void loudestTail(In& in, double& loudestDbfs)
{
    if (in.left() == 0)
    {
        loudestDbfs = std::numeric_limits<double>::quiet_NaN();
        return;
    }
    finiteFields<std::uint8_t>(in, std::array{&loudestDbfs});
}

template<class A>
void fields(A& a, core::PlosiveResult& r)
{
    auto& v = r.verdict;
    a(r.measures.worstRatioDb, r.measures.events, v.severity, v.lowSensitivity, v.eventsOverModerate,
      v.eventsOverHeavy);
    loudestTail(a, r.measures.loudestDbfs);
}
template<class A>
void fields(A& a, core::SibilanceResult& r)
{
    auto& m = r.measures;
    a(m.midHighDb, m.highDb, m.effectiveBandwidthHz, m.events, m.highOverVowelDb, m.vowelEvents, r.verdict.severity,
      r.verdict.highBandDisabled, r.verdict.graded);
    loudestTail(a, m.loudestDbfs);
}
template<class A>
void fields(A& a, core::ClickResult& r)
{
    auto& m = r.measures;
    a(m.perMinute, m.loudestRelDb, m.loudestDbfs, m.analysedSeconds, m.count, r.verdict.severity);
}
template<class A>
void fields(A& a, core::DirectionResult& r)
{
    auto& m = r.measures;
    a(m.levelDb, m.brightnessDb, dirIndex(m.currentIndex), m.bestOtherAdvantageDb, r.verdict.kind);
}
template<class A>
void fields(A& a, core::DistanceResult& r)
{
    auto& m = r.measures;
    auto& v = r.verdict;
    a(nonNegative(m.closeEvidence), nonNegative(m.farEvidence), m.drDeltaDb, m.plosiveDeltaDb, m.sibilanceDeltaDb,
      m.empiricalLimitM, v.kind, v.drSign, v.plosiveSign, v.sibilanceSign);
}
template<class A>
void fields(A& a, core::BandwidthResult& r)
{
    auto& m = r.measures;
    a(m.cutoffHz, m.marginDb, m.levelDb, r.verdict.state, r.verdict.source);
    bool legacyQuiet = false; // 旧朗读断崖的备用底噪；读到就跳过，新块仍保留这个前缀。
    a(legacyQuiet);
    if (legacyQuiet)
    {
        core::BandwidthMeasures ignored;
        a(ignored.marginDb, ignored.levelDb);
    }
}

template<class Mask, std::size_t N>
void finiteFields(Out& out, const std::array<double*, N>& values)
{
    Mask mask = 0;
    for (std::size_t i = 0; i < N; ++i)
        if (std::isfinite(*values[i]))
            mask |= static_cast<Mask>(1u << i);
    out(mask);
    for (const auto* v : values)
        out(*v); // Out 把非有限数写成 0
}

template<class Mask, std::size_t N>
void finiteFields(In& in, const std::array<double*, N>& values)
{
    Mask mask = 0;
    if (in.left() < sizeof mask + N * sizeof(double))
    {
        in.bad = true;
        return;
    }
    in(mask);
    in.bad = in.bad || (mask >> N) != 0;
    for (std::size_t i = 0; i < N; ++i)
    {
        in(*values[i]);
        if ((mask & (1u << i)) == 0)
            *values[i] = std::numeric_limits<double>::quiet_NaN();
    }
}

template<class Mask, std::size_t N>
void finiteArray(Out& out, const std::array<double, N>& values)
{
    Mask mask = 0;
    for (std::size_t i = 0; i < N; ++i)
        if (std::isfinite(values[i]))
            mask |= static_cast<Mask>(Mask{1} << i);
    out(mask, values);
}

template<class Mask, std::size_t N>
void finiteArray(In& in, std::array<double, N>& values)
{
    Mask mask = 0;
    if (in.left() < sizeof mask + N * sizeof(double))
    {
        in.bad = true;
        return;
    }
    in(mask);
    in.bad = in.bad || (mask >> N) != 0;
    for (std::size_t i = 0; i < N; ++i)
    {
        in(values[i]);
        if ((mask & (Mask{1} << i)) == 0)
            values[i] = std::numeric_limits<double>::quiet_NaN();
    }
}

// 带宽块尾追加的人声截断与 30 段频谱：放在整块末尾，不移动已有带宽字段，保证旧工程与旧版本兼容。
constexpr std::size_t kBandwidthVoiceExtraBytes =
    2 * sizeof(double) + 2 * (sizeof(std::uint32_t) + core::kVoiceSpectrumBands * sizeof(double)) +
    core::kVoiceSpectrumBands;

void bandwidthVoiceExtra(Out& out, const core::BandwidthResult& r)
{
    if (!r.voice)
        return;
    const auto& m = *r.voice;
    const double cutoff = std::isfinite(m.cutoffHz) && m.cutoffHz >= 0.0 ? m.cutoffHz : 0.0;
    const double lackingFrom = std::isfinite(m.lackingFromHz) && m.lackingFromHz >= 0.0 ? m.lackingFromHz : 0.0;
    out(cutoff, lackingFrom);
    finiteArray<std::uint32_t>(out, m.spectrumSpeechDb);
    finiteArray<std::uint32_t>(out, m.spectrumNoiseDb);
    out(m.spectrumTone);
}

void bandwidthVoiceExtra(In& in, core::BandwidthResult& r)
{
    if (!r.voice)
        return;
    if (in.left() < kBandwidthVoiceExtraBytes)
    {
        in.bad = true;
        return;
    }
    auto& m = *r.voice;
    in(m.cutoffHz, m.lackingFromHz);
    if (m.cutoffHz < 0.0 || m.lackingFromHz < 0.0)
        in.bad = true;
    finiteArray<std::uint32_t>(in, m.spectrumSpeechDb);
    finiteArray<std::uint32_t>(in, m.spectrumNoiseDb);
    in(m.spectrumTone);
}

void bandwidthLowCut(Out& out, const core::BandwidthResult& r)
{
    const auto& low = r.lowCut;
    out(low.state, low.reason, std::max(0.0, low.lowCutHz), std::max(0.0, low.f0Hz));
}

void bandwidthLowCut(In& in, core::BandwidthResult& r)
{
    if (in.left() < 2 + 2 * sizeof(double))
    {
        in.bad = true;
        return;
    }
    auto& low = r.lowCut;
    in(low.state, low.reason, low.lowCutHz, low.f0Hz);
    if (low.lowCutHz < 0.0 || low.f0Hz < 0.0)
        in.bad = true;
    if (!in.newer)
    {
        const bool missing = low.state == core::LowCutState::LowCut;
        const bool attributed = low.reason == core::LowCutReason::Path || low.reason == core::LowCutReason::Voice;
        if (missing != attributed || (missing && low.lowCutHz <= 0.0) ||
            (low.state == core::LowCutState::Ok && low.reason != core::LowCutReason::None))
            in.bad = true;
    }
}

template<class A>
void bandwidthLowCutInputs(A& a, BandwidthInputs& reads)
{
    a(reads.lowCutSentenceLatest, reads.sentence.lowCutStale, reads.speech.lowCutStale);
    if (reads.sentence.result)
        bandwidthLowCut(a, *reads.sentence.result);
    if (reads.speech.result)
        bandwidthLowCut(a, *reads.speech.result);
}

template<class A>
void bandwidthVoiceFields(A& a, core::BandwidthResult& r)
{
    bool hasVoice = r.voice.has_value();
    a(r.verdict.cause, r.verdict.unknownReason, hasVoice);
    if (hasVoice)
    {
        if (!r.voice)
            r.voice.emplace();
        auto& m = *r.voice;
        finiteFields<std::uint8_t>(
            a, std::array{&m.hfRatioDb, &m.midOverNoiseDb, &m.hfOverNoiseDb, &m.noiseTiltDb, &m.quietGapDb});
        a(nonNegative(m.sibilantFrames), nonNegative(m.activeFrames), nonNegative(m.quietFrames));
    }
}

template<class A>
void bandwidthDarkFields(A& a, core::BandwidthResult& r, BandwidthInputs* reads)
{
    const auto dark = [&a](core::BandwidthResult& result) {
        auto& v = result.verdict;
        const bool ok = v.state == core::BandwidthState::Ok;
        bool flag = ok && v.dark;
        a(flag);
        // 本版本写不出“不是正常却偏暗”，读到就是坏数据，与低频扩展的校验一致；更新的版本写的照旧读成不偏暗
        if constexpr (std::is_same_v<A, In>)
            if (flag && !ok && !a.newer)
                a.bad = true;
        v.dark = ok && flag;
    };
    dark(r);
    if (reads && reads->sentence.result)
        dark(*reads->sentence.result);
    if (reads && reads->speech.result)
        dark(*reads->speech.result);
}

template<class A>
void bandwidthInputs(A& a, BandwidthInputs& reads)
{
    a(reads.sentenceLatest);
    auto take = [&a](BandwidthTake& t, core::BandwidthSource source) {
        bool present = t.result.has_value();
        a(present);
        if (!present)
            return;
        if (!t.result)
        {
            t.result.emplace();
            // 人声那两份不存底噪频带：读回时各带按无读数填，和分析时一致；底噪那份接着就读出真实值
            t.result->measures.levelDb.fill(core::dsp::powerToDb(0.0));
        }
        auto& r = *t.result;
        r.verdict.source = source;
        a(t.stale, r.verdict.state);
        if (source == core::BandwidthSource::Noise)
            a(r.measures.cutoffHz, r.measures.marginDb, r.measures.levelDb);
        else
            bandwidthVoiceFields(a, r);
    };
    take(reads.sentence, core::BandwidthSource::Sentence);
    take(reads.speech, core::BandwidthSource::Speech);
    take(reads.noise, core::BandwidthSource::Noise);
}

template<class A>
void fields(A& a, core::PhraseResult& r)
{
    auto& m = r.measures;
    // RSLT 参考句段沿用 abi 1 的既有布局：已停用的安静段与增益差槽位写入默认值、读回时丢弃。
    bool legacySilenceReliable = false;
    double legacyGainDb = std::numeric_limits<double>::quiet_NaN();
    double legacySilenceDeltaDb = std::numeric_limits<double>::quiet_NaN();
    double legacySilenceLimitDb = std::numeric_limits<double>::quiet_NaN();
    a(r.verdict.state, r.verdict.unknownReason, r.verdict.hint, legacySilenceReliable, m.takeIndex);
    finiteFields<std::uint16_t>(a, std::array{&legacyGainDb, &m.levelDeltaDb, &legacySilenceDeltaDb, &m.lowDeltaDb,
                                              &m.highDeltaDb, &m.alphaDeltaDb, &m.f0DeltaSemitones, &m.roomDeltaDb,
                                              &m.rate, &m.levelLimitDb, &legacySilenceLimitDb, &m.lowLimitDb,
                                              &m.highLimitDb, &m.alphaLimitDb});
    if constexpr (std::is_same_v<A, In>)
    {
        if (r.verdict.hint == core::PhraseHint::GainChanged)
            r.verdict.hint = core::PhraseHint::None;
        if (a.left() == 0)
            return;
    }
    finiteFields<std::uint8_t>(a, std::array{&m.f0LimitSemitones, &m.rateLimitLog2});
    for (auto& status : r.verdict.checkStatuses)
        a(status);
}

constexpr auto kPhraseMissing = std::numeric_limits<std::int16_t>::min();

std::int16_t quantisePhrase(double v)
{
    if (!std::isfinite(v))
        return kPhraseMissing;
    constexpr double limit = std::numeric_limits<std::int16_t>::max();
    return static_cast<std::int16_t>(std::lround(std::clamp(v * 100.0, -limit, limit)));
}

double dequantisePhrase(std::int16_t v)
{
    return v == kPhraseMissing ? std::numeric_limits<double>::quiet_NaN() : static_cast<double>(v) / 100.0;
}

bool phraseHopFits(double hop)
{
    // 至少一个采样，防止用 1 / hop 换算词尾帧数时溢出。
    return std::isfinite(hop) && hop >= 1.0 / kMaxRate;
}

void writePhraseTake(Out& out, const core::PhraseTake& t)
{
    const auto mask = static_cast<std::uint8_t>((std::isfinite(t.f0MedianSemitones) ? 1u : 0u) |
                                                (std::isfinite(t.silenceLevelDb) ? 2u : 0u) |
                                                (std::isfinite(t.silenceIqrDb) ? 4u : 0u));
    out(t.hopSec, t.bandTopHz, mask, t.f0MedianSemitones, t.silenceLevelDb, t.silenceEffectiveSec, t.silenceIqrDb,
        static_cast<std::uint16_t>(core::kPhraseBands), static_cast<std::uint32_t>(t.bandDb.size()));
    for (std::size_t i = 0; i < t.bandDb.size(); ++i)
    {
        for (double band : t.bandDb[i])
            out(quantisePhrase(band));
        const auto flags =
            static_cast<std::uint8_t>((t.active[i] ? 1u : 0u) | (t.voiced[i] ? 2u : 0u) | (t.clipped[i] ? 4u : 0u));
        out(quantisePhrase(t.levelDb[i]), quantisePhrase(t.f0Semitones[i]), flags);
    }
    out(static_cast<std::uint32_t>(t.wordTails.size()));
    for (const auto& tail : t.wordTails)
        out(static_cast<std::uint32_t>(tail.first), quantisePhrase(tail.second));
}

bool readPhraseTake(In& in, core::PhraseTake& t)
{
    if (in.left() < kPhraseTakeHeaderBytes)
        return false;
    std::uint8_t mask = 0;
    std::uint16_t bands = 0;
    std::uint32_t frames = 0;
    in(t.hopSec, t.bandTopHz, mask, t.f0MedianSemitones, t.silenceLevelDb, t.silenceEffectiveSec, t.silenceIqrDb, bands,
       frames);
    if (in.bad || mask > 7 || !phraseHopFits(t.hopSec) || t.bandTopHz <= 0.0 || t.silenceEffectiveSec < 0.0 ||
        bands > state::kMaxPhraseBands || bands != core::kPhraseBands || frames < 2 ||
        frames > state::kMaxPhraseFrames || in.left() < frames * kPhraseFrameBytes + sizeof(std::uint32_t))
        return false;

    constexpr double nan = std::numeric_limits<double>::quiet_NaN();
    if ((mask & 1u) == 0)
        t.f0MedianSemitones = nan;
    if ((mask & 2u) == 0)
        t.silenceLevelDb = nan;
    if ((mask & 4u) == 0)
        t.silenceIqrDb = nan;
    t.bandDb.resize(frames);
    t.levelDb.resize(frames);
    t.f0Semitones.resize(frames);
    t.active.resize(frames);
    t.voiced.resize(frames);
    t.clipped.resize(frames);
    for (std::size_t i = 0; i < frames; ++i)
    {
        std::int16_t q = 0;
        for (double& band : t.bandDb[i])
        {
            in(q);
            band = dequantisePhrase(q);
        }
        std::int16_t f0 = 0;
        std::uint8_t flags = 0;
        in(q, f0, flags);
        if (flags > 7)
            return false;
        t.levelDb[i] = dequantisePhrase(q);
        t.f0Semitones[i] = dequantisePhrase(f0);
        t.active[i] = flags & 1u;
        t.voiced[i] = (flags >> 1) & 1u;
        t.clipped[i] = (flags >> 2) & 1u;
    }
    std::uint32_t tails = 0;
    in(tails);
    if (tails > state::kMaxPhraseTails || in.left() < tails * kPhraseTailBytes)
        return false;
    t.wordTails.reserve(tails);
    for (std::uint32_t i = 0; i < tails; ++i)
    {
        std::uint32_t point = 0;
        std::int16_t q = 0;
        in(point, q);
        if (point >= frames || q == kPhraseMissing)
            return false;
        t.wordTails.emplace_back(point, dequantisePhrase(q));
    }
    return true;
}

// 一项结果：置信度在前，再是这一项的字段（证据标记不存）
template<class A, class R>
void record(A& a, R& r)
{
    a(r.confidence.level, r.confidence.reason);
    fields(a, r);
}
// SESS：speechLevelDbfsA 拆成有没有与值两半
template<class A>
void sessFields(A& a, SavedState& s, std::uint32_t& channels, bool& hasSpeech, double& speech)
{
    StepContext& c = s.context;
    a(s.sampleRate, channels, s.mic, s.channelPromptDismissed, c.channel, c.signalSeenBefore, hasSpeech, speech,
      c.noiseFloorRms, s.sincePosition.gain, s.sincePosition.room, s.betweenPositions.gain, s.betweenPositions.room);
    if constexpr (std::is_same_v<A, In>)
        if (a.left() == 0)
            return;
    a(s.phraseChecks);
    if (!core::validPhraseChecks(s.phraseChecks))
        s.phraseChecks = core::kSpeechPhraseChecks;
}
// STEP、EVID 的第一个字节是步骤号，RSLT 的前两个字节是位置与区段号，DIRA 没有键
template<class A>
void stepFields(A& a, SavedState& s, std::size_t i)
{
    a(s.steps[i].status, s.steps[i].invalidReason, s.steps[i].progressSec, s.runs[i], s.doneAtMs[i], s.badGain[i]);
}
template<class A>
void directionFields(A& a, core::DirectionAnalysis& d)
{
    a(d.needsRepeat, dirIndex(d.repeatIndex), d.confirmedAdvantageDb);
}
template<class A>
void eventFields(A& a, EvidenceEvent& e) // 定长 kEventBytes：事件以后要加字段得换新块
{
    a(e.kind, e.timeSec, e.durSec, e.levelDb);
}

// 按区段取 AllResults 里的那一项
template<class F>
void withSection(core::AllResults& r, Section s, F&& f)
{
    switch (s)
    {
    case Section::NoSignal:
        return f(r.noSignal);
    case Section::Channels:
        return f(r.channels);
    case Section::Gain:
        return f(r.gain);
    case Section::Noise:
        return f(r.noise);
    case Section::Hum:
        return f(r.hum);
    case Section::DeviceProcessing:
        return f(r.deviceProcessing);
    case Section::Reverb:
        return f(r.reverb);
    case Section::DirectRatio:
        return f(r.directRatio);
    case Section::Plosive:
        return f(r.plosive);
    case Section::Sibilance:
        return f(r.sibilance);
    case Section::Click:
        return f(r.click);
    case Section::Direction:
        return f(r.direction);
    case Section::Bandwidth:
        return f(r.bandwidth);
    case Section::Phrase:
        return f(r.phrase);
    case Section::Distance:
    case Section::Count:
        break;
    }
    f(r.distance);
}

// 页面名：1 到 kMaxPageChars 个可打印的 ASCII 字符。存名字不存下标：页面表是步骤表加报告，以后加一步时报告的
// 下标会变，按下标存的话新版本会把旧工程的报告读成新加的那一步。写不写、读不读都按这一条
bool pageFits(const std::string& page)
{
    return !page.empty() && page.size() <= state::kMaxPageChars &&
           std::all_of(page.begin(), page.end(), [](char c) { return c > 0x20 && c < 0x7F; });
}

// 字段清单读写共用、要非 const，所以按值拿一份（证据包是共享指针，复制不贵）
Bytes encodeChunks(SavedState s)
{
    Bytes body;
    std::size_t count = 0;
    auto chunk = [&body, &count](const std::array<char, 4>& id, const Bytes& data) {
        ++count;
        Out len;
        len(static_cast<std::uint32_t>(data.size()));
        body.insert(body.end(), id.begin(), id.end());
        body.insert(body.end(), len.bytes.begin(), len.bytes.end());
        body.insert(body.end(), data.begin(), data.end());
    };
    Out sess;
    // 采样率与声道数成对写（见 readChunk）：缺一半、采样率不是有限的正数时写成没有测量条件（0 与 0），否则夹进读的范围
    // （超出的不写成 0 与 0：同一个宿主重开会全部过期，但换到别的采样率时，那时测的结果不会被当成现在的）
    const bool measured = std::isfinite(s.sampleRate) && s.sampleRate > 0.0 && s.channels > 0;
    s.sampleRate = measured ? std::clamp(s.sampleRate, kMinRate, kMaxRate) : 0.0;
    auto channels = measured ? static_cast<std::uint32_t>(std::min<int>(s.channels, kMaxChannels)) : std::uint32_t{0};
    bool hasSpeech = s.context.speechLevelDbfsA.has_value();
    double speech = s.context.speechLevelDbfsA.value_or(0.0);
    sessFields(sess, s, channels, hasSpeech, speech);
    chunk(kSess, sess.bytes);
    if (pageFits(s.page)) // 不写出自己读了也不用的名字
    {
        Out o;
        o(static_cast<std::uint8_t>(s.page.size()));
        o.bytes.insert(o.bytes.end(), s.page.begin(), s.page.end());
        chunk(kPage, o.bytes);
    }
    for (std::uint8_t i = 0; i < kStepCount; ++i)
    {
        Out o;
        o(i);
        stepFields(o, s, i); // 做完的时刻是 i64，Out 按 0 到 2^53 写
        chunk(kStep, o.bytes);
    }
    // 过期标志只对现在的结果有意义，其余位置写 0
    auto result = [&chunk, &s](Slot slot, Section section, bool stale, auto& r) {
        Out o;
        o(slot, section, stale);
        record(o, r);
        if constexpr (std::is_same_v<std::decay_t<decltype(r)>, core::BandwidthResult>)
        {
            bandwidthVoiceFields(o, r);
            if (slot == Slot::Results)
            {
                bandwidthInputs(o, s.bandwidth);
                bandwidthVoiceExtra(o, r);
                if (s.bandwidth.sentence.result)
                    bandwidthVoiceExtra(o, *s.bandwidth.sentence.result);
                if (s.bandwidth.speech.result)
                    bandwidthVoiceExtra(o, *s.bandwidth.speech.result);
            }
            else
                bandwidthVoiceExtra(o, r);
            bandwidthLowCut(o, r);
            if (slot == Slot::Results)
                bandwidthLowCutInputs(o, s.bandwidth);
            bandwidthDarkFields(o, r, slot == Slot::Results ? &s.bandwidth : nullptr);
        }
        chunk(kRslt, o.bytes);
    };
    for (const Slot slot : {Slot::Results, Slot::Previous})
        for (std::size_t i = 0; i < kSectionCount; ++i)
            withSection(slot == Slot::Results ? s.results : s.previous, static_cast<Section>(i), [&](auto& r) {
                if (r && (slot == Slot::Results || i != static_cast<std::size_t>(Section::Phrase)))
                    result(slot, static_cast<Section>(i), slot == Slot::Results && s.stale[i], *r);
            });
    if (s.direction)
    {
        Out o;
        directionFields(o, *s.direction);
        chunk(kDira, o.bytes);
        result(Slot::Direction, Section::Direction, false, s.direction->result);
    }
    for (std::uint8_t i = 0; i < kStepCount; ++i)
    {
        if (!s.evidence[i])
            continue;
        EvidencePack p = *s.evidence[i];
        const auto cells =
            static_cast<std::uint32_t>(std::min<std::size_t>(std::min(p.min.size(), p.max.size()), kMaxCells));
        const auto events = static_cast<std::uint32_t>(std::min<std::size_t>(p.events.size(), kMaxEvents));
        Out o;
        o(i, p.rev, p.durationSec, p.hopSec, cells);
        // 证据包本来就夹在范围内；这里再夹一次，免得哪天来源变了，写出读的一侧整份不认的工程
        const auto inside = [](std::int16_t v) { return std::clamp<std::int16_t>(v, -kEnvelopeLimit, kEnvelopeLimit); };
        for (std::uint32_t k = 0; k < cells; ++k)
            o(inside(p.min[k]));
        for (std::uint32_t k = 0; k < cells; ++k)
            o(inside(p.max[k]));
        o(events);
        for (std::uint32_t k = 0; k < events; ++k)
            eventFields(o, p.events[k]);
        chunk(kEvid, o.bytes);
    }
    if (s.phraseRef && state::phraseRateFits(s.phraseRef->sampleRate) && state::phraseTakeFits(s.phraseRef->takeA) &&
        state::phraseTakeFits(s.phraseRef->takeB))
    {
        Out o;
        o(std::uint8_t{1}, s.phraseRef->createdAtMs, s.phraseRef->sampleRate);
        writePhraseTake(o, s.phraseRef->takeA);
        writePhraseTake(o, s.phraseRef->takeB);
        chunk(kPhrf, o.bytes);
    }
    // 不认识的块接在后面，但不写出自己读不回的：块数、总长到读的上限为止，后面放不下的丢掉（保留前面的，次序不变）
    for (const auto& c : s.unknown)
    {
        if (count + 1 > kMaxChunks || body.size() + 8 + c.data.size() > state::kMaxBytes)
            break;
        chunk(c.id, c.data);
    }
    return body;
}

// ---- 读 ----

enum class Use : std::uint8_t
{
    Used,
    Unknown, // 原样保留
    Newer, // 有新版本追加的枚举取值：整份不读，原样写回
    Bad,
};

// PHRF：版本号高于 1 或重复出现的块按未知块原样保留（不覆盖前一个）；版本为 0 或坏数据当作没有参考、不影响其余块
Use readPhraseChunk(In& in, SavedState& s)
{
    if (s.phraseRef.has_value())
        return Use::Unknown;
    if (in.left() < 1)
        return Use::Used;
    std::uint8_t version = 0;
    in(version);
    if (version > 1)
        return Use::Unknown;
    if (version != 1 || in.left() < 16)
        return Use::Used;
    PhraseReference ref;
    in(ref.createdAtMs, ref.sampleRate);
    if (in.bad || !state::phraseRateFits(ref.sampleRate) || !readPhraseTake(in, ref.takeA) ||
        !readPhraseTake(in, ref.takeB))
        return Use::Used;
    s.phraseRef = std::move(ref);
    return Use::Used;
}

// 布尔、非有限数、计数与时刻、方向下标这类毛病新版本也写不出来，是坏数据，先于越界的枚举
Use done(const In& in)
{
    return in.bad ? Use::Bad : in.newer ? Use::Newer : Use::Used;
}

Use readStep(In& in, SavedState& s, std::uint8_t i)
{
    if (i >= kStepCount)
        return Use::Unknown; // 以后加的步骤
    stepFields(in, s, i); // 做完的时刻是 i64，0 到 2^53 由 In 查
    const StepStatus st = s.steps[i].status;
    const bool ok = (st == StepStatus::Idle || st == StepStatus::Done || st == StepStatus::Invalid) &&
                    s.steps[i].progressSec >= 0.0;
    return ok ? done(in) : Use::Bad;
}

Use readResult(In& in, SavedState& s, std::uint8_t slot)
{
    std::uint8_t section = 0;
    if (in.left() < 1)
        return Use::Bad;
    in(section);
    if (slot >= enumCount(Slot{}) || section >= kSectionCount)
        return Use::Unknown; // 以后加的位置或区段
    if (section == static_cast<std::uint8_t>(Section::Phrase) && slot != static_cast<std::uint8_t>(Slot::Results))
        return Use::Unknown;
    bool stale = false;
    in(stale);
    if (static_cast<Slot>(slot) == Slot::Results)
        s.stale[section] = stale;
    auto read = [&in, &s, slot, stale](auto& opt) {
        typename std::decay_t<decltype(opt)>::value_type r{};
        record(in, r);
        if constexpr (std::is_same_v<decltype(r), core::BandwidthResult>)
        {
            const bool current = slot == static_cast<std::uint8_t>(Slot::Results);
            if (in.left() > 0)
            {
                bandwidthVoiceFields(in, r);
                if (current)
                {
                    bandwidthInputs(in, s.bandwidth);
                    if (in.left() > 0)
                    {
                        bandwidthVoiceExtra(in, r);
                        if (s.bandwidth.sentence.result)
                            bandwidthVoiceExtra(in, *s.bandwidth.sentence.result);
                        if (s.bandwidth.speech.result)
                            bandwidthVoiceExtra(in, *s.bandwidth.speech.result);
                    }
                }
                else if (in.left() > 0)
                    bandwidthVoiceExtra(in, r);
                if (!in.bad && in.left() > 0)
                {
                    bandwidthLowCut(in, r);
                    if (current)
                        bandwidthLowCutInputs(in, s.bandwidth);
                    if (!in.bad && in.left() > 0)
                        bandwidthDarkFields(in, r, current ? &s.bandwidth : nullptr);
                }
            }
            else
            {
                // 旧底噪正常和旧朗读判据不能代表人声正常；只有安静时的断崖仍适用。
                const bool cutoff =
                    r.verdict.source == core::BandwidthSource::Noise && r.verdict.state == core::BandwidthState::Cutoff;
                if (current)
                {
                    s.bandwidth = {};
                    if (cutoff)
                        s.bandwidth.noise = {r, stale};
                    else
                        s.stale[static_cast<std::size_t>(Section::Bandwidth)] = false;
                }
                if (!cutoff)
                    r = {};
                else if (current && stale)
                    r.measures.cutoffHz = 0.0;
            }
        }
        // 越界的取值读成了默认值，置信度看着就可能自相矛盾：有越界的不查
        in.bad = in.bad || (!in.newer && !core::isConsistent(r.confidence));
        opt = std::move(r);
    };
    if (static_cast<Slot>(slot) != Slot::Direction)
        withSection(static_cast<Slot>(slot) == Slot::Results ? s.results : s.previous, static_cast<Section>(section),
                    read);
    else if (s.direction && section == static_cast<std::uint8_t>(Section::Direction)) // 方向分析的块写在它前面
    {
        std::optional<core::DirectionResult> r;
        read(r);
        s.direction->result = std::move(*r);
    }
    else
        return Use::Bad;
    return done(in);
}

Use readEvidence(In& in, SavedState& s, std::uint8_t step)
{
    if (step >= kStepCount)
        return Use::Unknown;
    auto p = std::make_shared<EvidencePack>();
    p->step = static_cast<core::StepId>(step);
    std::uint32_t cells = 0;
    std::uint32_t events = 0;
    in(p->rev, p->durationSec, p->hopSec, cells);
    // 先和上限、块里剩下的字节比，再分配
    if (in.bad || p->rev == 0 || p->durationSec < 0.0 || p->hopSec < 0.0 || cells > kMaxCells ||
        in.left() < std::size_t{cells} * 4 + 4)
        return Use::Bad;
    p->min.resize(cells);
    p->max.resize(cells);
    for (auto& v : p->min)
        in(v);
    for (auto& v : p->max)
        in(v);
    in(events);
    if (events > kMaxEvents || in.left() < std::size_t{events} * kEventBytes)
        return Use::Bad;
    p->events.resize(events);
    for (auto& e : p->events)
        eventFields(in, e);
    const auto inRange = [](std::int16_t v) { return v >= -kEnvelopeLimit && v <= kEnvelopeLimit; };
    if (!std::all_of(p->min.begin(), p->min.end(), inRange) || !std::all_of(p->max.begin(), p->max.end(), inRange))
        return Use::Bad;
    s.evidence[step] = std::move(p);
    return done(in);
}

// 界面停的那一页：长度、名字，块尾多出来的字节不看。缺字节、长度不对、不是可打印的 ASCII
// 都只让页面为空（插件层回接通页），
// 其余照常读回：只为一页的位置丢掉结果不值；以后加的页面（这一版不认得的名字）也不该让旧版本整份不读、原样写回
Use readPage(In& in, SavedState& s)
{
    std::uint8_t n = 0;
    std::string page;
    if (in.left() >= 1)
        in(n);
    s.page = in.text(page, n) && pageFits(page) ? page : std::string{};
    return Use::Used;
}

Use readChunk(const std::array<char, 4>& id, In& in, SavedState& s)
{
    if (id == kPhrf)
        return readPhraseChunk(in, s);
    if (id == kSess)
    {
        std::uint32_t channels = 0;
        bool hasSpeech = false;
        double speech = 0.0;
        sessFields(in, s, channels, hasSpeech, speech);
        if (hasSpeech)
            s.context.speechLevelDbfsA = speech;
        s.channels = static_cast<int>(std::min(channels, kMaxChannels));
        // 采样率与声道数成对：都为 0 是没有测量条件（prepare 之前存的）；否则采样率在范围内、声道数 1 到 64。
        // 只有一半的读回来之后，宿主按同一个采样率 prepare 时不会补上声道数，每一步都测不成
        const bool none = s.sampleRate == 0.0 && channels == 0;
        const bool measured =
            s.sampleRate >= kMinRate && s.sampleRate <= kMaxRate && channels >= 1 && channels <= kMaxChannels;
        return none || measured ? done(in) : Use::Bad;
    }
    if (id == kDira)
    {
        s.direction.emplace();
        directionFields(in, *s.direction);
        return done(in);
    }
    if (id == kPage)
        return readPage(in, s);
    if (id != kStep && id != kRslt && id != kEvid)
        return Use::Unknown;
    std::uint8_t key = 0; // 这几块的第一个字节说的是哪一步、哪一项：缺了就是坏的
    if (in.left() < 1)
        return Use::Bad;
    in(key);
    return id == kStep ? readStep(in, s, key) : id == kRslt ? readResult(in, s, key) : readEvidence(in, s, key);
}

// 块的边界坏了、有一块是坏的：Blank；都好但有新版本追加的取值：Newer
state::Read decodeChunks(const std::uint8_t* p, std::size_t n, SavedState& s)
{
    bool newer = false;
    for (std::size_t at = 0, count = 0; at < n;)
    {
        if (n - at < 8 || ++count > kMaxChunks)
            return state::Read::Blank;
        StateChunk c;
        std::memcpy(c.id.data(), p + at, 4);
        std::uint32_t size = 0;
        In head(p + at + 4, 4);
        head(size);
        at += 8;
        if (size > n - at)
            return state::Read::Blank;
        In in(p + at, size);
        const Use use = readChunk(c.id, in, s);
        if (use == Use::Bad)
            return state::Read::Blank;
        newer = newer || use == Use::Newer;
        if (use == Use::Unknown)
        {
            c.data.assign(p + at, p + at + size);
            s.unknown.push_back(std::move(c));
        }
        at += size;
    }
    return newer ? state::Read::Newer : state::Read::Loaded;
}
} // namespace

namespace state
{
bool phraseRateFits(double rate)
{
    return std::isfinite(rate) && rate >= kMinRate && rate <= kMaxRate;
}

bool phraseTakeFits(const core::PhraseTake& t)
{
    const auto n = t.bandDb.size();
    return n >= 2 && n <= kMaxPhraseFrames && t.levelDb.size() == n && t.f0Semitones.size() == n &&
           t.active.size() == n && t.voiced.size() == n && t.clipped.size() == n && phraseHopFits(t.hopSec) &&
           std::isfinite(t.bandTopHz) && t.bandTopHz > 0.0 && std::isfinite(t.silenceEffectiveSec) &&
           t.silenceEffectiveSec >= 0.0 && t.wordTails.size() <= kMaxPhraseTails &&
           std::all_of(t.wordTails.begin(), t.wordTails.end(),
                       [n](const auto& tail) { return tail.first < n && std::isfinite(tail.second); });
}

std::vector<std::uint8_t> encode(const SavedState& s, Deflate deflate)
{
    const Bytes body = encodeChunks(s);
    Bytes packed;
    if (deflate != nullptr)
        packed = deflate(body.data(), body.size());
    const bool deflated = !packed.empty() && packed.size() < body.size();
    Out o;
    o.bytes.assign(kMagic.begin(), kMagic.end());
    o(kAbi, deflated ? kFlagDeflated : std::uint32_t{0}, static_cast<std::uint32_t>(body.size()));
    const Bytes& payload = deflated ? packed : body;
    o.bytes.insert(o.bytes.end(), payload.begin(), payload.end());
    return std::move(o.bytes);
}

Read decode(const std::uint8_t* data, std::size_t size, SavedState& out, Inflate inflate)
{
    out = SavedState{};
    if (data == nullptr || size < kHeaderBytes || std::memcmp(data, kMagic.data(), kMagic.size()) != 0)
        return Read::Blank;
    In head(data + 4, kHeaderBytes - 4);
    std::uint32_t abi = 0, flags = 0, rawSize = 0;
    head(abi, flags, rawSize);
    if (abi == 0)
        return Read::Blank;
    if (abi > kAbi || (flags & ~kFlagDeflated) != 0) // 不认识的标志位（比如别的压缩法）也只有新版本写得出来
        return Read::Newer;
    if (rawSize > kMaxBytes)
        return Read::Blank;
    const std::uint8_t* payload = data + kHeaderBytes;
    const std::size_t payloadSize = size - kHeaderBytes;
    Bytes inflated;
    if ((flags & kFlagDeflated) != 0)
    {
        if (inflate == nullptr || !inflate(payload, payloadSize, rawSize, inflated) || inflated.size() != rawSize)
            return Read::Blank;
        payload = inflated.data();
    }
    else if (payloadSize != rawSize)
        return Read::Blank;
    SavedState s;
    const Read r = decodeChunks(payload, rawSize, s);
    if (r == Read::Loaded)
        out = std::move(s);
    return r;
}
} // namespace state

StateKeeper::StateKeeper(state::Deflate deflate, state::Inflate inflate) : deflate_(deflate), inflate_(inflate) {}

std::vector<std::uint8_t> StateKeeper::save(const Session& session, core::MicType mic, const std::string& page)
{
    const std::lock_guard<std::mutex> lock(lock_);
    if (!newer_.empty())
        return newer_; // 绝不用这一版的数据盖掉新版本存的工程
    // 先读版本号再存：存的过程中状态又变了，下次版本号对不上会重算，不会把旧内容当新的
    const std::uint64_t version = session.version();
    if (cachedVersion_ != version || cachedMic_ != mic || cachedPage_ != page)
    {
        SavedState s = session.save();
        s.mic = mic;
        s.page = page;
        s.unknown = unknown_;
        cached_ = state::encode(s, deflate_);
        cachedVersion_ = version;
        cachedMic_ = mic;
        cachedPage_ = page;
    }
    return cached_;
}

StateKeeper::Loaded StateKeeper::load(Session& session, const std::uint8_t* data, std::size_t size)
{
    const std::lock_guard<std::mutex> lock(lock_);
    SavedState s;
    const state::Read r = state::decode(data, size, s, inflate_);
    newer_.clear();
    if (r == state::Read::Newer)
        newer_.assign(data, data + size);
    unknown_ = std::move(s.unknown);
    s.unknown.clear();
    cachedVersion_.reset();
    cached_.clear();
    session.restore(s); // 读不出时 s 是空白的一份
    return {s.mic, std::move(s.page)};
}
} // namespace miciri::session
