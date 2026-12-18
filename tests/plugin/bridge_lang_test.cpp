// SPDX-License-Identifier: GPL-3.0-or-later
//
// 界面语言：桥的 setLang 只认 zh、en、fr；首次启动按系统语言选语言；用户级默认值里存下来的 fr
// 能读回，不认识的值不会写进去。“用户显式选过语言”决定开窗后要不要先显示选语言页：没存过是没选过，
// 选一次就是选过；设置文件写不进去时这次选择仍在本进程里算数，换一个进程（重开宿主）才会再问。
#include <catch2/catch_test_macros.hpp>

#include <juce_data_structures/juce_data_structures.h>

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

    // 换一个进程（这里用重新指定同一个存储目录来模拟，它会清掉本进程里记着的选择）：选过与语言都从文件读回
    miciri::uidefaults::setStorageDirForTests(dir);
    CHECK(miciri::uidefaults::langChosenGlobal());
    CHECK(miciri::uidefaults::langGlobal() == "en");

    miciri::uidefaults::setStorageDirForTests({});
    // 只删本测试自己新建的目录：先核对它在系统临时目录下、名字带本测试的前缀
    REQUIRE(dir.getParentDirectory() == juce::File::getSpecialLocation(juce::File::tempDirectory));
    REQUIRE(dir.getFileName().startsWith("miciri-lang-test-"));
    dir.deleteRecursively();
}

TEST_CASE("an unknown language does not count as having chosen", "[plugin][bridge][lang]")
{
    const auto dir = juce::File::getSpecialLocation(juce::File::tempDirectory)
                         .getChildFile("miciri-lang-test-" + juce::String::toHexString(juce::Random().nextInt64()));
    REQUIRE(dir.createDirectory().wasOk());
    miciri::uidefaults::setStorageDirForTests(dir);

    miciri::uidefaults::chooseLangGlobal("de");
    CHECK_FALSE(miciri::uidefaults::langChosenGlobal());
    CHECK(miciri::uidefaults::langGlobal().isEmpty());

    miciri::uidefaults::setStorageDirForTests({});
    REQUIRE(dir.getParentDirectory() == juce::File::getSpecialLocation(juce::File::tempDirectory));
    REQUIRE(dir.getFileName().startsWith("miciri-lang-test-"));
    dir.deleteRecursively();
}

TEST_CASE("a language choice that cannot be saved still counts within this process", "[plugin][bridge][lang]")
{
    // 把存储目录指到一个普通文件上：设置文件建不出来，读到的是空的，写一定失败
    const auto blocker = juce::File::getSpecialLocation(juce::File::tempDirectory)
                             .getChildFile("miciri-lang-test-" + juce::String::toHexString(juce::Random().nextInt64()));
    REQUIRE(blocker.replaceWithText("not a directory"));
    const auto settings = blocker.getChildFile("ui-defaults.settings");
    miciri::uidefaults::setStorageDirForTests(blocker);

    CHECK_FALSE(miciri::uidefaults::langChosenGlobal());
    CHECK(miciri::uidefaults::langGlobal().isEmpty());

    // 选了但写不进去：这个进程里照样算选过，之后开的窗口不再问，语言也是刚选的
    miciri::uidefaults::chooseLangGlobal("fr");
    CHECK_FALSE(settings.exists());
    CHECK(miciri::uidefaults::langChosenGlobal());
    CHECK(miciri::uidefaults::langGlobal() == "fr");

    // 再选一次仍写不进去：以最近一次为准；不认识的值不动已经记着的
    miciri::uidefaults::chooseLangGlobal("en");
    CHECK(miciri::uidefaults::langGlobal() == "en");
    miciri::uidefaults::chooseLangGlobal("de");
    CHECK(miciri::uidefaults::langGlobal() == "en");
    CHECK(miciri::uidefaults::langChosenGlobal());

    // 换一个进程：文件里什么都没有，又回到没选过（下次打开会再问一次）
    miciri::uidefaults::setStorageDirForTests(blocker);
    CHECK_FALSE(miciri::uidefaults::langChosenGlobal());
    CHECK(miciri::uidefaults::langGlobal().isEmpty());

    miciri::uidefaults::setStorageDirForTests({});
    // 只删本测试自己新建的那个文件：先核对它在系统临时目录下、名字带本测试的前缀、不是目录
    REQUIRE(blocker.getParentDirectory() == juce::File::getSpecialLocation(juce::File::tempDirectory));
    REQUIRE(blocker.getFileName().startsWith("miciri-lang-test-"));
    REQUIRE(blocker.existsAsFile());
    blocker.deleteFile();
}

TEST_CASE("a saved choice follows the file, so another process can still change it", "[plugin][bridge][lang]")
{
    const auto dir = juce::File::getSpecialLocation(juce::File::tempDirectory)
                         .getChildFile("miciri-lang-test-" + juce::String::toHexString(juce::Random().nextInt64()));
    REQUIRE(dir.createDirectory().wasOk());
    miciri::uidefaults::setStorageDirForTests(dir);

    miciri::uidefaults::chooseLangGlobal("en");
    REQUIRE(miciri::uidefaults::langGlobal() == "en");

    // 别的宿主进程后来把语言改成了法语（直接改文件来模拟）：写成功过的进程不拿自己记着的盖掉它
    {
        juce::PropertiesFile::Options options;
        options.storageFormat = juce::PropertiesFile::storeAsXML;
        options.millisecondsBeforeSaving = 0;
        juce::PropertiesFile other(dir.getChildFile("ui-defaults.settings"), options);
        other.setValue("lang", "fr");
        REQUIRE(other.save());
    }
    CHECK(miciri::uidefaults::langGlobal() == "fr");
    CHECK(miciri::uidefaults::langChosenGlobal());

    miciri::uidefaults::setStorageDirForTests({});
    REQUIRE(dir.getParentDirectory() == juce::File::getSpecialLocation(juce::File::tempDirectory));
    REQUIRE(dir.getFileName().startsWith("miciri-lang-test-"));
    dir.deleteRecursively();
}
