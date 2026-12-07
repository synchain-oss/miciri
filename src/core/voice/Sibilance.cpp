// SPDX-License-Identifier: GPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <functional>

#include "config/Thresholds.h"
#include "voice/Voice.h"
#include "voice/VoiceDsp.h"

namespace miciri::core
{
namespace
{
namespace s = thr::sibilance;

struct Analysis
{
    voice::Spectrogram spec;
    std::vector<double> wideDb; // 每帧宽带电平
    std::vector<double> noise; // 底噪谱：最安静那部分帧的平均
    std::vector<double> x; // 分析采样率上的样本，擦音的峰值从这里取
    double rate = 0.0;
};

// 擦音 [first, last] 帧覆盖的样本里的峰值（dBFS）。hf 是 mid_high_band_hz 下沿高通之后的信号：
// 事件帧只要求 3-12 kHz 比 200-1500 Hz 高，200 Hz 以下（呼吸、闷响、浊擦音的基频）不看，首尾帧与帧间的空隙还可能
// 带上紧挨着的元音；这些成分的样本峰值往往比擦音本身大，不滤波的峰值就成了元音或闷响的峰值
double sibilantPeakDbfs(const std::vector<double>& hf, const voice::Spectrogram& spec, double rate, std::size_t first,
                        std::size_t last)
{
    const auto hop = static_cast<std::size_t>(std::llround(spec.hopSeconds * rate));
    const std::size_t to = std::min(last * hop + spec.frameLength, hf.size());
    double peak = 0.0;
    for (std::size_t i = first * hop; i < to; ++i)
        peak = std::max(peak, std::fabs(hf[i]));
    return dsp::amplitudeToDb(peak);
}

// 擦音结束后紧随的元音的 200-4000 Hz 功率；帧不够时返回 0。
// 时间从擦音结束（最后一帧 last 的末尾，与 SibilantEvent::endSec 同一基准）算起：
// 取起点不早于结束后 vowel_gap_ms、末尾不晚于结束后 vowel_window_ms 的帧
double vowelPower(const std::vector<double>& vowel, const std::vector<double>& centroid, std::size_t last, double hopMs,
                  double frameMs)
{
    const auto lead = static_cast<std::size_t>(std::ceil((frameMs + s::vowel_gap_ms) / hopMs - 1e-9));
    const auto window = static_cast<std::size_t>(std::floor(s::vowel_window_ms / hopMs + 1e-9));
    const std::size_t from = last + lead;
    const std::size_t to = std::min(last + window, vowel.size() - 1);
    if (from > to)
        return 0.0;
    const double loudest = *std::max_element(vowel.begin() + static_cast<std::ptrdiff_t>(from),
                                             vowel.begin() + static_cast<std::ptrdiff_t>(to) + 1);
    const double floor = loudest * dsp::dbToPower(-s::vowel_within_db);
    std::vector<double> kept;
    for (std::size_t f = from; f <= to; ++f)
        if (centroid[f] < s::vowel_centroid_max_hz && vowel[f] >= floor)
            kept.push_back(vowel[f]);
    const auto minFrames = static_cast<std::size_t>(std::max(1LL, std::llround(s::vowel_kept_min_ms / hopMs)));
    if (kept.size() < minFrames)
        return 0.0;
    const auto use =
        std::max(minFrames, static_cast<std::size_t>(static_cast<double>(kept.size()) * s::vowel_loudest_frac));
    std::sort(kept.begin(), kept.end(), std::greater<>());
    double sum = 0.0;
    for (std::size_t i = 0; i < use; ++i)
        sum += kept[i];
    return sum / static_cast<double>(use);
}

Analysis analyse(const std::vector<double>& samples, double sampleRate)
{
    Analysis a;
    a.x = voice::prepare(samples, sampleRate, s::analysis_rate_max_hz, a.rate);
    a.spec = voice::spectrogram(a.x, a.rate, s::frame_ms, s::hop_ms);
    if (a.spec.power.empty())
        return a;
    for (const auto& p : a.spec.power)
        a.wideDb.push_back(dsp::powerToDb(voice::bandSum(p, a.spec.binHz, s::wideband_hz[0], s::wideband_hz[1])));
    const double quiet = dsp::percentile(a.wideDb, s::noise_frame_percentile);
    a.noise.assign(a.spec.power.front().size(), 0.0);
    int count = 0;
    for (std::size_t f = 0; f < a.spec.power.size(); ++f)
    {
        if (a.wideDb[f] > quiet)
            continue;
        for (std::size_t k = 0; k < a.noise.size(); ++k)
            a.noise[k] += a.spec.power[f][k];
        ++count;
    }
    for (auto& v : a.noise)
        v /= std::max(count, 1);
    return a;
}

} // namespace

voice::SibilantFrames voice::sibilantFrames(const Spectrogram& spec, const std::vector<double>& noise)
{
    const double lo = s::mid_high_band_hz[0];
    const double hi = s::high_band_hz[1];
    const double noiseHf = bandSum(noise, spec.binHz, lo, hi);
    std::vector<std::size_t> on;
    SibilantFrames found;
    found.centroids.resize(spec.power.size());
    for (std::size_t f = 0; f < spec.power.size(); ++f)
    {
        const auto& p = spec.power[f];
        double weighted = 0.0, total = 0.0, logSum = 0.0, linSum = 0.0;
        int bins = 0;
        for (std::size_t k = 0; k < p.size(); ++k)
        {
            const double hz = static_cast<double>(k) * spec.binHz;
            if (hz >= s::centroid_band_hz[0] && hz < s::centroid_band_hz[1])
            {
                weighted += p[k] * hz;
                total += p[k];
            }
            if (hz >= lo && hz < hi)
            {
                logSum += std::log(std::max(p[k], dsp::kPowerFloor));
                linSum += p[k];
                ++bins;
            }
        }
        const double centroid = weighted / std::max(total, dsp::kPowerFloor);
        found.centroids[f] = centroid;
        const double flatness = bins > 0 ? std::exp(logSum / bins) / std::max(linSum / bins, dsp::kPowerFloor) : 0.0;
        const double hf = voice::bandSum(p, spec.binHz, lo, hi);
        const double voiced = voice::bandSum(p, spec.binHz, s::unvoiced_band_hz[0], s::unvoiced_band_hz[1]);
        if (centroid >= s::centroid_min_hz && flatness >= s::flatness_min &&
            hf >= noiseHf * dsp::dbToPower(s::over_noise_db) && hf >= voiced * dsp::dbToPower(s::unvoiced_over_db))
            on.push_back(f);
    }

    const double hopMs = spec.hopSeconds * 1000.0;
    const auto maxGap = static_cast<std::size_t>(std::llround(s::gap_max_ms / hopMs));
    const auto minSpan = static_cast<std::size_t>(std::llround(s::event_min_ms / hopMs));
    for (std::size_t i = 0; i < on.size();)
    {
        std::size_t j = i;
        while (j + 1 < on.size() && on[j + 1] - on[j] <= maxGap + 1)
            ++j;
        const std::size_t first = on[i], last = on[j];
        i = j + 1;
        if (last - first + 1 >= minSpan)
            found.spans.push_back({first, last});
    }
    return found;
}

namespace
{
std::vector<SibilantEvent> events(const Analysis& a)
{
    const auto& spec = a.spec;
    const auto found = voice::sibilantFrames(spec, a.noise);
    std::vector<double> vowel;
    vowel.reserve(spec.power.size());
    for (const auto& p : spec.power)
        vowel.push_back(voice::bandSum(p, spec.binHz, s::reference_band_hz[0], s::reference_band_hz[1]));
    const double keepFrac = dsp::dbToPower(s::noise_subtract_floor_db);
    std::vector<double> hf;
    if (!found.spans.empty())
        hf = voice::filtered(voice::highpass(static_cast<int>(s::peak_filter_order), s::mid_high_band_hz[0], a.rate),
                             a.x);
    std::vector<SibilantEvent> out;
    for (const auto& [first, last] : found.spans)
    {
        // 每帧先减底噪谱、每个 bin 至少留一点底噪，再按帧平均
        double mid = 0.0, high = 0.0;
        for (std::size_t f = first; f <= last; ++f)
        {
            std::vector<double> clean(spec.power[f].size());
            for (std::size_t k = 0; k < clean.size(); ++k)
                clean[k] = std::max(spec.power[f][k] - a.noise[k], a.noise[k] * keepFrac);
            mid += voice::bandSum(clean, spec.binHz, s::mid_high_band_hz[0], s::mid_high_band_hz[1]);
            high += voice::bandSum(clean, spec.binHz, s::high_band_hz[0], s::high_band_hz[1]);
        }
        const auto frames = static_cast<double>(last - first + 1);
        SibilantEvent e;
        e.startSec = static_cast<double>(first) * spec.hopSeconds;
        e.endSec = static_cast<double>(last) * spec.hopSeconds + spec.frameSeconds;
        e.midHighDb = voice::bandLevelDb(mid / frames, spec);
        e.highDb = voice::bandLevelDb(high / frames, spec);
        e.peakDbfs = sibilantPeakDbfs(hf, spec, a.rate, first, last);
        if (const double v =
                vowelPower(vowel, found.centroids, last, spec.hopSeconds * 1000.0, spec.frameSeconds * 1000.0);
            v > 0.0)
        {
            e.hasVowel = true;
            e.highOverVowelDb = e.highDb - voice::bandLevelDb(v, spec);
        }
        out.push_back(e);
    }
    return out;
}

double bandwidth(const Analysis& a)
{
    const auto& spec = a.spec;
    if (spec.power.empty())
        return 0.0;
    const double active = dsp::percentile(a.wideDb, s::bandwidth_active_percentile) - s::bandwidth_active_within_db;
    // 逐个频点看一段 bandwidth_band_hz 宽的频带：每帧的带内功率，说话取活跃帧的平均，底噪取所有帧的低百分位。
    // 底噪不用最安静那部分帧的平均：说话几乎不停时那部分帧里也有人声，底噪会被抬高、带宽被低估；
    // 宽带内多个 bin 一起求和，噪声的帧间起伏小，低百分位离噪声的平均不远，谐波之间的谷也不影响。
    // 数字静音的帧（噪声门、录音开头的空白）不进底噪：几十毫秒的零就会让低百分位落到零，带宽一路报到最高
    const double half = s::bandwidth_band_hz / 2.0;
    const double top = spec.binHz * static_cast<double>(spec.power.front().size() - 1);
    const auto stopAfter = static_cast<int>(s::bandwidth_stop_points);
    double highest = 0.0;
    int misses = 0;
    for (double hz = s::bandwidth_search_from_hz; hz + half <= top; hz += s::bandwidth_step_hz)
    {
        std::vector<double> band;
        band.reserve(spec.power.size());
        double speech = 0.0;
        int activeFrames = 0;
        for (std::size_t f = 0; f < spec.power.size(); ++f)
        {
            const double p = voice::bandSum(spec.power[f], spec.binHz, hz - half, hz + half);
            if (p > dsp::kPowerFloor)
                band.push_back(p);
            if (a.wideDb[f] >= active)
            {
                speech += p;
                ++activeFrames;
            }
        }
        speech /= std::max(activeFrames, 1);
        // 带内全是数字静音时底噪按 kPowerFloor 算：人声也是零，这个频点不满足
        const double floor =
            band.empty() ? dsp::kPowerFloor : dsp::percentile(std::move(band), s::bandwidth_noise_percentile);
        if (dsp::powerToDb(speech) - dsp::powerToDb(floor) >= s::bandwidth_over_noise_db)
        {
            highest = hz;
            misses = 0;
        }
        else if (++misses >= stopAfter) // 一个频点不够不停：谐波之间、个别窄带的谷会误停
            break;
    }
    return highest; // 一个频点都不满足时为 0
}
} // namespace

std::vector<SibilantEvent> sibilantEvents(const std::vector<double>& samples, double sampleRate)
{
    return events(analyse(samples, sampleRate));
}

double effectiveBandwidthHz(const std::vector<double>& samples, double sampleRate)
{
    return bandwidth(analyse(samples, sampleRate));
}

SibilanceResult analyseSibilance(const std::vector<double>& samples, double sampleRate)
{
    SibilanceResult r;
    const auto a = analyse(samples, sampleRate);
    r.measures.effectiveBandwidthHz = bandwidth(a);
    r.verdict.highBandDisabled = r.measures.effectiveBandwidthHz < s::min_effective_bandwidth_hz;
    const auto found = events(a);
    r.measures.events = static_cast<std::int64_t>(found.size());
    if (found.empty())
    {
        r.confidence = retest(RetestReason::TooShort);
        return r;
    }
    std::vector<double> mid, high, overVowel;
    double loudest = found.front().peakDbfs;
    for (const auto& e : found)
    {
        loudest = std::max(loudest, e.peakDbfs);
        mid.push_back(e.midHighDb);
        high.push_back(e.highDb);
        if (e.hasVowel)
            overVowel.push_back(e.highOverVowelDb);
        r.evidence.marks.push_back(
            {EvidenceKind::Sibilant, e.startSec, e.endSec, r.verdict.highBandDisabled ? e.midHighDb : e.highDb, -1});
    }
    voice::keepStrongest(r.evidence.marks, static_cast<std::size_t>(s::evidence_max_marks));
    // 绝对电平只用于同一增益下的 A/B 比较（距离标尺），不分档
    r.measures.midHighDb = dsp::median(mid);
    r.measures.highDb = dsp::median(high);
    // 电平管上的“最响的齿音”：各擦音高通后峰值的最大值，不分档
    r.measures.loudestDbfs = loudest;
    // 分档按对元音的比值（经验值的线）：高频项关闭时不比（6-12 kHz 本来就测不到），没有元音参考时也比不了
    r.measures.vowelEvents = static_cast<std::int64_t>(overVowel.size());
    if (!overVowel.empty())
        r.measures.highOverVowelDb = dsp::median(overVowel);
    r.verdict.graded = !r.verdict.highBandDisabled && !overVowel.empty();
    if (r.verdict.graded)
        r.verdict.severity = gradeAbove(r.measures.highOverVowelDb, s::moderate_above_db, s::heavy_above_db);
    return r;
}
} // namespace miciri::core
