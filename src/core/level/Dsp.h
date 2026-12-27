// SPDX-License-Identifier: GPL-3.0-or-later
//
// 分析共用的基本件：dB 换算、百分位、二阶节级联（A 加权与 K 加权共用）、整数倍抽取、真峰值插值、FFT 功率谱。
// 不依赖 JUCE，double 精度，没有全局状态。
#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <vector>

#include "config/Thresholds.h"

namespace miciri::core::dsp
{
inline constexpr double kPi = 3.14159265358979323846264338327950288;
// 取对数前的功率下限：静音落在 -300 dB，而不是 -inf（-inf 会污染 JSON 与 golden）
inline constexpr double kPowerFloor = 1e-30;

// NaN 与 Inf 不能让分析状态失效：进入滤波器和累加器之前一律当作 0
inline double finiteOrZero(double x)
{
    return std::isfinite(x) ? x : 0.0;
}
// 找“全零”的地方用（无信号、单个声道没声音、设备降噪的零段、底噪跳过的零帧）：先按上面处理，
// 幅度不超过 no_signal.silent_amplitude 的样本也当作 0。前面的插件旁通之后可能留下约 -200 dBFS 的残留，
// 它不是 0，但也不可能来自声卡（24 位的一格约 -138 dBFS）。只用来判断有没有声音，不用来算电平。
inline double audibleOrZero(double x)
{
    x = finiteOrZero(x);
    return std::fabs(x) > thr::no_signal::silent_amplitude ? x : 0.0;
}

double powerToDb(double power); // 10 log10，下限 -300
double amplitudeToDb(double amplitude); // 20 log10，下限 -300
double dbToPower(double db);

// 百分位（0 到 100），相邻两个次序统计量之间线性插值，和 numpy 的默认一致。空输入返回 0。
double percentile(std::vector<double> values, double pct);
double median(std::vector<double> values);

// 定长帧的均方，只留有声音的帧：一帧里的样本全都听不见（见 audibleOrZero）就跳过。留下的帧按原样本算。
std::vector<double> audibleFrames(const std::vector<double>& x, std::size_t frameLength);
// 连续听不见的样本至少有设备处理认一段零的长度（device_processing.zero_run_ms）时，整段清成 0，其余样本原样不动。
// 后面按“数字静音”跳过零帧的分析靠它：门限关上的一段里留着前级插件的残留时，不会把残留当成底噪。
std::vector<double> clearSilentRuns(std::vector<double> x, double sampleRate);

// 互相重叠的帧均方：帧长 parts × hop 个样本，每 hop 个样本一帧（parts 为 1 时不重叠）。
// 先求每 hop 个样本的平方和，每帧再把相邻 parts 个加起来：每帧都从头加，不靠滑动相减，长输入也没有累积误差。
// 帧数为 长度 / hop - parts + 1，不够一帧时为空。
std::vector<double> overlappedMeanSquares(const std::vector<double>& x, std::size_t hop, std::size_t parts);
// 上面的第二步：hopSums 是每 hop 个样本的平方和，每帧把相邻 parts 个加起来再除以帧长。
// 边处理边求平方和的调用方用它，不必先存整段信号。
std::vector<double> overlappedMeans(const std::vector<double>& hopSums, std::size_t hop, std::size_t parts);

// 滑动窗口的中心值。窗口 [k·step, k·step + length)，k = 0, 1, …，直到窗口越过末尾；v 短于一个窗口时为空。
// trim 为 0 时取中位数，与 median 的值相同（偶数个时取中间两个的平均）；
// 否则把窗口排序后两端各去掉 trim 的比例，取剩下的平均（去掉之后不剩时取中位数）。
// 窗口滑动时只换掉 step 个值：移出与移入的各自排序后，和有序窗口线性归并，不必每个窗口重新排序；
// step 不小于 length 时窗口不重叠，逐个排序。v 不能含 NaN。
std::vector<double> slidingCentres(const std::vector<double>& v, std::size_t length, std::size_t step, double trim);

// 定长帧的均方值：逐样本累加，帧满了就记一项。累加顺序只取决于样本顺序，所以与分块方式无关。
class FrameMeanSquare
{
public:
    explicit FrameMeanSquare(std::size_t frameLength) : length_(frameLength == 0 ? 1 : frameLength) {}
    void add(double sample)
    {
        sum_ += sample * sample;
        if (++count_ == length_)
        {
            frames_.push_back(sum_ / static_cast<double>(length_));
            sum_ = 0.0;
            count_ = 0;
        }
    }
    const std::vector<double>& frames() const { return frames_; }

private:
    std::size_t length_;
    std::size_t count_ = 0;
    double sum_ = 0.0;
    std::vector<double> frames_;
};

// 二阶节，直接 II 转置型，a0 已归一化为 1。
struct Biquad
{
    double b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0;
};

class BiquadCascade
{
public:
    BiquadCascade() = default;
    explicit BiquadCascade(std::vector<Biquad> stages);
    double process(double x);
    void reset();
    // 解析的幅频响应（dB）：给测试对照标准表用，不走样本
    double magnitudeDb(double hz, double sampleRate) const;
    // 整体乘一个线性增益（并入第一节的分子）
    void scale(double gain);
    const std::vector<Biquad>& stages() const { return stages_; }

private:
    std::vector<Biquad> stages_;
    std::vector<std::array<double, 2>> state_;
};

// A 加权（IEC 61672 的零极点），1 kHz 处归一为 0 dB。低端三个转折点用预畸变的双线性变换，
// 高端的 12.19 kHz 双极点用匹配幅度的二阶节：纯双线性在 10 kHz 差 1.2 到 1.5 dB，这里在所有采样率上不超过 0.05 dB。
BiquadCascade makeAWeighting(double sampleRate);

// 抽取倍数：使 sampleRate / 倍数 不超过 maxRate 的最小整数。
int decimationFactor(double sampleRate, double maxRate);

// 整数倍抽取：窗函数 sinc 低通加每 factor 个取一个。带状态，所以任意分块得到同一个输出序列。
// 输出相对输入有固定的群延迟，开头有一小段滤波器起振。
class Decimator
{
public:
    explicit Decimator(int factor);
    int factor() const { return factor_; }
    std::size_t delaySamples() const { return kernel_.size() / 2; } // 以输入采样计。
    void push(const double* samples, std::size_t count, std::vector<double>& out);

private:
    int factor_;
    std::vector<double> kernel_;
    std::vector<double> buffer_;
    long long base_; // buffer_[0] 对应的输入序号
    long long nextOutput_ = 0;
    long long total_ = 0;
};

// 分析入口：样本先清理（NaN、Inf 当 0），再抽取到不超过 maxRate 的分析采样率（≤ maxRate 的采样率原样通过）。
class AnalysisInput
{
public:
    AnalysisInput(double sampleRate, double maxRate)
        : decimator_(decimationFactor(sampleRate, maxRate)), rate_(sampleRate / decimator_.factor())
    {
    }
    double rate() const { return rate_; }
    void push(const double* samples, std::size_t count, std::vector<double>& out)
    {
        clean_.resize(count);
        for (std::size_t i = 0; i < count; ++i)
            clean_[i] = finiteOrZero(samples[i]);
        decimator_.push(clean_.data(), count, out);
    }

private:
    Decimator decimator_;
    double rate_;
    std::vector<double> clean_;
};

// 真峰值（线性幅度）：窗函数 sinc 插值 factor 倍后取最大绝对值；factor 小于 2 时就是样本峰值。
// 两端各留出插值核的一半长度不插值（零延拓会在边缘制造假的过冲），那一段只看样本值。
double truePeak(const double* samples, std::size_t count, int factor);

// 流式真峰值：与 truePeak 用同一个插值核，按块喂入，历史跨块保留，实时线程可用。
// prepare 里算好系数（不在实时线程调用）；之后 push 不分配、不加锁、不抛异常，NaN 与 Inf 当 0 进入历史。
// push 返回这一块里插值点的最大绝对值，样本自己的峰值不计，由调用方与样本峰值取大。
// 历史没攒满一个插值窗口之前不输出：零延拓会在起点制造假的过冲（和 truePeak 留出两端同理）。
// 同一段信号不论怎么分块，与样本峰值取大后的结果都与 truePeak 一致（只差浮点舍入）。
class StreamingTruePeak
{
public:
    static constexpr int kTaps = 20; // 插值核单边长度的两倍，与 truePeak 的核一致
    static constexpr int kMaxFactor = 4; // 插值倍数上限；更大的倍数按它算

    // factor 小于 2 时 push 恒返回 0（只剩样本峰值）。会清空历史。
    void prepare(int factor) noexcept;
    void reset() noexcept;

    template<class Sample>
    double push(const Sample* samples, int count) noexcept
    {
        double peak = 0.0;
        if (phases_ == 0)
            return peak;
        for (int i = 0; i < count; ++i)
        {
            pos_ = pos_ == 0 ? kTaps - 1 : pos_ - 1;
            const double x = finiteOrZero(static_cast<double>(samples[i]));
            ring_[pos_] = x;
            ring_[pos_ + kTaps] = x; // 复制一份，让最近的 kTaps 个样本在内存里连续
            if (filled_ < kTaps && ++filled_ < kTaps)
                continue;
            for (int p = 0; p < phases_; ++p)
            {
                double y = 0.0;
                for (int t = 0; t < kTaps; ++t)
                    y += coef_[p][t] * ring_[pos_ + t]; // ring_[pos_ + t] 是 t 个样本之前的值
                peak = std::max(peak, std::fabs(y));
            }
        }
        return peak;
    }

private:
    int phases_ = 0; // 插值点数：倍数减 1
    int pos_ = 0;
    int filled_ = 0;
    std::array<std::array<double, kTaps>, kMaxFactor - 1> coef_{};
    std::array<double, 2 * kTaps> ring_{};
};

// 实数序列的功率谱 |X[k]|²，k = 0 到 n/2，不加窗不缩放。
void powerSpectrum(const double* samples, std::size_t count, std::vector<double>& out);
} // namespace miciri::core::dsp
