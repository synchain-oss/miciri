// SPDX-License-Identifier: GPL-3.0-or-later
//
// 录音页的确认项：桥的 setPhraseChecks 只认确认项线上名字组成的数组。空数组、不是数组、超过七项、
// 不认识的名字、重复的名字、不是字符串的元素都回空（编辑器据此回 bad-arg），与假桥的校验规则一致。
#include <catch2/catch_test_macros.hpp>

#include "plugin/BridgeBase.h"

namespace
{
juce::Array<juce::var> args(const juce::var& v)
{
    juce::Array<juce::var> a;
    a.add(v);
    return a;
}

juce::var list(std::initializer_list<juce::var> items)
{
    juce::Array<juce::var> a;
    for (const auto& item : items)
        a.add(item);
    return juce::var(a);
}
} // namespace

TEST_CASE("setPhraseChecks parses item names into the bit mask", "[plugin][bridge][phrase]")
{
    using miciri::bridge::parsePhraseChecks;
    CHECK(parsePhraseChecks(args(list({"level"}))) == std::optional<std::uint8_t>{0x01});
    CHECK(parsePhraseChecks(args(list({"distance", "high"}))) == std::optional<std::uint8_t>{0x0A});
    CHECK(parsePhraseChecks(args(list({"rate", "pitch"}))) == std::optional<std::uint8_t>{0x60});
    CHECK(parsePhraseChecks(args(list({"level", "distance", "low", "high", "alpha", "pitch", "rate"}))) ==
          std::optional<std::uint8_t>{0x7F});
}

TEST_CASE("setPhraseChecks rejects malformed arguments", "[plugin][bridge][phrase]")
{
    using miciri::bridge::parsePhraseChecks;
    CHECK_FALSE(parsePhraseChecks({}));
    CHECK_FALSE(parsePhraseChecks(args(list({}))));
    CHECK_FALSE(parsePhraseChecks(args("level")));
    CHECK_FALSE(parsePhraseChecks(args(list({"level", "level"}))));
    CHECK_FALSE(parsePhraseChecks(args(list({"room"}))));
    CHECK_FALSE(parsePhraseChecks(args(list({"Level"}))));
    CHECK_FALSE(parsePhraseChecks(args(list({1}))));
    CHECK_FALSE(parsePhraseChecks(args(list({"level", "distance", "low", "high", "alpha", "pitch", "rate", "level"}))));
    juce::Array<juce::var> two;
    two.add(list({"level"}));
    two.add(list({"high"}));
    CHECK_FALSE(parsePhraseChecks(two));
}
