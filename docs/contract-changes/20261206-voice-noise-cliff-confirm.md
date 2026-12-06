<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声高频分析步骤 3b 增加人声顶端确认

- 步骤 3b（1/12 倍频程噪声悬崖或 `p1_fc` 落在 10–15.75 kHz）判 `cutoff` 前，若 1/12 倍频程栅格有效，还须由 17.8–18.8 kHz 的人声印证截断：满足分支 A（人声顶端相对 200–1000 Hz 峰值不高于 −50 dB，且 4.0–8.9 kHz 比顶端高至少 25 dB）或分支 B（顶端信噪比不超过 6 dB）之一才放行。栅格无效或三个读数有非有限值时照旧放行。
- 不放行时不在步骤 3b 报 `cutoff`，继续走后面的步骤（擦音不足、原缺高频、说话谱上端截止、正常、低电平或缺少停顿）。因此底噪偏高且自身在高频下滑时（停顿干净与否都算），全频带人声不再被报成约 12–13 kHz 截断，多数改报 `unknown / no-pause` 或 `ok`。
- `cutoff` 命中后的语义不变：防护通过时原因 `path`，防护不通过时归因留空（`unknown`），`cutoffHz` 的取法不变。步骤 3a、步骤 6 与停顿防护不变。
- 桥协议字段与枚举名不变，版本号仍为 5，工程状态 `abi` 仍为 1；三个确认读数只放进内部诊断结构，不进入结果契约、桥快照与命令行工具输出。
- `thresholds.json` 的 `voice_bandwidth` 分组新增 `topcut_noise_confirm_speech_top_max_db`（−50）、`topcut_noise_confirm_speech_drop_min_db`（25）、`topcut_noise_confirm_top_snr_max_db`（6），状态均为 `synthetic`。
