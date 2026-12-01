// SPDX-License-Identifier: GPL-3.0-or-later
//
// 方向：只回答“当前方向是不是最响”，不猜话筒型号。
// 每个方向唱一段：K 加权后 frame_ms 帧，每 hop_ms 一帧、互相重叠。活跃帧是落在
// 第 active_top_percentile 百分位帧电平 active_within_top_db 以内的帧，电平取活跃帧电平的中位数。
// 亮度（3–10 kHz 对 300–1000 Hz，只在活跃帧上算）只显示，不参与判断：
// 从背面进来的主要是房间声，亮度反而可能比正面高。
//
// 电平保护：这一步比的是四个方向的相对电平与亮度，增益没调好时比出来的差不可信。任一方向的录音削波、或真峰值高过
// 增益步的“太响”界线，说“削波了”；正面那一遍的活跃电平太低、或说话段和这一遍自己的安静段分不开，说“声音太小”。
// 两种情况都不比，结果是“不确定”加再测，原因写明；两种同时成立时先说削波，因为先调低增益才有意义。
//
// 判断：四个方向最响与最轻差不到 small_difference_db 说“差别不大”；当前方向就是最响的说“最响”；
// 别的方向比当前响 repeat_trigger_db 以上时要重测那一对，两次都成立才说“可能放反”；其余一律“不确定”。
#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <vector>

#include "result/Results.h"

namespace miciri::core
{
struct DirectionTake
{
    double levelDb = 0.0; // 活跃帧 K 加权电平的中位数（dBFS）
    double brightnessDb = 0.0;
    bool active = false; // 有活跃帧；没有时两个数都是 0
    double quietDb = 0.0; // 这一遍自己的安静段电平：全部帧电平的 quiet_percentile 百分位（dBFS）；active 为假时为 0
    bool overloaded = false; // 削波，或真峰值高过增益步“太响”的界线（直接用增益分析的判定）
};
DirectionTake measureDirectionTake(const std::vector<double>& samples, double sampleRate);

// 确认重测：把当前方向与那个更响的方向各再唱一次
struct DirectionRepeat
{
    double currentLevelDb = 0.0;
    double otherLevelDb = 0.0;
    bool overloaded = false; // 这两遍里有一遍削波或真峰值过高
};

enum class DirectionLevelIssue : std::uint8_t
{
    None,
    Clipped,
    TooQuiet,
};
// currentIndex 在 0 到 3 之内、四遍都有活跃帧时才有意义。repeatOverloaded 是确认重测的那两遍有没有削波。
DirectionLevelIssue checkDirectionLevels(const std::array<DirectionTake, 4>& takes, int currentIndex,
                                         bool repeatOverloaded = false);

struct DirectionAnalysis
{
    DirectionResult result;
    bool needsRepeat = false; // 还要重测当前方向与 repeatIndex 这一对
    int repeatIndex = -1; // 最响的别的方向
    double confirmedAdvantageDb = 0.0; // 两次里较小的那个优势；没确认过时为 0
};
// takes 按方向编号排列（0 到 3），currentIndex 是用户当前的方向（越界时“不确定”加再测）。
// repeat 在 needsRepeat 之后由重测给出。
DirectionAnalysis decideDirection(const std::array<DirectionTake, 4>& takes, int currentIndex,
                                  const std::optional<DirectionRepeat>& repeat = std::nullopt);
} // namespace miciri::core
