// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <vector>

#include "result/Results.h"

namespace miciri::core
{
BandwidthResult analyseNoiseBandwidth(const std::vector<double>& samples, double sampleRate);
BandwidthResult analyseSpeechBandwidth(const std::vector<double>& samples, double sampleRate);
} // namespace miciri::core
