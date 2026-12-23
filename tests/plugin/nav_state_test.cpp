// SPDX-License-Identifier: GPL-3.0-or-later
//
// 导航状态（NavState.h）与桥函数 setNav 的参数校验：
//   - 合法的页面与“做完回报告”的去处解析得出，转成快照里的 nav 再解析回来逐项相同；增益警告页按过“仍要继续”
//     记的次数同样，没按过是 null；指向的提示卡看过没有是布尔，没带是假；
//   - 未知页面、超长字符串、类型不符、字段互相矛盾都拒绝，回执是 bad-arg，且不改任何状态；
//   - 不可信来源（sanitised）的坏值一律回到接通页；从工程里读回的页面名（fromSavedPage）只得到那一页、不是重测，
//     没存、不认得、太长、不是 ASCII 的回到接通页；
//   - 处理器存取这份状态：新实例从接通页开始。
#include <catch2/catch_test_macros.hpp>

#include <array>
#include <initializer_list>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "plugin/BridgeBase.h"
#include "plugin/MiciriProcessor.h"
#include "plugin/NavState.h"

namespace
{
namespace nav = miciri::nav;
namespace core = miciri::core;
namespace bridge = miciri::bridge;

juce::var object(std::initializer_list<std::pair<const char*, juce::var>> fields)
{
    auto* o = new juce::DynamicObject();
    for (const auto& f : fields)
        o->setProperty(f.first, f.second);
    return juce::var(o);
}

juce::var repeated(const char* item, int count)
{
    juce::Array<juce::var> list;
    for (int i = 0; i < count; ++i)
        list.add(juce::String(item));
    return juce::var(list);
}

juce::var names(std::initializer_list<const char*> items)
{
    juce::Array<juce::var> list;
    for (const auto* item : items)
        list.add(juce::String(item));
    return juce::var(list);
}

// 调 setNav 的参数校验：返回回执，accepted 记下收到的状态（没收到就不动）
struct Call
{
    juce::var reply;
    bool called = false;
    nav::State got;
};

Call callSetNav(const juce::var& arg)
{
    Call c;
    juce::Array<juce::var> args;
    args.add(arg);
    c.reply = bridge::respondSetNav(args, [&c](const nav::State& s) {
        c.called = true;
        c.got = s;
    });
    return c;
}

bool replyOk(const juce::var& r)
{
    return static_cast<bool>(r.getProperty("ok", false));
}

std::string replyReason(const juce::var& r)
{
    return r.getProperty("reason", "").toString().toStdString();
}
} // namespace

TEST_CASE("the page table is the step table plus the report and phrase", "[plugin][nav]")
{
    CHECK(nav::kPageCount == nav::kStepCount + 2);
    CHECK(std::string(bridge::kNavPageNames[nav::kStepCount]) == "report");
    CHECK(std::string(bridge::kNavPageNames[nav::kStepCount + 1]) == "phrase");
    for (std::size_t i = 0; i < nav::kStepCount; ++i)
        CHECK(bridge::kNavPageNames[i] == core::kStepIdNames[i]);
}

TEST_CASE("every page and a retest destination parse, and survive a trip through the snapshot form", "[plugin][nav]")
{
    for (std::size_t i = 0; i < nav::kPageCount; ++i)
    {
        const juce::String name(bridge::kNavPageNames[i].data(), bridge::kNavPageNames[i].size());
        const auto parsed = nav::parse(object({{"page", name}}));
        REQUIRE(parsed.has_value());
        CHECK(static_cast<std::size_t>(parsed->page) == i);
        CHECK_FALSE(parsed->retest);
        CHECK(*nav::parse(nav::toVar(*parsed)) == *parsed);
    }

    // 从报告发起的重测：停在增益页，之后还有安静和房间
    const auto running =
        nav::parse(object({{"page", "gain"}, {"retest", true}, {"queue", names({"quiet", "room"})}, {"armed", false}}));
    REQUIRE(running.has_value());
    CHECK(running->page == nav::Page::Gain);
    CHECK(running->retest);
    CHECK_FALSE(running->armed);
    CHECK(running->queue == std::vector<core::StepId>{core::StepId::Quiet, core::StepId::Room});
    CHECK(*nav::parse(nav::toVar(*running)) == *running);

    // 停在准备页等用户点开始
    const auto armed = nav::parse(object({{"page", "direction"}, {"retest", true}, {"armed", true}}));
    REQUIRE(armed.has_value());
    CHECK(armed->armed);
    CHECK(armed->queue.empty());
}

TEST_CASE("the gain warning the user accepted is kept as a run count or null", "[plugin][nav]")
{
    // 没带、null、undefined 都是没按过；0 是没测过增益时按的，和没按过不同
    for (const auto& none : {object({{"page", "room"}}), object({{"page", "room"}, {"gainAck", juce::var()}}),
                             object({{"page", "room"}, {"gainAck", juce::var::undefined()}})})
    {
        const auto s = nav::parse(none);
        REQUIRE(s.has_value());
        CHECK_FALSE(s->gainAck.has_value());
        CHECK(nav::toVar(*s).getProperty("gainAck", 7).isVoid()); // 快照里写成 null，不是省掉
    }
    for (const int runs : {0, 1, std::numeric_limits<int>::max()})
    {
        INFO(runs);
        const auto s = nav::parse(object({{"page", "room"}, {"gainAck", runs}}));
        REQUIRE(s.has_value());
        CHECK(s->gainAck == std::optional<int>(runs));
        CHECK(*nav::parse(nav::toVar(*s)) == *s);
        CHECK(*s != *nav::parse(object({{"page", "room"}})));
    }
    // 和重测的去处无关：停在报告、停在重测的准备页都可以带
    CHECK(nav::parse(object({{"page", "report"}, {"gainAck", 2}})).has_value());
    CHECK(nav::parse(object({{"page", "room"}, {"retest", true}, {"armed", true}, {"gainAck", 2}})).has_value());
}

TEST_CASE("whether the user has seen the optional mic direction card is kept as a plain flag", "[plugin][nav]")
{
    // 旧页面不带它：没看过
    const auto absent = nav::parse(object({{"page", "direction"}}));
    REQUIRE(absent.has_value());
    CHECK_FALSE(absent->dirSeen);
    CHECK(nav::toVar(*absent).getProperty("dirSeen", {}) == juce::var(false)); // 快照里照样写出来，不是省掉
    for (const bool seen : {false, true})
    {
        INFO(seen);
        const auto s = nav::parse(object({{"page", "direction"}, {"dirSeen", seen}}));
        REQUIRE(s.has_value());
        CHECK(s->dirSeen == seen);
        CHECK(nav::toVar(*s).getProperty("dirSeen", {}) == juce::var(seen));
        CHECK(*nav::parse(nav::toVar(*s)) == *s);
        CHECK((*s == *absent) == !seen); // 只有它不同也算不同的状态
    }
    // 和停在哪一页、是不是重测、增益警告页都无关：原生端只存不解释
    CHECK(nav::parse(object({{"page", "report"}, {"dirSeen", true}})).has_value());
    CHECK(
        nav::parse(object({{"page", "direction"}, {"retest", true}, {"armed", true}, {"dirSeen", true}})).has_value());
    CHECK(nav::parse(object({{"page", "room"}, {"gainAck", 2}, {"dirSeen", true}}))->gainAck == std::optional<int>(2));
}

TEST_CASE("the snapshot form has the contract keys in order", "[plugin][nav]")
{
    nav::State s;
    s.page = nav::Page::Quiet;
    s.retest = true;
    s.queue = {core::StepId::Room};
    const auto v = nav::toVar(s);
    const auto* o = v.getDynamicObject();
    REQUIRE(o != nullptr);
    std::vector<std::string> keys;
    for (const auto& p : o->getProperties())
        keys.push_back(p.name.toString().toStdString());
    REQUIRE(keys.size() == bridge::kSnapshotNav.size());
    for (std::size_t i = 0; i < keys.size(); ++i)
        CHECK(keys[i] == bridge::kSnapshotNav[i]);
    CHECK(v.getProperty("page", {}).toString() == "quiet");
    CHECK(static_cast<bool>(v.getProperty("retest", false)));
    CHECK(v.getProperty("queue", {}).size() == 1);
}

TEST_CASE("setNav accepts a good state and hands it over", "[plugin][nav]")
{
    const auto c = callSetNav(object({{"page", "report"}}));
    CHECK(replyOk(c.reply));
    CHECK(c.called);
    CHECK(c.got.page == nav::Page::Report);

    const auto p = callSetNav(object({{"page", "phrase"}}));
    CHECK(replyOk(p.reply));
    CHECK(p.called);
    CHECK(p.got.page == nav::Page::Phrase);
    CHECK_FALSE(replyOk(callSetNav(object({{"page", "phrase"}, {"retest", true}})).reply));

    const auto r = callSetNav(object({{"page", "quiet"}, {"retest", true}, {"queue", names({"room"})}}));
    CHECK(replyOk(r.reply));
    REQUIRE(r.called);
    CHECK(r.got.queue == std::vector<core::StepId>{core::StepId::Room});
}

TEST_CASE("setNav rejects bad arguments with bad-arg and changes nothing", "[plugin][nav]")
{
    const std::string longName(1000, 'x');
    const std::string justTooLong(nav::kMaxNameChars + 1, 'g');
    struct Case
    {
        const char* what;
        juce::var arg;
    };
    const Case cases[] = {
        {"unknown page", object({{"page", "settings"}})},
        {"empty page", object({{"page", ""}})},
        {"page is not a string", object({{"page", 3}})},
        {"page is missing", object({{"retest", false}})},
        {"very long page name", object({{"page", juce::String(longName)}})},
        {"page name one char over the cap", object({{"page", juce::String(justTooLong)}})},
        {"page differs in case", object({{"page", "Gain"}})},
        {"not an object", juce::var("gain")},
        {"null", juce::var()},
        {"retest is not a bool", object({{"page", "gain"}, {"retest", "true"}})},
        {"retest is an integer", object({{"page", "gain"}, {"retest", 1}})},
        {"armed is not a bool", object({{"page", "gain"}, {"retest", true}, {"armed", "yes"}})},
        {"queue is not an array", object({{"page", "gain"}, {"retest", true}, {"queue", "quiet"}})},
        {"queue names an unknown step", object({{"page", "gain"}, {"retest", true}, {"queue", names({"mixing"})}})},
        {"queue names the report", object({{"page", "gain"}, {"retest", true}, {"queue", names({"report"})}})},
        {"queue entry is very long",
         object({{"page", "gain"}, {"retest", true}, {"queue", names({longName.c_str()})}})},
        {"queue has a duplicate", object({{"page", "gain"}, {"retest", true}, {"queue", names({"quiet", "quiet"})}})},
        {"queue holds the current page", object({{"page", "gain"}, {"retest", true}, {"queue", names({"gain"})}})},
        {"queue holds connect", object({{"page", "gain"}, {"retest", true}, {"queue", names({"connect"})}})},
        // 条数与步骤总数相同、但里面有重复：被“互不相同”那一条拒掉，不是被长度上限拒掉
        {"queue repeats steps, as many entries as there are steps",
         object({{"page", "gain"},
                 {"retest", true},
                 {"queue", names({"quiet", "room", "position", "direction", "quiet", "room"})}})},
        // 远超步骤总数的数组：结果同样是拒绝（长度上限本身另有用例钉住）
        {"queue far longer than the steps",
         object({{"page", "gain"}, {"retest", true}, {"queue", repeated("gain", 20)}})},
        {"queue of a thousand entries",
         object({{"page", "gain"}, {"retest", true}, {"queue", repeated("gain", 1000)}})},
        {"a retest cannot sit on the report", object({{"page", "report"}, {"retest", true}})},
        {"a queue without a retest", object({{"page", "gain"}, {"queue", names({"quiet"})}})},
        {"armed without a retest", object({{"page", "gain"}, {"armed", true}})},
        {"gainAck is negative", object({{"page", "room"}, {"gainAck", -1}})},
        {"gainAck is a fraction", object({{"page", "room"}, {"gainAck", 1.5}})},
        {"gainAck is a bool", object({{"page", "room"}, {"gainAck", true}})},
        {"gainAck is a string", object({{"page", "room"}, {"gainAck", "1"}})},
        {"gainAck does not fit an int", object({{"page", "room"}, {"gainAck", juce::int64{1} << 32}})},
        {"gainAck is a list", object({{"page", "room"}, {"gainAck", names({"gain"})}})},
        {"dirSeen is an integer", object({{"page", "room"}, {"dirSeen", 1}})},
        {"dirSeen is a string", object({{"page", "room"}, {"dirSeen", "true"}})},
        {"dirSeen is null", object({{"page", "room"}, {"dirSeen", juce::var()}})},
        {"dirSeen is a list", object({{"page", "room"}, {"dirSeen", names({"direction"})}})},
    };
    for (const auto& c : cases)
    {
        INFO(c.what);
        const auto call = callSetNav(c.arg);
        CHECK_FALSE(replyOk(call.reply));
        CHECK(replyReason(call.reply) == "bad-arg");
        CHECK_FALSE(call.called);
    }

    // 没有参数
    bool called = false;
    const auto none = bridge::respondSetNav({}, [&called](const nav::State&) { called = true; });
    CHECK_FALSE(replyOk(none));
    CHECK(replyReason(none) == "bad-arg");
    CHECK_FALSE(called);
}

TEST_CASE("the length caps are pinned by their helpers", "[plugin][nav]")
{
    // 上限只省工作量：超长的名字查不到、超长的数组必有重复，从 setNav 的结果上看，有没有上限都是拒绝。
    // 所以直接测检查用的辅助函数：名字的上限用一张含超长名字的假名表（名表里有的名字，只有上限能拦住），队列的上限钉住边界
    const std::string atCap(nav::kMaxNameChars, 'a');
    const std::string overCap(nav::kMaxNameChars + 1, 'a');
    const std::array<std::string_view, 2> table{std::string_view(atCap), std::string_view(overCap)};
    CHECK(nav::detail::indexOfName(juce::var(juce::String(atCap)), table) == 0);
    CHECK(nav::detail::indexOfName(juce::var(juce::String(overCap)), table) == -1); // 名表里有，但超过上限
    CHECK(nav::detail::queueSizeOk(nav::kStepCount));
    CHECK_FALSE(nav::detail::queueSizeOk(nav::kStepCount + 1));
    CHECK_FALSE(nav::detail::queueSizeOk(1000));
}

TEST_CASE("an untrusted value falls back to the connect page", "[plugin][nav]")
{
    const nav::State home;
    CHECK(home.page == nav::Page::Connect);
    CHECK_FALSE(home.retest);
    CHECK(nav::sanitised(juce::var()) == home);
    CHECK(nav::sanitised(juce::var("report")) == home);
    CHECK(nav::sanitised(object({{"page", "elsewhere"}})) == home);
    CHECK(nav::sanitised(object({{"page", "report"}, {"retest", true}})) == home);
    CHECK(nav::sanitised(object({{"page", "gain"}, {"queue", names({"gain"})}})) == home);
    // 好值原样留下
    const auto kept = nav::sanitised(object({{"page", "position"}}));
    CHECK(kept.page == nav::Page::Position);
}

TEST_CASE("a page name read back from a project gives that page and nothing else", "[plugin][nav]")
{
    const nav::State home;
    for (std::size_t i = 0; i < nav::kPageCount; ++i)
    {
        const auto page = static_cast<nav::Page>(i);
        INFO(std::string(nav::pageName(page)));
        CHECK(nav::pageName(page) == bridge::kNavPageNames[i]);
        const auto s = nav::fromSavedPage(nav::pageName(page));
        CHECK(s.page == page);
        CHECK_FALSE(s.retest); // 工程只存页面：读回来不是重测
        CHECK_FALSE(s.armed);
        CHECK(s.queue.empty());
        CHECK_FALSE(s.gainAck.has_value()); // 增益警告页按没按过也不进工程
        CHECK_FALSE(s.dirSeen); // 指向的提示卡看过没有也不进工程：重开工程再提示一次
    }
    for (const std::string_view bad :
         {std::string_view{}, std::string_view{"Report"}, std::string_view{"mastery"}, std::string_view{"report "},
          std::string_view{"connectconnectcon"}, std::string_view{"r\xC3\xA9port"}, std::string_view{"gain\0", 5}})
    {
        INFO(std::string(bad));
        CHECK(nav::fromSavedPage(bad) == home);
    }
}

TEST_CASE("a state outside the allowed ranges is not valid", "[plugin][nav]")
{
    nav::State s;
    CHECK(nav::valid(s));
    s.page = static_cast<nav::Page>(nav::kPageCount); // 越界的页面下标
    CHECK_FALSE(nav::valid(s));
    s = {};
    s.retest = true;
    s.queue = {static_cast<core::StepId>(nav::kStepCount)}; // 越界的步骤下标
    CHECK_FALSE(nav::valid(s));
    s = {};
    s.gainAck = 0;
    CHECK(nav::valid(s));
    s.gainAck = -1; // 次数不会是负的
    CHECK_FALSE(nav::valid(s));
}

TEST_CASE("the processor keeps the navigation state while no editor exists", "[plugin][nav]")
{
    miciri::MiciriProcessor processor;
    CHECK(processor.navState() == nav::State{}); // 新实例从接通页开始

    nav::State s;
    s.page = nav::Page::Gain;
    s.retest = true;
    s.queue = {core::StepId::Quiet};
    processor.setNavState(s);
    CHECK(processor.navState() == s);
}

TEST_CASE("the processor refuses a state outside the allowed ranges and goes back to the connect page", "[plugin][nav]")
{
    miciri::MiciriProcessor processor;
    nav::State good;
    good.page = nav::Page::Gain;
    processor.setNavState(good);
    REQUIRE(processor.navState() == good);

    // 页面下标越界：不存下来（否则出快照时按下标取页面名会越界读）
    nav::State outOfRange;
    outOfRange.page = static_cast<nav::Page>(nav::kPageCount);
    processor.setNavState(outOfRange);
    CHECK(processor.navState() == nav::State{});
    CHECK(nav::toVar(processor.navState()).getProperty("page", {}) == juce::var("connect"));

    // 字段互相矛盾、步骤下标越界：同样回到接通页
    processor.setNavState(good);
    nav::State odd;
    odd.page = nav::Page::Quiet;
    odd.armed = true; // 不是重测却等开始
    processor.setNavState(odd);
    CHECK(processor.navState() == nav::State{});

    processor.setNavState(good);
    nav::State badStep;
    badStep.retest = true;
    badStep.queue = {static_cast<core::StepId>(nav::kStepCount)};
    processor.setNavState(badStep);
    CHECK(processor.navState() == nav::State{});
}
