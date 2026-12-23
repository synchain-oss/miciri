// SPDX-License-Identifier: GPL-3.0-or-later
//
// 存进工程（插件 state）的那一份，和它的二进制格式（docs/contracts/STATE.md）。
// 不依赖 JUCE：压缩与解压的函数由插件层传入，这里只认标志位，所以 ctest 可以直接测格式本身。
//
// 读的一侧把宿主给的字节当不可信数据：每个长度先和剩下的字节、各自的上限比过再分配；枚举、布尔、整数查范围，
// 采样率与声道数要成对；魔数不符、截断、长度越界、数值非有限、计数为负、方向下标越界一律整份不用（从空白开始）。
// 比自己新的（abi 更大、不认识的标志位、枚举越界）不读，宿主给的字节原样写回。
// 界面停的那一页是例外：坏了、不认得只让它回接通页，不连累结果。
// 写的一侧不写出自己读不回的东西：放不下的不认识的块丢掉。
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include "session/Session.h"

namespace miciri::session
{
// 一个块：四个字节的名字加内容。不认识的块原样保留，下次写回
struct StateChunk
{
    std::array<char, 4> id{};
    std::vector<std::uint8_t> data;
};

// 存进工程的那一份。进行中的一步按它开始前的状态存；live、采集、离线渲染标志不存，语言、缩放、指南已看是全局设置，也不存
struct SavedState
{
    // 测量时的采样率与声道数：之后宿主 prepare 的与它不同，按过期规则处理。两者成对，都为 0 是没有测量条件（prepare
    // 之前）
    double sampleRate = 0.0;
    int channels = 0;
    core::MicType mic = core::MicType::Unknown; // 报告的建议依赖它，跟结果一起存
    std::array<StepState, kStepCount> steps{}; // 状态只有 Idle、Done、Invalid
    std::array<std::uint64_t, kStepCount> runs{};
    std::array<std::int64_t, kStepCount> doneAtMs{}; // 每步最近一次做完的墙钟时刻（Unix 毫秒），没做完过为 0
    std::array<bool, kStepCount> badGain{}; // 每步最近一次做完时增益没过关；旧工程没有这一位，读成假
    std::array<std::shared_ptr<const EvidencePack>, kStepCount> evidence{};
    core::AllResults results; // 结果的证据标记（evidence.marks）不存：界面只用证据包
    core::AllResults previous;
    BandwidthInputs bandwidth;
    std::optional<core::DirectionAnalysis> direction;
    std::optional<PhraseReference> phraseRef;
    core::PhraseChecks phraseChecks = core::kSpeechPhraseChecks;
    SectionSet stale{};
    StepContext context; // 只存 channel、signalSeenBefore、speechLevelDbfsA、noiseFloorRms
    ChangesBetween sincePosition; // 上一次位置步做完以来报过的改动
    ChangesBetween betweenPositions; // previous 与 results 里那两次位置步之间报过的改动
    bool channelPromptDismissed = false;
    // 界面停在哪一页（桥契约 ENUM_NAV_PAGE 里的名字），空为没存。格式层只管它是 1 到 kMaxPageChars 个可打印的 ASCII
    // 字符，认不认得这一页由插件层判（不认得、没存的回接通页）；坏了、不认得都不影响其余的读回
    std::string page;
    std::vector<StateChunk> unknown; // 不认识的块，原样写回
};

namespace state
{
inline constexpr std::uint32_t kAbi = 1;
inline constexpr std::size_t kMaxBytes = std::size_t{4} << 20; // 块的总长（解压后）上限
// 页面名的长度上限：与桥上名字的上限（nav::kMaxNameChars）相同，每个页面名都放得下，MiciriProcessor.cpp 编译期核对
inline constexpr std::size_t kMaxPageChars = 16;
inline constexpr std::uint16_t kMaxPhraseBands = 64;
inline constexpr std::uint32_t kMaxPhraseFrames = 2048;
inline constexpr std::uint32_t kMaxPhraseTails = 256;

bool phraseRateFits(double rate);
bool phraseTakeFits(const core::PhraseTake& take);

// 压缩：返回压缩后的字节，失败时返回空（按不压缩存）
using Deflate = std::vector<std::uint8_t> (*)(const std::uint8_t* data, std::size_t size);
// 解压：恰好解出 rawSize 个字节才返回 true；out 不许超过 rawSize
using Inflate = bool (*)(const std::uint8_t* data, std::size_t size, std::size_t rawSize,
                         std::vector<std::uint8_t>& out);

enum class Read : std::uint8_t
{
    Loaded,
    Blank, // 空、不是本插件的、坏数据：从空白开始
    Newer, // 比自己新（abi 更大、不认识的标志位、新版本追加的枚举取值）：不读，原样写回
};

std::vector<std::uint8_t> encode(const SavedState& s, Deflate deflate = nullptr);
Read decode(const std::uint8_t* data, std::size_t size, SavedState& out, Inflate inflate = nullptr);
} // namespace state

// 宿主取、给状态的那一层：缓存、不认识的块与比自己新的字节都在这里，处理器只转一手
class StateKeeper
{
public:
    explicit StateKeeper(state::Deflate deflate = nullptr, state::Inflate inflate = nullptr);

    // 宿主取状态（可能不在消息线程）。page 是界面此刻停的那一页（名字），跟着存；空串不写 PAGE 块（PAGE 之前的格式）。
    // 不给默认值：漏传页面编译不过，不会悄悄存成没有页面、重开工程回接通页。
    // 按 Session::version()、话筒类型与页面缓存，宿主频繁取时不重算
    std::vector<std::uint8_t> save(const Session& session, core::MicType mic, const std::string& page);

    // 读回来的、不归会话管的两样：话筒类型与界面停的那一页（没存、读不出时为空）
    struct Loaded
    {
        core::MicType mic = core::MicType::Unknown;
        std::string page;
    };
    // 宿主给状态（可能在 prepare 之前、一步进行中或连续多次）。读得出就恢复；空与坏数据让会话从空白开始；
    // 比自己新的也让会话从空白开始，之后取状态时原样写回宿主给的字节，直到下一次给状态
    Loaded load(Session& session, const std::uint8_t* data, std::size_t size);

private:
    state::Deflate deflate_;
    state::Inflate inflate_;
    std::mutex lock_;
    std::vector<std::uint8_t> newer_;
    std::vector<StateChunk> unknown_;
    std::optional<std::uint64_t> cachedVersion_;
    core::MicType cachedMic_ = core::MicType::Unknown;
    std::string cachedPage_;
    std::vector<std::uint8_t> cached_;
};
} // namespace miciri::session
