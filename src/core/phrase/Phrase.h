// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <utility>
#include <vector>

#include "config/Thresholds.h"

namespace miciri::core
{
inline constexpr std::size_t kPhraseBands = static_cast<std::size_t>(thr::phrase::band_count);

// 只含数值特征。不能还原成原来的录音，但能看出大致的频谱随时间的变化。
struct PhraseTake
{
    double hopSec = 0.0;
    std::vector<std::array<double, kPhraseBands>> bandDb;
    std::vector<double> levelDb;
    std::vector<std::uint8_t> voiced;
    std::vector<std::uint8_t> clipped;
    double f0MedianSemitones = std::numeric_limits<double>::quiet_NaN();
    double silenceLevelDb = std::numeric_limits<double>::quiet_NaN();
    double bandTopHz = thr::phrase::band_max_hz;
    // 键是裁剪后的最后活跃帧，下标可用于对齐。值是词尾后与词尾前的 K 能量比（dB）。
    std::vector<std::pair<std::size_t, double>> wordTails;
    std::vector<std::uint8_t> active; // 分析时确定，涵盖无基频的活跃帧。
    std::vector<double> f0Semitones; // 逐帧基频，缺测为 NaN。
    double silenceEffectiveSec = 0.0;
    double silenceIqrDb = std::numeric_limits<double>::quiet_NaN();
};

PhraseTake analysePhraseTake(const std::vector<double>& silence, const std::vector<double>& speech, double sampleRate);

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
    double silenceDb = std::numeric_limits<double>::quiet_NaN();
    double lowDb = std::numeric_limits<double>::quiet_NaN();
    double highDb = std::numeric_limits<double>::quiet_NaN();
    double alphaDb = std::numeric_limits<double>::quiet_NaN();
    double f0Semitones = std::numeric_limits<double>::quiet_NaN();
    double roomDb = std::numeric_limits<double>::quiet_NaN();
    double rate = std::numeric_limits<double>::quiet_NaN();
    // 差值两边的安静段都够长且平稳时为 true。电平差可独立于此标志读出。
    bool silenceReliable = false;
};

PhraseMeasures comparePhrase(const PhraseTake& reference, const PhraseTake& take, const PhraseAlignment& alignment);

enum class PhraseState
{
    Unknown,
    Rejected,
    Consistent,
    Different
};
enum class PhraseHint
{
    None,
    GainChanged,
    Closer,
    Farther
};
enum class PhraseUnknownReason
{
    None,
    InsufficientPoints,
    MissingMeasures
};

struct PhraseCheck
{
    PhraseState state = PhraseState::Unknown;
    PhraseMeasures delta;
    PhraseMeasures limit; // 基频、房间和语速仅供观察，容差为 NaN。
    PhraseHint hint = PhraseHint::None;
    double gainDb = std::numeric_limits<double>::quiet_NaN();
    PhraseUnknownReason unknownReason = PhraseUnknownReason::InsufficientPoints;
};

PhraseCheck checkPhrase(const PhraseTake& referenceA, const PhraseTake& referenceB, const PhraseTake& take);
} // namespace miciri::core
