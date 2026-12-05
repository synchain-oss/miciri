// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include "voice/VoiceBandwidth.h"

namespace miciri::core
{
struct VoiceLowCut
{
    LowCutState state = LowCutState::Unknown;
    LowCutReason reason = LowCutReason::None;
    double lowCutHz = 0.0;
    double f0Hz = 0.0;
};

// 输入为已选好声道的朗读样本，在工作线程上分析。
VoiceLowCut analyseVoiceLowCut(const std::vector<double>& samples, double sampleRate);
void tintVoiceLowCut(const VoiceLowCut& lowCut, std::array<SpectrumTone, kVoiceSpectrumBands>& tones);
} // namespace miciri::core
