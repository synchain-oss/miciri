// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <cstddef>
#include <limits>
#include <vector>

#include "voice/VoiceBandwidth.h"

namespace miciri::core::voice
{
// 1/12 倍频程上端截止检测的诊断读数，供命令行工具排查步骤 3b 与步骤 6。
struct TopCutDiagnostics
{
    bool aa16Flag = false;
    bool triggered = false;
    double noiseCutoffHz = 0.0;
    double noiseConfirmSpeechTopRelDb = std::numeric_limits<double>::quiet_NaN();
    double noiseConfirmSpeechTopDropDb = std::numeric_limits<double>::quiet_NaN();
    double noiseConfirmTopSnrDb = std::numeric_limits<double>::quiet_NaN();
    double leftSnrDb = std::numeric_limits<double>::quiet_NaN();
    double headroomDb = std::numeric_limits<double>::quiet_NaN();
    double slopeDiffDbOct = std::numeric_limits<double>::quiet_NaN();
    double rightSlopeDbOct = std::numeric_limits<double>::quiet_NaN();
    double attBotDb = std::numeric_limits<double>::quiet_NaN();
    double att16kDb = std::numeric_limits<double>::quiet_NaN();
    double botRelDb = std::numeric_limits<double>::quiet_NaN();
    double hingeHz = 0.0;
    double topCutHz = 0.0;
};

// 停顿防护的诊断读数，供命令行工具排查洁净安静段是否可靠，不进入结果契约与桥快照。
struct PauseGuardDiagnostics
{
    bool passed = false;
    int cleanFrames = 0;
    int minFrames = 0;
    double maxRunMs = 0.0;
    double wdbStdDb = std::numeric_limits<double>::quiet_NaN();
    double bandIqrDb = std::numeric_limits<double>::quiet_NaN();
    double vshare4kDb = std::numeric_limits<double>::quiet_NaN();
    double wideCleanDb = std::numeric_limits<double>::quiet_NaN();
};

struct BandwidthAnalysis
{
    VoiceBandwidth result;
    TopCutDiagnostics topCut;
    PauseGuardDiagnostics pauseGuard;
};

// 频带两端按 bin 覆盖比例积分。擦音段按首末真帧之间的长度计数。
double integrateBand(const std::vector<double>& density, double binHz, double loHz, double hiHz);
int countSibilantFrames(const std::vector<bool>& on, std::size_t minFrames, std::size_t gapFrames);
// 扫描候选安静帧掩码，合并长度不超过 maxGapFrames 的断口，只保留长度达到 minFrames 的连续段（含桥接的断口帧）。
struct CleanRunResult
{
    std::vector<bool> mask;
    std::size_t cleanFrames = 0;
    std::size_t maxRunFrames = 0;
};
CleanRunResult findCleanRuns(const std::vector<bool>& cand, std::size_t minFrames, std::size_t maxGapFrames);
bool hasNonFiniteSamples(const std::vector<double>& samples);
CleanRunResult findBandwidthCleanRuns(const std::vector<double>& wideDb, std::size_t minFrames);
void evaluatePauseGuard(PauseGuardDiagnostics& pg, const std::vector<double>& wideDb, std::vector<double> bandIqrs,
                        double voicePower, double totalPower);
double interquartileRange(std::vector<double> values);
// 将频率（Hz）换算为 28 段 1/12 倍频程高段栅格（4–19 kHz）中最近频带的索引并夹紧到有效范围。
std::size_t topBandIndex(double hz);
BandwidthAnalysis analyseVoiceBandwidthWithDiag(const std::vector<double>& samples, double sampleRate);
} // namespace miciri::core::voice
