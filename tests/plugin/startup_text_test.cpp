// SPDX-License-Identifier: GPL-3.0-or-later
//
// 兜底面板文案（中、英、法）跟随界面语言，启动各阶段写进诊断行的格式。
#include <catch2/catch_test_macros.hpp>

#include "plugin/StartupText.h"

using miciri::webview::FallbackKind;
using miciri::webview::StartupTrace;
using miciri::webview::UiLang;
using miciri::webview::WebEngine;

namespace
{
constexpr FallbackKind kAllKinds[] = {
    FallbackKind::missingRuntime, FallbackKind::runtimeTooOld, FallbackKind::pageMissing,   FallbackKind::bootError,
    FallbackKind::envNotStarted,  FallbackKind::navStalled,    FallbackKind::bridgeStalled, FallbackKind::pageLost};

bool hasCjk(const juce::String& s)
{
    for (const auto c : s)
        if (c >= 0x4e00 && c <= 0x9fff)
            return true;
    return false;
}
} // namespace

TEST_CASE("the fallback panel follows the UI language", "[plugin][startup]")
{
    CHECK(miciri::webview::uiLangOf("zh") == UiLang::zh);
    CHECK(miciri::webview::uiLangOf("zh-CN") == UiLang::zh);
    CHECK(miciri::webview::uiLangOf("fr") == UiLang::fr);
    CHECK(miciri::webview::uiLangOf("fr-CA") == UiLang::fr);
    CHECK(miciri::webview::uiLangOf("en") == UiLang::en);
    CHECK(miciri::webview::uiLangOf("") == UiLang::en);
    CHECK(miciri::webview::uiLangOf("de") == UiLang::en);

    for (const auto engine : {WebEngine::webView2, WebEngine::systemWebKit})
    {
        for (const auto kind : kAllKinds)
        {
            const auto zh = miciri::webview::fallbackText(kind, UiLang::zh, engine);
            const auto en = miciri::webview::fallbackText(kind, UiLang::en, engine);
            const auto fr = miciri::webview::fallbackText(kind, UiLang::fr, engine);
            INFO("kind " << static_cast<int>(kind) << " engine " << static_cast<int>(engine));
            CHECK(hasCjk(zh.message));
            CHECK(hasCjk(zh.retry));
            CHECK(hasCjk(zh.install));
            CHECK_FALSE(hasCjk(en.message));
            CHECK(en.retry == "Retry");
            CHECK(en.install == "Install WebView2 Runtime");
            CHECK(zh.message != en.message);

            CHECK_FALSE(hasCjk(fr.message));
            CHECK(fr.message != en.message);
            CHECK(fr.message != zh.message);
            CHECK(fr.retry == juce::String::fromUTF8("Réessayer"));
            CHECK(fr.install == juce::String::fromUTF8("Installer le runtime WebView2"));
            // 兜底面板的说明区高度只放得下四行，每行也不能长到换行：法语比英文长，按行数和每行字数守住
            const auto lines = juce::StringArray::fromLines(fr.message);
            CHECK(lines.size() <= 4);
            for (const auto& line : lines)
                CHECK(line.length() <= 120);
        }
    }
    // 每种原因各有自己的一句，不会两种原因共用同一段话
    for (const auto lang : {UiLang::zh, UiLang::en, UiLang::fr})
        for (const auto a : kAllKinds)
            for (const auto b : kAllKinds)
                if (a != b)
                    CHECK(miciri::webview::fallbackText(a, lang, WebEngine::webView2).message !=
                          miciri::webview::fallbackText(b, lang, WebEngine::webView2).message);
    // 按引擎点名：WebView2 的文案提 WebView2，系统 WebKit 的提 WebKit
    for (const auto lang : {UiLang::zh, UiLang::en, UiLang::fr})
    {
        CHECK(miciri::webview::fallbackText(FallbackKind::missingRuntime, lang, WebEngine::webView2)
                  .message.contains("WebView2"));
        CHECK(miciri::webview::fallbackText(FallbackKind::missingRuntime, lang, WebEngine::systemWebKit)
                  .message.contains("WebKit"));
    }
}

TEST_CASE("French fallback text uses French punctuation spacing", "[plugin][startup]")
{
    // 冒号、分号前是窄不换行空格（U+202F），不是普通空格，也不紧贴前一个字
    const auto nnbsp = juce::String::charToString(static_cast<juce::juce_wchar>(0x202f));
    for (const auto engine : {WebEngine::webView2, WebEngine::systemWebKit})
    {
        for (const auto kind : kAllKinds)
        {
            const auto fr = miciri::webview::fallbackText(kind, UiLang::fr, engine);
            INFO("kind " << static_cast<int>(kind) << " engine " << static_cast<int>(engine));
            for (int i = 1; i < fr.message.length(); ++i)
            {
                const auto c = fr.message[i];
                if (c == ':' || c == ';' || c == '?' || c == '!')
                    CHECK(fr.message.substring(i - 1, i) == nnbsp);
            }
            CHECK_FALSE(fr.message.contains("'")); // 撇号用弯的
        }
    }
}

TEST_CASE("each diagnostics note stays on the line it belongs to", "[plugin][startup]")
{
    using miciri::webview::diagnosticsTail;
    const juce::String stage = "script 412 ms > frame 530 ms > bridge - > ready -";

    // 数据目录的说明跟在 udf 行末尾，不会挂到启动阶段那一行上
    const auto all =
        juce::StringArray::fromLines(diagnosticsTail("udf WebView2", "not writable", stage, "boot shell: x"));
    REQUIRE(all.size() == 3);
    CHECK(all[0] == "udf WebView2  [not writable]");
    CHECK(all[1] == stage);
    CHECK(all[2] == "boot shell: x");

    const auto plain = juce::StringArray::fromLines(diagnosticsTail("udf WebView2", {}, stage, {}));
    REQUIRE(plain.size() == 2);
    CHECK(plain[0] == "udf WebView2");
    CHECK(plain[1] == stage);

    // 页面没了几次：在启动阶段下面、页面报错上面；一次都没有时不占一行（上面两例）
    const auto lost = juce::StringArray::fromLines(
        diagnosticsTail("udf WebView2", {}, stage, "boot shell: x", "page lost 3 (blank page 3)"));
    REQUIRE(lost.size() == 4);
    CHECK(lost[1] == stage);
    CHECK(lost[2] == "page lost 3 (blank page 3)");
    CHECK(lost[3] == "boot shell: x");
}

TEST_CASE("the startup trace names every stage and shows the ones never reached", "[plugin][startup]")
{
    StartupTrace trace;
    CHECK(trace.line() == "script - > frame - > bridge - > ready -");

    CHECK(trace.note(StartupTrace::Stage::pageScript, 412));
    CHECK(trace.note(StartupTrace::Stage::firstFrame, 530));
    CHECK(trace.line() == "script 412 ms > frame 530 ms > bridge - > ready -");

    // 只记第一次：重复上报不改已经记下的时刻
    CHECK_FALSE(trace.note(StartupTrace::Stage::pageScript, 999));
    CHECK(trace.at(StartupTrace::Stage::pageScript) == 412);
    // 负数夹到 0（计时回绕或时钟抖动时不写出负的毫秒）
    CHECK(trace.note(StartupTrace::Stage::bridge, -5));
    CHECK(trace.at(StartupTrace::Stage::bridge) == 0);
    CHECK(trace.at(StartupTrace::Stage::uiReady) == -1);

    trace.reset();
    CHECK(trace.line() == "script - > frame - > bridge - > ready -");

    CHECK(StartupTrace::fromPageName("script") == StartupTrace::Stage::pageScript);
    CHECK(StartupTrace::fromPageName("ready") == StartupTrace::Stage::uiReady);
    // 首帧与桥就绪由原生侧自己记，页面不能冒充
    CHECK_FALSE(StartupTrace::fromPageName("bridge").has_value());
    CHECK_FALSE(StartupTrace::fromPageName("frame").has_value());
    CHECK_FALSE(StartupTrace::fromPageName("").has_value());
}
