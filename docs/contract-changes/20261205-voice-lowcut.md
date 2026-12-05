<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声低频缺失结果

- 连接和位置步在已有朗读分析时同时测量低频缺失。低频使用专用频谱和停顿统计，可独立于高频返回结果。维护者将报告下限定为 260 Hz。
- `bandwidth` 末尾追加 `lowCutState`、`lowCutReason`、`lowCutHz` 与 `f0Hz`。快照在现有 `spectrumTone` 中合成低频缺失色调。桥版本仍为 7。
- 人声带宽的工程状态块末尾追加低频读数与来源的时序和过期标志，`abi` 仍为 1。旧工程以缺测默认值读回。
- `thresholds.json` 追加 `lowcut` 分组，全部为 `pending`。算法、结果字段、桥和状态格式在对应契约中记录。
- `ENUM_LOWCUT_REASON` 末尾追加 `sample-rate`、`too-short`、`invalid-input`。工程读回校验结论、理由及截止频率的一致性，桥版本与工程 `abi` 沿用。
- `lowcut` 增加超过 96 kHz 的 FFT 档位与中频参考段阈值。快照低频结论独立使用低频过期标志，带宽区段 `stale` 只表示高频结论过期。
- 界面用快照的淡红色带及虚线、整数 Hz 标签显示低频截止。连接、距离、报告和电平卡提示只采用未过期的有效判定，兼容缺少低频字段的旧快照。
