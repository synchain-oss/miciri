// SPDX-License-Identifier: GPL-3.0-or-later
//
// 界面语言：桥的 setLang 只认 zh、en、fr；首次启动按系统语言选语言；用户级默认值里存下来的 fr
// 能读回，不认识的值不会写进去。
#include <catch2/catch_test_macros.hpp>

#include "plugin/BridgeBase.h"
#include "plugin/UiDefaultsStore.h"

namespace
{
juce::Array<juce::var> args(const juce::var& v)
{
    juce::Array<juce::var> a;
    a.add(v);
    return a;
}

bool failedWith(const juce::var& receipt, const char* reason)
{
    return receipt.getProperty("ok", true) == juce::var(false) &&
           receipt.getProperty("reason", {}).toString() == reason;
}
} // namespace

TEST_CASE("setLang accepts exactly zh, en and fr", "[plugin][bridge][lang]")
{
    using miciri::bridge::respondSetLang;
    juce::String accepted;
    const auto take = [&accepted](const juce::String& code) { accepted = code; };

    for (const char* code : {"zh", "en", "fr"})
    {
        accepted = {};
        const auto receipt = respondSetLang(args(code), take);
        INFO(code);
        CHECK(static_cast<bool>(receipt.getProperty("ok", false)));
        CHECK(receipt.getProperty("lang", {}).toString() == code);
        CHECK(accepted == code);
    }

    accepted = {};
    for (const char* bad : {"de", "FR", "fr-FR", "", "constructor"})
    {
        INFO(bad);
        CHECK(failedWith(respondSetLang(args(bad), take), "bad-lang"));
    }
    CHECK(failedWith(respondSetLang(args(juce::var(3)), take), "bad-lang"));
    CHECK(failedWith(respondSetLang({}, take), "bad-lang"));
    CHECK(accepted.isEmpty()); // 被拒的值不会写进去
}

TEST_CASE("the first launch follows the system language", "[plugin][bridge][lang]")
{
    using miciri::bridge::langForSystem;
    CHECK(langForSystem("zh") == "zh");
    CHECK(langForSystem("zh-CN") == "zh");
    CHECK(langForSystem("ZH") == "zh");
    CHECK(langForSystem("fr") == "fr");
    CHECK(langForSystem("fr-FR") == "fr");
    CHECK(langForSystem("fr-CA") == "fr");
    CHECK(langForSystem("FR") == "fr");
    CHECK(langForSystem("en") == "en");
    CHECK(langForSystem("en-GB") == "en");
    CHECK(langForSystem("de") == "en");
    CHECK(langForSystem("") == "en");
    // 全部结果都在桥认得的语言里
    for (const char* sys : {"zh-TW", "fr-BE", "ja", "es", ""})
        CHECK(miciri::bridge::isSupportedLang(langForSystem(sys)));
}

TEST_CASE("the saved language round-trips and unknown values are ignored", "[plugin][bridge][lang]")
{
    const auto dir = juce::File::getSpecialLocation(juce::File::tempDirectory)
                         .getChildFile("miciri-lang-test-" + juce::String::toHexString(juce::Random().nextInt64()));
    REQUIRE(dir.createDirectory().wasOk());
    miciri::uidefaults::setStorageDirForTests(dir);

    CHECK(miciri::uidefaults::langGlobal().isEmpty());
    CHECK_FALSE(miciri::uidefaults::langChosenGlobal());

    miciri::uidefaults::chooseLangGlobal("fr");
    CHECK(miciri::uidefaults::langGlobal() == "fr");
    CHECK(miciri::uidefaults::langChosenGlobal());

    miciri::uidefaults::chooseLangGlobal("en");
    CHECK(miciri::uidefaults::langGlobal() == "en");

    // 不认识的值被忽略：已存的语言原样保留
    miciri::uidefaults::chooseLangGlobal("de");
    CHECK(miciri::uidefaults::langGlobal() == "en");

    miciri::uidefaults::setStorageDirForTests({});
    // 只删本测试自己新建的目录：先核对它在系统临时目录下、名字带本测试的前缀
    REQUIRE(dir.getParentDirectory() == juce::File::getSpecialLocation(juce::File::tempDirectory));
    REQUIRE(dir.getFileName().startsWith("miciri-lang-test-"));
    dir.deleteRecursively();
}
