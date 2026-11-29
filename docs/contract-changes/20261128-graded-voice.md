<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 位置步四项分三档（桥版本 3）

D/R、喷麦、齿音、口水音原来不分档：卡片无色，喷麦、齿音、口水音只有一个参考值和 `overReference`。现在四项各按两条经验值线
分成优秀、一般、较差，复用 `severity` 的 `light`、`moderate`、`heavy`。三项的 `overReference` 与 `bands` 里的三个参考值删掉了，
删除要升版本，`BRIDGE_API_VERSION` 从 2 升到 3。

## 字段与色调

| 位置 | 版本 2 | 版本 3 |
|---|---|---|
| `RESULT_DIRECT_RATIO` | `drDb`、`lowerBoundOnly` | 追加 `severity`（`ENUM_SEVERITY`）、`graded`：只有下限、且下限低于优秀的线时为 `false`，这时 `severity` 不是判定 |
| `RESULT_PLOSIVE` 末尾 | `overReference` | 换成 `eventsOverModerate`、`eventsOverHeavy`：几遍字表里超过一般、较差那条线的音节数 |
| `RESULT_SIBILANCE` 末尾 | `overReference` | 换成 `graded`：高频项关闭或 `vowelEvents` 为 0 时为 `false` |
| `RESULT_CLICK` 末尾 | `overReference` | 删掉 |
| `SNAPSHOT_BANDS` 末尾 | `plosiveReferenceDb`、`sibilanceReferenceDb`、`clickReferencePerMin` | 换成八条线和一个个数：`drModerateBelowDb`、`drHeavyBelowDb`、`plosiveModerateAboveDb`、`plosiveHeavyAboveDb`、`plosiveHeavyMinEvents`、`sibilanceModerateAboveDb`、`sibilanceHeavyAboveDb`、`clickModeratePerMin`、`clickHeavyPerMin` |
| 四项的 `tone` | 恒为 `none` | 优秀 `green`、一般 `amber`、较差 `red`；`graded` 为 `false` 或要再测时 `none` |
| `advice.plosive`、`advice.sibilance`、`advice.click` | 超过参考值时给 | 较差时给（齿音还要 `graded`）；`drink-water` 是上一次位置步（可信）也较差、这次仍较差 |

C++ 一侧：`Results.h` 的 `DirectRatioVerdict` 加 `severity` 与 `graded`，`PlosiveVerdict` 加两个计数，`SibilanceVerdict` 加 `graded`，
三项的 `overReference` 删掉；四项的色调都由 `toneOf` 给，原来 Session 里把三项改成无色的那一层（`src/session/Grading.h`）删掉了。
`src/plugin/BridgeApi.h` 与 `web/shared/bridge-api.js` 同一提交改，`bridge_parity_test` 逐项对拍。命令行工具 `miciri-analyze` 的输出跟着改。
measures 没有变，DSP golden 不动。

## 线（`thresholds.json`，全部 `pending`）

| 项 | 优秀 | 一般 | 较差 | 键 |
|---|---|---|---|---|
| D/R（越高越好） | ≥ +12 dB | +5 到 +12 dB | < +5 dB | `direct_ratio.moderate_below_db`、`heavy_below_db`（新增） |
| 喷麦（最重的一下） | ≤ 9 dB | 9 到 15 dB，或只有一下超过 15 dB | 至少两下超过 15 dB | `plosive.moderate_above_db`（原 `reference_max_db`）、`heavy_above_db`、`heavy_min_events`（都是新增） |
| 齿音（6–12 kHz 对元音） | ≤ −3 dB | −3 到 +2 dB | > +2 dB | `sibilance.moderate_above_db`（原 `reference_max_db`）、`heavy_above_db` |
| 口水音（每分钟） | ≤ 45 次 | 45 到 75 次 | > 75 次 | `click.moderate_per_min`、`heavy_per_min`（75 原为 `reference_max_per_min`） |

正好落在线上的算好的那一档。都是经验值，不是标准，也没有验证为质量界线；每一项的依据写在它的 `source` 里，
`docs/ALGORITHMS.md` 有汇总。`plosive.reference_max_db`、`sibilance.reference_max_db`、`click.reference_max_per_min` 删掉了。

## 口水音对说话时长的敏感度

每分钟次数按两张字表加自然念的总时长折算。自然念满 30 s（`session.natural_read_s`）时，把同一批实录（2 位说话人，2026-11）
按字表各约 20 s、各约 10 s 和只算自然念三种材料重算，单位是次/分：

| 读法 | 字表各约 20 s | 字表各约 10 s | 只算自然念 |
|---|---|---|---|
| 说话人一，约 15 cm | 62 | 66 | 70 |
| 说话人一，5 cm | 80 | 78 | 72 |
| 说话人一，60 cm | 32 | 32 | 36 |
| 说话人二，约 15 cm | 34 | 36 | 42 |
| 说话人二，5 cm | 26 | 28 | 30 |
| 说话人二，60 cm | 17 | 19 | 22 |
| 说话人一，刻意咂嘴 | 134 | 152 | 186 |
| 说话人二，刻意咂嘴 | 44 | 52 | 64 |

字表念得短时读数往这个人自然念的速率靠，约 15 cm 处两位说话人都不变档；刻意咂嘴的一位到不了较差，另一位远超。
检出里仍有送气音（t、k）的误报，所以口水音的档位只是粗提示。

## 界面

- 卡上的词是优秀、一般、较差，按 `severity` 写，颜色用 `tone`，界面不按数值自己分档；`graded` 为 `false` 写“未分档”，要再测写“无法判断”。
- 三档的线只写在详情里，数值取自 `bands`。较差时卡上有提示：喷麦、齿音、口水音来自 `advice`，D/R 没有建议键，界面给固定的“靠近一点”。
- 喷麦较差要至少两下超过较差的线（`plosive.heavy_min_events` = 2，待标定；维护者决定，是产品取舍，不是由实录得出）：只有一下超过算一般，防偶然一下误判；
  优秀与一般的界不变。原生按这条分档，建议键也只在较差时给。
- 喷麦卡写“取最重的一下”，下面一行写“几/几个字超过较差线”（有字超过较差线时，包括只有一下的一般卡），否则写超过一般线的；
  详情另写“几个字里几下超过多少 dB”，同一个口径；详情里三档的线那句写明“较差要至少 2 下超过”。
- 详情里三档的线和“线是经验值，不是标准”写在同一句，不再在最后重复一句。
- 距离卡的三项读数写明读的是什么：喷麦是“最重的一下”，齿音是“6–12 kHz 电平”（有一次关了高频项时是“3–6 kHz 电平”）。
  齿音的前后对比用同一增益下的电平，不用对元音的比值（离话筒越近元音涨得比齿音多，挪远后比值反而可能变大），齿音详情里写明这一点。
- 报告顶部：四项都不进 `fixes`。`fixes` 为空、四步都有结果、四项里有当前、可信、较差的卡时，不写“可以开始录音了”，
  改成琥珀的“现在的结论”：增益、安静和房间合格，位置有几项较差；动作只列较差的卡上提示的短句（按卡的顺序，最多三条），主按钮重测位置；方向检查不放进这里，提示留在方向卡的小按钮上。
  还有步骤没测时，灰色那句不说“已测的几项没有要改的”。都是一般时仍是“可以开始录音了”。

## 兼容性

- 界面要按版本 3 的名表改；忽略不认识的字段与枚举值的规则不变。缺 `bands`（旧的原生端）时界面不写线。
- 插件 state 不含这些项，不受影响；“上次 → 现在”仍只在内存里。

contract-neutral 不适用：这是契约变更，故附本文件。
