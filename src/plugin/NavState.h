// SPDX-License-Identifier: GPL-3.0-or-later
//
// 界面的导航状态：页面级的位置，留在处理器里，关窗不丢；重开窗口时随快照（根上的 nav）带回，页面据此决定首屏。
// 只有四样东西：停在哪一页（步骤条上的六页或报告），“这一轮重测是从报告发起的、做完要回报告”的去处
// （含队列里还没做的几步，和“正停在准备页等用户点开始”），用户有没有在增益警告页按过“仍要继续”，
// 以及指向的“可选”提示卡看过没有。
// 详情弹窗、远距离大字模式、成功屏、指南气泡这类瞬时状态不记。
//
// 页面经桥函数 setNav 上报，这里只管校验与存取，不懂页面逻辑。取值范围固定、可校验。其中的页面跟着工程存
// （docs/contracts/STATE.md 的 PAGE 块），从工程里读出来的值不可信，坏值一律回到接通页（fromSavedPage 经 sanitised）。
// 不依赖 JUCE 以外的东西，不碰音频线程。
#pragma once

#include <juce_core/juce_core.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string_view>
#include <vector>

#include "BridgeApi.h"

namespace miciri::nav
{
// 页面 id：与 BridgeApi.h 的 kNavPageNames 同序，前六项就是 core::StepId 的顺序，后接报告与参考句对照
enum class Page : std::uint8_t
{
    Connect,
    Gain,
    Quiet,
    Room,
    Position,
    Direction,
    Report,
    Phrase
};

inline constexpr std::size_t kPageCount = bridge::kNavPageNames.size();
inline constexpr std::size_t kStepCount = core::kStepIdNames.size();
// 页面名与队列里的步骤名都不会超过这个长度；更长的字符串不比较、不拷贝，直接拒绝
inline constexpr std::size_t kMaxNameChars = 16;

constexpr bool pageNamesMatchSteps()
{
    if (kPageCount != kStepCount + 2 || bridge::kNavPageNames[kStepCount] != "report" ||
        bridge::kNavPageNames[kStepCount + 1] != "phrase")
        return false;
    for (std::size_t i = 0; i < kStepCount; ++i)
        if (bridge::kNavPageNames[i] != core::kStepIdNames[i])
            return false;
    return static_cast<std::size_t>(Page::Report) == kStepCount &&
           static_cast<std::size_t>(Page::Phrase) == kStepCount + 1;
}
static_assert(pageNamesMatchSteps(), "导航页面表必须是步骤表加报告与参考句对照");

struct State
{
    Page page = Page::Connect;
    // 这一轮重测是从报告发起的：做完回报告（有队列时先走完队列）
    bool retest = false;
    // 正停在这一页的准备页，等用户点开始（队列的下一步，或方向）；只在 retest 时才有
    bool armed = false;
    // 之后还要做的几步，按顺序；只在 retest 时才有，不含当前页
    std::vector<core::StepId> queue;
    // 用户在增益警告页按“仍要继续”时，页面给那一次增益结果的编号（没测过是 0），没按过是空。怎么编、算不算数都归页面；
    // 和重测的去处无关
    std::optional<int> gainAck;
    // 用户看过指向的“可选”提示卡，或已经打开过指向的准备页；什么时候算看过归页面，和其他字段都无关
    bool dirSeen = false;

    bool operator==(const State& o) const noexcept
    {
        return page == o.page && retest == o.retest && armed == o.armed && queue == o.queue && gainAck == o.gainAck &&
               dirSeen == o.dirSeen;
    }
    bool operator!=(const State& o) const noexcept { return !(*this == o); }
};

namespace detail
{
// 队列的长度上限：不会比步骤总数更长。这个上限只为省工作量（长数组在逐项检查之前就拒绝），
// 单看结果分不出有没有它（更长的队列必然重复），所以单独成函数，测试直接钉住它
constexpr bool queueSizeOk(std::size_t count) noexcept
{
    return count <= kStepCount;
}
} // namespace detail

// 各字段互相一致：不是重测时没有 armed 与队列；重测时当前页是一个步骤页（不是报告），队列里是互不相同、
// 不含接通、不含当前页的步骤。gainAck 有值时是增益结果的编号，不会是负的
inline bool valid(const State& s)
{
    if (static_cast<std::size_t>(s.page) >= kPageCount || s.gainAck.value_or(0) < 0)
        return false;
    if (!s.retest)
        return !s.armed && s.queue.empty();
    if (s.page == Page::Report || s.page == Page::Phrase || !detail::queueSizeOk(s.queue.size()))
        return false;
    for (std::size_t i = 0; i < s.queue.size(); ++i)
    {
        const auto step = static_cast<std::size_t>(s.queue[i]);
        if (step >= kStepCount || s.queue[i] == core::StepId::Connect || step == static_cast<std::size_t>(s.page))
            return false;
        for (std::size_t j = 0; j < i; ++j)
            if (s.queue[j] == s.queue[i])
                return false;
    }
    return true;
}

namespace detail
{
// 参数是某个名表里的名字：返回下标，不认识（类型不符、太长、不在表里）返回 -1
template<std::size_t N>
int indexOfName(const juce::var& v, const std::array<std::string_view, N>& names)
{
    if (!v.isString())
        return -1;
    const auto text = v.toString();
    if (text.length() > static_cast<int>(kMaxNameChars))
        return -1;
    const auto wanted = text.toStdString();
    for (std::size_t i = 0; i < N; ++i)
        if (names[i] == wanted)
            return static_cast<int>(i);
    return -1;
}
} // namespace detail

// 从桥参数（或将来从工程里读出的值）解析：page 必填；retest、armed、dirSeen 是布尔，queue 是步骤名数组，缺省为假与空；
// gainAck 是不小于 0 的整数或 null，缺省为空（旧页面不带它）；
// 类型不符、名字不认识或太长、数组太长、字段互相矛盾都返回空。多出来的字段忽略。
inline std::optional<State> parse(const juce::var& v)
{
    const auto* o = v.getDynamicObject();
    if (o == nullptr)
        return std::nullopt;
    State s;
    const int page = detail::indexOfName(o->getProperty("page"), bridge::kNavPageNames);
    if (page < 0)
        return std::nullopt;
    s.page = static_cast<Page>(page);
    // 缺省为假；给了就必须是布尔（不收整数与字符串）
    const auto flag = [o](const char* key, bool& out) {
        if (!o->hasProperty(key))
            return true;
        const auto v = o->getProperty(key);
        if (!v.isBool())
            return false;
        out = static_cast<bool>(v);
        return true;
    };
    if (!flag("retest", s.retest) || !flag("armed", s.armed) || !flag("dirSeen", s.dirSeen))
        return std::nullopt;
    if (o->hasProperty("queue"))
    {
        const auto queue = o->getProperty("queue");
        const auto* list = queue.getArray();
        if (list == nullptr || !detail::queueSizeOk(static_cast<std::size_t>(list->size())))
            return std::nullopt;
        for (const auto& item : *list)
        {
            const int step = detail::indexOfName(item, core::kStepIdNames);
            if (step < 0)
                return std::nullopt;
            s.queue.push_back(static_cast<core::StepId>(step));
        }
    }
    if (const auto ack = o->getProperty("gainAck"); !ack.isVoid() && !ack.isUndefined())
    {
        // 只收 int 装得下的整数；小数、布尔、字符串都不收
        if (!ack.isInt())
            return std::nullopt;
        s.gainAck = static_cast<int>(ack);
    }
    if (!valid(s))
        return std::nullopt;
    return s;
}

// 不可信来源（比如从工程里读出的值）：坏值回到接通页
inline State sanitised(const juce::var& v)
{
    return parse(v).value_or(State{});
}

// 页面名（桥契约 ENUM_NAV_PAGE 里的名字）：存进工程的就是它
inline std::string_view pageName(Page p)
{
    return bridge::kNavPageNames[static_cast<std::size_t>(p)];
}

// 从工程里读回来的页面：工程只存页面，读回来不是重测（读回时不会有正在跑的步骤，回报告的去处、队列、等开始都没有意义）。
// 名字经 sanitised 校验：没存（空）、不认得（以后加的页面）、太长的都回到接通页
inline State fromSavedPage(std::string_view name)
{
    // 只把可打印的 ASCII 交给 juce::String：别的字节本来也不是页面名
    if (name.size() > kMaxNameChars ||
        !std::all_of(name.begin(), name.end(), [](char c) { return c > 0x20 && c < 0x7F; }))
        return State{};
    auto* o = new juce::DynamicObject();
    o->setProperty("page", juce::String::fromUTF8(name.data(), static_cast<int>(name.size())));
    return sanitised(juce::var(o));
}

// 快照里的 nav：键名与键序按 BridgeApi.h 的 kSnapshotNav
inline juce::var toVar(const State& s)
{
    juce::Array<juce::var> queue;
    for (const auto step : s.queue)
        queue.add(juce::String(core::toString(step).data(), core::toString(step).size()));
    auto* o = new juce::DynamicObject();
    const auto page = pageName(s.page);
    o->setProperty("page", juce::String(page.data(), page.size()));
    o->setProperty("retest", s.retest);
    o->setProperty("queue", queue);
    o->setProperty("armed", s.armed);
    o->setProperty("gainAck", s.gainAck ? juce::var(*s.gainAck) : juce::var());
    o->setProperty("dirSeen", s.dirSeen);
    return juce::var(o);
}
} // namespace miciri::nav
