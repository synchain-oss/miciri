// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面活性检查：界面起来以后，网页进程没了、页面变成空白、页面卡死不应答，都要发现并恢复，不让窗口停在白屏。
// 这里只有判定：什么时候问一次、收到什么算正常、连续几次不对算“页面没了”、一段时间里自动恢复几次。
// 不碰组件、不碰 WebView、不看墙钟（恢复次数的时间窗由调用方给毫秒数），便于单测。发问与重新加载在 WebViewHost.cpp。
//
// 按定时器节拍计数，不按墙钟：宿主卡住消息线程时节拍也停，卡住的那段时间不会算到页面头上。
#pragma once

#include <juce_core/juce_core.h>

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>

namespace miciri::webview
{
// 页面为什么算没了。
enum class PageLoss
{
    processEnded, // 系统通知：网页进程终止了（只有 macOS 有这个通知）
    noReply, // 连续几次探问没有应答，或应答说明页面一直没起来
    blank // 应答说明页面是空白的，或已经不是我们的页面
};
inline constexpr std::size_t kPageLossCount = 3;

inline const char* pageLossName(PageLoss why) noexcept
{
    switch (why)
    {
    case PageLoss::processEnded:
        return "web process ended";
    case PageLoss::noReply:
        return "no reply";
    case PageLoss::blank:
    default:
        return "blank page";
    }
}

// 探问的脚本：只读三样东西就返回一个词，不改页面、不触发排版。
//   alive    外壳在，首个快照也应用过（data-ready 由 web/app/shell/shell-main.js 写）；
//   loading  是我们的页面，还没启动完（比如用户在窗口里按了刷新）；
//   blank    别的页面、空白页，或外壳里什么都没有。
inline constexpr const char* kPageProbeScript = "(function(){try{"
                                                "if(!window.__miciriBoot)return 'blank';"
                                                "var e=document.documentElement;"
                                                "if(!e)return 'blank';"
                                                "if(e.getAttribute('data-ready')!=='1')return 'loading';"
                                                "var s=document.getElementById('shell');"
                                                "return s&&s.firstElementChild?'alive':'blank';"
                                                "}catch(x){return 'blank';}})()";

// 判定什么时候算“页面没了”。调用方在消息线程上每个定时器节拍调一次 onTick，按返回值发探问；回执到了调 onReply。
class PageWatch
{
public:
    // 每隔多少个节拍问一次（节拍 30 Hz，约一秒一次）。
    static constexpr int kProbeEveryTicks = 30;
    // 连续这么多次没有应答才算没了（约六秒）：页面忙一会儿、机器吃紧时回得慢都在这以内。
    static constexpr int kMaxMissed = 6;
    // 连续这么多次应答不对就算没了：这是明确的证据，不用等那么久；只有一次不算，页面自己重新加载时会碰上。
    static constexpr int kMaxWrong = 2;

    enum class Reply
    {
        alive,
        loading,
        blank,
        failed // 脚本没能执行（回执带错误）
    };

    // 这个节拍怎么看待页面。
    enum class Attention
    {
        off, // 不判：页面还没启动完、窗口看不见
        repliesOnly, // 只看收到的应答，不数没应答的次数：宿主在离线渲染，页面回得慢不算错
        full
    };

    struct Step
    {
        bool ask = false; // 现在发一次探问，回执带上 ticket
        int ticket = 0;
        std::optional<PageLoss> loss; // 有值：页面没了，不要再问
    };

    Step onTick(Attention attention) noexcept
    {
        if (attention == Attention::off)
        {
            // 从头数，之前发出去的探问也作废：看不见的时候收到什么、没收到什么都不算
            ticks_ = 0;
            missed_ = 0;
            wrong_ = 0;
            waiting_ = false;
            oldestValid_ = nextTicket_;
            return {};
        }
        if (wrong_ >= kMaxWrong)
            return {false, 0, lastWrong_};
        if (++ticks_ < kProbeEveryTicks)
            return {};
        ticks_ = 0;
        if (waiting_ && attention == Attention::full && ++missed_ >= kMaxMissed)
            return {false, 0, PageLoss::noReply};
        waiting_ = true;
        return {true, nextTicket_++, std::nullopt};
    }

    void onReply(int ticket, Reply reply) noexcept
    {
        if (ticket < oldestValid_)
            return;
        switch (reply)
        {
        case Reply::alive:
            waiting_ = false;
            missed_ = 0;
            wrong_ = 0;
            return;
        case Reply::loading:
            // 页面在，只是还没启动完：当作这一次没有应答，一直起不来就按 noReply 处理
            wrong_ = 0;
            return;
        case Reply::blank:
        case Reply::failed:
            waiting_ = false;
            missed_ = 0;
            ++wrong_;
            lastWrong_ = reply == Reply::blank ? PageLoss::blank : PageLoss::noReply;
            return;
        }
    }

    // 探问脚本返回的那个词；不认识的（包括没有返回值）当作空白页：我们的页面只会返回上面三个词。
    static Reply replyFromPage(const juce::String& word)
    {
        if (word == "alive")
            return Reply::alive;
        if (word == "loading")
            return Reply::loading;
        return Reply::blank;
    }

private:
    int ticks_ = 0;
    int missed_ = 0;
    int wrong_ = 0;
    bool waiting_ = false;
    int nextTicket_ = 1;
    int oldestValid_ = 1;
    PageLoss lastWrong_ = PageLoss::blank;
};

// 自动恢复的次数上限，和给诊断行用的累计数。一扇窗口一份，开着期间一直累计。
class RecoveryBudget
{
public:
    // 这么长时间里页面没了第 kMaxLosses 次，就不再自动恢复，改显示兜底面板；稳定这么久以后从头算。
    static constexpr int kWindowMs = 60000;
    static constexpr int kMaxLosses = 3;

    explicit RecoveryBudget(int windowMs = kWindowMs) noexcept : windowMs_(static_cast<std::uint32_t>(windowMs)) {}

    // 记一次页面没了；返回这一次还要不要自动恢复。
    bool note(PageLoss why, std::uint32_t nowMs) noexcept
    {
        ++counts_[static_cast<std::size_t>(why)];
        int recent = 1;
        for (std::size_t i = 0; i < used_; ++i)
            if (nowMs - times_[i] < windowMs_) // 无符号相减，毫秒数回绕时也对
                ++recent;
        for (std::size_t i = times_.size() - 1; i > 0; --i)
            times_[i] = times_[i - 1];
        times_[0] = nowMs;
        if (used_ < times_.size())
            ++used_;
        return recent < kMaxLosses;
    }

    // 用户自己点了重试：次数从头算，累计数留着。
    void forgive() noexcept { used_ = 0; }

    int count(PageLoss why) const noexcept { return counts_[static_cast<std::size_t>(why)]; }

    int total() const noexcept
    {
        int n = 0;
        for (const int c : counts_)
            n += c;
        return n;
    }

    // 诊断行，只含 ASCII；一次都没有时返回空串。
    juce::String line() const
    {
        if (total() == 0)
            return {};
        juce::String out;
        out << "page lost " << total() << " (";
        for (std::size_t i = 0; i < kPageLossCount; ++i)
            out << (i > 0 ? ", " : "") << pageLossName(static_cast<PageLoss>(i)) << " " << counts_[i];
        return out + ")";
    }

private:
    std::uint32_t windowMs_;
    std::array<int, kPageLossCount> counts_{};
    // 最近几次的时刻，新的在前；只需要记到上限减一次
    std::array<std::uint32_t, static_cast<std::size_t>(kMaxLosses - 1)> times_{};
    std::size_t used_ = 0;
};
} // namespace miciri::webview
