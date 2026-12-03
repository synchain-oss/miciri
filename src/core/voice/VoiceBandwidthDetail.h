// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <cstddef>
#include <vector>

namespace miciri::core::voice
{
// 频带两端按 bin 覆盖比例积分。擦音段按首末真帧之间的长度计数。
double integrateBand(const std::vector<double>& density, double binHz, double loHz, double hiHz);
int countSibilantFrames(const std::vector<bool>& on, std::size_t minFrames, std::size_t gapFrames);
} // namespace miciri::core::voice
