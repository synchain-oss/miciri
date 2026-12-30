// SPDX-License-Identifier: GPL-3.0-or-later
//
// 界面起来以后页面没了，要自己回来：在真 WebView 里用脚本把页面弄空、弄走、弄卡死，看编辑器发现它、重新加载、
// 停在原来那一页，计数、日志与宿主探针分得清原因；短时间里反复没了就切兜底面板，出了问题的页面不留在后面，点重试能回来；
// 页面好好的、消息线程被宿主卡住、窗口看不见、宿主在离线渲染时不误判；探问还没回来时关掉窗口不崩；正在进行的测量不受影响。
// 另有一例翻页检查：从键盘焦点所在的入口点进指向，叠卡停稳后不能滑过头。
// 杀网页进程的用例只有 macOS 有（editor_recovery_mac_test.mm）。没有显示器或没有 WebView2 运行时时 SKIP；
// 窗口没有露在屏幕上时同样 SKIP。
#include <catch2/catch_test_macros.hpp>

#include <juce_gui_extra/juce_gui_extra.h>

#if defined(MICIRI_HAVE_WEB_ASSETS)
#include "EditorTestSupport.h"

namespace
{
using namespace miciri::editor_test;
using miciri::webview::FallbackKind;
using miciri::webview::PageLoss;
using miciri::webview::PlatformWebView;
using miciri::webview::UiLang;
namespace nav = miciri::nav;
namespace probe = miciri::probe;

// 把页面弄坏的几种办法。
constexpr const char* kEmptyDocument = "document.documentElement.innerHTML='';";
constexpr const char* kGoBlank = "setTimeout(function(){location.replace('about:blank');},0);";
constexpr const char* kDropReadyMark = "document.documentElement.removeAttribute('data-ready');";
// 卡得比看门狗的预算还久：在旧的网页视图上重新导航要等它卡完，只有换一个新的才回得来。
constexpr const char* kHangFor60s =
    "setTimeout(function(){var t=performance.now();while(performance.now()-t<60000){}},0);";
constexpr const char* kBusyFor3s =
    "setTimeout(function(){var t=performance.now();while(performance.now()-t<3000){}},0);";

// 数活性检查问了几次：探问的脚本每次都读一回这个标记，把它换成会计数的。页面自己只在启动时读。
constexpr const char* kCountProbes =
    "(function(){var v=window.__miciriBoot;window.__asked=0;Object.defineProperty(window,'__miciriBoot',"
    "{configurable:true,get:function(){++window.__asked;return v;}});return 'ok';})()";
int probesAsked(OpenEditor& open)
{
    return static_cast<int>(open.eval("window.__asked"));
}

nav::State pageAt(nav::Page page)
{
    nav::State s;
    s.page = page;
    return s;
}

struct ProbeDelta
{
    ProbeDelta() : before(probe::counters().snapshot()) {}

    int of(std::uint64_t probe::Snapshot::*field) const
    {
        return static_cast<int>(probe::counters().snapshot().*field - before.*field);
    }

    probe::Snapshot before;
};
} // namespace

TEST_CASE("the page comes back where it was after it is lost", "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    struct Way
    {
        const char* name;
        const char* script;
        PageLoss why;
        std::uint64_t probe::Snapshot::*counter;
        const char* log;
    };
    const Way ways[] = {
        {"the document is emptied", kEmptyDocument, PageLoss::blank, &probe::Snapshot::uiLostBlank,
         "page lost: blank page after ready; loading it again"},
        {"the page navigates to a blank page", kGoBlank, PageLoss::blank, &probe::Snapshot::uiLostBlank,
         "page lost: blank page after ready; loading it again"},
        {"the page falls back into its start-up", kDropReadyMark, PageLoss::noReply, &probe::Snapshot::uiLostNoReply,
         "page lost: no reply after ready; loading it again"},
        {"the page hangs", kHangFor60s, PageLoss::noReply, &probe::Snapshot::uiLostNoReply,
         "page lost: no reply after ready; loading it again"},
    };
    for (const auto& way : ways)
    {
        INFO(way.name);
        LogCapture log;
        const ProbeDelta probes;
        OpenEditor open(pageAt(nav::Page::Gain));
        REQUIRE(open.waitReady());
        REQUIRE(open.shownStep() == "gain");
        if (!open.waitOnScreen())
            SKIP(kNotOnScreen);

        const auto brokenAt = juce::Time::getMillisecondCounter();
        open.run(way.script);
        const bool back = open.waitLoss(1);
        const auto took = static_cast<int>(juce::Time::getMillisecondCounter() - brokenAt);
        INFO("用时 " << took << " ms\n" << log.all());
        REQUIRE(back);
        CHECK_FALSE(open.editor->showingFallback());
        CHECK(open.editor->uiReady());
        CHECK(open.shownStep() == "gain");
        CHECK(open.processor.navState().page == nav::Page::Gain);
        CHECK(open.editor->pageLosses().total() == 1);
        CHECK(open.editor->pageLosses().count(way.why) == 1);
        CHECK(log.count(way.log) == 1);
        CHECK(probes.of(way.counter) == 1);
        CHECK(probes.of(&probe::Snapshot::uiReady) == 2);
        CHECK(probes.of(&probe::Snapshot::uiFallback) == 0);
        if (way.script == kGoBlank)
            CHECK(log.count("navigation to a blank page") >= 1);

        // 回来以后照常盯着，不会接着误判
        open.pump(4000);
        CHECK(open.editor->pageLosses().total() == 1);
        CHECK(open.editor->uiReady());
    }
}

TEST_CASE("a page that keeps getting lost ends on the fallback panel, and retry brings it back",
          "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    const ProbeDelta probes;
    auto config = realPageConfig();
    config.recoveryWindowMs = 10 * 60 * 1000; // 慢机器上三次可能超过一分钟，这里要的是“第三次就停”
    OpenEditor open(pageAt(nav::Page::Quiet), std::move(config));
    REQUIRE(open.waitReady());
    if (!open.waitOnScreen())
        SKIP(kNotOnScreen);

    // 最后一次是卡死：卡死的页面连导航都不理，最能看出面板后面有没有留着它
    for (int i = 1; i <= 3; ++i)
    {
        INFO("第 " << i << " 次\n" << log.all());
        open.run(i < 3 ? kEmptyDocument : kHangFor60s);
        REQUIRE(open.waitLoss(i));
        CHECK(open.editor->showingFallback() == (i == 3));
    }
    INFO(log.all());
    CHECK(log.count("; giving up") == 1);
    CHECK(probes.of(&probe::Snapshot::uiLostBlank) == 2);
    CHECK(probes.of(&probe::Snapshot::uiLostNoReply) == 1);
    CHECK(probes.of(&probe::Snapshot::uiFallback) == 1);
    CHECK(open.fallbackText("fallback.title").isNotEmpty());
    // 写的是“反复中断”，不是“加载完了却起不来”
    const auto message = open.fallbackText("fallback.message");
    const auto isPageLost = [&](UiLang lang) {
        return message == fallbackText(FallbackKind::pageLost, lang, PlatformWebView::kEngine).message;
    };
    CHECK((isPageLost(UiLang::zh) || isPageLost(UiLang::en) || isPageLost(UiLang::fr)));
    const auto details = open.fallbackText("fallback.details");
    CHECK(details.contains("page lost 3 (web process ended 0, no reply 1, blank page 2)"));
    CHECK_FALSE(details.contains("\\"));
    // 网页视图已经丢掉，卡死的页面不在面板后面接着占处理器
    CHECK(open.pump(1000, [&] { return open.editor->browserForTests() == nullptr; }));
    CHECK_FALSE(open.editor->bridgeReady());
    CHECK_FALSE(open.editor->uiReady());
    {
        // 这扇窗口不再算“桥就绪”：此时新开的窗口按冷启动给时间
        const int cold = log.count("cold start");
        const OpenEditor other(pageAt(nav::Page::Gain));
        CHECK(log.count("cold start") == cold + 1);
    }

    // 停在面板上：不再自己重来
    open.pump(3000);
    CHECK(open.editor->showingFallback());
    CHECK(open.editor->pageLosses().total() == 3);

    // 用户点重试：页面回到原来那一页，自动恢复的次数从头算
    REQUIRE(open.clickRetry());
    open.pump(1000, [&] { return !open.editor->showingFallback(); });
    REQUIRE(open.waitReady());
    CHECK(open.shownStep() == "quiet");
    open.run(kEmptyDocument);
    REQUIRE(open.waitLoss(4));
    CHECK_FALSE(open.editor->showingFallback());
    CHECK(open.shownStep() == "quiet");
}

TEST_CASE("a healthy page is left alone, also when it is busy for a while", "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    OpenEditor open(pageAt(nav::Page::Gain));
    REQUIRE(open.waitReady());
    if (!open.waitOnScreen())
        SKIP(kNotOnScreen);
    REQUIRE(open.eval(kCountProbes).toString() == "ok");
    open.pump(15000);
    open.run(kBusyFor3s);
    open.pump(6000);
    open.run(kBusyFor3s);
    open.pump(6000);
    INFO(log.all());
    CHECK(probesAsked(open) >= 5); // 真的一直在问，不是没问才没有误判
    CHECK(open.editor->pageLosses().total() == 0);
    CHECK(open.editor->uiReady());
    CHECK(log.count("page lost") == 0);
}

TEST_CASE("a stalled message thread is not blamed on the page", "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    OpenEditor open(pageAt(nav::Page::Gain));
    REQUIRE(open.waitReady());
    if (!open.waitOnScreen())
        SKIP(kNotOnScreen);
    REQUIRE(open.eval(kCountProbes).toString() == "ok");
    open.pump(2500);
    // 宿主卡住消息线程十秒，比“没有应答”的期限长；接着断断续续地卡，每次放开一小会儿
    juce::Thread::sleep(10000);
    open.pump(1500);
    for (int i = 0; i < 8; ++i)
    {
        juce::Thread::sleep(900);
        juce::MessageManager::getInstance()->runDispatchLoopUntil(1);
    }
    open.pump(2500);
    INFO(log.all());
    CHECK(probesAsked(open) >= 2);
    CHECK(open.editor->pageLosses().total() == 0);
    CHECK(open.editor->uiReady());
    CHECK(open.shownStep() == "gain");
}

TEST_CASE("a stall while the page is being loaded again does not end on the fallback panel",
          "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    const ProbeDelta probes;
    OpenEditor open(pageAt(nav::Page::Gain));
    REQUIRE(open.waitReady());
    if (!open.waitOnScreen())
        SKIP(kNotOnScreen);
    open.run(kEmptyDocument);
    REQUIRE(open.pump(20000, [&] { return open.editor->pageLosses().total() == 1; }));
    REQUIRE_FALSE(open.editor->uiReady());
    // 刚开始重新加载，消息线程就被卡住，比看门狗的整个预算还长；放开以后页面还没有机会加载，不能当成超时
    juce::Thread::sleep(miciri::webview::WebViewHost::kColdLoadBudgetMs +
                        miciri::webview::WebViewHost::kAfterNavBudgetMs);
    const bool back = open.waitReady();
    INFO(log.all());
    CHECK(back);
    CHECK_FALSE(open.editor->showingFallback());
    CHECK(probes.of(&probe::Snapshot::uiFallback) == 0);
    CHECK(open.editor->pageLosses().total() == 1);
    CHECK(open.shownStep() == "gain");
}

TEST_CASE("a slow page is not judged while the host renders offline", "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    OpenEditor open(pageAt(nav::Page::Gain));
    REQUIRE(open.waitReady());
    if (!open.waitOnScreen())
        SKIP(kNotOnScreen);
    REQUIRE(open.eval(kCountProbes).toString() == "ok");
    open.processor.setNonRealtime(true);
    open.pump(200);
    REQUIRE(open.processor.offlineRendering());
    open.run("setTimeout(function(){var t=performance.now();while(performance.now()-t<10000){}},0);");
    open.pump(12000);
    INFO(log.all());
    CHECK(probesAsked(open) >= 1); // 离线渲染时照样问，只是不数没有应答的次数
    CHECK(open.editor->pageLosses().total() == 0);
    CHECK(open.editor->uiReady());
    open.processor.setNonRealtime(false);
}

TEST_CASE("nothing is judged while the window cannot be seen, and the page is recovered once it can",
          "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    const auto onScreen = [](const OpenEditor& open) {
        return miciri::webview::PlatformWebView::windowOnScreen(*open.editor);
    };
    enum class Way
    {
        hidden, // 插件窗口自己隐藏
        minimised, // 插件窗口是顶层窗口，被最小化
        hostMinimised // 插件窗口是宿主窗口里的子窗口，宿主窗口被最小化
    };
    for (const auto way : {Way::hidden, Way::minimised, Way::hostMinimised})
    {
        INFO((way == Way::hidden ? "隐藏" : way == Way::minimised ? "最小化" : "宿主窗口最小化"));
        LogCapture log;
        std::unique_ptr<HostWindow> host;
        if (way == Way::hostMinimised)
            host = std::make_unique<HostWindow>();
        OpenEditor open(pageAt(nav::Page::Gain), realPageConfig(), host.get());
        REQUIRE(open.waitReady());
        if (!open.waitOnScreen())
            SKIP(kNotOnScreen);

        auto* const minimisable = way == Way::hostMinimised ? host->getPeer() : open.editor->getPeer();
        if (way != Way::hidden)
        {
            minimisable->setMinimised(true);
            if (!open.pump(3000, [&] { return !onScreen(open); }))
            {
                WARN("这扇窗口最小化不了，跳过这一种");
                continue;
            }
        }
        else
            open.editor->setVisible(false);
        CHECK_FALSE(onScreen(open));
#if JUCE_WINDOWS
        // Windows 上子窗口自己并不知道宿主窗口被最小化了，所以要看最外层的窗口；macOS 上 JUCE 问的就是宿主的那扇窗口
        if (way == Way::hostMinimised)
            CHECK(open.editor->isShowing());
#endif
        // 隐藏时页面留着、不换成空白页（withKeepPageLoadedWhenBrowserIsHidden）
        open.pump(1500);
        const auto shell = open.eval("document.getElementById('shell')?'here':'gone'").toString();
        if (shell != "here")
            WARN("窗口看不见时脚本的回执是「" << shell.toStdString() << "」");
        CHECK(log.count("navigation to a blank page") == 0);

        open.run(kDropReadyMark);
        open.run(kEmptyDocument);
        open.pump(10000);
        CHECK(open.editor->pageLosses().total() == 0);

        if (way != Way::hidden)
            minimisable->setMinimised(false);
        else
            open.editor->setVisible(true);
        INFO(log.all());
        REQUIRE(open.waitLoss(1));
        CHECK_FALSE(open.editor->showingFallback());
        CHECK(open.shownStep() == "gain");
    }
}

TEST_CASE("closing the window while a probe is unanswered is safe", "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    // 页面卡两秒：探问一定发出去了、还没有回执。关掉以后接着跑消息循环，等晚到的回执（或销毁时的出错回执）过去。
    // 三次关在不同的时刻，最后一次关在刚恢复、新页面还没起来的时候。
    for (const int closeAfterMs : {1100, 1600, 0})
    {
        OpenEditor open(pageAt(nav::Page::Gain));
        REQUIRE(open.waitReady());
        if (!open.waitOnScreen())
            SKIP(kNotOnScreen);
        if (closeAfterMs > 0)
        {
            open.run("setTimeout(function(){var t=performance.now();while(performance.now()-t<2000){}},0);");
            open.pump(closeAfterMs);
        }
        else
        {
            open.run(kEmptyDocument);
            CHECK(open.pump(20000, [&] { return open.editor->pageLosses().total() == 1; }));
        }
        open.editor.reset();
        open.pump(2500);
    }
    SUCCEED("没有崩");
}

TEST_CASE("a measurement in progress survives the recovery and the page returns to it", "[plugin][editor][recovery]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);
    using miciri::core::StepId;
    using miciri::core::StepStatus;

    LogCapture log;
    OpenEditor open(pageAt(nav::Page::Position));
    REQUIRE(open.waitReady());
    if (!open.waitOnScreen())
        SKIP(kNotOnScreen);
    auto& session = open.processor.session();
    REQUIRE(
        open.pump(5000, [&] { return session.startStep(StepId::Position) == miciri::session::Session::Start::Ok; }));
    const auto status = [&] { return session.view().steps[static_cast<std::size_t>(StepId::Position)].status; };
    REQUIRE(open.pump(2000, [&] { return status() == StepStatus::Running; }));
    REQUIRE(open.shownStep() == "position");
    // 测量进行中，页面换成大字的那一屏
    const char* const kBigScreen = "document.getElementById('shell').getAttribute('data-remote')";
    REQUIRE(open.pump(5000, [&] { return open.eval(kBigScreen).toString() == "1"; }));

    open.run(kEmptyDocument);
    bool everStopped = false;
    REQUIRE(open.pump(kReadyWaitMs, [&] {
        everStopped = everStopped || status() != StepStatus::Running;
        return open.editor->pageLosses().total() == 1 && open.editor->uiReady();
    }));
    open.pump(1000);
    INFO(log.all());
    CHECK_FALSE(everStopped);
    CHECK(status() == StepStatus::Running);
    CHECK(open.eval(kBigScreen).toString() == "1"); // 回到的是正在测的那一屏，不是准备页
    CHECK(open.processor.navState().page == nav::Page::Position);
    CHECK_FALSE(open.editor->showingFallback());
}

TEST_CASE("turning to the direction page from a focused entry does not overshoot", "[plugin][editor][recovery][flow]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    // 先把焦点放到入口上再点，等翻页动画走完，叠卡自己的滚动位置要是 0：它是裁切用的容器，滚走了卡片就停在错的位置。
    struct Entry
    {
        const char* name;
        nav::Page from;
        const char* selector;
    };
    const Entry entries[] = {
        {"在连接页点叠卡下面露出的指向", nav::Page::Connect, ".main > .stk .stk__peek[data-step=\"direction\"]"},
        {"在增益页点叠卡上面露出的指向", nav::Page::Gain, ".main > .stk .stk__peek[data-step=\"direction\"]"},
        {"在增益页点步骤条上的指向", nav::Page::Gain, "#steps button[data-step=\"direction\"]"},
    };
    for (const auto& entry : entries)
    {
        INFO(entry.name);
        OpenEditor open(pageAt(entry.from));
        REQUIRE(open.waitReady());
        if (!open.waitOnScreen())
            SKIP(kNotOnScreen);
        open.pump(800);
        const auto clicked = open.eval(juce::String("(function(){var b=document.querySelector('") + entry.selector +
                                       "');if(!b)return 'missing';b.focus();b.click();return 'ok';})()")
                                 .toString();
        REQUIRE(clicked == "ok");
        // 按动画的状态等，不按固定时间：机器慢时动画起步晚、走得久。走完再停一会儿，看停稳以后的位置
        const auto running = [&open] {
            return static_cast<int>(
                open.eval("document.getAnimations().filter(function(a){return a.effect&&a.effect.target&&"
                          "a.effect.target.classList.contains('stk__track')&&a.playState==='running'}).length"));
        };
        const bool settled = open.pump(10000, [&] { return open.shownStep() == "direction" && running() == 0; });
        open.pump(300);
        const auto where = open.eval("(function(){var s=document.querySelector('.main > .stk');"
                                     "var c=s.querySelector('.stk__cur');"
                                     "return s.scrollTop+' '+(c?c.scrollTop:-1);})()")
                               .toString();
        INFO("停在 " << open.shownStep().toStdString() << "，还在走的翻页动画 " << running() << "，叠卡滚动与卡片滚动 "
                     << where.toStdString());
        CHECK(settled); // 不成立：动画没走完，不是滑过头
        CHECK(where == "0 0"); // 不成立：滑过头
    }
}
#endif
