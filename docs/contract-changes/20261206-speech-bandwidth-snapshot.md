<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 距离步朗读的带宽快照

- 快照根在 `quietBandwidth` 后追加 `speechBandwidth`，提供最近一次距离步朗读的人声分析，形状同 `RESULT_BANDWIDTH` 加公共字段。没有测量时为 `null`，低频过期时清为缺测。
- 距离页的高频、低频与频谱图都取自本步的同一遍录音，避免将例句的曲线和高频截止画到距离页。报告与电平卡继续读取合成的 `results.bandwidth`。
- 高频过期而低频结论有效时，频谱图继续画低频色带与截止虚线，并隐藏过期录音的人声和底噪曲线。
- 桥契约只在根键表末尾追加字段，桥版本仍为 7。
