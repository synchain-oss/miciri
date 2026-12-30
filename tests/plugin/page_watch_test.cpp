// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面活性检查的判定（不开窗口）：连续几次没有应答、应答不对才算页面没了；窗口看不见时不判、旧探问作废；
// 离线渲染时只看收到的应答；自动恢复的次数上限，与稳定一段时间之后从头算；看门狗用的钟不计消息线程被卡住的时间。
#include <catch2/catch_test_macros.hpp>

#include <limits>
#include <optional>

#include "plugin/PageWatch.h"
#include "plugin/RunningClock.h"

namespace
{
using miciri::webview::PageLoss;
using miciri::webview::PageWatch;
using miciri::webview::RecoveryBudget;
using miciri::webview::RunningClock;
using Attention = PageWatch::Attention;
using Reply = PageWatch::Reply;

// 走到下一次发问为止；返回那一步。中途判了没了就停在那一步。
PageWatch::Step untilAsk(PageWatch& watch, Attention attention = Attention::full)
{
    for (int i = 0; i < PageWatch::kProbeEveryTicks; ++i)
    {
        const auto step = watch.onTick(attention);
        if (step.ask || step.loss.has_value())
            return step;
    }
    return {};
}
} // namespace

TEST_CASE("a page that keeps answering is never judged lost", "[plugin][watch]")
{
    PageWatch watch;
    for (int i = 0; i < 1000; ++i)
    {
        const auto step = untilAsk(watch);
        REQUIRE(step.ask);
        REQUIRE_FALSE(step.loss.has_value());
        watch.onReply(step.ticket, Reply::alive);
    }
}

TEST_CASE("the watch asks once per interval", "[plugin][watch]")
{
    PageWatch watch;
    int asks = 0;
    for (int i = 0; i < 10 * PageWatch::kProbeEveryTicks; ++i)
    {
        const auto step = watch.onTick(Attention::full);
        if (step.ask)
        {
            ++asks;
            CHECK(step.ticket == asks);
            watch.onReply(step.ticket, Reply::alive);
        }
    }
    CHECK(asks == 10);
}

TEST_CASE("silence is a loss only after enough probes in a row went unanswered", "[plugin][watch]")
{
    PageWatch watch;
    // 第一次发问之后，还要连续错过 kMaxMissed 次
    for (int i = 0; i < PageWatch::kMaxMissed; ++i)
    {
        const auto step = untilAsk(watch);
        REQUIRE(step.ask);
        REQUIRE_FALSE(step.loss.has_value());
    }
    const auto last = untilAsk(watch);
    CHECK_FALSE(last.ask);
    REQUIRE(last.loss.has_value());
    CHECK(*last.loss == PageLoss::noReply);
}

TEST_CASE("a late answer to an earlier probe clears the count", "[plugin][watch]")
{
    PageWatch watch;
    int first = 0;
    for (int round = 0; round < 5; ++round)
    {
        for (int i = 0; i < PageWatch::kMaxMissed - 1; ++i)
        {
            const auto step = untilAsk(watch);
            REQUIRE(step.ask);
            if (i == 0)
                first = step.ticket;
        }
        watch.onReply(first, Reply::alive); // 慢，但页面活着
    }
}

TEST_CASE("one wrong answer is forgiven, consecutive ones are a loss", "[plugin][watch]")
{
    PageWatch watch;
    auto step = untilAsk(watch);
    watch.onReply(step.ticket, Reply::blank);
    step = untilAsk(watch);
    REQUIRE(step.ask);
    watch.onReply(step.ticket, Reply::alive); // 页面自己重新加载过一次
    step = untilAsk(watch);
    REQUIRE(step.ask);
    watch.onReply(step.ticket, Reply::blank);
    step = untilAsk(watch);
    REQUIRE(step.ask);

    SECTION("a blank page")
    {
        watch.onReply(step.ticket, Reply::blank);
        const auto next = watch.onTick(Attention::full); // 不用等下一次发问
        REQUIRE(next.loss.has_value());
        CHECK(*next.loss == PageLoss::blank);
    }
    SECTION("a script that could not run counts as no reply")
    {
        watch.onReply(step.ticket, Reply::failed);
        const auto next = watch.onTick(Attention::full);
        REQUIRE(next.loss.has_value());
        CHECK(*next.loss == PageLoss::noReply);
    }
}

TEST_CASE("a page that stays in its start-up is treated like one that does not answer", "[plugin][watch]")
{
    PageWatch watch;
    std::optional<PageLoss> loss;
    int asks = 0;
    while (!loss.has_value() && asks < 100)
    {
        const auto step = untilAsk(watch);
        loss = step.loss;
        if (step.ask)
        {
            ++asks;
            watch.onReply(step.ticket, Reply::loading);
        }
    }
    REQUIRE(loss.has_value());
    CHECK(*loss == PageLoss::noReply);
    CHECK(asks == PageWatch::kMaxMissed);
}

TEST_CASE("nothing is judged while the window cannot be seen", "[plugin][watch]")
{
    PageWatch watch;
    // 差一次就判没了的时候窗口看不见了：不判，回来以后从头数
    for (int i = 0; i < PageWatch::kMaxMissed; ++i)
        REQUIRE(untilAsk(watch).ask);
    for (int i = 0; i < 10000; ++i)
    {
        const auto step = watch.onTick(Attention::off);
        REQUIRE_FALSE(step.ask);
        REQUIRE_FALSE(step.loss.has_value());
    }
    for (int i = 0; i < PageWatch::kMaxMissed; ++i)
        REQUIRE(untilAsk(watch).ask);
    CHECK(untilAsk(watch).loss == PageLoss::noReply);
}

TEST_CASE("answers to probes sent before the window went away do not count", "[plugin][watch]")
{
    PageWatch watch;
    const auto one = untilAsk(watch);
    const auto two = untilAsk(watch);
    watch.onTick(Attention::off);
    watch.onReply(one.ticket, Reply::blank);
    watch.onReply(two.ticket, Reply::blank);
    const auto next = untilAsk(watch);
    CHECK(next.ask);
    CHECK_FALSE(next.loss.has_value());
}

TEST_CASE("while the host renders offline slow answers are tolerated, wrong ones are not", "[plugin][watch]")
{
    PageWatch watch;
    for (int i = 0; i < 20 * PageWatch::kMaxMissed; ++i)
        REQUIRE(untilAsk(watch, Attention::repliesOnly).ask);
    auto step = untilAsk(watch, Attention::repliesOnly);
    watch.onReply(step.ticket, Reply::blank);
    step = untilAsk(watch, Attention::repliesOnly);
    REQUIRE(step.ask);
    watch.onReply(step.ticket, Reply::blank);
    CHECK(watch.onTick(Attention::repliesOnly).loss == PageLoss::blank);
}

TEST_CASE("the probe script's words map to replies and anything else is a foreign page", "[plugin][watch]")
{
    CHECK(PageWatch::replyFromPage("alive") == Reply::alive);
    CHECK(PageWatch::replyFromPage("loading") == Reply::loading);
    CHECK(PageWatch::replyFromPage("blank") == Reply::blank);
    CHECK(PageWatch::replyFromPage("") == Reply::blank);
    CHECK(PageWatch::replyFromPage("undefined") == Reply::blank);
}

TEST_CASE("the third loss within the window stops the automatic recovery", "[plugin][watch]")
{
    RecoveryBudget budget;
    CHECK(budget.line().isEmpty());
    CHECK(budget.note(PageLoss::blank, 1000));
    CHECK(budget.note(PageLoss::processEnded, 2000));
    CHECK_FALSE(budget.note(PageLoss::processEnded, 60999)); // 第一次还在 60 秒以内
    CHECK(budget.total() == 3);
    CHECK(budget.count(PageLoss::processEnded) == 2);
    CHECK(budget.count(PageLoss::noReply) == 0);
    CHECK(budget.count(PageLoss::blank) == 1);
    CHECK(budget.line() == "page lost 3 (web process ended 2, no reply 0, blank page 1)");
}

TEST_CASE("a stable stretch starts the count over, and so does the user's retry", "[plugin][watch]")
{
    RecoveryBudget budget;
    CHECK(budget.note(PageLoss::blank, 0));
    CHECK(budget.note(PageLoss::blank, 1000));
    CHECK(budget.note(PageLoss::blank, 61000)); // 前两次都满 60 秒了
    CHECK(budget.note(PageLoss::blank, 62000));
    CHECK_FALSE(budget.note(PageLoss::blank, 63000));
    budget.forgive();
    CHECK(budget.note(PageLoss::blank, 64000));
    CHECK(budget.note(PageLoss::blank, 65000));
    CHECK_FALSE(budget.note(PageLoss::blank, 66000));
    CHECK(budget.total() == 8); // 累计数不清零
}

TEST_CASE("the recovery window survives the wrap of the millisecond counter", "[plugin][watch]")
{
    constexpr auto kLast = std::numeric_limits<std::uint32_t>::max();
    RecoveryBudget budget;
    CHECK(budget.note(PageLoss::blank, kLast - 1000));
    CHECK(budget.note(PageLoss::blank, kLast));
    CHECK_FALSE(budget.note(PageLoss::blank, 5000)); // 回绕之后的六秒
    CHECK(budget.note(PageLoss::blank, 70000));
}

TEST_CASE("the running clock follows real time while the ticks keep coming", "[plugin][clock]")
{
    RunningClock clock(1000);
    CHECK(clock.at(1000) == 0);
    std::uint32_t now = 1000;
    for (int i = 0; i < 300; ++i)
    {
        now += 33;
        CHECK(clock.at(now) == now - 1000); // 节拍之间读也一样
        clock.tick(now);
    }
    CHECK(clock.at(now) == 9900);
    // 来得晚一些的节拍照实计
    now += RunningClock::kMaxGapMs - 1;
    clock.tick(now);
    CHECK(clock.at(now) == 9900 + RunningClock::kMaxGapMs - 1);
}

TEST_CASE("the running clock leaves out the time the message thread was stalled", "[plugin][clock]")
{
    RunningClock clock(0);
    clock.tick(100);
    // 卡住二十秒：放开之后、下一个节拍之前就读，和节拍走过以后读，都不含卡住的那段，也不倒退
    const auto before = clock.at(100);
    const auto released = clock.at(20100);
    CHECK(before == 100);
    CHECK(released == 100 + RunningClock::kMaxGapMs);
    clock.tick(20100);
    CHECK(clock.at(20100) == released);
    clock.tick(20133);
    CHECK(clock.at(20133) == released + 33);
}

TEST_CASE("the running clock survives the wrap of the millisecond counter", "[plugin][clock]")
{
    constexpr auto kLast = std::numeric_limits<std::uint32_t>::max();
    RunningClock clock(kLast - 9);
    clock.tick(kLast);
    clock.tick(23); // 回绕：离上一个节拍 24 毫秒
    CHECK(clock.at(23) == 33);
}
