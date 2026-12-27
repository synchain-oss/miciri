// SPDX-License-Identifier: GPL-3.0-or-later
//
// 参考句对照会话、脚本、快照与工程保存（PHRF + RSLT）测试。
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstring>
#include <functional>
#include <limits>
#include <thread>
#include <vector>

#include "config/Thresholds.h"
#include "core/phrase/Phrase.h"
#include "core/voice/VoiceSynth.h"
#include "level/Dsp.h"
#include "plugin/BridgeApi.h"
#include "session/MiniJson.h"
#include "session/ProjectState.h"
#include "session/Session.h"
#include "session/Steps.h"

namespace
{
using namespace miciri;
using namespace miciri::core;
using namespace miciri::testing;
using Clock = std::chrono::steady_clock;

constexpr double kFs = 48000.0;

std::vector<double> scaled(std::vector<double> x, double db)
{
    for (double& s : x)
        s *= fromDb(db);
    return x;
}

std::vector<double> quietAudio(double fs, double seconds = 3.0)
{
    return whiteNoise(static_cast<std::size_t>(std::llround(seconds * fs)), 0.00004, 12);
}

std::vector<double> sentenceAudio(double fs, bool other = false, double rate = 1.0, double lead = 0.5,
                                  double tail = 1.2)
{
    constexpr std::array<double, 4> pitch{120, 160, 140, 180};
    constexpr std::array<double, 4> formant{480, 1920, 840, 2880};
    const auto n = static_cast<std::size_t>(std::llround((lead + 3.30 / rate + tail) * fs));
    auto x = whiteNoise(n, 0.00004, 91);
    for (std::size_t i = 0; i < pitch.size(); ++i)
    {
        const auto phoneme = other ? pitch.size() - 1 - i : i;
        const double start = lead + 0.87 * static_cast<double>(i) / rate;
        const double hz = other && i == 1 ? 210.0 : pitch[phoneme];
        const double length = 0.62 / rate;
        addVowel(x, fs, start, length, hz, 0.12);
        addSineBand(x, fs, formant[phoneme], formant[phoneme] + 3 * hz, hz, 0.42, start, start + length, 53);
        addSineBand(x, fs, 40 * hz + 1900, 40 * hz + 2500, hz, 0.28, start, start + length, 64);
        addHiss(x, fs, start + length, 0.07 / rate, 0.017, 31 + phoneme);
    }
    return x;
}

std::vector<double> highShelf(std::vector<double> x, double fs, double db, double hz = 4000.0)
{
    const double a = std::pow(10.0, db / 40.0);
    const double w = 2.0 * dsp::kPi * hz / fs;
    const double c = std::cos(w), s = std::sin(w) * std::sqrt(2.0 * a);
    const double plus = a + 1.0, minus = a - 1.0;
    const double d = plus - minus * c + s;
    dsp::BiquadCascade filter(
        {{a * (plus + minus * c + s) / d, -2.0 * a * (minus + plus * c) / d, a * (plus + minus * c - s) / d,
          2.0 * (minus - plus * c) / d, (plus - minus * c - s) / d}});
    for (double& sample : x)
        sample = filter.process(sample);
    return x;
}

std::vector<double> concat(std::initializer_list<std::vector<double>> parts)
{
    std::vector<double> out;
    for (const auto& p : parts)
        out.insert(out.end(), p.begin(), p.end());
    return out;
}

void feedBlocks(session::StepScript& script, const std::vector<double>& x, std::size_t block = 512)
{
    for (std::size_t i = 0; i < x.size() && !script.done(); i += block)
        script.feed(x.data() + i, nullptr, std::min(block, x.size() - i));
}

void pump(session::AudioTap& tap, const std::vector<double>& x, int channels, double fs, double speed, int block = 512)
{
    const auto start = Clock::now();
    std::vector<const double*> ptrs(static_cast<std::size_t>(channels));
    for (std::size_t i = 0; i < x.size(); i += static_cast<std::size_t>(block))
    {
        const int n = static_cast<int>(std::min<std::size_t>(static_cast<std::size_t>(block), x.size() - i));
        for (auto& p : ptrs)
            p = x.data() + i;
        tap.process(ptrs.data(), channels, n, false);
        if (speed > 0.0)
            std::this_thread::sleep_until(
                start +
                std::chrono::duration<double>(static_cast<double>(i + static_cast<std::size_t>(n)) / (fs * speed)));
    }
}

bool waitFor(const std::function<bool()>& ok, double seconds = 20.0)
{
    const auto until = Clock::now() + std::chrono::duration<double>(seconds);
    while (Clock::now() < until)
    {
        if (ok())
            return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    return ok();
}

void putU32(std::vector<std::uint8_t>& out, std::uint32_t v)
{
    for (int i = 0; i < 4; ++i)
        out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

void putU16(std::vector<std::uint8_t>& out, std::uint16_t v)
{
    out.push_back(static_cast<std::uint8_t>(v & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((v >> 8) & 0xFFu));
}

void putI64(std::vector<std::uint8_t>& out, std::int64_t v)
{
    const auto u = static_cast<std::uint64_t>(v);
    for (int i = 0; i < 8; ++i)
        out.push_back(static_cast<std::uint8_t>(u >> (8 * i)));
}

void putF64(std::vector<std::uint8_t>& out, double v)
{
    std::uint64_t bits = 0;
    std::memcpy(&bits, &v, sizeof bits);
    for (int i = 0; i < 8; ++i)
        out.push_back(static_cast<std::uint8_t>(bits >> (8 * i)));
}

std::vector<std::uint8_t> extractChunk(const std::vector<std::uint8_t>& encoded, const char (&fourcc)[5],
                                       std::function<bool(const std::uint8_t*, std::size_t)> match = nullptr)
{
    REQUIRE(encoded.size() >= 16);
    std::size_t at = 16;
    while (at + 8 <= encoded.size())
    {
        const std::uint32_t len =
            static_cast<std::uint32_t>(encoded[at + 4]) | (static_cast<std::uint32_t>(encoded[at + 5]) << 8) |
            (static_cast<std::uint32_t>(encoded[at + 6]) << 16) | (static_cast<std::uint32_t>(encoded[at + 7]) << 24);
        REQUIRE(at + 8 + len <= encoded.size());
        if (std::memcmp(encoded.data() + at, fourcc, 4) == 0 && (!match || match(encoded.data() + at + 8, len)))
            return {encoded.begin() + static_cast<std::ptrdiff_t>(at + 8),
                    encoded.begin() + static_cast<std::ptrdiff_t>(at + 8 + len)};
        at += 8 + len;
    }
    FAIL("chunk not found");
    return {};
}

std::vector<std::uint8_t> appendChunk(const std::vector<std::uint8_t>& encoded, const char (&fourcc)[5],
                                      const std::vector<std::uint8_t>& payload)
{
    REQUIRE(encoded.size() >= 16);
    std::vector<std::uint8_t> body(encoded.begin() + 16, encoded.end());
    body.insert(body.end(), fourcc, fourcc + 4);
    putU32(body, static_cast<std::uint32_t>(payload.size()));
    body.insert(body.end(), payload.begin(), payload.end());
    std::vector<std::uint8_t> out(encoded.begin(), encoded.begin() + 12);
    putU32(out, static_cast<std::uint32_t>(body.size()));
    out.insert(out.end(), body.begin(), body.end());
    return out;
}

std::vector<std::uint8_t> replaceChunkMatching(const std::vector<std::uint8_t>& encoded, const char (&fourcc)[5],
                                               std::function<bool(const std::uint8_t*, std::size_t)> match,
                                               const std::vector<std::uint8_t>& replacement)
{
    REQUIRE(encoded.size() >= 16);
    std::vector<std::uint8_t> body;
    std::size_t at = 16;
    bool replaced = false;
    while (at + 8 <= encoded.size())
    {
        const std::uint32_t len =
            static_cast<std::uint32_t>(encoded[at + 4]) | (static_cast<std::uint32_t>(encoded[at + 5]) << 8) |
            (static_cast<std::uint32_t>(encoded[at + 6]) << 16) | (static_cast<std::uint32_t>(encoded[at + 7]) << 24);
        REQUIRE(at + 8 + len <= encoded.size());
        if (!replaced && std::memcmp(encoded.data() + at, fourcc, 4) == 0 && match(encoded.data() + at + 8, len))
        {
            body.insert(body.end(), fourcc, fourcc + 4);
            putU32(body, static_cast<std::uint32_t>(replacement.size()));
            body.insert(body.end(), replacement.begin(), replacement.end());
            replaced = true;
        }
        else
        {
            body.insert(body.end(), encoded.begin() + static_cast<std::ptrdiff_t>(at),
                        encoded.begin() + static_cast<std::ptrdiff_t>(at + 8 + len));
        }
        at += 8 + len;
    }
    REQUIRE(replaced);
    std::vector<std::uint8_t> out(encoded.begin(), encoded.begin() + 12);
    putU32(out, static_cast<std::uint32_t>(body.size()));
    out.insert(out.end(), body.begin(), body.end());
    return out;
}

std::vector<std::uint8_t> replaceChunk(const std::vector<std::uint8_t>& encoded, const char (&fourcc)[5],
                                       const std::vector<std::uint8_t>& replacement)
{
    REQUIRE(encoded.size() >= 16);
    std::vector<std::uint8_t> body;
    std::size_t at = 16;
    bool replaced = false;
    while (at + 8 <= encoded.size())
    {
        const std::uint32_t len =
            static_cast<std::uint32_t>(encoded[at + 4]) | (static_cast<std::uint32_t>(encoded[at + 5]) << 8) |
            (static_cast<std::uint32_t>(encoded[at + 6]) << 16) | (static_cast<std::uint32_t>(encoded[at + 7]) << 24);
        REQUIRE(at + 8 + len <= encoded.size());
        if (std::memcmp(encoded.data() + at, fourcc, 4) == 0)
        {
            body.insert(body.end(), fourcc, fourcc + 4);
            putU32(body, static_cast<std::uint32_t>(replacement.size()));
            body.insert(body.end(), replacement.begin(), replacement.end());
            replaced = true;
        }
        else
        {
            body.insert(body.end(), encoded.begin() + static_cast<std::ptrdiff_t>(at),
                        encoded.begin() + static_cast<std::ptrdiff_t>(at + 8 + len));
        }
        at += 8 + len;
    }
    REQUIRE(replaced);
    std::vector<std::uint8_t> out(encoded.begin(), encoded.begin() + 12);
    putU32(out, static_cast<std::uint32_t>(body.size()));
    out.insert(out.end(), body.begin(), body.end());
    return out;
}

template<std::size_t N>
std::vector<std::string> names(const std::array<std::string_view, N>& t)
{
    return {t.begin(), t.end()};
}

template<std::size_t N>
std::vector<std::string> withCommon(const std::array<std::string_view, N>& t)
{
    auto v = names(t);
    for (auto c : bridge::kResultCommon)
        v.emplace_back(c);
    return v;
}
} // namespace

TEST_CASE("phrase reference script builds reference in two rounds with trailing-silence auto-end")
{
    session::StepContext ctx;
    ctx.sampleRate = kFs;
    auto script = session::makePhraseReferenceScript(ctx, nullptr);
    const auto take1 = sentenceAudio(kFs, false, 1.0, 0.5, 1.3);
    const auto take2 = sentenceAudio(kFs, false, 1.03, 0.5, 1.3);

    // 第 1 遍：直接进入朗读段，自动在尾部 1 s 安静后结束（远早于 15 s 上限）
    CHECK(script->live().phase == StepPhase::PhraseSpeech);
    feedBlocks(*script, take1);
    CHECK_FALSE(script->done());
    CHECK(script->live().round == 2);
    CHECK(script->live().rounds == 2);
    CHECK(script->live().phase == StepPhase::PhraseSpeech);
    CHECK(script->progressSec() < 6.0);

    // 第 2 遍
    feedBlocks(*script, take2);
    REQUIRE(script->done());

    const auto out = script->finish();
    REQUIRE(out.phraseRef.has_value());
    CHECK(out.phraseRefError == PhraseRefError::None);
    CHECK(out.phraseRef->sampleRate == Catch::Approx(kFs));
    CHECK(out.phraseRef->createdAtMs > 0);
}

TEST_CASE("phrase reference script rejects mismatched second take and insufficient clean points")
{
    session::StepContext ctx;
    ctx.sampleRate = kFs;

    SECTION("different second sentence is not saved and reports mismatch")
    {
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        feedBlocks(*script, sentenceAudio(kFs, false, 1.0, 0.5, 1.3));
        feedBlocks(*script, sentenceAudio(kFs, true, 1.0, 0.5, 1.3));
        REQUIRE(script->done());
        const auto out = script->finish();
        CHECK_FALSE(out.phraseRef.has_value());
        CHECK(out.phraseRefError == PhraseRefError::Mismatch);
    }

    SECTION("quiet speech without enough clean points reports insufficient-points")
    {
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        feedBlocks(*script, quietAudio(kFs, 15.0));
        feedBlocks(*script, quietAudio(kFs, 15.0));
        REQUIRE(script->done());
        const auto out = script->finish();
        CHECK_FALSE(out.phraseRef.has_value());
        CHECK(out.phraseRefError == PhraseRefError::InsufficientPoints);
    }
}

TEST_CASE("phrase speech drops leading click guard and allows manual end after minimum 1 s past both guards")
{
    session::StepContext ctx;
    ctx.sampleRate = kFs;

    SECTION("manual end requires silence_drop_s + speech_min_s + click_guard_s")
    {
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);

        const auto speech = sentenceAudio(kFs, false, 1.0, 0.5, 0.4);
        const std::size_t oneSec = static_cast<std::size_t>(std::llround(thr::phrase::speech_min_s * kFs));
        const double needSec = thr::phrase::silence_drop_s + thr::phrase::speech_min_s + thr::session::click_guard_s;
        const std::size_t justBefore = static_cast<std::size_t>(std::llround((needSec - 0.05) * kFs));
        const std::size_t atThreshold = static_cast<std::size_t>(std::llround(needSec * kFs));
        script->feed(speech.data(), nullptr, oneSec);
        CHECK_FALSE(script->live().canEnd);
        CHECK_FALSE(script->end());
        script->feed(speech.data() + oneSec, nullptr, justBefore - oneSec);
        CHECK_FALSE(script->live().canEnd);
        CHECK_FALSE(script->end());

        // 扣除开头 silence_drop_s 和结尾 click_guard_s 后满 1 s，允许手动结束并进入第 2 遍朗读段
        script->feed(speech.data() + justBefore, nullptr, atThreshold - justBefore);
        CHECK(script->live().canEnd);
        CHECK(script->end());
        CHECK(script->live().round == 2);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);
    }

    SECTION("leading click inside silence_drop_s is discarded before analysis")
    {
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        auto take1 = sentenceAudio(kFs, false, 1.0, 0.5, 1.3);
        addTick(take1, kFs, 0.1, 1.5);
        const auto take2 = sentenceAudio(kFs, false, 1.0, 0.5, 1.3);
        feedBlocks(*script, take1);
        feedBlocks(*script, take2);
        REQUIRE(script->done());
        const auto out = script->finish();
        REQUIRE(out.phraseRef.has_value());
        CHECK(std::count(out.phraseRef->takeA.clipped.begin(), out.phraseRef->takeA.clipped.end(), 1) == 0);
    }
}

TEST_CASE("phrase auto-end requires continuous voice and full 1 s trailing silence")
{
    session::StepContext ctx;
    ctx.sampleRate = kFs;

    SECTION("short noise bursts plus silence do not trigger auto-end")
    {
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        REQUIRE(script->live().phase == StepPhase::PhraseSpeech);
        feedBlocks(*script, quietAudio(kFs, thr::phrase::silence_drop_s));

        // 两段各 0.35 s 的短促噪声（累计 0.7 s > 0.6 s，但均不连续），每段后跟 1.2 s 安静：不应提前结束
        auto burst = quietAudio(kFs, 0.35);
        addVowel(burst, kFs, 0.0, 0.35, 160.0, 0.15);
        feedBlocks(*script, concat({burst, quietAudio(kFs, 1.2), burst, quietAudio(kFs, 1.2)}));
        CHECK(script->live().round == 1);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);
    }

    SECTION("pause shorter than 1 s after continuous speech does not end; 1 s trailing silence ends")
    {
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        REQUIRE(script->live().phase == StepPhase::PhraseSpeech);
        feedBlocks(*script, quietAudio(kFs, thr::phrase::silence_drop_s));

        auto spoken = quietAudio(kFs, 0.75);
        addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.15);
        auto tailWord = quietAudio(kFs, 0.3);
        addVowel(tailWord, kFs, 0.0, 0.3, 150.0, 0.15);

        // 0.75 s 连续有声 + 0.75 s 停顿（不到 1 s）：不结束
        feedBlocks(*script, concat({spoken, quietAudio(kFs, 0.75)}));
        CHECK(script->live().round == 1);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);

        // 续说 0.3 s 清零静默计数，再停顿 0.75 s（仍不到 1 s）：仍不结束
        feedBlocks(*script, concat({tailWord, quietAudio(kFs, 0.75)}));
        CHECK(script->live().round == 1);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);

        // 补足到满 1 s 连续安静：自动结束进入第 2 遍朗读段
        feedBlocks(*script, quietAudio(kFs, 0.35));
        CHECK(script->live().round == 2);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);
    }

    SECTION("noise floor above the absolute VAD floor still ends after 1 s of trailing quiet")
    {
        // 底噪约 -55 dBFS，高于 speech_vad_floor_dbfs：门限要跟着最安静的一窗抬起来，否则等不到安静
        const auto noisy = [](double seconds, unsigned seed) {
            return whiteNoise(static_cast<std::size_t>(std::llround(seconds * kFs)), 0.0018, seed);
        };
        REQUIRE(20.0 * std::log10(0.0018) > thr::phrase::speech_vad_floor_dbfs);
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        REQUIRE(script->live().phase == StepPhase::PhraseSpeech);
        feedBlocks(*script, noisy(thr::phrase::silence_drop_s + 0.5, 21));

        auto spoken = noisy(0.75, 22);
        addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.15);
        feedBlocks(*script, concat({spoken, noisy(0.75, 23)}));
        CHECK(script->live().round == 1);

        feedBlocks(*script, noisy(0.35, 24));
        CHECK(script->live().round == 2);
        CHECK(script->live().phase == StepPhase::PhraseSpeech);
    }

    SECTION("raised noise floor plus a short cough does not end the take early")
    {
        // 底噪约 -55 dBFS 时还没开口：底噪不能算成“说过话”，否则一声清嗓再安静 1 s 就提前结束
        const auto noisy = [](double seconds, unsigned seed) {
            return whiteNoise(static_cast<std::size_t>(std::llround(seconds * kFs)), 0.0018, seed);
        };
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        feedBlocks(*script, noisy(thr::phrase::silence_drop_s + 1.0, 31));
        auto cough = noisy(0.25, 32);
        addVowel(cough, kFs, 0.0, 0.25, 180.0, 0.15);
        feedBlocks(*script, concat({cough, noisy(1.5, 33)}));
        CHECK(script->live().round == 1);

        // 真正读完一句再安静 1 s 才结束
        auto spoken = noisy(0.75, 34);
        addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.15);
        feedBlocks(*script, concat({spoken, noisy(0.75, 35)}));
        CHECK(script->live().round == 1);
        feedBlocks(*script, noisy(0.35, 36));
        CHECK(script->live().round == 2);
    }

    SECTION("speaking right after the dropped start still counts once the trailing quiet arrives")
    {
        // 丢弃段一结束就开口：开口前没有安静窗，要等说完后的安静出现、门限落下来，再把前面的窗重判成有声
        for (const double rms : {0.00004, 0.0018})
        {
            CAPTURE(rms);
            const auto noisy = [rms](double seconds, unsigned seed) {
                return whiteNoise(static_cast<std::size_t>(std::llround(seconds * kFs)), rms, seed);
            };
            auto script = session::makePhraseReferenceScript(ctx, nullptr);
            feedBlocks(*script, noisy(thr::phrase::silence_drop_s, 51));
            auto spoken = noisy(0.75, 52);
            addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.15);
            feedBlocks(*script, concat({spoken, noisy(0.75, 53)}));
            CHECK(script->live().round == 1);
            feedBlocks(*script, noisy(0.35, 54));
            CHECK(script->live().round == 2);
        }
    }

    SECTION("a stretch of digital silence does not pin the gate to the absolute floor")
    {
        // 残留（约 -200 dBFS）听不见，和零一样
        for (const double fill : {0.0, 1e-10})
        {
            CAPTURE(fill);
            // 底噪约 -55 dBFS，中途有一段宿主送零：零不能当成最安静一窗，否则底噪之后都算有声，说完也不结束
            const auto noisy = [](double seconds, unsigned seed) {
                return whiteNoise(static_cast<std::size_t>(std::llround(seconds * kFs)), 0.0018, seed);
            };
            const auto zeros = [fill](double seconds) {
                return std::vector<double>(static_cast<std::size_t>(std::llround(seconds * kFs)), fill);
            };
            auto script = session::makePhraseReferenceScript(ctx, nullptr);
            feedBlocks(*script, concat({noisy(thr::phrase::silence_drop_s, 61), zeros(0.3), noisy(0.5, 62)}));
            auto spoken = noisy(0.75, 63);
            addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.15);
            feedBlocks(*script, concat({spoken, noisy(0.75, 64)}));
            CHECK(script->live().round == 1);
            feedBlocks(*script, noisy(0.35, 65));
            CHECK(script->live().round == 2);
        }
    }

    SECTION("pauses gated to exact zeros by an upstream noise gate still end the take")
    {
        // 残留（约 -200 dBFS）听不见，和零一样
        for (const double fill : {0.0, 1e-10})
        {
            CAPTURE(fill);
            // 上游噪声门：开口前、两个词之间和说完后都是精确的零，非零的只有平稳的人声
            const auto zeros = [fill](double seconds) {
                return std::vector<double>(static_cast<std::size_t>(std::llround(seconds * kFs)), fill);
            };
            const auto word = [](double seconds, double hz) {
                std::vector<double> x(static_cast<std::size_t>(std::llround(seconds * kFs)), 0.0);
                addVowel(x, kFs, 0.0, seconds, hz, 0.15);
                return x;
            };
            auto script = session::makePhraseReferenceScript(ctx, nullptr);
            feedBlocks(*script, concat({zeros(thr::phrase::silence_drop_s + 0.3), word(0.75, 150.0), zeros(0.15),
                                        word(0.75, 170.0), zeros(0.75)}));
            CHECK(script->live().round == 1);
            feedBlocks(*script, zeros(0.35));
            CHECK(script->live().round == 2);
        }
    }

    SECTION("one window of digital silence does not stop a low-SNR take from ending")
    {
        // 底噪约 -55 dBFS、人声约 -35 dBFS，开口前宿主送了一小段零：非零窗拉得开，照常按最安静一窗判
        const auto noisy = [](double seconds, unsigned seed) {
            return whiteNoise(static_cast<std::size_t>(std::llround(seconds * kFs)), 0.0018, seed);
        };
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        feedBlocks(*script, concat({noisy(thr::phrase::silence_drop_s + 0.3, 71),
                                    std::vector<double>(static_cast<std::size_t>(std::llround(0.06 * kFs)), 0.0),
                                    noisy(0.3, 72)}));
        auto spoken = noisy(0.75, 73);
        addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.04);
        feedBlocks(*script, concat({spoken, noisy(0.75, 74)}));
        CHECK(script->live().round == 1);
        feedBlocks(*script, noisy(0.35, 75));
        CHECK(script->live().round == 2);
    }

    SECTION("speech only about 20 dB above a raised noise floor still ends after trailing quiet")
    {
        // 人声约 -35 dBFS、底噪约 -55 dBFS：门限取两者正中，底噪不算有声，说完后仍等得到安静
        const auto noisy = [](double seconds, unsigned seed) {
            return whiteNoise(static_cast<std::size_t>(std::llround(seconds * kFs)), 0.0018, seed);
        };
        auto script = session::makePhraseReferenceScript(ctx, nullptr);
        feedBlocks(*script, noisy(thr::phrase::silence_drop_s + 0.5, 41));
        auto spoken = noisy(0.75, 42);
        addVowel(spoken, kFs, 0.0, 0.75, 150.0, 0.04);
        feedBlocks(*script, concat({spoken, noisy(0.75, 43)}));
        CHECK(script->live().round == 1);
        feedBlocks(*script, noisy(0.35, 44));
        CHECK(script->live().round == 2);
    }
}

TEST_CASE("phrase compare script loops continuously across takes and emits each take")
{
    const auto sp = sentenceAudio(kFs, false, 1.0, 0.2, 0.3);
    session::PhraseReference ref;
    ref.takeA = analysePhraseTake(sp, kFs);
    ref.takeB = analysePhraseTake(sentenceAudio(kFs, false, 1.02, 0.2, 0.3), kFs);
    ref.createdAtMs = 1796284800000;
    ref.sampleRate = kFs;

    session::StepContext ctx;
    ctx.sampleRate = kFs;
    auto script = session::makePhraseCompareScript(ctx, ref, nullptr);

    const auto base = sentenceAudio(kFs, false, 1.0, 0.5, 1.3);
    const std::array<std::vector<double>, 4> rounds{
        base,
        scaled(base, 6.0),
        scaled(highShelf(base, kFs, -2.0, 350.0), 8.0),
        sentenceAudio(kFs, true, 1.0, 0.5, 1.3),
    };
    std::vector<PhraseResult> results;
    for (std::size_t i = 0; i < rounds.size(); ++i)
    {
        feedBlocks(*script, rounds[i]);
        auto res = script->takeIntermediatePhraseResult();
        REQUIRE(res.has_value());
        CHECK(res->result.measures.takeIndex == static_cast<std::int64_t>(i + 1));
        CHECK_FALSE(script->done());
        CHECK(script->live().round == static_cast<int>(i + 2));
        CHECK(script->live().rounds == 0);
        results.push_back(res->result);
    }
    CHECK(results[0].verdict.state == PhraseState::Consistent);
    CHECK(results[1].verdict.state == PhraseState::Different);
    CHECK(results[1].verdict.hint == PhraseHint::None);
    CHECK(results[2].verdict.state == PhraseState::Different);
    CHECK(results[2].verdict.hint == PhraseHint::Closer);
    CHECK(results[3].verdict.state == PhraseState::Rejected);
}

TEST_CASE("session phrase change after the next take starts capture expires both overlapping takes")
{
    constexpr double fs = 16000.0;
    auto audio = sentenceAudio(fs, false, 1.0, 0.5, 1.25);
    // 和 AudioTap 一样把样本转成 float，定位自动收尾所在的帧。
    for (double& sample : audio)
        sample = static_cast<float>(sample);

    session::SavedState seed;
    seed.sampleRate = fs;
    seed.channels = 1;
    seed.phraseRef = session::PhraseReference{
        analysePhraseTake(audio, fs),
        analysePhraseTake(sentenceAudio(fs, false, 1.02, 0.5, 1.25), fs),
        1796284800000,
        fs,
    };
    session::StepContext ctx;
    ctx.sampleRate = fs;
    auto script = session::makePhraseCompareScript(ctx, *seed.phraseRef, nullptr);
    feedBlocks(*script, audio);
    REQUIRE(script->live().round == 2);
    REQUIRE(script->live().phase == StepPhase::PhraseSpeech);
    const auto nextSpeech = static_cast<std::size_t>(std::llround(script->live().phaseElapsedSec * fs));
    const auto boundary = audio.size() - nextSpeech;
    REQUIRE(boundary > 0);

    static session::Session* reportDuringAnalysis = nullptr;
    session::Session s([]() noexcept {
        // 首遍收尾分析时，宿主已送来下一遍开头的样本，首遍仍未发布。
        if (auto* pending = reportDuringAnalysis)
        {
            reportDuringAnalysis = nullptr;
            pending->reportChange(ChangeKind::Room);
        }
    });
    reportDuringAnalysis = &s;
    s.prepare(fs, 1);
    s.restore(seed);
    REQUIRE(s.startPhraseCheck() == session::Session::Start::Ok);
    constexpr std::size_t overlapFrames = 128;
    const auto split = static_cast<std::ptrdiff_t>(boundary - 1);
    pump(s.tap(), {audio.begin(), audio.begin() + split}, 1, fs, 1.3);
    REQUIRE_FALSE(s.view().results.phrase.has_value());
    auto crossing = std::vector<double>(overlapFrames + 1, 0.0);
    crossing.front() = audio[boundary - 1];
    pump(s.tap(), crossing, 1, fs, 1.3);

    const auto phraseSection = static_cast<std::size_t>(session::Section::Phrase);
    REQUIRE(waitFor([&] { return s.view().phrase.takeIndex == 1; }));
    CHECK(s.view().stale[phraseSection]);

    const auto restOfTake = std::vector<double>(audio.begin() + overlapFrames, audio.end());
    pump(s.tap(), restOfTake, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().phrase.takeIndex == 2; }));
    CHECK(s.view().stale[phraseSection]);
    pump(s.tap(), audio, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().phrase.takeIndex == 3; }));
    CHECK_FALSE(s.view().stale[phraseSection]);
}

TEST_CASE("session phrase lifecycle: cancel rolls back real take, loop updates each take, stop keeps last, prepare "
          "voids, mutual exclusion")
{
    constexpr double fs = 16000.0;
    session::Session s;
    s.prepare(fs, 1);
    CHECK(s.startPhraseCheck() == session::Session::Start::NoReference);
    CHECK(s.stopPhraseLoop() == session::Session::Phase::NoPhase);

    // 建参考中途取消恢复原状态
    REQUIRE(s.startPhraseRef() == session::Session::Start::Ok);
    CHECK(s.running());
    CHECK(s.view().phrase.mode == PhraseMode::Reference);
    CHECK(s.view().phrase.status == StepStatus::Running);
    CHECK(s.deletePhraseRef() == session::Session::Start::Busy);
    CHECK(s.setPhraseChecks(kSingingPhraseChecks) == session::Session::SetPhraseChecks::Busy);
    CHECK(s.view().phrase.checks == kSpeechPhraseChecks);
    // 参考句与常规步骤互斥
    CHECK(s.startStep(StepId::Gain) == session::Session::Start::Busy);
    CHECK(s.startPhraseRef() == session::Session::Start::Busy);
    s.cancelStep();
    CHECK_FALSE(s.running());
    CHECK(s.view().phrase.mode == PhraseMode::None);
    CHECK(s.view().phrase.status == StepStatus::Idle);
    CHECK_FALSE(s.view().phrase.hasReference);

    // 常规步骤运行中时，参考句命令回 Busy
    REQUIRE(waitFor([&] { return s.startStep(StepId::Gain) == session::Session::Start::Ok; }, 5.0));
    CHECK(s.startPhraseRef() == session::Session::Start::Busy);
    CHECK(s.startPhraseCheck() == session::Session::Start::Busy);
    s.cancelStep();

    // 放入参考与旧对照结果
    const auto sp = sentenceAudio(fs, false, 1.0, 0.2, 0.3);
    session::SavedState seed;
    seed.sampleRate = fs;
    seed.channels = 1;
    seed.phraseRef = session::PhraseReference{
        analysePhraseTake(sp, fs),
        analysePhraseTake(sentenceAudio(fs, false, 1.02, 0.2, 0.3), fs),
        1796284800000,
        fs,
    };
    PhraseResult oldRes;
    oldRes.verdict.state = PhraseState::Rejected;
    oldRes.measures.takeIndex = 9;
    seed.results.phrase = oldRes;
    s.restore(seed);
    REQUIRE(s.view().phrase.hasReference);
    REQUIRE(s.view().results.phrase.has_value());
    CHECK(s.view().results.phrase->measures.takeIndex == 9);

    // 开始对照，经 tap 真正送音频发布第 1 遍结果（覆盖旧结果），再取消：必须回滚回旧结果
    REQUIRE(waitFor([&] { return s.startPhraseCheck() == session::Session::Start::Ok; }, 5.0));
    CHECK(s.startStep(StepId::Gain) == session::Session::Start::Busy);
    const auto oneTake = sentenceAudio(fs, false, 1.0, 0.5, 1.25);
    pump(s.tap(), oneTake, 1, fs, 1.3);
    REQUIRE(waitFor([&] {
        const auto v = s.view();
        return v.results.phrase && v.results.phrase->measures.takeIndex == 1 &&
               v.results.phrase->verdict.state == PhraseState::Consistent;
    }));
    const auto firstLoop = s.view().phrase.loopSeq;
    CHECK(firstLoop >= 1);
    const auto phraseSection = static_cast<std::size_t>(session::Section::Phrase);
    CHECK_FALSE(s.view().stale[phraseSection]);
    // 第 2 遍朗读期间报改动，第 3 遍不受影响。
    const auto leadIn = quietAudio(fs, 0.5);
    const auto speechBody = sentenceAudio(fs, false, 1.0, 0.0, 1.25);
    pump(s.tap(), leadIn, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().live.round == 2 && s.view().live.phase == StepPhase::PhraseSpeech; }, 1.0));
    s.reportChange(ChangeKind::Room);
    pump(s.tap(), speechBody, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().phrase.takeIndex == 2; }));
    CHECK(s.view().stale[phraseSection]);
    pump(s.tap(), oneTake, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().phrase.takeIndex == 3; }));
    CHECK_FALSE(s.view().stale[phraseSection]);
    // 即使第 3 遍已经是当前结果，取消后恢复的旧结果仍过期。
    s.cancelStep();
    REQUIRE(s.view().results.phrase.has_value());
    CHECK(s.view().results.phrase->measures.takeIndex == 9);
    CHECK(s.view().results.phrase->verdict.state == PhraseState::Rejected);
    CHECK(s.view().phrase.status == StepStatus::Done);
    CHECK(s.view().stale[static_cast<std::size_t>(session::Section::Phrase)]);
    CHECK(s.view().phrase.loopSeq == 0);

    // 连续两遍对照：每遍发布、takeIndex 递增，stopPhraseLoop 保留最后一遍结果
    REQUIRE(waitFor([&] { return s.startPhraseCheck() == session::Session::Start::Ok; }, 5.0));
    pump(s.tap(), oneTake, 1, fs, 1.3);
    REQUIRE(waitFor([&] {
        const auto v = s.view();
        return v.results.phrase && v.results.phrase->measures.takeIndex == 1 && v.phrase.takeIndex == 1;
    }));
    // 新一轮的第 1 遍和上一轮的第 1 遍序号不同
    CHECK(s.view().phrase.loopSeq > firstLoop);
    const auto closerBody = scaled(highShelf(speechBody, fs, -2.0, 350.0), 8.0);
    pump(s.tap(), leadIn, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().live.round == 2 && s.view().live.phase == StepPhase::PhraseSpeech; }, 1.0));
    s.reportChange(ChangeKind::Position);
    pump(s.tap(), closerBody, 1, fs, 1.3);
    REQUIRE(waitFor([&] {
        const auto v = s.view();
        return v.results.phrase && v.results.phrase->measures.takeIndex == 2 && v.phrase.takeIndex == 2 &&
               v.results.phrase->verdict.hint == PhraseHint::Closer;
    }));
    CHECK(s.view().stale[phraseSection]);
    CHECK(s.stopPhraseLoop() == session::Session::Phase::Ok);
    REQUIRE(waitFor([&] { return !s.running(); }, 5.0));
    CHECK(s.view().phrase.mode == PhraseMode::None);
    CHECK(s.view().phrase.status == StepStatus::Done);
    CHECK(s.view().live.notice == FlowNotice::Success);
    REQUIRE(s.view().results.phrase.has_value());
    CHECK(s.view().results.phrase->measures.takeIndex == 2);
    CHECK(s.view().results.phrase->verdict.hint == PhraseHint::Closer);

    // prepare() 改变采样率或声道布局时，进行中的对照循环作废
    REQUIRE(waitFor([&] { return s.startPhraseCheck() == session::Session::Start::Ok; }, 5.0));
    s.prepare(fs * 2.0, 1);
    CHECK_FALSE(s.running());
    CHECK(s.view().phrase.mode == PhraseMode::None);
    CHECK(s.view().phrase.status == StepStatus::Invalid);
    CHECK(s.view().phrase.invalidReason == RetestReason::RateChanged);

    REQUIRE(waitFor([&] { return s.startPhraseCheck() == session::Session::Start::Ok; }, 5.0));
    s.prepare(fs * 2.0, 2);
    CHECK_FALSE(s.running());
    CHECK(s.view().phrase.status == StepStatus::Invalid);
    CHECK(s.view().phrase.invalidReason == RetestReason::LayoutChanged);

    // 删除参考：清掉参考和对照结果
    CHECK(s.deletePhraseRef() == session::Session::Start::Ok);
    CHECK_FALSE(s.view().phrase.hasReference);
    CHECK_FALSE(s.view().results.phrase.has_value());
    // 已取消的线程可能还在退出，等它释放旧的采集环后再试。
    auto start = session::Session::Start::Busy;
    REQUIRE(waitFor(
        [&] {
            start = s.startPhraseCheck();
            return start != session::Session::Start::Busy;
        },
        5.0));
    CHECK(start == session::Session::Start::NoReference);
}

TEST_CASE("session restore without a reference drops an orphan phrase result")
{
    session::Session s;
    s.prepare(16000.0, 1);
    session::SavedState seed;
    seed.sampleRate = 16000.0;
    seed.channels = 1;
    seed.results.phrase = PhraseResult{};
    seed.results.phrase->measures.takeIndex = 3;
    seed.stale[static_cast<std::size_t>(session::Section::Phrase)] = true;
    s.restore(seed);
    const auto v = s.view();
    CHECK_FALSE(v.phrase.hasReference);
    CHECK_FALSE(v.results.phrase.has_value());
    CHECK_FALSE(v.stale[static_cast<std::size_t>(session::Section::Phrase)]);
    CHECK(v.phrase.status == StepStatus::Idle);
}

TEST_CASE("session phrase refuses sample rates the analysis cannot handle")
{
    session::Session s;
    s.prepare(thr::phrase::sample_rate_hz[1] * 2.0, 1);
    CHECK(s.startPhraseRef() == session::Session::Start::Disabled);
}

TEST_CASE("session building reference succeeds and clears previous phrase compare result")
{
    constexpr double fs = 16000.0;
    session::Session s;
    s.prepare(fs, 1);
    const auto sp = sentenceAudio(fs, false, 1.0, 0.2, 0.3);
    session::SavedState seed;
    seed.sampleRate = fs;
    seed.channels = 1;
    seed.phraseRef = session::PhraseReference{analysePhraseTake(sp, fs), analysePhraseTake(sp, fs), 1000, fs};
    seed.results.phrase = PhraseResult{};
    seed.results.phrase->measures.takeIndex = 4;
    seed.stale[static_cast<std::size_t>(session::Section::Phrase)] = true;
    s.restore(seed);
    REQUIRE(s.view().results.phrase.has_value());

    REQUIRE(s.startPhraseRef() == session::Session::Start::Ok);
    const auto bothTakes =
        concat({sentenceAudio(fs, false, 1.0, 0.5, 1.25), sentenceAudio(fs, false, 1.02, 0.5, 1.25)});
    pump(s.tap(), bothTakes, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return !s.running(); }, 10.0));
    const auto v = s.view();
    CHECK(v.phrase.hasReference);
    CHECK(v.phrase.status == StepStatus::Done);
    CHECK(v.phrase.refError == PhraseRefError::None);
    CHECK(v.phrase.takeIndex == 0);
    CHECK_FALSE(v.results.phrase.has_value());
    CHECK_FALSE(v.stale[static_cast<std::size_t>(session::Section::Phrase)]);
}

TEST_CASE("session building reference refuses to save after a reported change")
{
    constexpr double fs = 16000.0;
    session::Session s;
    s.prepare(fs, 1);
    REQUIRE(s.startPhraseRef() == session::Session::Start::Ok);
    const auto leadIn = quietAudio(fs, 0.5);
    const auto speechBody = sentenceAudio(fs, false, 1.0, 0.0, 1.25);
    const auto take2 = sentenceAudio(fs, false, 1.0, 0.5, 1.25);
    pump(s.tap(), leadIn, 1, fs, 1.3);
    REQUIRE(waitFor([&] { return s.view().live.phase == StepPhase::PhraseSpeech; }, 1.0));
    s.reportChange(ChangeKind::Position);
    pump(s.tap(), concat({speechBody, take2}), 1, fs, 1.3);
    REQUIRE(waitFor([&] { return !s.running(); }, 10.0));
    const auto v = s.view();
    CHECK_FALSE(v.phrase.hasReference);
    CHECK(v.phrase.status == StepStatus::Invalid);
    CHECK(v.phrase.refError == PhraseRefError::ChangedDuring);
}

TEST_CASE("PHRF and RSLT phrase round-trip matches checkPhrase within 0.05 dB and keeps NaN")
{
    const auto spA = sentenceAudio(kFs, false, 1.0, 0.2, 0.3);
    const auto spB = sentenceAudio(kFs, false, 1.02, 0.2, 0.3);
    const auto takeA = analysePhraseTake(spA, kFs);
    const auto takeB = analysePhraseTake(spB, kFs);

    session::SavedState in;
    in.sampleRate = kFs;
    in.channels = 1;
    in.results.gain = GainResult{};
    in.phraseRef = session::PhraseReference{takeA, takeB, 1796284800123, kFs};
    PhraseResult pr;
    pr.verdict.state = PhraseState::Different;
    pr.verdict.unknownReason = PhraseUnknownReason::None;
    pr.verdict.hint = PhraseHint::Closer;
    pr.measures.levelDeltaDb = 5.9;
    pr.measures.lowDeltaDb = 2.1;
    pr.measures.highDeltaDb = 0.2;
    pr.measures.alphaDeltaDb = -1.8;
    // 故意留 f0DeltaSemitones 与 roomDeltaDb 为 NaN 验证缺测往返
    pr.measures.rate = 1.0;
    pr.measures.levelLimitDb = 2.5;
    pr.measures.lowLimitDb = 2.5;
    pr.measures.highLimitDb = 2.5;
    pr.measures.alphaLimitDb = 3.0;
    pr.measures.takeIndex = 3;
    in.results.phrase = pr;

    const auto bytes = session::state::encode(in);
    session::SavedState out;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), out) == session::state::Read::Loaded);
    REQUIRE(out.phraseRef.has_value());
    CHECK(out.phraseRef->createdAtMs == 1796284800123);
    CHECK(out.phraseRef->sampleRate == Catch::Approx(kFs));

    REQUIRE(out.results.phrase.has_value());
    CHECK(out.results.phrase->verdict.state == PhraseState::Different);
    CHECK(out.results.phrase->verdict.hint == PhraseHint::Closer);
    CHECK(out.results.phrase->measures.levelDeltaDb == Catch::Approx(5.9));
    CHECK(out.results.phrase->measures.takeIndex == 3);
    CHECK(std::isnan(out.results.phrase->measures.f0DeltaSemitones));
    CHECK(std::isnan(out.results.phrase->measures.roomDeltaDb));

    // 对多种对照场景，量化后 checkPhrase 结果与量化前一致且差值在 0.05 dB 内
    const std::vector<PhraseTake> probes{
        analysePhraseTake(spA, kFs),
        analysePhraseTake(scaled(spA, 6.0), kFs),
        analysePhraseTake(scaled(highShelf(spA, kFs, -2.0, 350.0), 8.0), kFs),
        analysePhraseTake(scaled(highShelf(spA, kFs, 2.0, 350.0), -8.0), kFs),
        analysePhraseTake(sentenceAudio(kFs, true, 1.0, 0.2, 0.3), kFs),
    };
    auto nearOrBothNaN = [](double a, double b, double tol) {
        if (std::isnan(a) && std::isnan(b))
            return true;
        return std::isfinite(a) && std::isfinite(b) && std::abs(a - b) <= tol;
    };
    for (const auto& probe : probes)
    {
        const auto orig = checkPhrase(takeA, takeB, probe);
        const auto rt = checkPhrase(out.phraseRef->takeA, out.phraseRef->takeB, probe);
        CHECK(rt.state == orig.state);
        CHECK(rt.hint == orig.hint);
        CHECK(rt.unknownReason == orig.unknownReason);
        CHECK(nearOrBothNaN(rt.delta.levelDb, orig.delta.levelDb, 0.05));
        CHECK(nearOrBothNaN(rt.delta.lowDb, orig.delta.lowDb, 0.05));
        CHECK(nearOrBothNaN(rt.delta.highDb, orig.delta.highDb, 0.05));
        CHECK(nearOrBothNaN(rt.delta.alphaDb, orig.delta.alphaDb, 0.05));
        CHECK(nearOrBothNaN(rt.delta.f0Semitones, orig.delta.f0Semitones, 0.05));
        CHECK(nearOrBothNaN(rt.delta.roomDb, orig.delta.roomDb, 0.05));
        CHECK(nearOrBothNaN(rt.limit.levelDb, orig.limit.levelDb, 0.05));
        CHECK(nearOrBothNaN(rt.limit.lowDb, orig.limit.lowDb, 0.05));
        CHECK(nearOrBothNaN(rt.limit.highDb, orig.limit.highDb, 0.05));
        CHECK(nearOrBothNaN(rt.limit.alphaDb, orig.limit.alphaDb, 0.05));
    }

    // 兼容旧工程：带历史安静段字段的 PHRF 与带 GainChanged/安静段字段的 RSLT-14 仍可正常读入和对照
    auto legacyIn = in;
    legacyIn.phraseRef->takeA.silenceLevelDb = -70.0;
    legacyIn.phraseRef->takeA.silenceEffectiveSec = 2.7;
    legacyIn.phraseRef->takeA.silenceIqrDb = 1.1;
    legacyIn.phraseRef->takeB.silenceLevelDb = -70.2;
    legacyIn.phraseRef->takeB.silenceEffectiveSec = 2.7;
    legacyIn.phraseRef->takeB.silenceIqrDb = 1.0;
    auto legacyBytes = session::state::encode(legacyIn);
    auto isPhraseRslt = [](const std::uint8_t* data, std::size_t len) {
        return len >= 2 && data[0] == 0 && data[1] == static_cast<std::uint8_t>(session::Section::Phrase);
    };
    auto rslt = extractChunk(legacyBytes, "RSLT", isPhraseRslt);
    // 写入旧版 GainChanged(1) 与 silenceReliable(1)，并置位 gainDb/silenceDeltaDb/silenceLimitDb 掩码
    REQUIRE(rslt.size() >= 19);
    rslt[7] = static_cast<std::uint8_t>(PhraseHint::GainChanged);
    rslt[8] = 1u;
    rslt[17] |= 0x05u; // bit 0 (gainDb) & bit 2 (silenceDeltaDb)
    rslt[18] |= 0x04u; // bit 10 (silenceLimitDb)
    legacyBytes = replaceChunkMatching(legacyBytes, "RSLT", isPhraseRslt, rslt);
    session::SavedState legacyOut;
    REQUIRE(session::state::decode(legacyBytes.data(), legacyBytes.size(), legacyOut) == session::state::Read::Loaded);
    REQUIRE(legacyOut.phraseRef.has_value());
    REQUIRE(legacyOut.results.phrase.has_value());
    CHECK(legacyOut.results.phrase->verdict.hint == PhraseHint::None);
    CHECK(legacyOut.results.phrase->measures.levelDeltaDb == Catch::Approx(5.9));
    CHECK(checkPhrase(legacyOut.phraseRef->takeA, legacyOut.phraseRef->takeB, analysePhraseTake(spA, kFs)).state ==
          PhraseState::Consistent);
}

TEST_CASE("PHRF bad data, version handling, duplicates, and RSLT-14 mask validation")
{
    const auto sp = sentenceAudio(kFs, false, 1.0, 0.2, 0.3);
    session::SavedState in;
    in.sampleRate = kFs;
    in.channels = 1;
    in.results.gain = GainResult{};
    in.phraseRef = session::PhraseReference{analysePhraseTake(sp, kFs), analysePhraseTake(sp, kFs), 1796284800000, kFs};
    PhraseResult pr;
    pr.verdict.state = PhraseState::Consistent;
    pr.measures.takeIndex = 1;
    in.results.phrase = pr;
    const auto base = session::state::encode(in);
    const auto validPhrf = extractChunk(base, "PHRF");

    auto checkIgnored = [&](const std::vector<std::uint8_t>& badPhrf) {
        const auto mutated = replaceChunk(base, "PHRF", badPhrf);
        session::SavedState out;
        CHECK(session::state::decode(mutated.data(), mutated.size(), out) == session::state::Read::Loaded);
        CHECK_FALSE(out.phraseRef.has_value());
        CHECK(out.unknown.empty());
        CHECK(out.results.gain.has_value());
    };

    SECTION("truncated chunk")
    {
        checkIgnored({1, 0, 0});
    }
    SECTION("wrong version 0 with full valid payload length")
    {
        auto b = validPhrf;
        b[0] = 0;
        checkIgnored(b);
    }
    SECTION("higher version PHRF preserved verbatim as unknown chunk on round-trip")
    {
        auto b = validPhrf;
        b[0] = 2;
        const auto mutated = replaceChunk(base, "PHRF", b);
        session::SavedState out;
        REQUIRE(session::state::decode(mutated.data(), mutated.size(), out) == session::state::Read::Loaded);
        CHECK_FALSE(out.phraseRef.has_value());
        REQUIRE(out.unknown.size() == 1);
        CHECK(std::memcmp(out.unknown[0].id.data(), "PHRF", 4) == 0);
        CHECK(out.unknown[0].data == b);
        const auto reencoded = session::state::encode(out);
        CHECK(extractChunk(reencoded, "PHRF") == b);
    }
    SECTION("duplicate PHRF does not overwrite the first and is preserved as unknown")
    {
        session::SavedState second = in;
        second.phraseRef->createdAtMs = 1796284999999;
        const auto secondPhrf = extractChunk(session::state::encode(second), "PHRF");
        const auto withDup = appendChunk(base, "PHRF", secondPhrf);
        session::SavedState out;
        REQUIRE(session::state::decode(withDup.data(), withDup.size(), out) == session::state::Read::Loaded);
        REQUIRE(out.phraseRef.has_value());
        CHECK(out.phraseRef->createdAtMs == 1796284800000);
        REQUIRE(out.unknown.size() == 1);
        CHECK(std::memcmp(out.unknown[0].id.data(), "PHRF", 4) == 0);
        CHECK(out.unknown[0].data == secondPhrf);
    }
    SECTION("mask > 7 in take header refused")
    {
        auto b = validPhrf;
        // PHRF header = 17 bytes, then hopSec (8) + bandTopHz (8) -> mask at offset 33
        REQUIRE(b.size() > 33);
        b[33] = 8;
        checkIgnored(b);
    }
    SECTION("flags > 7 in frame data refused")
    {
        auto b = validPhrf;
        // First take header ends at 17 + 55 = 72; first frame flags is at 72 + 2*kPhraseBands + 4
        const std::size_t flagsAt = 17 + 55 + 2 * kPhraseBands + 4;
        REQUIRE(b.size() > flagsAt);
        b[flagsAt] = 8;
        checkIgnored(b);
    }
    SECTION("tails > 256 refused even with full payload bytes")
    {
        // Build takeA with 2 minimal frames and 257 tails
        std::vector<std::uint8_t> b;
        b.push_back(1);
        putI64(b, 1796284800000);
        putF64(b, kFs);
        auto pushTake = [&](std::uint32_t tailCount, std::uint32_t tailPoint) {
            putF64(b, 0.01);
            putF64(b, 8000.0);
            b.push_back(0);
            putF64(b, 0.0);
            putF64(b, 0.0);
            putF64(b, 2.7);
            putF64(b, 0.0);
            putU16(b, static_cast<std::uint16_t>(kPhraseBands));
            putU32(b, 2u);
            b.resize(b.size() + 2 * (2 * kPhraseBands + 5));
            putU32(b, tailCount);
            for (std::uint32_t i = 0; i < tailCount; ++i)
            {
                putU32(b, tailPoint);
                putU16(b, 100u);
            }
        };
        pushTake(session::state::kMaxPhraseTails + 1u, 0u);
        pushTake(0u, 0u);
        checkIgnored(b);
    }
    SECTION("tail frame index >= frames refused")
    {
        std::vector<std::uint8_t> b;
        b.push_back(1);
        putI64(b, 1796284800000);
        putF64(b, kFs);
        auto pushTake = [&](std::uint32_t tailCount, std::uint32_t tailPoint) {
            putF64(b, 0.01);
            putF64(b, 8000.0);
            b.push_back(0);
            putF64(b, 0.0);
            putF64(b, 0.0);
            putF64(b, 2.7);
            putF64(b, 0.0);
            putU16(b, static_cast<std::uint16_t>(kPhraseBands));
            putU32(b, 2u);
            b.resize(b.size() + 2 * (2 * kPhraseBands + 5));
            putU32(b, tailCount);
            for (std::uint32_t i = 0; i < tailCount; ++i)
            {
                putU32(b, tailPoint);
                putU16(b, 100u);
            }
        };
        pushTake(1u, 2u); // point == frames (2)
        pushTake(0u, 0u);
        checkIgnored(b);
    }
    SECTION("oversized frameCount refused before allocation")
    {
        std::vector<std::uint8_t> b;
        b.push_back(1);
        putI64(b, 1796284800000);
        putF64(b, kFs);
        putF64(b, 0.01); // hopSec
        putF64(b, 8000.0); // bandTopHz
        b.push_back(0); // scalarMask
        putF64(b, 0.0);
        putF64(b, 0.0);
        putF64(b, 2.7);
        putF64(b, 0.0);
        putU16(b, static_cast<std::uint16_t>(kPhraseBands));
        const auto frames = session::state::kMaxPhraseFrames + 1u;
        putU32(b, frames);
        // 帧数据齐全，验证拒绝依据是帧数上限。
        constexpr std::size_t frameBytes = 2 * kPhraseBands + 5;
        b.resize(b.size() + frames * frameBytes + sizeof(std::uint32_t));
        constexpr std::size_t refHeaderBytes = 17;
        const std::vector<std::uint8_t> secondTake(b.begin() + refHeaderBytes, b.end());
        b.insert(b.end(), secondTake.begin(), secondTake.end());
        checkIgnored(b);
    }
    SECTION("oversized bandCount refused before allocation")
    {
        std::vector<std::uint8_t> b;
        b.push_back(1);
        putI64(b, 1796284800000);
        putF64(b, kFs);
        putF64(b, 0.01);
        putF64(b, 8000.0);
        b.push_back(0);
        putF64(b, 0.0);
        putF64(b, 0.0);
        putF64(b, 2.7);
        putF64(b, 0.0);
        putU16(b, static_cast<std::uint16_t>(session::state::kMaxPhraseBands + 1u));
        putU32(b, 10u);
        checkIgnored(b);
    }
    SECTION("encode refuses takes exceeding frame or tail limits")
    {
        session::SavedState overFrames = in;
        const std::size_t tooMany = session::state::kMaxPhraseFrames + 1u;
        overFrames.phraseRef->takeA.bandDb.resize(tooMany);
        overFrames.phraseRef->takeA.levelDb.resize(tooMany);
        overFrames.phraseRef->takeA.f0Semitones.resize(tooMany);
        overFrames.phraseRef->takeA.active.resize(tooMany);
        overFrames.phraseRef->takeA.voiced.resize(tooMany);
        overFrames.phraseRef->takeA.clipped.resize(tooMany);
        CHECK_FALSE(session::state::phraseTakeFits(overFrames.phraseRef->takeA));
        const auto encodedFrames = session::state::encode(overFrames);
        session::SavedState decodedFrames;
        REQUIRE(session::state::decode(encodedFrames.data(), encodedFrames.size(), decodedFrames) ==
                session::state::Read::Loaded);
        CHECK_FALSE(decodedFrames.phraseRef.has_value());

        session::SavedState overTails = in;
        overTails.phraseRef->takeA.wordTails.assign(session::state::kMaxPhraseTails + 1u, {0u, -10.0});
        CHECK_FALSE(session::state::phraseTakeFits(overTails.phraseRef->takeA));
        const auto encodedTails = session::state::encode(overTails);
        session::SavedState decodedTails;
        REQUIRE(session::state::decode(encodedTails.data(), encodedTails.size(), decodedTails) ==
                session::state::Read::Loaded);
        CHECK_FALSE(decodedTails.phraseRef.has_value());
    }
    SECTION("RSLT-14 rejects finite mask with high bits set")
    {
        auto isPhraseRslt = [](const std::uint8_t* data, std::size_t len) {
            return len >= 2 && data[0] == 0 && data[1] == static_cast<std::uint8_t>(session::Section::Phrase);
        };
        auto rslt = extractChunk(base, "RSLT", isPhraseRslt);
        // slot(1) + section(1) + stale(1) + level(1) + reason(1) + state(1) + unknownReason(1) + hint(1) +
        // silenceReliable(1) + takeIndex(8) = 17 bytes before u16 mask
        REQUIRE(rslt.size() >= 19);
        rslt[18] |= 0x40u; // bit 14 set (only bits 0..13 are valid)
        const auto mutated = replaceChunkMatching(base, "RSLT", isPhraseRslt, rslt);
        session::SavedState out;
        CHECK(session::state::decode(mutated.data(), mutated.size(), out) == session::state::Read::Blank);
    }
}

TEST_CASE("phrase reference, compare loop, and PHRF round-trip work at 44.1 kHz")
{
    constexpr double fs = 44100.0;
    session::StepContext ctx;
    ctx.sampleRate = fs;
    auto refScript = session::makePhraseReferenceScript(ctx, nullptr);
    feedBlocks(*refScript, sentenceAudio(fs, false, 1.0, 0.5, 1.3));
    feedBlocks(*refScript, sentenceAudio(fs, false, 1.02, 0.5, 1.3));
    REQUIRE(refScript->done());
    const auto out = refScript->finish();
    REQUIRE(out.phraseRef.has_value());
    CHECK(out.phraseRef->sampleRate == Catch::Approx(fs));

    session::SavedState saved;
    saved.sampleRate = fs;
    saved.channels = 1;
    saved.phraseRef = *out.phraseRef;
    const auto bytes = session::state::encode(saved);
    session::SavedState restored;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), restored) == session::state::Read::Loaded);
    REQUIRE(restored.phraseRef.has_value());

    auto cmpScript = session::makePhraseCompareScript(ctx, *restored.phraseRef, nullptr);
    const auto base = sentenceAudio(fs, false, 1.0, 0.5, 1.3);
    feedBlocks(*cmpScript, base);
    const auto r1 = cmpScript->takeIntermediatePhraseResult();
    REQUIRE(r1.has_value());
    CHECK(r1->result.verdict.state == PhraseState::Consistent);
    CHECK(r1->result.measures.takeIndex == 1);

    feedBlocks(*cmpScript, scaled(highShelf(base, fs, -2.0, 350.0), 8.0));
    const auto r2 = cmpScript->takeIntermediatePhraseResult();
    REQUIRE(r2.has_value());
    CHECK(r2->result.verdict.state == PhraseState::Different);
    CHECK(r2->result.verdict.hint == PhraseHint::Closer);
    CHECK(r2->result.measures.takeIndex == 2);
}

TEST_CASE("确认项随工程保存，旧工程默认说话并可重判已保存结果")
{
    const auto audio = sentenceAudio(kFs, false, 1.0, 0.2, 0.3);
    const auto take = analysePhraseTake(audio, kFs);
    session::SavedState saved;
    saved.sampleRate = kFs;
    saved.channels = 1;
    saved.phraseRef = session::PhraseReference{take, take, 1796284800000, kFs};
    saved.phraseChecks = kSingingPhraseChecks;
    saved.results.phrase.emplace();
    auto& r = *saved.results.phrase;
    r.verdict.state = PhraseState::Consistent;
    r.verdict.checkStatuses = {PhraseCheckStatus::Unchecked, PhraseCheckStatus::Pass,      PhraseCheckStatus::Unchecked,
                               PhraseCheckStatus::Pass,      PhraseCheckStatus::Unchecked, PhraseCheckStatus::Unchecked,
                               PhraseCheckStatus::Unchecked};
    r.measures = {8.0, 0.0, 0.0, 0.0, 2.0, 0.0, 1.0, 2.5, 2.5, 2.5, 3.0, 2, 1.0, 0.25};
    const auto bytes = session::state::encode(saved);
    session::SavedState decoded;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), decoded) == session::state::Read::Loaded);
    CHECK(decoded.phraseChecks == kSingingPhraseChecks);
    REQUIRE(decoded.results.phrase);
    CHECK(decoded.results.phrase->measures.rateLimitLog2 == 0.25);
    CHECK(decoded.results.phrase->verdict.checkStatuses == r.verdict.checkStatuses);

    auto sess = extractChunk(bytes, "SESS");
    sess.pop_back(); // 旧 SESS 没有勾选位掩码。
    auto isPhrase = [](const std::uint8_t* data, std::size_t size) {
        return size >= 2 && data[0] == 0 && data[1] == static_cast<std::uint8_t>(session::Section::Phrase);
    };
    auto rslt = extractChunk(bytes, "RSLT", isPhrase);
    rslt.resize(19 + 14 * sizeof(double)); // 旧 RSLT-14 到原有的 14 个连续量为止。
    const auto old = replaceChunkMatching(replaceChunk(bytes, "SESS", sess), "RSLT", isPhrase, rslt);
    REQUIRE(session::state::decode(old.data(), old.size(), decoded) == session::state::Read::Loaded);
    CHECK(decoded.phraseChecks == kSpeechPhraseChecks);
    CHECK(decoded.phraseChecks == 0x7F); // 没存过勾选的旧工程按说话预设读回，含语速

    session::Session session;
    session.restore(decoded);
    const auto before = session.view();
    REQUIRE(before.results.phrase);
    CHECK(before.phrase.checks == kSpeechPhraseChecks);
    CHECK(before.results.phrase->verdict.state == PhraseState::Different);
    CHECK(before.results.phrase->measures.f0LimitSemitones == 1.0);
    using Reply = session::Session::SetPhraseChecks;
    CHECK(session.setPhraseChecks(0) == Reply::BadArg);
    CHECK(session.view().phrase.checks == kSpeechPhraseChecks);
    CHECK(session.setPhraseChecks(kSingingPhraseChecks) == Reply::Ok);
    const auto after = session.view();
    REQUIRE(after.results.phrase);
    CHECK(after.phrase.hasReference);
    CHECK(after.phrase.takeIndex == before.phrase.takeIndex);
    CHECK(after.results.phrase->verdict.state == PhraseState::Consistent);
    CHECK(after.results.phrase->verdict.checkStatuses == r.verdict.checkStatuses);
    CHECK(session.save().phraseChecks == kSingingPhraseChecks);
}

TEST_CASE("工程里存着的旧说话勾选（没有语速）原样读回，不改成新预设")
{
    constexpr auto kSaved = static_cast<PhraseChecks>(kAllPhraseChecks ^ phraseCheckBit(PhraseCheckItem::Rate));
    STATIC_REQUIRE(kSaved == 0x3F);
    const auto take = analysePhraseTake(sentenceAudio(kFs, false, 1.0, 0.2, 0.3), kFs);
    session::SavedState saved;
    saved.sampleRate = kFs;
    saved.channels = 1;
    saved.phraseRef = session::PhraseReference{take, take, 1796284800000, kFs};
    saved.phraseChecks = kSaved;
    saved.results.phrase.emplace();
    auto& r = *saved.results.phrase;
    r.verdict.state = PhraseState::Consistent;
    r.verdict.checkStatuses.fill(PhraseCheckStatus::Pass);
    r.verdict.checkStatuses[static_cast<std::size_t>(PhraseCheckItem::Rate)] = PhraseCheckStatus::Unchecked;
    // 语速 0.8 倍超出容差：勾选被悄悄换成新预设的话，结论会从一致变成不一致
    r.measures = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.8, 2.5, 2.5, 2.5, 3.0, 1, 1.0, 0.25};
    const auto bytes = session::state::encode(saved);
    session::SavedState decoded;
    REQUIRE(session::state::decode(bytes.data(), bytes.size(), decoded) == session::state::Read::Loaded);
    CHECK(decoded.phraseChecks == kSaved);

    session::Session session;
    session.restore(decoded);
    const auto view = session.view();
    CHECK(view.phrase.checks == kSaved);
    REQUIRE(view.results.phrase);
    CHECK(view.results.phrase->verdict.state == PhraseState::Consistent);
    CHECK(view.results.phrase->verdict.checkStatuses == r.verdict.checkStatuses);
    CHECK(session.save().phraseChecks == kSaved);

    // 用户点一下“说话”才换成七项，这一遍随即按语速重判
    CHECK(session.setPhraseChecks(kSpeechPhraseChecks) == session::Session::SetPhraseChecks::Ok);
    CHECK(session.view().results.phrase->verdict.state == PhraseState::Different);
    CHECK(session.save().phraseChecks == kAllPhraseChecks);
}

TEST_CASE("snapshot JSON encodes phrase root and results.phrase keys in contract order with NaN as null")
{
    session::SessionView v;
    v.phrase.hasReference = true;
    v.phrase.refCreatedAtMs = 1796284800000;
    v.phrase.refSampleRate = kFs;
    v.phrase.takeIndex = 2;
    v.phrase.loopSeq = 3;
    v.results.phrase = PhraseResult{};
    v.results.phrase->measures.takeIndex = 2;

    const JsonNode root = JsonReader(session::snapshotJson(v)).parse();
    CHECK(root["phrase"].keys() == names(bridge::kSnapshotPhrase));
    CHECK(root["phrase"]["hasReference"].flag);
    CHECK(root["phrase"]["refCreatedAtMs"].number == Catch::Approx(1796284800000.0));
    CHECK(root["phrase"]["refSampleRate"].number == Catch::Approx(kFs));
    CHECK(root["phrase"]["loopSeq"].number == Catch::Approx(3.0));
    CHECK(root["results"]["phrase"].keys() == withCommon(bridge::kResultPhrase));
    CHECK(root["results"]["phrase"]["levelDeltaDb"].kind == JsonNode::Kind::Null);
    CHECK(root["results"]["phrase"]["takeIndex"].number == Catch::Approx(2.0));
}
