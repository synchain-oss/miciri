<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 录音链路高频截止

安静步量底噪谱上的高频断崖，位置步可用朗读补报。分析在步骤收尾的工作线程上执行。

| 契约 | 追加 |
|---|---|
| Result | `AllResults` 末尾加 `bandwidth`。安静步给 `ok`、`cutoff` 或 `unknown`，给不出结论时允许朗读补报。跟底噪按同一规则过期 |
| Bridge | `RESULT_SECTIONS` 末尾加 `bandwidth`，并加字段表与状态、来源枚举表。提供截止 Hz、余量 dB 和固定 26 带电平 |
| State | `RSLT` 追加区段 13，存当前与上次结果。旧工程无此区段时读成空。旧插件可原样带回不认识的块 |
| Thresholds | 追加 `bandwidth` 组，依据为合成信号与几条真实话筒链路的验证，状态为 `pending` |

桥版本保留 4，工程格式 ABI 保留 1。字段排序、读数语义和过期规则见 [桥契约](../contracts/BRIDGE.md)、
[结果契约](../contracts/RESULT.md) 与 [工程状态契约](../contracts/STATE.md)。
