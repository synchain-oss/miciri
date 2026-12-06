<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声高频分析：截止上方嘶声、停顿降噪与无停顿时的判定

- 新增步骤 3c（3b 之后、擦音不足之前）：截止之后叠加的嘶声会把停顿谱的断崖填平，3a、3b 都看不见。停顿防护通过且最低 20% 帧确是停顿（宽带平均电平高出干净停顿不超过 2.0 dB）时，找人声谱减底噪谱从最高有效段往低频连成的死带（每段 ≤ 0.5 dB、不低于 −0.5 dB、至少 2 段）；死带起点在 4–10 kHz 段、往下第二段与第三段分别高出停顿至少 10 dB 与 12 dB、1.0–2.5 kHz 信噪比中位数至少 30 dB 时，按对数频率插值出人声余量降到一半处 `fc`，判 `lacking`，归因 `unknown`，`cutoffHz = lackingFromHz = fc`（实际都低于 10 kHz）。
- 步骤 7 增加否决（步骤 3a/3b/3c 之后依次是步骤 4–8）：本应判 `ok` 时，16 kHz 段与（有效时）20 kHz 段的人声谱减底噪谱都不超过 0.5 dB，改报 `unknown`，新原因 `hf-masked`。它不报截断，只是不再把 11–12 kHz 截断加嘶声错报成 `ok`。
- 新增步骤 9（不依赖停顿的极端缺高频判据，只在朗读步生效，接通步不用；人声带宽分析新增选项 `noPauseLacking`，默认开，接通步传关，关闭时结论、`lackingFromHz` 与色调都和没有这条判据时一样）：本要报 `unknown` 且原因是 `no-pause`（含停顿检查不过的情形）、`low-level` 或 `few-sibilants` 时，若 5/6.3/8 kHz 与 10/12.5 kHz 两组人声段中位数相对 200–1000 Hz 峰值都不高于 −55 dB（第二组全无效时只看第一组），判 `lacking`，归因 `unknown`，`cutoffHz = 0`；`lackingFromHz` 取从 12.5 kHz 往 4 kHz 回溯连续不高于 −55 dB 的最低一段名义中心，回溯不到时取 5 kHz。色调照常计算（包括停顿检查不过的情形）。
- 步骤 3a 增加人声落差确认：截止下方（精确中心在 `cutoffHz/2 … cutoffHz/1.26`）与上方（`1.26·cutoffHz … 2.52·cutoffHz` 且有效）人声段中位数之差至少 15 dB 才判 `lacking/path`；任一侧没有段时不确认。不满足时 3a 不触发，继续走后面的步骤。频谱型降噪只把停顿高频压低时，不再被报成约 4 kHz 的通路截断。
- `lackingFromHz` 的取法：`lacking` 带截止估计（`cutoffHz > 0`，即 3a 或 3c）时取 `cutoffHz`，不再只限归因 `path`。
- 枚举 `ENUM_BANDWIDTH_UNKNOWN` 在末尾追加 `hf-masked`，已有取值的下标不变。桥协议只追加枚举取值，`BRIDGE_API_VERSION` 仍为 7；工程状态只放宽读回时 `unknownReason` 的取值范围，`abi` 仍为 1，旧版本读到 `hf-masked` 按“比自己新”整份原样写回。网页端对不认识的原因按“其他”提示，不加新文案。
- 新增读数只放进内部诊断结构，不进入结果契约、桥快照与命令行工具输出。
- `thresholds.json` 的 `voice_bandwidth` 分组新增：`path_confirm_below_div`（[2.0, 1.26]）、`path_confirm_above_mult`（[1.26, 2.52]）、`path_confirm_drop_min_db`（15）、`edge_dead_max_db`（0.5）、`edge_dead_min_db`（−0.5）、`edge_dead_min_bands`（2）、`edge_dead_start_hz`（[4000, 10000]）、`edge_alive2_min_db`（10）、`edge_alive3_min_db`（12）、`edge_mid_band_hz`（[1000, 2500]）、`edge_mid_snr_min_db`（30）、`edge_cross_frac`（0.5）、`ok_veto_min_hz`（16000）、`ok_veto_top_snr_max_db`（0.5）、`nopause_m58_band_hz`（[5000, 8000]）、`nopause_m1012_band_hz`（[10000, 12500]）、`nopause_lacking_rel_max_db`（−55），状态均为 `synthetic`。3c 的停顿门槛沿用 `pause_guard_low_level_diff_db`。
