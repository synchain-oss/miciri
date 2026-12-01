<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 指向排到连接后面，并加电平保护（桥版本不变）

指向（方向）这一步原来排在距离后面，是流程的最后一步。它比的是四个方向之间的相对电平，增益没调好（削波了，或者太小）时，
差就不是话筒本身的了。现在它排在连接后面、增益前面（连接、指向、增益、底噪、房混、距离、报告），仍然可选、可以跳过；
排在增益前面之后，这一步自己要先看录音电平合不合用，不合用就不比。

## 流程顺序不是契约

可见的顺序只在页面的步骤表里（`web/app/flow/flow-core.js` 的 `STEP_IDS`）。`ENUM_STEP_ID`、`ENUM_NAV_PAGE`、
`StepId` 的序号、插件 state 里每步一块的顺序都**不动**：存在工程里的是步骤名与页面名，不是流程里的位置，
所以改顺序之前存的工程照常读回，重开窗口也回到存的那一页（`state_test` 按名字存、按名字读，含 `direction`）。

## 改了什么

| 追加 | 内容 |
|---|---|
| `ENUM_RETEST_REASON` 末尾 | `too-quiet`：声音太小，这一项没法比（用在指向的“无法得出结论”上）。`RetestReason` 的 X 宏表末尾追加 `TooQuiet`，界面的镜像数组同步追加 |
| `thresholds.json` 的 `direction` 组 | `quiet_percentile`、`guard_min_level_dbfs`、`guard_min_over_quiet_db`、`guard_quiet_check_below_dbfs`，四项都是起始值，状态 `pending`；生成的 `thr::direction::*` 与 `docs/ALGORITHMS.md` 的表随之更新 |

没有新增桥函数、快照字段、事件，也没有改任何已有字段的含义；`BRIDGE_API_VERSION` 不变。

## 规则

指向的判断在会话级做（`core::decideDirection` 取四遍与确认的那一对），在比较之前先过电平保护，任一条成立就不比较：

1. **削波了。** 四遍里任何一遍，或确认的那一对里任何一遍，按增益步同样的口径判成太响（削波，或真峰值高过 `gain.tp_too_loud_above_dbfs`），
   结果是 `kind = uncertain`，`confidence` 是 `retest` 加 `clipped`。优先于下一条。
2. **声音太小。** 朝向正面（当前方向）的那一遍，活跃帧电平中位数低于 `direction.guard_min_level_dbfs`，或者比这一遍自己的安静
   （帧电平的 `direction.quiet_percentile` 百分位）高出不到 `direction.guard_min_over_quiet_db`，说话和这一遍的底噪分不开；
   后一条只在正面这一遍的电平低于 `direction.guard_quiet_check_below_dbfs` 时才用：一口气连续朗读、没有停顿时，“安静”会落在说话上，
   够响的一遍不能因此被说成太小、被建议调大增益。结果是
   `kind = uncertain`，`confidence` 是 `retest` 加 `too-quiet`。只看正面这一遍，另外三遍轻不算问题（背面本来就该轻）。

保护触发时不追加确认；结果仍按“指向已经测过”算，不会再被当成没测，“没测指向”仍不进“最该改”。
卡片、结果页、报告和详情都把原因写出来（`clipped` 写“削波了”，`too-quiet` 写“声音太小”）；结果页给“去增益”和“重测指向”。

## 为什么不升版本

只有枚举末尾追加一个取值，没有别的形状变化，按 `docs/contracts/BRIDGE.md` 与 `STATE.md` 的规则这是追加：
只认旧枚举表的界面把它当不认识的原因，仍显示“无法得出结论”；旧版本读到存了 `too-quiet` 的工程，按比自己新处理、原样写回，不丢结果。
