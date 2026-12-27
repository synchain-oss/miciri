// SPDX-License-Identifier: GPL-3.0-or-later
#include "phrase/Phrase.h"

#include <algorithm>
#include <cmath>
#include <numeric>

#include "level/Dsp.h"
#include "level/KWeighting.h"

namespace miciri::core
{
namespace
{
namespace p = thr::phrase;
using Bands = std::array<double, kPhraseBands>;
using Point = std::pair<std::size_t, std::size_t>;
constexpr double nan = std::numeric_limits<double>::quiet_NaN();
constexpr double inf = std::numeric_limits<double>::infinity();
constexpr auto minPoints = static_cast<std::size_t>(p::min_clean_points);

std::size_t samplesFor(double ms, double rate)
{
    return static_cast<std::size_t>(std::lround(ms * rate / 1000.0));
}

double median(std::vector<double> x)
{
    return x.empty() ? nan : dsp::median(std::move(x));
}

double difference(double a, double b)
{
    const double delta = b - a;
    return std::isfinite(delta) ? delta : nan;
}

double boundedSample(double x)
{
    return std::clamp(dsp::finiteOrZero(x), -1.0, 1.0);
}

auto melEdges(double top)
{
    std::array<double, kPhraseBands + 2> edges{};
    const double lo = std::log1p(p::band_min_hz / p::mel_scale_hz);
    const double hi = std::log1p(top / p::mel_scale_hz);
    for (std::size_t i = 0; i < edges.size(); ++i)
        edges[i] = p::mel_scale_hz * std::expm1(lo + (hi - lo) * static_cast<double>(i) / (edges.size() - 1));
    return edges;
}

class MelSpectrum
{
public:
    MelSpectrum(std::size_t win, double rate, double top) : window_(win)
    {
        std::size_t fft = 1;
        while (static_cast<double>(fft) < p::fft_padding_factor * static_cast<double>(win))
            fft *= 2;
        work_.resize(fft);
        for (std::size_t i = 0; i < win; ++i)
            window_[i] = 0.5 - 0.5 * std::cos(2.0 * dsp::kPi * static_cast<double>(i) / static_cast<double>(win - 1));
        const double binHz = rate / static_cast<double>(fft);
        const double scale =
            2.0 / (static_cast<double>(fft) * std::inner_product(window_.begin(), window_.end(), window_.begin(), 0.0));
        const auto edges = melEdges(top);
        for (std::size_t b = 0; b < kPhraseBands; ++b)
        {
            first_[b] = static_cast<std::size_t>(std::ceil(edges[b] / binHz));
            for (auto k = first_[b]; static_cast<double>(k) * binHz < edges[b + 2]; ++k)
            {
                const double hz = static_cast<double>(k) * binHz;
                weights_[b].push_back(scale * std::min((hz - edges[b]) / (edges[b + 1] - edges[b]),
                                                       (edges[b + 2] - hz) / (edges[b + 2] - edges[b + 1])));
            }
        }
    }

    Bands powers(const double* x)
    {
        for (std::size_t i = 0; i < window_.size(); ++i)
            work_[i] = boundedSample(x[i]) * window_[i];
        dsp::powerSpectrum(work_.data(), work_.size(), power_);
        Bands out{};
        for (std::size_t b = 0; b < out.size(); ++b)
            out[b] = std::inner_product(weights_[b].begin(), weights_[b].end(), power_.data() + first_[b], 0.0);
        return out;
    }

private:
    std::vector<double> window_, work_, power_;
    std::array<std::size_t, kPhraseBands> first_{};
    std::array<std::vector<double>, kPhraseBands> weights_;
};

struct Frames
{
    std::vector<double> power;
    std::vector<std::uint8_t> clipped;
};

Frames frameLevels(const std::vector<double>& x, double rate, std::size_t win, std::size_t hop, std::size_t pad)
{
    Frames out;
    if (x.size() < win)
        return out;
    const auto count = (x.size() - win) / hop + 1;
    out.power.reserve(count);
    out.clipped.reserve(count);
    auto weighting = dsp::makeKWeighting(rate);
    std::vector<double> ring(win);
    std::size_t next = 0, scanned = 0, lastClip = 0;
    for (std::size_t i = 0; i < count; ++i)
    {
        const auto start = i * hop;
        for (; next < start + win; ++next)
        {
            const double y = weighting.process(boundedSample(x[next]));
            ring[next % win] = y * y;
        }
        for (; scanned < std::min(x.size(), start + win + pad); ++scanned)
            if (std::abs(dsp::finiteOrZero(x[scanned])) >= p::clip_sample_threshold)
                lastClip = scanned + 1;
        out.clipped.push_back(lastClip > (start > pad ? start - pad : 0));
        out.power.push_back(std::accumulate(ring.begin(), ring.end(), 0.0) / static_cast<double>(win));
    }
    return out;
}

struct ActivityCutoff
{
    double db = p::speech_vad_floor_dbfs;
    bool floorVisible = false; // 这一遍里看得出底噪（最响与最安静的帧拉得开）
};

ActivityCutoff activityThreshold(const std::vector<double>& levels, const std::vector<std::uint8_t>& clipped)
{
    std::vector<double> clean;
    clean.reserve(levels.size());
    // 数字静音的帧（宿主送零、上游噪声门）既不是朗读也不是底噪：一遍里有 5% 是零，底噪就会估到 -300 dB
    const double silentDb = dsp::powerToDb(dsp::kPowerFloor);
    for (std::size_t i = 0; i < levels.size(); ++i)
        if (!clipped[i] && std::isfinite(levels[i]) && levels[i] > silentDb)
            clean.push_back(levels[i]);
    if (clean.empty())
        return {};
    // 不再采集前置安静段，底噪改从这一遍自己的低百分位帧估：朗读前后和词间停顿里只有底噪。
    // 阈值取最大：朗读电平百分位往下的余量、绝对下限，以及看得出底噪时底噪往上的余量。
    // 只靠前两项时，底噪高于绝对下限（如 -55 dBFS）的停顿也会判成活跃，裁剪和电平差都受影响。
    // 底噪项与会话的有声门限同一规则：拉开不到一倍余量时看不出底噪（一直在响的声音或只有底噪），不用这一项；
    // 拉开不到两倍余量时取两者正中，免得信噪比偏低时把朗读本身也压掉。
    const double noiseDb = dsp::percentile(clean, p::activity_noise_percentile);
    const double speechDb = dsp::percentile(std::move(clean), p::activity_level_percentile);
    const double spanDb = speechDb - noiseDb;
    ActivityCutoff out;
    out.db = std::max(p::speech_vad_floor_dbfs, speechDb - p::activity_below_level_db);
    out.floorVisible = spanDb >= p::activity_over_noise_db;
    if (out.floorVisible)
        out.db = std::max(out.db, noiseDb + std::min(p::activity_over_noise_db, spanDb / 2.0));
    return out;
}

std::vector<double> pitchSignal(const std::vector<double>& x, double fs, dsp::Decimator& decimator)
{
    // 窗函数 sinc 抽取后，再用二阶巴特沃斯低通。
    const double k = std::tan(dsp::kPi * p::pitch_lowpass_hz / fs);
    const double d = 1.0 + std::sqrt(2.0) * k + k * k;
    const double b = k * k / d;
    dsp::BiquadCascade filter({{b, 2.0 * b, b, 2.0 * (k * k - 1.0) / d, (1.0 - std::sqrt(2.0) * k + k * k) / d}});
    const auto delay = decimator.delaySamples();
    const auto stride = static_cast<std::size_t>(decimator.factor());
    const auto count = x.size() + delay;
    std::vector<double> y;
    y.reserve(count / stride + 1);
    std::array<double, 4096> buffer{};
    for (std::size_t start = 0; start < count;)
    {
        const auto n = std::min(buffer.size(), count - start);
        for (std::size_t i = 0; i < n; ++i)
            buffer[i] = start + i < x.size() ? boundedSample(x[start + i]) : 0.0;
        decimator.push(buffer.data(), n, y);
        start += n;
    }
    for (double& v : y)
        v = filter.process(v);
    y.erase(y.begin(), y.begin() + static_cast<std::ptrdiff_t>(delay / stride));
    return y;
}

double pitch(const double* start, std::size_t size, double rate, std::vector<double>& corr)
{
    const auto lo = static_cast<std::size_t>(std::floor(rate / p::pitch_range_hz[1]));
    const auto hi = static_cast<std::size_t>(std::ceil(rate / p::pitch_range_hz[0]));
    if (size <= hi + 1)
        return nan;
    corr.resize(hi + 2);
    const double mean = std::accumulate(start, start + size, 0.0) / static_cast<double>(size);
    for (auto lag = lo - 1; lag <= hi + 1; ++lag)
    {
        double cross = 0.0, left = 0.0, right = 0.0;
        for (std::size_t j = 0; j < size - lag; ++j)
        {
            const double a = start[j] - mean, b = start[j + lag] - mean;
            cross += a * b;
            left += a * a;
            right += b * b;
        }
        corr[lag] = cross / std::sqrt(std::max(left * right, dsp::kPowerFloor));
    }
    const auto best = *std::max_element(corr.data() + lo, corr.data() + hi + 1);
    const double threshold = std::max(p::pitch_correlation_min, p::pitch_peak_frac * best);
    for (auto lag = lo; lag <= hi; ++lag)
    {
        const double l = corr[lag - 1], c = corr[lag], r = corr[lag + 1];
        if (c >= threshold && c >= l && c >= r)
        {
            const double curvature = 2.0 * c - l - r;
            const double offset = curvature > 0.0 ? (r - l) / (2.0 * curvature) : 0.0;
            return 12.0 * std::log2(rate / ((static_cast<double>(lag) + offset) * p::pitch_reference_hz));
        }
    }
    return nan;
}

void collectTails(PhraseTake& out, const Frames& frames, const std::vector<std::uint8_t>& active, std::size_t first,
                  std::size_t last)
{
    const double rate = 1.0 / out.hopSec;
    const auto before = samplesFor(p::tail_before_ms, rate);
    const auto minActive = static_cast<std::ptrdiff_t>(samplesFor(p::tail_min_active_ms, rate));
    const auto from = samplesFor(p::tail_after_ms[0], rate), to = samplesFor(p::tail_after_ms[1], rate);
    const auto flags = active.data(), clips = frames.clipped.data();
    const auto power = frames.power.data();
    for (std::size_t i = first + before; i <= last + 1 && i + to <= active.size(); ++i)
    {
        if (!flags[i - 1] || flags[i] || std::count(flags + i - before, flags + i, 1) < minActive ||
            std::find(flags + i, flags + i + to, 1) != flags + i + to ||
            std::find(clips + i - before, clips + i + to, 1) != clips + i + to)
            continue;
        const double pre = std::accumulate(power + i - before, power + i, 0.0) / static_cast<double>(before);
        const double post = std::accumulate(power + i + from, power + i + to, 0.0) / static_cast<double>(to - from);
        if (post > dsp::kPowerFloor)
            out.wordTails.emplace_back(i - 1 - first, dsp::powerToDb(post) - dsp::powerToDb(pre));
    }
}

bool hasFrames(const PhraseTake& x)
{
    const auto n = x.bandDb.size();
    return n >= 2 && n == x.levelDb.size() && n == x.active.size() && n == x.voiced.size() && n == x.clipped.size() &&
           std::isfinite(x.hopSec) && x.hopSec > 0.0;
}

bool cleanActive(const PhraseTake& x, std::size_t i)
{
    return x.active[i] && !x.clipped[i] && std::isfinite(x.levelDb[i]);
}

bool enoughActivity(const PhraseTake& x)
{
    if (!hasFrames(x))
        return false;
    std::size_t count = 0;
    for (std::size_t i = 0; i < x.levelDb.size(); ++i)
        if (cleanActive(x, i) && ++count >= minPoints)
            return true;
    return false;
}

} // namespace

PhraseTake analysePhraseTake(const std::vector<double>& input, double sampleRate)
{
    PhraseTake out;
    if (!std::isfinite(sampleRate) || sampleRate < p::sample_rate_hz[0] || sampleRate > p::sample_rate_hz[1])
        return out;
    const std::vector<double> speech = dsp::clearSilentRuns(input, sampleRate);

    const auto win = samplesFor(p::frame_ms, sampleRate), hop = samplesFor(p::hop_ms, sampleRate);
    const auto pad = samplesFor(p::pitch_pad_ms, sampleRate);
    out.hopSec = static_cast<double>(hop) / sampleRate;
    out.bandTopHz = std::min(p::band_max_hz, p::band_nyquist_frac * sampleRate / 2.0);

    const auto frames = frameLevels(speech, sampleRate, win, hop, pad);
    std::vector<double> levels(frames.power.size());
    std::transform(frames.power.begin(), frames.power.end(), levels.begin(), dsp::powerToDb);
    const auto cutoff = activityThreshold(levels, frames.clipped);
    std::vector<std::uint8_t> active(levels.size());
    std::transform(levels.begin(), levels.end(), active.begin(), [db = cutoff.db](double x) { return x >= db; });
    std::size_t first = 0, end = active.size();
    while (first < end && (!active[first] || frames.clipped[first]))
        ++first;
    while (end > first && (!active[end - 1] || frames.clipped[end - 1]))
        --end;
    if (first == end)
        return out;
    const int factor = dsp::decimationFactor(sampleRate, p::pitch_sample_rate_hz);
    const auto stride = static_cast<std::size_t>(factor);
    const double pitchRate = sampleRate / factor;
    dsp::Decimator decimator(factor);
    const auto signal = pitchSignal(speech, pitchRate, decimator);
    out.voiced.resize(end - first);
    out.f0Semitones.resize(end - first, nan);
    std::vector<double> pitches, corr;
    for (auto i = first; i < end; ++i)
    {
        if (!active[i] || frames.clipped[i])
            continue;
        const auto start = i * hop;
        const auto a = (start > pad ? start - pad : 0) / stride;
        const auto z = std::min(signal.size(), (start + win + pad) / stride);
        const double f0 = pitch(signal.data() + a, z - a, pitchRate, corr);
        if (std::isfinite(f0))
        {
            out.voiced[i - first] = 1;
            out.f0Semitones[i - first] = f0;
            pitches.push_back(f0);
        }
    }
    // 看不出底噪时分不清“一直在响的人声”和“只有底噪”，就看有没有基频：人声的帧大多有基频，
    // 风扇、底噪没有。有基频的帧不够对齐所需的点数时按点数不足处理，免得用一段底噪建成参考。
    if (!cutoff.floorVisible && pitches.size() < minPoints)
    {
        out.voiced.clear();
        out.f0Semitones.clear();
        return out;
    }
    out.f0MedianSemitones = median(std::move(pitches));
    const auto beginOffset = static_cast<std::ptrdiff_t>(first), endOffset = static_cast<std::ptrdiff_t>(end);
    out.levelDb.assign(levels.begin() + beginOffset, levels.begin() + endOffset);
    out.clipped.assign(frames.clipped.begin() + beginOffset, frames.clipped.begin() + endOffset);
    out.active.assign(active.begin() + beginOffset, active.begin() + endOffset);
    out.bandDb.reserve(end - first);
    MelSpectrum mel(win, sampleRate, out.bandTopHz);
    for (auto i = first; i < end; ++i)
    {
        auto powers = mel.powers(speech.data() + i * hop);
        std::transform(powers.begin(), powers.end(), powers.begin(), dsp::powerToDb);
        out.bandDb.push_back(powers);
    }
    collectTails(out, frames, active, first, end - 1);
    return out;
}

namespace
{
Bands overlapWeights(double top, const std::array<double, 2>& band);

std::vector<Bands> shapes(const PhraseTake& take, double commonTop)
{
    std::array<Bands, kPhraseBands> weights{};
    const bool remap = take.bandTopHz != commonTop;
    if (remap)
    {
        const auto edges = melEdges(commonTop);
        double lo = edges.front();
        for (std::size_t i = 0; i < kPhraseBands; ++i)
        {
            const double hi = i + 1 == kPhraseBands ? commonTop : (edges[i + 1] + edges[i + 2]) / 2.0;
            weights[i] = overlapWeights(take.bandTopHz, {lo, hi});
            lo = hi;
        }
    }
    auto result = take.bandDb;
    for (auto& bands : result)
    {
        for (double& db : bands)
            if (!std::isfinite(db))
                db = dsp::powerToDb(0.0);
        // 按频率覆盖比例把功率分配到以较低带宽为上限的 mel 网格。
        if (remap)
        {
            Bands power{};
            std::transform(bands.begin(), bands.end(), power.begin(), dsp::dbToPower);
            for (std::size_t i = 0; i < bands.size(); ++i)
                bands[i] = dsp::powerToDb(std::inner_product(power.begin(), power.end(), weights[i].begin(), 0.0));
        }
        const double top = *std::max_element(bands.begin(), bands.end());
        for (double& db : bands)
            db = std::clamp(db - top, -p::shape_dynamic_range_db, 0.0);
        const double mean = std::accumulate(bands.begin(), bands.end(), 0.0) / static_cast<double>(bands.size());
        for (double& db : bands)
            db -= mean;
    }
    return result;
}

Bands overlapWeights(double top, const std::array<double, 2>& band)
{
    Bands w{};
    if (!std::isfinite(top) || top <= p::band_min_hz)
        return w;
    const auto edges = melEdges(top);
    // 按各带中心频率的中点分隔频带，再按目标频带的覆盖比例分配功率。
    double lo = edges.front();
    for (std::size_t i = 0; i < w.size(); ++i)
    {
        const double hi = i + 1 == w.size() ? edges.back() : (edges[i + 1] + edges[i + 2]) / 2.0;
        w[i] = std::max(0.0, std::min(hi, band[1]) - std::max(lo, band[0])) / (hi - lo);
        lo = hi;
    }
    return w;
}

double roomDelta(const PhraseTake& a, const PhraseTake& b, const std::vector<Point>& path)
{
    if (a.wordTails.empty() || b.wordTails.empty())
        return nan;
    const auto gapA = samplesFor(p::tail_match_ms, 1.0 / a.hopSec);
    const auto gapB = samplesFor(p::tail_match_ms, 1.0 / b.hopSec);
    struct Match
    {
        std::size_t index = 0;
        double distance = inf;
    };
    std::vector<Match> matchA(a.wordTails.size()), matchB(b.wordTails.size());
    for (std::size_t i = 0; i < a.wordTails.size(); ++i)
    {
        const auto u = a.wordTails[i].first;
        const auto from = std::lower_bound(path.begin(), path.end(), Point{u > gapA ? u - gapA : 0, 0});
        for (std::size_t j = 0; j < b.wordTails.size(); ++j)
        {
            const auto v = b.wordTails[j].first;
            double distance = inf;
            for (auto it = from; it != path.end() && it->first <= u + gapA; ++it)
            {
                const auto [x, y] = *it;
                const auto dy = std::max(y, v) - std::min(y, v);
                if (dy <= gapB)
                {
                    const auto dx = std::max(x, u) - std::min(x, u);
                    distance = std::min(
                        distance, std::max(static_cast<double>(dx) * a.hopSec, static_cast<double>(dy) * b.hopSec));
                }
            }
            if (distance < matchA[i].distance)
                matchA[i] = {j, distance};
            if (distance < matchB[j].distance)
                matchB[j] = {i, distance};
        }
    }
    std::vector<double> deltas;
    for (std::size_t i = 0; i < matchA.size(); ++i)
    {
        const auto [j, distance] = matchA[i];
        if (std::isfinite(distance) && matchB[j].index == i)
        {
            const double d = difference(a.wordTails[i].second, b.wordTails[j].second);
            if (std::isfinite(d))
                deltas.push_back(d);
        }
    }
    return median(std::move(deltas));
}
} // namespace

PhraseAlignment alignPhrase(const PhraseTake& a, const PhraseTake& b)
{
    PhraseAlignment out;
    if (!hasFrames(a) || !hasFrames(b))
        return out;
    if (!std::isfinite(a.bandTopHz) || !std::isfinite(b.bandTopHz))
        return out;
    const double top = std::min(a.bandTopHz, b.bandTopHz);
    if (top <= p::band_min_hz)
        return out;
    const auto noPath =
        enoughActivity(a) && enoughActivity(b) ? PhraseMatch::Mismatch : PhraseMatch::InsufficientPoints;
    const auto n = a.levelDb.size(), m = b.levelDb.size();
    if (std::max(n, m) - std::min(n, m) >= std::min(n, m))
    {
        out.match = noPath;
        return out;
    }
    const auto shapeA = shapes(a, top), shapeB = shapes(b, top);
    const auto cost = [&](std::size_t i, std::size_t j) {
        if (a.clipped[i] || b.clipped[j])
            return p::dtw_clipped_cost_db;
        const bool activeA = cleanActive(a, i), activeB = cleanActive(b, j);
        if (activeA != activeB)
            return p::dtw_activity_mismatch_db;
        if (!activeA)
            return 0.0;
        double sum = 0.0;
        for (std::size_t k = 0; k < kPhraseBands; ++k)
        {
            const double d = shapeA[i][k] - shapeB[j][k];
            sum += d * d;
        }
        return std::sqrt(sum / static_cast<double>(kPhraseBands));
    };

    // 只在带内存回溯方向，累计代价只需三行。
    enum Step : std::uint8_t
    {
        Diagonal,
        Wide,
        Tall
    };
    struct Row
    {
        std::size_t from = 0;
        std::vector<Step> previous;
    };
    std::vector<Row> trace(n);
    std::array<std::vector<double>, 3> scores;
    const auto read = [&](std::size_t i, std::size_t j) {
        const auto& row = trace[i];
        return j >= row.from && j - row.from < row.previous.size() ? scores[i % scores.size()][j - row.from] : inf;
    };
    for (std::size_t i = 0; i < n; ++i)
    {
        const double progress = static_cast<double>(i) / static_cast<double>(n - 1);
        const double width = static_cast<double>(m - 1);
        auto& row = trace[i];
        row.from = static_cast<std::size_t>(std::ceil(std::max(0.0, progress - p::dtw_band_frac) * width));
        const auto last = static_cast<std::size_t>(std::floor(std::min(1.0, progress + p::dtw_band_frac) * width));
        if (last < row.from)
            continue;
        const auto count = last - row.from + 1;
        row.previous.resize(count);
        auto& score = scores[i % scores.size()];
        score.assign(count, inf);
        for (auto j = row.from; j <= last; ++j)
        {
            if (i == 0 || j == 0)
            {
                if (i == 0 && j == 0)
                    score[0] = 2.0 * cost(0, 0);
                continue;
            }
            const std::array options{read(i - 1, j - 1),
                                     j >= 2 ? read(i - 1, j - 2) + cost(i, j - 1) + p::dtw_warp_penalty_db : inf,
                                     i >= 2 ? read(i - 2, j - 1) + cost(i - 1, j) + p::dtw_warp_penalty_db : inf};
            const auto best = std::min_element(options.begin(), options.end());
            row.previous[j - row.from] = static_cast<Step>(best - options.begin());
            score[j - row.from] = *best + 2.0 * cost(i, j);
        }
    }

    const double total = read(n - 1, m - 1);
    if (!std::isfinite(total))
    {
        out.match = noPath;
        return out;
    }
    for (auto i = n - 1, j = m - 1; i != 0 && j != 0;)
    {
        out.path.emplace_back(i, j);
        const auto step = trace[i].previous[j - trace[i].from];
        if (step == Wide)
            out.path.emplace_back(i, --j);
        if (step == Tall)
            out.path.emplace_back(--i, j);
        --i;
        --j;
    }
    out.path.emplace_back(0, 0);
    std::reverse(out.path.begin(), out.path.end());
    // 起点及每步终点权重为 2，步内补点权重为 1。权重和等于两边帧数之和。
    out.cost = total / (static_cast<double>(n) + static_cast<double>(m));
    for (const auto& [i, j] : out.path)
        if (cleanActive(a, i) && cleanActive(b, j))
            ++out.cleanPoints;
    if (out.cleanPoints >= minPoints)
        out.match = out.cost <= p::dtw_cost_max_db ? PhraseMatch::Match : PhraseMatch::Mismatch;
    out.sameSentence = out.match == PhraseMatch::Match;
    return out;
}

PhraseMeasures comparePhrase(const PhraseTake& a, const PhraseTake& b, const PhraseAlignment& alignment)
{
    PhraseMeasures out;
    if (!alignment.sameSentence || alignment.path.empty() || !hasFrames(a) || !hasFrames(b))
        return out;
    const double commonTop = std::min(a.bandTopHz, b.bandTopHz);
    const auto weights = [commonTop](double top) {
        const auto clippedWeights = [top, commonTop](const std::array<double, 2>& band) {
            return overlapWeights(top, {band[0], std::min(commonTop, band[1])});
        };
        return std::array{clippedWeights(p::low_band_hz), clippedWeights(p::mid_band_hz),
                          clippedWeights(p::high_band_hz), clippedWeights(p::alpha_high_hz),
                          clippedWeights(p::alpha_low_hz)};
    };
    const auto wa = weights(a.bandTopHz), wb = weights(b.bandTopHz);
    const auto ratios = [](const Bands& frame, const std::array<Bands, 5>& w) {
        const double top = *std::max_element(frame.begin(), frame.end());
        Bands power{};
        std::transform(frame.begin(), frame.end(), power.begin(),
                       [top](double db) { return dsp::dbToPower(db - top); });
        std::array<double, 5> levels{};
        for (std::size_t i = 0; i < w.size(); ++i)
        {
            const double sum = std::inner_product(power.begin(), power.end(), w[i].begin(), 0.0);
            levels[i] = sum > 0.0 ? dsp::powerToDb(sum) : nan;
        }
        return std::array{levels[0] - levels[1], levels[2] - levels[1], levels[3] - levels[4]};
    };
    std::array<std::vector<double>, 4> deltas;
    std::vector<double> pitchesA, pitchesB;
    const bool hasPitch = a.f0Semitones.size() == a.voiced.size() && b.f0Semitones.size() == b.voiced.size();
    for (const auto& [i, j] : alignment.path)
    {
        if (i >= a.levelDb.size() || j >= b.levelDb.size())
            return {};
        if (!cleanActive(a, i) || !cleanActive(b, j))
            continue;
        if (hasPitch && a.voiced[i] && b.voiced[j] && std::isfinite(a.f0Semitones[i]) &&
            std::isfinite(b.f0Semitones[j]))
        {
            pitchesA.push_back(a.f0Semitones[i]);
            pitchesB.push_back(b.f0Semitones[j]);
        }
        const double level = difference(a.levelDb[i], b.levelDb[j]);
        if (std::isfinite(level))
            deltas[0].push_back(level);
        const auto x = ratios(a.bandDb[i], wa), y = ratios(b.bandDb[j], wb);
        for (std::size_t k = 0; k < x.size(); ++k)
        {
            const double d = difference(x[k], y[k]);
            if (std::isfinite(d))
                deltas[k + 1].push_back(d);
        }
    }
    out.levelDb = median(std::move(deltas[0]));
    out.lowDb = median(std::move(deltas[1]));
    out.highDb = median(std::move(deltas[2]));
    out.alphaDb = median(std::move(deltas[3]));
    out.f0Semitones = difference(median(std::move(pitchesA)), median(std::move(pitchesB)));
    out.roomDb = roomDelta(a, b, alignment.path);

    const auto [i, j] = alignment.path.front();
    const auto [u, v] = alignment.path.back();
    if (u > i && v > j)
    {
        const double rate = (static_cast<double>(u - i) * a.hopSec) / (static_cast<double>(v - j) * b.hopSec);
        if (std::isfinite(rate))
            out.rate = rate;
    }
    return out;
}

namespace
{
constexpr std::array comparedMeasures{&PhraseMeasures::levelDb, &PhraseMeasures::lowDb, &PhraseMeasures::highDb,
                                      &PhraseMeasures::alphaDb, &PhraseMeasures::f0Semitones};
constexpr std::array limitFloors{p::level_limit_min_db, p::low_limit_min_db, p::high_limit_min_db,
                                 p::alpha_limit_min_db, p::f0_limit_min_semitones};

double rateLog2(double rate)
{
    return std::isfinite(rate) && rate > 0.0 ? std::log2(rate) : nan;
}

double limitFor(double delta, double floor)
{
    return std::isfinite(delta) ? std::max(floor, p::variation_factor * std::abs(delta)) : nan;
}

PhraseCheck measurePhrase(const PhraseTake& a, const PhraseTake& b, const PhraseTake& take)
{
    PhraseCheck out;
    if (!enoughActivity(a) || !enoughActivity(b) || !enoughActivity(take))
        return out;

    const auto ab = alignPhrase(a, b), ax = alignPhrase(a, take), bx = alignPhrase(b, take);
    for (const auto* fit : {&ab, &ax, &bx})
        if (fit->match == PhraseMatch::Mismatch)
        {
            out.state = PhraseState::Rejected;
            out.unknownReason = PhraseUnknownReason::None;
            return out;
        }
    if (!ab.sameSentence || !ax.sameSentence || !bx.sameSentence)
        return out;

    const auto da = comparePhrase(a, take, ax), db = comparePhrase(b, take, bx);
    const auto average = [](double x, double y) { return x / 2.0 + y / 2.0; };
    for (const auto m : comparedMeasures)
        out.delta.*m = average(da.*m, db.*m);
    out.delta.roomDb = average(da.roomDb, db.roomDb);
    out.delta.rate = average(da.rate, db.rate);
    out.limit = phraseLimits(comparePhrase(a, b, ab));
    out.unknownReason = PhraseUnknownReason::None;
    return out;
}
} // namespace

PhraseMeasures phraseLimits(const PhraseMeasures& referenceDelta)
{
    PhraseMeasures limit;
    for (std::size_t i = 0; i < comparedMeasures.size(); ++i)
    {
        const auto m = comparedMeasures[i];
        limit.*m = limitFor(referenceDelta.*m, limitFloors[i]);
    }
    limit.rate = limitFor(rateLog2(referenceDelta.rate), p::rate_limit_min_log2);
    return limit;
}

double phraseDistanceLevelLimit(double levelLimitDb)
{
    return std::max(levelLimitDb, p::distance_level_min_db);
}

PhraseCheck judgePhrase(PhraseCheck out, PhraseChecks checks)
{
    if (!validPhraseChecks(checks))
        return {};
    using Status = PhraseCheckStatus;
    const auto& d = out.delta;
    const auto& l = out.limit;
    out.hint = PhraseHint::None;
    const bool aligned =
        out.state != PhraseState::Rejected && out.unknownReason != PhraseUnknownReason::InsufficientPoints;
    const auto compare = [aligned](double delta, double limit) {
        if (!aligned || !std::isfinite(delta) || !std::isfinite(limit))
            return Status::Unknown;
        return std::abs(delta) > limit ? Status::Fail : Status::Pass;
    };

    auto distance = Status::Unknown;
    if (aligned && std::isfinite(d.levelDb) && std::isfinite(l.levelDb) && std::isfinite(d.lowDb))
    {
        const bool moved = std::abs(d.levelDb) >= phraseDistanceLevelLimit(l.levelDb) &&
                           std::copysign(1.0, d.levelDb) * d.lowDb > p::distance_low_support_db;
        distance = moved ? Status::Fail : Status::Pass;
    }
    out.statuses = {compare(d.levelDb, l.levelDb),    distance,
                    compare(d.lowDb, l.lowDb),        compare(d.highDb, l.highDb),
                    compare(d.alphaDb, l.alphaDb),    compare(d.f0Semitones, l.f0Semitones),
                    compare(rateLog2(d.rate), l.rate)};
    bool different = false, missing = false;
    for (std::size_t i = 0; i < out.statuses.size(); ++i)
    {
        if ((checks & phraseCheckBit(static_cast<PhraseCheckItem>(i))) == 0)
            out.statuses[i] = Status::Unchecked;
        different |= out.statuses[i] == Status::Fail;
        missing |= out.statuses[i] == Status::Unknown;
    }
    if (!aligned)
        return out;

    if (out.statuses[static_cast<std::size_t>(PhraseCheckItem::Distance)] == Status::Fail)
        out.hint = d.levelDb > 0.0 ? PhraseHint::Closer : PhraseHint::Farther;
    out.state = different ? PhraseState::Different : (missing ? PhraseState::Unknown : PhraseState::Consistent);
    out.unknownReason =
        out.state == PhraseState::Unknown ? PhraseUnknownReason::MissingMeasures : PhraseUnknownReason::None;
    return out;
}

PhraseCheck checkPhrase(const PhraseTake& a, const PhraseTake& b, const PhraseTake& take, PhraseChecks checks)
{
    return judgePhrase(measurePhrase(a, b, take), checks);
}
} // namespace miciri::core
