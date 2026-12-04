// SPDX-License-Identifier: GPL-3.0-or-later
//
// 处理器：逐位直通、零延迟、没有参数，只声明单声道与立体声。
// 音频线程只做直通（不碰样本）、心跳计数、原子电平与削波锁存，测试进行中再把样本推进 Session 的采集环；其余一概不做。
// Session 与它的工作线程归处理器所有；编辑器只读快照、转发桥函数，可以随时销毁重建。
#pragma once

#include <juce_audio_processors/juce_audio_processors.h>

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>

#include "Meters.h"
#include "NavState.h"
#include "session/ProjectState.h"
#include "session/Session.h"

namespace miciri
{
#ifdef MICIRI_HOST_PROBE
class ProbeRunner; // 测试构建专用：计数 JSON 与自动操作（见 HostProbeRunner.h）
#endif

class MiciriProcessor final : public juce::AudioProcessor, private juce::AsyncUpdater
{
public:
    MiciriProcessor();
    ~MiciriProcessor() override;

    const juce::String getName() const override { return "Miciri"; }

    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    bool supportsDoublePrecisionProcessing() const override { return true; }

    void processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi) override;
    void processBlock(juce::AudioBuffer<double>& buffer, juce::MidiBuffer& midi) override;
    // 宿主的旁路也走同一条路径：数据同样不动，心跳与电平不断。
    void processBlockBypassed(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi) override;
    void processBlockBypassed(juce::AudioBuffer<double>& buffer, juce::MidiBuffer& midi) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 0.0; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}

    // 工程状态：测试结果、证据包络、话筒类型与界面停的那一页。格式见 docs/contracts/STATE.md，
    // 读写在 session::StateKeeper。宿主可能在任何线程、prepare 之前、一步进行中调用。
    // 界面的缩放、语言与指南已看存在全局默认值里，不进工程。
    // 存的内容改了（做完一步、作废、报改动、关声道提示、换话筒类型）就在消息线程上告诉宿主工程改了：
    // 插件没有参数，这是宿主知道要提示保存的唯一途径（VST3 里是 setDirty）。
    // 宿主给状态不算改了工程，只换了页、接通观察做完也不算（不为翻页、开窗提示保存）。
    // 页面只存页面，读回来不是重测；窗口开着时宿主给状态（撤销、载入预设）不动页面，以窗口里的为准。
    void getStateInformation(juce::MemoryBlock& dest) override;
    void setStateInformation(const void* data, int size) override;

    // 以下给消息线程用。
    struct DeviceInfo
    {
        double sampleRate = 0.0;
        int bufferSize = 0;
        int numChannels = 2;
    };
    DeviceInfo deviceInfo() const;

    // 回调计数：每个 processBlock 加一。编辑器的定时器按墙钟观察它有没有在走。
    std::uint64_t heartbeat() const noexcept { return heartbeat_.load(std::memory_order_relaxed); }

    // 读电平（消息线程）：真峰值与均方根都是自上次读取以来的，读后清零；削波灯在最后一次削波之后亮 5 秒，点灯可立即清。
    // 带时间的重载给测试用，时间是单调毫秒。
    plugin::MeterReadout readMeters();
    plugin::MeterReadout readMeters(std::uint32_t nowMs);
    void clearClipLatch();
    // 丢掉累计着的电平并把已有的削波记为已读：编辑器打开时调，关着的这段时间里累计的峰值与削波不该在重新打开时显示出来。
    void resetMeters();

    // 话筒类型：枚举下标，对应桥契约的 ENUM_MIC_TYPE。越界返回 false 且不改。
    int micType() const noexcept { return micType_.load(std::memory_order_relaxed); }
    bool setMicType(int index);

    // 界面的导航状态（页面级位置与“做完回报告”的去处，见 NavState.h）：页面经 setNav 上报，关窗后留在这里，
    // 重开窗口时随快照取回。其中的页面跟着工程存（getStateInformation），读回时经 nav::fromSavedPage。
    // 编辑器、探针的准备线程与宿主取存状态的线程都会读写，加锁。
    nav::State navState() const
    {
        const std::lock_guard<std::mutex> lock(navMutex_);
        return nav_;
    }
    // 存之前过一遍同一套校验：不合格的值（页面越界、字段互相矛盾）回到接通页，不会存成之后越界读名表的状态
    void setNavState(const nav::State& next)
    {
        const std::lock_guard<std::mutex> lock(navMutex_);
        nav_ = nav::valid(next) ? next : nav::State{};
    }

    // 编辑器开着几个：编辑器构造、析构时调（消息线程）。宿主给状态时据此决定动不动页面
    void editorOpened() noexcept { editorsOpen_.fetch_add(1, std::memory_order_relaxed); }
    void editorClosed() noexcept { editorsOpen_.fetch_sub(1, std::memory_order_relaxed); }
    bool editorIsOpen() const noexcept { return editorsOpen_.load(std::memory_order_relaxed) != 0; }

    // 测试的状态机与结果。验证宿主下不开始测试；宿主报离线渲染时也不开始（见 offlineRendering）。
    session::Session& session() noexcept { return session_; }
    // 最近一块是不是宿主报的离线渲染
    bool offlineRendering() const noexcept { return nonRealtime_.load(std::memory_order_relaxed); }

private:
    static_assert(std::atomic<std::uint64_t>::is_always_lock_free, "心跳计数必须无锁");
    static_assert(std::atomic<double>::is_always_lock_free, "采样率必须无锁");
    static_assert(std::atomic<int>::is_always_lock_free, "缓冲大小、声道数与话筒类型必须无锁");

    template<class Sample>
    void observe(juce::AudioBuffer<Sample>& buffer) noexcept;
    void handleAsyncUpdate() override; // 消息线程：告诉宿主工程改了

    static constexpr int kMeterChannels = 2;

    plugin::ChannelMeter meters_[kMeterChannels];
    plugin::ClipLamp lamps_[kMeterChannels]; // 只在消息线程读写
    std::atomic<std::uint64_t> heartbeat_{0};
    std::atomic<double> sampleRate_{0.0};
    std::atomic<int> bufferSize_{0};
    std::atomic<int> numChannels_{2};
    std::atomic<int> micType_{0};
    std::atomic<bool> nonRealtime_{false};
    std::atomic<int> editorsOpen_{0};
    mutable std::mutex navMutex_;
    nav::State nav_; // 不在音频线程上碰
    session::Session session_;
    session::StateKeeper state_;

#ifdef MICIRI_HOST_PROBE
    std::atomic<std::uint64_t> probeSamples_{0}; // 本实例处理过的样本数：探针脚本的时钟，音频线程只做 relaxed 加法
    std::unique_ptr<ProbeRunner> probe_; // 最后声明、最先销毁；环境变量没设时为空
#endif

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MiciriProcessor)
};
} // namespace miciri
