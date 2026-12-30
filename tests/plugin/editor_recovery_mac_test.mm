// SPDX-License-Identifier: GPL-3.0-or-later
//
// 只在 macOS 编：真的把自己的网页进程杀掉，看编辑器收到系统的终止通知、换一个新的网页视图、停在原来那一页；
// 连着没了几次就切兜底面板。另有一例不判红，关掉我们的处理，把 WebKit 自己怎么做打出来，给对照用；
// 它要在没装过处理的进程里跑，所以标签单列、在 ctest 里单独登记一条（见 CMakeLists.txt）。
// 进程号取自 WKWebView 的非公开属性 _webProcessIdentifier，取不到就 SKIP；插件本身不用它。
// 只杀这个测试自己开的窗口所属的网页进程。没有显示器、开不了窗时 SKIP。
#include <catch2/catch_test_macros.hpp>

#include <juce_gui_extra/juce_gui_extra.h>

#if defined(MICIRI_HAVE_WEB_ASSETS)
#include "EditorTestSupport.h"
#include "plugin/WebProcessWatch.h"

#include <cerrno>
#include <csignal>
#include <cstring>
#include <iostream>
#include <string>
#include <sys/types.h>

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

namespace
{
using namespace miciri::editor_test;
using miciri::webview::PageLoss;
namespace nav = miciri::nav;
namespace probe = miciri::probe;

NSView* nativeViewOf(const OpenEditor& open)
{
    const auto* browser = open.editor->browserForTests(); // 显示兜底面板时没有网页视图
    return browser != nullptr ? static_cast<NSView*>(miciri::webview::nativeWebViewOf(*browser)) : nil;
}

// 网页进程号；取不到、或进程此刻不在时返回 0。
pid_t webProcessOf(const OpenEditor& open)
{
    NSView* view = nativeViewOf(open);
    const SEL selector = sel_registerName("_webProcessIdentifier");
    if (view == nil || ![view respondsToSelector:selector])
        return 0;
    return reinterpret_cast<pid_t (*)(id, SEL)>(&objc_msgSend)(view, selector);
}

nav::State gainPage()
{
    nav::State s;
    s.page = nav::Page::Gain;
    return s;
}

// 杀掉这扇窗口的网页进程；杀不了时说明原因。
std::string killWebProcess(const OpenEditor& open)
{
    const auto pid = webProcessOf(open);
    if (pid <= 0)
        return "取不到网页进程号";
    if (kill(pid, SIGKILL) != 0)
        return std::string("杀不掉网页进程：") + std::strerror(errno);
    return {};
}

double alphaOf(const OpenEditor& open)
{
    NSView* view = nativeViewOf(open);
    return view != nil ? static_cast<double>([view alphaValue]) : -1.0;
}
} // namespace

TEST_CASE("the page comes back where it was after its web process is killed", "[plugin][editor][recovery][mac]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    // ctest 只留通过的测试前面一小段输出；见到这个词就整份留着，CI 的报告里才看得出下面几例是跑了还是跳过了
    std::cout << "CTEST_FULL_OUTPUT\n";
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    const auto before = probe::counters().snapshot();
    OpenEditor open(gainPage());
    CHECK(alphaOf(open) == 0.0); // 首帧之前是透明的，露出占位底色
    REQUIRE(open.waitReady());
    CHECK(open.pump(10000, [&] { return alphaOf(open) == 1.0; }));
    REQUIRE(open.shownStep() == "gain");

    const auto first = webProcessOf(open);
    const auto problem = killWebProcess(open);
    if (!problem.empty())
        SKIP(problem);
    const auto killedAt = juce::Time::getMillisecondCounter();
    const bool back = open.waitLoss(1);
    const auto took = static_cast<int>(juce::Time::getMillisecondCounter() - killedAt);
    INFO("用时 " << took << " ms\n" << log.all());
    REQUIRE(back);
    CHECK_FALSE(open.editor->showingFallback());
    CHECK(open.editor->uiReady());
    CHECK(open.shownStep() == "gain");
    CHECK(open.processor.navState().page == nav::Page::Gain);
    CHECK(open.editor->pageLosses().total() == 1);
    CHECK(open.editor->pageLosses().count(PageLoss::processEnded) == 1);
    CHECK(log.count("page lost: web process ended after ready; loading it again") == 1);
    const auto second = webProcessOf(open);
    CHECK(second > 0);
    CHECK(second != first);
    // 新页面要露出来：一直透明的话，窗口上只有占位底色
    CHECK(open.pump(10000, [&] { return alphaOf(open) == 1.0; }));
    const auto after = probe::counters().snapshot();
    CHECK(after.uiLostProcess - before.uiLostProcess == 1);
    CHECK(after.uiReady - before.uiReady == 2);
    CHECK(after.uiFallback - before.uiFallback == 0);
    WARN("网页进程被杀到页面重新启动完成：" << took << " ms；窗口露在屏幕上："
                                            << miciri::webview::PlatformWebView::windowOnScreen(*open.editor));
}

TEST_CASE("a web process that keeps getting killed ends on the fallback panel", "[plugin][editor][recovery][mac]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    auto config = realPageConfig();
    config.recoveryWindowMs = 10 * 60 * 1000; // 慢机器上三次可能超过一分钟
    OpenEditor open(gainPage(), std::move(config));
    REQUIRE(open.waitReady());
    for (int i = 1; i <= 3; ++i)
    {
        INFO("第 " << i << " 次\n" << log.all());
        const auto problem = killWebProcess(open);
        if (!problem.empty() && i == 1)
            SKIP(problem);
        REQUIRE(problem.empty());
        REQUIRE(open.waitLoss(i));
        CHECK(open.editor->showingFallback() == (i == 3));
    }
    INFO(log.all());
    CHECK(
        open.fallbackText("fallback.details").contains("page lost 3 (web process ended 3, no reply 0, blank page 0)"));

    REQUIRE(open.clickRetry());
    open.pump(1000, [&] { return !open.editor->showingFallback(); });
    REQUIRE(open.waitReady());
    CHECK(open.shownStep() == "gain");
}

TEST_CASE("two windows each hear about their own web process only", "[plugin][editor][recovery][mac]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    LogCapture log;
    OpenEditor one(gainPage());
    REQUIRE(one.waitReady());
    OpenEditor two(gainPage());
    REQUIRE(two.waitReady());
    const auto pidOne = webProcessOf(one);
    const auto pidTwo = webProcessOf(two);
    if (pidOne <= 0 || pidTwo <= 0)
        SKIP("取不到网页进程号");
    if (pidOne == pidTwo)
        SKIP("两扇窗口共用一个网页进程，分不开");
    REQUIRE(killWebProcess(two).empty());
    // 两扇窗口的音频与消息循环在同一个线程上，等 two 时 one 的定时器照走
    REQUIRE(two.waitLoss(1));
    INFO(log.all());
    CHECK(two.editor->pageLosses().count(PageLoss::processEnded) == 1);
    CHECK(two.editor->uiReady());
    CHECK(one.editor->pageLosses().count(PageLoss::processEnded) == 0);
    CHECK(one.editor->uiReady());
}

TEST_CASE("diagnostic only: what WebKit does by itself when its web process is killed",
          "[plugin][editor][mac][webkit-default]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP(kNoWindow);

    // 整份输出留在 CI 的报告里，理由同上
    std::cout << "CTEST_FULL_OUTPUT\n";
    LogCapture log;
    auto config = realPageConfig();
    config.recoverPage = false;
    OpenEditor open(gainPage(), std::move(config));
    // JUCE 的代理类整个进程只有一个，补上去的方法拿不掉：同一个进程里只要开过一扇带处理的窗口，WebKit 就当作
    // 通知有人处理了，不再自己重新加载，量到的会正好相反
    NSView* view = nativeViewOf(open);
    if (view == nil)
        SKIP("取不到 WKWebView");
    id delegate = [static_cast<WKWebView*>(view) navigationDelegate];
    if (delegate == nil || [delegate respondsToSelector:@selector(webViewWebContentProcessDidTerminate:)])
        SKIP("这个进程里的代理类已经补过方法，量不到 WebKit 自己的做法；要单独跑这一例（标签 [webkit-default]）");
    if (!open.waitReady())
        SKIP("页面没有启动完成，没法对照");
    // 只打印，不判对错：各个系统版本自己的做法不一样
    for (int i = 1; i <= 3; ++i)
    {
        const auto from = webProcessOf(open);
        const auto problem = killWebProcess(open);
        if (!problem.empty())
        {
            WARN("第 " << i << " 次：" << problem);
            break;
        }
        open.pump(12000);
        const auto to = webProcessOf(open);
        const auto page = open.eval("location.href+' '+document.documentElement.getAttribute('data-ready')+' '+"
                                    "(document.getElementById('shell')?'shell':'no shell')");
        WARN("第 " << i << " 次，没有我们的处理，12 秒后：网页进程 "
                   << (to <= 0      ? "没有"
                       : to == from ? "没变"
                                    : "换了新的")
                   << "，页面 " << (page.isVoid() ? std::string("没有回执") : page.toString().toStdString()));
    }
    WARN("日志：\n" << log.all());
    SUCCEED("只作对照");
}
#endif
