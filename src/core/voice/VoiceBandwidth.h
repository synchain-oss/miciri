// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <array>
#include <cstddef>
#include <limits>
#include <vector>

#include "result/Enums.h"

namespace miciri::core
{
// 人声 1/3 倍频程频谱（25 Hz–20 kHz 共 30 段）；Results、快照与工程状态共用。
inline constexpr std::size_t kVoiceSpectrumBands = 30;
inline constexpr int kVoiceSpectrumFirstExponent = -16;
inline constexpr std::array<double, kVoiceSpectrumBands> kVoiceSpectrumHz{
    25.0,   31.5,   40.0,   50.0,   63.0,   80.0,   100.0,   125.0,   160.0,   200.0,
    250.0,  315.0,  400.0,  500.0,  630.0,  800.0,  1000.0,  1250.0,  1600.0,  2000.0,
    2500.0, 3150.0, 4000.0, 5000.0, 6300.0, 8000.0, 10000.0, 12500.0, 16000.0, 20000.0,
};

namespace detail
{
constexpr std::array<double, kVoiceSpectrumBands> nanVoiceSpectrum()
{
    std::array<double, kVoiceSpectrumBands> a{};
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
        a[i] = std::numeric_limits<double>::quiet_NaN();
    return a;
}
} // namespace detail

struct VoiceBandwidthMeasures
{
    double hfRatioDb = std::numeric_limits<double>::quiet_NaN();
    double midOverNoiseDb = std::numeric_limits<double>::quiet_NaN();
    double hfOverNoiseDb = std::numeric_limits<double>::quiet_NaN();
    double noiseTiltDb = std::numeric_limits<double>::quiet_NaN();
    double quietGapDb = std::numeric_limits<double>::quiet_NaN();
    int sibilantFrames = 0;
    int activeFrames = 0;
    int quietFrames = 0;
    double cutoffHz = 0.0; // 0 表示未检出路径或话筒截止
    double lackingFromHz = 0.0; // 图上从哪里起涂淡红；非缺高频/高频异常时为 0
    std::array<double, kVoiceSpectrumBands> spectrumSpeechDb = detail::nanVoiceSpectrum();
    std::array<double, kVoiceSpectrumBands> spectrumNoiseDb = detail::nanVoiceSpectrum();
    std::array<SpectrumTone, kVoiceSpectrumBands> spectrumTone{};
};

enum class VoiceBandwidthState
{
    Unknown,
    Ok,
    Cutoff,
    Lacking
};
struct VoiceBandwidth
{
    VoiceBandwidthMeasures measures;
    VoiceBandwidthState state = VoiceBandwidthState::Unknown;
    VoiceBandwidthCause cause = VoiceBandwidthCause::Unknown;
    VoiceBandwidthUnknown unknownReason = VoiceBandwidthUnknown::None;
};

struct VoiceBandwidthOptions
{
    // 不依赖停顿的极端缺高频判据（步骤 9）。默认开，因为调用方主要是人声输入：距离步读例句；
    // 命令行工具 tools/miciri-analyze/Modes.cpp 的 voice-bandwidth 模式把整个文件当一段朗读，
    // 不传选项，也按默认值开。
    // analyseVoiceBandwidth 与 voice::analyseVoiceBandwidthWithDiag 的 options 都有默认实参，不传就是开，
    // 所以输入不一定是人声的调用方必须显式关掉：目前是 src/session/Steps.cpp 的连接步（输入可能是测试音、
    // 低次谐波、贝斯或电流声，在那里把“测不出”改判成“缺高频”会误导）。
    // 以后新增非人声来源的调用方同样要显式关。
    bool noPauseLacking = true;
};

// 整段单声道录音，由调用方选声道，在工作线程上分析。
VoiceBandwidth analyseVoiceBandwidth(const std::vector<double>& samples, double sampleRate,
                                     const VoiceBandwidthOptions& options = {});
} // namespace miciri::core
