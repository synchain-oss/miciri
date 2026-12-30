// SPDX-License-Identifier: GPL-3.0-or-later
//
// 兜底面板文案与启动阶段记录的实现。中文与法语串一律经 fromUTF8 构造：juce::String 的 const char* 构造只收 ASCII。
// 法语的窄不换行空格（U+202F）用宏拼进字面量：直接写字符在源码里看不见，十六进制转义又会吞掉后面的十六进制字符。
#include "StartupText.h"

namespace miciri::webview
{
namespace
{
#define MICIRI_NNBSP "\xE2\x80\xAF"

juce::String utf8(const char* text)
{
    return juce::String::fromUTF8(text);
}

juce::String messageZh(FallbackKind kind, WebEngine engine)
{
    const bool wv2 = (engine == WebEngine::webView2);
    switch (kind)
    {
    case FallbackKind::missingRuntime:
        return wv2 ? utf8("没有找到 Microsoft Edge WebView2 运行时，完整界面无法加载。\n"
                          "安装运行时再重新打开插件窗口。")
                   : utf8("系统网页视图（WebKit）不可用，完整界面无法加载。\n"
                          "更新 macOS 后再重新打开插件窗口。");
    case FallbackKind::runtimeTooOld:
        return wv2 ? utf8("已安装的 Microsoft Edge WebView2 运行时太旧，不兼容此插件。\n"
                          "更新到新版（Evergreen）运行时，再重新打开插件窗口。")
                   : utf8("系统网页视图（WebKit）版本太低，完整界面无法加载。\n"
                          "更新 macOS 后再重新打开插件窗口。");
    case FallbackKind::pageMissing:
        return utf8("这个版本的插件里缺少界面页面。\n"
                    "请重新安装插件；如果问题没有解决，请把下面的诊断信息反馈给我们。");
    case FallbackKind::bootError:
        return utf8("插件界面启动失败（页面脚本出错）。\n"
                    "点“重试”；如果持续出现，请把下面的诊断信息反馈给我们。");
    case FallbackKind::envNotStarted:
        return wv2 ? utf8("WebView2 环境没有启动（页面导航一直没开始）。\n"
                          "常见原因：用户数据目录不可写，或被另一个用不同网页视图设置打开它的程序占着；\n"
                          "也可能是宿主拦住了 msedgewebview2.exe 子进程。")
                   : utf8("系统网页视图（WebKit）没有启动（页面导航一直没开始）。\n"
                          "常见原因：宿主拦住了 WebKit 的网页内容进程，或系统内存不足。\n"
                          "点“重试”，或关掉插件窗口再打开。");
    case FallbackKind::navStalled:
        return utf8("页面开始加载了，但无法完成加载。\n"
                    "点“重试”，或关掉插件窗口再打开。");
    case FallbackKind::pageLost:
        return utf8("插件界面反复中断，已停止自动恢复。\n"
                    "点“重试”；如果持续出现，请把下面的诊断信息反馈给我们。");
    case FallbackKind::bridgeStalled:
    default:
        return utf8("页面已加载，但插件界面无法完成启动。\n"
                    "点“重试”；如果持续出现，请把下面的诊断信息反馈给我们。");
    }
}

juce::String messageEn(FallbackKind kind, WebEngine engine)
{
    const bool wv2 = (engine == WebEngine::webView2);
    switch (kind)
    {
    case FallbackKind::missingRuntime:
        return wv2 ? "Microsoft Edge WebView2 Runtime was not found, so the full UI cannot load.\n"
                     "Install the runtime, then reopen this plugin window."
                   : "The system web view (WebKit) is not available, so the full UI cannot load.\n"
                     "Update macOS, then reopen this plugin window.";
    case FallbackKind::runtimeTooOld:
        return wv2 ? "The installed Microsoft Edge WebView2 Runtime is too old and is not compatible with this "
                     "plugin.\n"
                     "Update to the latest (Evergreen) runtime, then reopen this plugin window."
                   : "The system web view (WebKit) is too old, so the full UI cannot load.\n"
                     "Update macOS, then reopen this plugin window.";
    case FallbackKind::pageMissing:
        return "The UI page is missing from this build of the plugin.\n"
               "Reinstall the plugin; if the problem is not resolved, report the diagnostics below.";
    case FallbackKind::bootError:
        return "The plugin UI failed to start (front-end script error).\n"
               "Click Retry; if it keeps happening, report the diagnostics below.";
    case FallbackKind::envNotStarted:
        return wv2 ? "The WebView2 environment did not start (no navigation ever began).\n"
                     "This is usually the user-data folder being unwritable or held by another program that\n"
                     "opened it with different web view settings, or the host blocking the msedgewebview2.exe\n"
                     "child process."
                   : "The system web view (WebKit) did not start (no navigation ever began).\n"
                     "This is usually the host blocking the WebKit web content process, or the\n"
                     "system running low on memory. Click Retry, or close and reopen this plugin window.";
    case FallbackKind::navStalled:
        return "The page started loading but cannot finish loading.\n"
               "Click Retry, or close and reopen this plugin window.";
    case FallbackKind::pageLost:
        return "The plugin UI kept stopping, so it is no longer reloaded automatically.\n"
               "Click Retry; if it keeps happening, report the diagnostics below.";
    case FallbackKind::bridgeStalled:
    default:
        return "The page loaded, but the plugin UI cannot finish starting up.\n"
               "Click Retry; if it keeps happening, report the diagnostics below.";
    }
}

juce::String messageFr(FallbackKind kind, WebEngine engine)
{
    const bool wv2 = (engine == WebEngine::webView2);
    switch (kind)
    {
    case FallbackKind::missingRuntime:
        return wv2 ? utf8("Le runtime Microsoft Edge WebView2 est introuvable" MICIRI_NNBSP
                          ": l’interface complète ne peut pas se charger.\n"
                          "Installez le runtime, puis rouvrez la fenêtre du plugin.")
                   : utf8("La vue web du système (WebKit) n’est pas disponible" MICIRI_NNBSP
                          ": l’interface complète ne peut pas se charger.\n"
                          "Mettez à jour macOS, puis rouvrez la fenêtre du plugin.");
    case FallbackKind::runtimeTooOld:
        return wv2 ? utf8("Le runtime Microsoft Edge WebView2 installé est trop ancien et n’est pas compatible "
                          "avec ce plugin.\n"
                          "Passez à la dernière version (Evergreen) du runtime, puis rouvrez la fenêtre du plugin.")
                   : utf8("La vue web du système (WebKit) est trop ancienne" MICIRI_NNBSP
                          ": l’interface complète ne peut pas se charger.\n"
                          "Mettez à jour macOS, puis rouvrez la fenêtre du plugin.");
    case FallbackKind::pageMissing:
        return utf8("La page de l’interface est absente de cette version du plugin.\n"
                    "Réinstallez le plugin" MICIRI_NNBSP
                    "; si le problème n’est pas résolu, envoyez-nous les informations de diagnostic ci-dessous.");
    case FallbackKind::bootError:
        return utf8("L’interface du plugin n’a pas pu démarrer (erreur de script).\n"
                    "Cliquez sur Réessayer" MICIRI_NNBSP
                    "; si le problème persiste, envoyez-nous les informations de diagnostic ci-dessous.");
    case FallbackKind::envNotStarted:
        return wv2 ? utf8("L’environnement WebView2 n’a pas démarré (aucune navigation n’a commencé).\n"
                          "Causes fréquentes" MICIRI_NNBSP
                          ": dossier de données utilisateur non accessible en écriture ou déjà ouvert par un autre\n"
                          "programme avec d’autres réglages de vue web, ou hôte qui bloque le processus enfant "
                          "msedgewebview2.exe.")
                   : utf8("La vue web du système (WebKit) n’a pas démarré (aucune navigation n’a commencé).\n"
                          "C’est souvent l’hôte qui bloque le processus de contenu web de WebKit, ou un manque de "
                          "mémoire.\n"
                          "Cliquez sur Réessayer, ou fermez puis rouvrez la fenêtre du plugin.");
    case FallbackKind::navStalled:
        return utf8("La page a commencé à se charger, mais le chargement ne peut pas se terminer.\n"
                    "Cliquez sur Réessayer, ou fermez puis rouvrez la fenêtre du plugin.");
    case FallbackKind::pageLost:
        return utf8("L’interface du plugin s’est interrompue plusieurs fois et n’est plus rechargée automatiquement.\n"
                    "Cliquez sur Réessayer" MICIRI_NNBSP
                    "; si le problème persiste, envoyez-nous les informations de diagnostic ci-dessous.");
    case FallbackKind::bridgeStalled:
    default:
        return utf8("La page est chargée, mais l’interface du plugin ne parvient pas à finir de démarrer.\n"
                    "Cliquez sur Réessayer" MICIRI_NNBSP
                    "; si le problème persiste, envoyez-nous les informations de diagnostic ci-dessous.");
    }
}

constexpr std::array<const char*, StartupTrace::kStageCount> kLineNames{"script", "frame", "bridge", "ready"};
#undef MICIRI_NNBSP
} // namespace

UiLang uiLangOf(const juce::String& lang)
{
    if (lang.startsWithIgnoreCase("zh"))
        return UiLang::zh;
    if (lang.startsWithIgnoreCase("fr"))
        return UiLang::fr;
    return UiLang::en;
}

FallbackText fallbackText(FallbackKind kind, UiLang lang, WebEngine engine)
{
    FallbackText t;
    switch (lang)
    {
    case UiLang::zh:
        t.message = messageZh(kind, engine);
        t.retry = utf8("重试");
        t.install = utf8("安装 WebView2 运行时");
        break;
    case UiLang::fr:
        t.message = messageFr(kind, engine);
        t.retry = utf8("Réessayer");
        t.install = utf8("Installer le runtime WebView2");
        break;
    case UiLang::en:
    default:
        t.message = messageEn(kind, engine);
        t.retry = "Retry";
        t.install = "Install WebView2 Runtime";
        break;
    }
    return t;
}

juce::String diagnosticsTail(const juce::String& udfLine, const juce::String& udfIssue, const juce::String& stageLine,
                             const juce::String& bootError, const juce::String& pageLosses)
{
    juce::String d = udfLine;
    if (udfIssue.isNotEmpty())
        d << "  [" << udfIssue << "]";
    d << "\n" << stageLine;
    if (pageLosses.isNotEmpty())
        d << "\n" << pageLosses;
    if (bootError.isNotEmpty())
        d << "\n" << bootError;
    return d;
}

bool StartupTrace::note(Stage stage, int elapsedMs) noexcept
{
    auto& slot = ms_[static_cast<std::size_t>(stage)];
    if (slot >= 0)
        return false;
    slot = elapsedMs < 0 ? 0 : elapsedMs;
    return true;
}

juce::String StartupTrace::line() const
{
    juce::String out;
    for (std::size_t i = 0; i < ms_.size(); ++i)
    {
        if (i > 0)
            out << " > ";
        out << kLineNames[i] << ' ' << (ms_[i] >= 0 ? juce::String(ms_[i]) + " ms" : juce::String("-"));
    }
    return out;
}

std::optional<StartupTrace::Stage> StartupTrace::fromPageName(const juce::String& name)
{
    if (name == "script")
        return Stage::pageScript;
    if (name == "ready")
        return Stage::uiReady;
    return std::nullopt;
}
} // namespace miciri::webview
