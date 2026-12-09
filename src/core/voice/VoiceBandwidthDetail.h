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

// 人声高出停顿的边缘（步骤 3c）、正常结论的否决、3a 人声落差确认与无停顿极端缺失判据的诊断读数，
// 只供测试与排查，不进入结果契约与桥快照。
struct EdgeDiagnostics
{
    // 步骤 3c：死带起点与最高有效段（30 段 1/3 倍频程下标，未找到死带时 deadStart = top + 1）、中频信噪比与截止估计
    bool edgeGate = false;
    bool edgeDetected = false;
    std::size_t deadStart = 0;
    std::size_t top = 0;
    double midSnrDb = std::numeric_limits<double>::quiet_NaN();
    double edgeFcHz = 0.0;
    // 步骤 7 否决：本应判正常时 16 kHz 起各有效段人声都不高出停顿
    bool okVetoed = false;
    // 步骤 3a 人声落差（截止下方减上方的人声段中位数），3a 没命中时为 NaN
    double pathDropDb = std::numeric_limits<double>::quiet_NaN();
    // 无停顿判据：两组高频人声段相对 200–1000 Hz 峰值的中位数
    double m58Db = std::numeric_limits<double>::quiet_NaN();
    double m1012Db = std::numeric_limits<double>::quiet_NaN();
    bool noPauseLacking = false;
};

struct BandwidthAnalysis
{
    VoiceBandwidth result;
    TopCutDiagnostics topCut;
    PauseGuardDiagnostics pauseGuard;
    EdgeDiagnostics edge;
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
                        double voicePower, double totalPower, double vshareMaxDb);
double interquartileRange(std::vector<double> values);
// 将频率（Hz）换算为 28 段 1/12 倍频程高段栅格（4–19 kHz）中最近频带的索引并夹紧到有效范围。
std::size_t topBandIndex(double hz);
BandwidthAnalysis analyseVoiceBandwidthWithDiag(const std::vector<double>& samples, double sampleRate,
                                                const VoiceBandwidthOptions& options = {});
} // namespace miciri::core::voice
