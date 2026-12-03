// SPDX-License-Identifier: GPL-3.0-or-later
#include "noise/Bandwidth.h"

#include <algorithm>
#include <cmath>
#include <numeric>
#include <utility>

#include "config/Thresholds.h"
#include "voice/VoiceDsp.h"

namespace miciri::core
{
namespace
{
namespace b = thr::bandwidth;
using Spectrum = std::vector<double>;
using voice::Spectrogram;

constexpr double kCurveFromHz = 1000.0;
constexpr double kCurveBandsPerOctave = 6.0;

Spectrogram spectra(const std::vector<double>& samples, double rate, double fft, double hop)
{
    if (!std::isfinite(rate) || rate <= 0.0)
        return {};
    double originalRate = 0.0;
    const auto x = voice::prepare(samples, rate, rate, originalRate);
    auto spec =
        voice::spectrogramSamples(x, originalRate, static_cast<std::size_t>(fft), static_cast<std::size_t>(hop));
    const auto zero = [](const auto& p) { return std::none_of(p.begin(), p.end(), [](double v) { return v > 0.0; }); };
    spec.power.erase(std::remove_if(spec.power.begin(), spec.power.end(), zero), spec.power.end());
    return spec;
}

double edge(double from, std::size_t i, double perOctave)
{
    return from * std::exp2(static_cast<double>(i) / perOctave);
}

struct Grid
{
    Spectrum edges;
    Spectrum centers;
};

Grid detectionGrid(double from, double nyquist)
{
    Grid grid;
    const double top = b::top_nyquist_frac * nyquist;
    if (top <= from)
        return grid;
    const auto last = static_cast<std::size_t>(std::floor(std::log2(top / from) * b::bands_per_octave));
    for (std::size_t i = 0; i <= last + 1; ++i)
        grid.edges.push_back(edge(from, i, b::bands_per_octave));
    for (std::size_t i = 0; i <= last; ++i)
        grid.centers.push_back(std::sqrt(grid.edges[i] * grid.edges[i + 1]));
    return grid;
}

// 频带两端按覆盖比例分摊 bin；bin 的中心在 k * binHz。
double bandPower(const Spectrum& p, const Spectrogram& spec, double lo, double hi)
{
    const auto count = static_cast<double>(p.size());
    const double a = std::min(lo / spec.binHz + 0.5, count);
    const double z = std::min(hi / spec.binHz + 0.5, count);
    double sum = 0.0;
    for (auto k = static_cast<std::size_t>(a); static_cast<double>(k) < z; ++k)
    {
        const auto bin = static_cast<double>(k);
        sum += p[k] * (std::min(bin + 1.0, z) - std::max(bin, a));
    }
    return 2.0 * sum / (static_cast<double>(spec.frameLength) * spec.windowPower);
}

double quietMean(Spectrum& powers)
{
    const double exact = static_cast<double>(powers.size()) * b::noise_quiet_frac;
    auto n = static_cast<std::size_t>(std::lround(exact));
    // 与参考的四舍六入五取偶一致。
    if (static_cast<double>(n) - exact == 0.5 && n % 2 != 0)
        --n;
    n = std::max(n, std::size_t{1});
    const auto end = powers.begin() + static_cast<std::ptrdiff_t>(n);
    std::nth_element(powers.begin(), end, powers.end());
    return std::accumulate(powers.begin(), end, 0.0) / static_cast<double>(n);
}

double robustBand(const Spectrogram& spec, double lo, double hi)
{
    Spectrum powers;
    powers.reserve(spec.power.size());
    for (const auto& p : spec.power)
        powers.push_back(bandPower(p, spec, lo, hi));
    return quietMean(powers);
}

Spectrum bandLevels(const Spectrum& p, const Spectrogram& spec, const Grid& grid)
{
    Spectrum levels;
    for (std::size_t i = 0; i < grid.centers.size(); ++i)
        levels.push_back(dsp::powerToDb(bandPower(p, spec, grid.edges[i], grid.edges[i + 1])));
    return levels;
}

template<class Power>
void fillCurve(BandwidthMeasures& m, double nyquist, Power power)
{
    for (std::size_t i = 0; i < m.levelDb.size(); ++i)
    {
        const double lo = edge(kCurveFromHz, i, kCurveBandsPerOctave);
        const double hi = std::min(nyquist, edge(kCurveFromHz, i + 1, kCurveBandsPerOctave));
        m.levelDb[i] = dsp::powerToDb(lo < hi ? power(lo, hi) : 0.0);
    }
}

double findCliff(const Grid& grid, const Spectrum& db, double stepDb, const Spectrum* quiet = nullptr)
{
    const auto window = static_cast<std::size_t>(b::cliff_window_bands);
    const auto guard = static_cast<std::size_t>(b::cliff_guard_bands);
    const auto above = guard + 1;
    for (auto i = window + guard; i + above + window < db.size(); ++i)
    {
        if (grid.centers[i] > b::report_max_hz * b::search_over_report_frac)
            break;
        const auto here = db.begin() + static_cast<std::ptrdiff_t>(i);
        const auto endBefore = here + 1 - static_cast<std::ptrdiff_t>(guard);
        const auto start = here + static_cast<std::ptrdiff_t>(above);
        const auto width = static_cast<std::ptrdiff_t>(window);
        const double before = dsp::median(Spectrum(endBefore - width, endBefore));
        const double after = dsp::median(Spectrum(start, start + width));
        if (before - after < stepDb)
            continue;
        const auto low = std::count_if(start, db.end(), [before](double v) { return v <= before - b::stay_below_db; });
        if (static_cast<double>(low) < b::stay_frac * static_cast<double>(db.end() - start))
            continue;
        if (quiet != nullptr)
        {
            Spectrum gaps;
            for (auto k = i + above; k < db.size(); ++k)
                gaps.push_back(db[k] - (*quiet)[k]);
            if (dsp::median(std::move(gaps)) > b::speech_floor_tolerance_db)
                continue;
        }
        const double floor = dsp::median(Spectrum(start, db.end()));
        const double target = before - std::min(b::cutoff_drop_db, (before - floor) / 2.0);
        auto j = i + 1 - guard - window;
        while (j + 1 < db.size() && db[j] > target)
            ++j;
        if (j == 0 || db[j - 1] == db[j])
            return grid.centers[j];
        const double weight = (db[j - 1] - target) / (db[j - 1] - db[j]);
        return std::exp((1.0 - weight) * std::log(grid.centers[j - 1]) + weight * std::log(grid.centers[j]));
    }
    return 0.0;
}

template<class Difference>
std::optional<double> medianInBand(const Grid& grid, const std::array<double, 2>& band, double nyquist,
                                   Difference difference)
{
    Spectrum values;
    const double hi = std::min(band[1], b::margin_top_nyquist_frac * nyquist);
    for (std::size_t i = 0; i < grid.centers.size(); ++i)
        if (grid.centers[i] >= band[0] && grid.centers[i] <= hi)
            values.push_back(difference(i));
    if (values.empty())
        return std::nullopt;
    return dsp::median(std::move(values));
}

template<class Keep>
Spectrum meanSpectrum(const Spectrogram& spec, Keep keep)
{
    Spectrum mean(spec.power.front().size());
    std::size_t n = 0;
    for (std::size_t f = 0; f < spec.power.size(); ++f)
    {
        if (!keep(f))
            continue;
        for (std::size_t k = 0; k < mean.size(); ++k)
            mean[k] += spec.power[f][k];
        ++n;
    }
    for (double& p : mean)
        p /= static_cast<double>(std::max(n, std::size_t{1}));
    return mean;
}

BandwidthResult unmeasured(BandwidthSource source)
{
    BandwidthResult r;
    r.verdict.source = source;
    r.measures.levelDb.fill(dsp::powerToDb(0.0));
    return r;
}
} // namespace

BandwidthResult analyseNoiseBandwidth(const std::vector<double>& samples, double sampleRate)
{
    auto r = unmeasured(BandwidthSource::Noise);
    const auto spec = spectra(samples, sampleRate, b::noise_fft_samples, b::noise_fft_samples * b::noise_hop_frac);
    if (spec.power.size() < static_cast<std::size_t>(b::noise_min_frames))
        return r;
    const double nyquist = sampleRate / 2.0;
    const auto grid = detectionGrid(b::noise_from_hz, nyquist);
    Spectrum levels;
    for (std::size_t i = 0; i < grid.centers.size(); ++i)
        levels.push_back(dsp::powerToDb(robustBand(spec, grid.edges[i], grid.edges[i + 1])));
    fillCurve(r.measures, nyquist, [&](double lo, double hi) { return robustBand(spec, lo, hi); });

    // TPDF 抖动连同舍入的方差为一个量化步长的平方除以 4。
    const double variance = std::exp2(-2.0 * b::dither_bits);
    const auto margin = medianInBand(grid, b::margin_band_hz, nyquist, [&](std::size_t i) {
        return levels[i] - dsp::powerToDb(variance * (grid.edges[i + 1] - grid.edges[i]) / nyquist);
    });
    r.measures.marginDb = margin.value_or(0.0);
    const double hz = findCliff(grid, levels, b::noise_min_step_db);
    if (hz > 0.0 && hz <= b::report_max_hz)
    {
        r.verdict.state = BandwidthState::Cutoff;
        r.measures.cutoffHz = hz;
    }
    else if (margin && *margin >= b::noise_min_margin_db)
        r.verdict.state = BandwidthState::Ok;
    return r;
}

BandwidthResult analyseSpeechBandwidth(const std::vector<double>& samples, double sampleRate)
{
    auto r = unmeasured(BandwidthSource::Speech);
    const auto spec = spectra(samples, sampleRate, b::speech_fft_samples, b::speech_hop_samples);
    if (spec.power.size() < static_cast<std::size_t>(b::speech_min_frames))
        return r;
    const double nyquist = sampleRate / 2.0;
    const auto grid = detectionGrid(b::speech_from_hz, nyquist);
    Spectrum wideDb;
    const auto& wide = thr::sibilance::wideband_hz;
    for (const auto& p : spec.power)
        wideDb.push_back(dsp::powerToDb(voice::bandSum(p, spec.binHz, wide[0], wide[1])));
    const double quietDb = dsp::percentile(wideDb, b::speech_quiet_pct);
    const double activeDb = dsp::percentile(wideDb, b::speech_active_pct) - b::speech_active_within_db;
    const auto quiet = meanSpectrum(spec, [&](std::size_t f) { return wideDb[f] <= quietDb; });
    const auto active = meanSpectrum(spec, [&](std::size_t f) { return wideDb[f] >= activeDb; });
    fillCurve(r.measures, nyquist, [&](double lo, double hi) { return bandPower(active, spec, lo, hi); });

    const auto frames = voice::sibilantFrames(spec, quiet);
    std::vector<bool> keep(spec.power.size(), false);
    std::size_t count = 0;
    for (const auto& [first, last] : frames.spans)
    {
        for (auto f = first; f <= last; ++f)
            keep[f] = true;
        count += last - first + 1;
    }
    const auto quietLevels = bandLevels(quiet, spec, grid);
    auto snrOf = [&](const Spectrum& levels) {
        return medianInBand(grid, b::speech_snr_band_hz, nyquist,
                            [&](std::size_t i) { return levels[i] - quietLevels[i]; });
    };
    const auto activeLevels = bandLevels(active, spec, grid);
    const auto activeSnr = snrOf(activeLevels);
    r.measures.marginDb = activeSnr.value_or(0.0);
    if (count < static_cast<std::size_t>(b::speech_min_sibilant_frames))
        return r;

    const auto sibilant = meanSpectrum(spec, [&](std::size_t f) { return keep[f]; });
    const auto sibilantLevels = bandLevels(sibilant, spec, grid);
    const auto sibilantSnr = snrOf(sibilantLevels);
    auto cutoff = [&](const Spectrum& levels, std::optional<double> snr) {
        if (!snr || *snr < b::speech_min_snr_db)
            return 0.0;
        const double hz = findCliff(grid, levels, b::speech_min_step_db, &quietLevels);
        return hz <= b::report_max_hz ? hz : 0.0;
    };
    const double a = cutoff(activeLevels, activeSnr);
    const double s = cutoff(sibilantLevels, sibilantSnr);
    if (a == 0.0 && s == 0.0)
        return r;

    r.verdict.state = BandwidthState::Cutoff;
    if (a > 0.0 && s > 0.0)
    {
        r.measures.cutoffHz = (a + s) / 2.0;
        r.measures.marginDb = (*activeSnr + *sibilantSnr) / 2.0;
        fillCurve(r.measures, nyquist, [&](double lo, double hi) {
            return (bandPower(active, spec, lo, hi) + bandPower(sibilant, spec, lo, hi)) / 2.0;
        });
    }
    else if (s > 0.0)
    {
        r.measures.cutoffHz = s;
        r.measures.marginDb = *sibilantSnr;
        fillCurve(r.measures, nyquist, [&](double lo, double hi) { return bandPower(sibilant, spec, lo, hi); });
    }
    else
        r.measures.cutoffHz = a;
    return r;
}
} // namespace miciri::core
