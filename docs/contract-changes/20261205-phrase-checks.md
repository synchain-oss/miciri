<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 录音页的可选确认项（桥版本 7）

维护者确定七个可选项和两套预设。说话默认勾选音量、远近、低频、高频、音色和音高，唱歌勾选远近和高频。语速可手动勾选，房间量保留为详细读数。唱歌时待实录标定。

- 桥版本 6 → 7，新增 `setPhraseChecks`，`phrase` 快照追加 `checks`。空勾选回 `bad-arg`，采集中回 `busy`。
- `results.phrase` 追加 `f0LimitSemitones`、`rateLimitLog2`、`distanceLevelLimitDb`、`distanceLowSupportDb`、`checkStatuses`。逐项状态与确认项按契约名表排列。重判用原遍读数，保留过期标记。
- 状态 ABI 保持 1，`SESS` 块尾追加确认项位掩码，旧工程默认说话；`RSLT` 区段 14 块尾追加音高、语速容差及逐项状态。旧结果读回时从参考补算缺少的容差。参考特征布局沿用原版。
- 启用 `phrase.f0_limit_min_semitones`，新增 `phrase.rate_limit_min_log2`（0.25，待标定），删除 `phrase.distance_high_support_db`。远近以电平差和同向低频变化为据。
