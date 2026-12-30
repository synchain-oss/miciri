// SPDX-License-Identifier: GPL-3.0-or-later
// Derived from synchain-oss/rinne; see upstream/plugin.json
//
// 网页编辑器宿主的实现。
#include "WebViewHost.h"

#include <string>
#include <type_traits>
#include <utility>

#include "PlatformWebView.h"
#include "ResourceProvider.h"
#include "UiDefaultsStore.h"

namespace miciri::webview
{
using WBC = juce::WebBrowserComponent;

namespace
{
constexpr const char* kFallbackTitle = "Miciri";

// 本进程里已经桥就绪的编辑器个数：大于零说明 WebView 环境已经热了，看门狗预算可以收紧。
std::atomic<int>& readyBridgeCount()
{
    static std::atomic<int> count{0};
    return count;
}

// 新窗口将出现的显示器可用区域：鼠标所在的屏幕，没有就用主屏。
juce::Rectangle<int> openAreaForNewWindow()
{
    const auto& displays = juce::Desktop::getInstance().getDisplays();
    const auto* display = displays.getDisplayForPoint(juce::Desktop::getMousePosition());
    if (display == nullptr)
        display = displays.getPrimaryDisplay();
    return display != nullptr ? display->userArea : juce::Rectangle<int>();
}

// 存过的语言优先；没存过就跟系统语言（中文用 zh，法语用 fr，其余 en）。
juce::String initialLang()
{
    const auto saved = uidefaults::langGlobal();
    if (saved.isNotEmpty())
        return saved;
    return bridge::langForSystem(juce::SystemStats::getUserLanguage());
}

// 页面上报的文字写进日志前的长度上限。
constexpr int kBootStageMaxChars = 40;
constexpr int kBootDetailMaxChars = 300;
constexpr int kNavErrorMaxChars = 200;
constexpr int kNavUrlLogMaxChars = 200;
} // namespace

// WebView 组件：拦截导航（只许资源根同源）、拦截新窗口，并把导航状态回报给宿主。
class WebViewHost::HostWebView final : public juce::WebBrowserComponent
{
public:
    HostWebView(WebViewHost& owner, Options options) : juce::WebBrowserComponent(std::move(options)), owner_(owner) {}

    // 底层会在每一帧用白色填底，必须覆盖 paint 并先画占位，否则开窗时会闪白。
    void paint(juce::Graphics& g) override
    {
        juce::WebBrowserComponent::paint(g);
        owner_.paintPlaceholder(g, getLocalBounds().toFloat());
    }

    // 窗口被遮挡闸挪走、没有可见区域时，WebView2 的控制器不会被创建；离屏画一次把它推起来。
    void pumpControllerCreation()
    {
        juce::Graphics g(pumpScratch_);
        juce::WebBrowserComponent::paint(g);
    }

    bool pageAboutToLoad(const juce::String& url) override
    {
        if (miciri::webview::ResourceProvider::isBlankPage(url))
        {
            owner_.onBlankPage("started");
            return true;
        }
        if (!miciri::webview::ResourceProvider::isRootNavigation(url, WBC::getResourceProviderRoot()))
        {
            owner_.logDiag("blocked navigation: " + miciri::webview::ResourceProvider::urlForLog(url));
            return false;
        }
        owner_.onNavigationStarted(url);
        return true;
    }

    void pageFinishedLoading(const juce::String& url) override
    {
        if (miciri::webview::ResourceProvider::isBlankPage(url))
        {
            owner_.onBlankPage("finished");
            return;
        }
        owner_.onNavigationFinished(url);
    }

    void newWindowAttemptingToLoad(const juce::String& newURL) override
    {
        owner_.logDiag("blocked new-window request: " + miciri::webview::ResourceProvider::urlForLog(newURL.trim()));
    }

    // 返回 false：不显示内建错误页，兜底面板给的是可操作的信息。
    bool pageLoadHadNetworkError(const juce::String& errorInfo) override
    {
        owner_.onNavigationError(errorInfo);
        return false;
    }

    static_assert(std::is_same_v<decltype(&HostWebView::paint), void (HostWebView::*)(juce::Graphics&)>,
                  "HostWebView 必须自己覆盖 paint，否则底层的白底会让开窗闪白");

private:
    WebViewHost& owner_;
    juce::Image pumpScratch_{juce::Image::RGB, 1, 1, false, juce::SoftwareImageType()};

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(HostWebView)
};

WebViewHost::WebViewHost(juce::AudioProcessor& processor, Config config)
    : juce::AudioProcessorEditor(&processor), config_(std::move(config)), provider_(config_.resourceSource),
      scale_(bridge::scaleFromStoredPercent(uidefaults::uiScalePercent())), lang_(initialLang()),
      langChosen_(uidefaults::langChosenGlobal()), clock_(juce::Time::getMillisecondCounter()),
      losses_(config_.recoveryWindowMs)
{
    setOpaque(true);

    const auto area = openAreaForNewWindow();
    scale_.fitToDisplay(area.getWidth(), area.getHeight());

    userDataFolder_ = PlatformWebView::makeUserDataFolder();
    userDataFolderIssue_ = PlatformWebView::probeUserDataFolder(userDataFolder_);
    if (userDataFolderIssue_.isNotEmpty())
        logDiag("user-data folder problem: " + userDataFolderIssue_ + " (" +
                PlatformWebView::userDataFolderDisplay(userDataFolder_, false) + ")");

    createWebView();

    setResizable(false, false); // 尺寸只经缩放档位编程改变，不开自由拖角
    resizeToDesignBox();
    beginLoadAttempt();
}

WebViewHost::~WebViewHost()
{
    stopTimer();
    logDiag("window closed after " + juce::String(static_cast<int>(juce::Time::getMillisecondCounter() - startMs_)) +
            " ms" + (losses_.total() > 0 ? ", " + losses_.line() : juce::String()));
    dropWebView();
}

juce::WebBrowserComponent* WebViewHost::browserForTests() const
{
    return webView_.get();
}

// 丢掉网页视图。不能在它自己的回调里调用。
void WebViewHost::dropWebView()
{
    // 销毁网页视图时，系统会把还没完成的脚本都以出错回执，可能就在销毁的过程里回：先让回执和通知都找不到人
    pageWatch_.reset();
    processWatch_.reset();
    webView_.reset();
    // 放在销毁之后：销毁途中页面还可能送来最后几条消息。视图没了，网页环境也可能跟着退出，
    // 这扇窗口不再算“桥就绪”，不然同一进程里新开的窗口会按热启动只给短预算
    releaseReadyBridge();
    bridgeReady_ = false;
    uiReady_ = false;
}

// 建一个新的网页视图，换掉旧的。恢复与重试都从新的开始，不在旧的上重新导航：旧的可能连脚本都执行不了
// （页面卡死时同源的新导航会排在卡住的页面后面；运行时的浏览器进程没了，旧视图再也用不了）。
void WebViewHost::createWebView()
{
    dropWebView();
    webView_ = std::make_unique<HostWebView>(*this, makeOptions());
    pageWatch_ = std::make_shared<PageWatch>();
    processEnded_ = false;
    if (config_.recoverPage)
        processWatch_ = std::make_unique<WebProcessWatch>(*webView_, [this] { processEnded_ = true; });
    addAndMakeVisible(*webView_);
}

// 一次加载尝试的起点（构造、重试与自动恢复共用，都刚建好新的网页视图）：重置状态、探测运行时、检查入口页、开始导航。
void WebViewHost::beginLoadAttempt()
{
    navState_ = NavState::notStarted;
    navDetail_ = {};
    bootError_ = {};
    navBudgetApplied_ = false;
    revealGate_.beginLoadAttempt();
    revealLogged_ = false;
    trace_.reset();
    startMs_ = juce::Time::getMillisecondCounter();
    runtime_ = PlatformWebView::runtimeInfo();

    if (!isTimerRunning())
        startTimerHz(kTickHz);

    if (runtime_.status == PlatformWebView::RuntimeStatus::missing)
    {
        webView_->setVisible(false);
        showFallback(FallbackReason::MissingRuntime);
        return;
    }
    if (runtime_.status == PlatformWebView::RuntimeStatus::tooOld)
    {
        webView_->setVisible(false);
        showFallback(FallbackReason::RuntimeTooOld);
        return;
    }
    if (!provider_.lookup(entryUrl()).has_value())
    {
        webView_->setVisible(false);
        showFallback(FallbackReason::PageMissing);
        return;
    }

    // 自动恢复一律按冷启动给时间：页面刚没了，网页进程要重新起，机器多半也正吃紧
    const bool warm = !recovering_ && readyBridgeCount().load() > 0;
    const int budget = warm ? kWarmLoadBudgetMs : kColdLoadBudgetMs;
    deadlineMs_ = runningMs() + static_cast<juce::uint32>(budget);
    logDiag(juce::String(warm ? "warm" : "cold") + " start, budget " + juce::String(budget) + " ms");

    const auto bgLine = PlatformWebView::backgroundColourDiagnostics(runtime_);
    if (bgLine.isNotEmpty())
        logDiag(bgLine);

    revealGate_.holdBeforeNavigation();
    applyRevealGate();
    webView_->setVisible(true);
    webView_->goToURL(entryUrl());
}

// 看门狗与遮挡闸用的钟：消息线程被卡住的时间不算（RunningClock.h）。日志与诊断行里的毫秒数仍是墙钟。
juce::uint32 WebViewHost::runningMs() const
{
    return clock_.at(juce::Time::getMillisecondCounter());
}

juce::String WebViewHost::entryUrl() const
{
    return WBC::getResourceProviderRoot() + config_.entryPath;
}

void WebViewHost::releaseReadyBridge()
{
    if (countedAsReady_)
    {
        countedAsReady_ = false;
        readyBridgeCount().fetch_sub(1);
    }
}

void WebViewHost::paint(juce::Graphics& g)
{
    paintPlaceholder(g, getLocalBounds().toFloat());
}

void WebViewHost::paintPlaceholder(juce::Graphics& g, juce::Rectangle<float> area) const
{
    paintShellPlaceholder(g, area, static_cast<float>(design::kDesignW), static_cast<float>(design::kDesignH));
}

void WebViewHost::resized()
{
    if (webView_ != nullptr)
        webView_->setBounds(revealGate_.parked() && PlatformWebView::parksBeforeFirstFrame()
                                ? parkedBounds(getLocalBounds())
                                : getLocalBounds());
    if (fallback_ != nullptr)
        fallback_->setBounds(getLocalBounds());
}

void WebViewHost::applyRevealGate()
{
    if (webView_ == nullptr)
        return;
    // 不挪位置的平台（macOS）：把原生视图变透明，露出下面的占位底色。透明度要设在 JUCE 包着原生视图的那个子组件上，
    // 由它转给原生视图；网页组件自己的透明度到不了原生一侧
    if (!PlatformWebView::parksBeforeFirstFrame())
        for (auto* child : webView_->getChildren())
            child->setAlpha(revealGate_.parked() ? 0.0f : 1.0f);
    resized();
    repaint(); // 藏起来的那一刻要让占位底色立刻补上
}

void WebViewHost::noteRevealed()
{
    if (revealLogged_ || revealGate_.parked() || juce::String(revealGate_.lastRevealReason()).isEmpty())
        return;
    revealLogged_ = true;
    const juce::String reason(revealGate_.lastRevealReason());
    juce::String line = "webview revealed (" + reason + ") after " +
                        juce::String(static_cast<int>(juce::Time::getMillisecondCounter() - startMs_)) + " ms";
    if (reason == "timeout")
        line << " -- no first-frame signal before the deadline (navFinished "
             << (revealGate_.navigationFinishedSeen() ? "seen" : "not seen") << ")";
    logDiag(line);
}

void WebViewHost::resizeToDesignBox()
{
    const auto r = bridge::designBoxWindowSize(scale_.scale());
    setSize(r.width, r.height);
}

void WebViewHost::setScaleLocked(bool locked)
{
    scale_.setLocked(locked);
    if (fallback_ == nullptr)
        resizeToDesignBox();
    if (bridgeReady_)
        emitState();
}

juce::var WebViewHost::buildSnapshot()
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("apiVersion", bridge::kApiVersion);
    obj->setProperty("lang", lang_);
    obj->setProperty("uiScale", bridge::scaleForJson(scale_.scale()));
    obj->setProperty("langChosen", langChosen_);
    return juce::var(obj);
}

void WebViewHost::emitEvent(const char* eventId, const juce::var& payload)
{
    if (webView_ != nullptr)
        webView_->emitEventIfBrowserIsVisible(juce::Identifier(eventId), payload);
}

void WebViewHost::emitState()
{
    emitEvent(bridge::kStateEvent, buildSnapshot());
}

// 诊断行：给用户贴给维护者看，不含路径。basenameOnly 为真时用户数据目录只显示末级名字。
juce::String WebViewHost::buildDiagnostics(bool basenameOnly) const
{
    const char* nav = "notStarted";
    switch (navState_)
    {
    case NavState::started:
        nav = "started";
        break;
    case NavState::finished:
        nav = "finished";
        break;
    case NavState::networkError:
        nav = "networkError";
        break;
    case NavState::notStarted:
    default:
        break;
    }

    juce::String d;
    d << "waited " << juce::String(static_cast<int>(juce::Time::getMillisecondCounter() - startMs_)) << " ms"
      << "  |  nav " << nav;
    if (navDetail_.isNotEmpty())
        d << " (" << navDetail_ << ")";
    d << "  |  " << PlatformWebView::runtimeDiagnosticsField(runtime_);
    d << "  |  host " << juce::File::getSpecialLocation(juce::File::hostApplicationPath).getFileName() << " pid "
      << juce::String(PlatformWebView::processId());
    d << "\n"
      << diagnosticsTail("udf " + PlatformWebView::userDataFolderDisplay(userDataFolder_, basenameOnly),
                         userDataFolderIssue_, trace_.line(), bootError_, losses_.line());
    return d;
}

void WebViewHost::logDiag(const juce::String& line) const
{
    juce::Logger::writeToLog("Miciri: " + line);
}

// 这里只把网页视图藏起来，下一个定时器节拍再丢掉它（timerCallback）：页面报启动错误时，这里就在它的回调里面。
void WebViewHost::showFallback(FallbackReason reason)
{
    if (fallback_ != nullptr)
        return;
    revealGate_.onFallbackShown();
    noteRevealed();
    webView_->setVisible(false);
    onUiEvent(UiEvent::fallbackShown);

    const bool missing = (reason == FallbackReason::MissingRuntime);
    const bool tooOld = (reason == FallbackReason::RuntimeTooOld);
    FallbackKind kind = FallbackKind::navStalled;
    const char* tag = "navStalled";
    if (missing)
    {
        kind = FallbackKind::missingRuntime;
        tag = "missingRuntime";
    }
    else if (tooOld)
    {
        kind = FallbackKind::runtimeTooOld;
        tag = "runtimeTooOld";
    }
    else if (reason == FallbackReason::PageMissing)
    {
        kind = FallbackKind::pageMissing;
        tag = "pageMissing";
    }
    else if (reason == FallbackReason::BootError)
    {
        kind = FallbackKind::bootError;
        tag = "bootError";
    }
    else if (reason == FallbackReason::PageLost)
    {
        // 页面起来过，又反复没了。用户能做的和“加载完了却起不来”一样，文字用同一份；诊断行里写着次数与原因
        kind = FallbackKind::bridgeStalled;
        tag = "pageLost";
    }
    else if (navState_ == NavState::notStarted)
    {
        kind = FallbackKind::envNotStarted;
        tag = "envNotStarted";
    }
    else if (navState_ == NavState::finished)
    {
        kind = FallbackKind::bridgeStalled;
        tag = "bridgeStalled";
    }
    logDiag(juce::String("fallback ") + tag + " - " + buildDiagnostics(false).replaceCharacter('\n', ' '));

    const auto text = fallbackText(kind, uiLangOf(lang_), PlatformWebView::kEngine);
    FallbackPanel::Options options;
    options.title = kFallbackTitle;
    options.message = text.message;
    options.retryText = text.retry;
    options.installText = text.install;
    options.details = buildDiagnostics(true);
    options.showInstall = (missing || tooOld) && PlatformWebView::offersRuntimeDownload();
    options.onInstall = [] { juce::URL(PlatformWebView::runtimeDownloadUrl()).launchInDefaultBrowser(); };
    // 点击回调里不能直接销毁面板自己：投递到消息队列，并用 SafePointer 防编辑器先被关掉。
    options.onRetry = [safeThis = juce::Component::SafePointer<WebViewHost>(this)] {
        juce::MessageManager::callAsync([safeThis] {
            if (safeThis != nullptr)
                safeThis->retryWebView();
        });
    };
    fallback_ = std::make_unique<FallbackPanel>(std::move(options));
    addAndMakeVisible(*fallback_);

    // 窗口比设计盒小（缩放档位低）时，兜底面板放不下文字，至少撑到设计盒大小。
    if (getWidth() < design::kDesignW || getHeight() < design::kDesignH)
        setSize(juce::jmax(getWidth(), design::kDesignW), juce::jmax(getHeight(), design::kDesignH));
    resized();
}

void WebViewHost::retryWebView()
{
    fallback_.reset();
    losses_.forgive();
    recovering_ = false;
    createWebView();
    resizeToDesignBox();
    beginLoadAttempt(); // 重新探测运行时并重置看门狗；仍然缺失会就地再切兜底
    resized();
}

// 每个定时器节拍看一次页面还在不在；发现没了就恢复。只从定时器里调用：这里会销毁网页视图，不能在它的回调里做。
void WebViewHost::watchPage()
{
    if (!config_.recoverPage || fallback_ != nullptr || !webView_->isShowing())
        return;
    // 终止是系统说的，不用再探问：页面还在加载、窗口被盖住时一样处理
    if (processEnded_)
    {
        recoverPage(PageLoss::processEnded);
        return;
    }
    auto attention = PageWatch::Attention::off;
    if (uiReady_ && PlatformWebView::windowOnScreen(*this))
        attention = pageMayAnswerLate() ? PageWatch::Attention::repliesOnly : PageWatch::Attention::full;
    const auto step = pageWatch_->onTick(attention);
    if (step.loss.has_value())
        recoverPage(*step.loss);
    else if (step.ask)
        probePage(step.ticket);
}

// 发一次探问。两个平台的回执都在消息线程上到；视图被销毁、网页进程没了时，回执带错误，或者根本不到。
// 回调只碰判定对象，而且先确认它还在：回执可能在编辑器关掉、网页视图换掉之后才到。
void WebViewHost::probePage(int ticket)
{
    webView_->evaluateJavascript(
        kPageProbeScript, [weak = std::weak_ptr<PageWatch>(pageWatch_), ticket](const WBC::EvaluationResult& result) {
            const auto watch = weak.lock();
            if (watch == nullptr)
                return;
            const auto* value = result.getResult();
            watch->onReply(ticket,
                           value != nullptr ? PageWatch::replyFromPage(value->toString()) : PageWatch::Reply::failed);
        });
}

// 页面没了：丢掉旧的网页视图，换一个新的，按开窗那一套重新加载（占位底色、首帧之后再露出来、看门狗）。
// 短时间里反复没了就不再试，切兜底面板。
void WebViewHost::recoverPage(PageLoss why)
{
    // 时间窗按墙钟，不用 runningMs()：消息线程卡住的时间也算过去了，前后两次不会因此显得更近
    const bool again = losses_.note(why, juce::Time::getMillisecondCounter());
    logDiag(juce::String("page lost: ") + pageLossName(why) + (uiReady_ ? " after ready" : " while loading") +
            (again ? "; loading it again" : "; giving up") + " -- " + losses_.line());
    onPageLost(why);
    if (!again)
    {
        showFallback(FallbackReason::PageLost);
        return;
    }
    recovering_ = true;
    createWebView();
    beginLoadAttempt();
    resized();
}

void WebViewHost::onNavigationStarted(const juce::String& url)
{
    navState_ = NavState::started;
    navDetail_ = {};
    if (!navBudgetApplied_)
    {
        navBudgetApplied_ = true; // 只顺延一次：页面反复导航不许无限推迟看门狗
        const auto extended = runningMs() + static_cast<juce::uint32>(kAfterNavBudgetMs);
        if (static_cast<juce::int32>(extended - deadlineMs_) > 0) // 回绕安全的“更晚吗”
            deadlineMs_ = extended;
    }
    revealGate_.onNavigationStarted(runningMs());
    applyRevealGate();
    logDiag("navigation started: " + ResourceProvider::urlForLog(url, kNavUrlLogMaxChars));
}

void WebViewHost::onNavigationFinished(const juce::String& url)
{
    navState_ = NavState::finished;
    revealGate_.onNavigationFinished();
    logDiag("navigation finished: " + ResourceProvider::urlForLog(url, kNavUrlLogMaxChars));
}

// 界面开着却去了空白页：只记日志，恢复由定期探问发现之后做。
void WebViewHost::onBlankPage(const char* what)
{
    if (uiReady_)
        logDiag(juce::String("navigation to a blank page ") + what + " while the UI is open");
}

void WebViewHost::onNavigationError(const juce::String& errorInfo)
{
    navState_ = NavState::networkError;
    navDetail_ = ResourceProvider::asciiForLog(errorInfo, kNavErrorMaxChars);
    logDiag("navigation error: " + navDetail_);
}

void WebViewHost::handleBootError(const juce::var& payload)
{
    bootError_ =
        "boot " +
        ResourceProvider::asciiForLog(payload.getProperty("stage", juce::var("unknown")).toString(),
                                      kBootStageMaxChars) +
        ": " +
        ResourceProvider::asciiForLog(payload.getProperty("detail", juce::var("")).toString(), kBootDetailMaxChars);
    logDiag("front-end " + bootError_);
    // 启动完成以页面报告 ready 为准（第一份快照已应用），不以桥调通为准：桥调通之后、快照应用之前出错，
    // 界面停在只有外壳的半成品，必须切兜底面板。ready 之后的运行期错误归界面自己处理，不砸掉一个能用的界面。
    // 网页视图正在销毁时送来的不管：没有视图可藏，接下来要么是新的一次加载，要么关窗。
    if (uiReady_ || fallback_ != nullptr || webView_ == nullptr)
        return;
    showFallback(FallbackReason::BootError);
}

// 页面的启动阶段信号：脚本开始运行、首个快照已应用（启动完成）。每次加载尝试只记第一次。
void WebViewHost::handleBootStage(const juce::var& payload)
{
    const auto name = payload.getProperty("stage", juce::var("")).toString();
    const auto stage = StartupTrace::fromPageName(name);
    if (!stage.has_value())
    {
        logDiag("unknown boot stage from the page: " + ResourceProvider::asciiForLog(name, kBootStageMaxChars));
        return;
    }
    const int elapsed = static_cast<int>(juce::Time::getMillisecondCounter() - startMs_);
    if (*stage == StartupTrace::Stage::uiReady && fallback_ != nullptr)
    {
        // 兜底面板已经盖住了页面（看门狗到点或启动出错），迟到的 ready 不算启动完成，也不计数
        logDiag("boot stage ready after " + juce::String(elapsed) + " ms ignored: the fallback panel is shown");
        return;
    }
    if (!trace_.note(*stage, elapsed))
        return;
    logDiag("boot stage " + name + " after " + juce::String(elapsed) + " ms");
    if (*stage == StartupTrace::Stage::uiReady)
    {
        uiReady_ = true;
        onUiEvent(UiEvent::uiReady);
    }
}

void WebViewHost::handleFirstFrame(const juce::var& payload)
{
    trace_.note(StartupTrace::Stage::firstFrame, static_cast<int>(juce::Time::getMillisecondCounter() - startMs_));
    logDiag(juce::String("first-frame signal after ") +
            juce::String(static_cast<int>(juce::Time::getMillisecondCounter() - startMs_)) + " ms" +
            (revealGate_.parked() ? " (still parked)" : " (already revealed)") +
            bridge::paintDeltaNote(payload, kPaintDeltaField));
    revealGate_.onFirstFrame(runningMs());
    applyRevealGate();
    noteRevealed();
}

// 装配 WebView 选项：资源提供者、初始化数据、契约里的全部桥函数、两个诊断事件。
// 函数名取自 BridgeApi.h 的 kFunctions，统一进 dispatchBridgeCall。
juce::WebBrowserComponent::Options WebViewHost::makeOptions()
{
    auto options = PlatformWebView::makeWebViewOptions(WBC::Options{}, userDataFolder_);
    // 组件不可见时页面留着。JUCE 的缺省做法是换成 about:blank，再显示时靠“后退”回来：历史里没有我们的页面、
    // 或后退与重新加载撞在一起时，会停在空白页。切到兜底面板时整个网页视图都丢掉（timerCallback）
    options = options.withKeepPageLoadedWhenBrowserIsHidden();
    options = options.withNativeIntegrationEnabled().withResourceProvider(
        [this](const juce::String& url) { return provider_.provide(url); },
        juce::URL(WBC::getResourceProviderRoot()).getOrigin());

    options = options.withInitialisationData("apiVersion", bridge::kApiVersion)
                  .withInitialisationData("lang", lang_)
                  .withInitialisationData("uiScale", bridge::scaleForJson(scale_.scale()));

    for (const auto name : bridge::kFunctions)
    {
        const juce::String fnName(name.data(), name.size());
        options =
            options.withNativeFunction(juce::Identifier(fnName), [this, fnName](const juce::Array<juce::var>& args,
                                                                                WBC::NativeFunctionCompletion c) {
                dispatchBridgeCall(fnName, args, std::move(c));
            });
    }

    options = options.withEventListener(juce::Identifier(kBootErrorEventId),
                                        [this](const juce::var& payload) { handleBootError(payload); });
    options = options.withEventListener(juce::Identifier(kFirstFrameEventId),
                                        [this](const juce::var& payload) { handleFirstFrame(payload); });
    options = options.withEventListener(juce::Identifier(kBootStageEventId),
                                        [this](const juce::var& payload) { handleBootStage(payload); });
    return options;
}

// 兜底面板显示时一律回 not-ready 且不改任何状态；否则交给（可被覆盖的）handleBridgeCall。
void WebViewHost::dispatchBridgeCall(const juce::String& name, const juce::Array<juce::var>& args,
                                     NativeCompletion complete)
{
    // 每个回到页面的回执算一次桥往返（测试构建的宿主探针据此判断桥通没通）。现在的回执都在本次调用里同步发出；
    // 仍用 SafePointer：以后哪个回执改成延后发出，编辑器先被关掉时也不会碰到已经销毁的对象。
    complete = [safeThis = juce::Component::SafePointer<WebViewHost>(this),
                inner = std::move(complete)](juce::var result) {
        if (safeThis != nullptr)
            safeThis->onUiEvent(UiEvent::bridgeRoundTrip);
        inner(std::move(result));
    };
    if (fallback_ != nullptr)
    {
        logDiag("bridge request ignored while the fallback panel is shown (" + name + ")");
        complete(bridge::respondNotReady());
        return;
    }
    // 有的桥函数里面会嵌着跑一段消息循环（比如让系统打开浏览器），定时器照走，网页视图却在等这次调用返回：
    // 记着深度，这段时间不判页面，也不在它的回调里销毁它
    const juce::Component::SafePointer<WebViewHost> safeThis(this);
    ++bridgeCallDepth_;
    handleBridgeCall(name, args, std::move(complete));
    if (safeThis != nullptr)
        --bridgeCallDepth_;
}

void WebViewHost::handleBridgeCall(const juce::String& name, const juce::Array<juce::var>& args,
                                   NativeCompletion complete)
{
    if (name == "requestInitialState")
    {
        bridgeReady_ = true; // 前端确认就绪，此后定时器才允许推送事件
        trace_.note(StartupTrace::Stage::bridge, static_cast<int>(juce::Time::getMillisecondCounter() - startMs_));
        if (revealGate_.onBridgeReady(runningMs()))
            logDiag("bridge ready while still held before navigation; reveal deadline starts now");
        if (!countedAsReady_)
        {
            countedAsReady_ = true;
            readyBridgeCount().fetch_add(1);
        }
        logDiag("bridge ready after " + juce::String(static_cast<int>(juce::Time::getMillisecondCounter() - startMs_)) +
                " ms");
        complete(buildSnapshot()); // 回执就是快照；页面首次装载和编辑器重建后都要调一次，桥不缓存
        return;
    }
    if (name == "setLang")
    {
        bool accepted = false;
        complete(bridge::respondSetLang(args, [this, &accepted](const juce::String& code) {
            lang_ = code;
            // 写不写得进设置文件都算选过：这个窗口不再显示选语言页（存储一侧另在本进程里记着，重开窗口也不再问）
            langChosen_ = true;
            uidefaults::chooseLangGlobal(code); // 语言值和“用户显式选过”一次写完
            accepted = true;
        }));
        if (accepted)
            emitState();
        return;
    }
    if (name == "setUiScale")
    {
        bool windowChanged = false;
        auto response = bridge::respondSetUiScale(scale_, args, windowChanged);
        if (windowChanged)
            resizeToDesignBox(); // 只实时预览，不落盘
        complete(std::move(response));
        if (windowChanged)
            emitState();
        return;
    }
    if (name == "commitUiScale")
    {
        complete(bridge::respondCommitUiScale(
            scale_, [](float scale) { uidefaults::setUiScalePercent(bridge::scaleToPercent(scale)); }));
        return;
    }
    complete(bridge::respondNotReady());
}

void WebViewHost::timerCallback()
{
    clock_.tick(juce::Time::getMillisecondCounter());
    if (revealGate_.parked())
    {
        if (revealGate_.holdingBeforeNavigation())
            webView_->pumpControllerCreation();
        revealGate_.onTick(runningMs());
        if (!revealGate_.parked())
        {
            applyRevealGate();
            noteRevealed();
        }
    }
    if (bridgeCallDepth_ == 0)
        watchPage();
    // 看门狗一直跑到页面报告启动完成：桥调通了但快照没应用上（页面卡住、没报错）同样要切兜底面板
    if (!uiReady_ && fallback_ == nullptr && static_cast<juce::int32>(runningMs() - deadlineMs_) > 0)
        showFallback(FallbackReason::LoadTimeout);
    // 面板盖着的时候不留着出了问题的页面：脚本卡死的页面连导航都不理，会在后面一直占满一个核。重试时另建新的
    if (fallback_ != nullptr && bridgeCallDepth_ == 0)
        dropWebView();
    if (!bridgeReady_)
        return;
    emitTick();
}

void WebViewHost::emitTick() {}
} // namespace miciri::webview
