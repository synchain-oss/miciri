<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声高频结果的界面

- 连接页使用 `connect.bandwidth` 显示最近一轮测试句的结论或测不出的理由。未识别的理由回退到通用文案。
- 报告、电平卡和详情使用 `results.bandwidth`。安静步用 `quietBandwidth` 显示底噪断崖，位置步显示来自当次朗读的有效人声结论。
- 人声结果和没有选中结论的 `unknown` 的 `levelDb` 各带改为 −300 dBFS（原来是 0），与“无读数的带”的约定一致；字段不变。
- 沿用桥版本 5 与现有带宽块尾。工程仍只保存测量结果。
