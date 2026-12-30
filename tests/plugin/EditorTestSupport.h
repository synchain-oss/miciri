// SPDX-License-Identifier: GPL-3.0-or-later
//
// 真页面、真 WebView 的编辑器测试共用的小工具：开一扇装着正式页面的窗口、边跑消息循环边按实时速度送音频、
// 在页面里执行脚本取回结果、收日志。只在有页面资源（MICIRI_HAVE_WEB_ASSETS）时能用。
#pragma once

#include <juce_gui_extra/juce_gui_extra.h>

#include <functional>
#include <memory>
#include <utility>

#include <MiciriWebData.h>

#include "plugin/HostProbe.h"
#include "plugin/MiciriEditor.h"
#include "plugin/MiciriProcessor.h"
#include "plugin/PlatformWebView.h"
#include "plugin/UiDefaultsStore.h"

namespace miciri::editor_test
{
// 等页面启动完成的上限。看门狗到点会切兜底面板，等的时候两样都认，所以平时用不满。
// CI 的 macOS 托管机器很慢，网页进程第一次起来要等得久一些。
#if JUCE_MAC
inline constexpr int kReadyWaitMs = 120000;
#else
inline constexpr int kReadyWaitMs = 40000;
#endif

inline bool canOpenWebView()
{
    return !juce::Desktop::getInstance().getDisplays().displays.isEmpty() &&
           webview::PlatformWebView::runtimeAvailable();
}

inline constexpr const char* kNoWindow = "没有显示器或没有 WebView2 运行时，无法开窗";
inline constexpr const char* kNotOnScreen = "窗口没有露在屏幕上：活性检查按设计不判，系统也会让页面的动画歇着";

inline webview::WebViewHost::Config realPageConfig()
{
    webview::WebViewHost::Config config;
    config.resourceSource = {MiciriWebData::namedResourceListSize, MiciriWebData::originalFilenames,
                             MiciriWebData::namedResourceList, &MiciriWebData::getNamedResource};
    return config;
}

// 收下这段时间里插件写的日志。
class LogCapture final : public juce::Logger
{
public:
    LogCapture() { juce::Logger::setCurrentLogger(this); }
    ~LogCapture() override { juce::Logger::setCurrentLogger(nullptr); }

    void logMessage(const juce::String& line) override
    {
        const juce::ScopedLock lock(lock_);
        lines_.add(line);
    }

    int count(const juce::String& part) const
    {
        const juce::ScopedLock lock(lock_);
        int n = 0;
        for (const auto& line : lines_)
            n += line.contains(part) ? 1 : 0;
        return n;
    }

    juce::String all() const
    {
        const juce::ScopedLock lock(lock_);
        return lines_.joinIntoString("\n");
    }

private:
    juce::CriticalSection lock_;
    juce::StringArray lines_;
};

// 代替宿主的那扇窗口：插件窗口是它里面的子窗口，和真实宿主里一样。
class HostWindow final : public juce::Component
{
public:
    HostWindow()
    {
        setOpaque(true);
        setSize(1200, 760);
        setVisible(true);
        addToDesktop(juce::ComponentPeer::windowHasTitleBar | juce::ComponentPeer::windowHasMinimiseButton);
    }
    void paint(juce::Graphics& g) override { g.fillAll(juce::Colours::darkgrey); }
};

// 一扇开着的窗口：处理器、编辑器，和它们要的消息循环与音频。host 不为空时开在它里面，否则自己是一扇顶层窗口。
class OpenEditor
{
public:
    static constexpr double kSampleRate = 48000.0;
    static constexpr int kBlock = 256;

    explicit OpenEditor(const nav::State& page = {}, webview::WebViewHost::Config config = realPageConfig(),
                        const HostWindow* host = nullptr)
    {
        // 指向一个不存在的目录：只读不写，不碰用户真实的设置文件
        uidefaults::setStorageDirForTests(
            juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("miciri-editor-test-absent"));
        processor.prepareToPlay(kSampleRate, kBlock);
        processor.setNavState(page);
        audio_.clear();
        editor = std::make_unique<MiciriEditor>(processor, std::move(config));
        editor->setVisible(true);
        editor->addToDesktop(0, host != nullptr ? host->getPeer()->getNativeHandle() : nullptr);
        lastFeedMs_ = juce::Time::getMillisecondCounterHiRes();
    }

    ~OpenEditor()
    {
        editor.reset();
        pump(100);
    }

    // 跑 ms 毫秒的消息循环，按实时速度送静音；until 成立就提前回来。返回 until 有没有成立。
    bool pump(int ms, const std::function<bool()>& until = {})
    {
        const auto start = juce::Time::getMillisecondCounter();
        do
        {
            if (until && until())
                return true;
            juce::MessageManager::getInstance()->runDispatchLoopUntil(20);
            feedAudio();
        } while (juce::Time::getMillisecondCounter() - start < static_cast<juce::uint32>(ms));
        return until && until();
    }

    // 等页面启动完成；切到兜底面板也算有了结果，返回 false。
    bool waitReady(int ms = kReadyWaitMs)
    {
        pump(ms, [this] { return editor->uiReady() || editor->showingFallback(); });
        return editor->uiReady();
    }

    // 等页面没了的次数到 total，并且重新启动完成或切到兜底面板。
    bool waitLoss(int total, int ms = kReadyWaitMs)
    {
        return pump(ms, [this, total] {
            return editor->pageLosses().total() >= total && (editor->uiReady() || editor->showingFallback());
        });
    }

    // 等窗口露在屏幕上。等不到时（锁屏、被别的窗口完全盖住）活性检查根本不探问，用例该 SKIP，不能空过。
    bool waitOnScreen(int ms = 5000)
    {
        return pump(ms, [this] { return webview::PlatformWebView::windowOnScreen(*editor); });
    }

    // 在页面里执行一段脚本，不等结果。
    void run(const juce::String& script)
    {
        if (auto* browser = editor->browserForTests())
            browser->evaluateJavascript(script);
    }

    // 执行一个表达式并等它的值，最多 ms 毫秒；没有回执、或正显示兜底面板（没有网页视图）时返回空值。
    juce::var eval(const juce::String& script, int ms = 5000)
    {
        auto* browser = editor->browserForTests();
        if (browser == nullptr)
            return {};
        struct Answer
        {
            bool arrived = false;
            juce::var value;
        };
        const auto answer = std::make_shared<Answer>();
        browser->evaluateJavascript(script, [answer](const juce::WebBrowserComponent::EvaluationResult& result) {
            answer->arrived = true;
            if (const auto* value = result.getResult())
                answer->value = *value;
        });
        pump(ms, [&] { return answer->arrived; });
        return answer->value;
    }

    // 主区此刻是哪一页（叠卡的 data-step）。
    juce::String shownStep()
    {
        return eval("(function(){var s=document.querySelector('.main > .stk');return s?s.dataset.step:''})()")
            .toString();
    }

    // 兜底面板上的一块文字；没有显示面板时是空串。
    juce::String fallbackText(const juce::String& componentId) const
    {
        const auto* label = dynamic_cast<juce::Label*>(findDeep(*editor, componentId));
        return label != nullptr ? label->getText() : juce::String();
    }

    bool clickRetry() const
    {
        auto* button = dynamic_cast<juce::Button*>(findDeep(*editor, "fallback.retry"));
        if (button == nullptr)
            return false;
        button->triggerClick();
        return true;
    }

    MiciriProcessor processor;
    std::unique_ptr<MiciriEditor> editor;

private:
    static juce::Component* findDeep(juce::Component& root, const juce::String& id)
    {
        for (auto* child : root.getChildren())
        {
            if (child->getComponentID() == id)
                return child;
            if (auto* found = findDeep(*child, id))
                return found;
        }
        return nullptr;
    }

    // 按过去的真实时间补块，不快于实时（快于实时会被会话当成离线渲染）；落下太多就不补。
    void feedAudio()
    {
        constexpr double kBlockMs = 1000.0 * kBlock / kSampleRate;
        constexpr double kMaxBacklogMs = 200.0;
        const auto now = juce::Time::getMillisecondCounterHiRes();
        lastFeedMs_ = juce::jmax(lastFeedMs_, now - kMaxBacklogMs);
        for (; lastFeedMs_ + kBlockMs <= now; lastFeedMs_ += kBlockMs)
            processor.processBlock(audio_, midi_);
    }

    juce::AudioBuffer<float> audio_{2, kBlock};
    juce::MidiBuffer midi_;
    double lastFeedMs_ = 0.0;
};
} // namespace miciri::editor_test
