// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>

#include "VoiceBandwidthSynth.h"
#include "config/Thresholds.h"
#include "voice/VoiceBandwidth.h"
#include "voice/VoiceBandwidthDetail.h"

using namespace miciri::core;
using namespace miciri::testing;
namespace b = miciri::thr::voice_bandwidth;

TEST_CASE("人声带宽按人声判缺高频，按底噪区分原因")
{
    auto x = bandwidthSpeech();
    SECTION("全频带")
    {
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Ok);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.hfRatioDb >= -25.0);
        CHECK(r.measures.hfRatioDb <= 0.0);
        CHECK_FALSE(r.dark);
    }
    SECTION("高频平缓衰减到偏暗提示区间")
    {
        // 低通正反各一次，与原信号混合以保留低电平的宽带高频。
        auto lows = bandwidthLowpass(x, 2, 9000.0);
        std::reverse(lows.begin(), lows.end());
        lows = bandwidthLowpass(lows, 2, 9000.0);
        std::reverse(lows.begin(), lows.end());
        for (double& sample : x)
            sample *= 0.16;
        mix(x, lows, 0.84);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.measures.hfRatioDb >= b::hf_ratio_boundary_db);
        CHECK(r.measures.hfRatioDb < b::dark_hint_below_db);
        CHECK(r.state == VoiceBandwidthState::Ok);
        CHECK(r.dark);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.cutoffHz == 0.0);
        CHECK(r.measures.lackingFromHz == 0.0);
    }
    SECTION("四阶低通只作用于人声")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Mic);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.hfRatioDb < b::hf_ratio_boundary_db);
        CHECK_FALSE(r.dark);
    }
    SECTION("陡低通作用于人声和底噪")
    {
        addBandwidthFloor(x);
        x = bandwidthLowpass(x, 16, 7000.0);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Path);
    }
    SECTION("数字静音不足以归因")
    {
        const auto r = analyseVoiceBandwidth(bandwidthLowpass(x, 4, 6000.0), kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
    }
    SECTION("底噪谱比落在两个归因档界之间")
    {
        // 用二阶平缓滚降底噪（无陡峭路径截断），使底噪谱比落在 -20 与 -12 dB 之间。
        x = bandwidthLowpass(x, 4, 6000.0);
        mix(x, bandwidthLowpass(whiteNoise(x.size(), 0.00025, 282), 2, 1500.0));
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.measures.cutoffHz == 0.0);
        CHECK(r.measures.noiseTiltDb > b::cause_path_below_db);
        CHECK(r.measures.noiseTiltDb < b::cause_mic_at_least_db);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
    }
    SECTION("谱比低于档界但中频余量不足")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        for (double& v : x)
            v *= fromDb(-23.0);
        // 补一段 300 ms 干净停顿，使停顿防护通过，确认低电平本身仍报 LowLevel。
        x.resize(x.size() + static_cast<std::size_t>(0.3 * kVoiceBandwidthRate), 0.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.measures.hfRatioDb < b::hf_ratio_boundary_db);
        CHECK(r.measures.midOverNoiseDb + b::hf_ratio_boundary_db < b::lacking_margin_db);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::LowLevel);
    }
    SECTION("低电平人声不足以确认缺高频")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        for (double& v : x)
            v *= fromDb(-30.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(
            (r.unknownReason == VoiceBandwidthUnknown::LowLevel || r.unknownReason == VoiceBandwidthUnknown::NoPause));
    }
}

TEST_CASE("人声带宽的缺测与保护条件")
{
    SECTION("无擦音")
    {
        // 元音只有 1.8 kHz 以下的谐波。底噪托住高频（5–12.5 kHz 不比参考低 55 dB）时停在擦音不足
        auto x = bandwidthSpeech(false);
        mix(x, whiteNoise(x.size(), 0.003, 282));
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, kVoiceBandwidthRate);
        CHECK(a.result.measures.sibilantFrames < b::sibilant_min_frames);
        CHECK(a.edge.m58Db > b::nopause_lacking_rel_max_db);
        CHECK(a.result.state == VoiceBandwidthState::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::FewSibilants);

        // 底噪很低时 5–12.5 kHz 比参考低 55 dB 以上：本要报擦音不足，改由不依赖停顿的判据判缺高频
        auto dark = bandwidthSpeech(false);
        addBandwidthFloor(dark);
        const auto d = voice::analyseVoiceBandwidthWithDiag(dark, kVoiceBandwidthRate);
        CHECK(d.result.measures.sibilantFrames < b::sibilant_min_frames);
        CHECK(d.edge.m58Db <= b::nopause_lacking_rel_max_db);
        CHECK(d.edge.noPauseLacking);
        CHECK(d.result.state == VoiceBandwidthState::Lacking);
        CHECK(d.result.cause == VoiceBandwidthCause::Unknown);
    }
    SECTION("无停顿")
    {
        auto x = bandwidthSpeech(true, false);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::NoPause);
    }
    SECTION("低采样率优先于长度")
    {
        const auto r = analyseVoiceBandwidth({}, 32000.0);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::SampleRate);
        CHECK(std::isnan(r.measures.hfRatioDb));
        CHECK(r.measures.activeFrames == 0);
    }
    SECTION("不足两帧")
    {
        const auto r = analyseVoiceBandwidth(std::vector<double>(1279), kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::TooShort);
        CHECK(std::isnan(r.measures.quietGapDb));
        CHECK(r.measures.quietFrames == 0);
        const auto twoFrames = analyseVoiceBandwidth(std::vector<double>(1280), kVoiceBandwidthRate);
        CHECK(twoFrames.unknownReason == VoiceBandwidthUnknown::NoPause);
        CHECK(twoFrames.measures.quietFrames == 2);
    }
    SECTION("全零与非有限样本")
    {
        const auto r = analyseVoiceBandwidth(std::vector<double>(48000), kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::NoPause);
        CHECK(r.measures.sibilantFrames == 0); // 噪声参考为 0 时全零帧不能算擦音

        auto x = bandwidthSpeech();
        addBandwidthFloor(x);
        x[100] = std::numeric_limits<double>::quiet_NaN();
        x[1000] = std::numeric_limits<double>::infinity();
        const auto invalid = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(invalid.state == VoiceBandwidthState::Unknown);
        CHECK(invalid.unknownReason == VoiceBandwidthUnknown::InvalidInput);
        x[100] = x[1000] = 0.0;
        const auto clean = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(invalid.measures.hfRatioDb == clean.measures.hfRatioDb);

        std::vector<double> quiet(48000);
        quiet[100] = std::numeric_limits<double>::infinity();
        CHECK(analyseVoiceBandwidth(quiet, kVoiceBandwidthRate).unknownReason == VoiceBandwidthUnknown::InvalidInput);

        quiet[100] = std::numeric_limits<double>::max();
        const auto overflow = analyseVoiceBandwidth(quiet, kVoiceBandwidthRate);
        CHECK(overflow.state == VoiceBandwidthState::Unknown);
        CHECK(overflow.unknownReason == VoiceBandwidthUnknown::InvalidInput);
    }
}

TEST_CASE("擦音段按真帧间的空隙合并，并计入中间帧")
{
    using voice::countSibilantFrames;
    CHECK(countSibilantFrames({1, 1, 1, 0, 0, 0, 1, 1}, 8, 3) == 8);
    CHECK(countSibilantFrames({1, 1, 1, 0, 0, 0, 0, 1, 1}, 8, 3) == 0);
    CHECK(countSibilantFrames(std::vector<bool>(7, true), 8, 3) == 0);
    CHECK(countSibilantFrames(std::vector<bool>(8, true), 8, 3) == 8);
}

TEST_CASE("百分位线性插值，频带两端按比例积分")
{
    CHECK(dsp::percentile({30.0, 0.0, 10.0}, 75.0) == 20.0);
    // 频带覆盖三个 bin 的 1/4、全部、1/2，bin 宽为 10 Hz。
    CHECK(voice::integrateBand({2.0, 4.0, 8.0}, 10.0, 2.5, 20.0) == 85.0);
}

TEST_CASE("人声带宽扣底噪后两带均保留功率下限")
{
    // 正好每个 hop 重复，所有帧的功率谱相同，活动谱减底噪谱为零。
    const auto period = whiteNoise(256, 0.001, 321);
    std::vector<double> x(48000);
    for (std::size_t i = 0; i < x.size(); ++i)
        x[i] = period[i % period.size()];
    const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
    CHECK(r.measures.hfOverNoiseDb == within(10.0 * std::log10(0.05), 1e-9));
    CHECK(r.measures.hfRatioDb == within(r.measures.noiseTiltDb, 1e-9));
}

namespace
{
// 标准 -3 dB 巴特沃斯低通（偶数阶，每阶 6 dB/oct；4 阶即 24 dB/oct）。
std::vector<double> butterworthLowpass3db(const std::vector<double>& x, int order, double hz, double fs)
{
    const double corner = std::tan(kPi * hz / fs);
    const double omega = 2.0 * std::atan(corner);
    const double c = std::cos(omega);
    std::vector<dsp::Biquad> stages;
    for (int k = 0; k < order / 2; ++k)
    {
        const double alpha = std::sin(omega) * std::cos(kPi * (2 * k + 1) / (2 * order));
        const double a0 = 1.0 + alpha;
        const double b0 = (1.0 - c) / (2.0 * a0);
        stages.push_back({b0, 2.0 * b0, b0, -2.0 * c / a0, (1.0 - alpha) / a0});
    }
    return voice::filtered(dsp::BiquadCascade(std::move(stages)), x);
}

// 简易粉红噪声（Paul Kellet 三极点近似），归一化到指定 RMS。
std::vector<double> pinkNoise(std::size_t n, double rms, std::uint64_t seed)
{
    const auto w = whiteNoise(n, 1.0, seed);
    std::vector<double> y(n);
    double b0 = 0.0, b1 = 0.0, b2 = 0.0;
    double power = 0.0;
    for (std::size_t i = 0; i < n; ++i)
    {
        b0 = 0.99765 * b0 + w[i] * 0.0990460;
        b1 = 0.96300 * b1 + w[i] * 0.2965164;
        b2 = 0.57000 * b2 + w[i] * 1.0526913;
        y[i] = b0 + b1 + b2 + w[i] * 0.1848;
        power += y[i] * y[i];
    }
    const double scale = rms / std::sqrt(power / static_cast<double>(n));
    for (double& v : y)
        v *= scale;
    return y;
}

// 覆盖 100 Hz–16 kHz 的合成朗读句（元音谐波 + 噪声共振峰激励 + 擦音段 + 前后及句间停顿）。
std::vector<double> fullbandUtterance(double fs)
{
    const auto sec = [fs](double s) { return static_cast<std::size_t>(std::llround(s * fs)); };
    const std::size_t lead = sec(0.6);
    const std::size_t vowel = sec(0.28);
    const std::size_t sib = sec(0.18);
    const std::size_t gap = sec(0.22);
    const std::size_t ramp = sec(0.008);
    const std::size_t cell = vowel + sib + gap;
    const std::size_t total = lead + 5 * cell + lead;
    std::vector<double> out(total, 0.0);

    const auto rawNoise = whiteNoise(total, 1.0, 913);
    const auto sibBand = voice::filtered(voice::bandpass(4, 3800.0, 12000.0, fs), rawNoise);
    const auto vowelMid = voice::filtered(voice::bandpass(2, 400.0, 3200.0, fs), rawNoise);
    const auto breath = voice::filtered(voice::bandpass(2, 1500.0, 14000.0, fs), rawNoise);

    double peak = 0.0;
    for (std::size_t s = 0; s < 5; ++s)
    {
        const std::size_t base = lead + s * cell;
        const double f0 = 108.0 + 4.0 * static_cast<double>(s);
        for (std::size_t i = 0; i < vowel; ++i)
        {
            const double t = static_cast<double>(i) / fs;
            double v = 0.0;
            for (int h = 1; h <= 24; ++h)
                v += std::sin(2.0 * kPi * f0 * h * t) / std::pow(static_cast<double>(h), 1.35);
            v += 0.25 * vowelMid[base + i] + 0.08 * breath[base + i];
            const double env = static_cast<double>(std::min({i, vowel - 1 - i, ramp})) / static_cast<double>(ramp);
            out[base + i] = env * v;
            peak = std::max(peak, std::abs(out[base + i]));
        }
        for (std::size_t i = 0; i < sib; ++i)
        {
            const std::size_t idx = base + vowel + i;
            const double v = 0.85 * (sibBand[idx] + 0.25 * rawNoise[idx]);
            const double env = static_cast<double>(std::min({i, sib - 1 - i, ramp})) / static_cast<double>(ramp);
            out[idx] = env * v;
            peak = std::max(peak, std::abs(out[idx]));
        }
    }
    for (double& v : out)
        v *= fromDb(-10.0) / peak;
    return out;
}
} // namespace

TEST_CASE("路径截断检测、高频异常档与 30 段频谱色调")
{
    const double fs = kVoiceBandwidthRate;
    auto withPink = [](std::vector<double> x, double noiseDb = -65.0) {
        mix(x, pinkNoise(x.size(), fromDb(noiseDb), 404));
        return x;
    };

    SECTION("全频带不检出截断，100 Hz–10 kHz 不出现 missing")
    {
        const auto x = withPink(fullbandUtterance(fs));
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state == VoiceBandwidthState::Ok);
        CHECK(r.cause == VoiceBandwidthCause::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.cutoffHz == 0.0);
        CHECK(r.measures.lackingFromHz == 0.0);
        for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
        {
            CHECK(std::isfinite(r.measures.spectrumSpeechDb[i]));
            CHECK(std::isfinite(r.measures.spectrumNoiseDb[i]));
            if (kVoiceSpectrumHz[i] >= 100.0 && kVoiceSpectrumHz[i] <= 10000.0)
                CHECK(r.measures.spectrumTone[i] != SpectrumTone::Missing);
        }
        CHECK(r.measures.spectrumTone[16] == SpectrumTone::Ok); // 1 kHz 人声段为 ok
    }

    SECTION("4 kHz 24 dB/oct 低通同时作用于人声与底噪：压过擦音不足判 Lacking/Path")
    {
        const auto x = butterworthLowpass3db(withPink(fullbandUtterance(fs)), 4, 4000.0, fs);
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Path);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        // 4 kHz 的 ±1/3 倍频程范围：[4000 / 2^(1/3), 4000 * 2^(1/3)] ≈ [3175, 5040] Hz
        const double thirdOct = std::pow(2.0, 1.0 / 3.0);
        CHECK(r.measures.cutoffHz >= 4000.0 / thirdOct);
        CHECK(r.measures.cutoffHz <= 4000.0 * thirdOct);
        CHECK(r.measures.lackingFromHz == r.measures.cutoffHz);
        // 截断以下人声段为 ok，截断以上为 missing
        CHECK(r.measures.spectrumTone[13] == SpectrumTone::Ok); // 500 Hz
        CHECK(r.measures.spectrumTone[16] == SpectrumTone::Ok); // 1 kHz
        for (std::size_t i = 24; i < kVoiceSpectrumBands; ++i) // 6.3 kHz 以上
            CHECK(r.measures.spectrumTone[i] == SpectrumTone::Missing);
    }

    SECTION("7.5 kHz 24 dB/oct 路径截断判 Lacking/Path，截止频率接近 7.5–8 kHz")
    {
        const auto x = butterworthLowpass3db(withPink(fullbandUtterance(fs)), 4, 7500.0, fs);
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Path);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.cutoffHz >= 6500.0);
        CHECK(r.measures.cutoffHz <= 9000.0);
        CHECK(r.measures.lackingFromHz == r.measures.cutoffHz);
    }

    SECTION("12.5 kHz 路径截断判 Cutoff（高频发现异常）")
    {
        // 用 6 阶（36 dB/oct）在 12.5 kHz 截断，11–14 kHz 仍有一部分擦音但 16 kHz 明显跌落
        const auto x = butterworthLowpass3db(withPink(fullbandUtterance(fs)), 6, 12500.0, fs);
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state == VoiceBandwidthState::Cutoff);
        CHECK(r.cause == VoiceBandwidthCause::Path);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.cutoffHz >= 10000.0);
        CHECK(r.measures.cutoffHz < 15000.0);
        CHECK(r.measures.lackingFromHz == r.measures.cutoffHz);
        CHECK(r.measures.spectrumTone[16] == SpectrumTone::Ok); // 1 kHz
        CHECK(r.measures.spectrumTone[28] == SpectrumTone::Missing); // 16 kHz
    }

    SECTION("12.5 kHz 路径截断叠加 18.8 kHz 转换器单音：1/12 倍频程底噪断崖不成立，只靠 p1_fc 判 Cutoff/Path")
    {
        // 截断之后转换器带进一个听不见的单音（-85 dBFS，正落在 1/12 倍频程最高一段 18.8 kHz 的中心），
        // 底噪最高一段被它托回通带电平，1/12 倍频程底噪断崖不成立；1/3 倍频程路径截断只看到 16 kHz，不受影响。
        // 单音从 -95 到 -75 dBFS 结论都一样，这里取中间。
        const auto cut = butterworthLowpass3db(withPink(fullbandUtterance(fs)), 8, 12500.0, fs);
        const auto noTone = voice::analyseVoiceBandwidthWithDiag(cut, fs);
        REQUIRE(noTone.topCut.noiseCutoffHz >= b::cutoff_lacking_below_hz); // 对照：没有单音时底噪断崖成立

        auto x = cut;
        const double toneHz = 1000.0 * std::pow(10.0, 51.0 / 40.0);
        const double toneAmp = std::sqrt(2.0) * fromDb(-85.0);
        for (std::size_t i = 0; i < x.size(); ++i)
            x[i] += toneAmp * std::sin(2.0 * kPi * toneHz * static_cast<double>(i) / fs);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.pauseGuard.passed);
        CHECK_FALSE(a.topCut.aa16Flag);
        CHECK(a.topCut.noiseCutoffHz == 0.0);
        // 人声顶端确认照样要过（分支 A：顶端人声低、且比 4–8.9 kHz 低得多）
        CHECK(a.topCut.noiseConfirmSpeechTopRelDb <= b::topcut_noise_confirm_speech_top_max_db);
        CHECK(a.topCut.noiseConfirmSpeechTopDropDb >= b::topcut_noise_confirm_speech_drop_min_db);
        // 底噪断崖为 0 时 Cutoff/Path 只能来自 p1_fc ≥ 10 kHz，cutoffHz 就是 p1_fc
        CHECK(a.result.state == VoiceBandwidthState::Cutoff);
        CHECK(a.result.cause == VoiceBandwidthCause::Path);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(a.result.measures.cutoffHz >= b::cutoff_lacking_below_hz);
        CHECK(a.result.measures.cutoffHz < b::cutoff_detect_max_hz);
        CHECK(a.result.measures.lackingFromHz == a.result.measures.cutoffHz);
    }

    SECTION("8 阶 13 kHz 话筒低通只作用于人声：判 Cutoff/Mic，cutoffHz 在 12–14.5 kHz")
    {
        const auto x = withPink(bandwidthLowpass(fullbandUtterance(fs), 8, 13000.0));
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state == VoiceBandwidthState::Cutoff);
        CHECK(r.cause == VoiceBandwidthCause::Mic);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.cutoffHz >= 12000.0);
        CHECK(r.measures.cutoffHz <= 14500.0);
        CHECK(r.measures.lackingFromHz == r.measures.cutoffHz);
        CHECK(r.measures.spectrumTone[16] == SpectrumTone::Ok); // 1 kHz
        CHECK(r.measures.spectrumTone[28] == SpectrumTone::Missing); // 16 kHz
        CHECK(r.measures.spectrumTone[29] == SpectrumTone::Missing); // 20 kHz
    }

    SECTION("同样的 13 kHz 话筒低通配偏暗底噪、左侧信噪比约 20 dB：其余条件都满足，也不判上端截止")
    {
        // 偏暗的底噪（粉红噪声经 4 阶 6 kHz 低通）抬到让 4–8.9 kHz 的左侧信噪比落在原门槛 15 dB 与现门槛之间。
        // 左侧信噪比不够高时，说话人自身高频陡降加设备偏暗与真截止分不开，步骤 6 宁可不报。
        const auto speech = bandwidthLowpass(fullbandUtterance(fs), 8, 13000.0);
        const auto withDarkFloor = [&speech, fs](double noiseDb) {
            auto x = speech;
            mix(x, butterworthLowpass3db(pinkNoise(x.size(), fromDb(noiseDb), 404), 4, 6000.0, fs));
            return x;
        };
        const auto a = voice::analyseVoiceBandwidthWithDiag(withDarkFloor(-35.0), fs);
        const auto& t = a.topCut;
        CHECK(t.leftSnrDb >= 15.0); // 原门槛
        CHECK(t.leftSnrDb < b::topcut_speech_left_snr_min_db);
        // 步骤 6 的其余 8 项条件都满足，拦下它的只有左侧信噪比
        CHECK_FALSE(t.aa16Flag);
        CHECK(t.headroomDb >= b::topcut_speech_headroom_min_db);
        CHECK(t.slopeDiffDbOct >= b::topcut_speech_slope_diff_min_db_oct);
        CHECK(t.rightSlopeDbOct >= b::topcut_speech_right_slope_min_db_oct);
        CHECK(t.attBotDb >= b::topcut_speech_att_bot_min_db);
        CHECK(t.att16kDb >= b::topcut_speech_att_16k_min_db);
        CHECK(t.botRelDb <= b::topcut_speech_bot_rel_max_db);
        CHECK(t.hingeHz <= b::topcut_speech_hinge_max_hz);
        CHECK(t.topCutHz >= b::cutoff_lacking_below_hz);
        CHECK(t.topCutHz < b::topcut_speech_detect_max_hz);
        CHECK_FALSE(t.triggered);
        CHECK(a.result.state != VoiceBandwidthState::Cutoff);
        CHECK(a.result.state == VoiceBandwidthState::Ok);
        CHECK(a.result.measures.cutoffHz == 0.0);

        // 对照：同一底噪降 10 dB，左侧信噪比回到门槛以上，照旧判 Cutoff/Mic
        const auto quieter = voice::analyseVoiceBandwidthWithDiag(withDarkFloor(-45.0), fs);
        CHECK(quieter.topCut.leftSnrDb >= b::topcut_speech_left_snr_min_db);
        CHECK(quieter.topCut.triggered);
        CHECK(quieter.result.state == VoiceBandwidthState::Cutoff);
        CHECK(quieter.result.cause == VoiceBandwidthCause::Mic);
    }

    SECTION("8 阶 13 kHz 低通同时作用于人声与底噪：判 Cutoff/Path")
    {
        const auto x = bandwidthLowpass(withPink(fullbandUtterance(fs)), 8, 13000.0);
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state == VoiceBandwidthState::Cutoff);
        CHECK(r.cause == VoiceBandwidthCause::Path);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(r.measures.cutoffHz >= 10000.0);
        CHECK(r.measures.cutoffHz < b::topcut_noise_aa_min_hz);
        CHECK(r.measures.lackingFromHz == r.measures.cutoffHz);
    }

    SECTION("17 kHz 通路抗混叠截止：触发抗混叠屏蔽，不判 Cutoff")
    {
        const auto x = bandwidthLowpass(withPink(fullbandUtterance(fs)), 8, 17000.0);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.topCut.aa16Flag);
        CHECK(a.result.state != VoiceBandwidthState::Cutoff);
        CHECK(a.result.state == VoiceBandwidthState::Ok);
        CHECK(a.result.measures.cutoffHz == 0.0);
    }

    SECTION("2 阶 12 kHz 缓滚降只作用于人声：不触发上端截止")
    {
        const auto x = withPink(bandwidthLowpass(fullbandUtterance(fs), 2, 12000.0));
        const auto r = analyseVoiceBandwidth(x, fs);
        CHECK(r.state != VoiceBandwidthState::Cutoff);
        CHECK(r.state == VoiceBandwidthState::Ok);
        CHECK(r.measures.cutoffHz == 0.0);
    }

    SECTION("电平降 30 dB 的 8 阶 13 kHz 话筒滤波：不误判为缺高频或截止")
    {
        // 用平坦的 -65 dBFS 白底噪模拟前置放大器高频本底，人声降 30 dB 后应落入测不出而非误判。
        auto speech = bandwidthLowpass(fullbandUtterance(fs), 8, 13000.0);
        for (double& v : speech)
            v *= fromDb(-30.0);
        mix(speech, whiteNoise(speech.size(), fromDb(-65.0), 404));
        const auto r = analyseVoiceBandwidth(speech, fs);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.state != VoiceBandwidthState::Lacking);
        CHECK(r.state != VoiceBandwidthState::Cutoff);
        CHECK(r.measures.cutoffHz == 0.0);
    }

    SECTION("安静帧全为数字零时不凭空检出截断")
    {
        const auto x = butterworthLowpass3db(fullbandUtterance(fs), 4, 4000.0, fs);
        // 停顿段严格清零，确保安静帧是数字静音
        auto zeroed = x;
        const auto lead = static_cast<std::size_t>(std::llround(0.55 * fs));
        std::fill(zeroed.begin(), zeroed.begin() + static_cast<std::ptrdiff_t>(lead), 0.0);
        std::fill(zeroed.end() - static_cast<std::ptrdiff_t>(lead), zeroed.end(), 0.0);
        const auto r = analyseVoiceBandwidth(zeroed, fs);
        CHECK(r.measures.cutoffHz == 0.0);
        CHECK(r.state != VoiceBandwidthState::Cutoff);
        // 停顿里只有前级插件的残留（约 -200 dBFS）时，结论一样
        mix(zeroed, whiteNoise(zeroed.size(), fromDb(-200.0), 405));
        const auto residue = analyseVoiceBandwidth(zeroed, fs);
        CHECK(residue.state == r.state);
        CHECK(residue.measures.cutoffHz == r.measures.cutoffHz);
    }

    SECTION("44.1 kHz 下超过 0.45*fs 的频段为 NaN 且色调为 none")
    {
        const double fs44 = 44100.0;
        auto x = fullbandUtterance(fs44);
        mix(x, pinkNoise(x.size(), fromDb(-65.0), 404));
        const auto r = analyseVoiceBandwidth(x, fs44);
        CHECK(r.measures.spectrumSpeechDb.size() == kVoiceSpectrumBands);
        CHECK(std::isfinite(r.measures.spectrumSpeechDb[28])); // 16 kHz <= 0.45 * 44100
        CHECK(std::isnan(r.measures.spectrumSpeechDb[29])); // 20 kHz > 0.45 * 44100
        CHECK(std::isnan(r.measures.spectrumNoiseDb[29]));
        CHECK(r.measures.spectrumTone[29] == SpectrumTone::None);
    }

    SECTION("NoPause 与 InvalidInput 下色调全部为 none")
    {
        auto noPause = bandwidthSpeech(true, false);
        addBandwidthFloor(noPause);
        const auto rPause = analyseVoiceBandwidth(noPause, fs);
        CHECK(rPause.unknownReason == VoiceBandwidthUnknown::NoPause);
        for (const auto tone : rPause.measures.spectrumTone)
            CHECK(tone == SpectrumTone::None);

        auto invalid = withPink(fullbandUtterance(fs));
        invalid[200] = std::numeric_limits<double>::quiet_NaN();
        const auto rInvalid = analyseVoiceBandwidth(invalid, fs);
        CHECK(rInvalid.unknownReason == VoiceBandwidthUnknown::InvalidInput);
        CHECK(rInvalid.measures.cutoffHz == 0.0);
        for (const auto tone : rInvalid.measures.spectrumTone)
            CHECK(tone == SpectrumTone::None);
    }
}

namespace
{
// 无句间停顿的连续合成朗读（含元音与擦音），用于构造停顿不足或停顿受污染的测试。
std::vector<double> continuousUtterance(double fs, double seconds)
{
    const auto sec = [fs](double s) { return static_cast<std::size_t>(std::llround(s * fs)); };
    const std::size_t total = sec(seconds);
    const std::size_t vowel = sec(0.24);
    const std::size_t sib = sec(0.14);
    const std::size_t cell = vowel + sib;
    const std::size_t ramp = sec(0.006);
    std::vector<double> out(total, 0.0);

    const auto rawNoise = whiteNoise(total, 1.0, 1207);
    const auto sibBand = voice::filtered(voice::bandpass(4, 3800.0, 12000.0, fs), rawNoise);
    const auto vowelMid = voice::filtered(voice::bandpass(2, 400.0, 3200.0, fs), rawNoise);
    const auto breath = voice::filtered(voice::bandpass(2, 1500.0, 14000.0, fs), rawNoise);

    double peak = 0.0;
    for (std::size_t base = 0, s = 0; base < total; base += cell, ++s)
    {
        const double f0 = 112.0 + 5.0 * static_cast<double>(s % 6);
        const std::size_t vEnd = std::min(base + vowel, total);
        for (std::size_t idx = base; idx < vEnd; ++idx)
        {
            const std::size_t i = idx - base;
            const double t = static_cast<double>(i) / fs;
            double v = 0.0;
            for (int h = 1; h <= 24; ++h)
                v += std::sin(2.0 * kPi * f0 * h * t) / std::pow(static_cast<double>(h), 1.35);
            v += 0.25 * vowelMid[idx] + 0.08 * breath[idx];
            const std::size_t segLen = vEnd - base;
            const double env = static_cast<double>(std::min({i, segLen - 1 - i, ramp})) /
                               static_cast<double>(std::max<std::size_t>(1, ramp));
            out[idx] = env * v;
            peak = std::max(peak, std::abs(out[idx]));
        }
        const std::size_t sStart = base + vowel;
        const std::size_t sEnd = std::min(base + cell, total);
        for (std::size_t idx = sStart; idx < sEnd; ++idx)
        {
            const std::size_t i = idx - sStart;
            const double v = 0.85 * (sibBand[idx] + 0.25 * rawNoise[idx]);
            const std::size_t segLen = sEnd - sStart;
            const double env = static_cast<double>(std::min({i, segLen - 1 - i, ramp})) /
                               static_cast<double>(std::max<std::size_t>(1, ramp));
            out[idx] = env * v;
            peak = std::max(peak, std::abs(out[idx]));
        }
    }
    for (double& v : out)
        v *= fromDb(-10.0) / peak;
    return out;
}

// 构造一段只包含安静尾段的前置语音，方便精确控制唯一停顿段的时长、平稳度与谱形。
std::vector<double> speechWithTail(double fs, double speechSec, const std::vector<double>& tail)
{
    auto x = continuousUtterance(fs, speechSec);
    x.insert(x.end(), tail.begin(), tail.end());
    return x;
}
} // namespace

TEST_CASE("停顿防护连续段扫描按断口合并并按最短长度过滤")
{
    using voice::findCleanRuns;

    SECTION("1 帧断口合并为一段，桥接帧计入长度且掩码置真")
    {
        const auto r = findCleanRuns({false, true, true, false, true, true, false}, 5, 1);
        CHECK(r.maxRunFrames == 5);
        CHECK(r.cleanFrames == 5);
        CHECK(r.mask == std::vector<bool>{false, true, true, true, true, true, false});
        CHECK(r.mask[3]);
    }

    SECTION("2 帧断口拆成两段，按各段是否达到最短长度分别保留")
    {
        const auto bothShort = findCleanRuns({true, true, true, false, false, true, true, true}, 4, 1);
        CHECK(bothShort.maxRunFrames == 3);
        CHECK(bothShort.cleanFrames == 0);
        CHECK(bothShort.mask == std::vector<bool>(8, false));

        const auto oneLong = findCleanRuns({true, true, false, false, true, true, true, true}, 4, 1);
        CHECK(oneLong.maxRunFrames == 4);
        CHECK(oneLong.cleanFrames == 4);
        CHECK(oneLong.mask == std::vector<bool>{false, false, false, false, true, true, true, true});
    }

    SECTION("段长恰好等于最短长度时保留，短 1 帧时不保留")
    {
        const auto exact = findCleanRuns({false, true, true, true, true, false}, 4, 1);
        CHECK(exact.maxRunFrames == 4);
        CHECK(exact.cleanFrames == 4);
        CHECK(exact.mask == std::vector<bool>{false, true, true, true, true, false});

        const auto oneShort = findCleanRuns({false, true, true, true, false}, 4, 1);
        CHECK(oneShort.maxRunFrames == 3);
        CHECK(oneShort.cleanFrames == 0);
        CHECK(oneShort.mask == std::vector<bool>(5, false));
    }

    SECTION("全假与空向量返回全零且掩码等长")
    {
        const auto allFalse = findCleanRuns(std::vector<bool>(6, false), 4, 1);
        CHECK(allFalse.maxRunFrames == 0);
        CHECK(allFalse.cleanFrames == 0);
        CHECK(allFalse.mask == std::vector<bool>(6, false));

        const auto empty = findCleanRuns({}, 4, 1);
        CHECK(empty.maxRunFrames == 0);
        CHECK(empty.cleanFrames == 0);
        CHECK(empty.mask.empty());
    }
}

TEST_CASE("停顿防护与停顿不足分支")
{
    const double fs = kVoiceBandwidthRate;
    const auto sec = [fs](double s) { return static_cast<std::size_t>(std::llround(s * fs)); };

    SECTION("停顿干净时防护通过，全频带与路径/话筒截止结论不变")
    {
        auto clean = fullbandUtterance(fs);
        mix(clean, pinkNoise(clean.size(), fromDb(-65.0), 404));
        const auto aOk = voice::analyseVoiceBandwidthWithDiag(clean, fs);
        CHECK(aOk.pauseGuard.passed);
        CHECK(aOk.pauseGuard.cleanFrames >= aOk.pauseGuard.minFrames);
        CHECK(aOk.pauseGuard.maxRunMs >= b::pause_guard_min_run_ms);
        CHECK(aOk.result.state == VoiceBandwidthState::Ok);

        const auto a4k = voice::analyseVoiceBandwidthWithDiag(butterworthLowpass3db(clean, 4, 4000.0, fs), fs);
        CHECK(a4k.pauseGuard.passed);
        CHECK(a4k.result.state == VoiceBandwidthState::Lacking);
        CHECK(a4k.result.cause == VoiceBandwidthCause::Path);

        const auto a12k = voice::analyseVoiceBandwidthWithDiag(butterworthLowpass3db(clean, 6, 12500.0, fs), fs);
        CHECK(a12k.pauseGuard.passed);
        CHECK(a12k.result.state == VoiceBandwidthState::Cutoff);
        CHECK(a12k.result.cause == VoiceBandwidthCause::Path);

        auto mic13k = bandwidthLowpass(fullbandUtterance(fs), 8, 13000.0);
        mix(mic13k, pinkNoise(mic13k.size(), fromDb(-65.0), 404));
        const auto aMic = voice::analyseVoiceBandwidthWithDiag(mic13k, fs);
        CHECK(aMic.pauseGuard.passed);
        CHECK(aMic.result.state == VoiceBandwidthState::Cutoff);
        CHECK(aMic.result.cause == VoiceBandwidthCause::Mic);
    }

    SECTION("无平稳安静段且最安静帧带 4 kHz 陡降时，防护拦截 3a 不报 Lacking/Path")
    {
        // 主体连续朗读 4.8 s + 1.4 s 轻声尾音（经 4 kHz 四阶低通且能量集中在 200–1000 Hz），再叠加极低底噪。
        // 最低 20% 帧落在 4 kHz 滚降的尾音里，但缺少非人声平稳底噪段，3a 不应误报路径截断。
        auto body = continuousUtterance(fs, 4.8);
        auto tail = butterworthLowpass3db(continuousUtterance(fs, 1.4), 4, 4000.0, fs);
        for (double& v : tail)
            v *= fromDb(-24.0);
        body.insert(body.end(), tail.begin(), tail.end());
        mix(body, pinkNoise(body.size(), fromDb(-85.0), 501));

        const auto a = voice::analyseVoiceBandwidthWithDiag(body, fs);
        CHECK_FALSE(a.pauseGuard.passed);
        CHECK(a.result.measures.quietGapDb >= b::quiet_gap_min_db);
        CHECK_FALSE((a.result.state == VoiceBandwidthState::Lacking && a.result.cause == VoiceBandwidthCause::Path));
        CHECK(a.result.measures.cutoffHz == 0.0);
    }

    SECTION("防护不通过时，3b 仍用最低 20% 帧触发 Cutoff 且归因留空")
    {
        // 用多段 120 ms 短停顿（均低于 200 ms 时长门）加 12.5 kHz 6 阶路径低通：
        // 最低 20% 帧的 1/12 倍频程底噪存在明显 12.5 kHz 悬崖，3b 触发 Cutoff 但归因必须是 Unknown。
        std::vector<double> x;
        for (int i = 0; i < 8; ++i)
        {
            auto seg = continuousUtterance(fs, 0.55);
            x.insert(x.end(), seg.begin(), seg.end());
            x.resize(x.size() + sec(0.12), 0.0);
        }
        mix(x, pinkNoise(x.size(), fromDb(-65.0), 502));
        x = butterworthLowpass3db(x, 6, 12500.0, fs);

        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK_FALSE(a.pauseGuard.passed);
        CHECK(a.pauseGuard.cleanFrames == 0);
        CHECK(a.result.state == VoiceBandwidthState::Cutoff);
        CHECK(a.result.cause == VoiceBandwidthCause::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(a.result.measures.cutoffHz >= b::cutoff_lacking_below_hz);
        CHECK(a.result.measures.cutoffHz < b::topcut_noise_aa_min_hz);
        CHECK(a.result.measures.lackingFromHz == a.result.measures.cutoffHz);
    }

    SECTION("防护通过但最低 20% 混进人声时，步骤 8 由 LowLevel 改报 NoPause")
    {
        // 5.2 s 偏轻朗读（-20 dB）+ 1.6 s 更轻尾音（-33 dB）+ 0.45 s 干净白噪停顿（-62 dBFS）。
        // 末尾 0.45 s 满足防护（passed = true），但最低 20% 约 1.45 s 吞进了约 1.0 s 轻声尾音，
        // 导致 wideQuietDb 高出 wideCleanDb 超过 2 dB 且高频余量不足，步骤 8 应由 LowLevel 改报 NoPause；
        // 对照组把轻声尾音换成同样长度的干净白噪，wideQuietDb 贴近 wideCleanDb，仍报 LowLevel。
        auto body = continuousUtterance(fs, 5.2);
        for (double& v : body)
            v *= fromDb(-22.0);
        auto cleanCtrl = body;
        cleanCtrl.resize(cleanCtrl.size() + sec(2.05), 0.0);
        mix(cleanCtrl, whiteNoise(cleanCtrl.size(), fromDb(-62.0), 503));

        auto soft = continuousUtterance(fs, 1.6);
        for (double& v : soft)
            v *= fromDb(-35.0);
        body.insert(body.end(), soft.begin(), soft.end());
        body.resize(body.size() + sec(0.45), 0.0);
        mix(body, whiteNoise(body.size(), fromDb(-62.0), 503));

        const auto aCtrl = voice::analyseVoiceBandwidthWithDiag(cleanCtrl, fs);
        CHECK(aCtrl.pauseGuard.passed);
        CHECK(aCtrl.result.measures.hfOverNoiseDb < b::ok_hf_over_noise_min_db);
        CHECK(aCtrl.result.state == VoiceBandwidthState::Unknown);
        CHECK(aCtrl.result.unknownReason == VoiceBandwidthUnknown::LowLevel);

        const auto a = voice::analyseVoiceBandwidthWithDiag(body, fs);
        CHECK(a.pauseGuard.passed);
        CHECK(a.result.measures.sibilantFrames >= b::sibilant_min_frames);
        CHECK(a.result.measures.hfOverNoiseDb < b::ok_hf_over_noise_min_db);
        CHECK(a.result.state == VoiceBandwidthState::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::NoPause);
    }

    SECTION("同一段低电平朗读：仅带约 250 ms 短停顿报 NoPause，前后加足干净停顿回到 LowLevel")
    {
        // 停顿太短时最低 20% 帧混进人声，低电平判断不可靠，所以请用户前后停顿重读；
        // 按提示在前后各补足干净停顿后，最低 20% 帧基本落在停顿里，结论回到 LowLevel。
        auto speech = continuousUtterance(fs, 1.05);
        for (double& v : speech)
            v *= fromDb(-22.0);

        auto shortPause = speech;
        shortPause.resize(shortPause.size() + sec(0.25), 0.0);
        mix(shortPause, whiteNoise(shortPause.size(), fromDb(-62.0), 504));

        std::vector<double> longPause(sec(0.50), 0.0);
        longPause.insert(longPause.end(), speech.begin(), speech.end());
        longPause.resize(longPause.size() + sec(0.50), 0.0);
        mix(longPause, whiteNoise(longPause.size(), fromDb(-62.0), 504));

        const auto aShort = voice::analyseVoiceBandwidthWithDiag(shortPause, fs);
        CHECK(aShort.pauseGuard.passed);
        CHECK(aShort.result.measures.quietGapDb >= b::quiet_gap_min_db);
        CHECK(aShort.result.measures.sibilantFrames >= b::sibilant_min_frames);
        CHECK(aShort.result.measures.hfOverNoiseDb < b::ok_hf_over_noise_min_db);
        CHECK(aShort.result.state == VoiceBandwidthState::Unknown);
        CHECK(aShort.result.unknownReason == VoiceBandwidthUnknown::NoPause);

        const auto aLong = voice::analyseVoiceBandwidthWithDiag(longPause, fs);
        CHECK(aLong.pauseGuard.passed);
        CHECK(aLong.result.measures.quietGapDb >= b::quiet_gap_min_db);
        CHECK(aLong.result.measures.sibilantFrames >= b::sibilant_min_frames);
        CHECK(aLong.result.measures.hfOverNoiseDb < b::ok_hf_over_noise_min_db);
        CHECK(aLong.result.state == VoiceBandwidthState::Unknown);
        CHECK(aLong.result.unknownReason == VoiceBandwidthUnknown::LowLevel);
    }

    SECTION("防护门 1（时长门）：短于 200 ms 不通过；长断口把停顿切成两段后不通过")
    {
        // 仅 140 ms 干净停顿：最长连续段低于 200 ms
        auto shortTail = pinkNoise(sec(0.14), fromDb(-65.0), 601);
        auto xShort = speechWithTail(fs, 5.0, shortTail);
        const auto aShort = voice::analyseVoiceBandwidthWithDiag(xShort, fs);
        CHECK_FALSE(aShort.pauseGuard.passed);
        CHECK(aShort.pauseGuard.cleanFrames == 0);
        CHECK(aShort.pauseGuard.maxRunMs < b::pause_guard_min_run_ms);

        // 320 ms 干净停顿无干扰时通过；在其中间插入 25 ms 强突发把停顿切成两半（各短于 200 ms）后不通过。
        auto okTail = pinkNoise(sec(0.32), fromDb(-65.0), 602);
        const auto aOk = voice::analyseVoiceBandwidthWithDiag(speechWithTail(fs, 5.0, okTail), fs);
        CHECK(aOk.pauseGuard.passed);

        auto splitTail = okTail;
        const std::size_t mid = splitTail.size() / 2;
        const std::size_t burst = sec(0.025);
        for (std::size_t i = 0; i < burst && mid + i < splitTail.size(); ++i)
            splitTail[mid + i] += 0.2 * std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / fs);
        const auto aSplit = voice::analyseVoiceBandwidthWithDiag(speechWithTail(fs, 5.0, splitTail), fs);
        CHECK_FALSE(aSplit.pauseGuard.passed);
        CHECK(aSplit.pauseGuard.cleanFrames == 0);
    }

    SECTION("防护门 2（宽带平稳门）：仅宽带标准差略超 3.5 dB 时不通过")
    {
        // 0.8 s 停顿均铺 -74 dBFS 白噪（80–16000 Hz 宽带约 -75.8 dBFS），后半再叠 6–14 kHz 恒包络多音
        // 把宽带电平抬到约 -68.4 dBFS（比 p02 高约 7.4 dB，仍在 8 dB 以内）。
        // 宽带标准差约 3.6–3.7 dB 略超 3.5 dB，但 200–3150 Hz 各段不变（IQR 远低于 8 dB），80–4000 Hz 仍呈白噪。
        const std::size_t half = sec(0.40);
        auto tail = whiteNoise(2 * half, fromDb(-74.0), 603);
        const double toneAmp = fromDb(-68.6) * std::sqrt(2.0 / 5.0);
        constexpr double freqs[5] = {6500.0, 8200.0, 9800.0, 11500.0, 13200.0};
        for (std::size_t i = 0; i < half; ++i)
        {
            const double t = static_cast<double>(i) / fs;
            double s = 0.0;
            for (double f : freqs)
                s += std::sin(2.0 * kPi * f * t);
            tail[half + i] += toneAmp * s;
        }
        auto x = speechWithTail(fs, 4.5, tail);

        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.pauseGuard.cleanFrames >= a.pauseGuard.minFrames);
        CHECK(a.pauseGuard.wdbStdDb > b::pause_guard_wdb_std_max_db);
        CHECK(a.pauseGuard.bandIqrDb <= b::pause_guard_band_iqr_max_db);
        CHECK(a.pauseGuard.vshare4kDb <= b::pause_guard_vshare_4k_max_db);
        CHECK_FALSE(a.pauseGuard.passed);
    }

    SECTION("防护门 3（分频段平稳门）：仅 200–3150 Hz 各段 IQR 中位数超 8.0 dB 时不通过")
    {
        // 0.8 s 停顿内交替两段宽带电平完全相同的噪声：
        // 一段集中在 5–16 kHz，另一段为 80–4000 Hz 平坦白噪。宽带电平几乎恒定（std <= 3.5 dB），
        // 平均谱在 80–4000 Hz 呈白噪形状（vshare_4k <= -3.2 dB），但 200–3150 Hz 每段在两半间剧烈起伏（IQR > 8 dB）。
        const std::size_t half = sec(0.40);
        const auto rawA = whiteNoise(half, 1.0, 605);
        const auto rawB = whiteNoise(half, 1.0, 606);
        auto segA = voice::filtered(voice::bandpass(4, 5000.0, 16000.0, fs), rawA);
        auto segB = voice::filtered(voice::bandpass(4, 100.0, 3800.0, fs), rawB);
        const auto normTo = [](std::vector<double>& v, double targetRms) {
            double p = 0.0;
            for (double s : v)
                p += s * s;
            const double gain = targetRms / std::sqrt(p / static_cast<double>(v.size()));
            for (double& s : v)
                s *= gain;
        };
        normTo(segA, fromDb(-65.0));
        normTo(segB, fromDb(-65.0));
        // 给 segA 混入极低宽带白底噪以免低段完全掉到 -300 dB，确保宽带电平仍平稳
        mix(segA, whiteNoise(half, fromDb(-85.0), 607));
        segA.insert(segA.end(), segB.begin(), segB.end());
        auto x = speechWithTail(fs, 4.5, segA);

        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.pauseGuard.cleanFrames >= a.pauseGuard.minFrames);
        CHECK(a.pauseGuard.wdbStdDb <= b::pause_guard_wdb_std_max_db);
        CHECK(a.pauseGuard.bandIqrDb > b::pause_guard_band_iqr_max_db);
        CHECK(a.pauseGuard.vshare4kDb <= b::pause_guard_vshare_4k_max_db);
        CHECK_FALSE(a.pauseGuard.passed);
    }

    SECTION("防护门 4（非人声低频谱形门）：仅 vshare_4k 超过 -3.2 dB 时不通过")
    {
        // 0.6 s 平稳 250–900 Hz 带通噪声（模拟稳态低频尾音）：时长与平稳度都合格，但 200–1000 Hz 占比远超 -3.2 dB。
        auto raw = whiteNoise(sec(0.60), 1.0, 608);
        auto voiceLike = voice::filtered(voice::bandpass(4, 250.0, 900.0, fs), raw);
        double p = 0.0;
        for (double s : voiceLike)
            p += s * s;
        const double gain = fromDb(-65.0) / std::sqrt(p / static_cast<double>(voiceLike.size()));
        for (double& s : voiceLike)
            s *= gain;
        auto x = speechWithTail(fs, 4.5, voiceLike);

        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.pauseGuard.cleanFrames >= a.pauseGuard.minFrames);
        CHECK(a.pauseGuard.wdbStdDb <= b::pause_guard_wdb_std_max_db);
        CHECK(a.pauseGuard.bandIqrDb <= b::pause_guard_band_iqr_max_db);
        CHECK(a.pauseGuard.vshare4kDb > b::pause_guard_vshare_4k_max_db);
        CHECK_FALSE(a.pauseGuard.passed);
    }
}

TEST_CASE("高底噪且底噪自身高频下滑时步骤 3b 由人声顶端确认")
{
    const double fs = kVoiceBandwidthRate;
    const auto activeRms = [fs](const std::vector<double>& x) {
        const auto win = static_cast<std::size_t>(std::llround(0.02 * fs));
        const auto hop = static_cast<std::size_t>(std::llround(0.01 * fs));
        std::vector<double> pw;
        for (std::size_t i = 0; i + win <= x.size(); i += hop)
        {
            double s = 0.0;
            for (std::size_t k = 0; k < win; ++k)
                s += x[i + k] * x[i + k];
            pw.push_back(s / static_cast<double>(win));
        }
        const double gate = dsp::percentile(pw, 95.0) * std::pow(10.0, -15.0 / 10.0);
        double sum = 0.0;
        std::size_t count = 0;
        for (double p : pw)
        {
            if (p >= gate)
            {
                sum += p;
                ++count;
            }
        }
        return std::sqrt(sum / static_cast<double>(std::max<std::size_t>(1, count)));
    };
    const auto normalizeRms = [](std::vector<double> v, double targetRms) {
        double p = 0.0;
        for (double s : v)
            p += s * s;
        const double gain = targetRms / std::sqrt(p / static_cast<double>(v.size()));
        for (double& s : v)
            s *= gain;
        return v;
    };
    // 构造顶端（17.8–18.8 kHz）落在自然人声区间（约 -35..-45 dB）的全频带语音，峰值归一到 -12 dBFS。
    const auto naturalSpeech = [fs]() {
        auto s = butterworthLowpass3db(fullbandUtterance(fs), 2, 10000.0, fs);
        double peak = 0.0;
        for (double v : s)
            peak = std::max(peak, std::abs(v));
        for (double& v : s)
            v *= fromDb(-12.0) / peak;
        return s;
    };
    // 粉红底噪经 12 kHz 低通与 80 Hz 高通，按语音活动段 RMS 低 snrDb 定电平。
    const auto rolledPinkAtSnr = [fs, &activeRms, &normalizeRms](const std::vector<double>& refSpeech, int lpOrder,
                                                                 double snrDb, std::uint64_t seed) {
        auto n = butterworthLowpass3db(pinkNoise(refSpeech.size(), 1.0, seed), lpOrder, 12000.0, fs);
        n = voice::filtered(voice::highpass(2, 80.0, fs), n);
        return normalizeRms(std::move(n), activeRms(refSpeech) * fromDb(-snrDb));
    };

    SECTION("全频带人声配高电平 12 kHz 四阶滚降粉红底噪：不再误判 Cutoff")
    {
        // 底噪比人声活动段低约 20 dB 且自身在 12 kHz 以上滚降，噪声悬崖本身会命中 12 kHz 附近；
        // 但全频带人声在 17.8–18.8 kHz 仍有足够能量与信噪比，确认门应拦下步骤 3b。
        // 这里停顿是干净的（防护通过）：断崖是底噪自己的滚降，不是停顿里混进余音，说明确认门在防护通过时同样需要。
        auto x = naturalSpeech();
        mix(x, rolledPinkAtSnr(x, 4, 20.0, 701));
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.pauseGuard.passed);
        CHECK(a.topCut.noiseCutoffHz >= b::cutoff_lacking_below_hz);
        CHECK(a.topCut.noiseCutoffHz < b::topcut_noise_aa_min_hz);
        CHECK_FALSE((a.topCut.noiseConfirmSpeechTopRelDb <= b::topcut_noise_confirm_speech_top_max_db &&
                     a.topCut.noiseConfirmSpeechTopDropDb >= b::topcut_noise_confirm_speech_drop_min_db));
        CHECK(a.topCut.noiseConfirmTopSnrDb > b::topcut_noise_confirm_top_snr_max_db);
        CHECK(a.result.state != VoiceBandwidthState::Cutoff);
        CHECK(a.result.measures.cutoffHz == 0.0);
    }

    SECTION("同款滚降底噪下人声经 12 kHz 八阶低通：经步骤 3b 仍判 Cutoff 且截止频率在 12 kHz 附近")
    {
        auto speech = naturalSpeech();
        auto n = rolledPinkAtSnr(speech, 4, 20.0, 702);
        auto x = butterworthLowpass3db(speech, 8, 12000.0, fs);
        mix(x, n);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.topCut.noiseCutoffHz >= b::cutoff_lacking_below_hz);
        CHECK(a.topCut.noiseCutoffHz < b::topcut_noise_aa_min_hz);
        CHECK(a.result.state == VoiceBandwidthState::Cutoff);
        CHECK(a.result.cause == VoiceBandwidthCause::Path);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(a.result.measures.cutoffHz == a.topCut.noiseCutoffHz);
        CHECK(a.result.measures.cutoffHz >= 10500.0);
        CHECK(a.result.measures.cutoffHz <= 14000.0);
        CHECK(a.result.measures.lackingFromHz == a.result.measures.cutoffHz);
    }

    SECTION("高底噪下的真截断：顶端被底噪托过 -50 dB 时由分支 B（顶端信噪比）放行步骤 3b")
    {
        // 语音与高频分量较强的滚降白底噪一起受 12 kHz 通路滚降影响（语音 8 阶、底噪 4 阶，停顿差约 19 dB）：
        // 17.8–18.8 kHz 处语音能量已被底噪淹没（顶端信噪比 <= 6 dB），同时未扣底噪的人声顶端被底噪托在 -50 dB 以上，
        // 使分支 A 不成立、由分支 B 独立放行步骤 3b。
        auto speech = naturalSpeech();
        auto n = butterworthLowpass3db(whiteNoise(speech.size(), 1.0, 703), 4, 12000.0, fs);
        n = voice::filtered(voice::highpass(2, 80.0, fs), n);
        n = normalizeRms(std::move(n), activeRms(speech) * fromDb(-19.0));
        auto x = butterworthLowpass3db(speech, 8, 12000.0, fs);
        mix(x, n);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.topCut.noiseCutoffHz >= b::cutoff_lacking_below_hz);
        CHECK(a.topCut.noiseCutoffHz < b::topcut_noise_aa_min_hz);
        CHECK_FALSE((a.topCut.noiseConfirmSpeechTopRelDb <= b::topcut_noise_confirm_speech_top_max_db &&
                     a.topCut.noiseConfirmSpeechTopDropDb >= b::topcut_noise_confirm_speech_drop_min_db));
        CHECK(a.topCut.noiseConfirmTopSnrDb <= b::topcut_noise_confirm_top_snr_max_db);
        CHECK(a.result.state == VoiceBandwidthState::Cutoff);
        CHECK(a.result.cause == VoiceBandwidthCause::Path);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(a.result.measures.cutoffHz == a.topCut.noiseCutoffHz);
        CHECK(a.result.measures.cutoffHz >= 10500.0);
        CHECK(a.result.measures.cutoffHz <= 14000.0);
    }
}

namespace
{
// 名义中心对应的 30 段 1/3 倍频程下标
std::size_t spectrumBandOf(double nominalHz)
{
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
        if (kVoiceSpectrumHz[i] == nominalHz)
            return i;
    return kVoiceSpectrumBands;
}

// 人声参考 S_ref：200–1000 Hz 的 1/3 倍频程人声段最大值
double speechRefOf(const VoiceBandwidthMeasures& m)
{
    double ref = -std::numeric_limits<double>::infinity();
    for (std::size_t i = 0; i < kVoiceSpectrumBands; ++i)
        if (kVoiceSpectrumHz[i] >= b::spectrum_ref_band_hz[0] && kVoiceSpectrumHz[i] <= b::spectrum_ref_band_hz[1])
            ref = std::max(ref, m.spectrumSpeechDb[i]);
    return ref;
}

// 截止之后叠加的白嘶声：12.5 kHz 段电平定在干净人声 S_ref 以下 relDb 处（两边的电平都由分析器自己量）
std::vector<double> hissBelowSpeech(const std::vector<double>& cleanSpeech, double relDb, std::uint64_t seed)
{
    const double fs = kVoiceBandwidthRate;
    const double sRef = speechRefOf(analyseVoiceBandwidth(cleanSpeech, fs).measures);
    auto h = whiteNoise(cleanSpeech.size(), 1.0, seed);
    const double level = analyseVoiceBandwidth(h, fs).measures.spectrumSpeechDb[spectrumBandOf(12500.0)];
    const double gain = fromDb(sRef + relDb - level);
    for (double& v : h)
        v *= gain;
    return h;
}

// 一口气不停的发声：24 个谐波加宽带气声，按 4 Hz 音节节奏起伏约 6 dB，全程没有停顿
std::vector<double> sustainedVoice(double fs, double seconds)
{
    const auto n = static_cast<std::size_t>(std::llround(seconds * fs));
    const auto breath = whiteNoise(n, 1.0, 977);
    std::vector<double> out(n);
    double phase = 0.0;
    double peak = 0.0;
    for (std::size_t i = 0; i < n; ++i)
    {
        const double t = static_cast<double>(i) / fs;
        phase += 2.0 * kPi * (120.0 + 10.0 * std::sin(2.0 * kPi * 0.7 * t)) / fs;
        double v = 0.0;
        for (int h = 1; h <= 24; ++h)
            v += std::sin(static_cast<double>(h) * phase) / std::pow(static_cast<double>(h), 1.35);
        v += 0.05 * breath[i];
        out[i] = (0.75 + 0.25 * std::sin(2.0 * kPi * 4.0 * t)) * v;
        peak = std::max(peak, std::abs(out[i]));
    }
    for (double& v : out)
        v *= fromDb(-12.0) / peak;
    return out;
}

// 零相位 4 阶 4 kHz 低通（正反各滤一遍），用来把停顿里 4 kHz 以上的部分单独压低
std::vector<double> zeroPhaseLowpass4k(const std::vector<double>& x, double fs)
{
    auto y = butterworthLowpass3db(x, 4, 4000.0, fs);
    std::reverse(y.begin(), y.end());
    y = butterworthLowpass3db(y, 4, 4000.0, fs);
    std::reverse(y.begin(), y.end());
    return y;
}

// 停顿掩码：干净人声 20 ms 能量低于峰值 45 dB 处为 1，两侧各 15 ms 滑动平均作过渡
std::vector<double> pauseMask(const std::vector<double>& clean, double fs)
{
    const auto hop = static_cast<std::size_t>(0.01 * fs);
    const auto win = static_cast<std::size_t>(0.02 * fs);
    std::vector<double> e;
    for (std::size_t i = 0; i + win < clean.size(); i += hop)
    {
        double s = 0.0;
        for (std::size_t k = 0; k < win; ++k)
            s += clean[i + k] * clean[i + k];
        e.push_back(s / static_cast<double>(win));
    }
    const double peak = *std::max_element(e.begin(), e.end());
    std::vector<double> raw(clean.size(), 1.0);
    for (std::size_t j = 0; j < e.size(); ++j)
        for (std::size_t k = j * hop; k < std::min((j + 1) * hop, raw.size()); ++k)
            raw[k] = e[j] < peak * fromDb(-45.0) ? 1.0 : 0.0;
    std::vector<double> prefix(raw.size() + 1, 0.0);
    for (std::size_t i = 0; i < raw.size(); ++i)
        prefix[i + 1] = prefix[i] + raw[i];
    const auto ramp = static_cast<std::size_t>(0.015 * fs);
    std::vector<double> out(raw.size());
    for (std::size_t i = 0; i < raw.size(); ++i)
    {
        const std::size_t lo = i > ramp ? i - ramp : 0;
        const std::size_t hi = std::min(i + ramp + 1, raw.size());
        out[i] = (prefix[hi] - prefix[lo]) / static_cast<double>(hi - lo);
    }
    return out;
}
} // namespace

TEST_CASE("截止上方叠加嘶声、停顿降噪与无停顿时的人声高频判定")
{
    const double fs = kVoiceBandwidthRate;
    const auto clean = fullbandUtterance(fs);
    const auto room = [&clean]() {
        auto x = clean;
        mix(x, pinkNoise(x.size(), fromDb(-65.0), 404));
        return x;
    };
    const auto hiss = hissBelowSpeech(clean, -40.0, 811);

    SECTION("4 kHz 八阶截止后叠加嘶声：步骤 3c 找到 4–10 kHz 起的死带，判 Lacking、归因留空")
    {
        auto x = butterworthLowpass3db(room(), 8, 4000.0, fs);
        mix(x, hiss);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        // 嘶声填平了停顿谱的断崖；3c 的门槛、死带起点与中频信噪比条件成立
        CHECK(a.pauseGuard.passed);
        CHECK(a.edge.edgeGate);
        CHECK(a.edge.edgeDetected);
        CHECK(a.edge.deadStart >= spectrumBandOf(b::edge_dead_start_hz[0]));
        CHECK(a.edge.deadStart <= spectrumBandOf(b::edge_dead_start_hz[1]));
        CHECK(a.edge.midSnrDb >= b::edge_mid_snr_min_db);
        CHECK(a.result.state == VoiceBandwidthState::Lacking);
        CHECK(a.result.cause == VoiceBandwidthCause::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(a.result.measures.cutoffHz == a.edge.edgeFcHz);
        // 1/3 倍频程栅格上的估计一般偏高约 1/4 倍频程：允许截止以上 2/3 倍频程
        CHECK(a.result.measures.cutoffHz >= 4000.0);
        CHECK(a.result.measures.cutoffHz <= 4000.0 * std::pow(2.0, 2.0 / 3.0));
        CHECK(a.result.measures.lackingFromHz == a.result.measures.cutoffHz);
    }

    SECTION("全频带人声叠加同样的嘶声：死带从 10 kHz 以上才开始，3c 不触发，不判缺失")
    {
        auto x = room();
        mix(x, hiss);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        CHECK(a.edge.edgeGate);
        CHECK_FALSE(a.edge.edgeDetected);
        CHECK(a.edge.deadStart > spectrumBandOf(b::edge_dead_start_hz[1]));
        CHECK(a.result.state != VoiceBandwidthState::Lacking);
        CHECK(a.result.state != VoiceBandwidthState::Cutoff);
        CHECK(a.result.measures.cutoffHz == 0.0);
    }

    SECTION("12 kHz 八阶截止后叠加嘶声：本应判 Ok，但 16 kHz 起人声不高出停顿，改报 Unknown / hf-masked")
    {
        // 用高频自然滚降的人声（2 阶 10 kHz），截止以上不再残留宽带擦音；嘶声 −30 dB
        const auto natural = butterworthLowpass3db(clean, 2, 10000.0, fs);
        auto x = natural;
        mix(x, pinkNoise(x.size(), fromDb(-65.0), 404));
        x = butterworthLowpass3db(x, 8, 12000.0, fs);
        mix(x, hissBelowSpeech(natural, -30.0, 811));
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        const auto& m = a.result.measures;
        // 走到了步骤 7：正常的两个条件都成立，且否决起点与 20 kHz 段人声减底噪都不超过否决上限
        CHECK(m.sibilantFrames >= b::sibilant_min_frames);
        CHECK(m.hfRatioDb >= b::hf_ratio_boundary_db);
        CHECK(m.hfOverNoiseDb >= b::ok_hf_over_noise_min_db);
        const std::size_t vetoFirst = spectrumBandOf(b::ok_veto_min_hz);
        const std::size_t vetoLast = spectrumBandOf(20000.0);
        CHECK(m.spectrumSpeechDb[vetoFirst] - m.spectrumNoiseDb[vetoFirst] <= b::ok_veto_top_snr_max_db);
        CHECK(m.spectrumSpeechDb[vetoLast] - m.spectrumNoiseDb[vetoLast] <= b::ok_veto_top_snr_max_db);
        CHECK(a.edge.okVetoed);
        CHECK(a.result.state == VoiceBandwidthState::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::HfMasked);
        CHECK_FALSE(a.result.dark);
        CHECK(m.cutoffHz == 0.0);
        CHECK(m.lackingFromHz == 0.0);
    }

    SECTION("没有停顿、2 kHz 起陡降：不依赖停顿的判据判 Lacking、归因留空")
    {
        const auto x = butterworthLowpass3db(sustainedVoice(fs, 5.0), 8, 2000.0, fs);
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        const auto& m = a.result.measures;
        // 停顿检查不过（本要报 no-pause），两组高频人声都比参考低过门槛
        CHECK((m.quietFrames < b::quiet_min_frames || m.quietGapDb < b::quiet_gap_min_db));
        CHECK(a.edge.m58Db <= b::nopause_lacking_rel_max_db);
        CHECK(a.edge.m1012Db <= b::nopause_lacking_rel_max_db);
        CHECK(a.edge.noPauseLacking);
        CHECK(a.result.state == VoiceBandwidthState::Lacking);
        CHECK(a.result.cause == VoiceBandwidthCause::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::None);
        CHECK(m.cutoffHz == 0.0);
        CHECK(m.lackingFromHz >= 4000.0);
        CHECK(m.lackingFromHz <= b::nopause_m58_band_hz[0]);
        CHECK(m.spectrumTone[spectrumBandOf(8000.0)] == SpectrumTone::Missing);

        // 同样没有停顿的全频带发声：高频人声远高于门槛，仍报 no-pause
        const auto full = voice::analyseVoiceBandwidthWithDiag(sustainedVoice(fs, 5.0), fs);
        CHECK(full.edge.m58Db > b::nopause_lacking_rel_max_db);
        CHECK_FALSE(full.edge.noPauseLacking);
        CHECK(full.result.unknownReason == VoiceBandwidthUnknown::NoPause);
    }

    SECTION("选项关闭（连接步）：同一段没有停顿、2 kHz 起陡降的信号不报缺高频，原因与没有这条判据时一致")
    {
        const auto x = butterworthLowpass3db(sustainedVoice(fs, 5.0), 8, 2000.0, fs);
        VoiceBandwidthOptions off;
        off.noPauseLacking = false;
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs, off);
        CHECK(voice::analyseVoiceBandwidthWithDiag(x, fs).result.state == VoiceBandwidthState::Lacking);
        CHECK_FALSE(a.edge.noPauseLacking);
        CHECK(a.result.state == VoiceBandwidthState::Unknown);
        CHECK(a.result.unknownReason == VoiceBandwidthUnknown::NoPause);
        CHECK(a.result.measures.lackingFromHz == 0.0);
        CHECK(a.result.measures.cutoffHz == 0.0);
        CHECK(analyseVoiceBandwidth(x, fs, off).state == VoiceBandwidthState::Unknown);
    }

    SECTION("选项关闭：测试音与低次谐波这类非人声输入仍报 unknown")
    {
        VoiceBandwidthOptions off;
        off.noPauseLacking = false;
        const auto n = static_cast<std::size_t>(5.0 * fs);
        std::vector<double> t1k(n);
        std::vector<double> t440(n);
        std::vector<double> harm(n);
        for (std::size_t i = 0; i < n; ++i)
        {
            const double t = static_cast<double>(i) / fs;
            t1k[i] = 0.25 * std::sin(2.0 * kPi * 1000.0 * t);
            t440[i] = 0.25 * std::sin(2.0 * kPi * 440.0 * t);
            for (int h = 1; h <= 8; ++h)
                harm[i] += 0.05 * std::sin(2.0 * kPi * 110.0 * static_cast<double>(h) * t);
        }
        for (const auto* sig : {&t1k, &t440, &harm})
        {
            const auto r = analyseVoiceBandwidth(*sig, fs, off);
            CHECK(r.state == VoiceBandwidthState::Unknown);
            CHECK(r.unknownReason != VoiceBandwidthUnknown::None);
        }
    }

    SECTION("停顿里只压低 4 kHz 以上（频谱型降噪）：停顿谱出现假断崖，人声却没有落差，3a 不判 Lacking/Path")
    {
        // 人声在 16 kHz 段要像真实人声那样暗（4 阶 10 kHz 滚降），否则 3a 本身就因“人声 16 kHz 偏高”不命中
        const auto natural = butterworthLowpass3db(clean, 4, 10000.0, fs);
        auto y = natural;
        mix(y, pinkNoise(y.size(), fromDb(-65.0), 404));
        const auto lo = zeroPhaseLowpass4k(y, fs);
        const auto pm = pauseMask(natural, fs);
        std::vector<double> x(y.size());
        for (std::size_t i = 0; i < y.size(); ++i)
            x[i] = lo[i] + (y[i] - lo[i]) * (1.0 - pm[i] * (1.0 - fromDb(-20.0)));
        const auto a = voice::analyseVoiceBandwidthWithDiag(x, fs);
        // 停顿谱断崖本身命中了 3a（人声落差只在命中时计算），但落差不到门槛
        CHECK(a.pauseGuard.passed);
        CHECK(std::isfinite(a.edge.pathDropDb));
        CHECK(a.edge.pathDropDb < b::path_confirm_drop_min_db);
        CHECK_FALSE((a.result.state == VoiceBandwidthState::Lacking && a.result.cause == VoiceBandwidthCause::Path));
    }

    SECTION("真的 4 kHz 音频路径截断：人声落差足够，仍判 Lacking/Path")
    {
        const auto a = voice::analyseVoiceBandwidthWithDiag(butterworthLowpass3db(room(), 4, 4000.0, fs), fs);
        CHECK(a.pauseGuard.passed);
        CHECK(a.edge.pathDropDb >= b::path_confirm_drop_min_db);
        CHECK(a.result.state == VoiceBandwidthState::Lacking);
        CHECK(a.result.cause == VoiceBandwidthCause::Path);
        CHECK(a.result.measures.lackingFromHz == a.result.measures.cutoffHz);
    }
}
