// SPDX-License-Identifier: GPL-3.0-or-later
//
// 人声三项：喷麦、齿音（含有效带宽）、口水音。都分析一整段已经录完的测试（字表或自然朗读），
// 不是逐块流式：起音、LPC 残差与局部尺度都要看前后文。采样率高于各自的分析上限时先整数倍抽取。
// 阈值全部来自 thresholds.json 的 plosive、sibilance、click 三组。
//
// 喷麦：按宽带起音切出音节，量起音段低频峰值比同音节元音稳态的低频电平高多少（同音节瞬态比）。
//       一遍字表取所有音节里最大的那个，不取中位数：不喷的字（t、k 开头）会把中位数稀释掉。
//       起音后面的元音稳态要明显高出底噪才算音节：只有低频闷响、后面只剩底噪的起音不算。
//       按最重的一下分三档（经验值的线），另数超过两条线的音节；实录里没有一个阈值能同时分开两个人的近与远，
//       档位只是起始判断。最重的那一下另给起音峰值窗口里的宽带样本峰值（dBFS），画在电平管上。
//       低基频时灵敏度下降的标记（lowSensitivity）要等低基频的界有实录依据，现在不设。
// 齿音：按谱重心、平坦度与高频能量找擦音段，量 3-6 kHz 与 6-12 kHz 减去底噪后的绝对电平（dBFS），
//       电平只供同一增益下两次测试之间的 A/B 比较；按 6-12 kHz 对紧随其后元音的比值分三档（经验值的线），
//       比值受近讲效应影响、挪远时反而可能变大，所以不作距离证据。比不了时不分档。
//       最响的一次擦音另给 3 kHz 高通之后的样本峰值（dBFS），画在电平管上。
// 有效带宽：从 bandwidth_search_from_hz 起每 bandwidth_step_hz 一个频点，说话高出底噪 bandwidth_over_noise_db 的
//       最高频点；连续 bandwidth_stop_points
//       个频点不满足才停。底噪是带内帧功率的低百分位（bandwidth_noise_percentile）。
//       不按能量占比算：人声能量大多在低频，按占比会误关高频项。
// 口水音：LPC 残差里超过局部尺度很多倍的尖峰；之后高频持续的（擦音）、之后低频和元音一起上来的（爆破）
//       和高频背景本来就响的（齿音起头、送气）都不算。按每分钟次数分三档（经验值的线），不作距离证据。
//
// 三项的 severity：light、moderate、heavy 就是“优秀、一般、较差”（见 result/Results.h）；都不进“最该改”。
#pragma once

#include <optional>
#include <vector>

#include "result/Results.h"

namespace miciri::core
{
// ---- 喷麦 ----
struct PlosiveEvent
{
    double startSec = 0.0;
    double endSec = 0.0;
    double ratioDb = 0.0; // 起音段低频峰值相对同音节元音稳态的低频电平
    double peakDbfs = 0.0; // 同一个起音峰值窗口（peak_window_ms 覆盖的各帧）里不滤波的样本峰值
};
std::vector<PlosiveEvent> plosiveEvents(const std::vector<double>& samples, double sampleRate);
PlosiveResult analysePlosive(const std::vector<double>& samples, double sampleRate);

// ---- 齿音与有效带宽 ----
struct SibilantEvent
{
    double startSec = 0.0;
    double endSec = 0.0;
    double midHighDb = 0.0; // 3-6 kHz，减底噪后的均方电平，dBFS
    double highDb = 0.0; // 6-12 kHz
    // 6-12 kHz 对紧随其后的元音：擦音结束后 vowel_gap_ms 到 vowel_window_ms 之间，谱重心低于 vowel_centroid_max_hz、
    // 且离窗内最响一帧不超过 vowel_within_db 的帧，取最响的 vowel_loudest_frac（至少 vowel_kept_min_ms）的
    // 200-4000 Hz 平均功率。帧不够时没有元音参考，hasVowel 为 false
    bool hasVowel = false;
    double highOverVowelDb = 0.0;
    // mid_high_band_hz 下沿的高通（peak_filter_order 阶）之后，这个擦音各帧覆盖的样本里的峰值，dBFS
    double peakDbfs = 0.0;
};
std::vector<SibilantEvent> sibilantEvents(const std::vector<double>& samples, double sampleRate);
// 从搜索起点就没有高出底噪时为 0（没有可报的带宽）
double effectiveBandwidthHz(const std::vector<double>& samples, double sampleRate);
SibilanceResult analyseSibilance(const std::vector<double>& samples, double sampleRate);

// ---- 口水音 ----
// 每个残差尖峰都留下，规则在 summariseClicks 里套：这样能对同一次扫描比较不同的残差倍数。
struct ClickCandidate
{
    double timeSec = 0.0; // 尖峰的位置：组内高通信号绝对值最大的样本
    double residualMultiple = 0.0; // 这一组超限样本里残差绝对值 ÷ 局部残差尺度的最大值
    double peakDbfs = 0.0; // 尖峰附近高通后的峰值
    double relSpeechDb = 0.0; // peakDbfs 相对本人语音
    double contextRelDb = 0.0; // 尖峰前后的高频背景，相对本人语音
    bool fricative = false; // 之后高频保持：擦音
    bool plosive = false; // 之后低频与元音同时上来：爆破音
};
struct ClickScan
{
    std::vector<ClickCandidate> candidates;
    double seconds = 0.0;
    // 本人语音（200-4000 Hz 活跃帧）的均方电平。只有底噪（响的帧比安静的帧高不出 speech_over_floor_db）
    // 或数字静音时为空：没有语音可作参照，结果要求再测
    std::optional<double> speechDb;
};
ClickScan scanClicks(const std::vector<double>& samples, double sampleRate);
ClickResult summariseClicks(const ClickScan& scan, double residualMultiple);
ClickResult analyseClicks(const std::vector<double>& samples, double sampleRate);
} // namespace miciri::core
