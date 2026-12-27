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

NoSignalResult analyseNoSignal(const std::vector<double>& input, double sampleRate, const NoSignalContext& ctx)
{
    NoSignalResult result;
    const std::size_t n = input.size();
    const auto frameLength = static_cast<std::size_t>(std::llround(thr::no_signal::frame_ms * 1e-3 * sampleRate));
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

    const double zeroWindow = thr::no_signal::strict_zero_window_s * sampleRate;
    if (static_cast<double>(n) >= zeroWindow && (trailingZeros == n || constant))
    {
        result.verdict.state = ctx.signalSeenBefore ? SignalState::AllZeroAfterSignal : SignalState::AllZeroFromStart;
    }
    else if (static_cast<double>(trailingZeros) >= zeroWindow)
    {
        result.verdict.state = SignalState::AllZeroAfterSignal; // 窗内更早的部分有信号
    }
    else if (levels.empty())
    {
        result.verdict.state = SignalState::Waiting;
    }
    else
    {
        const bool lowAndFlat =
            result.measures.maxFrameDbfs < thr::no_signal::abs_dbfs && result.measures.riseDb < thr::no_signal::rise_db;
        const bool windowComplete = static_cast<double>(n) >= thr::no_signal::low_flat_window_s * sampleRate;
        if (!lowAndFlat)
            result.verdict.state = SignalState::Ok;
        else
            result.verdict.state = windowComplete ? SignalState::VeryLowNoise : SignalState::Waiting;
    }
    return result;
}
} // namespace miciri::core
