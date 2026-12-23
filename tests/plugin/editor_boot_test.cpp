// SPDX-License-Identifier: GPL-3.0-or-later
//
// 真页面在真 WebView 里完成启动：编辑器装上编进插件的那份页面资源，开窗后页面要走完
// “脚本运行、外壳画出、调到原生拿到快照、应用快照”，宿主探针记一次 uiReady，不切兜底面板。
// 页面在浏览器预览里用的是假桥，从不加载 JUCE 的前端桥脚本；只有这里经过真桥，少打包一个文件这类问题在这里会变红。
// 另有两个反例：把外壳的启动脚本换成“应用快照后抛错”与“应用快照后不报 ready”，桥已经调通、界面却没起来，
// 宿主必须切兜底面板，诊断里的阶段停在 bridge 之后、ready 之前，uiReady 不计数。
// 重开工程：处理器从工程读回结果与存的页面（报告），开窗后真页面落在报告；窗口开着时宿主再给状态，页面不跳、处理器记着的也不变。
// 只在 Windows 上跑（WebView2）；没有显示器或没有 WebView2 运行时时 SKIP。macOS 的系统 WebKit 在宿主里人工验证。
#include <catch2/catch_test_macros.hpp>

#include <juce_gui_extra/juce_gui_extra.h>

#if JUCE_WINDOWS && defined(MICIRI_HAVE_WEB_ASSETS)
#include <memory>
#include <string>
#include <utility>

#include <MiciriWebData.h>

#include "plugin/HostProbe.h"
#include "plugin/MiciriEditor.h"
#include "plugin/MiciriProcessor.h"
#include "plugin/PlatformWebView.h"
#include "plugin/UiDefaultsStore.h"
#include "session/ProjectState.h"

namespace
{
using miciri::webview::StartupTrace;

// 外壳启动脚本的替换：from 换成 to，其余资源原样。函数指针接口拿不到闭包，所以用文件内的静态量。
struct ShellPatch
{
    juce::String from;
    juce::String to;
    int hits = 0;
    std::string text;
};
ShellPatch gPatch;

const char* patchedResource(const char* name, int& size)
{
    const char* data = MiciriWebData::getNamedResource(name, size);
    const char* original = MiciriWebData::getNamedResourceOriginalFilename(name);
    if (data == nullptr || original == nullptr || !juce::String(original).endsWith("__shell-main.js"))
        return data;
    // 替换后的文本每个用例只生成一次，之后复用同一块缓冲：先前返回给 WebView 的指针一直有效
    if (gPatch.text.empty())
    {
        const auto source = juce::String::fromUTF8(data, size);
        if (!source.contains(gPatch.from))
            return data;
        gPatch.text = source.replace(gPatch.from, gPatch.to).toStdString();
    }
    ++gPatch.hits;
    size = static_cast<int>(gPatch.text.size());
    return gPatch.text.data();
}

struct BootRun
{
    bool fallback = false;
    bool bridgeReady = false;
    bool uiReady = false;
    int uiReadyDelta = 0;
    int uiFallbackDelta = 0;
    int roundTripDelta = 0;
    int bridgeMs = -1;
    int readyMs = -1;
    juce::String stages;
};

// 开一个编辑器，等到页面报告启动完成或兜底面板出现，最多 maxWaitMs。
BootRun runEditor(bool patched, int maxWaitMs)
{
    miciri::uidefaults::setStorageDirForTests(
        juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("miciri-editor-test-absent"));

    miciri::MiciriProcessor processor;
    processor.prepareToPlay(48000.0, 256);
    juce::AudioBuffer<float> audio(2, 256);
    audio.clear();
    juce::MidiBuffer midi;

    miciri::webview::WebViewHost::Config config;
    config.resourceSource = {MiciriWebData::namedResourceListSize, MiciriWebData::originalFilenames,
                             MiciriWebData::namedResourceList,
                             patched ? &patchedResource : &MiciriWebData::getNamedResource};

    const auto before = miciri::probe::counters().snapshot();
    auto editor = std::make_unique<miciri::MiciriEditor>(processor, config);
    editor->setVisible(true);
    editor->addToDesktop(0);

    constexpr int kSliceMs = 100;
    for (int waited = 0; waited < maxWaitMs; waited += kSliceMs)
    {
        juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
        processor.processBlock(audio, midi);
        if (editor->uiReady() || editor->showingFallback())
            break;
    }
    const auto after = miciri::probe::counters().snapshot();

    BootRun run;
    run.fallback = editor->showingFallback();
    run.bridgeReady = editor->bridgeReady();
    run.uiReady = editor->uiReady();
    run.uiReadyDelta = static_cast<int>(after.uiReady - before.uiReady);
    run.uiFallbackDelta = static_cast<int>(after.uiFallback - before.uiFallback);
    run.roundTripDelta = static_cast<int>(after.bridgeRoundTrips - before.bridgeRoundTrips);
    run.bridgeMs = editor->startupTrace().at(StartupTrace::Stage::bridge);
    run.readyMs = editor->startupTrace().at(StartupTrace::Stage::uiReady);
    run.stages = editor->startupTrace().line();

    editor.reset();
    juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
    return run;
}

// 处理器的导航状态先放成 seed，再开一个编辑器：页面从首份快照的 nav 决定首屏，并把它此刻的位置经真桥的 setNav
// 报回处理器。 返回处理器最后记着的那份。expectChange 为真时，等到它和 seed 不同为止（最多 10 秒）；为假时多跑 2
// 秒，看页面有没有把它改掉。
miciri::nav::State runEditorWithNav(const miciri::nav::State& seed, bool expectChange)
{
    miciri::uidefaults::setStorageDirForTests(
        juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("miciri-editor-test-absent"));

    miciri::MiciriProcessor processor;
    processor.prepareToPlay(48000.0, 256);
    processor.setNavState(seed);
    juce::AudioBuffer<float> audio(2, 256);
    audio.clear();
    juce::MidiBuffer midi;

    miciri::webview::WebViewHost::Config config;
    config.resourceSource = {MiciriWebData::namedResourceListSize, MiciriWebData::originalFilenames,
                             MiciriWebData::namedResourceList, &MiciriWebData::getNamedResource};
    auto editor = std::make_unique<miciri::MiciriEditor>(processor, config);
    editor->setVisible(true);
    editor->addToDesktop(0);

    constexpr int kSliceMs = 100;
    for (int waited = 0; waited < 40000; waited += kSliceMs)
    {
        juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
        processor.processBlock(audio, midi);
        if (editor->uiReady() || editor->showingFallback())
            break;
    }
    REQUIRE(editor->uiReady());
    const int settleMs = expectChange ? 10000 : 2000;
    for (int waited = 0; waited < settleMs; waited += kSliceMs)
    {
        juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
        processor.processBlock(audio, midi);
        if (expectChange && processor.navState() != seed)
            break;
    }
    const auto last = processor.navState();
    editor.reset();
    juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
    return last;
}

// 一份存了增益结果、界面停在 page 的工程状态（48 kHz 立体声测的，和下面的 prepare 一样，读回后不过期）
juce::MemoryBlock projectOn(const char* page)
{
    namespace session = miciri::session;
    session::SavedState s;
    s.sampleRate = 48000.0;
    s.channels = 2;
    const auto gain = static_cast<std::size_t>(miciri::core::StepId::Gain);
    s.steps[gain].status = miciri::core::StepStatus::Done;
    s.runs[gain] = 1;
    s.doneAtMs[gain] = 1764513900000;
    s.results.gain = miciri::core::GainResult{};
    s.page = page;
    const auto bytes = session::state::encode(s);
    return {bytes.data(), bytes.size()};
}

// 处理器先读一份工程，再开编辑器：页面从首份快照的 nav 定首屏，并把它此刻的位置经真桥报回处理器。
// 页面起来后等 2 秒取一次处理器记着的位置；之后窗口开着时宿主再给一份状态（撤销、载入预设），过 1 秒再取一次
std::pair<miciri::nav::State, miciri::nav::State> runEditorAfterLoad(const juce::MemoryBlock& project,
                                                                     const juce::MemoryBlock& whileOpen)
{
    miciri::uidefaults::setStorageDirForTests(
        juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("miciri-editor-test-absent"));

    miciri::MiciriProcessor processor;
    processor.setStateInformation(project.getData(), static_cast<int>(project.getSize()));
    processor.prepareToPlay(48000.0, 256);
    juce::AudioBuffer<float> audio(2, 256);
    audio.clear();
    juce::MidiBuffer midi;

    miciri::webview::WebViewHost::Config config;
    config.resourceSource = {MiciriWebData::namedResourceListSize, MiciriWebData::originalFilenames,
                             MiciriWebData::namedResourceList, &MiciriWebData::getNamedResource};
    auto editor = std::make_unique<miciri::MiciriEditor>(processor, config);
    editor->setVisible(true);
    editor->addToDesktop(0);

    constexpr int kSliceMs = 100;
    const auto pump = [&](int ms, bool untilReady) {
        for (int waited = 0; waited < ms; waited += kSliceMs)
        {
            juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
            processor.processBlock(audio, midi);
            if (untilReady && (editor->uiReady() || editor->showingFallback()))
                break;
        }
    };
    pump(40000, true);
    REQUIRE(editor->uiReady());
    pump(2000, false);
    const auto opened = processor.navState();
    processor.setStateInformation(whileOpen.getData(), static_cast<int>(whileOpen.getSize()));
    pump(1000, false);
    const auto after = processor.navState();
    editor.reset();
    juce::MessageManager::getInstance()->runDispatchLoopUntil(kSliceMs);
    return {opened, after};
}

bool canOpenWebView()
{
    return !juce::Desktop::getInstance().getDisplays().displays.isEmpty() &&
           miciri::webview::PlatformWebView::runtimeAvailable();
}
} // namespace

TEST_CASE("the real page finishes starting up through the real bridge", "[plugin][editor][boot]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP("没有显示器或没有 WebView2 运行时，无法开窗");

    // 冷启动的 WebView2 要几秒；看门狗 15 秒后会切兜底面板，所以等到页面就绪或兜底出现为止，最多 40 秒。
    const auto run = runEditor(false, 40000);
    INFO(run.stages);
    CHECK_FALSE(run.fallback);
    CHECK(run.bridgeReady);
    CHECK(run.uiReady);
    CHECK(run.uiReadyDelta == 1);
    CHECK(run.uiFallbackDelta == 0);
    CHECK(run.roundTripDelta >= 1);
    CHECK(run.readyMs >= run.bridgeMs);
}

TEST_CASE("the real page restores the page it was left on and reports its position through the real bridge",
          "[plugin][editor][boot][nav]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP("没有显示器或没有 WebView2 运行时，无法开窗");
    namespace nav = miciri::nav;

    // 处理器记着“停在增益、从报告发起的重测、队列里还有安静”，但此刻没有步骤在跑，增益也没做完过，也不是等着开始的准备页：
    // 页面不把它当重测，落在增益页（不是默认的接通页，说明首份快照的 nav 真的取到了），
    // 并把纠正后的位置经真桥的 setNav（参数是对象）报回处理器（说明桥把对象参数原样送到了原生）
    nav::State stale;
    stale.page = nav::Page::Gain;
    stale.retest = true;
    stale.queue = {miciri::core::StepId::Quiet};
    const auto corrected = runEditorWithNav(stale, true);
    CHECK(corrected.page == nav::Page::Gain);
    CHECK_FALSE(corrected.retest);
    CHECK(corrected.queue.empty());

    // 停在队列下一步的准备页等开始：页面照样落在那一页，回报告的去处与队列原样留着
    nav::State armed;
    armed.page = nav::Page::Quiet;
    armed.retest = true;
    armed.armed = true;
    armed.queue = {miciri::core::StepId::Room};
    CHECK(runEditorWithNav(armed, false) == armed);

    // 指向的提示卡看过没有：看过的，页面从快照里读回来、报回去还是看过
    nav::State seen;
    seen.page = nav::Page::Direction;
    seen.dirSeen = true;
    CHECK(runEditorWithNav(seen, false) == seen);

    // 没看过，但停在从报告发起的指向重测的准备页：准备页已经打开了，页面报回来是看过，其余原样
    nav::State direct;
    direct.page = nav::Page::Direction;
    direct.retest = true;
    direct.armed = true;
    auto expected = direct;
    expected.dirSeen = true;
    CHECK(runEditorWithNav(direct, true) == expected);
}

TEST_CASE("a project saved on the report opens the window on the report, and a later state leaves the page alone",
          "[plugin][editor][boot][nav]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP("没有显示器或没有 WebView2 运行时，无法开窗");
    namespace nav = miciri::nav;

    // 工程里存的是报告页：首屏是报告（页面报回来的仍是报告，没有被纠正到接通页）。
    // 窗口开着时宿主给一份停在增益的状态：页面不跳，处理器记着的仍是报告
    nav::State report;
    report.page = nav::Page::Report;
    const auto [opened, after] = runEditorAfterLoad(projectOn("report"), projectOn("gain"));
    CHECK(opened == report);
    CHECK(after == report);
}

TEST_CASE("an error while applying the first snapshot switches to the fallback panel", "[plugin][editor][boot]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP("没有显示器或没有 WebView2 运行时，无法开窗");

    gPatch = {"shell.setState(snap);", "shell.setState(snap); throw new Error(\"snapshot apply failed in test\");"};
    // 报错会立刻切兜底面板，远早于看门狗；等 25 秒只是给冷启动留足余量，修复前这里会一直等到底。
    const auto run = runEditor(true, 25000);
    INFO(run.stages);
    REQUIRE(gPatch.hits >= 1);
    CHECK(run.fallback);
    CHECK(run.bridgeMs >= 0);
    CHECK(run.readyMs == -1);
    CHECK(run.stages.endsWith("ready -"));
    CHECK_FALSE(run.uiReady);
    CHECK(run.uiReadyDelta == 0);
    CHECK(run.uiFallbackDelta == 1);
}

TEST_CASE("the watchdog keeps running until the page reports it is ready", "[plugin][editor][boot]")
{
    juce::ScopedJuceInitialiser_GUI gui;
    if (!canOpenWebView())
        SKIP("没有显示器或没有 WebView2 运行时，无法开窗");

    // 页面拿到快照却始终不报 ready、也不报错：只有看门狗能发现（冷启动 15 秒，导航开始后至少再给 5 秒）。
    gPatch = {"signal.ready();", "void 0;"};
    const auto run = runEditor(true, 40000);
    INFO(run.stages);
    REQUIRE(gPatch.hits >= 1);
    CHECK(run.fallback);
    CHECK(run.bridgeMs >= 0);
    CHECK(run.readyMs == -1);
    CHECK_FALSE(run.uiReady);
    CHECK(run.uiReadyDelta == 0);
    CHECK(run.uiFallbackDelta == 1);
}
#endif
