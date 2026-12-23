// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <utility>
#include <vector>

#include "config/Thresholds.h"
#include "result/Enums.h"

namespace miciri::core
{
inline constexpr std::size_t kPhraseBands = static_cast<std::size_t>(thr::phrase::band_count);

// 参考句特征不是音频，不能原样还原录音；但它按每 10 毫秒记下了大致的频谱和音高，
// 用专门的工具有可能合成出听感相近的声音。删除参考或删除工程即清除。
struct PhraseTake
{
    double hopSec = 0.0;
    std::vector<std::array<double, kPhraseBands>> bandDb;
    std::vector<double> levelDb;
    std::vector<std::uint8_t> voiced;
    std::vector<std::uint8_t> clipped;
    double f0MedianSemitones = std::numeric_limits<double>::quiet_NaN();
    // 去掉安静段后不再写入以下三项，保留为默认 NaN/0 以兼容已保存工程里的旧参考。
    double silenceLevelDb = std::numeric_limits<double>::quiet_NaN();
    double bandTopHz = thr::phrase::band_max_hz;
    // 键是裁剪后的最后活跃帧，下标可用于对齐。值是词尾后与词尾前的 K 能量比（dB）。
    std::vector<std::pair<std::size_t, double>> wordTails;
    std::vector<std::uint8_t> active; // 分析时确定，涵盖无基频的活跃帧。
    std::vector<double> f0Semitones; // 逐帧基频，缺测为 NaN。
    double silenceEffectiveSec = 0.0;
    double silenceIqrDb = std::numeric_limits<double>::quiet_NaN();
};

PhraseTake analysePhraseTake(const std::vector<double>& speech, double sampleRate);

enum class PhraseMatch
{
    InsufficientPoints,
    Mismatch,
    Match
};

struct PhraseAlignment
{
    std::vector<std::pair<std::size_t, std::size_t>> path;
    double cost = std::numeric_limits<double>::quiet_NaN();
    std::size_t cleanPoints = 0;
    bool sameSentence = false;
    // InsufficientPoints 对应 PhraseState::Unknown，Mismatch 对应 PhraseState::Rejected。
    // Match 表示通过对齐，由各项差值与容差决定后续 PhraseState。
    PhraseMatch match = PhraseMatch::InsufficientPoints;
};

PhraseAlignment alignPhrase(const PhraseTake& reference, const PhraseTake& take);

struct PhraseMeasures
{
    double levelDb = std::numeric_limits<double>::quiet_NaN();
    double lowDb = std::numeric_limits<double>::quiet_NaN();
    double highDb = std::numeric_limits<double>::quiet_NaN();
    double alphaDb = std::numeric_limits<double>::quiet_NaN();
    double f0Semitones = std::numeric_limits<double>::quiet_NaN();
    double roomDb = std::numeric_limits<double>::quiet_NaN();
    double rate = std::numeric_limits<double>::quiet_NaN();
};

PhraseMeasures comparePhrase(const PhraseTake& reference, const PhraseTake& take, const PhraseAlignment& alignment);

using PhraseChecks = std::uint8_t;

constexpr PhraseChecks phraseCheckBit(PhraseCheckItem item)
{
    return static_cast<PhraseChecks>(1u << static_cast<unsigned>(item));
}

inline constexpr PhraseChecks kAllPhraseChecks = (1u << kPhraseCheckItemNames.size()) - 1u;
// 两套预设，网页的 PHRASE_PRESETS 与它们逐项相同。说话也是新工程的默认勾选。
inline constexpr PhraseChecks kSpeechPhraseChecks = kAllPhraseChecks;
inline constexpr PhraseChecks kSingingPhraseChecks =
    phraseCheckBit(PhraseCheckItem::Distance) | phraseCheckBit(PhraseCheckItem::High);

constexpr bool validPhraseChecks(PhraseChecks checks)
{
    return checks != 0 && (checks & kAllPhraseChecks) == checks;
}

struct PhraseCheck
{
    PhraseState state = PhraseState::Unknown;
    PhraseMeasures delta;
    PhraseMeasures limit; // 房间无容差；语速容差用 log2 比值。
    PhraseHint hint = PhraseHint::None;
    PhraseUnknownReason unknownReason = PhraseUnknownReason::InsufficientPoints;
    PhraseCheckStatuses statuses{};
};

PhraseMeasures phraseLimits(const PhraseMeasures& referenceDelta);
double phraseDistanceLevelLimit(double levelLimitDb);
PhraseCheck judgePhrase(PhraseCheck measured, PhraseChecks checks);
PhraseCheck checkPhrase(const PhraseTake& referenceA, const PhraseTake& referenceB, const PhraseTake& take,
                        PhraseChecks checks = kSpeechPhraseChecks);
} // namespace miciri::core
