<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 参考句对照去掉前置安静段并接入大字画面（桥版本升至 6，状态 ABI 保持 1）

参考句对照（“录音”页）去掉每遍前 3 秒安静段，点开始后直接进入朗读，并在建参考与对照期间切换为和其他步骤一致的大字画面。
因为不再采集前置安静段，增益变化判定与底噪差对比一并移除，改为在界面上明确提示保持一致且不要动增益旋钮。

## 桥与结果变更（`BRIDGE_API_VERSION` 5 → 6）

本次变更删除了旧阶段与旧读数字段，按契约规则递增 `BRIDGE_API_VERSION`：

| 表 / 位置 | 变更 | 说明 |
|---|---|---|
| `ENUM_STEP_PHASE` | 删除 `phrase-silence` | 每遍参考句只发 `phrase-speech`，开头丢掉 `phrase.silence_drop_s`（0.3 s）避开点击声 |
| `RESULT_PHRASE` | 删除 `gainDb`、`silenceDeltaDb`、`silenceLimitDb`、`silenceReliable` | 不再计算安静段底噪差、安静段可靠性与增益差；其余 15 个字段顺序不变 |
| `ENUM_PHRASE_HINT` | 保留 `gain-changed` 占位，不再产出 | 运行时只产出 `none`、`closer`、`farther`；保留枚举值以维持已存工程 `RSLT` 区段 14 的二进制下标兼容 |

- 远近提示（`closer`、`farther`）不再依赖安静段可靠性或底噪差，保留其余条件：电平差达到容差与 `phrase.distance_level_min_db` 的较大值，且低频比或高频比沿同方向超过支撑阈值（只改增益不会改变高低频平衡，因此低频、高频护栏能挡住把改增益误判成远近）。
- 对照循环的过期判定改为在每遍 `phrase-speech` 开始收音时记录起始帧号，保持“按每遍开始收音的位置判过期”的语义。
- 不新增原生桥命令；大字画面复用现有 `endPhase`、`cancelStep`、`stopPhraseLoop`。

## 阈值变更（`thresholds.json`）

- 删除不再使用的 6 个 `phrase.*` 键：`silence_s`、`activity_over_silence_db`、`silence_limit_min_db`、`gain_agreement_db`、`silence_min_effective_s`、`silence_max_iqr_db`。
- 更新 `phrase.silence_drop_s`、`phrase.speech_min_s`、`phrase.speech_vad_floor_dbfs` 的说明：开头 0.3 s 改在朗读段开头丢弃；无安静段时活跃帧与有声帧都以 `speech_vad_floor_dbfs` 作为绝对下限。
- 新增 3 个 `phrase.*` 键，均待标定：
  - `activity_noise_percentile`（5）与 `activity_over_noise_db`（12 dB）：第 95 与第 5 百分位相差至少 12 dB 时，分析的活跃帧阈值另取“第 5 百分位 + 12 dB”（相差不到 24 dB 时取正中），停顿里高于绝对下限的底噪不算活跃；相差不够时，有基频的帧不足 `min_clean_points` 按点数不足处理，纯底噪建不成参考。
  - `speech_vad_over_floor_db`（12 dB）：会话的有声门限按本次运行最安静一窗往上 12 dB（与最响一窗相差不到 24 dB 时取正中，相差不到 12 dB 时不算有声），门限变了重判这一遍已收的窗。底噪偏高时仍能在说完后自动结束，纯底噪加一声短促声响不会提前结束。

## 工程状态兼容（`abi` 保持 1）

- `PHRF` 块 v1 二进制布局不变：`PhraseTake` 保留 `silenceLevelDb`、`silenceEffectiveSec`、`silenceIqrDb` 默认值（NaN / 0），旧工程保存的参考可照常读入与对照。
- `RSLT` 区段 14 二进制布局不变：已停用的 4 个槽位（`silenceReliable`、`gainDb`、`silenceDeltaDb`、`silenceLimitDb`）写入默认值、读回丢弃；旧工程中若存有 `PhraseHint::GainChanged`，读回后归一为 `PhraseHint::None`。
