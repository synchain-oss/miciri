<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 人声高频带宽

阈值契约追加 `voice_bandwidth` 组，供独立的人声高频分析使用。阈值来自公开朗读语料仿真，通过合成信号测试，待实录复核。

命令行追加 `voice-bandwidth` 模式，按整个文件分析，先对所有声道取平均。JSON 在 `voiceBandwidth` 下给出
`measures` 和 `verdict`，缺测数值写成 `null`。插件的结果、桥和工程状态沿用原有契约。
