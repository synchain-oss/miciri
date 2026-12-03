<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 参考句对照接入会话、桥与工程保存（桥版本与状态 ABI 不变）

核心分析（`analysePhraseTake`、`alignPhrase`、`checkPhrase`）已落地。本次变更将其接入原生会话、桥快照、命令与工程状态，
作为独立页面运行，不进六步流程，不改变步骤条与报告“全部测完”的判定。

## 桥与结果变更（`BRIDGE_API_VERSION` 保持 4）

所有改动均为末尾追加，不改名、不删除、不调换已有字段与枚举顺序：

| 表 / 位置 | 追加内容 |
|---|---|
| `BRIDGE_FUNCTIONS` | `startPhraseRef`、`startPhraseCheck`、`stopPhraseLoop`、`deletePhraseRef` |
| `BRIDGE_REASONS` | `no-reference`（尚未建好参考时调 `startPhraseCheck`） |
| `SNAPSHOT_ROOT` | `phrase`（`SNAPSHOT_PHRASE`：`mode`、`status`、`invalidReason`、`hasReference`、`refCreatedAtMs`、`refSampleRate`、`refError`、`takeIndex`、`loopSeq`） |
| `RESULT_SECTIONS` | `phrase`（`RESULT_PHRASE`：`state`、`unknownReason`、`hint`、`gainDb`、`levelDeltaDb`、`silenceDeltaDb`、`lowDeltaDb`、`highDeltaDb`、`alphaDeltaDb`、`f0DeltaSemitones`、`roomDeltaDb`、`rate`、`levelLimitDb`、`silenceLimitDb`、`lowLimitDb`、`highLimitDb`、`alphaLimitDb`、`silenceReliable`、`takeIndex`，加 `RESULT_COMMON`；缺测数值写 `null`） |
| `ENUM_NAV_PAGE` | `phrase`（不允许 `retest: true`） |
| `ENUM_STEP_PHASE` | `phrase-silence`、`phrase-speech` |
| 新枚举表 | `ENUM_PHRASE_STATE`、`ENUM_PHRASE_HINT`、`ENUM_PHRASE_UNKNOWN_REASON`、`ENUM_PHRASE_MODE`、`ENUM_PHRASE_REF_ERROR` |
| `ENUM_PHRASE_REF_ERROR` | `changed-during`（本次建参考期间报过改动，保留原有参考） |

## 工程状态变更（`abi` 保持 1）

- 新增可选块 `PHRF`（0 或 1 块）：保存两遍参考句特征与元数据（块版本 `u8`、`createdAtMs`、`sampleRate`、两遍 `PhraseTake`）。
  逐帧对数梅尔频带、帧电平与帧基频按 0.01 dB / 0.01 半音量成 `i16`（`-32768` 为 NaN），`active`/`voiced`/`clipped` 打包进 `u8` 标志位；
  设硬上限（每遍帧数 ≤ 2048、频带数 ≤ 64 且等于 `kPhraseBands`、词尾数 ≤ 256），读取时先核长度与剩余字节数再分配；
  版本高于 1 或重复出现的 `PHRF` 按未知块原样保留写回（不覆盖前一个）；版本为 0 或坏数据当作没有参考，不崩、也不影响其余块恢复。
- `RSLT` 追加区段 14（`Section::Phrase`），保存最近一次对照结果（14 项可能缺测的浮点量用 `u16` 存在位掩码编码，读回还原为 NaN）。
- 建参考成功时清掉旧的 `results.phrase`；删除参考时一并清掉 `PHRF` 与 `results.phrase`。

## 对已有行为的影响

- `ENUM_STEP_ID` 保持 6 步不变，步骤条、报告“全部测完”和 `restored` 标志不受参考句对照影响。
- 旧版本打开包含 `PHRF` 与 `RSLT` 区段 14 的工程时，按未知块/未知区段原样保留写回；打开停在 `phrase` 页的工程时，页面回退到接通页。
- 调增益、挪位置或换房间会让对照结果过期。循环中每遍发布后重新累计改动，取消时按整个运行期间报过的改动标记恢复的旧结果。
- 隐私说明（`docs/PRIVACY.md`、`docs/PRIVACY.zh-CN.md`）同步更新。参考句特征不是音频，不能原样还原录音；但它按每 10 毫秒记下了大致的频谱和音高，用专门的工具有可能合成出听感相近的声音。删除参考或删除工程即清除。
