// SPDX-License-Identifier: GPL-3.0-or-later
//
// 只数消息线程在跑的时间，给启动看门狗和开窗遮挡闸计时。宿主卡住消息线程、机器睡过去的时候，页面的消息也送不进来，
// 这段时间不能算成页面起得慢；不然一恢复就到点，页面还没机会加载就被兜底面板顶掉。
// 纯计算，此刻的毫秒数由调用方给，便于单测。
#pragma once

#include <cstdint>

namespace miciri::webview
{
class RunningClock
{
public:
    // 两个定时器节拍之间最多计这么多。节拍平时约 33 ms 一次；机器忙、来得晚一些时仍照实计。
    static constexpr std::uint32_t kMaxGapMs = 500;

    explicit RunningClock(std::uint32_t nowMs) noexcept : lastTickMs_(nowMs) {}

    void tick(std::uint32_t nowMs) noexcept
    {
        elapsedMs_ = at(nowMs);
        lastTickMs_ = nowMs;
    }

    // 此刻的读数。节拍之间也能读：卡住刚结束、下一个节拍还没到时，读到的同样不含卡住的那段。
    std::uint32_t at(std::uint32_t nowMs) const noexcept
    {
        const std::uint32_t gap = nowMs - lastTickMs_; // 无符号相减，毫秒数回绕时也对
        return elapsedMs_ + (gap < kMaxGapMs ? gap : kMaxGapMs);
    }

private:
    std::uint32_t lastTickMs_;
    std::uint32_t elapsedMs_ = 0;
};
} // namespace miciri::webview
