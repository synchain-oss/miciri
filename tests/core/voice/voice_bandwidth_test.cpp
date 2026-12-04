// SPDX-License-Identifier: GPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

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
    }
    SECTION("四阶低通只作用于人声")
    {
        x = bandwidthLowpass(x, 4, 6000.0);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Lacking);
        CHECK(r.cause == VoiceBandwidthCause::Mic);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::None);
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
        auto x = bandwidthSpeech(false);
        addBandwidthFloor(x);
        const auto r = analyseVoiceBandwidth(x, kVoiceBandwidthRate);
        CHECK(r.state == VoiceBandwidthState::Unknown);
        CHECK(r.unknownReason == VoiceBandwidthUnknown::FewSibilants);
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
    auto withPink = [fs](std::vector<double> x, double noiseDb = -65.0) {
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
