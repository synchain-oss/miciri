// SPDX-License-Identifier: GPL-3.0-or-later
//
// macOS：网页内容进程终止的通知（崩溃、被系统因内存不足收走都算）。JUCE 8.0.8 的导航代理没有实现
// webViewWebContentProcessDidTerminate:，
// 这种情况下 WebKit 自己重新载入一次，再终止就不管了，窗口停在白屏，宿主也不知道。
// 实现在 PlatformWebViewMac.mm：给 JUCE 的代理类补上这个方法。补上以后 WebKit 不再自己重新载入，由 WebViewHost 重来。
// 别的平台没有对应的通知可接（JUCE 不给出 WebView2 的原生指针），这个类什么都不做，靠定期探问发现（PageWatch.h）。
#pragma once

#include <juce_gui_extra/juce_gui_extra.h>

#include <functional>
#include <utility>

namespace miciri::webview
{
// 盯着一个网页组件的内容进程。要在网页组件之前销毁；销毁之后到的通知不再转发。只在消息线程用。
class WebProcessWatch
{
public:
#if JUCE_MAC
    // onEnded 在系统的回调里直接调用：里面只许记下来，不许销毁网页组件。
    WebProcessWatch(juce::WebBrowserComponent& browser, std::function<void()> onEnded);
    ~WebProcessWatch();

    // 装没装上。装不上时 WebKit 照它自己的办法处理，另有定期探问兜着。
    bool installed() const noexcept { return view_ != nullptr; }
#else
    WebProcessWatch(juce::WebBrowserComponent&, std::function<void()>) {}

    bool installed() const noexcept { return false; }
#endif

private:
#if JUCE_MAC
    const void* view_ = nullptr;
#endif

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(WebProcessWatch)
};

#if JUCE_MAC
// 网页组件里的 WKWebView；找不到返回空。返回 void* 是为了头文件里不带 Cocoa。
void* nativeWebViewOf(const juce::WebBrowserComponent& browser);
#endif
} // namespace miciri::webview
