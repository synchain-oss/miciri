// SPDX-License-Identifier: GPL-3.0-or-later
//
// 房间 T20 与位置 D/R，都由拍手算。两者共用 ClapCapture：逐块喂样本，finish 时找拍手、逐下逐频带分析。
//
// T20：每一下在 500、1k、2k、4k 四个倍频带里各自判断。带通后的能量减去拍手前的噪声，Schroeder 反向积分，
// 衰减降到“噪声加余量”时截断，在 -5..-25 dB 段线性拟合。一下一个频带有效要同时满足：峰噪比够、拟合 R² 够、
// 没有门限。门限只在同一频带内判（尾部出现严格数字零；或频带仍比噪声高 gate_margin_db 时，扣掉拟合斜率
// 预期的自然衰减后 gate_tail_drop_ms 内又降了 gate_tail_drop_db），只作废那一下的那个频带。
// 重复性：每个频带去掉偏离中位数超过 repeat_outlier_frac 的几下，剩下不少于 repeat_min_kept 下才给值，
// 取剩下的中位数。主指标 Tmid 是 500 与 1k 的平均，两个频带都要有值。直达声削波不影响 T20。
//
// D/R：1–4 kHz 带，直达窗内的能量比上其后到截断点的能量，两者都减去噪声。只用没削波的几下，取中位数；
// 尾部高出噪声不到 tail_snr_min_db 时这一下只算下限。按 direct_ratio 的两条经验值线分三档（只有下限、且低于优秀的线时
// 不分档），也给重测位置后的前后对比用。
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <vector>

#include "result/Results.h"
#include "room/Claps.h"

namespace miciri::core
{
// 一下拍手在一个频带里的情况：ClapBandStatus，取值见 result/Enums.h（进桥名表，在那里定义）

struct ClapBand
{
    double t20Sec = 0.0; // 拟合不出时为 0
    double pnrDb = 0.0;
    double r2 = 0.0;
    ClapBandStatus status = ClapBandStatus::ShortDecay;
};
struct ReverbClap
{
    double timeSec = 0.0;
    double peakDbfs = 0.0;
    bool clipped = false;
    std::array<ClapBand, 4> bands{};
};
struct ReverbAnalysis
{
    ReverbResult result;
    std::vector<ReverbClap> claps; // 逐下的明细，给拍手逐下反馈用
};

struct DirectRatioClap
{
    double timeSec = 0.0;
    double peakDbfs = 0.0;
    bool clipped = false;
    bool usable = false; // 噪声参考齐全且直达能量为正
    double drDb = 0.0;
    double tailSnrDb = 0.0;
    bool lowerBound = false;
};
struct DirectRatioAnalysis
{
    DirectRatioResult result;
    std::vector<DirectRatioClap> claps;
};

class ClapAnalyser
{
public:
    // speechLevelDbfsA：增益步说话的 A 加权活跃电平。给了它，找拍手多一条固定的线：说话电平加 clap.voice_rel_db。
    // 真拍手（1 米处用力拍、唱歌位置轻拍）都在这条线以上，点鼠标、走动这类小声音在它以下；不给时（没有增益结果）
    // 只按最响一下与绝对下限找
    explicit ClapAnalyser(double sampleRate, std::optional<double> speechLevelDbfsA = std::nullopt);
    void push(const double* samples, std::size_t count) { capture_.push(samples, count); }
    double rate() const { return capture_.rate(); }
    // 到目前为止收到的音频里的拍手（按时间先后）
    std::vector<ClapEvent> findClaps() const { return capture_.findClaps(voiceBarDbfs_); }
    // 只往后接：shown（已经显示的几下，按先后）原样在前，后面接上整段重新找到的、比 shown 最后一下晚过半个
    // clap.min_gap_s 的几下（findClaps 抹掉的就是前后各半个）；合计不超过 clap.max_count，和 findClaps 一样
    std::vector<ClapEvent> findClapsAfter(const std::vector<ClapEvent>& shown) const;
    ReverbAnalysis finishReverb() const { return finishReverb(findClaps(), {}); }
    DirectRatioAnalysis finishDirectRatio() const { return finishDirectRatio(findClaps(), {}); }
    // 只分析给定的几下（按时间先后，来自 findClaps）。实时显示时已经显示的几下要原样留着：它们排在 events 最前面，
    // 分析由 shown 给出（之前那次分析的结果），不再重算，显示的判定和汇总用的是同一份。
    // shown[i] 必须是 events[i] 的分析；时刻对不上的那一下（以及 shown 比 events 多出的部分）不沿用，按 events 重算
    ReverbAnalysis finishReverb(const std::vector<ClapEvent>& events, const std::vector<ReverbClap>& shown) const;
    DirectRatioAnalysis finishDirectRatio(const std::vector<ClapEvent>& events,
                                          const std::vector<DirectRatioClap>& shown) const;

private:
    ClapCapture capture_;
    std::optional<double> voiceBarDbfs_;
};
ReverbAnalysis analyseReverb(const std::vector<double>& samples, double sampleRate);
DirectRatioAnalysis analyseDirectRatio(const std::vector<double>& samples, double sampleRate);
// D/R 的档位（direct_ratio.moderate_below_db、heavy_below_db）：只有下限时，下限达到优秀的线才算优秀，低于它不分档
DirectRatioVerdict gradeDirectRatio(const DirectRatioMeasures& m);
} // namespace miciri::core
