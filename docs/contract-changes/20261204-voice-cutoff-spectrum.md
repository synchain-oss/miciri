<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声高频路径截断、高频异常档与整段频谱

- 核心 `VoiceBandwidthState` 新增 `Cutoff`（“高频发现异常”，对应 10–16 kHz 的路径或话筒自身截止，原因 `path` 或 `mic`），会话映射到 `BandwidthState::Cutoff`，区段合成选取人声结论时一并计入 `ok`、`cutoff`、`lacking`。底噪来源的 `cutoff` 逻辑不变。区段 `cutoffHz` 的规则改为：区段结论为底噪 `cutoff`、人声 `ok` 或人声 `lacking`，且底噪有未过期的断崖时，取底噪截止频率；区段结论为人声 `cutoff` 时为 0，人声自己的截止频率只在 `voiceCutoffHz`。
- `cutoff` 同时覆盖 1/12 倍频程噪声高段悬崖（`path`，并带 ≥16 kHz 抗混叠屏蔽）与说话谱上端截止（`mic`），缺失起点与频谱着色同样从人声截止频率（`voiceCutoffHz`）起标红。
- `Enums.h` 末尾追加 `SpectrumTone`（`none`、`ok`、`missing`），桥契约同步追加 `ENUM_SPECTRUM_TONE`。
- `RESULT_BANDWIDTH` 末尾追加 `voiceCutoffHz`、`lackingFromHz`、`spectrumSpeechDb`、`spectrumNoiseDb`、`spectrumTone`（没有人声读数时均为 `null`）；`SNAPSHOT_BANDS` 末尾追加 `voiceSpectrumHz`（30 段 1/3 倍频程名义中心，25 Hz–20 kHz）。全部为向后兼容追加，桥版本号仍为 5。
- 工程状态 `abi` 仍为 1：在带宽 `RSLT` 块最末尾追加人声截断频率、缺失起点与 30 段频谱及色调，不改变已有字段布局，旧工程读回时新字段取默认值。
- `thresholds.json` 的 `voice_bandwidth` 分组追加路径截断检测、缺失起点回溯、30 段频谱网格与色调阈值（按合成验证定的起始值，状态 `synthetic`）。
