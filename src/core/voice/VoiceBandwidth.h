// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <limits>
#include <vector>

namespace miciri::core
{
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
};

enum class VoiceBandwidthState
{
    Unknown,
    Ok,
    Lacking
};
enum class VoiceBandwidthCause
{
    Unknown,
    Path,
    Mic
};
enum class VoiceBandwidthUnknown
{
    None,
    SampleRate,
    TooShort,
    NoPause,
    FewSibilants,
    LowLevel,
    InvalidInput
};

struct VoiceBandwidth
{
    VoiceBandwidthMeasures measures;
    VoiceBandwidthState state = VoiceBandwidthState::Unknown;
    VoiceBandwidthCause cause = VoiceBandwidthCause::Unknown;
    VoiceBandwidthUnknown unknownReason = VoiceBandwidthUnknown::None;
};

// 整段单声道录音，由调用方选声道，在工作线程上分析。
VoiceBandwidth analyseVoiceBandwidth(const std::vector<double>& samples, double sampleRate);
} // namespace miciri::core
