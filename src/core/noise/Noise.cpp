// SPDX-License-Identifier: GPL-3.0-or-later
#include "noise/Noise.h"

#include <algorithm>
#include <cmath>

#include "config/Thresholds.h"

namespace miciri::core
{
namespace
{
std::size_t frameLength(double frameMs, double rate)
{
    return static_cast<std::size_t>(std::llround(frameMs * 1e-3 * rate));
}

std::vector<double> toDb(const std::vector<double>& powers)
{
    std::vector<double> db;
    db.reserve(powers.size());
    for (double p : powers)
        db.push_back(dsp::powerToDb(p));
    return db;
}

// 谷的个数：从第一帧起跟着峰走，比峰低 dipDb 以上就进了谷，再跟着谷底走；比谷底高 dipDb 以上时算一个谷，重新跟峰。
// 段尾没有升回来的不算。db 要按时间顺序，每帧只看一次
std::size_t countDips(const std::vector<double>& db, double dipDb)
{
    std::size_t dips = 0;
    bool inDip = false;
    double extreme = db.empty() ? 0.0 : db.front(); // 没进谷时是峰，在谷里时是谷底
    for (double v : db)
    {
        if (inDip)
        {
            extreme = std::min(extreme, v);
            if (v - extreme < dipDb)
                continue;
            ++dips;
        }
        else
        {
            extreme = std::max(extreme, v);
            if (extreme - v < dipDb)
                continue;
        }
        inDip = !inDip;
        extreme = v;
    }
    return dips;
}

// 说话那一段的底线。停顿不到一成时 P10 落在说话上，按它只剩最响的几帧；这时换成更低的百分位，那里还是停顿。
// 只在像是说话时才换：最响与 P10 要拉得开（断得很短的电流声拉不开）、最静的几帧要比 P10 低得多
// （每次起伏深浅一样的噪声没有）、电平要反复落下又升回（只断几下的长音不会）。忽大忽小的噪声和音乐可能三条都满足。
// P10 够低、高出底线那条不起作用时不用查，结果一样。
double speechFloorDb(const std::vector<double>& db, double top)
{
    namespace n = thr::noise;
    const double p10 = dsp::percentile(db, n::percentile);
    if (p10 + n::speech_over_p10_db <= top - n::speech_within_top_db || top - p10 < n::speech_min_range_db)
        return p10;
    const double low = dsp::percentile(db, n::speech_low_percentile);
    if (p10 - low < n::speech_low_below_p10_db ||
        countDips(db, n::speech_dip_db) < static_cast<std::size_t>(n::speech_dip_min_count))
        return p10;
    return low;
}
} // namespace

NoiseAnalyser::NoiseAnalyser(double sampleRate, NoiseContext ctx)
    : ctx_(ctx), input_(sampleRate, thr::noise::analysis_rate_max_hz), weighting_(dsp::makeAWeighting(input_.rate())),
      weighted_(frameLength(thr::noise::frame_ms, input_.rate())),
      plain_(frameLength(thr::noise::frame_ms, input_.rate())),
      audible_(frameLength(thr::noise::frame_ms, input_.rate()))
{
}

void NoiseAnalyser::push(const double* samples, std::size_t count)
{
    decimated_.clear();
    input_.push(samples, count, decimated_);
    for (double s : decimated_)
    {
        plain_.add(s);
        audible_.add(dsp::audibleOrZero(s));
        weighted_.add(weighting_.process(s));
    }
}

NoiseResult NoiseAnalyser::finish() const
{
    NoiseResult result;
    if (weighted_.frames().empty())
    {
        result.confidence = retest(RetestReason::TooShort);
        return result;
    }
    const std::vector<double> plainPower = plain_.frames();
    const std::vector<double> weightedPower = weighted_.frames();
    // 整帧都是零（或只有听不见的残留）不计入底噪：门限或降噪把一段压成零时，那不是“底噪很低”，只会把 P10 拖到 -300 dB，
    // 还会让设备处理把真正的零段当成量化零而漏报。以未加权的帧为准，A 加权滤波器在零段里的拖尾不算。
    const std::vector<double> audiblePower = audible_.frames();
    std::vector<double> livePlain;
    std::vector<double> liveWeighted;
    for (std::size_t i = 0; i < plainPower.size(); ++i)
    {
        if (audiblePower[i] > 0.0)
        {
            livePlain.push_back(plainPower[i]);
            liveWeighted.push_back(weightedPower[i]);
        }
    }
    NoiseMeasures& m = result.measures;
    m.noiseDbfsA =
        liveWeighted.empty() ? dsp::powerToDb(0.0) : dsp::percentile(toDb(liveWeighted), thr::noise::percentile);
    m.noiseDbfs = livePlain.empty() ? dsp::powerToDb(0.0) : dsp::percentile(toDb(livePlain), thr::noise::percentile);
    const std::vector<double> plainDb = toDb(plainPower);
    m.noisePeakDbfs = *std::max_element(plainDb.begin(), plainDb.end());

    if (ctx_.speechLevelDbfsA)
    {
        m.snrDb = *ctx_.speechLevelDbfsA - m.noiseDbfsA;
        result.verdict.band = m.snrDb < thr::noise::snr_bad_below_db    ? NoiseBand::Bad
                              : m.snrDb > thr::noise::snr_good_above_db ? NoiseBand::Good
                                                                        : NoiseBand::Fair;
    }
    else
    {
        result.verdict.band = NoiseBand::Fair; // 没有说话电平，分不出档
        result.confidence = retest(RetestReason::Ambiguous);
    }
    if (weighted_.frames().size() < static_cast<std::size_t>(thr::noise::min_frames))
        result.confidence = retest(RetestReason::TooShort);
    return result;
}

NoiseResult analyseNoise(const std::vector<double>& samples, double sampleRate, const NoiseContext& ctx)
{
    NoiseAnalyser analyser(sampleRate, ctx);
    analyser.push(samples.data(), samples.size());
    return analyser.finish();
}

SpeechLevelAnalyser::SpeechLevelAnalyser(double sampleRate)
    : input_(sampleRate, thr::noise::analysis_rate_max_hz), weighting_(dsp::makeAWeighting(input_.rate())),
      frameLength_(frameLength(thr::noise::speech_frame_ms, input_.rate())), frames_(frameLength_)
{
}

void SpeechLevelAnalyser::push(const double* samples, std::size_t count)
{
    decimated_.clear();
    input_.push(samples, count, decimated_);
    for (double s : decimated_)
        frames_.add(weighting_.process(s));
}

SpeechLevelAnalyser::Active SpeechLevelAnalyser::active() const
{
    Active out;
    const std::vector<double>& powers = frames_.frames();
    if (powers.empty())
        return out;
    const std::vector<double> db = toDb(powers);
    const double top = dsp::percentile(db, thr::noise::speech_top_percentile);
    const double floorDb = speechFloorDb(db, top);
    for (std::size_t i = 0; i < powers.size(); ++i)
    {
        if (db[i] >= top - thr::noise::speech_within_top_db && db[i] >= floorDb + thr::noise::speech_over_p10_db)
        {
            out.sum += powers[i];
            ++out.frames;
        }
    }
    return out;
}

std::optional<double> SpeechLevelAnalyser::finish() const
{
    const Active a = active();
    if (a.frames == 0)
        return std::nullopt;
    return dsp::powerToDb(a.sum / static_cast<double>(a.frames));
}

double SpeechLevelAnalyser::activeSeconds() const
{
    return static_cast<double>(active().frames) * static_cast<double>(frameLength_) / input_.rate();
}

std::optional<double> speechLevelDbfsA(const std::vector<double>& samples, double sampleRate)
{
    SpeechLevelAnalyser analyser(sampleRate);
    analyser.push(samples.data(), samples.size());
    return analyser.finish();
}
} // namespace miciri::core
