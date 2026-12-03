<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 参考句对照的缺测项

- 参考互比缺测时，容差为 NaN。有限差值和有限容差才能参与总判，任一可测项超限即为不一致。
- `PhraseCheck` 追加 `unknownReason`。干净点数不足为 `InsufficientPoints`，没有可测项超限但朗读电平或谱比缺测为 `MissingMeasures`。其余判定为 `None`。
- 安静段缺测时标为不可靠，其余读数继续参与总判。`PhraseTake` 的安静段特征为 K 加权电平、有效时长和四分位距。
