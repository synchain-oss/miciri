// SPDX-License-Identifier: GPL-3.0-or-later
//
// 导航状态（NavState.h）与桥函数 setNav 的参数校验：
//   - 合法的页面与“做完回报告”的去处解析得出，转成快照里的 nav 再解析回来逐项相同；
//   - 未知页面、超长字符串、类型不符、字段互相矛盾都拒绝，回执是 bad-arg，且不改任何状态；
//   - 不可信来源（sanitised）的坏值一律回到接通页；
//   - 处理器存取这份状态：新实例从接通页开始。
#include <catch2/catch_test_macros.hpp>

#include <initializer_list>
#include <string>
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

TEST_CASE("the page table is the step table plus the report", "[plugin][nav]")
{
    CHECK(nav::kPageCount == nav::kStepCount + 1);
    CHECK(std::string(bridge::kNavPageNames[nav::kPageCount - 1]) == "report");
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
        {"queue longer than the steps",
         object({{"page", "gain"},
                 {"retest", true},
                 {"queue", names({"quiet", "room", "position", "direction", "quiet", "room"})}})},
        {"a retest cannot sit on the report", object({{"page", "report"}, {"retest", true}})},
        {"a queue without a retest", object({{"page", "gain"}, {"queue", names({"quiet"})}})},
        {"armed without a retest", object({{"page", "gain"}, {"armed", true}})},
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
