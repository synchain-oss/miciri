<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 参考句对照界面

contract-neutral: 界面沿用现有桥版本、导航、参考句命令与快照字段。单遍对照收到本轮首个结果后发出
`stopPhraseLoop`，通过 `loopSeq` 区分新旧结果。页面按桥给出的差值与容差画指针，结论沿用原生判定。

建参考超出存储上限和干净声音不够都收到 `insufficient-points`，界面在同一句提示里说明两种可能。
预览的过期表与原生 `staleOnChange` 对齐。
