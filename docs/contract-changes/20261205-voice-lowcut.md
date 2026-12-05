<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声低频缺失结果

- 连接和位置步在已有朗读分析时同时测量低频缺失。低频使用专用频谱和停顿统计，可独立于高频返回结果。维护者将报告下限定为 260 Hz。
- `bandwidth` 末尾追加 `lowCutState`、`lowCutReason`、`lowCutHz` 与 `f0Hz`。快照在现有 `spectrumTone` 中合成低频缺失色调。桥版本仍为 7。
- 人声带宽的工程状态块末尾追加低频读数与来源的时序和过期标志，`abi` 仍为 1。旧工程以缺测默认值读回。
- `thresholds.json` 追加 `lowcut` 分组，全部为 `pending`。算法、结果字段、桥和状态格式在对应契约中记录。
