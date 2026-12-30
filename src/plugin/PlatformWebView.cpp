// SPDX-License-Identifier: GPL-3.0-or-later
// Derived from synchain-oss/rinne; see upstream/plugin.json
//
// 平台 WebView 差异的实现部分（用户数据目录、可写性探针、各平台的提示文案）。

#include "PlatformWebView.h"

#if JUCE_WINDOWS

struct HWND__;
extern "C" unsigned long __stdcall GetCurrentProcessId();
extern "C" int __stdcall IsWindowVisible(HWND__* window);
extern "C" int __stdcall IsIconic(HWND__* window);
extern "C" HWND__* __stdcall GetAncestor(HWND__* window, unsigned int flags);
#else
#include <unistd.h>
#endif

namespace miciri::webview
{
namespace
{
int currentProcessId()
{
#if JUCE_WINDOWS
    return static_cast<int>(GetCurrentProcessId());
#else
    return static_cast<int>(::getpid());
#endif
}
} // namespace

int PlatformWebView::processId()
{
    return currentProcessId();
}

#if !JUCE_MAC
// Windows：插件窗口是宿主窗口的子窗口，最小化要看最外层的那个（IsWindowVisible 已经包括各级父窗口有没有隐藏）。
// 被别的窗口盖住时不管：WebView2 照常执行脚本、照常回执。macOS 的实现在 PlatformWebViewMac.mm。
bool PlatformWebView::windowOnScreen(const juce::Component& component)
{
    if (!component.isShowing())
        return false;
#if JUCE_WINDOWS
    constexpr unsigned int kRootWindow = 2; // GA_ROOT
    const auto* peer = component.getPeer();
    auto* window = peer != nullptr ? static_cast<HWND__*>(peer->getNativeHandle()) : nullptr;
    return window != nullptr && IsWindowVisible(window) != 0 && IsIconic(GetAncestor(window, kRootWindow)) == 0;
#else
    return true;
#endif
}
#endif

// 用户数据目录固定在本机应用数据下：所有实例、所有宿主进程共用这一个，不按进程拆开。
//
// WebView2 的浏览器进程组按用户数据目录共享：同一个目录就接入同一组 msedgewebview2.exe，请求来自同一进程还是
// 另一个进程都一样：两个宿主进程（比如两个不同的 DAW）同时开着 Miciri 时，后开的那个接入已经在跑的浏览器进程。
// 失败条件只有一个：环境选项与那组进程已有的不一致（控制器创建返回 ERROR_INVALID_STATE），和“来自另一个进程”无关。
// 本插件的环境选项是常量（JUCE 用默认选项创建环境，目录又是固定的），所有进程拿到的完全一致，所以可以安全共享。
// 这一条是用两个独立的小测试程序对拍出来的，没有在两个真实 DAW 同时开着时验证过：两个进程同一目录、默认选项，
// 同时创建与先后创建都成功，共用一个浏览器进程；第二个进程换一个浏览器参数，环境创建成功、控制器创建失败（0x8007139F）。
//
// 不按进程拆开的理由：每个目录各起一整套浏览器进程，进程组不再复用，每多开一个宿主就多一整套进程、内存与句柄；
// 还会留下残留目录，清理时要判断所属进程是否已退出，删错一个正在用的目录会让别的宿主里的窗口出问题。
// 目录放在 LocalAppData 而不是 Temp（磁盘清理可能在会话中途删掉它），也不是 Roaming（缓存会随漫游配置同步）。
// 目录里只有网页缓存，见 docs/PRIVACY.md。万一仍然创建失败，构造期的可写性探针（probeUserDataFolder）与
// “导航从未开始”的说明面板（StartupText 里的 envNotStarted 文案）会如实说出来。
//
// 维护约束：“选项一致”是靠 JUCE 的默认值保证的。升级钉版的 JUCE、或以后自己传环境选项（浏览器参数、语言等）之前，
// 先想清楚：新旧两个版本的 Miciri 同时开在两个宿主里时，选项就不一致了，后开的会创建失败。
// 那时要把选项的标识带进数据目录名，让不同选项各用各的目录。
juce::File PlatformWebView::makeUserDataFolder()
{
#if JUCE_WINDOWS

    return juce::File::getSpecialLocation(juce::File::windowsLocalAppData)
        .getChildFile("Synchain")
        .getChildFile("Miciri")
        .getChildFile("WebView2");
#else
    return {};
#endif
}

juce::String PlatformWebView::plainAsciiDetail(const juce::String& text, int maxLength)
{
    const auto trimmed = text.trim();
    if (trimmed.isEmpty() || trimmed.length() > maxLength)
        return {};
    for (const auto ch : trimmed)
    {
        if (ch < 0x20 || ch > 0x7e)
            return {};
    }
    return trimmed;
}

// 构造期的可写性探针：返回的文字不含路径，可以放进兜底面板。
juce::String PlatformWebView::probeUserDataFolder(const juce::File& folder)
{
    if (folder == juce::File())
        return {};

    const auto result = folder.createDirectory();
    if (result.failed())
    {
        const auto detail = plainAsciiDetail(result.getErrorMessage());
        return detail.isEmpty() ? juce::String("user-data folder not creatable")
                                : "user-data folder not creatable: " + detail;
    }

    const auto probe = folder.getChildFile(".miciri-write-probe");
    if (!probe.replaceWithText("ok"))
        return "user-data folder not writable";
    probe.deleteFile();
    return {};
}

#if JUCE_WEB_BROWSER
juce::WebBrowserComponent::Options PlatformWebView::makeWebViewOptions(juce::WebBrowserComponent::Options options,
                                                                       const juce::File& userDataFolder)
{
#if JUCE_WINDOWS
    using WBC = juce::WebBrowserComponent;
    WBC::Options::WinWebView2 wv2;
    wv2 = wv2.withUserDataFolder(userDataFolder);

    wv2 = wv2.withBackgroundColour(shellBackdropMid());
    options = options.withBackend(WBC::Options::Backend::webview2).withWinWebView2Options(wv2);
#else
    juce::ignoreUnused(userDataFolder);
#endif
    return options;
}
#endif

const char* PlatformWebView::runtimeDownloadUrl()
{
    return "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
}

int PlatformWebView::majorVersionOf(const juce::String& version)
{
    const auto head = version.trim().upToFirstOccurrenceOf(".", false, false).trim();
    if (head.isEmpty() || !head.containsOnly("0123456789"))
        return -1;
    return head.getIntValue();
}

PlatformWebView::BackgroundColourSupport PlatformWebView::backgroundColourSupport(const RuntimeInfo& info)
{
    if (info.status == RuntimeStatus::missing)
        return BackgroundColourSupport::unknown;

    const int major = majorVersionOf(info.version);
    if (major < 0)
        return BackgroundColourSupport::unknown;

    return major >= kBackgroundColourMinRuntimeMajor ? BackgroundColourSupport::available
                                                     : BackgroundColourSupport::unavailable;
}

juce::String PlatformWebView::runtimeDiagnosticsField(const RuntimeInfo& info, Engine engine)
{
    if (engine == Engine::webView2)
        return "WebView2 " + (info.version.isNotEmpty() ? info.version : juce::String("not found"));

    return "WebKit (system)";
}

juce::String PlatformWebView::backgroundColourDiagnostics(const RuntimeInfo& info, Engine engine)
{
    if (engine != Engine::webView2)
        return {};

    using Support = BackgroundColourSupport;
    const auto support = backgroundColourSupport(info);
    const juce::String version = info.version.isNotEmpty() ? info.version : juce::String("unknown");

    const juce::String argb =
        juce::String::toHexString(static_cast<int>(shellBackdropMid().getARGB())).paddedLeft('0', 8);

    const juce::String floor = juce::String(kBackgroundColourMinRuntimeMajor);
    if (support == Support::available)
        return "webview2 default background: available -- ICoreWebView2Controller2 inferred present "
               "(from runtime " +
               version + " >= major " + floor + ", not directly observed), JUCE puts argb " + argb;
    if (support == Support::unavailable)
        return "webview2 default background: UNAVAILABLE -- ICoreWebView2Controller2 inferred absent "
               "(from runtime " +
               version + " < major " + floor + ", not directly observed), JUCE drops argb " + argb + " silently";
    if (info.status == RuntimeStatus::missing)

        return "webview2 default background: unknown (no WebView2 runtime detected)";
    return "webview2 default background: unknown (runtime version " + version + " not parsable)";
}

juce::String PlatformWebView::userDataFolderDisplay(const juce::File& folder, bool basenameOnly)
{
    if (folder == juce::File())
        return "(not used)";
    return basenameOnly ? folder.getFileName() : folder.getFullPathName();
}
} // namespace miciri::webview
