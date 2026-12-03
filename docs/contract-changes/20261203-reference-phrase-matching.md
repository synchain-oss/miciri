<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 参考句活跃帧与跨采样率对照

- `PhraseTake` 追加逐帧 `active` 和 `f0Semitones`。前者供裁剪、对齐和差值统计使用，后者供基频配对使用。缺测的安静段频带和基频用 NaN。
- `PhraseAlignment` 追加 `match`，区分干净活跃点数不足、对齐失败或超限、成功匹配。点数不足对应测不出，对齐失败或超限对应拒绝。
- 跨采样率对齐以较低频带上限建立公共 mel 网格，谱比只积分共同频率范围。增益提示要求安静段和朗读电平同向，可测谱比才参与限值检查。
  详见 [算法说明](../ALGORITHMS.md#参考句对照)。
