// SPDX-License-Identifier: GPL-3.0-or-later
// Derived from synchain-oss/rinne; see upstream/plugin.json
//
// 网页编辑器的宿主：装配 WebView、接线桥函数与事件、管理缩放与语言，并在 WebView 起不来时换上兜底面板。
// 看门狗：页面在预算时间内没有启动完成就判超时，切到兜底面板，用户可以重试；宿主卡住消息线程的时间不计。
// 界面起来以后接着盯：网页进程终止、页面变成空白、页面不应答，都丢掉旧的网页视图、换一个新的重新加载，
// 期间显示占位底色；短时间里反复出现就切兜底面板（判定见 PageWatch.h）。面板显示着的时候没有网页视图。
// 会话与导航状态在处理器里，页面回来后落在原来那一页，正在进行的测量不受影响。
// 派生类（MiciriEditor）只需要覆盖三个钩子：buildSnapshot（快照）、emitTick（定时推送）、
// handleBridgeCall（核心四个函数以外的桥函数）；测试构建另外覆盖 onUiEvent 与 onPageLost 给宿主探针计数。
// 兜底面板的文案跟随界面语言，诊断行写出启动各阶段到达的毫秒数（见 StartupText.h）。
#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>

#include <atomic>
#include <functional>
#include <memory>

#include "BridgeBase.h"
#include "FallbackPanel.h"
#include "PageWatch.h"
#include "PlatformWebView.h"
#include "ResourceProvider.h"
#include "RunningClock.h"
#include "StartupText.h"
#include "WebProcessWatch.h"
#include "WebViewRevealGate.h"

namespace miciri::webview
{
class WebViewHost : public juce::AudioProcessorEditor, private juce::Timer
{
public:
    using NativeCompletion = juce::WebBrowserComponent::NativeFunctionCompletion;

    struct Config
    {
        ResourceProvider::Source resourceSource; // 编进二进制的页面资源；没有页面时传空 Source
        juce::String entryPath = "app/shell/index.html"; // 入口页在资源根下的相对路径
        // 下面两项只有测试会改。关掉恢复：不接终止通知、不探问，用来看系统自己怎么处理。
        bool recoverPage = true;
        int recoveryWindowMs = RecoveryBudget::kWindowMs;
    };

    WebViewHost(juce::AudioProcessor& processor, Config config);
    ~WebViewHost() override;

    void resized() override;
    void paint(juce::Graphics& g) override;

    float uiScale() const { return scale_.scale(); }
    const juce::String& lang() const { return lang_; }
    // 用户显式选过界面语言（开窗时读一次设置，之后 setLang 被接受就为真）；为假时页面先显示选语言页。
    bool langChosen() const { return langChosen_; }
    bool scaleLocked() const { return scale_.locked(); }
    void setScaleLocked(bool locked);
    bool bridgeReady() const { return bridgeReady_; }
    bool showingFallback() const { return fallback_ != nullptr; }
    // 页面报告了启动完成（第一份快照已应用）。在这之前看门狗一直在跑，页面报的启动错误一律切兜底面板。
    bool uiReady() const { return uiReady_; }
    const StartupTrace& startupTrace() const { return trace_; }
    // 这扇窗口开着期间页面没了几次、各是什么原因（自动恢复了的和切到兜底面板的都算）。
    const RecoveryBudget& pageLosses() const { return losses_; }
    // 给测试用：在真页面里执行脚本、读原生视图。页面恢复一次就换一个新的，不要存起来；显示兜底面板时没有，返回空。
    juce::WebBrowserComponent* browserForTests() const;

    // 定时器频率：电平事件的推送节拍，也是看门狗与遮挡闸的检查节拍。
    static constexpr int kTickHz = 30;

    // 看门狗预算：冷启动（本进程里还没有任何桥就绪过）放宽，热启动收紧；
    // 页面开始导航后再给一段时间等桥就绪，只顺延一次。
    static constexpr int kColdLoadBudgetMs = 15000;
    static constexpr int kWarmLoadBudgetMs = 5000;
    static constexpr int kAfterNavBudgetMs = 5000;
    static_assert(RevealGate::kRevealFallbackMs < kAfterNavBudgetMs,
                  "遮挡闸的超时必须先于看门狗触发，否则占位阶段会被兜底面板直接顶掉");

    // 页面侧的三个诊断事件，不属于桥契约：启动失败上报、首帧信号和启动阶段信号。
    // 页面一侧由 web/shared/boot-signal.js 发出，事件名两边逐字相同，改名要在同一个提交里一起改。
    static constexpr const char* kBootErrorEventId = "__miciri__bootError";
    static constexpr const char* kFirstFrameEventId = "__miciri__firstFrame";
    static constexpr const char* kBootStageEventId = "__miciri__bootStage";
    static constexpr const char* kPaintDeltaField = "paintDeltaMs";

protected:
    // 启动过程里值得计数的三件事：页面完成启动、切到兜底面板、一次桥往返（页面调原生、拿到回执）。
    enum class UiEvent
    {
        uiReady,
        fallbackShown,
        bridgeRoundTrip
    };

    // 上面三件事发生时调用（消息线程）。基类什么都不做；测试构建的派生类拿它给宿主探针计数。
    virtual void onUiEvent(UiEvent) {}

    // 页面没了，每次一回（消息线程），在恢复或切兜底面板之前调用。基类什么都不做。
    virtual void onPageLost(PageLoss) {}

    // 宿主此刻在离线渲染之类的重活，页面回得慢不算没应答。基类恒为假。
    virtual bool pageMayAnswerLate() const { return false; }

    // 完整快照。基类只给最小内容，派生类覆盖。
    virtual juce::var buildSnapshot();

    // 桥就绪后每个定时器节拍调用一次（消息线程）。
    virtual void emitTick();

    // 桥函数入口：兜底面板显示时基类已统一回 not-ready，不会进到这里。
    // 基类处理 requestInitialState、setLang、setUiScale、commitUiScale，其余回 not-ready。
    virtual void handleBridgeCall(const juce::String& name, const juce::Array<juce::var>& args,
                                  NativeCompletion complete);

    void emitEvent(const char* eventId, const juce::var& payload);
    void emitState();
    void logDiag(const juce::String& line) const;

private:
    enum class FallbackReason
    {
        MissingRuntime,
        RuntimeTooOld,
        PageMissing,
        LoadTimeout,
        BootError,
        PageLost
    };

    enum class NavState
    {
        notStarted,
        started,
        finished,
        networkError
    };

    class HostWebView;

    juce::WebBrowserComponent::Options makeOptions();
    juce::String entryUrl() const;
    void beginLoadAttempt();
    void showFallback(FallbackReason reason);
    void retryWebView();
    void createWebView();
    void dropWebView();
    void watchPage();
    void probePage(int ticket);
    void recoverPage(PageLoss why);
    void resizeToDesignBox();
    void releaseReadyBridge();
    juce::uint32 runningMs() const;
    void applyRevealGate();
    void noteRevealed();
    void paintPlaceholder(juce::Graphics& g, juce::Rectangle<float> area) const;
    void dispatchBridgeCall(const juce::String& name, const juce::Array<juce::var>& args, NativeCompletion complete);
    juce::String buildDiagnostics(bool basenameOnly) const;

    void onNavigationStarted(const juce::String& url);
    void onNavigationFinished(const juce::String& url);
    void onNavigationError(const juce::String& errorInfo);
    void onBlankPage(const char* what);
    void handleBootError(const juce::var& payload);
    void handleFirstFrame(const juce::var& payload);
    void handleBootStage(const juce::var& payload);

    void timerCallback() override;

    Config config_;
    ResourceProvider provider_;
    bridge::UiScaleModel scale_;
    juce::String lang_;
    bool langChosen_ = false;

    std::atomic<bool> bridgeReady_{false};
    juce::uint32 startMs_ = 0; // 墙钟，只用在日志与诊断行
    RunningClock clock_;
    juce::uint32 deadlineMs_ = 0; // 按 clock_ 计
    bool navBudgetApplied_ = false;
    NavState navState_ = NavState::notStarted;
    juce::String navDetail_;
    juce::String bootError_;
    PlatformWebView::RuntimeInfo runtime_;
    juce::File userDataFolder_;
    juce::String userDataFolderIssue_;
    bool countedAsReady_ = false;
    bool uiReady_ = false; // 只在消息线程读写
    RevealGate revealGate_;
    bool revealLogged_ = false;
    StartupTrace trace_;

    RecoveryBudget losses_;
    bool recovering_ = false; // 这次加载是自动恢复，不是开窗也不是用户点的重试
    bool processEnded_ = false; // 系统通知过网页进程终止，下一个节拍处理
    int bridgeCallDepth_ = 0; // 正在页面的桥调用里面（里面可能嵌着跑消息循环）

    std::unique_ptr<HostWebView> webView_; // 只在兜底面板显示着的时候是空的
    // 探问的判定。每个网页视图配一份新的：回执只认它（弱引用），旧视图或已关掉的编辑器留下的回执自然作废。
    // 它和终止通知都要先于网页视图销毁，所以声明在后面。
    std::shared_ptr<PageWatch> pageWatch_;
    std::unique_ptr<WebProcessWatch> processWatch_;
    std::unique_ptr<FallbackPanel> fallback_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(WebViewHost)
};
} // namespace miciri::webview
