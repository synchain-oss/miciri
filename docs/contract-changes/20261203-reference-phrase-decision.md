<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 参考句一致性与原因提示

- `phrase` 更新容差下限与倍率，增加安静段可靠性和距离方向所需的谱比条件。起始值来自合成信号与几条真实话筒链路的验证，状态为 `pending`。
- `PhraseTake` 追加 `silenceEffectiveSec` 和 `silenceIqrDb`。安静段差值通过 `silenceReliable` 标明来源是否均可靠，照常提供数值。
- 总判使用电平、安静段和三个谱比。基频、房间量和语速只报告差值，对应容差为 NaN。安静段不可靠时省略增益与距离提示。
