// SPDX-License-Identifier: GPL-3.0-or-later
#include <algorithm>
#include <cmath>

#include "config/Thresholds.h"
#include "level/Dsp.h"
#include "level/Level.h"

namespace miciri::core
{
void ZeroWatch::push(const double* samples, std::size_t frames) noexcept
{
    for (std::size_t i = 0; !heard_ && i < frames; ++i)
    {
        const double x = dsp::audibleOrZero(samples[i]);
        if (frames_ == 0 && i == 0)
            first_ = x;
        else
            heard_ = std::fabs(x - first_) > thr::no_signal::silent_amplitude;
    }
    frames_ += frames;
}

std::optional<NoSignalResult> ZeroWatch::verdict(double fs, const NoSignalContext& ctx) const
{
    if (heard_ || static_cast<double>(frames_) < thr::no_signal::strict_zero_window_s * fs)
        return std::nullopt;
    // 和 analyseNoSignal 对整段常数的读数一致：全零时零段是整段；直流没有零段，帧电平就是常数的功率
    NoSignalResult result;
    result.measures.zeroSeconds = first_ == 0.0 ? static_cast<double>(frames_) / fs : 0.0;
    result.measures.maxFrameDbfs = result.measures.p10FrameDbfs = dsp::powerToDb(first_ * first_);
    result.verdict.state = ctx.signalSeenBefore ? SignalState::AllZeroAfterSignal : SignalState::AllZeroFromStart;
    return result;
}

namespace
{
std::size_t framesPerLevel(double sampleRate)
{
    return static_cast<std::size_t>(std::llround(thr::no_signal::frame_ms * 1e-3 * sampleRate));
}

double loudestOf(const std::vector<double>& levels)
{
    return levels.empty() ? dsp::powerToDb(0.0) : *std::max_element(levels.begin(), levels.end());
}

// 每帧去掉直流之后的电平，帧的划分与跳过静音帧都和 dsp::audibleFrames 一样。平均值只取有声音的样本，也只从它们身上减，
// 听不见的样本按 0 计：监听开关、掉样时一帧里静音和偏移的跳变不算声音，孤零零的一个样本也不算。
// 监听带几毫秒淡入时那一帧减不干净，会读得偏高
std::vector<double> levelsWithoutDc(const std::vector<double>& samples, std::size_t frameLength)
{
    std::vector<double> levels;
    for (std::size_t begin = 0; frameLength > 0 && samples.size() - begin >= frameLength; begin += frameLength)
    {
        double sum = 0.0;
        std::size_t count = 0;
        for (std::size_t i = begin; i < begin + frameLength; ++i)
            if (const double x = dsp::audibleOrZero(samples[i]); x != 0.0)
            {
                sum += x;
                ++count;
            }
        if (count == 0)
            continue;
        const double mean = sum / static_cast<double>(count);
        double squares = 0.0;
        for (std::size_t i = begin; i < begin + frameLength; ++i)
            if (const double x = dsp::audibleOrZero(samples[i]); x != 0.0)
                squares += (x - mean) * (x - mean);
        levels.push_back(dsp::powerToDb(squares / static_cast<double>(frameLength)));
    }
    return levels;
}
} // namespace

double loudestFrameDbfs(const std::vector<double>& samples, double sampleRate)
{
    return loudestOf(levelsWithoutDc(samples, framesPerLevel(sampleRate)));
}

NoSignalResult analyseNoSignal(const std::vector<double>& input, double sampleRate, const NoSignalContext& ctx)
{
    NoSignalResult result;
    const std::size_t n = input.size();
    const auto frameLength = framesPerLevel(sampleRate);
    if (frameLength == 0 || n < frameLength)
        return result; // Waiting

    std::vector<double> samples(n);
    for (std::size_t i = 0; i < n; ++i)
        samples[i] = dsp::audibleOrZero(input[i]);

    // 末尾连续零的长度（听不见的样本已经当作 0）；整段相同的非零常数（直流，差别听不见也算相同）和全零同样处理
    std::size_t trailingZeros = 0;
    while (trailingZeros < n && samples[n - 1 - trailingZeros] == 0.0)
        ++trailingZeros;
    const bool constant = std::all_of(samples.begin(), samples.end(), [&](double x) {
        return std::fabs(x - samples[0]) <= thr::no_signal::silent_amplitude;
    });
    result.measures.zeroSeconds = static_cast<double>(trailingZeros) / sampleRate;

    // 只看有声音的帧，电平按原样本算
    std::vector<double> levels;
    for (double p : dsp::audibleFrames(input, frameLength))
        levels.push_back(dsp::powerToDb(p));
    if (levels.empty())
    {
        result.measures.maxFrameDbfs = dsp::powerToDb(0.0);
        result.measures.p10FrameDbfs = result.measures.maxFrameDbfs;
    }
    else
    {
        result.measures.maxFrameDbfs = *std::max_element(levels.begin(), levels.end());
        result.measures.p10FrameDbfs = dsp::percentile(levels, thr::no_signal::frame_percentile);
        result.measures.riseDb = result.measures.maxFrameDbfs - result.measures.p10FrameDbfs;
    }

    // 判定用去掉直流之后的电平，偏移大的声卡和没有偏移的结论一样；上面的读数不变。
    // 整窗最响也低于 near_silence_dbfs，就是没有过信号：只看电平，不看起伏
    const std::vector<double> ac = levelsWithoutDc(input, frameLength);
    const double loudest = loudestOf(ac);
    const bool nearSilent = loudest < thr::no_signal::near_silence_dbfs;
    const double zeroWindow = thr::no_signal::strict_zero_window_s * sampleRate;
    if (static_cast<double>(trailingZeros) >= zeroWindow || (constant && static_cast<double>(n) >= zeroWindow))
    {
        // 现在是全零。窗内更早的部分有过信号，才算“之前有信号”；低到不算信号的，和从一开始就全零一样
        const bool seen = ctx.signalSeenBefore || !nearSilent;
        result.verdict.state = seen ? SignalState::AllZeroAfterSignal : SignalState::AllZeroFromStart;
    }
    else if (levels.empty())
    {
        result.verdict.state = SignalState::Waiting;
    }
    else
    {
        const double rise = loudest - dsp::percentile(ac, thr::no_signal::frame_percentile);
        const bool lowAndFlat = loudest < thr::no_signal::abs_dbfs && rise < thr::no_signal::rise_db;
        const bool windowComplete = static_cast<double>(n) >= thr::no_signal::low_flat_window_s * sampleRate;
        if (!nearSilent && !lowAndFlat)
            result.verdict.state = SignalState::Ok;
        else if (!windowComplete)
            result.verdict.state = SignalState::Waiting;
        else
            result.verdict.state = nearSilent ? SignalState::NearSilence : SignalState::VeryLowNoise;
    }
    return result;
}
} // namespace miciri::core
