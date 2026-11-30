// SPDX-License-Identifier: GPL-3.0-or-later
//
// 处理器的实现。直通的做法是不碰缓冲：宿主给的是原地缓冲，输入已经在里面，原样返回就是逐位相同。
#include "MiciriProcessor.h"

#include <algorithm>

#include "BridgeApi.h"
#include "HostProbe.h"
#include "config/Thresholds.h"
#ifdef MICIRI_HOST_PROBE
#include "HostProbeRunner.h"
#endif

namespace miciri
{
namespace
{
// 工程状态的块串用 zlib 压缩（STATE.md）：证据包络占大头，压缩后约为原来的五分之一到三分之一
std::vector<std::uint8_t> deflateState(const std::uint8_t* data, std::size_t size)
{
    juce::MemoryOutputStream out;
    {
        juce::GZIPCompressorOutputStream z(out, 6);
        if (!z.write(data, size))
            return {};
        z.flush();
    }
    const auto* p = static_cast<const std::uint8_t*>(out.getData());
    return {p, p + out.getDataSize()};
}

// 恰好解出 rawSize 个字节才算数：最多分配 rawSize（读的一侧已经核过它的上限），解出来多了、少了都不要
bool inflateState(const std::uint8_t* data, std::size_t size, std::size_t rawSize, std::vector<std::uint8_t>& out)
{
    juce::MemoryInputStream in(data, size, false);
    juce::GZIPDecompressorInputStream z(&in, false, juce::GZIPDecompressorInputStream::zlibFormat);
    out.assign(rawSize, 0);
    std::size_t got = 0;
    while (got < rawSize)
    {
        const int n = z.read(out.data() + got, static_cast<int>(std::min<std::size_t>(rawSize - got, 1 << 16)));
        if (n <= 0)
            break;
        got += static_cast<std::size_t>(n);
    }
    std::uint8_t extra = 0;
    return got == rawSize && z.read(&extra, 1) <= 0;
}

// 存进工程的页面名（STATE.md 的 PAGE 块）就是桥上的页面名：两边的长度上限相同，每个页面名都是格式层收的
// 1 到 kMaxPageChars 个可打印 ASCII 字符。以后加一页、改一边的上限，在这里编译不过，不会存不下或读不回
static_assert(nav::kMaxNameChars == session::state::kMaxPageChars, "桥上的页面名与存进工程的页面名是同一个长度上限");
constexpr bool navPagesFitState()
{
    for (const auto name : bridge::kNavPageNames)
    {
        if (name.empty() || name.size() > session::state::kMaxPageChars)
            return false;
        for (const char c : name)
            if (c <= 0x20 || c >= 0x7F)
                return false;
    }
    return true;
}
static_assert(navPagesFitState(), "页面名要存得进工程：与 STATE.md 的 PAGE 块同一个长度上限与字符集");
} // namespace

MiciriProcessor::MiciriProcessor()
    : juce::AudioProcessor(BusesProperties()
                               .withInput("Input", juce::AudioChannelSet::stereo(), true)
                               .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      session_(&probe::noteAnalysis), // 发布构建里是空函数；宿主测试构建里每次分析给探针计一次数
      state_(&deflateState, &inflateState)
{
    // 验证宿主（pluginval）下不开始测试。FL Studio 与 REAPER 的轨道可能没有单声道选项，声道提示换一种说法。
    const juce::PluginHostType host;
    session_.setHostTraits({host.isPluginval(), host.isFruityLoops() || host.isReaper()});
    // 界面驱动时各段由用户开始、收够后可以提前结束；宿主测试的探针有脚本时按脚本另设（缺省自动推进）
    session_.setPhaseControl(session::PhaseControl::Manual);
    // 存的内容改了：可能在工作线程上，排一条消息，到消息线程再告诉宿主（几次改动并成一次）
    session_.setEditListener([this] { triggerAsyncUpdate(); });
#ifdef MICIRI_HOST_PROBE
    (void)probe::counters(); // 先把计数器建好，音频线程不会是第一个碰它的
    probe_ = ProbeRunner::create(*this, probeSamples_);
#endif
}

// 成员 session_ 析构时要等工作线程，那期间做完的一步会通知“工程改了”。先清掉通知（返回时正在进行的那次已经结束，
// 之后不会再排消息），再取消已经排着的那条：宿主不在消息线程上析构时，handleAsyncUpdate 也不会落在析构中的处理器上
MiciriProcessor::~MiciriProcessor()
{
    session_.setEditListener({});
    cancelPendingUpdate();
}

void MiciriProcessor::prepareToPlay(double sampleRate, int samplesPerBlock)
{
    sampleRate_.store(sampleRate, std::memory_order_relaxed);
    bufferSize_.store(samplesPerBlock, std::memory_order_relaxed);
    numChannels_.store(std::max(1, getMainBusNumInputChannels()), std::memory_order_relaxed);
    // 采样率变了：进行中的一步作废、旧结果标过期；声道数变了：按过期规则处理（见 Session.h）
    session_.prepare(sampleRate, std::max(1, getMainBusNumInputChannels()));
    // 电平表的真峰值与增益步同一个插值倍数（采样率不同倍数不同），读数才对得上
    const int oversample =
        static_cast<int>(sampleRate <= thr::gain::true_peak_rate_split_hz ? thr::gain::true_peak_oversample_le_96k
                                                                          : thr::gain::true_peak_oversample_gt_96k);
    for (auto& m : meters_)
        m.prepare(oversample);
#ifdef MICIRI_HOST_PROBE
    probe::counters().notePrepare(sampleRate, samplesPerBlock, getMainBusNumInputChannels(),
                                  getMainBusNumOutputChannels());
    if (probe_ != nullptr)
        probe_->prepared();
#endif
}

void MiciriProcessor::releaseResources()
{
#ifdef MICIRI_HOST_PROBE
    if (probe_ != nullptr)
        probe_->released();
#endif
}

// 只接受输入输出相同的单声道或立体声；禁用总线、其他声道数一律拒绝。
bool MiciriProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const
{
    const auto& in = layouts.getMainInputChannelSet();
    const auto& out = layouts.getMainOutputChannelSet();
    return in == out && (out == juce::AudioChannelSet::mono() || out == juce::AudioChannelSet::stereo());
}

// 音频线程：不加锁、不分配、不读墙钟、不抛异常；只看样本，不写样本。
// 测试进行中才把样本推进采集环（不在测试时 tap 只做一次原子读）；宿主报离线渲染时 tap 不收样本。
// 0 样本的调用立即返回，不推进心跳也不动电平：没有样本就不是一次有内容的回调。
// ScopedNoDenormals 只改本线程的浮点状态，让电平累计不被非规格化数拖慢；它不碰缓冲，直通仍然逐位相同。
template<class Sample>
void MiciriProcessor::observe(juce::AudioBuffer<Sample>& buffer) noexcept
{
    const int samples = buffer.getNumSamples();
    if (samples <= 0)
        return;
    const juce::ScopedNoDenormals noDenormals;
    heartbeat_.fetch_add(1, std::memory_order_relaxed);
    const bool offline = isNonRealtime();
    nonRealtime_.store(offline, std::memory_order_relaxed);
#ifdef MICIRI_HOST_PROBE
    probe::counters().noteBlock(offline,
                                probe::isAllZero(buffer.getArrayOfReadPointers(), buffer.getNumChannels(), samples));
    probeSamples_.fetch_add(static_cast<std::uint64_t>(samples), std::memory_order_relaxed);
#endif
    session_.tap().process(buffer.getArrayOfReadPointers(), buffer.getNumChannels(), samples, offline);
    const int channels = std::min(buffer.getNumChannels(), kMeterChannels);
    for (int ch = 0; ch < channels; ++ch)
        meters_[ch].accumulate(buffer.getReadPointer(ch), samples, thr::gain::clip_digital_threshold);
}

void MiciriProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&)
{
    observe(buffer);
}

void MiciriProcessor::processBlock(juce::AudioBuffer<double>& buffer, juce::MidiBuffer&)
{
    observe(buffer);
}

void MiciriProcessor::processBlockBypassed(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    processBlock(buffer, midi);
}

void MiciriProcessor::processBlockBypassed(juce::AudioBuffer<double>& buffer, juce::MidiBuffer& midi)
{
    processBlock(buffer, midi);
}

MiciriProcessor::DeviceInfo MiciriProcessor::deviceInfo() const
{
    return {sampleRate_.load(std::memory_order_relaxed), bufferSize_.load(std::memory_order_relaxed),
            numChannels_.load(std::memory_order_relaxed)};
}

plugin::MeterReadout MiciriProcessor::readMeters()
{
    return readMeters(juce::Time::getMillisecondCounter());
}

plugin::MeterReadout MiciriProcessor::readMeters(std::uint32_t nowMs)
{
    plugin::MeterReadout out;
    for (int ch = 0; ch < kMeterChannels; ++ch)
    {
        double peak = 0.0;
        double meanSquare = 0.0;
        meters_[ch].take(peak, meanSquare);
        out.peakDbfs[ch] = plugin::toDbfs(peak);
        out.levelDbfs[ch] = plugin::toDbfs(std::sqrt(meanSquare));
        out.clipLatch[ch] = lamps_[ch].update(meters_[ch].clipBlocks.load(std::memory_order_relaxed), nowMs);
    }
    return out;
}

void MiciriProcessor::resetMeters()
{
    for (auto& m : meters_)
    {
        double peak = 0.0;
        double meanSquare = 0.0;
        m.take(peak, meanSquare);
    }
    clearClipLatch();
}

void MiciriProcessor::clearClipLatch()
{
    for (int ch = 0; ch < kMeterChannels; ++ch)
        lamps_[ch].clear(meters_[ch].clipBlocks.load(std::memory_order_relaxed));
}

void MiciriProcessor::getStateInformation(juce::MemoryBlock& dest)
{
    // 只存页面：从报告发起的重测、队列、等开始，读回时都不会有正在跑的那一步，存了也没有去处
    const auto page = nav::pageName(navState().page);
    const auto bytes = state_.save(session_, static_cast<core::MicType>(micType()), std::string(page));
    dest.replaceAll(bytes.data(), bytes.size());
}

void MiciriProcessor::setStateInformation(const void* data, int size)
{
    const auto n = data != nullptr && size > 0 ? static_cast<std::size_t>(size) : std::size_t{0};
    const auto loaded = state_.load(session_, static_cast<const std::uint8_t*>(data), n);
    micType_.store(static_cast<int>(loaded.mic), std::memory_order_relaxed);
    // 开窗时首屏落在存的那一页；没存、读不出、不认得的回接通页。窗口开着时（撤销、载入预设）页面不跟着跳，
    // 处理器也就不改记着的页面，免得关窗再开时落在一个用户没停过的页面上
    if (editorsOpen_.load(std::memory_order_relaxed) == 0)
        setNavState(nav::fromSavedPage(loaded.page));
}

bool MiciriProcessor::setMicType(int index)
{
    if (index < 0 || index >= static_cast<int>(miciri::core::kMicTypeNames.size()))
        return false;
    if (micType_.exchange(index, std::memory_order_relaxed) != index)
        triggerAsyncUpdate(); // 话筒类型跟着工程存
    return true;
}

void MiciriProcessor::handleAsyncUpdate()
{
    updateHostDisplay(ChangeDetails().withNonParameterStateChanged(true));
}
} // namespace miciri
