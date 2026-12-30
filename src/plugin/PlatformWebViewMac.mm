// SPDX-License-Identifier: GPL-3.0-or-later
//
// macOS 一侧要用 Objective-C 的部分：网页内容进程终止的通知（见 WebProcessWatch.h）与“窗口此刻露没露在屏幕上”。
// 只在 macOS 的构建里编。和 JUCE 模块一样用手动引用计数编译（工程里没有开 ARC）；这里只借用 JUCE 持有的对象，
// 不 retain、不 release。
#include "PlatformWebView.h"
#include "WebProcessWatch.h"

#include <unordered_map>

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

namespace miciri::webview
{
namespace
{
// 哪个 WKWebView 的通知转给谁。代理类整个二进制只有一个、所有实例共用，补上的方法靠它分清是哪扇窗口的。
// 编辑器先销毁、通知后到：表里已经没有这一项，什么都不做。只在主线程读写。
std::unordered_map<const void*, std::function<void()>>& listeners()
{
    static std::unordered_map<const void*, std::function<void()>> map;
    return map;
}

// 补到代理类上的 webViewWebContentProcessDidTerminate:
void contentProcessDidTerminate(id, SEL, WKWebView* view)
{
    const auto found = listeners().find(view);
    if (found == listeners().end())
        return;
    const auto notify = found->second; // 先复制：回调里若改了这张表，正在执行的函数对象不能跟着没了
    notify();
}

WKWebView* webViewIn(const juce::WebBrowserComponent& browser)
{
    // JUCE 把 WKWebView 放在一个 NSViewComponent 里，它是网页组件的子组件，构造完就在，不用等窗口上屏
    for (auto* child : browser.getChildren())
    {
        const auto* holder = dynamic_cast<const juce::NSViewComponent*>(child);
        if (holder == nullptr)
            continue;
        id view = static_cast<id>(holder->getView());
        if ([view isKindOfClass:[WKWebView class]])
            return static_cast<WKWebView*>(view);
    }
    return nil;
}

// 给 JUCE 的代理类补上方法。JUCE 的类名每个二进制带一串随机后缀，所以改它不会碰到别的插件；
// 类只有一个，第二扇窗口再来时 class_addMethod 什么都不做，看到的已经是同一个实现。
// 以后的 JUCE 若自己实现了这个方法，这里不覆盖，返回 false。
bool addTerminationHandler(WKWebView* view)
{
    id delegate = [view navigationDelegate];
    if (delegate == nil)
        return false;
    Class cls = object_getClass(delegate);
    const SEL selector = @selector(webViewWebContentProcessDidTerminate:);
    const IMP handler = reinterpret_cast<IMP>(&contentProcessDidTerminate);
    class_addMethod(cls, selector, handler, "v@:@");
    if (class_getMethodImplementation(cls, selector) != handler)
        return false;
    // WebKit 在设代理的那一刻就查好并记下代理实现了哪些方法，所以补完要重新设一次。
    [view setNavigationDelegate:nil];
    [view setNavigationDelegate:delegate];
    return true;
}
} // namespace

void* nativeWebViewOf(const juce::WebBrowserComponent& browser)
{
    return webViewIn(browser);
}

WebProcessWatch::WebProcessWatch(juce::WebBrowserComponent& browser, std::function<void()> onEnded)
{
    WKWebView* view = webViewIn(browser);
    if (view == nil || !addTerminationHandler(view))
        return;
    view_ = view;
    listeners()[view_] = std::move(onEnded);
}

WebProcessWatch::~WebProcessWatch()
{
    if (view_ != nullptr)
        listeners().erase(view_);
}

// WebKit 自己也按这几样决定要不要让页面歇着：窗口在不在、有没有被完全盖住、最小化、在别的桌面、屏幕锁着。
bool PlatformWebView::windowOnScreen(const juce::Component& component)
{
    if (!component.isShowing())
        return false;
    const auto* peer = component.getPeer();
    if (peer == nullptr)
        return false;
    NSView* view = static_cast<NSView*>(peer->getNativeHandle());
    NSWindow* window = [view window];
    if (window == nil || ![window isVisible])
        return false;
    return ([window occlusionState] & NSWindowOcclusionStateVisible) != 0;
}
} // namespace miciri::webview
