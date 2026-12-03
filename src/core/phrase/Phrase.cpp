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

double activityThreshold(const std::vector<double>& levels, const std::vector<std::uint8_t>& clipped, double silenceDb)
{
    std::vector<double> clean;
    clean.reserve(levels.size());
    for (std::size_t i = 0; i < levels.size(); ++i)
        if (!clipped[i] && std::isfinite(levels[i]))
            clean.push_back(levels[i]);
    const double cutoff = (std::isfinite(silenceDb) ? silenceDb : dsp::powerToDb(0.0)) + p::activity_over_silence_db;
    return clean.empty() ? cutoff
                         : std::max(cutoff, dsp::percentile(std::move(clean), p::activity_level_percentile) -
                                                p::activity_below_level_db);
}

std::vector<double> pitchSignal(const std::vector<double>& x, double fs, std::size_t stride)
{
    // 二阶巴特沃斯低通，先滤波再抽取。
    const double k = std::tan(dsp::kPi * p::pitch_lowpass_hz / fs);
    const double d = 1.0 + std::sqrt(2.0) * k + k * k;
    const double b = k * k / d;
    dsp::BiquadCascade filter({{b, 2.0 * b, b, 2.0 * (k * k - 1.0) / d, (1.0 - std::sqrt(2.0) * k + k * k) / d}});
    std::vector<double> y;
    y.reserve(x.size() / stride + 1);
    for (std::size_t i = 0; i < x.size(); ++i)
    {
        const double v = filter.process(boundedSample(x[i]));
        if (i % stride == 0)
            y.push_back(v);
    }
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
    return n >= 2 && n == x.levelDb.size() && n == x.voiced.size() && n == x.clipped.size() &&
           std::isfinite(x.hopSec) && x.hopSec > 0.0;
}

bool cleanVoiced(const PhraseTake& x, std::size_t i)
{
    return x.voiced[i] && !x.clipped[i] && std::isfinite(x.levelDb[i]);
}

bool enoughVoice(const PhraseTake& x)
{
    if (!hasFrames(x))
        return false;
    std::size_t count = 0;
    for (std::size_t i = 0; i < x.levelDb.size(); ++i)
        if (cleanVoiced(x, i) && ++count >= minPoints)
            return true;
    return false;
}
} // namespace

PhraseTake analysePhraseTake(const std::vector<double>& silence, const std::vector<double>& speech, double sampleRate)
{
    PhraseTake out;
    out.silenceBandDb.fill(nan);
    if (!std::isfinite(sampleRate) || sampleRate < p::sample_rate_hz[0] || sampleRate > p::sample_rate_hz[1])
        return out;

    const auto win = samplesFor(p::frame_ms, sampleRate), hop = samplesFor(p::hop_ms, sampleRate);
    const auto pad = samplesFor(p::pitch_pad_ms, sampleRate);
    out.hopSec = static_cast<double>(hop) / sampleRate;
    out.bandTopHz = std::min(p::band_max_hz, p::band_nyquist_frac * sampleRate / 2.0);
    MelSpectrum mel(win, sampleRate, out.bandTopHz);
    const auto quiet = frameLevels(silence, sampleRate, win, hop, 0);
    Bands silencePower{};
    double levelSum = 0.0;
    std::size_t count = 0;
    for (std::size_t i = 0; i < quiet.power.size(); ++i)
    {
        if (quiet.clipped[i])
            continue;
        const auto frame = mel.powers(silence.data() + i * hop);
        for (std::size_t b = 0; b < kPhraseBands; ++b)
            silencePower[b] += frame[b];
        levelSum += quiet.power[i];
        ++count;
    }
    if (count != 0)
    {
        const double n = static_cast<double>(count);
        out.silenceLevelDb = dsp::powerToDb(levelSum / n);
        for (std::size_t b = 0; b < kPhraseBands; ++b)
            out.silenceBandDb[b] = dsp::powerToDb(silencePower[b] / n);
    }

    const auto frames = frameLevels(speech, sampleRate, win, hop, pad);
    std::vector<double> levels(frames.power.size());
    std::transform(frames.power.begin(), frames.power.end(), levels.begin(), dsp::powerToDb);
    const double cutoff = activityThreshold(levels, frames.clipped, out.silenceLevelDb);
    std::vector<std::uint8_t> active(levels.size());
    std::transform(levels.begin(), levels.end(), active.begin(), [cutoff](double db) { return db >= cutoff; });
    const auto firstIt = std::find(active.begin(), active.end(), 1);
    if (firstIt == active.end())
        return out;
    const auto first = static_cast<std::size_t>(firstIt - active.begin());
    const auto last =
        active.size() - 1 - static_cast<std::size_t>(std::find(active.rbegin(), active.rend(), 1) - active.rbegin());
    const auto stride = static_cast<std::size_t>(std::max(1L, std::lround(sampleRate / p::pitch_sample_rate_hz)));
    const auto signal = pitchSignal(speech, sampleRate, stride);
    std::vector<std::uint8_t> voiced(last - first + 1);
    std::vector<double> pitches, corr;
    for (auto i = first; i <= last; ++i)
    {
        if (!active[i] || frames.clipped[i])
            continue;
        const auto start = i * hop;
        const auto a = (start > pad ? start - pad : 0) / stride;
        const auto z = std::min(signal.size(), (start + win + pad) / stride);
        const double f0 = pitch(signal.data() + a, z - a, sampleRate / static_cast<double>(stride), corr);
        if (std::isfinite(f0))
        {
            voiced[i - first] = 1;
            pitches.push_back(f0);
        }
    }
    if (pitches.empty())
        return out;

    out.f0MedianSemitones = median(std::move(pitches));
    out.voiced = std::move(voiced);
    const auto begin = static_cast<std::ptrdiff_t>(first), end = static_cast<std::ptrdiff_t>(last + 1);
    out.levelDb.assign(levels.begin() + begin, levels.begin() + end);
    out.clipped.assign(frames.clipped.begin() + begin, frames.clipped.begin() + end);
    out.bandDb.reserve(last - first + 1);
    for (auto i = first; i <= last; ++i)
    {
        auto powers = mel.powers(speech.data() + i * hop);
        std::transform(powers.begin(), powers.end(), powers.begin(), dsp::powerToDb);
        out.bandDb.push_back(powers);
    }
    collectTails(out, frames, active, first, last);
    return out;
}

namespace
{
std::vector<Bands> shapes(const PhraseTake& take)
{
    auto result = take.bandDb;
    for (auto& bands : result)
    {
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
    const auto n = a.levelDb.size(), m = b.levelDb.size();
    if (std::max(n, m) - std::min(n, m) >= std::min(n, m))
        return out;
    const auto shapeA = shapes(a), shapeB = shapes(b);
    const double cutoffA = activityThreshold(a.levelDb, a.clipped, a.silenceLevelDb);
    const double cutoffB = activityThreshold(b.levelDb, b.clipped, b.silenceLevelDb);
    const auto cost = [&](std::size_t i, std::size_t j) {
        if (a.clipped[i] || b.clipped[j])
            return p::dtw_clipped_cost_db;
        const bool activeA = a.levelDb[i] >= cutoffA, activeB = b.levelDb[j] >= cutoffB;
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
        return out;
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
        if (cleanVoiced(a, i) && cleanVoiced(b, j))
            ++out.cleanPoints;
    out.sameSentence = out.cost <= p::dtw_cost_max_db && out.cleanPoints >= minPoints;
    return out;
}

PhraseMeasures comparePhrase(const PhraseTake& a, const PhraseTake& b, const PhraseAlignment& alignment)
{
    PhraseMeasures out;
    if (!alignment.sameSentence || alignment.path.empty() || !hasFrames(a) || !hasFrames(b))
        return out;
    const auto weights = [](double top) {
        return std::array{overlapWeights(top, p::low_band_hz), overlapWeights(top, p::mid_band_hz),
                          overlapWeights(top, p::high_band_hz), overlapWeights(top, p::alpha_high_hz),
                          overlapWeights(top, p::alpha_low_hz)};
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
    for (const auto& [i, j] : alignment.path)
    {
        if (i >= a.levelDb.size() || j >= b.levelDb.size())
            return {};
        if (!cleanVoiced(a, i) || !cleanVoiced(b, j))
            continue;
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
    out.silenceDb = difference(a.silenceLevelDb, b.silenceLevelDb);
    out.f0Semitones = difference(a.f0MedianSemitones, b.f0MedianSemitones);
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

PhraseCheck checkPhrase(const PhraseTake& a, const PhraseTake& b, const PhraseTake& take)
{
    PhraseCheck out;
    if (!enoughVoice(a) || !enoughVoice(b) || !enoughVoice(take))
        return out;

    const auto ab = alignPhrase(a, b), ax = alignPhrase(a, take), bx = alignPhrase(b, take);
    for (const auto* fit : {&ab, &ax, &bx})
        if (fit->path.empty() || fit->cost > p::dtw_cost_max_db)
        {
            out.state = PhraseState::Rejected;
            return out;
        }
    if (!ab.sameSentence || !ax.sameSentence || !bx.sameSentence)
        return out;

    const auto check = comparePhrase(a, b, ab);
    const auto da = comparePhrase(a, take, ax), db = comparePhrase(b, take, bx);
    constexpr std::array members{&PhraseMeasures::levelDb, &PhraseMeasures::silenceDb, &PhraseMeasures::lowDb,
                                 &PhraseMeasures::highDb,  &PhraseMeasures::alphaDb,   &PhraseMeasures::f0Semitones,
                                 &PhraseMeasures::roomDb};
    constexpr std::array floors{p::level_limit_min_db, p::silence_limit_min_db, p::low_limit_min_db,
                                p::high_limit_min_db,  p::alpha_limit_min_db,   p::f0_limit_min_semitones,
                                p::room_limit_min_db};
    const auto average = [](double x, double y) { return x / 2.0 + y / 2.0; };
    out.state = PhraseState::Consistent;
    for (std::size_t i = 0; i < members.size(); ++i)
    {
        const auto m = members[i];
        out.limit.*m = std::max(floors[i], p::variation_factor * std::abs(check.*m));
        out.delta.*m = average(da.*m, db.*m);
        if (std::abs(out.delta.*m) > out.limit.*m)
            out.state = PhraseState::Different;
    }
    out.delta.rate = average(da.rate, db.rate);

    const auto& d = out.delta;
    const auto& t = out.limit;
    if (out.state == PhraseState::Different)
    {
        if (std::abs(d.silenceDb) > t.silenceDb && std::abs(d.levelDb - d.silenceDb) <= p::gain_agreement_db &&
            std::abs(d.lowDb) <= t.lowDb && std::abs(d.highDb) <= t.highDb && std::abs(d.alphaDb) <= t.alphaDb)
        {
            out.hint = PhraseHint::GainChanged;
            out.gainDb = d.silenceDb;
        }
        else if (std::abs(d.silenceDb) <= t.silenceDb &&
                 std::abs(d.levelDb) >= std::max(t.levelDb, p::distance_level_min_db))
            out.hint = d.levelDb > 0.0 ? PhraseHint::Closer : PhraseHint::Farther;
    }
    return out;
}
} // namespace miciri::core
