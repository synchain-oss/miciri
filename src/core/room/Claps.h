// SPDX-License-Identifier: GPL-3.0-or-later
//
// 拍手录音的公共部分：逐块收样本，抽取到分析采样率后留在内存里；数字削波段和数字零段（听不见的样本当作 0）在原采样率上
// 边收边记（只记起止时间）。找拍手：只看有起音的样本，每次取剩下的最响处，抹掉它前后各半个最小间隔，
// 直到低于门槛：“最响一下减 rel_db”、绝对下限，以及给了说话电平时的一条固定的线（见 findClaps），取最高的。
// 结果只取决于样本序列，与分块方式无关。
#pragma once

#include <cstddef>
#include <optional>
#include <vector>

#include "level/Dsp.h"

namespace miciri::core
{
struct ClapEvent
{
    std::size_t index = 0; // 分析采样率下的样本序号
    double peakDbfs = 0.0;
    // 峰前后 clip_window_ms 内碰到数字削波电平（clip_min_run_samples 个样本就算，比增益那一步的判据严：
    // 拍手是冲击声，碰到满幅时直达声已经被削掉了）
    bool clipped = false;
};

class ClapCapture
{
public:
    explicit ClapCapture(double sampleRate);
    void push(const double* samples, std::size_t count);

    double rate() const { return input_.rate(); }
    const std::vector<double>& samples() const { return analysed_; }
    // voiceBarDbfs：一条不随后面的声音变的线（说话电平加 clap.voice_rel_db，由 ClapAnalyser 给）。
    // “最响一下减 rel_db”在第一下拍手之前落在点鼠标、走动这类小声音上，它们会被当成拍手；
    // 这条线让它们在拍手之前就过不了
    std::vector<ClapEvent> findClaps(std::optional<double> voiceBarDbfs = std::nullopt) const;
    // findClaps 每拣一下抹掉它前后各这么多个样本（半个 clap.min_gap_s）
    std::size_t maskHalfSamples() const;
    // [startSec, endSec) 与某个削波段或数字零段有重叠（时间从第一个样本算起）
    bool clipWithin(double startSec, double endSec) const
    {
        return overlaps(clips_, clipOpen_, minClipRun_, startSec, endSec);
    }
    bool zeroRunWithin(double startSec, double endSec) const
    {
        return overlaps(zeros_, zeroOpen_, minZeroRun_, startSec, endSec);
    }

private:
    struct Span
    {
        std::size_t start = 0;
        std::size_t length = 0;
    };
    bool overlaps(const std::vector<Span>& closed, const Span& open, std::size_t minLength, double startSec,
                  double endSec) const;
    static void track(bool inRun, std::size_t index, std::size_t minLength, Span& open, std::vector<Span>& closed);

    double sampleRate_;
    dsp::AnalysisInput input_;
    std::vector<double> analysed_;
    std::size_t minClipRun_;
    std::size_t minZeroRun_;
    std::size_t received_ = 0;
    Span clipOpen_, zeroOpen_;
    std::vector<Span> clips_, zeros_;
};
} // namespace miciri::core
