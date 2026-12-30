<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 算法与阈值

本文说明 Miciri 的每一项读数怎么得出来，判定用到哪些阈值，哪些阈值有实录依据、哪些还只是起始值，以及现有样本的局限。
契约在 `docs/contracts/`（`RESULT.md`、`THRESHOLDS.md`、`BRIDGE.md`），阈值的数据在仓根 `thresholds.json`；
本文末尾的阈值表由它生成，不要手改（`node scripts/gen-algorithms.mjs` 重新生成，检查 `algorithms-doc` 核对）。

## 先看这几条

- **只分析，不改声音。** 音频逐位直通，分析在副本上、工作线程里做。`src/core/` 不依赖 JUCE，全是纯函数，double 精度。
- **连续量与档位分开。** 每项结果的 `measures` 是连续量（dB、Hz、秒、次数、比值），DSP 的 golden 只锁它；档位 `verdict` 由连续量加阈值得出，改阈值只动档位。
- **每项结果带置信度。** `trusted` 或 `retest`（并给原因）。要再测的结果没有结论：卡片无色，也不进“最该改”。
- **位置四项分三档，线是经验值。** D/R、喷麦、齿音、口水音各按两条线分成优秀、一般、较差，较差时在自己的卡上给一条提示。
  这几条线是经验值，不是标准，也没有验证为质量界线。四项都不进“最该改”，但报告顶部的结论不和它们矛盾：有较差时不写“可以开始录音了”。
- **阈值只放 `thresholds.json`。** 代码里不写魔法数；每一项写明状态、依据和日期。

## 阈值的依据，与样本的局限

### 三种状态

| 状态                     | 含义                                                                         |
| ------------------------ | ---------------------------------------------------------------------------- |
| 合成验证（`synthetic`）  | 在合成信号上核对过。它说明算法的实现对不对，不说明这个数在真实录音上合不合适 |
| 待标定（`pending`）      | 规格或工程里的起始值，或者还没有值（`null`）。等实录标定                     |
| 实录标定（`calibrated`） | 在实录上核对过。`source` 写依据，也写还缺哪一侧的录音                        |

合成验证不等于实录标定：所有合成验证的值还要在实录上复核。表里每一项的“依据”列写了它是什么口径，实录标定的项还写了还缺什么。

实录标定也不表示两侧都有录音。例如啸叫的频率上限（`whistle_max_hz`）与电平下限（`whistle_min_dbfs`），现在只被安静录音里的假窄峰（会误报的转换器与时钟音）约束，
还没有真啸叫的录音；电流声的“轻微”界线同样缺响的电流声一侧。读阈值表时以每一项“依据”里写的“还缺”为准。

### 现有的实录样本

目前的实录标定来自 2026 年 11 月的一批录音：**3 间房、2 位说话人、2 支话筒**。能从它得出什么、不能得出什么：

- **房间。** 三间房里有两间的 T20 都约 0.29 s（落在“正常”档），另一间约 0.58 s（“偏混”档）；没有很干的房间，也没有很大的空间。
  T20 的测量在这些房间上达标，但干、正常、偏混、很混四档的档界都没有实录依据，仍是规格起始值。
- **说话人与话筒。** 两位说话人各用一支话筒，说话人和话筒是一一绑定的，分不开“人的差别”和“话筒的差别”。
  没有同一个人用两支话筒的对照，也没有第三位说话人来检验一个阈值是不是只适合其中一位。
- **D/R。** 随距离单调，但 T20 与 D/R 合起来的决策表在这批样本上只判对 10 个里的 6 个，所以 D/R 不参与房间的判断。
  它自己按两条经验值线分三档，读数也用于重测位置之后的前后对比。
- **喷麦。** 同一个阈值只在一位说话人身上能分开近与远，所以喷麦的档位不作距离证据，只把读数用于前后对比。
- **齿音。** 绝对电平随挪远的方向一致，偏轴 15° 只差 1 到 2 dB，所以没有“偏轴再测、比一比”这一步，前后对比只用固定增益下的绝对电平；
  对元音的比值随距离的方向不稳（近讲效应，挪远后反而可能变大），只作参考。
- **三档的线。** 都是经验值，不是标准，也没有验证为质量界线；落在较差不等于录不了，落在优秀也不保证没有问题。
  正好落在线上的算好的那一档。各自的依据（阈值表里每一项的“依据”写得更全）：

    | 项                      | 优秀     | 一般                             | 较差               | 依据                                                                                                                                           |
    | ----------------------- | -------- | -------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
    | D/R（越高越好）         | ≥ +12 dB | +5 到 +12 dB                     | < +5 dB            | 规格起始值。唱歌位置（约 15 cm）的读数为 +9.4 到 +19.5 dB；只有一间很混的房间在 60 cm 与 1.5 m 处低于 +5 dB                                    |
    | 喷麦（最重的一下）      | ≤ 9 dB   | 9 到 15 dB，或只有一下超过 15 dB | 至少两下超过 15 dB | 9 dB 原为参考值：两位说话人在 5 cm 处每遍字表的最大值都超过它，60 cm 处都低于它。约 15 cm 处一位三遍里最重的一下为 17.3 dB、另两遍约 5 到 6 dB |
    | 齿音（6–12 kHz 对元音） | ≤ −3 dB  | −3 到 +2 dB                      | > +2 dB            | −3 dB 是常见做法的默认，唱歌位置的中位比值为 −6.0 与 −8.4 dB；一般档宽 5 dB，约为同一个人同一天读数标准差的 2 倍                               |
    | 口水音（每分钟）        | ≤ 45 次  | 45 到 75 次                      | > 75 次            | 约 15 cm 处两位说话人的自然读数为 34 与 62 次；一位刻意咂嘴为 134 次，另一位刻意咂嘴只有 44 次，到不了较差；检出里仍有送气音（t、k）的误报     |

    D/R 只有下限、且下限低于 +12 dB 时不分档（真值可能在任何一档）；齿音比不了（高频项关闭，或没有带元音参考的擦音）时不分档。
    喷麦取最重的一下，卡上写明“取最重的一下”，并写几个字里几下超过线。较差要至少两下超过较差的线（`plosive.heavy_min_events`）：
    只有一下超过时算一般，偶然喷重一下不会让结论变成较差，卡上的“1/N 个字超过较差线”说明为什么是一般。

- **口水音对说话时长敏感。** 每分钟次数按两张字表加自然念的总时长折算。自然念满 30 s 时，字表念得短（各约 10 s）比念得长（各约 20 s）
  读数高一点、往这个人自然念的速率靠，约 15 cm 处的两位说话人都不变档：

    | 读法               | 字表各约 20 s | 字表各约 10 s | 只算自然念 |
    | ------------------ | ------------- | ------------- | ---------- |
    | 说话人一，约 15 cm | 62            | 66            | 70         |
    | 说话人一，5 cm     | 80            | 78            | 72         |
    | 说话人一，60 cm    | 32            | 32            | 36         |
    | 说话人二，约 15 cm | 34            | 36            | 42         |
    | 说话人二，5 cm     | 26            | 28            | 30         |
    | 说话人二，60 cm    | 17            | 19            | 22         |
    | 说话人一，刻意咂嘴 | 134           | 152           | 186        |
    | 说话人二，刻意咂嘴 | 44            | 52            | 64         |

- **推荐距离。** 静态的常见做法（电容与 USB 约 15 cm，动圈约 5 到 10 cm），不是测量，也不是这批样本的结论。

还缺的录音包括：很干与很大的房间、更多的说话人与话筒类型、真正响的电流声与真正的啸叫。每一项缺什么，见阈值表里它自己的“依据”。

## 各项测量

### 无信号与声道检查

- **无信号。** 按 100 ms 帧看电平：没有回调（编辑器的定时器按墙钟判断，不进分析）、从一开始全零、之前有信号后来全零、
  几乎没有声音、极低且说话时电平不上升。整段同一个直流值按全零算。
  幅度不超过 `no_signal.silent_amplitude`（约 −160 dBFS）的样本当作 0：轨道上前面的插件即使旁通，也可能留下约 −200 dBFS 的残留，
  它不是 0，但不可能来自声卡。这条线低于 24 位的一格（约 −138 dBFS），声卡给的非零样本都算有声音；
  也低于噪声门、降噪在停顿里常留下的电平，说完停几秒不会被当成信号断了。
  声道检查的“一个声道全零”、设备降噪的零段、拍手里的零段、底噪跳过的零帧、录音时判断读完没有，用同一条规则。
  带宽、喷麦、齿音、口水音和参考句不用它，仍只跳过真正的数字零。
  几乎没有声音：“连接”这一步的整个观察窗里，最响一帧的平均电平低于 `no_signal.near_silence_dbfs`（−80 dBFS），起伏多大都算。
  话筒没接、幻象电源没开、增益在最低时是这样，安静的房间里没人说话也可能是这样，所以提示没有检测到信号，正文请刚才没说话的用户重测。
  按平均电平判，不按峰值：空输入的峰值比平均电平高十几 dB。每帧先减掉自己的平均值再比：有的声卡带着比底噪高得多的直流偏移。
  极低不上升的电平和起伏、立体声轨上看哪个声道有声音，也按去掉直流后的电平算。快照里的读数（最响一帧、P10、起伏）仍按原样本算。
  窗口末尾是全零、前面最响也低于这条线时按从一开始全零算，不说成信号断了。
  测量步（增益、安静、房间、位置、指向）收完至少一段后，分析的那个声道从头到尾全零或同一个直流值也按全零停测；
  低电平不停测，安静步读到 −90 dBFS 的底噪是正常结果。
  文案一律写“可能”，因为插件看不到宿主的监听与布防状态。
- **声道检查。** 只在立体声轨上做，不拦测试。20 ms 帧，每个声道的底噪取帧功率的 P5；“差”（L−R）与“和”（L+R）都和两个声道的底噪之和比。
  按这个顺序判：一个声道全零、一个声道明显更响、两个声道相位相反、两个声道相同、真立体声。分析哪个声道由界面里的选择决定，不把两个声道相加。

### 增益与削波

- 峰值取**真峰值**（过采样后取最大；96 kHz 以内 4 倍，更高 2 倍），响度按 BS.1770：K 加权，400 ms 块、100 ms 跳，绝对门限与相对门限。
- **数字削波**：连续样本达到削波阈值，并且连续至少 `max(最少样本数, 最短时长 × 采样率)`。**模拟平顶**另计：只看高出全局峰值一定比例的片段，
  平台的容差随底噪的标准差放宽（底噪来自“连接”这一步；那时停顿被噪声门关成静音就没有底噪可用，只用相对容差），样本峰值太低的声道不查。数字削波红并点亮削波灯；平顶最多到琥珀的“可能削波”。
- **档位**由真峰值与四个界（过低、偏低、偏高、过高）比出；目标峰值用来写“把输入音量调多少 dB”。

### 噪声

A 加权后 100 ms 帧功率的 P10 作底噪；A 加权 SNR（说话时的活跃电平减底噪）是唯一的分档依据，全频电平只作信息。
活跃帧是离第 95 百分位帧电平不超过 `noise.speech_within_top_db`、又比底线高 `noise.speech_over_p10_db` 以上的帧；说话电平是它们的平均功率，
有声秒数按它们的个数算。底线平时是帧电平的 P10。连着说、停顿不到一成时，P10 落在说话上，只剩最响的几帧：说话电平读高，有声秒数不够。
这时底线换成 `noise.speech_low_percentile`（P1），要三条都满足：第 95 百分位比 P10 高 `noise.speech_min_range_db` 以上，断得很短的电流声不满足；
P1 比 P10 低 `noise.speech_low_below_p10_db` 以上，每次起伏深浅一样的噪声不满足；按时间顺序，电平落下 `noise.speech_dip_db` 以上再升回这么多，
至少 `noise.speech_dip_min_count` 次，只断几下的长音不满足，段尾落下没升回的不算。忽大忽小、没有规律的噪声和音乐可能三条都满足，这时也会算成有声。
采样率高于分析上限时先整数倍抽取。

### 电流声与啸叫

Welch 谱（2 秒汉宁窗、50% 重叠）里找市电基频（50 或 60 Hz）的谐波：先由最强谐波精确估 f0，再逐个谐波查“峰比 ±5 Hz 局部中值高”
且“多数段里都在”；前 10 次谐波里至少 3 个稳定才判电流声；检出的谐波延伸到 1 kHz 以上判嗡嗡声。
最强谐波高出本底不到阈值、或电流声电平低于阈值的只标“轻微”，轻微不进“最该改”。2 kHz 到上限之间、绝对电平够高的稳定窄峰判啸叫。

### 设备处理

只作提示横幅：录音中间有没有一段数字零（幅度不超过 `no_signal.silent_amplitude` 的样本当作 0；噪声门的迹象，首尾的零不算）。
底噪低于误报下限、样本又都落在 16 bit 的量化格点上时，零段是量化的结果，不显示；处在“极低不上升”状态时也不显示。不进“最该改”。

### 房间：T20

拍手算。两项共用同一次拍手录音：逐块收样本，找拍手（只看有起音的样本，每次取剩下的最响处，抹掉它前后各半个最小间隔，
直到低于门槛：最响一下减 `clap.rel_db`、绝对下限 `clap.floor_dbfs`，有增益步的说话电平时再加“说话电平加 `clap.voice_rel_db`”，取最高的）。
说话电平这条线不随后来更响的拍手变，第一下拍手之前点鼠标、走动这类小声音过不了它；没有增益结果时只按前两条找。
房间步和位置步的轻拍边拍边给每一下判定，只往后接：已经显示的几下不收回、不改判定，计数和自动结束都按显示的这几下，
收尾汇总用的也是这几下（沿用显示时的分析，不再重算），再加上之后找到的。
每一下在 500、1k、2k、4k 四个倍频带里各自判断：带通后的能量减去拍手前的噪声，Schroeder 反向积分，衰减降到“噪声加余量”时截断，
在 −5 到 −25 dB 段线性拟合。一下一个频带有效，要同时满足峰噪比够、拟合 R² 够、没有门限；门限只作废那一下的那个频带。
每个频带去掉偏离中位数太多的几下，剩下的够多才给值，取中位数。主指标 T20 是 500 与 1k 的平均，两个频带都要有值；直达声削波不影响 T20。
档位：干、正常、偏混、很混，界在 `reverb` 组。房间建议只看这一项。

### 位置：D/R、喷麦、齿音、口水音与有效带宽

- **D/R**：1 到 4 kHz 带，直达窗内的能量比上其后到截断点的能量，两者都减去噪声；只用没削波的几下，取中位数；
  尾部高出噪声不够时这一下只算下限（真值只会更高）。按两条经验值线分三档；只有下限、且下限低于优秀的线时不分档。
- **喷麦**：按宽带起音切出音节，量起音段的低频峰值比同音节元音稳态的低频电平高多少（同音节瞬态比）。一遍字表取所有音节里最大的那个，
  不取中位数：不喷的字（t、k 开头）会把中位数稀释掉。按这个最大值分三档，另数超过两条线的音节。包络帧短于基频周期时帧功率随基频起伏，帧距取得很密，
  最大值不随分析起点变化。起音之后要跟着真的元音才算一个音节：元音稳态在 200 到 4000 Hz 的电平要比整段字表录音同频带的底噪
  高出 `vowel_over_floor_db`。字表念完碰到话筒架这类低频闷响，后面只有底噪，不算。
- **齿音**：按谱重心、平坦度与高频能量找擦音段，量 3 到 6 kHz 与 6 到 12 kHz 减去底噪后的绝对电平（dBFS），供同一增益下两次测试之间的比较。
  另给 6 到 12 kHz 对紧随其后的元音（200 到 4000 Hz）的比值，按它分三档；有效带宽不足 10 kHz 时高频项关闭，这时比不了，不分档。
  前后对比用的是绝对电平，不是这个比值：离话筒越近，元音涨得比齿音多，挪远后比值反而可能变大。
  谱帧互相重叠、帧距很密，读数不随分析起点变化。
- **有效带宽**：从起始频率起每 500 Hz 一个频点，看以它为中心 1 kHz 宽的频带，说话高出底噪 10 dB 的最高频点；
  底噪取带内帧功率的第 2 百分位（数字静音的帧不算）；连续 2 个频点不满足才停，所以一个窄谷不会让它提前停下。读数是 500 Hz 的整数倍。
  不按能量占比算：人声能量大多在低频，按占比会误关高频项。
- **口水音**：LPC 残差里超过局部尺度很多倍的尖峰；之后高频持续的（擦音）、之后低频和元音一起上来的（爆破）、高频背景本来就响的（齿音起头、送气）都不算。
  预测系数在相邻两块之间逐样本插值，局部尺度与语音电平用互相重叠的块，读数不随分析起点变化。
  按每分钟次数分三档，不作距离证据。

D/R 与齿音不分档时 `graded` 为 `false`，这时 `severity` 不是判定，卡片无色。

### 距离：第一次的弱提示与重测后的前后对比

距离由别的结果合成，不给绝对判断，也不进“最该改”。

- **第一次**只有一条弱提示 `maybe-too-far`：当前、可信的噪声档位为差，且有当前、可信的 T20。给的建议只有“靠近一点”。
- **重测位置之后**，把 D/R、喷麦、齿音的“现在减上次”各和自己的分辨力比：超过算一个方向的迹象，不超过算没有明显变化。
  方向不一致是 `conflicting`（说不准）。D/R 只知道下限的一边真值只会更高：上次是下限时“更近”说不出，这次是下限时“更远”说不出。
- **不比的情形**：两次之间调过增益或声道布局变了，齿音不比（它给的是固定增益下的绝对电平）；换过房间，三项都不比。
- 三个分辨力都是实录里同一位置的散布与能分辨的差，仍待标定（见 `distance` 组）。
- `empiricalLimitM` 是按 T20 估的经验距离上限，只供文案使用，界面不显示。

### 方向

只回答“当前方向是不是最响”，不猜话筒型号。每个方向念一段：K 加权后分帧（帧互相重叠，读数不随分析起点变化），活跃帧是落在第 95 百分位帧电平一定 dB 以内的帧，电平取活跃帧电平的中位数。
亮度（3 到 10 kHz 对 300 到 1000 Hz）只显示，不参与判断：从背面进来的主要是房间声，亮度反而可能比正面高。
四个方向最响与最轻差不到一定 dB 说“差别不大”；当前方向就是最响的说“最响”；别的方向比当前响一定 dB 以上时重测那一对，两次都成立才说“可能放反”。没测方向不算问题。

方向排在增益前面，所以比较之前先过电平保护，任一条成立就不比、直接出“无法得出结论”（置信度重测）：任何一遍削波或真峰值过高（与增益步同一口径），原因是 `clipped`；正面那一遍的电平低于 `guard_min_level_dbfs`，或高出它自己的安静（帧电平的 `quiet_percentile` 百分位）不到 `guard_min_over_quiet_db`，原因是 `too-quiet`；后一条只在正面这一遍低于 `guard_quiet_check_below_dbfs` 时才用（连续朗读没有停顿时，这一遍自己的“安静”会落在说话上）。削波优先。四个阈值都是起始值，待实录标定。

### “最该改”的排序

无信号与数字削波固定在前；其余候选（方向、房间、电流声、增益、宽带噪声）按 影响 × 置信度 ÷ 修改代价 排序，低置信不进候选，过期的结果也不进。
影响与代价的数在 `priority` 组。距离与喷麦不在候选里。

### 录音链路的高频截止

- 安静步用 4096 点 Hann 窗、50% 重叠，在 1 kHz 至约奈奎斯特频率的 98.5% 建 1/12 倍频程网格。
  频带边缘按覆盖比例分摊频点功率，每带平均最安静的 50% 帧。全零帧跳过，少于 5 帧返回 `unknown`。
- 每个候选边界两侧各留一个保护带，再各取三带的中位数，安静步的阶跃需至少 8 dB。保护带上方至少 90% 的频带
  还要比边界下方中位数低至少 6 dB。取最先满足的边界，在频率对数轴上插值到下方中位数减 6 dB 处。
  如果到上方地板的落差不足 12 dB，则取落差的一半。这个判据针对高端持续下降，低切不会触发。
- 截止估计至多 17 kHz 才给 `cutoff`。其余情况看 6 kHz 至 min(18 kHz, 0.9 × 奈奎斯特频率) 内各带
  超出 16 位 TPDF 量化地板的 dB 中位数。地板按每带宽度占半采样率的比例折算，中位数达到 10 dB 为 `ok`，否则为 `unknown`。
- 安静步只用断崖辅助带宽结论。连接步的例句与位置步的字表及自然朗读用[人声高频带宽](#人声高频带宽)判定。
  选取规则与读数见[结果契约](contracts/RESULT.md)。阈值在 `bandwidth` 组。

### 参考句对照

- 每遍直接进入朗读段，开头丢掉 `phrase.silence_drop_s`（0.3 s）避开点击声，不再采集前置 3 秒安静段。朗读按 25 ms 汉宁窗、约 10 ms 帧移取 24 个 mel 带，另取 K 加权帧电平和自相关基频。
  活跃帧阈值先取未削波帧电平第 95 百分位减 30 dB 与绝对下限 `phrase.speech_vad_floor_dbfs`（−65 dBFS）的较大者。第 95 与第 5 百分位相差至少 `phrase.activity_over_noise_db`（12 dB）时，算作看得出底噪，阈值再与“第 5 百分位加 12 dB（相差不到 24 dB 时取两者正中）”取大，停顿里高于绝对下限的底噪不算活跃。看不出底噪时（一直在响的声音或只有底噪），有基频的帧不足 `phrase.min_clean_points` 就按点数不足处理，纯底噪建不成参考。数字静音的帧（宿主送零、上游噪声门）不参与这些百分位。裁剪以首尾未削波的活跃帧为界，中间停顿保留。
  会话按 25 ms 一窗判断有声。最响与最安静一窗相差不到 `phrase.speech_vad_over_floor_db`（12 dB）时什么都不算有声；相差够了，门限取最安静一窗往上 12 dB，相差不到 24 dB 时取两者正中；都以 `phrase.speech_vad_floor_dbfs` 托底。门限一变就把这一遍已收的窗整体重判。数字静音的窗不更新最安静一窗，按安静窗计入；这一遍出现过数字静音窗、而非零的窗之间相差不到 12 dB 时（停顿多半是上游噪声门给的零），门限取最响一窗往下 24 dB。连续有声满 `speech_vad_min_voice_s` 之后、安静满 `speech_end_silence_s` 才自动结束，所以底噪偏高、一开口就说话、信噪比只有约 20 dB 时都能正常结束，纯底噪加一声清嗓不会提前结束。
  基频用窗函数 sinc 抽取后的信号，分析窗两侧各扩 10 ms，同一扩展窗内的削波会排除该帧。
- 对齐使用减去帧均值后的谱形，首尾固定，允许 1:1、1:2、2:1 步，按相对进度限制搜索。代价按路径权重总和归一。
  电平和谱形差在两边均活跃且未削波的配对上取中位数，擦音等无基频帧也参与。
  两遍频带上限不同时，谱形按覆盖比例将功率重分配到较低上限的 mel 网格。低频、高频和 alpha 比在共同范围内合成功率，
  分子或分母的频带完全越界时记为缺测。基频只在两边都有基频的干净配对上各取中位数再相减。语速用对齐路径上的参考时长除以对照时长，大于 1 表示对照更快。
- 房间量取每个词尾后 50–150 ms 和词尾前 100 ms 的 K 能量比。词尾由活跃转安静的边界估计，前窗要有足够活跃帧，后窗须持续安静。
  分段时先记下词尾能量比，再裁剪首尾。沿对齐路径互为最近的词尾配成对，取差值的中位数，没有可配词尾时此项缺测。
- 对照分别与两遍参考比较，各项差值取平均，任一差值缺测则该项缺测。对齐点数不足时测不出，点数足够但代价超限时拒绝。
  两遍都有足够的干净活跃帧却无法生成路径时也拒绝。
- 音量、低频、高频、音色（alpha）、音高和语速的容差取两遍参考互比的绝对差乘 `phrase.variation_factor` 与对应下限的较大值。
  音高以半音计。语速显示参考时长除以对照时长的百分比，判定用 `|log2(rate)|`。参考互比缺测时，该项容差也缺测。
  房间的词尾能量比只进详细读数。
- 远近检查需要电平差的绝对值达到电平容差与 `phrase.distance_level_min_db` 的较大值，且低频比沿电平变化方向超过 `phrase.distance_low_support_db`。
  同时满足时远近不通过，正电平差提示近了，负电平差提示远了。它使用指向性话筒的近讲效应，即使音量未选也使用电平差。全指向话筒的远近判断待验证。
- 勾选的每项分别给出通过、不通过或测不出。有一项不通过即不一致，其余情况下有缺测即测不出，全部通过才一致。
  改勾选用已有差值和容差重判。说话预设选全部七项。唱歌预设选远近和高频，两套预设共用朗读阈值，**唱歌时待实录标定**。
- `PhraseTake` 只含数值（为兼容已存工程里的旧参考，结构中保留的旧安静段字段在新建参考时写默认值 NaN / 0）。不能还原成原来的录音，但能看出大致的频谱随时间的变化。

### 人声高频带宽

- 命令行的 `voice-bandwidth` 模式对文件的所有声道取平均，分析完整单声道录音。按原采样率取对称 Hann 窗的短时单边功率谱密度，
  频带边缘按覆盖比例积分。第一遍逐帧保留宽带与三个擦音频带的功率，宽带百分位在 dB 上线性插值。
  第二遍逐帧重算谱并按原帧序累加，宽带电平的强帧用于估计人声谱，最低 20% 用于估计底噪谱。
- **30 段 1/3 倍频程频谱**：精确中心为 `f_ex[i] = 1000 × 10^(k/10)`（`k = −16..13`，名义中心 25 Hz 至 20 kHz 共 30 段），
  频带边界 `[f_ex / 10^(1/20), min(f_ex × 10^(1/20), fs/2)]`，积分时跳过 DC 频点，中心超过 `0.45 × fs` 的频段输出 NaN。
  人声曲线 `S[i]` 与底噪曲线 `N[i]` 按说话帧与安静帧平均功率谱转 dB；另对安静帧逐帧计算 1.0–16 kHz（13 段）的带内 dB 中位数 `N_p50`，专供 1/3 倍频程路径截断检测。
  记参考电平 `S_ref = max(S[200–1000 Hz])`（人声参考段由 `spectrum_ref_band_hz` 给出，网页频谱图与原生端共用同一范围）。
- **停顿防护（干净停顿子集）**：在全部完整帧的宽带电平上取第 2 百分位 `floor_p02`，筛出落在 `floor_p02 + 8 dB` 以内的候选帧，允许最多 1 帧断口把相邻候选段并在一起（桥接帧一并计入），只保留所有长度达到 `round(200 ms × fs / hop)` 帧的连续段作为干净停顿子集。至少有一段达标后，还须同时满足三道检验才算防护通过：子集宽带帧电平标准差 ≤ 3.5 dB；200–3150 Hz 共 13 个 1/3 倍频程段逐帧电平四分位距（P75 − P25）的中位数 ≤ 8.0 dB；干净停顿平均谱中 200–1000 Hz 相对 80–4000 Hz 的能量占比 `vshare_4k ≤ −3.2 dB`。防护读数仅写入诊断结构与命令行输出，不进入结果契约。
- **28 段 1/12 倍频程高段频谱（4–19 kHz）**：精确中心为 `f_ex12[j] = 1000 × 10^(k/40)`（`k = 24..51`，3981.1–18836.5 Hz 共 28 段），半带宽因子 `10^(1/80)`，沿用同一重叠积分并跳过 DC 频点；顶端上沿 19386 Hz 在 44.1 kHz 及以上均满足 `≤ 0.45 × fs`，与 48 kHz 同栅格（更低采样率跳过 1/12 倍频程检测）。分别算活动平均 `S12`、安静平均 `N12` 与安静帧逐帧 dB 中位数 `N12_p50`（防护通过时另对干净停顿子集算 `N_p50_clean`、`N12_p50_clean` 与宽带均值 `wide_clean_db`），横轴 `x[j] = log2(f_ex12[j] / 1000)`。
- **1/3 倍频程路径截断检测（`p1_fc`）**（仅在停顿检查与停顿防护均通过且 16 kHz 段有效时运行，输入取干净停顿子集的 `wide_clean_db` 与 `N_p50_clean`）：
    1. 先过底噪门槛：安静帧宽带平均电平大于 −130 dBFS，且 `N_p50` 在 1.6–3.15 kHz 四段的中位数大于 −125 dBFS；否则返回未检出。
    2. 对 1.0–16 kHz 的内部 11 段做 3 点中值去尖峰得到 `M[0..12]`；若 `max(M[0..11]) − M[12] ≥ 18 dB`，从 16 kHz 往低频裁掉与 16 kHz 差不足 2.5 dB 且相邻步差不足 2.0 dB 的平坦量化底（至少留前 3 段）。
    3. 在 17 个候选拐点（2.24–14.25 kHz，每倍频程 6 步）上，以 `log2(f_ex / 1000)` 为横轴做带约束的 3×3 最小二乘两段折线拟合（左侧至少 2 点、右侧至少 1 点、`|sL| ≤ 6 dB/oct`、`sR < sL`），取残差平方和最小的一组。
    4. 定义相对通带外推的衰减 `att(j) = a + sL·(x[j] − xc) − M[j]`，在 `f_ex ≥ 0.6 × fc_hinge` 范围内找 `att` 首次由 `< 3 dB` 跨到 `≥ 3 dB` 的对数线性插值频率作 `p1_fc`（找不到则取 `fc_hinge`）。
    5. 同时满足 7 项条件才检出：`att(16 kHz) ≥ 12 dB`、`sL − sR ≥ 12 dB/oct`、`−sR ≥ 10 dB/oct`、`a − M[12] ≥ 8 dB`、`fc_hinge ≤ 13.5 kHz`、`p1_fc < 15 kHz`，以及人声 16 kHz 相对 `max(S[200 Hz..2.5 kHz])` 不高于 −25 dB。
- **1/12 倍频程噪声高段悬崖与 ≥16 kHz 抗混叠屏蔽（`N12_p50`）**（通过停顿检查且 1/12 倍频程栅格有效时运行；防护通过时输入取干净停顿子集的 `wide_clean_db` 与 `N12_p50_clean`，防护不通过时沿用最低 20% 帧）：
    1. 过底噪门槛：安静帧宽带平均电平大于 −130 dBFS，且 `median(N12_p50[0..9]) > −125 dBFS`。
    2. 对内部 26 段做 3 点中值去尖峰得 `Mn`；若 `max(Mn[0..17]) − Mn[27] ≥ 18 dB`，从 `j = 27` 往低频回退至 `17`，裁去 `Mn[j−1] − Mn[27] < 2.5 dB` 且 `Mn[j−1] − Mn[j] < 1.5 dB` 的平坦量化底，留 `0..j_bot`。
    3. 遍历 12 个候选拐点 `f_ex12[14..25]`（8.91–16.79 kHz）解同式 3×3 连续折线（左侧 ≥6 点、右侧 ≥2 点、`−6 ≤ sL ≤ 6 dB/oct`、`sR < sL`）。令 `att_n = a + sL·(x − xc) − Mn`，在 `f ≥ 0.7 × fc_hinge` 找首次跨 6 dB 的对数线性插值频率 `fc6`。
    4. 同时满足 `att_n[27] ≥ 10.5 dB`、`sL − sR ≥ 15 dB/oct`、`−sR ≥ 15 dB/oct`、`a − Mn[27] ≥ 8 dB` 与 `median(S12[26..27]) − S_ref ≤ −28 dB` 即判悬崖：`fc6 ≥ 15.75 kHz` 置 `aa16_flag = true`（屏蔽 ≥16 kHz 抗混叠误报）；`10 kHz ≤ fc6 < 15.75 kHz` 命中步骤 3b（防护通过时归因 `path`，防护不通过时归因留空即 `unknown`，`cutoffHz = fc6`）。
- **1/12 倍频程说话谱上端截止（`S12` + `N12`）**（若 `aa16_flag` 为真直接跳过）：
    1. 安全去噪偏置：`snr[j] = S12[j] − N12[j]`，`snr ≥ 3 dB` 时 `P_c = max(10^(S12/10) − 10^(N12/10), 0.25 × 10^(N12/10))`，否则 `P_c = 10^(N12/10)`；转 dB 后内部 26 段做 3 点中值得 `Ms`。
    2. 底噪裁剪：从 `j = 27` 回退至 `18`（11.2 kHz），`snr[j] < 3` 且 `snr[j−1] < 3` 则 `j_bot = j − 1`（保留首个底噪锚点）；若 `max(Ms[0..17]) − Ms[j_bot] ≥ 18 dB`，再回退至 `18` 裁去 `Ms[j−1] − Ms[j_bot] < 2.5 dB` 且 `Ms[j−1] − Ms[j] < 1.2 dB` 的平坦尾。
    3. 在 `0..j_bot` 遍历 11 个候选拐点 `f_ex12[14..24]`（8.91–15.85 kHz）解同式 3×3 连续折线（左侧 ≥6 点、右侧 ≥3 点、`−18 ≤ sL ≤ 3 dB/oct`、`sR < sL`）。记 `sL_eff = min(sL, 0)`、`dS = sL_eff − sR`、`att = a + sL_eff·(x − xc) − Ms`；另以自然斜率封顶 `sL_nat = min(sL, −10)` 算 `att_nat = a + sL_nat·(x − xc) − Ms`，在 `f ≥ 0.75 × fc_hinge` 至 `j_bot` 找 `att_nat` 首次跨 9 dB 处为 `topCutHz`。
    4. 同时满足 9 项条件即触发步骤 6（`cutoff / mic`，`cutoffHz = topCutHz`）：`median(S12[0..14] − N12[0..14]) ≥ 24 dB`、`median(S12[0..14]) − median(N12[22..27]) ≥ 22 dB`、`dS ≥ 28 dB/oct`、`−sR ≥ 34 dB/oct`、`att[j_bot] ≥ 20 dB`、`att[24](15.85 kHz) ≥ 6 dB`、`Ms[j_bot] − S_ref ≤ −52 dB`、`fc_hinge ≤ 14.8 kHz`、`10 kHz ≤ topCutHz < 16.2 kHz`。
- **完整判定顺序**：
    - **步骤 1**：采样率、完整帧数与非有限样本（`invalid-input`，非有限样本清零后保留读数）。
    - **步骤 2**：停顿检查（`no-pause`）。
    - **步骤 3a 路径截断 `< 10 kHz`**（仅防护通过时用干净停顿子集算 `p1_fc`）：还须人声落差印证，`drop = median(S[精确中心在 p1_fc/2 … p1_fc/1.26 的段]) − median(S[精确中心在 1.26·p1_fc … 2.52·p1_fc 且有效的段]) ≥ 15 dB`（任一侧没有段时不印证）才判 `lacking`（原因 `path`，`cutoffHz = p1_fc`）。真的音频路径截断时人声在截止以上同样陡降；只把停顿高频压下去的频谱型降噪会在停顿谱上造出约 4 kHz 的假断崖，人声却没有落差，此时 3a 不触发、继续往后判。防护不通过时跳过 3a。
    - **步骤 3b 噪声确认上端截止 `10–15.75 kHz`**：防护通过时用干净停顿子集（`N12_p50_clean` 命中或 `p1_fc` 落 `10–15 kHz`），防护不通过时沿用最低 20% 帧。1/12 倍频程栅格有效时，还须通过人声顶端（17.8–18.8 kHz）确认，避免高底噪且底噪自身高频下滑时误判全频带人声为截断：满足分支 A（`median(S12[26..27]) − S_ref ≤ −50 dB` 且 `median(S12[0..14]) − median(S12[26..27]) ≥ 25 dB`）或分支 B（顶端信噪比 `median(S12[26..27]) − median(cutoffN12_p50[26..27]) ≤ 6 dB`）之一即放行；栅格无效或三个读数有非有限值时照旧放行。通过确认后，防护通过判 `cutoff`（原因 `path`），防护不通过报 `cutoff` 且归因留空（`unknown`）；两种分支均不依赖擦音与电平，`cutoffHz` 取 `fc6`（仅上一轮命中时回退 `p1_fc`）。
    - **步骤 3c 人声高出停顿的边缘**（防护通过且最低 20% 帧宽带平均电平高出干净停顿不超过 2.0 dB，即最低 20% 帧确是停顿）：截止之后叠加的嘶声会把停顿谱的断崖填平，3a、3b 都看不见，但人声在截止以上同样不再高出停顿。记 `snr[i] = S[i] − N[i]`，`top` 为最高有效段（48 kHz 为 20 kHz 段）。
        1. 死带起点 `d`：从 `top` 往低频走，`snr ≤ 0.5 dB` 的连续段的最低一段；要求名义中心在 4–10 kHz（往下一段即 3.15–8 kHz 是过渡带），且死带至少 2 段。
        2. 死带内 `min(snr) ≥ −0.5 dB`（明显为负说明停顿底噪与说话时不一致，不报）。
        3. 活带：`snr[d−2] ≥ 10 dB` 且 `snr[d−3] ≥ 12 dB`（`d−1` 是过渡带，不设限）；电平：1.0–2.5 kHz 五段 `snr` 的中位数 `≥ 30 dB`。
        4. 截止估计：在 `d−2 → d−1 → d` 之间按精确中心的频率对数线性插值 `snr` 降到 `snr[d−2] / 2` 处，记 `fc`（找不到交点取 `d−1` 段的精确中心）。
        5. `fc < 10 kHz` 判 `lacking`，归因留空（`unknown`，嘶声可能来自设备也可能来自通路），`cutoffHz = fc`；按上面的范围 `fc` 实际都低于 10 kHz。死带从 12.5 kHz 段起时与“正常人声高频被嘶声盖住”分不开，不报。
    - **步骤 4**：擦音帧数不足 8 帧判 `few-sibilants`（步骤 4–8 均沿用最低 20% 安静帧）。
    - **步骤 5**：原缺高频判据（4–7 kHz 与 11–14 kHz 扣底噪后至少保留底噪的 5%，高频对中频谱比 `< −32 dB` 且中频余量足够）：判 `lacking`（再按两带底噪谱比区分 `path`、`mic` 或 `unknown`，`cutoffHz = 0`）。
    - **步骤 6**：说话谱上端截止（非 `aa16_flag` 且触发）：判 `cutoff`（原因 `mic`，`cutoffHz = topCutHz`），优先于 `ok` 与 `low-level`。
    - **步骤 7 与步骤 8**：达到谱比档界且高频明显高出底噪本应判 `ok`（步骤 7）；但 16 kHz 段与（有效时）20 kHz 段都满足 `snr ≤ 0.5 dB` 时改报 `unknown / hf-masked`：高频被底噪或嘶声盖住，不报截断，只是不给 11–12 kHz 截断错误的 `ok`。最终为 `ok` 且谱比 R 低于 `dark_hint_below_db`（−26 dB）时，附加 `dark` 标记，用于正常档内的偏暗提示。其余本应判 `low-level`（步骤 8），若停顿防护未通过，或最低 20% 帧宽带平均电平高出干净停顿宽带平均电平超过 2.0 dB（安静帧混进人声），改报 `no-pause`。
    - **步骤 9 不依赖停顿的极端缺高频**（只在距离步生效，连接步不用）：本要报 `no-pause`（含步骤 2）、`low-level` 或 `few-sibilants` 时，只看说话谱本身（底噪只会让它偏高，不会造成误报）：`m58 = median(S[5.0、6.3、8.0 kHz]) − S_ref`，`m1012 = median(S[10、12.5 kHz]) − S_ref`（只取有效段，都无效时只看 `m58`），两者都 `≤ −55 dB` 判 `lacking`，归因留空（`unknown`），`cutoffHz = 0`。只能抓 5–12.5 kHz 人声比参考低 55 dB 以上的情形（入耳、喉麦这类体传导拾音与数字窄带），中度缺失仍报原来的 `unknown`。连接步的输入不一定是人声（DAW 测试音、低次谐波、贝斯、电流声），在那里把“测不出”改判成确定的“缺高频”会误导，所以连接步关闭这条判据：结论、`lackingFromHz` 与色调都和没有它时一样。人声带宽分析的选项 `noPauseLacking` 默认开，距离步传开、连接步传关。
- **缺失起点 `lackingFromHz` 与频谱色调 `spectrumTone`**：
    - `cutoff`（不论原因 `path` 或 `mic`）与带截止估计的 `lacking`（步骤 3a 的 `lacking/path`、步骤 3c 的 `lacking/unknown`）均取 `lackingFromHz = cutoffHz`；步骤 5 的 `lacking` 从 12.5 kHz 往 4 kHz 回溯连续满足 `S[b] − N[b] < 10 dB` 或 `S[b] − max(S[3.15–6.3 kHz]) < −20 dB` 的最低一段名义中心，都不满足则取 11 kHz；步骤 9 的 `lacking` 从 12.5 kHz 往 4 kHz 回溯连续满足 `S[b] − S_ref ≤ −55 dB` 的最低一段名义中心，回溯不到时取 5 kHz；其他结论为 0。步骤 9 的 `lacking` 即使出在步骤 2 之后也照常给色调。
    - 逐段按先后判定：结论为 `lacking` 或 `cutoff` 且 `f_ex[i] ≥ 0.95 × lackingFromHz`（含 16/20 kHz），或名义中心在 1.25–12.5 kHz 内且 `S[i] − S_ref < −52 dB` 时为 `missing`（参考频带及以下不按深谷着色：基频以下本来只有底噪，那一段的缺失只由低频缺失判据着色，并总配着文字）；否则满足 `S[i] − N[i] ≥ 10 dB` 且 `S[i] − S_ref ≥ −45 dB` 时为 `ok`；其余为 `none`。NaN 段以及在 `no-pause` 或更早返回的录音全部为 `none`。
- 阈值在 `voice_bandwidth` 组，新增判据按合成验证定的起始值记录，仍待实录复核。步骤 6 的左侧信噪比下限已用公开实录语料复核：高频本就陡降的说话人用偏暗的设备录音时，左侧信噪比不够高就与真截止分不开，所以要求 24 dB。缓慢的高频滚降与人声个体差异重叠，判据针对较陡的高频衰减。

### 人声低频缺失

- 连接与位置步在工作线程上用同一段朗读分别做高、低频分析。低频最低支持 8 kHz，用对称 Hann 窗计算单边功率谱密度。采样率不超过 12 kHz 时窗长／帧移为 1024／256，12 kHz 以上至 24 kHz 以下为 2048／512，24–96 kHz 为 4096／1024，超过 96 kHz 为 8192／2048。192 kHz 的帧移仍为约 10.67 ms，频点间距仍为 23.4375 Hz，与 96 kHz 相同。按帧数和 FFT 频点数定义的门限沿用。频谱按频点覆盖宽度积分到 33 个 1/6 倍频程频段（约 40–1585 Hz），跳过 DC。
- 宽带统计从 80 Hz 到 20 kHz，上界限于采样率的 45%。宽带电平距第 95 百分位不超过 15 dB 的完整帧用于估计人声谱，最低 20% 的完整帧用于估计底噪谱。采用与高频相同的洁净帧连续段与停顿防护的平稳门，低频分辨率下重算各统计量；谱形门换成低频自己的一份：洁净帧 200–1000 Hz 相对 200–4000 Hz 的功率占比不高于 −2 dB。高频那份的分母从 80 Hz 起，靠底噪在 200 Hz 以下比人声多来分辨两者，低切切掉的正是这一段，会把占比抬过门槛、挡住要找的低切；分子、分母同从 200 Hz 起时，低切只会让占比变小。洁净帧足量且宽带平均功率低超过 1 dB 时，去噪改用洁净帧平均谱；路径判定用洁净帧逐段电平中位数。
- 基频从可用人声帧的白化谱自相关（WACF）估计。对 70–2600 Hz 一带按底噪去噪、取对数权重并做逆 FFT，在 75–360 Hz 对应时延内取达到峰值比例的首个局部峰，以抛物线细化时延。有声帧基频的中位数为 F0。逐帧对前八个谐波估计局部能量，扣除底噪后相对中频最强谐波归一，按 1/6 倍频程分别取中位数。
- 对洁净底噪、去噪人声谱和谐波曲线分别拟合以频率对数为横轴的连续两段折线。对每个候选拐点闭式求解两侧斜率与截距，取满足斜率约束且残差最小的拟合。相对右段外推向左找 3 dB 衰减的交点，找不到时取拐点频率。
- 采样率低于 8 kHz 或非有限时给 `unknown / sample-rate`，完整帧不足给 `unknown / too-short`，输入样本或初始功率出现非有限值时给 `unknown / invalid-input`。活动帧或安静帧不足，或有效停顿对比小于 12 dB，给 `unknown / no-pause`。停顿防护通过且底噪谱的斜率、衰减和截止频率达标时，判 `lowcut / path`，报告至少 260 Hz、且测得 F0 时至少 `1.15 × F0` 的截止频率（停顿里若全是说话人自己的声音，底噪谱的下沿就落在基频附近）。有声帧不足给 `unknown / no-voiced`。人声分支以 398–1000 Hz 的中频参考段为基准，检查 `max(200 Hz, F0)` 附近的余量、去噪谱和谐波衰减，再要求人声谱或谐波折线足够陡；使用合格拟合的截止频率，两者都合格时取几何平均，达到 `max(230 Hz, 1.15 × F0, 260 Hz)` 给 `lowcut / voice`。
- 未触发缺失且 F0 高于 200 Hz 给 `unknown / high-f0`。其余按检查频率的信噪比确认 `ok`，或按中频信噪比分出 `unknown / noise-masked` 与 `unknown / low-level`。报缺失时将 30 段频谱中中心落在 `[0.89 × F0, 1.05 × lowCutHz]` 内的频段标为 `missing`，F0 缺测时下限取 100 Hz。阈值见 `lowcut`，均待实录标定。

## 阈值表

阈值表按 `thresholds.json` 的分组和先后排。“依据”列是各项自己的 `source`，开头的固定词（合成验证、规格起始值、工程起始值、产品约定、经验值、实录标定等）说明它的口径；
“说明”列是各项自己的 `note`，照 `thresholds.json` 的原文，多数是英文。单位写在名称的后缀里（`_s`、`_ms`、`_db`、`_dbfs`、`_hz` 等）。

<!-- prettier-ignore-start -->
<!-- thresholds:begin 以下由 scripts/gen-algorithms.mjs 按 thresholds.json 生成，不要手改 -->
共 620 项，分 21 组：合成验证 235 项、待标定 378 项、实录标定 7 项。

### `no_signal`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `no_callback_s` | 2 | 待标定 | 规格起始值 | wall clock, the only wall-clock threshold; read by the editor timer |
| `strict_zero_window_s` | 1 | 待标定 | 规格起始值 |  |
| `silent_amplitude` | 1e-8 | 待标定 | 工程起始值：24 位转换器的一格约 −138 dBFS；实测旁通的前级插件留下约 −200 dBFS 的残留 | about -160 dBFS, below one 24-bit step, so no non-zero sample from a converter counts as zero; samples at or below it count as zero when looking for missing signal, a silent channel, gated runs and silent noise frames; the voice analyses still skip exact zeros only |
| `near_silence_dbfs` | -80 | 待标定 | 维护者决定：低于它直接说没有检测到信号。维护者的实录里，6 秒内最响一帧：话筒增益最低且没开幻象电源约 −116 dBFS；增益较高的空输入约 −80 到 −82 dBFS，增益再高 2.5 dB 就在线以上；话筒正常但没人说话，随增益从约 −86 到 −59 dBFS；说话时高于 −50 dBFS。还缺别的声卡 | loudest 100 ms frame of the connect window with its DC removed, mean level and not peak; an empty input can still peak at -68 dBFS |
| `low_flat_window_s` | 6 | 合成验证 2026-11-02 | 合成验证 | observation window after the user is asked to speak |
| `connect_tail_s` | 0.3 | 待标定 | 维护者规格 |  |
| `connect_pause_s` | 0.4 | 待标定 | 维护者规格 |  |
| `connect_max_extra_s` | 4 | 待标定 | 维护者规格 |  |
| `frame_ms` | 100 | 合成验证 2026-11-02 | 合成验证 |  |
| `abs_dbfs` | -70 | 合成验证 2026-11-02 | 合成验证 | loudest frame, judged with the DC removed from each frame; the reported maxFrameDbfs keeps it; absolute level still needs real interface noise floors |
| `rise_db` | 6 | 合成验证 2026-11-02 | 合成验证 | max frame minus P10 of non-zero frames, judged with the DC removed from each frame; the reported riseDb keeps it |
| `frame_percentile` | 10 | 合成验证 2026-11-02 | 合成验证 | of the non-zero frame power; the same P10 the rise is measured against |

### `channel_check`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `frame_ms` | 20 | 合成验证 2026-11-02 | 合成验证 |  |
| `floor_percentile` | 5 | 合成验证 2026-11-02 | 合成验证 | per channel, over pause frames |
| `floor_min_pause_s` | 1 | 待标定 | 规格起始值 |  |
| `active_over_floor_db` | 10 | 合成验证 2026-11-02 | 合成验证 |  |
| `min_active_s` | 0.5 | 待标定 | 规格起始值 |  |
| `one_quiet_delta_db` | 20 | 合成验证 2026-11-02 | 合成验证 |  |
| `one_quiet_weak_rise_db` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `one_sided_delta_db` | 40 | 合成验证 2026-11-02 | 合成验证 | catches crosstalk when the converter is very quiet |
| `ident_diff_over_floor_db` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `ident_rel_db` | -30 | 合成验证 2026-11-02 | 合成验证 |  |
| `ident_fallback_rel_db` | -40 | 合成验证 2026-11-02 | 合成验证 | no pause available |
| `anti_sum_over_floor_db` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `anti_diff_over_floor_db` | 10 | 合成验证 2026-11-02 | 合成验证 |  |
| `anti_fallback_sum_rel_db` | -40 | 合成验证 2026-11-02 | 合成验证 | no pause available |
| `anti_fallback_diff_rel_db` | -20 | 待标定 | 规格起始值 | no pause available |
| `steady_hi_percentile` | 90 | 合成验证 2026-11-02 | 合成验证 | picks the louder channel as the reference and tests for a steady signal |
| `steady_lo_percentile` | 10 | 合成验证 2026-11-02 | 合成验证 |  |
| `steady_max_spread_db` | 10 | 合成验证 2026-11-02 | 合成验证 | hi percentile minus lo percentile below this: no pauses, the signal is continuous |
| `floor_valid_below_active_db` | 20 | 合成验证 2026-11-02 | 合成验证 | a floor reading counts only when it sits this far under the active level |

### `gain`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `true_peak_oversample_le_96k` | 4 | 合成验证 2026-11-02 | 合成验证 |  |
| `true_peak_oversample_gt_96k` | 2 | 合成验证 2026-11-02 | 合成验证 |  |
| `true_peak_rate_split_hz` | 96000 | 合成验证 2026-11-02 | 合成验证 |  |
| `clip_digital_threshold` | 0.999 | 合成验证 2026-11-02 | 合成验证 |  |
| `clip_digital_min_run_us` | 62.5 | 合成验证 2026-11-02 | 合成验证 | min run = max(clip_digital_min_run_samples, round(us * fs)) |
| `clip_digital_min_run_samples` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `flat_tol_rel` | 0.0005 | 合成验证 2026-11-02 | 合成验证 | relative to the plateau median |
| `flat_min_ms` | 0.1 | 合成验证 2026-11-02 | 合成验证 |  |
| `flat_min_samples` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `flat_min_peaks` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `flat_min_peak_dbfs` | -12 | 实录标定 2026-11-21 | 实录标定（2026-11）：不设下限时误报的干净录音峰值最高 −15.2 dBFS，真正削波的接近 0 dBFS，在 −12 到 −3 之间取值两批结果相同（命中 6、误报 0）；还缺峰值在 −12 到 −3 dBFS 且带平顶的干净录音 | a channel whose sample peak is below this is not checked for flat tops; in a real take a quiet steady sweep lined its peaks up inside the noise tolerance |
| `flat_level_floor_frac` | 0.5 | 待标定 | 规格起始值 | only excursions above this fraction of the global peak are examined |
| `flat_top_cap_frac` | 0.01 | 合成验证 2026-11-02 | 合成验证 |  |
| `flat_sigma_k` | 3 | 合成验证 2026-11-02 | 合成验证 | tolerance = max(flat_tol_rel * level, k * sigma of the noise floor) |
| `flat_knee_drop_frac` | 0.01 | 合成验证 2026-11-02 | 合成验证 |  |
| `flat_knee_within_ms` | 0.1 | 合成验证 2026-11-02 | 合成验证 |  |
| `tp_too_quiet_below_dbfs` | -18 | 待标定 | 规格起始值 |  |
| `tp_quiet_below_dbfs` | -12 | 待标定 | 规格起始值 |  |
| `tp_loud_above_dbfs` | -6 | 待标定 | 规格起始值 |  |
| `tp_too_loud_above_dbfs` | -3 | 待标定 | 规格起始值 |  |
| `target_peak_dbfs` | -9 | 待标定 | 规格起始值 |  |
| `clip_advice_drop_db` | 6 | 待标定 | 规格起始值 |  |
| `flat_cap_sigma_k` | 4 | 合成验证 2026-11-02 | 合成验证 | the plateau cap window is max(flat_top_cap_frac * level, k * sigma) |
| `loudness_block_ms` | 400 | 合成验证 2026-11-02 | 合成验证 | gated loudness block length |
| `loudness_hop_ms` | 100 | 合成验证 2026-11-02 | 合成验证 | gated loudness hop; the block must be a whole number of hops |
| `loudness_abs_gate_lufs` | -70 | 合成验证 2026-11-02 | 合成验证 |  |
| `loudness_rel_gate_db` | -10 | 合成验证 2026-11-02 | 合成验证 | relative to the mean of the blocks above the absolute gate |
| `clip_evidence_max_marks` | 64 | 待标定 | 规格起始值 | upper bound on digital clip marks kept as evidence |

### `noise`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `frame_ms` | 100 | 合成验证 2026-11-02 | 合成验证 |  |
| `percentile` | 10 | 合成验证 2026-11-02 | 合成验证 | of A-weighted frame power |
| `snr_bad_below_db` | 35 | 待标定 | 规格起始值 |  |
| `snr_good_above_db` | 45 | 待标定 | 规格起始值 |  |
| `analysis_rate_max_hz` | 48000 | 合成验证 2026-11-02 | 合成验证 | higher rates are decimated by an integer factor first |
| `speech_frame_ms` | 50 | 合成验证 2026-11-02 | 合成验证 |  |
| `speech_top_percentile` | 95 | 合成验证 2026-11-02 | 合成验证 |  |
| `speech_within_top_db` | 15 | 合成验证 2026-11-02 | 合成验证 | active speech frames lie within this many dB of the top percentile |
| `speech_over_p10_db` | 10 | 合成验证 2026-11-02 | 合成验证 | and at least this far above the floor: the frame P10, or the lower percentile below when the speech has almost no pauses |
| `speech_low_percentile` | 1 | 待标定 | 工程起始值：维护者连着说的 5 份实录上，P1 读出的电平比 P2 更接近不看底线、只按最响往下 15 dB 取帧时的读数；待更多实录标定 | floor used instead of the P10 when the pauses take less than a tenth of the take, so the P10 sits on speech. Only when all of the next conditions hold |
| `speech_low_below_p10_db` | 3 | 待标定 | 工程起始值：维护者连着说的实录里，8 秒一段的 P1 几乎都比 P10 低 3 dB 以上；合成的噪声每秒起伏两次、每次都深 12 dB 时只低约 1 dB | the lower percentile must sit at least this far below the P10; noise that swells evenly has no such quiet frames, but noise that swells unevenly, or music, can |
| `speech_min_range_db` | 8 | 待标定 | 工程起始值：维护者连着说的实录里，最响与 P10 相差都在 10 dB 以上；合成的电流声每半秒断 60 毫秒时最多差 7.7 dB | the top percentile must stand at least this far above the P10; a steady hum with very short dropouts does not |
| `speech_dip_db` | 6 | 待标定 | 工程起始值：维护者连着说的实录里，8 秒至少有 13 个这么深的谷 | a dip is a fall of this much below the running peak followed by a rise of this much from the lowest point |
| `speech_dip_min_count` | 8 | 待标定 | 工程起始值：维护者连着说的实录里，5 秒内大多有 8 个以上；只录底噪的实录 8 秒内最多 7 个，只断三处的合成长音 3 到 4 个 | at least this many dips in the take; a long tone with a few dropouts has fewer |
| `min_frames` | 10 | 待标定 | 规格起始值 | fewer frames than this and the percentile is not trusted |

### `hum`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `welch_window_s` | 2 | 合成验证 2026-11-02 | 合成验证 |  |
| `welch_overlap` | 0.5 | 合成验证 2026-11-02 | 合成验证 |  |
| `analysis_rate_max_hz` | 48000 | 合成验证 2026-11-02 | 合成验证 |  |
| `local_median_halfwidth_hz` | 5 | 合成验证 2026-11-02 | 合成验证 |  |
| `peak_over_median_db` | 6 | 合成验证 2026-11-02 | 合成验证 |  |
| `stable_segment_db` | 3 | 待标定 | 规格起始值 |  |
| `stable_fraction` | 0.5 | 待标定 | 规格起始值 |  |
| `min_stable_harmonics` | 3 | 合成验证 2026-11-02 | 合成验证 |  |
| `count_harmonics_up_to` | 10 | 合成验证 2026-11-02 | 合成验证 |  |
| `harmonic_window_min_hz` | 1 | 合成验证 2026-11-02 | 合成验证 | search window = max(min_hz, frac * k) |
| `harmonic_window_frac` | 0.05 | 合成验证 2026-11-02 | 合成验证 |  |
| `f0_candidates_hz` | [50, 60] | 合成验证 2026-11-02 | 合成验证 |  |
| `f0_accept_hz` | 0.35 | 实录标定 2026-11-21 | 实录标定（2026-11）：四条观测的电流声基频偏差都不超过 0.01 Hz；还缺发电机、UPS 等漂移电源的录音 |  |
| `harmonic_max_hz` | 3000 | 合成验证 2026-11-02 | 合成验证 |  |
| `buzz_above_hz` | 1000 | 合成验证 2026-11-02 | 合成验证 |  |
| `whistle_min_hz` | 2000 | 合成验证 2026-11-02 | 合成验证 |  |
| `whistle_over_median_db` | 15 | 合成验证 2026-11-02 | 合成验证 |  |
| `whistle_max_hz` | 12000 | 实录标定 2026-11-21 | 实录标定（2026-11）：安静录音里的假窄峰（转换器、时钟音）在 17.3–23.0 kHz，都高于它；还没有真啸叫的录音，上限只被误报约束 | narrow peaks above this are not whistle candidates; real takes carry inaudible converter and clock tones up there |
| `whistle_min_dbfs` | -70 | 实录标定 2026-11-21 | 实录标定（2026-11）：所有假窄峰的单音电平最响 −79.7 dBFS，比它低 9.7 dB；还没有真啸叫的录音（例如 −50 dBFS 的窄音） | a narrow peak whose own power is below this is not a whistle, however far it stands above its neighbours |
| `slight_below_over_floor_db` | 16 | 实录标定 2026-11-21 | 实录标定（2026-11）：轻微的电流声谐波峰高出局部底噪 13.2 dB，明显的 19.5、24.0 dB，两侧各留约 3 dB；还缺第二批的电流声正例和真正响的电流声 | strongest harmonic over its local median below this: still reported, marked slight; the energy share is information only |
| `slight_below_dbfs` | -70 | 实录标定 2026-11-21 | 实录标定（2026-11）：观测到的四例电流声总电平在 −74.8 到 −88.0 dBFS，都比它低至少 4.8 dB、都判轻微；高于它的一侧还没有录音（缺一条响的电流声） | hum level (all detected harmonics) below this: still reported, marked slight; an absolute stand-in for 'relative to the voice', valid only once the gain step has brought the voice near its target |
| `f0_search_window_frac` | 0.3 | 合成验证 2026-11-02 | 合成验证 | f0 estimate: window around each nominal harmonic is max(harmonic_window_min_hz, frac * k) |
| `harmonic_energy_halfwidth_hz` | 1.5 | 合成验证 2026-11-02 | 合成验证 | energy share counts the excess over the local median within this distance of a harmonic |
| `whistle_exclude_halfwidth_hz` | 2 | 合成验证 2026-11-02 | 合成验证 | bins this close to a detected harmonic are not whistle candidates |
| `whistle_group_gap_hz` | 3 | 合成验证 2026-11-02 | 合成验证 | candidate bins further apart than this are separate whistle peaks |
| `level_floor_min_hz` | 20 | 合成验证 2026-11-02 | 合成验证 | lower edge of the band the energy share is measured against |
| `min_segments` | 3 | 待标定 | 规格起始值 | fewer Welch segments than this and the stability test is not trusted |

### `device_processing`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `zero_run_ms` | 50 | 合成验证 2026-11-02 | 合成验证 |  |
| `interior_only` | true | 合成验证 2026-11-02 | 合成验证 | leading and trailing zero runs do not count |
| `false_alarm_floor_16bit_dbfs` | -107 | 合成验证 2026-11-02 | 合成验证 | show nothing when the noise floor is below this |
| `evidence_max_marks` | 64 | 待标定 | 规格起始值 | upper bound on zero-run marks kept as evidence; the counts stay exact |

### `clap`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `analysis_rate_max_hz` | 48000 | 合成验证 2026-11-12 | 合成验证 | higher rates are decimated first; clipping and zero runs are still found at the original rate |
| `rel_db` | 25 | 合成验证 2026-11-12 | 合成验证 | a clap peaks within this many dB of the loudest one |
| `voice_rel_db` | -6 | 待标定 | 实录起始值：两套带人声的录音（2 位说话人、2 支话筒，2026-11），按录音时的增益折算到增益步那一次。1 米处的拍手和唱歌位置的轻拍，峰值比增益步说话的 A 加权活跃电平高 +9.4 dB 以上，只有最轻的一下轻拍是 -0.3 dB；拍手之前、之间和之后别的声音最高 -11.6 dB。取两边中间 | with a speech level from the gain step, a clap must also peak above that level plus this; the bar does not move with later, louder claps, so small sounds before the first clap (mouse clicks, footsteps) are not taken as claps |
| `floor_dbfs` | -50 | 合成验证 2026-11-12 | 合成验证 |  |
| `min_gap_s` | 1 | 合成验证 2026-11-12 | 合成验证 | each picked clap masks half of this on either side; the earlier segment ends before the next clap |
| `onset_db` | 10 | 合成验证 2026-11-12 | 合成验证 | a clap peak stands this far above everything in the look-back window before it |
| `onset_lookback_ms` | 50 | 合成验证 2026-11-12 | 合成验证 |  |
| `onset_gap_ms` | 5 | 合成验证 2026-11-12 | 合成验证 | the look-back window stops this long before the candidate so its own rise is not compared with itself |
| `max_count` | 12 | 合成验证 2026-11-12 | 合成验证 |  |
| `segment_before_s` | 0.7 | 合成验证 2026-11-12 | 合成验证 |  |
| `noise_window_ms` | [-550, -100] | 合成验证 2026-11-12 | 合成验证 | relative to the clap peak |
| `peak_search_ms` | 5 | 合成验证 2026-11-12 | 合成验证 |  |
| `next_guard_ms` | 50 | 合成验证 2026-11-12 | 合成验证 |  |
| `clip_window_ms` | 10 | 合成验证 2026-11-12 | 合成验证 |  |
| `clip_min_run_samples` | 1 | 合成验证 2026-11-12 | 合成验证 | a clap that reaches the digital clip level for this many samples counts as clipped |
| `min_noise_ms` | 200 | 合成验证 2026-11-12 | 合成验证 | the noise window may be cut by the start of the capture, down to this length |
| `envelope_block_ms` | 10 | 合成验证 2026-11-12 | 合成验证 |  |
| `truncate_over_noise_db` | 4.77 | 合成验证 2026-11-12 | 合成验证 | the decay ends at the first envelope block below the noise plus this margin |
| `filter_order` | 4 | 合成验证 2026-11-12 | 合成验证 | Butterworth prototype order of the band filters |

### `reverb`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `bands_hz` | [500, 1000, 2000, 4000] | 待标定 | 规格起始值 |  |
| `fit_start_db` | -5 | 待标定 | 规格起始值 |  |
| `fit_end_db` | -25 | 待标定 | 规格起始值 |  |
| `band_pnr_min_db` | 35 | 待标定 | 规格起始值 | synthetic checks used 30; the final value comes from real recordings |
| `fit_r2_min` | 0.95 | 待标定 | 规格起始值 |  |
| `repeat_outlier_frac` | 0.3 | 待标定 | 规格起始值，待实录标定 | per band, claps further than this from the median are dropped |
| `repeat_min_kept` | 3 | 待标定 | 规格起始值，待实录标定 |  |
| `gate_margin_db` | 20 | 待标定 | 规格起始值，待实录标定 | a drop only counts as a gate while the band is still this far above its noise |
| `gate_tail_drop_db` | 10 | 待标定 | 规格起始值 | beyond the decay the fitted slope predicts |
| `gate_tail_drop_ms` | 5 | 待标定 | 规格起始值 |  |
| `gate_block_ms` | 1 | 合成验证 2026-11-12 | 合成验证 |  |
| `gate_before_ms` | 30 | 合成验证 2026-11-12 | 合成验证 |  |
| `gate_after_ms` | 30 | 合成验证 2026-11-12 | 合成验证 |  |
| `gate_search_from_ms` | 20 | 合成验证 2026-11-12 | 合成验证 | the window before a drop starts this long after the band peak, past the direct sound |
| `gate_zero_run_ms` | 1 | 合成验证 2026-11-12 | 合成验证 |  |
| `segment_after_s` | 1.6 | 合成验证 2026-11-12 | 合成验证 |  |
| `pnr_smooth_ms` | 5 | 合成验证 2026-11-12 | 合成验证 |  |
| `min_tail_ms` | 30 | 合成验证 2026-11-12 | 合成验证 |  |
| `dry_below_s` | 0.25 | 待标定 | 规格起始值 |  |
| `normal_below_s` | 0.45 | 待标定 | 规格起始值 |  |
| `boomy_below_s` | 0.7 | 待标定 | 规格起始值 |  |

### `direct_ratio`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `band_hz` | [1000, 4000] | 待标定 | 规格起始值 |  |
| `direct_window_start_ms` | -2.5 | 待标定 | 规格起始值 |  |
| `direct_window_end_ms` | 12 | 待标定 | 规格起始值 |  |
| `segment_after_s` | 1.2 | 合成验证 2026-11-12 | 合成验证 |  |
| `tail_snr_window_ms` | 50 | 合成验证 2026-11-12 | 合成验证 |  |
| `tail_snr_min_db` | 6 | 合成验证 2026-11-12 | 合成验证 | below this the tail is not measurable and only a lower bound is reported |
| `min_clean_claps` | 2 | 待标定 | 待实录标定 |  |
| `moderate_below_db` | 12 | 待标定 | 经验值（规格起始值），不是由实录分档得出：3 间房、2 位说话人、2 支话筒（2026-11）在唱歌位置（约 15 cm）的读数为 +9.4 到 +19.5 dB，两间房在它以上，一间很混的房间在它以下；未验证为质量界线 | D/R at or above this is good (优秀), below it fair (一般); a lower-bound-only reading below it is not graded |
| `heavy_below_db` | 5 | 待标定 | 经验值（规格起始值），不是由实录分档得出：同一批录音里只有那间很混的房间在 60 cm 与 1.5 m 处低于它（+3.3、−3.3 dB）；未验证为质量界线 | D/R below this is poor (较差) |

### `plosive`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `event_band_hz` | [20, 200] | 待标定 | 规格起始值 |  |
| `recording_band_hz` | [20, 120] | 待标定 | 规格起始值 | band to compare on real recordings |
| `low_f0_sensitivity_below_hz` | — | 待标定 | 待定：只有两个嗓音（约 120、240 Hz）且与话筒一一绑定；缺同一人用两支话筒，或第三个嗓音（150–180 Hz） | sensitivity drops at low fundamentals |
| `analysis_rate_max_hz` | 48000 | 待标定 | 规格起始值 |  |
| `filter_order` | 4 | 待标定 | 规格起始值 |  |
| `envelope_highpass_hz` | 80 | 待标定 | 规格起始值 |  |
| `envelope_frame_ms` | 10 | 待标定 | 规格起始值 |  |
| `envelope_hop_ms` | 0.5 | 合成验证 2026-11-23 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内 | a rectangular frame's power ripples at twice the pitch; a coarse hop samples the ripple at a different place for every start point |
| `floor_percentile` | 10 | 待标定 | 规格起始值 | of the take's own envelope frames; the word list leaves pauses between words |
| `onset_rise_db` | 12 | 待标定 | 规格起始值 |  |
| `onset_over_floor_db` | 20 | 待标定 | 规格起始值 |  |
| `onset_baseline_ms` | [5, 30] | 待标定 | 规格起始值 | the rise is measured against the quietest frame this far before the frame |
| `onset_backtrack_db` | 6 | 待标定 | 规格起始值 |  |
| `onset_refractory_ms` | 80 | 待标定 | 规格起始值 |  |
| `syllable_merge_ms` | 130 | 待标定 | 规格起始值 | a burst followed by the vowel onset within this gap is one syllable |
| `quiet_before_ms` | 100 | 待标定 | 规格起始值 |  |
| `quiet_before_over_floor_db` | 20 | 待标定 | 规格起始值 |  |
| `event_end_over_floor_db` | 10 | 待标定 | 规格起始值 |  |
| `event_min_ms` | 20 | 待标定 | 规格起始值 |  |
| `peak_window_ms` | [-20, 150] | 待标定 | 规格起始值 |  |
| `vowel_band_hz` | [200, 4000] | 待标定 | 规格起始值 |  |
| `vowel_window_ms` | [100, 600] | 待标定 | 规格起始值 |  |
| `vowel_min_ms` | 40 | 待标定 | 规格起始值 |  |
| `vowel_within_db` | 6 | 待标定 | 规格起始值 |  |
| `vowel_kept_min_ms` | 15 | 待标定 | 规格起始值：原为 2.5 ms 帧距下的 6 帧，按毫秒写 | fewer kept steady-vowel frames: no reference; converted to envelope frames with the actual hop |
| `vowel_over_floor_db` | 15 | 待标定 | 工程起始值：依据实录，两位说话人在三个距离上，字表里真实音节的元音稳态都比底噪高 25 dB 以上；字表结束后碰到话筒架的低频闷响，后面只有底噪，约高 10 dB。取两者之间，与起音要高出底噪 20 dB 同一量级 | the steady vowel after an onset must be this far above the take's vowel-band floor; a low thump followed by room noise has no vowel and is not a syllable |
| `reference_floor_margin_db` | 3 | 待标定 | 规格起始值 |  |
| `evidence_max_marks` | 40 | 待标定 | 规格起始值 |  |
| `moderate_above_db` | 9 | 待标定 | 经验值，原为参考值，依据实录（3 间房、2 位说话人、2 支话筒，2026-11）：两位说话人 5 cm 时每遍字表的最大值都超过它，60 cm 时都低于它；一位在约 15 cm 处有一遍超过；未验证为质量界线 | the heaviest syllable at or below this is good (优秀), above it fair (一般) |
| `heavy_above_db` | 15 | 待标定 | 经验值：约 15 cm 处一位说话人三遍字表里最重的一下为 17.3 dB、另两遍约 5–6 dB，另一位约 7 dB；5 cm 处一位约 14 dB，另一位削波后超过 40 dB。读数取最重的一下；只有一下超过时算一般，较差还要至少两下超过（heavy_min_events）；未验证为质量界线 | the heaviest syllable above this is poor (较差), when at least heavy_min_events syllables are above it |
| `heavy_min_events` | 2 | 待标定 | 维护者决定（产品取舍，不是由实录得出）：只有一下超过较差线不算较差，防偶然一下误判 | poor (较差) needs at least this many syllables above heavy_above_db; a single one is fair (一般) |

### `sibilance`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `mid_high_band_hz` | [3000, 6000] | 待标定 | 规格起始值 |  |
| `high_band_hz` | [6000, 12000] | 待标定 | 规格起始值 |  |
| `reference_band_hz` | [200, 4000] | 待标定 | 规格起始值 |  |
| `min_effective_bandwidth_hz` | 10000 | 待标定 | 规格起始值 | below this the high band is switched off |
| `moderate_above_db` | -3 | 待标定 | 经验值（常见做法的默认），原为参考值：3 间房、2 位说话人、2 支话筒（2026-11）在唱歌位置（约 15 cm）6–12 kHz 对元音的中位比值为 −6.0、−8.4 dB，偏开话筒正前方时为 −5.7、−9.3 dB，各距离都低于它（最高 −4.1 dB）；未验证为质量界线 | 6-12 kHz over the following vowel at or below this is good (优秀), above it fair (一般); not graded when the high band is off or no sibilant has a vowel after it |
| `heavy_above_db` | 2 | 待标定 | 经验值：一般档宽 5 dB，约为一次手测里同一个人同一天读数标准差（2.6 dB）的 2 倍；录音里没有读数高于 −3 dB；未验证为质量界线 | 6-12 kHz over the following vowel above this is poor (较差) |
| `analysis_rate_max_hz` | 48000 | 待标定 | 规格起始值 |  |
| `frame_ms` | 10 | 待标定 | 规格起始值 |  |
| `hop_ms` | 1.25 | 合成验证 2026-11-23 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内 | one spectrum frame this often; frames overlap |
| `wideband_hz` | [80, 20000] | 待标定 | 规格起始值 |  |
| `noise_frame_percentile` | 20 | 待标定 | 规格起始值 | frames at or below this percentile of the wideband level make the noise spectrum |
| `centroid_band_hz` | [1000, 16000] | 待标定 | 规格起始值 |  |
| `centroid_min_hz` | 3000 | 待标定 | 规格起始值 |  |
| `flatness_min` | 0.1 | 待标定 | 规格起始值 | geometric over arithmetic mean of the 3-12 kHz bins |
| `unvoiced_band_hz` | [200, 1500] | 待标定 | 规格起始值 |  |
| `unvoiced_over_db` | 3 | 待标定 | 规格起始值 |  |
| `over_noise_db` | 10 | 待标定 | 规格起始值 |  |
| `event_min_ms` | 40 | 待标定 | 规格起始值 |  |
| `gap_max_ms` | 15 | 待标定 | 规格起始值 |  |
| `noise_subtract_floor_db` | -10 | 待标定 | 规格起始值 | after subtracting the noise spectrum each bin keeps at least this much of the noise |
| `bandwidth_over_noise_db` | 10 | 待标定 | 规格起始值 | effective bandwidth: highest point whose band the speech stays this far over the band noise floor; the search stops after bandwidth_stop_points failing points in a row |
| `bandwidth_search_from_hz` | 1000 | 待标定 | 规格起始值 |  |
| `bandwidth_band_hz` | 1000 | 待标定 | 规格：实录里说话几乎不停的一段被按最安静帧的底噪误判成 2.1 kHz（实际高于 16 kHz），改用频带底噪、按 500 Hz 频点走、连续 2 点不满足才停 | each point looks at a band this wide around it |
| `bandwidth_step_hz` | 500 | 待标定 | 规格：实录里说话几乎不停的一段被按最安静帧的底噪误判成 2.1 kHz（实际高于 16 kHz），改用频带底噪、按 500 Hz 频点走、连续 2 点不满足才停 | distance between the points |
| `bandwidth_stop_points` | 2 | 待标定 | 规格：实录里说话几乎不停的一段被按最安静帧的底噪误判成 2.1 kHz（实际高于 16 kHz），改用频带底噪、按 500 Hz 频点走、连续 2 点不满足才停 | stop after this many failing points in a row |
| `bandwidth_noise_percentile` | 2 | 待标定 | 规格：实录里说话几乎不停的一段被按最安静帧的底噪误判成 2.1 kHz（实际高于 16 kHz），改用频带底噪、按 500 Hz 频点走、连续 2 点不满足才停 | the noise floor of a band is this percentile of its per-frame power over all frames |
| `bandwidth_active_percentile` | 95 | 待标定 | 规格起始值 |  |
| `bandwidth_active_within_db` | 15 | 待标定 | 规格起始值 |  |
| `evidence_max_marks` | 40 | 待标定 | 规格起始值 |  |
| `vowel_gap_ms` | 30 | 待标定 | 规格起始值：与实录分析同一种取法 | the vowel reference starts this long after the fricative ends |
| `vowel_window_ms` | 300 | 待标定 | 规格起始值：与实录分析同一种取法 | and ends this long after the fricative ends |
| `vowel_centroid_max_hz` | 3500 | 待标定 | 规格起始值：与实录分析同一种取法 | vowel frames have their centroid below this |
| `vowel_within_db` | 12 | 待标定 | 规格起始值：与实录分析同一种取法 | and are within this of the loudest frame in the window |
| `vowel_kept_min_ms` | 20 | 待标定 | 规格起始值：与实录分析同一种取法，原为 5 ms 帧距下的 4 帧，按毫秒写 | fewer kept frames: this fricative has no vowel reference; converted to spectrum frames with the actual hop |
| `vowel_loudest_frac` | 0.5 | 待标定 | 规格起始值：与实录分析同一种取法 | the vowel level is the mean of this share of the loudest kept frames |
| `peak_filter_order` | 4 | 待标定 | 工程起始值：与喷麦、口水音的滤波阶数相同 | order of the Butterworth highpass at the lower edge of mid_high_band_hz applied before the loudest sibilant's sample peak is taken |

### `click`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `highpass_hz` | 2000 | 待标定 | 规格起始值 |  |
| `fricative_min_ms` | 30 | 待标定 | 规格起始值 |  |
| `analysis_window_s` | 15 | 待标定 | 规格起始值 | length of natural speech the session captures for this analysis with automatic phases (manual phases use session.natural_read_s); the analysis itself takes whatever it is given |
| `residual_median_multiple` | 20 | 待标定 | 规格起始值，待实录标定 | LPC residual over its local scale; starting range 15-20 adjusted on real recordings, uncalibrated |
| `moderate_per_min` | 45 | 待标定 | 经验值：按两张字表加 30 s 自然念的材料，2 位说话人（2026-11）在约 15 cm 处的自然读数为 34、62 次/分，60 cm 处为 17、32 次/分；字表各只念约 10 s 时（材料约 50 s）读数往各人自然念的速率靠，约 15 cm 处为 36、66 次/分，都不变档；检出里仍有送气音（t、k）的误报；未验证为质量界线 | clicks per minute at or below this is good (优秀), above it fair (一般) |
| `heavy_per_min` | 75 | 待标定 | 经验值，原为参考值：同一材料下一位说话人刻意咂嘴为 134 次/分（字表各约 10 s 时 152），另一位刻意咂嘴只有 44 次/分（字表各约 10 s 时 52），到不了它；一位在 5 cm 处自然念为 80 次/分，主要是送气音被算进去；未验证为质量界线 | clicks per minute above this is poor (较差) |
| `analysis_rate_max_hz` | 48000 | 待标定 | 规格起始值 |  |
| `filter_order` | 4 | 待标定 | 规格起始值 |  |
| `candidate_multiple` | 10 | 待标定 | 规格起始值 | residual samples over this multiple are grouped into candidates; the candidate's own peak must reach residual_median_multiple |
| `lpc_order` | 32 | 待标定 | 规格起始值 |  |
| `lpc_window_ms` | 25 | 待标定 | 规格起始值 |  |
| `lpc_block_ms` | 2 | 合成验证 2026-11-22 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内 | a predictor is estimated at the centre of every block; each sample interpolates the coefficients of the two nearest centres |
| `lpc_white_noise_frac` | 0.0001 | 待标定 | 规格起始值 | added to the zero-lag autocorrelation so the predictor stays stable |
| `scale_block_ms` | 10 | 待标定 | 规格起始值 |  |
| `scale_hop_ms` | 1 | 合成验证 2026-11-22 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内 | one block median this often; each sample interpolates the scale of the two nearest block centres |
| `scale_trim_frac` | 0.45 | 合成验证 2026-11-22 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内；合成元音起止处的基音脉冲仍在计数门限以下 | the local scale is the mean of the block medians within the half width after dropping this share at each end; a plain median jumps between the speech and the pause blocks, a wider kept band lowers the scale near speech edges and lets pitch pulses through |
| `scale_halfwidth_ms` | 150 | 待标定 | 规格起始值 | running median of the block medians of the residual magnitude |
| `spike_merge_ms` | 5 | 待标定 | 规格起始值 |  |
| `peak_window_ms` | [-2, 4] | 待标定 | 规格起始值 |  |
| `envelope_ms` | 2 | 待标定 | 规格起始值 |  |
| `fricative_start_ms` | 4 | 待标定 | 规格起始值 |  |
| `fricative_median_db` | -10 | 待标定 | 规格起始值 | high-passed envelope after the spike, relative to the spike's envelope peak |
| `fricative_min_db` | -15 | 待标定 | 规格起始值 |  |
| `plosive_low_band_hz` | [20, 300] | 待标定 | 规格起始值 |  |
| `voice_band_hz` | [200, 4000] | 待标定 | 规格起始值 |  |
| `plosive_before_ms` | [-30, -5] | 待标定 | 规格起始值 |  |
| `plosive_after_ms` | [10, 60] | 待标定 | 规格起始值 |  |
| `plosive_rise_db` | 10 | 待标定 | 规格起始值 |  |
| `speech_frame_ms` | 50 | 待标定 | 规格起始值 |  |
| `speech_hop_ms` | 1 | 合成验证 2026-11-22 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内 | speech level frames overlap; one frame this often, each frame a whole number of these |
| `speech_percentile` | 95 | 待标定 | 规格起始值 |  |
| `speech_within_db` | 15 | 待标定 | 规格起始值 |  |
| `speech_floor_percentile` | 10 | 待标定 | 规格起始值 |  |
| `speech_over_floor_db` | 10 | 待标定 | 规格起始值 | the loud frames must stand this far above the quiet ones, otherwise there is no speech to measure against |
| `min_rel_speech_db` | -35 | 待标定 | 规格起始值 |  |
| `context_search_ms` | 5 | 待标定 | 规格起始值 |  |
| `context_window_ms` | [4, 40] | 待标定 | 规格起始值 |  |
| `context_max_rel_db` | -14 | 待标定 | 规格起始值，待实录标定 | high-frequency background around the spike, relative to the speech; louder backgrounds are sibilant onsets or aspiration; adjusted on real recordings, uncalibrated |
| `cluster_gap_ms` | 100 | 待标定 | 规格起始值 |  |
| `evidence_max_marks` | 40 | 待标定 | 规格起始值 |  |

### `direction`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `repeat_trigger_db` | 6 | 待标定 | 规格起始值 |  |
| `priority_db` | 10 | 待标定 | 规格起始值 |  |
| `small_difference_db` | 3 | 待标定 | 规格起始值 |  |
| `brightness_num_band_hz` | [3000, 10000] | 待标定 | 规格起始值 |  |
| `brightness_den_band_hz` | [300, 1000] | 待标定 | 规格起始值 |  |
| `frame_ms` | 100 | 合成验证 2026-11-12 | 合成验证 |  |
| `hop_ms` | 5 | 合成验证 2026-11-23 | 合成验证：起点在一个周期内逐样本平移，读数的变化在容差内 | frames overlap; one frame this often, each frame a whole number of these |
| `active_top_percentile` | 95 | 合成验证 2026-11-12 | 合成验证 |  |
| `active_within_top_db` | 20 | 合成验证 2026-11-12 | 合成验证 | active frames lie within this many dB of the top percentile |
| `quiet_percentile` | 10 | 待标定 | 工程起始值，待实录标定：取这一遍自己的安静段电平的百分位 | a take's own quiet level is this percentile of all its K-weighted frame levels |
| `guard_min_level_dbfs` | -50 | 待标定 | 工程起始值，待实录标定：正面这一遍的说话电平低到这里，多半已经和底噪混在一起 | level guard: the front take's active K-weighted level below this means the voice is too quiet and the comparison is inconclusive |
| `guard_min_over_quiet_db` | 8 | 待标定 | 工程起始值，待实录标定：说话段比这一遍自己的安静段高不到这么多，就当作分不开 | level guard: the front take's active level minus its own quiet level below this means the voice cannot be told from the background and the comparison is inconclusive |
| `guard_quiet_check_below_dbfs` | -30 | 待标定 | 工程起始值，待实录标定：正面这一遍高于这个电平时声音已经够响；连续朗读没有停顿时“安静段”会落在说话上，所以只在低于它时才用相对安静的判据 | level guard: the own-quiet check (guard_min_over_quiet_db) applies only when the front take's active level is below this; above it the take is loud enough and continuous speech without pauses must not read as too quiet |

### `distance`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `dr_resolution_db` | 3 | 待标定 | 工程起始值，依据实录：同一位置各下拍手的 D/R 差 0.3–2 dB，15 cm 挪到 60 cm 时降 4.3–5.2 dB（两间房） | a retest counts as a sign only when the D/R moved by more than this; a lower bound only rules out one direction |
| `plosive_resolution_db` | 6 | 待标定 | 工程起始值，依据实录：60 cm 处字表最大值两人分别 7.3、7.7 dB，15 cm 处出现过单个 17.3 dB 的音节；缺同一位置重复字表的散布 | a retest counts as a sign only when the worst syllable moved by more than this |
| `sibilance_resolution_db` | 5.2 | 待标定 | 工程起始值，依据实录：同一增益下两次测试的擦音中位电平，95% 置信能分辨的差两人分别约 5.2、1.6 dB，取较大的 | 6-12 kHz level after noise subtraction, same gain only; a retest counts as a sign only when it moved by more than this |
| `critical_distance_coef` | 0.057 | 待标定 | 规格起始值：临界距离公式（扩散声场近似） | critical distance in metres = coef x sqrt(directivity x volume / T20) |
| `room_volume_m3` | 30 | 待标定 | 工程起始值：典型卧室，约 3 × 4 × 2.5 m | typical room volume for the empirical distance limit; the plugin cannot measure the volume |
| `source_directivity` | 2 | 待标定 | 工程起始值：人声正前方的指向性因子；话筒自身的指向性不计入，上限因此偏近 |  |
| `limit_critical_frac` | 0.5 | 待标定 | 工程起始值：临界距离的一半，扩散声场下那里的直达声比房间声高约 6 dB | the empirical distance limit is this fraction of the critical distance |

### `recommended_distance`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `condenser_around_cm` | 15 | 待标定 | 产品约定：常见做法，维护者确认（2026-11） | condenser, USB and not sure: about this far |
| `condenser_range_cm` | [10, 30] | 待标定 | 产品约定：常见做法，维护者确认（2026-11） | condenser, USB and not sure: stay within |
| `dynamic_range_cm` | [5, 10] | 待标定 | 产品约定：常见做法，维护者确认（2026-11） | dynamic: about this far; headset: none |

### `priority`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `direction_impact` | 9 | 待标定 | 工程起始值 | impact of fixing: turning the microphone the right way round costs almost nothing and fixes the most; score = impact x confidence / cost |
| `direction_cost` | 1 | 待标定 | 工程起始值 | relative effort of the fix: turning the microphone the right way round costs almost nothing and fixes the most |
| `room_impact` | 9 | 待标定 | 工程起始值 | impact of fixing: room advice (move closer, treat or change the room); score = impact x confidence / cost |
| `room_cost` | 1.2 | 待标定 | 工程起始值 | relative effort of the fix: room advice (move closer, treat or change the room) |
| `hum_impact` | 6 | 待标定 | 工程起始值 | impact of fixing: electrical hum, buzz or whistle (slight hum is never a candidate); score = impact x confidence / cost |
| `hum_cost` | 1 | 待标定 | 工程起始值 | relative effort of the fix: electrical hum, buzz or whistle (slight hum is never a candidate) |
| `gain_impact` | 5 | 待标定 | 工程起始值 | impact of fixing: input gain outside the good band (digital clipping is fixed first and not scored here); score = impact x confidence / cost |
| `gain_cost` | 1 | 待标定 | 工程起始值 | relative effort of the fix: input gain outside the good band (digital clipping is fixed first and not scored here) |
| `noise_impact` | 6 | 待标定 | 工程起始值 | impact of fixing: broadband noise with a bad A-weighted SNR; score = impact x confidence / cost |
| `noise_cost` | 1.5 | 待标定 | 工程起始值 | relative effort of the fix: broadband noise with a bad A-weighted SNR |

### `session`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `gain_s` | 8 | 待标定 | 规格起始值 |  |
| `quiet_s` | 8 | 待标定 | 规格起始值 |  |
| `room_max_s` | 20 | 待标定 | 规格起始值 |  |
| `room_claps_needed` | 4 | 待标定 | 规格起始值 |  |
| `room_claps_max` | 8 | 待标定 | 规格起始值 |  |
| `live_clap_every_s` | 0.5 | 待标定 | 工程起始值 | how often the room step re-reads the claps so far to give per-clap feedback; with manual phases the soft taps of the position step are re-read as often, to judge each tap and count the clean ones |
| `soft_claps` | 3 | 待标定 | 规格起始值 | soft taps in the position step. With automatic phases one tap per soft_clap_round_s; with manual phases the part moves on by itself once this many clean taps are heard |
| `soft_clap_round_s` | 2 | 待标定 | 规格起始值 | with automatic phases, length of each soft-tap round; not used with manual phases |
| `soft_clap_max_s` | 20 | 待标定 | 工程起始值 | with manual phases, longest the soft-tap part listens. Covers walking back from the computer (a few seconds), soft_claps taps at the automatic pace (6 s) and redoing two or three clipped taps, each shown about 1.5 s after it; same as room_max_s, the other part that listens until enough claps are heard |
| `natural_read_s` | 30 | 待标定 | 工程起始值 | with manual phases, how long the natural reading lasts; the user reads the passage (about 12 s) again from the start until the part ends by itself. Together with the two word lists this gives the mouth-noise count about twice the speech of a 15 s reading, for a steadier rate. With automatic phases the reading stays click.analysis_window_s, so the host-test timeline is unchanged |
| `word_list_rounds` | 2 | 待标定 | 规格起始值 |  |
| `word_list_round_s` | 10 | 待标定 | 规格起始值 |  |
| `direction_take_s` | 3 | 待标定 | 规格起始值 |  |
| `notice_s` | 3 | 待标定 | 工程起始值 | with automatic phases, countdown shown before a phase or step restarts by itself; counted in samples. With manual phases the phase waits for the user to start it again |
| `restarts_max` | 3 | 待标定 | 工程起始值 | how many times one step may restart a phase by itself (soft taps that clipped or, with manual phases, were too few at the time limit; gated claps); after that it carries on and the analysis reports the retest |
| `realtime_ratio_max` | 1.5 | 待标定 | 工程起始值 | audio arriving faster than this multiple of real time means an offline render the host did not announce; the step is voided |
| `realtime_check_min_s` | 1 | 待标定 | 工程起始值 | wall-clock time before the mid-step speed check starts; the check at the end of a step always runs |
| `capture_buffer_s` | 4 | 待标定 | 工程起始值 | audio the capture ring holds while the worker is busy; a full ring voids the step as an overflow |
| `evidence_hop_min_s` | 0.002 | 待标定 | 工程起始值 | narrowest cell of a step's evidence envelope, rounded up to whole samples |
| `evidence_cells_max` | 8192 | 待标定 | 工程起始值 | most cells in one step's evidence envelope; longer steps merge whole narrow cells into wider ones |
| `evidence_events_max` | 200 | 待标定 | 工程起始值 | most plosive, sibilance and mouth-noise events in one step's evidence; the earliest are kept |
| `gain_min_voice_s` | 3 | 待标定 | 工程起始值 | with manual phases, voiced seconds the gain take needs before the user may end it; voiced frames follow the speech level rule of the noise group |
| `word_list_min_events` | 6 | 待标定 | 工程起始值 | with manual phases, syllables the plosive or the sibilant list needs before the user may end it, counted by that list's own analysis; the shortest list has six words |
| `natural_min_voice_s` | 20 | 待标定 | 工程起始值 | with manual phases, voiced seconds of natural reading before the user may end it; mouth noise is counted over the word lists and this reading. The reading lasts session.natural_read_s (30 s) and only about 70 % of natural reading counts as voiced, so an even reader gets here in the last few seconds and someone with long pauses not at all; the part then still ends at 30 s and mouth noise is counted over what was heard. Earlier, with a 15 s reading, the value was 8 s: on six natural-reading recordings every 15 s stretch reached 8 s but only 82 % reached 10 s (two thirds voiced, the same share as 20 s of 30 s). To be calibrated on more recordings |
| `direction_min_voice_s` | 1.5 | 待标定 | 工程起始值 | with manual phases, voiced seconds each direction take needs before the user may end it |
| `click_guard_s` | 0.3 | 待标定 | 工程起始值 | with manual phases, audio dropped after the user starts a phase and before the user ends it, so the mouse click is not analysed |
| `live_words_every_s` | 1 | 待标定 | 工程起始值 | with manual phases, how often a word list is re-analysed to count its syllables, until there are enough |

### `bandwidth`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `noise_fft_samples` | 4096 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 安静步 FFT 点数 |
| `noise_hop_frac` | 0.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 安静步跳距占窗长的比例 |
| `noise_min_frames` | 5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 至少需要的非零安静帧数 |
| `noise_quiet_frac` | 0.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 每带取最安静的帧比例 |
| `noise_from_hz` | 1000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 安静步搜索起始频带下缘 |
| `bands_per_octave` | 12 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 检测频带每倍频程的带数 |
| `top_nyquist_frac` | 0.985 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 检测频带网格上限相对奈奎斯特频率 |
| `cliff_window_bands` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 断崖两侧求中位数的带数 |
| `cliff_guard_bands` | 1 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 断崖两侧各自的保护带数 |
| `noise_min_step_db` | 8 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 安静步的最小断崖步高 |
| `stay_below_db` | 6 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 断崖上方需要保持的下降幅度 |
| `stay_frac` | 0.9 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 断崖上方需达到下降幅度的频带比例 |
| `cutoff_drop_db` | 6 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 截止频率插值使用的下降幅度上限 |
| `report_max_hz` | 17000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 可报告的最高截止频率 |
| `search_over_report_frac` | 1.05 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 断崖搜索上限相对报告上限的比例 |
| `margin_band_hz` | [6000, 18000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 安静步测量余量的频率范围 |
| `margin_top_nyquist_frac` | 0.9 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 测量余量的频率上限相对奈奎斯特频率 |
| `dither_bits` | 16 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 估计 TPDF 地板用的量化位数 |
| `noise_min_margin_db` | 10 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 可判定未发现断崖的最低余量 |

### `phrase`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `frame_ms` | 25 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 分析窗长 |
| `hop_ms` | 10 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 帧移 |
| `sample_rate_hz` | [8000, 768000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 允许的输入采样率范围 |
| `band_count` | 24 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 特征的固定 mel 带数 |
| `band_min_hz` | 50 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 最低频带边界 |
| `band_max_hz` | 10000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 最高频带边界上限 |
| `band_nyquist_frac` | 0.9 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 最高频带边界相对奈奎斯特频率的上限 |
| `mel_scale_hz` | 700 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | mel 频率映射的转折参数 |
| `fft_padding_factor` | 2 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | FFT 长度至少为帧长的倍数 |
| `activity_noise_percentile` | 5 | 待标定 | 工程起始值：合成信号验证，待实录标定 | 估这一遍底噪用的未削波帧电平百分位（朗读前后与词间停顿里只有底噪的帧） |
| `activity_over_noise_db` | 12 | 待标定 | 工程起始值：沿用原安静段余量，待实录标定 | 第 95 与低百分位相差至少这么多才算看得出底噪；看得出时活跃帧需高于底噪估计这么多（相差不到两倍取正中），看不出时改看有基频的帧数 |
| `activity_level_percentile` | 95 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 清洁帧的朗读电平参考百分位 |
| `activity_below_level_db` | 30 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 活跃帧最多低于朗读参考电平的差 |
| `pitch_pad_ms` | 10 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 基频分析在帧前后各扩多少，削波也按扩展窗排除 |
| `pitch_lowpass_hz` | 700 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 基频自相关前的低通截止频率 |
| `pitch_sample_rate_hz` | 6000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 基频分析近似采样率 |
| `pitch_range_hz` | [70, 400] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 搜索基频的范围 |
| `pitch_reference_hz` | 440 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 半音的零点 |
| `pitch_correlation_min` | 0.65 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 基频相关峰下限 |
| `pitch_peak_frac` | 0.9 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 可接受的相关峰相对最高峰的比例 |
| `shape_dynamic_range_db` | 65 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 对齐谱形的帧内动态范围 |
| `dtw_band_frac` | 0.22 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 对齐允许的相对进度差 |
| `dtw_activity_mismatch_db` | 12 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 对齐中仅一边为活跃帧时的代价 |
| `dtw_clipped_cost_db` | 6 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 对齐中有削波窗时的固定代价 |
| `dtw_warp_penalty_db` | 1 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 非对角步额外代价 |
| `dtw_cost_max_db` | 7.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 同句的归一化代价上限 |
| `min_clean_points` | 50 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 同句至少需要的干净有声路径点 |
| `low_band_hz` | [80, 250] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 低频比的分子 |
| `mid_band_hz` | [500, 2000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 低频比与高频比的分母 |
| `high_band_hz` | [4000, 10000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 高频比的分子 |
| `alpha_high_hz` | [1000, 5000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | alpha 比的分子 |
| `alpha_low_hz` | [50, 1000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | alpha 比的分母 |
| `tail_before_ms` | 100 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 词尾前能量窗 |
| `tail_min_active_ms` | 60 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 词尾前能量窗至少含多少活跃帧时长 |
| `tail_after_ms` | [50, 150] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 词尾后能量窗，整段至窗尾都需安静 |
| `tail_match_ms` | 80 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 对齐后词尾可匹配的最大时间差 |
| `rate_limit_min_log2` | 0.25 | 待标定 | 同一种读法前后两遍 90% 在 0.18 以内（约 13%），容差放宽一些，待实录核对 | 语速比的绝对二进制对数容差下限 |
| `variation_factor` | 2 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 参考两遍差值转成容差的乘数 |
| `level_limit_min_db` | 2.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | K 加权电平容差下限 |
| `low_limit_min_db` | 2.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 低频比容差下限 |
| `high_limit_min_db` | 2.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 高频比容差下限 |
| `alpha_limit_min_db` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | alpha 比容差下限 |
| `f0_limit_min_semitones` | 1 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 音高差容差下限（半音） |
| `room_limit_min_db` | 2 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 保留的词尾能量比容差下限，当前房间量只读数 |
| `distance_level_min_db` | 4 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 给出距离方向提示的最小绝对电平差 |
| `distance_low_support_db` | 1 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 低频比沿电平变化方向须超过的量 |
| `clip_sample_threshold` | 0.999 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 样本绝对幅度达到该值记削波，值为线性幅度 |
| `silence_drop_s` | 0.3 | 待标定 | 规格起始值 | 朗读段丢掉开头的时长，避开开始点击声 |
| `speech_min_s` | 1 | 待标定 | 规格起始值 | 朗读段最短有效时长（扣除开头 silence_drop_s 后计）；手动结束再扣除结尾 session.click_guard_s 后计 |
| `speech_max_s` | 15 | 待标定 | 规格起始值 | 朗读段最长时长，到上限自动结束 |
| `speech_end_silence_s` | 1 | 待标定 | 规格起始值 | 检测到朗读后持续安静这么久时自动结束朗读段 |
| `speech_vad_min_voice_s` | 0.6 | 待标定 | 规格起始值 | 允许安静自动结束之前最少连续有声时长，防止短暂杂音提前结束 |
| `speech_vad_floor_dbfs` | -65 | 待标定 | 规格起始值 | 朗读段有声帧与活跃帧判定的绝对电平下限（无安静段时托底，防止纯底噪被判成朗读） |
| `speech_vad_over_floor_db` | 12 | 待标定 | 工程起始值：沿用原安静段余量，待实录标定 | 会话有声门限高于本次运行最安静一窗的余量；最响与最安静一窗相差不到两倍余量时取两者正中，相差不到一倍余量时不算有声（与绝对下限取大） |
| `reference_rounds` | 2 | 待标定 | 规格起始值 | 建立参考句需要读的遍数 |

### `voice_bandwidth`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `nfft` | 1024 | 待标定 | 工程起始值：对拍参考实现的工程常量 | 参考实现的 FFT 帧长，单位为样本。 |
| `hop` | 256 | 待标定 | 工程起始值：对拍参考实现的工程常量 | 参考实现的帧移，单位为样本。 |
| `min_sample_rate_hz` | 40000 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 分析的最低采样率，按语料仿真及合成信号验证，待实录复核。 |
| `min_frames` | 2 | 待标定 | 工程起始值：对拍参考实现的工程常量 | 参考实现允许分析的最少完整帧数。 |
| `wide_band_hz` | [80, 20000] | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 区分活动与安静的频带，按语料仿真及合成信号验证，待实录复核。 |
| `mid_band_hz` | [4000, 7000] | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 人声谱比的中频带，按语料仿真及合成信号验证，待实录复核。 |
| `hf_band_hz` | [11000, 14000] | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 人声谱比的高频带，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_band_hz` | [3500, 7000] | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音检测频带，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_low_band_hz` | [200, 1500] | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音检测的低频对照带，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_mid_band_hz` | [1500, 3500] | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音检测的中频对照带，按语料仿真及合成信号验证，待实录复核。 |
| `active_pct` | 95 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 取强帧参考的宽带电平百分位，按语料仿真及合成信号验证，待实录复核。 |
| `active_within_db` | 15 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 活动帧允许低于强帧参考的最大电平差，按语料仿真及合成信号验证，待实录复核。 |
| `quiet_pct` | 20 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 安静帧电平的百分位上限，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_over_noise_ratio` | 10 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音带功率相对该带底噪的最小倍数，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_over_low_ratio` | 2 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音带功率相对低频对照带的最小倍数，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_over_mid_ratio` | 0.5 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音带功率相对中频对照带的最小倍数，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_min_ms` | 40 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 擦音段的最短长度，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_gap_ms` | 15 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 同一擦音段可跨过的最大空隙，按语料仿真及合成信号验证，待实录复核。 |
| `sibilant_min_frames` | 8 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 整段录音所需的最少擦音帧数，按语料仿真及合成信号验证，待实录复核。 |
| `noise_subtraction_floor_frac` | 0.05 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 扣底噪后保留的最小底噪比例，按语料仿真及合成信号验证，待实录复核。 |
| `db_floor_power` | 1e-30 | 待标定 | 工程起始值：对拍参考实现的工程常量 | 参考实现转换为 dB 前使用的绝对功率下限。 |
| `quiet_min_frames` | 20 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 底噪参考所需的最少安静帧数，按语料仿真及合成信号验证，待实录复核。 |
| `quiet_gap_min_db` | 15 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 活动帧相对安静帧所需的最小宽带电平差，只拦几乎没有动态的输入（全零、连续噪声）。仿真里有停顿的录音能下结论的最小差约 18 dB；25 dB 会在电平低 20 dB 时把约五分之一的音频路径截断判成不确定，而没有停顿时真正挡住误报的是判缺的中频余量门槛。待实录复核。 |
| `hf_ratio_boundary_db` | -32 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 扣底噪后的高频相对中频的档界，按语料仿真及合成信号验证，待实录复核。 |
| `dark_hint_below_db` | -26 | 合成验证 2026-12-06 | 公开朗读语料仿真（VCTK、AISHELL-3，216 位说话人，未滤波的自然嗓音，2 s 有效语音）与维护者的一支电脑摄像头话筒实录 | 人声高频判正常时，谱比低于此值给偏暗提示。自然嗓音低于此值的比例为名义电平 0.65%、低 10 dB 时 0.93%。摄像头话筒实录谱比在 −29 到 −31 dB，至少留 3 dB 余量。 |
| `lacking_margin_db` | 3 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 假设高频落在谱比档界，仍需高出高频底噪的余量，按语料仿真及合成信号验证，待实录复核。 |
| `ok_hf_over_noise_min_db` | 10 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 正常档要求高频高于高频底噪的最小余量，按语料仿真及合成信号验证，待实录复核。 |
| `cause_min_noise_power` | 1e-20 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 归因所需的两带底噪功率须分别大于此值，按语料仿真及合成信号验证，待实录复核。 |
| `cause_path_below_db` | -20 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 底噪谱比小于此值指向通路，按语料仿真及合成信号验证，待实录复核。 |
| `cause_mic_at_least_db` | -12 | 合成验证 2026-12-03 | 公开朗读语料仿真（VCTK、AISHELL-3，214 位说话人，按说话人交叉验证） | 底噪谱比达到此值指向话筒，按语料仿真及合成信号验证，待实录复核。 |
| `spectrum_nominal_hz` | [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000] | 合成验证 2026-12-04 | 工程起始值：IEC 1/3 倍频程名义频率栅格 | 30 段 1/3 倍频程人声频谱的名义中心频率，单位为 Hz。 |
| `spectrum_max_rate_frac` | 0.45 | 合成验证 2026-12-04 | 工程起始值：1/3 与 1/12 倍频程有效频段上限，避开奈奎斯特边沿 | 精确中心超过采样率该比例的频段输出 NaN，无量纲比例。 |
| `spectrum_ref_band_hz` | [200, 1000] | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 人声频谱相对电平参考段（取该频率范围内 1/3 倍频程人声频谱的最大值），单位为 Hz。 |
| `cutoff_noise_wide_min_dbfs` | -130 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 启用底噪路径截断检测所需的安静帧宽带平均电平下限（单位 dBFS），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_noise_mid_min_dbfs` | -125 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 启用底噪路径截断检测所需的安静帧中高频带中位数电平下限（单位 dBFS），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_trim_drop_min_db` | 18 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 裁剪高端平坦量化底前要求的低段峰值相对高端的最小落差（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_trim_floor_span_db` | 2.5 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 判定高端频段属于平坦量化底时允许高出末端频段的最大差值（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_trim_step_max_db` | 2 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 1/3 倍频程往低频裁剪平坦量化底时允许的最大相邻频段步差（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_hinge_base_hz` | 2000 | 合成验证 2026-12-04 | 工程起始值：1/6 倍频程候选拐点搜索栅格 | 1/6 倍频程候选拐点栅格的基准频率，单位为 Hz。 |
| `cutoff_hinge_steps_per_oct` | 6 | 合成验证 2026-12-04 | 工程起始值：1/6 倍频程候选拐点搜索栅格 | 候选拐点栅格每倍频程的步数，单位为步/倍频程。 |
| `cutoff_hinge_count` | 17 | 合成验证 2026-12-04 | 工程起始值：1/6 倍频程候选拐点搜索栅格 | 遍历评估的候选拐点总数（索引 1 至 17），单位为个。 |
| `cutoff_fit_min_left_points` | 2 | 合成验证 2026-12-04 | 工程起始值：两段折线最小二乘拟合的最少点数约束 | 1/3 倍频程底噪两段折线拟合中拐点及左侧至少保留的频段数，单位为个。 |
| `cutoff_fit_min_right_points` | 1 | 合成验证 2026-12-04 | 工程起始值：两段折线最小二乘拟合的最少点数约束 | 1/3 倍频程底噪两段折线拟合中拐点右侧至少保留的频段数，单位为个。 |
| `cutoff_fit_left_slope_max_db_oct` | 6 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 底噪折线拟合允许的最大通带斜率绝对值（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_search_hinge_frac` | 0.6 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 搜索 1/3 倍频程衰减穿越频率时相对拐点频率的下限比例（无量纲），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_attenuation_db` | 3 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 定义 1/3 倍频程路径截止频率时相对通带外推的衰减量（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_att_16k_min_db` | 12 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 判定路径截断所需的 16 kHz 外推衰减下限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_slope_diff_min_db_oct` | 12 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 判定路径截断所需的通带与止带斜率折转差下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_right_slope_min_db_oct` | 10 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 判定路径截断所需的止带滚降斜率下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_hinge_drop_min_db` | 8 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 判定底噪截断所需的拐点电平相对最高段底噪中位数的最小落差（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_hinge_max_hz` | 13500 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 1/3 倍频程路径截断允许的最高拟合拐点频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_detect_max_hz` | 15000 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 1/3 倍频程路径截断可报告的截止频率上限（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_speech_16k_max_db` | -25 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 确认路径截断时人声 16 kHz 相对 200 Hz–2.5 kHz 峰值的电平上限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `cutoff_lacking_below_hz` | 10000 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 低于此频率的路径截断判为缺高频、不低于此频率判为高频异常的分界频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `lacking_snr_below_db` | 10 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 回溯缺高频起点时高频段信噪比低于该值即视为不足（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `lacking_drop_below_db` | -20 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 回溯缺高频起点时高频段相对 3.15–6.3 kHz 峰值低于该值即视为不足（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `lacking_fallback_hz` | 11000 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 话筒或原因不明缺高频在 4–12.5 kHz 未回溯到连续不足段时的默认起点频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `tone_missing_cutoff_frac` | 0.95 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 缺高频或高频异常时精确中心达到缺失起点该比例及以上的频段标为缺失（无量纲），按语料仿真及合成信号验证，待实录复核。 |
| `tone_missing_band_hz` | [1250, 12500] | 合成验证 2026-12-08 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折）；下限按合成信号改到参考频带以上 | 检查人声深谷并标为缺失色调的名义频率范围（单位 Hz），按语料仿真及合成信号验证，待实录复核。下限是参考频带（200–1000 Hz）以上的第一段：基频以下本来就只有底噪，参考频带及以下的缺失只由低切判据着色，并总配着文字。 |
| `tone_missing_rel_below_db` | -52 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 频谱深谷检测中相对 200–1000 Hz 峰值低于该值即标为缺失色调（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `tone_ok_snr_min_db` | 10 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 频段标为正常色调所需的最小信噪比余量（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `tone_ok_rel_min_db` | -45 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 62 种条件 × 4 档电平 × 5 种底噪，调参与盲测按说话人分两折） | 频段标为正常色调所需的相对 200–1000 Hz 峰值最低电平（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_fit_min_left_points` | 6 | 合成验证 2026-12-04 | 工程起始值：1/12 倍频程两段折线最小二乘拟合的最少点数约束 | 1/12 倍频程上端截止折线拟合中拐点及左侧至少保留的频段数，单位为个。 |
| `topcut_noise_mid_max_hz` | 6683 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程底噪悬崖检测检查中段底噪门槛的频率上限（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_low_max_hz` | 10593 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程裁剪平坦底前取低段最大电平的频率上限（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_trim_min_hz` | 10593 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程底噪平坦量化底裁剪允许回退到的最低频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_trim_min_hz` | 11220 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程说话谱底噪裁剪与平坦尾裁剪允许回退到的最低频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_hinge_search_min_hz` | 8913 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程上端截止折线拟合搜索候选拐点的最低频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_hinge_search_max_hz` | 16788 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程底噪悬崖折线拟合搜索候选拐点的最高频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_hinge_search_max_hz` | 15849 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程说话谱上端截止折线拟合搜索候选拐点的最高频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_left_snr_max_hz` | 8913 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止计算左侧信噪比与人声参考中位数的频率上限（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_high_noise_min_hz` | 14125 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止计算高端底噪中位数以评估余量的起始频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_att_16k_hz` | 15849 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止读取 16 kHz 档外推衰减所对应的 1/12 倍频程中心频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_speech_top_min_hz` | 17783 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 确认底噪悬崖时计算顶端人声中位数电平的起始频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_trim_step_max_db` | 1.5 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程底噪中位数裁剪平坦量化底时允许的最大相邻频段步差（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_fit_min_right_points` | 2 | 合成验证 2026-12-04 | 工程起始值：1/12 倍频程两段折线最小二乘拟合的最少点数约束 | 1/12 倍频程底噪悬崖折线拟合中拐点右侧至少保留的频段数，单位为个。 |
| `topcut_noise_search_hinge_frac` | 0.7 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 搜索 1/12 倍频程底噪衰减穿越频率时相对拐点频率的下限比例（无量纲），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_attenuation_db` | 6 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 定义 1/12 倍频程底噪截止频率时相对通带外推的衰减量（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_att_top_min_db` | 10.5 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 判定 1/12 倍频程底噪悬崖所需的最高段（18.8 kHz）外推衰减下限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_slope_diff_min_db_oct` | 15 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 判定 1/12 倍频程底噪悬崖所需的通带与止带斜率折转差下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_right_slope_min_db_oct` | 15 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 判定 1/12 倍频程底噪悬崖所需的止带滚降斜率下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_speech_top_max_db` | -28 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 确认底噪悬崖时顶端人声中位数相对 200–1000 Hz 峰值的电平上限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_noise_confirm_speech_top_max_db` | -50 | 合成验证 2026-12-05 | 合成验证：高底噪且底噪自身高频下滑时的误报复核 | 步骤 3b 人声顶端确认分支 A 要求 17.8–18.8 kHz 人声中位数相对 200–1000 Hz 峰值的电平上限（单位 dB），待实录复核。 |
| `topcut_noise_confirm_speech_drop_min_db` | 25 | 合成验证 2026-12-05 | 合成验证：高底噪且底噪自身高频下滑时的误报复核 | 步骤 3b 人声顶端确认分支 A 要求 4.0–8.9 kHz 相对 17.8–18.8 kHz 的人声中位数跌落幅度下限（单位 dB），待实录复核。 |
| `topcut_noise_confirm_top_snr_max_db` | 6 | 合成验证 2026-12-05 | 合成验证：高底噪且底噪自身高频下滑时的误报复核 | 步骤 3b 人声顶端确认分支 B 允许 17.8–18.8 kHz 顶端信噪比不超过该值即确认截断（单位 dB），待实录复核。 |
| `topcut_noise_aa_min_hz` | 15750 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 底噪悬崖截止达到该频率即判定为抗混叠屏蔽而非路径截断的下限频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_snr_valid_min_db` | 3 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程说话谱执行扣底噪且免于高端底噪裁剪所需的带内信噪比下限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_denoise_floor_frac` | 0.25 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程有效说话频段扣底噪后保留的最小底噪功率比例（无量纲），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_trim_step_max_db` | 1.2 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 1/12 倍频程去噪说话谱裁剪平坦尾时允许的最大相邻频段步差（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_fit_min_right_points` | 3 | 合成验证 2026-12-04 | 工程起始值：1/12 倍频程两段折线最小二乘拟合的最少点数约束 | 1/12 倍频程说话谱上端截止折线拟合中拐点右侧至少保留的频段数，单位为个。 |
| `topcut_speech_left_slope_min_db_oct` | -18 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止折线拟合允许的通带斜率下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_left_slope_max_db_oct` | 3 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止折线拟合允许的通带斜率上限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_nat_slope_cap_db_oct` | -10 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 测算说话谱上端截止穿越频率时对自然通带斜率施加的上限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_search_hinge_frac` | 0.75 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 搜索说话谱上端截止穿越频率时相对拐点频率的下限比例（无量纲），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_attenuation_db` | 9 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 定义说话谱上端截止频率时相对自然斜率外推的衰减量（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_left_snr_min_db` | 24 | 实录标定 2026-12-06 | 实录标定（2026-12）：在公开朗读语料仿真（VCTK、AISHELL-3）的基础上用公开实录语料复核，DAPS 2600 个窗口与 VibraVox 216 段全部重算，被步骤 6 判出的合成行重建 16188 行。取 15 时 DAPS 有 25 个窗口误报，都是同一位说话人自身高频陡降又用偏暗的设备录音，取 24 时全部消失；24 是按这 25 个窗口选的，属样本内验证，没有留出集，不能当作对其他说话人与设备也成立的证明。底噪抬高 3、6、9 dB 的压力测试里误报只剩 2/88、13/145、66/184，底噪抬高 9 dB 时仍约 36% 误报；代价是合成正类检出损失 1.64%。取 22 时损失 1.03%，但底噪抬高 6、9 dB 时误报仍剩 31%、60%。还缺真实话筒上端截止的实录正例，正类损失只在合成行上量过 | 检测说话谱上端截止所需的左侧频段中位信噪比下限（单位 dB），按语料仿真及公开实录语料复核；左侧信噪比不够高时，说话人自身高频陡降加设备偏暗与真截止分不开。 |
| `topcut_speech_headroom_min_db` | 22 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 检测说话谱上端截止所需的左侧人声中位数高出高端底噪中位数的余量下限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_slope_diff_min_db_oct` | 28 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 检测说话谱上端截止所需的有效斜率折转差下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_right_slope_min_db_oct` | 34 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 检测说话谱上端截止所需的止带滚降斜率下限（单位 dB/oct），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_att_bot_min_db` | 20 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 检测说话谱上端截止所需的裁剪上界处外推衰减下限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_att_16k_min_db` | 6 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 检测说话谱上端截止所需的 16 kHz 档外推衰减下限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_bot_rel_max_db` | -52 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 确认说话谱上端截止时裁剪上界去噪人声相对 200–1000 Hz 峰值的电平上限（单位 dB），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_hinge_max_hz` | 14800 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止允许的最高拟合拐点频率（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `topcut_speech_detect_max_hz` | 16200 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 51 种条件 × 4 档电平 × 5 种底噪，另加 44.1 kHz 边界集，调参与盲测按说话人分两折） | 说话谱上端截止可报告的截止频率上限（单位 Hz），按语料仿真及合成信号验证，待实录复核。 |
| `pause_guard_floor_pct` | 2 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护提取洁净安静帧时取宽带帧电平底噪参考的百分位，单位为百分位（%）。 |
| `pause_guard_floor_margin_db` | 8 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护候选安静帧允许高出底噪百分位的最大宽带电平差，单位为 dB。 |
| `pause_guard_min_run_ms` | 200 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护要求洁净安静帧连续段达到的最短时长，单位为 ms。 |
| `pause_guard_max_gap_frames` | 1 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护扫描连续安静段时允许合并的最大断口长度，单位为帧。 |
| `pause_guard_wdb_std_max_db` | 3.5 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护宽带平稳门允许洁净安静帧宽带电平标准差的上限，单位为 dB。 |
| `pause_guard_iqr_band_hz` | [200, 3150] | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护分频段平稳门统计各 1/3 倍频程段四分位距中位数的名义中心频率范围，单位为 Hz。 |
| `pause_guard_band_iqr_max_db` | 8 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护分频段平稳门允许 200–3150 Hz 各段四分位距中位数的上限，单位为 dB。 |
| `pause_guard_vshare_voice_band_hz` | [200, 1000] | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护非人声低频谱形门计算 4 kHz 以内人声能量占比的分子频带，单位为 Hz。 |
| `pause_guard_vshare_total_band_hz` | [80, 4000] | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护非人声低频谱形门计算 4 kHz 以内人声能量占比的分母频带，单位为 Hz。 |
| `pause_guard_vshare_4k_max_db` | -3.2 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 停顿防护非人声低频谱形门允许洁净安静帧 200–1000 Hz 相对 80–4000 Hz 功率占比的上限，单位为 dB。 |
| `pause_guard_low_level_diff_db` | 2 | 合成验证 2026-12-04 | 公开朗读语料仿真（VCTK、AISHELL-3，80 位说话人 × 5 种停顿结构 × 9 种条件 × 4 档电平 × 5 种底噪，按说话人分两折） | 步骤 8 本该报低电平时，最低 20% 安静帧宽带均值高于洁净安静帧超过该值即改报缺少停顿，单位为 dB。 |
| `path_confirm_below_div` | [2, 1.26] | 合成验证 2026-12-06 | 合成验证：停顿被频谱型降噪压低高频时的合成复核 | 步骤 3a 人声落差确认的截止下方参考段：精确中心落在 [cutoffHz / 前项, cutoffHz / 后项] 内的 1/3 倍频程人声段（两项都是无量纲除数）。 |
| `path_confirm_above_mult` | [1.26, 2.52] | 合成验证 2026-12-06 | 合成验证：停顿被频谱型降噪压低高频时的合成复核 | 步骤 3a 人声落差确认的截止上方段：精确中心落在 [前项 × cutoffHz, 后项 × cutoffHz] 内且有效的 1/3 倍频程人声段（两项都是无量纲倍数）。 |
| `path_confirm_drop_min_db` | 15 | 合成验证 2026-12-06 | 合成验证：停顿被频谱型降噪压低高频时的合成复核 | 步骤 3a 判路径截断前，截止下方与上方人声段中位数之差的下限（单位 dB）；不足时 3a 不触发、继续往后判，避免只压停顿高频的降噪造成假断崖。待实录复核。 |
| `edge_dead_max_db` | 0.5 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 死带判据：1/3 倍频程人声谱减底噪谱不超过该值即视为人声不再高出停顿（单位 dB）。 |
| `edge_dead_min_db` | -0.5 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 死带内人声谱减底噪谱的下限（单位 dB）；明显为负说明停顿底噪与说话时不一致，不报。 |
| `edge_dead_min_bands` | 2 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 死带（连到最高有效段）至少包含的 1/3 倍频程段数，单位为个。 |
| `edge_dead_start_hz` | [4000, 10000] | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 死带起点允许的 1/3 倍频程名义中心范围（单位 Hz，起点往下一段即 3.15–8 kHz 是过渡带）；起点更高时与正常人声高频被嘶声盖住分不开，不报。 |
| `edge_alive2_min_db` | 10 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 死带起点往下第二段的人声谱减底噪谱下限（单位 dB；往下第一段是过渡带，不设限）。 |
| `edge_alive3_min_db` | 12 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 死带起点往下第三段的人声谱减底噪谱下限（单位 dB）。 |
| `edge_mid_band_hz` | [1000, 2500] | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 中频信噪比取中位数的 1/3 倍频程名义中心范围（单位 Hz）。 |
| `edge_mid_snr_min_db` | 30 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 要求中频段人声谱减底噪谱中位数的下限（单位 dB）；合成负类零误报的最宽值约 27 dB，留 3 dB 余量。待实录复核。 |
| `edge_cross_frac` | 0.5 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 3c 截止估计：在死带起点往下第二段到死带起点之间，按频率对数线性插值人声谱减底噪谱降到第二段数值乘以该比例处（无量纲）。 |
| `ok_veto_min_hz` | 16000 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 7 否决检查的最低 1/3 倍频程名义中心（单位 Hz），从该段起到最高有效段都参与。 |
| `ok_veto_top_snr_max_db` | 0.5 | 合成验证 2026-12-06 | 合成验证：截止上方叠加残留嘶声时的合成复核 | 步骤 7 本应判正常时，参与否决的各段人声谱减底噪谱都不超过该值就改报高频被底噪盖住（单位 dB）。 |
| `nopause_m58_band_hz` | [5000, 8000] | 合成验证 2026-12-06 | 合成验证：无可靠停顿时极端缺高频的合成与实录复核 | 步骤 9（不依赖停顿的极端缺高频，只在距离步生效）第一组 1/3 倍频程名义中心范围（单位 Hz），取人声谱中位数。 |
| `nopause_m1012_band_hz` | [10000, 12500] | 合成验证 2026-12-06 | 合成验证：无可靠停顿时极端缺高频的合成与实录复核 | 步骤 9（不依赖停顿的极端缺高频，只在距离步生效）第二组 1/3 倍频程名义中心范围（单位 Hz），取有效段的人声谱中位数；全部无效时只看第一组。 |
| `nopause_lacking_rel_max_db` | -55 | 合成验证 2026-12-06 | 合成验证：无可靠停顿时极端缺高频的合成与实录复核 | 步骤 9（只在距离步生效）本要报测不出（缺少停顿、低电平、擦音不足）时，两组人声谱中位数相对 200–1000 Hz 峰值都不高于该值即判缺高频（单位 dB）；负类最暗约 −50.5 dB，留 4.5 dB 余量。 |

### `lowcut`

| 名称 | 值 | 状态 | 依据 | 说明 |
|---|---|---|---|---|
| `min_voiced_frames` | 8 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 进入人声判定所需的最少有声分析帧数。 |
| `fit_noise_smoothing_min_points` | 6 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 裁去底噪谱低端平尾后，至少保留的拟合点数。 |
| `fit_speech_trim_min_points` | 6 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 裁去人声谱低端遮蔽或平尾后，至少保留的拟合点数。 |
| `fit_harmonic_trim_min_points` | 5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 裁去谐波曲线低端低信噪比点后，至少保留的拟合点数。 |
| `fit_noise_hinge_bins` | [10, 25] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 底噪谱拟合的候选拐点范围，单位为从 0 起算的 1/6 倍频程网格下标，两端都包含。 |
| `fit_speech_hinge_bins` | [8, 25] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 去噪人声谱拟合的候选拐点范围，单位为从 0 起算的 1/6 倍频程网格下标，两端都包含。 |
| `fit_harmonic_hinge_bins` | [9, 25] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 谐波曲线拟合的候选拐点范围，单位为从 0 起算的 1/6 倍频程网格下标，两端都包含。 |
| `fit_min_left_points` | 2 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 各折线拟合的拐点左侧最少点数，含拐点。 |
| `fit_min_right_points` | 4 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 底噪谱和去噪人声谱拟合的拐点右侧最少点数，含拐点。 |
| `fit_harmonic_min_right_points` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 谐波曲线拟合的拐点右侧最少点数，含拐点。 |
| `harmonic_inlier_min_frames` | 5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 有声帧中基频落在纳入范围内的最少帧数，达到时只用这些帧统计谐波。 |
| `min_sample_rate_hz` | 8000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `small_fft_max_rate_hz` | 12000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | FFT 档位边界，第一档的采样率上限（含）。 |
| `large_fft_min_rate_hz` | 24000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | FFT 档位边界，第三档的采样率下限（含）。 |
| `large_fft_max_rate_hz` | 96000 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | FFT 档位边界，第三档的采样率上限（含）。严格超过此值用第四档。 |
| `nfft` | [1024, 2048, 4096, 8192] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 四档 FFT 窗长，单位为样本，按采样率从低到高排列。 |
| `hop` | [256, 512, 1024, 2048] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 四档分析帧移，单位为样本，与窗长逐项对应。 |
| `min_frames` | 10 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 开始低频分析所需的最少完整分析帧数。 |
| `wide_band_hz` | [80, 20000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `max_rate_fraction` | 0.45 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 可用频率上界与采样率的比值。 |
| `mid_ref_band_hz` | [398, 1000] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 1/6 倍频程中频参考段首尾的名义中心频率，两端都包含。 |
| `active_pct` | 95 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 完整帧宽带电平的百分位（0–100），用于确定活动门限。 |
| `active_within_db` | 15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `quiet_pct` | 20 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 完整帧宽带电平的百分位（0–100），不高于该电平的帧用于初估底噪。 |
| `clean_min_frames` | 4 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 用于洁净底噪估计的最少洁净分析帧数，还需满足停顿防护的时长门。 |
| `clean_noise_advantage_db` | 1 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `min_active_frames` | 5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 估计人声谱所需的最少活动分析帧数。 |
| `min_quiet_frames` | 5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 初估底噪谱所需的最少安静分析帧数。 |
| `min_quiet_gap_db` | 12 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `db_floor_power` | 1e-30 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 转 dB 前的最小线性功率或功率比，以及白化谱自相关归一化分母的下限。 |
| `wacf_band_hz` | [70, 2600] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `wacf_fft` | 1024 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 白化谱自相关逆 FFT 的起始点数，受分析窗长限制，频带容纳不下时翻倍。 |
| `wacf_min_bins` | 10 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 白化谱自相关频带所含 FFT 频点数的排除门，必须多于此值。 |
| `pitch_range_hz` | [75, 360] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `wacf_floor_fraction` | 0.0001 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 白化频带内峰值功率谱密度的比例，用作底噪下限的一部分。 |
| `wacf_noise_ratio` | 2.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 白化频点从功率谱密度中扣除的底噪倍数。 |
| `wacf_peak_min` | 0.25 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 有效自相关峰的下限，峰高以零时延自相关值归一。 |
| `wacf_first_peak_fraction` | 0.88 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 选首个局部自相关峰时，峰高至少占候选最大峰的比例。 |
| `pitch_min_frames` | 6 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 报告基频中位数所需的最少有声分析帧数。 |
| `pitch_inlier_ratio` | [0.6, 1.65] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 纳入谐波统计的逐帧基频与基频中位数之比的范围，两端都包含。 |
| `harmonic_count` | 8 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 逐帧最多检查的谐波个数，含基频。 |
| `harmonic_max_hz` | 1600 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_ref_hz` | [350, 1250] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_ref_min_snr_db` | 8 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_min_valid` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 逐帧进入谐波统计所需的最少有效谐波数。 |
| `harmonic_min_frames` | 5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 形成谐波曲线所需的最少有效分析帧数。 |
| `harmonic_bin_min_count` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 1/6 倍频程网格每段取中位数所需的最少谐波观测点数。 |
| `harmonic_noise_fraction` | 0.1 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 谐波线性功率扣除底噪后的下限，以同一谐波的底噪功率为基准。 |
| `band_min_snr_db` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `band_noise_fraction` | 0.25 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 频带线性功率扣除底噪后的下限，以同一频带的底噪功率为基准。 |
| `noise_fit_min_hz` | 50 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `noise_passband_min_db` | -125 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `noise_tail_rise_db` | 18 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `noise_tail_from_start_db` | 2.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `noise_tail_step_db` | 1.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `speech_fit_min_hz` | 50 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `speech_fit_f0_ratio` | 0.72 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 去噪人声谱拟合下界相对基频的倍数，同时受固定下界约束。 |
| `speech_fit_max_hz` | 1122 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `speech_tail_rise_db` | 15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `speech_tail_step_db` | 2 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `speech_tail_from_start_db` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_fit_max_hz` | 1259 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `fit_edge_ratio` | [0.98, 1.02] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 去噪人声谱拟合频率下界和上界的放宽倍数，谐波曲线使用上界倍数。 |
| `fit_hinge_min_ratio` | 1.15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 拟合拐点频率必须高于首个有效拟合点频率的这个倍数。 |
| `fit_noise_right_slope_db_oct` | [-8, 6] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 底噪谱折线拐点右侧允许的斜率范围，单位为 dB/倍频程。 |
| `fit_voice_right_slope_db_oct` | [-12, 8] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 去噪人声谱和谐波曲线折线拐点右侧允许的斜率范围，单位为 dB/倍频程。 |
| `fit_crossing_start_ratio` | 1.4 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 向低频搜索衰减交点时，搜索起始频率相对拐点频率的倍数。 |
| `fit_crossing_db` | 3 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `lowcut_min_hz` | 260 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 维护者定的报告下限 |
| `path_fit_min_hz` | 235 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `path_min_slope_db_oct` | 15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 链路低频缺失要求底噪谱折线左段达到的最小斜率，单位为 dB/倍频程。 |
| `path_min_attenuation_db` | 14 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `pause_vshare_max_db` | -2 | 待标定 | 工程起始值：合成信号与一段经降调、300 Hz 高通处理的真实朗读的验证，待实录标定 | 底噪判据的停顿防护里，洁净安静帧 200–1000 Hz 相对 200–4000 Hz 功率占比的上限，单位为 dB。分母不含 200 Hz 以下，低切只会让占比变小；朗读人声的活动帧自身约为 −1 到 −2 dB。 |
| `voice_fit_min_hz` | 230 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `voice_min_f0_ratio` | 1.15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 低频缺失的截止频率（人声判据与底噪判据）至少为基频的这个倍数。 |
| `high_f0_hz` | 200 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `check_min_hz` | 200 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `check_upper_ratio` | 1.12 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 辅助检查频率相对主检查频率的倍数。 |
| `check_min_headroom_db` | 20 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `check_max_rel_db` | -11 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `check_upper_max_rel_db` | -8.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_local_ratio` | [0.84, 1.19] | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 参与局部谐波平均的频带中心相对主检查频率的比值范围。 |
| `harmonic_local_max_db` | -7.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_fundamental_max_db` | -13 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `voice_min_slope_db_oct` | 15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 人声低频缺失要求人声谱或谐波曲线折线左段达到的最小斜率，单位为 dB/倍频程。 |
| `speech_guard_min_slope_db_oct` | 12.5 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 有去噪人声谱拟合时，谐波证据还需其折线左段达到此斜率，单位为 dB/倍频程。 |
| `speech_min_attenuation_db` | 14 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `harmonic_min_attenuation_db` | 15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `ok_min_snr_db` | 10 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `masked_mid_min_snr_db` | 15 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
| `tint_min_f0_ratio` | 0.89 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 频谱上色的中心频率下界相对基频的倍数。 |
| `tint_max_cutoff_ratio` | 1.05 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 | 频谱上色的中心频率上界相对低频截止频率的倍数。 |
| `tint_fallback_hz` | 100 | 待标定 | 工程起始值：合成信号与几条真实话筒链路的验证，待实录标定 |  |
<!-- thresholds:end -->
<!-- prettier-ignore-end -->
