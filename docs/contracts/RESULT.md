status: frozen

# Result 契约

定义在 `src/core/result/`（`Enums.h`、`Results.h`、`Results.cpp`），不依赖 JUCE。测试：`tests/contracts/result_test.cpp`。

## 形状

每项结果是 `Result<Measures, Verdict>`，四块：

| 块           | 内容                                                    | 规则                                                                                                                                     |
| ------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `measures`   | 连续量：dB、Hz、秒、次数、比值                          | double 精度，只放数值和少量标志。`isMeasures` 静态断言只能查可平凡复制和标准布局，成员是否全是数值靠评审和 golden；**golden 只锁这一块** |
| `verdict`    | 档位判定                                                | 由 measures 加 `thresholds.json` 的阈值得出；改阈值只动 verdict，不动 measures 与 golden                                                 |
| `confidence` | `Reliability`（`trusted` 或 `retest`）加 `RetestReason` | `trusted` 时原因必为 `none`；`retest` 的原因不会是 `none`（构造时 `none` 换成 `ambiguous`），`isConsistent` 检查这两条                   |
| `evidence`   | `EvidenceMark` 列表：时间段、频率、电平                 | 给证据波形与详情用；时间是相对该步开始的采样计时                                                                                         |

`AllResults` 是 Session 持有的全部结果，没做过的步骤是空。过期由步骤状态（`StepStatus::Stale`）表达，结果本身不改。
分析函数的形状是 `analyseX(samples, sr, ctx) -> XResult`，纯函数。

## 各项结果

“进最该改”一栏：无信号与数字削波固定在前；其余按 影响 × 置信度 ÷ 修改代价 排序，低置信不进候选。影响与代价的表在 `thresholds.json` 的 `priority` 分组；过期的结果也不进候选；排好的顺序在桥快照的 `fixes`（见 `BRIDGE.md`）。

| 结果                            | 档位字段                                                                                                                                           | 要点                                                                                                                                                                                                                                                                                                                                                        | 进最该改                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `noSignal`                      | `state`：等你出声、信号正常、没有回调、从一开始全零、之前有信号后来全零、极低不上升、几乎没有声音                                                                | 接通观察和测量步全零停测（分析的那一路始终全零或同一个直流值且达到 `no_signal.strict_zero_window_s` 秒）都能给出诊断；幅度不超过 `no_signal.silent_amplitude` 的样本当作 0。整个观察窗最响一帧去掉直流后低于 `no_signal.near_silence_dbfs` 时是几乎没有声音（`near-silence`），不看起伏；极低不上升也按去掉直流后的电平和起伏判。`measures` 仍按原样本算。没收到音频的三种与几乎没有声音红（主按钮禁用），极低琥珀（主按钮可点）；文案一律写“可能”。“没有回调”时没有样本，由编辑器的定时器按墙钟判断，秒数在桥快照的 `connect.callbackAgeSec`，不进 `measures`，golden 因此不依赖时序                                                                                                                                               | 固定在前                     |
| `channels`                      | `kind`、`statusL/R`、`analysedChannel`                                                                                                             | 只在立体声轨上做；五种提示都琥珀，不拦测试；分析哪一路由 `analysedChannel` 给出，不把两路相加                                                                                                                                                                                                                                                               | 否                           |
| `gain`                          | `band`、`digitalClip`、`maybeFlatTop`                                                                                                              | **数字削波次数与模拟平顶处数分开计数**；数字削波红并点亮削波灯；平顶只到琥珀“可能削波”，不点灯、不单独变红；样本峰值低于 `gain.flat_min_peak_dbfs` 的声道不查平顶（处数为 0）                                                                                                                                                                               | 数字削波固定在前，其余按排序 |
| `noise`                         | `band`（A 加权 SNR 唯一分档依据）                                                                                                                  | 绝对 dBFS 只作信息，不分档                                                                                                                                                                                                                                                                                                                                  | 按排序                       |
| `hum`                           | `kind`（hum、buzz、whistle）、`slight`                                                                                                             | 频率、高出本底 dB、占噪声能量 %。严重度看 `overFloorDb`（最强谐波高出周围本底多少）与 `levelDbfs`（电流声电平）：前者低于 `hum.slight_below_over_floor_db`、或后者低于 `hum.slight_below_dbfs`，仍报，标“轻微”；占比只作信息，不定严重度。啸叫只查 2 kHz 到 `hum.whistle_max_hz`、自身功率不低于 `hum.whistle_min_dbfs` 的窄峰                              | 轻微不进                     |
| `deviceProcessing`              | `detected`                                                                                                                                         | 只作横幅；极低不上升态下不显示                                                                                                                                                                                                                                                                                                                              | 否                           |
| `reverb`                        | `band`（`gated`）                                                                                                                                  | 拍手算。T20 门限只作废那一下的那个频带，`gated` 表示作废太多、主指标给不出；给不出值的频带 `t20Sec` 为 0。房间建议只看它：干、正常不提，偏混与很混给建议（`src/core/decide`）                                                                                                                                                                               | 偏混、很混按排序             |
| `directRatio`                   | `severity`（`lowerBoundOnly`、`graded`）                                                                                                           | 拍手算，只用没削波的几下，尾部测不到时只报下限（真值只会更高）。按两条经验值线分三档（越高越好），见下文“三档与推荐距离”；只有下限、且下限低于优秀的线时不分档（`graded` 为 `false`）。拍手相对扫频真值的偏移随房间与位置变化，线是经验值，不是标准。读数也用于重测位置之后的“上次 → 现在”                                                                  | 否                           |
| `plosive`、`sibilance`、`click` | `severity`（`lowSensitivity`、`highBandDisabled`、齿音的 `graded`）                                                                                | 三项各按两条经验值线分三档，`light`、`moderate`、`heavy` 就是优秀、一般、较差，见下文“三档与推荐距离”。喷麦取一遍字表里最重的一下，另给超过两条线的音节数；齿音按 6-12 kHz 对元音的比值，比不了时不分档（`graded` 为 `false`）；口水音按每分钟次数。喷麦的读数与齿音固定增益下的绝对电平也供重测位置之后的“上次 → 现在”。三项各给最响一次的峰值 `loudestDbfs`（dBFS，电平管外的圆点，不分档） | 否                           |
| `direction`                     | `kind`                                                                                                                                             | 只回答“当前方向是不是最响”；亮度只显示、不参与判断；放反要重测那一对确认；没测过不算问题。比较之前先过电平保护：任何一遍削波或真峰值过高，`kind` 为 `uncertain`、置信度 `retest` 加 `clipped`；正面那一遍太小或与自己的安静分不开，置信度 `retest` 加 `too-quiet`（见 `docs/contract-changes/20261130-direction-first.md`）                                 | 两次的差都 ≥10 dB 才进       |
| `distance`                      | `kind`（`drSign`、`plosiveSign`、`sibilanceSign`）                                                                                                 | 由别的结果合成（`src/core/decide`），不给绝对判断，置信度恒为可信、不确定写在 `kind` 里。第一次测试只有 `maybe-too-far` 这条弱提示（当前、可信的噪声档位为差，且有当前、可信的 T20）；重测位置之后按 D/R、喷麦、齿音的“上次 → 现在”给 `closer`、`farther`、`no-change`，方向不一致为 `conflicting`。阈值在 `thresholds.json` 的 `distance` 分组，规则见下文 | 否                           |
| `bandwidth`                     | `state`（`unknown`、`ok`、`cutoff`、`lacking`）、`source`（`noise`、`speech`、`sentence`）                                                         | 人声高频是否偏少、是否在 10–16 kHz 出现截止（`cutoff`，原因 `path`、`mic` 或为空 `unknown`），或底噪是否出现断崖。给人声的归因、截止频率、缺失起点、30 段 1/3 倍频程频谱与每段色调，或底噪的截止频率、测量余量与固定频带电平。置信度为 `trusted`，可测性由 `state` 表示                                                                                     | 否                           |
| `phrase`                        | `state`（`unknown`、`rejected`、`consistent`、`different`）、`unknownReason`、`hint`（`none`、`closer`、`farther`；`gain-changed` 已停用不再产出） | 参考句对照结果，独立页面不进步骤条。给电平/低频/高频/高低频斜率/基频/房间/语速差值、`takeIndex`、各项容差（缺测为 NaN，快照写 null）和七个逐项状态 `checkStatuses`。新对照结果覆盖旧结果，建参考成功清掉旧对照结果                                                                                                                                          | 否                           |

### 人声高频与底噪断崖

连接页显示最近一次例句尝试，报告与电平卡使用合成后的区段结论。安静结果页只画独立底噪测量的断崖，
位置结果页只显示来自本次朗读且未过期的人声结论。

- 接通收完有信号的一轮后，按无信号诊断选出的较响声道分析。位置步合并喷麦字表、齿音字表与自然朗读做人声补测。
  收尾分析在工作线程执行。只认人声的频谱与停顿，例句的内容不影响算法。
- 人声分析同时输出 25 Hz–20 kHz 共 30 段 1/3 倍频程的人声与底噪频谱（超过 `0.45 × fs` 的段为 NaN）、
  每段色调（`SpectrumTone`：`none`、`ok`、`missing`）、检出的截止频率 `cutoffHz`（未检出为 0）
  以及缺失起点 `lackingFromHz`（供后续频谱图着色与标注；非缺高频/高频异常时为 0）。
  路径截断低于 10 kHz 判 `lacking`（原因 `path`）；截止在 10–16 kHz 判 `cutoff`（“高频发现异常”，原因 `path`、`mic`，
  或者在没有可靠停顿、无法区分话筒和音频路径时原因可为空，即 `unknown`）。
- 缺少可靠停顿时的不确定理由 `no-pause` 也包括最低 20% 安静帧混进人声的情况：当录音缺少连续平稳的非人声底噪段，
  或安静帧宽带电平明显高于干净停顿段而落入低电平分支时，改报 `no-pause` 而非 `low-level`。
- 安静结果的 `marginDb` 是相对 16 位 TPDF 地板的余量。`levelDb` 是从 1 kHz 开始的 26 个 1/6 倍频程频带的功率电平（dBFS）。
  带上缘最多到奈奎斯特频率，无读数的带为 −300 dBFS。人声结果和没有选中结论的 `unknown` 不带这两个底噪读数：`marginDb` 为 0，`levelDb` 各带为 −300 dBFS。
- 连接观察按初始窗口收集，无信号诊断继续看整轮。尾部 0.3 秒内检测到活动则延长，连续安静 0.4 秒或额外收到 4 秒即结束。

### 距离标尺的前后对比

- 读数：D/R 取 `drDb`；喷麦取 `worstRatioDb`；齿音取 `highDb`，两次里有一次 `highBandDisabled` 时两次都取 `midHighDb`。
  上一次是 `previous` 里的那一项（被这一次位置步换下来的），有一边要再测的那项不比。
- 一项“现在减上次”超过它的分辨力（`distance.dr_resolution_db`、`plosive_resolution_db`、`sibilance_resolution_db`）算一个方向的迹象，
  值越大越近；不超过算没有明显变化。D/R 只知道下限的一边真值只会更高：上次是下限时“更近”说不出，这次是下限时“更远”说不出，
  定不了的记 `not-compared`。
- 两次位置步之间（含其中一次进行中）报过调增益或声道布局变了：齿音记 `gain-changed`，不比；报过换房间：三项都记 `room-changed`。
  这两种只记在两次都有读数的项上；缺上次或这次读数的项仍是 `not-compared`（比如第一次位置步没有上次，换没换房间都谈不上作废）。
- 三项一项都比不了时，回到第一次的规则：有弱提示就是 `maybe-too-far`，否则 `unknown`。
- `empiricalLimitM` 是按 T20 估的经验距离上限：`limit_critical_frac × critical_distance_coef × √(source_directivity × room_volume_m3 / T20)`，
  房间体积与指向性取典型值，是经验值；没有当前、可信的 T20 时为 0。距离标尺不显示厘米，这个数只供提示的文案使用。
- 距离的建议只由 `kind` 决定：`maybe-too-far` 给 `move-closer`，其余不给。口水音的“退后一点”“喝点水”跟着口水音走，不占距离这一格。
- 距离不进“最该改”：第一次只有弱提示，重测后的前后对比是报告，不当作要先改的问题。

### 三档与推荐距离

位置步四项（D/R、喷麦、齿音、口水音）各按两条线分三档：优秀、一般、较差（`severity` 的 `light`、`moderate`、`heavy`）。
线是经验值，不是标准，也没有验证为质量界线（`thresholds.json` 里全部 `pending`）。卡片按档着色，较差时在这张卡上给一条提示
（`advice.plosive`、`advice.sibilance`、`advice.click`；D/R 没有建议键，提示由界面给）。四项都不进“最该改”，也不作距离证据；
但报告顶部的结论不能和它们矛盾，规则见 `BRIDGE.md` 的“报告顶部的结论”。建议只看当前、可信的结果。

| 项     | 分档按什么                                                                                                           | 优秀     | 一般                             | 较差               | 较差时                                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| D/R    | `drDb`（越高越好）                                                                                                   | ≥ +12 dB | +5 到 +12 dB                     | < +5 dB            | 界面提示靠近话筒一点，还不行再加吸声                                                                                                              |
| 喷麦   | `worstRatioDb`（一遍字表里最重的一下的瞬态比，几遍取最大）                                                           | ≤ 9 dB   | 9 到 15 dB，或只有一下超过 15 dB | 至少两下超过 15 dB | 建议 `pop-filter-or-back-off`：加防喷罩，或在推荐距离范围内退后一点再测                                                                           |
| 齿音   | `highOverVowelDb`（6-12 kHz 对紧随其后的元音 200-4000 Hz，有元音参考的擦音取中位数，`vowelEvents` 是这样的擦音个数） | ≤ −3 dB  | −3 到 +2 dB                      | > +2 dB            | 建议 `angle-soften-de-ess`：话筒偏开嘴的正前方 15-30°（朝下巴或嘴角），s 念轻一点，录完用齿音消除。不建议退后（挪远后比值反而变大），不说再测对比 |
| 口水音 | `perMinute`                                                                                                          | ≤ 45 次  | 45 到 75 次                      | > 75 次            | 建议 `back-off-a-little`：在推荐距离范围内退后一点；上一次位置步（`previous.click`，可信）也较差、这次仍较差时 `drink-water`                      |

线的数值在 `direct_ratio.moderate_below_db`、`heavy_below_db`，`plosive.moderate_above_db`、`heavy_above_db`，
`sibilance.moderate_above_db`、`heavy_above_db`，`click.moderate_per_min`、`heavy_per_min`；正好落在线上的算好的那一档。

- D/R：只有下限（`lowerBoundOnly`）时，下限达到优秀的线就是优秀；低于它真值可能在任何一档，不分档，`graded` 为 `false`、无色。
- 喷麦：卡上写明“取最重的一下”。较差要至少 `plosive.heavy_min_events`（2）个音节超过较差的线，只有一下超过算一般，防偶然一下误判。
  `eventsOverModerate`、`eventsOverHeavy` 是几遍字表里超过一般、较差那条线的音节数，卡上和详情里都写
  （有音节超过较差那条线时数它，所以只有一下的一般卡写“1/N 个字超过较差线”；否则数超过一般那条线的）。
- 齿音：高频项关闭（`highBandDisabled`，有效带宽不足 10 kHz）或 `vowelEvents` 为 0 时比不了，不分档，`graded` 为 `false`、无色、不提示。
  对元音的比值随距离的方向不稳（近讲效应，挪远后反而可能变大），所以距离的前后对比仍只用固定增益下的绝对电平，不用这个比值。
- 口水音：按两张字表加自然念的说话时长折算，时长短时每分钟次数偏高，见 `docs/contract-changes/20261128-graded-voice.md` 的敏感度表。
- 推荐距离（快照根上的 `recommendedDistance`）：静态的常见做法，不是测量，按接通步选的话筒类型给。电容、USB、不确定：约 15 cm，
  范围 10-30 cm；动圈：约 5-10 cm；耳机麦不给（`null`）。数值在 `thresholds.json` 的 `recommended_distance` 分组。
  喷麦、口水音的“退后一点”都以这个范围为界。

## 色调

`toneOf(...)` 是档位到颜色的固定映射（`Results.cpp`），不读阈值。无信号没收到音频的三种与几乎没有声音红、极低琥珀；声道五种琥珀、真立体声绿；
增益 偏低琥珀、过低红、偏高琥珀、过高红、数字削波红（平顶最多把绿抬到琥珀）；噪声 差红、一般琥珀、好绿；电流声 hum 和 buzz 琥珀、啸叫红、标了轻微的一律琥珀；
T20 干和正常绿、偏混琥珀、很混红，`gated`（门限作废太多、给不出）时无色；D/R、喷麦、齿音、口水音 优秀绿、一般琥珀、较差红（`toneOf(Severity)`），D/R 与齿音不分档（`graded` 为 `false`）时无色；方向 最响和差别不大绿、可能放反红、不确定无色；参考句 `consistent` 绿、`different` 琥珀、`rejected` 红、`unknown` 无色。距离没有色调。`worse(a, b)` 取更严重者。

再测（`confidence.level` 为 `retest`）的结果没有结论，卡片无色：卡片颜色取 `cardTone(result)`，它在再测时给无色、可信时才用 `toneOf`；
`toneOf` 只是档位到颜色的映射，不看置信度。
电平管上的标记另有规则：电流声检出就红，不看 `tone`；底噪和口水音、喷麦、齿音跟结果档位（不分档、无色的画灰色）。电平管要的绝对电平是 `noiseDbfs`、`noisePeakDbfs`、`hum.levelDbfs`、`hum.peakDbfs`、`click.loudestDbfs`、`plosive.loudestDbfs`、`sibilance.loudestDbfs`。
后三项是位置步各自最响一次的峰值（dBFS），画成管外的圆点，口径见 `BRIDGE.md` 的“电平管外的圆点”；次数（`click.count`、`plosive.events`、`sibilance.events`）为 0 时不是测量值（留 0），读回的旧工程没有后两项（NaN，快照写 null），都不画。
D/R 是比值、没有电平，不上管。

## 过期规则（Session 实现，这里只记契约）

调增益：增益、噪声、电流声、齿音、距离、参考句对照（齿音给的是固定增益下的绝对电平，增益一变 A/B 比较就失效；距离的弱提示要用 SNR）；挪位置：增益、噪声、D/R、喷麦、齿音、口水音、方向、距离、参考句对照；换房间：全部；
声道布局变了：增益、噪声、电流声、距离，同时撤掉声道提示。采样率变化：当前步作废（`invalid`，原因 `rate-changed`），旧结果标过期。
距离每完成一步都重算；重算后它用到的 D/R、喷麦、齿音有一项过期，或这一步进行中报过让距离过期的改动，距离就仍是过期的。
带宽独立保留最近一次连接步例句（`sentence`）、位置步朗读（`speech`）与安静步底噪（`noise`）。先选最新的未过期人声结论（`ok`、`cutoff` 或 `lacking`），
再选未过期的底噪 `cutoff`。都没有时按同样顺序选过期结果，区段 `stale` 随选中的结果。都选不到则为 `unknown`，
`unknownReason` 取最新一次人声尝试的理由，没有尝试时为 `none`。例句量不出时保留原先的例句结论，位置步量不出则更新朗读的那一份。

`lacking` 沿用人声的 `cause`，只有原因不明且底噪有未过期的断崖时才补作 `path`。区段结论为底噪 `cutoff`、人声 `ok` 或人声
`lacking`，且底噪有未过期的断崖时，`cutoffHz` 取底噪的截止频率；区段结论为人声 `cutoff` 时为 0，人声自己的截止频率只在
`voiceCutoffHz`，免得把底噪频率当成人声结论的读数；其余情况也为 0。底噪的 `ok` 不作区段结论。人声读数来自被选中的那份人声结论。
人声判定的布尔标记 `dark` 随选中的结论传递。最终为 `ok` 且 `hfRatioDb` 低于 `dark_hint_below_db` 时为真，其余情况为假。该标记只用于正常档内的偏暗文案。

挪位置、换房间、宿主采样率或声道布局改变会让人声结论过期；调增益不影响人声结论。底噪带宽与底噪区段一起过期。
参考句对照先处理对齐拒绝与点数不足。通过对齐时，勾选项逐项给 `pass`、`fail` 或 `unknown`，未勾的项为 `unchecked`。
任一勾选项失败为 `different`，其余情况若有缺测为 `unknown`（`missing-measures`），全通过为 `consistent`。
远近失败才带 `closer` 或 `farther`。改勾选用已存读数与容差重判，保留这一遍的过期标记。词尾能量比只显示读数。

参考句对照区段（`phrase`）不归任何六步步骤，调增益、挪位置、换房间或采样率变化时标过期。循环中每遍单独判定，只有该遍采集期间报过改动，发布时才标过期；取消时若本次运行报过改动，恢复的旧结果也标过期。
已保存的两遍参考特征不因增益、位置、房间或采样率变化而失效（支持跨采样率对照）。
结果跟着工程存（`STATE.md`）。重开工程读回来的结果照原样，过期的仍过期；之后宿主的采样率和测量时不同：全部过期；
声道数不同：按声道布局变了处理。结果里的证据标记（`evidence`）不存，读回来的结果没有标记，证据波形另有证据包。

## 变更

字段与枚举只追加；改名、删除、改含义要同步改 `docs/contracts/BRIDGE.md` 与桥的两份名表，并走契约变更规则。

## 人声低频缺失

- 带宽追加低频结论 `lowCutState` 与 `lowCutReason`。`lowcut` 分 `path` 与 `voice`，`unknown` 可由 `no-pause`、`no-voiced`、`high-f0`、`noise-masked`、`low-level` 引起。采样率低于 8 kHz 或非有限时给 `sample-rate`，完整帧不足时给 `too-short`，样本或初始功率出现非有限值时给 `invalid-input`。正常和旧结果的理由为 `none`。
- `lowCutHz` 是检出的低频截止，`f0Hz` 是有声帧基频的中位数。核心以 0 表示缺测，桥快照写 null。低频与高频同一规则：先取最近一份未过期、给出结论（`ok` 或 `lowcut`）的人声分析；都没有结论时取最近一份的缺测理由。后一遍判断不了，不会抹掉前一遍的结论。接通只有低频给出与之前不同的结论时才算工程改动，缺测理由变化不算。带宽区段的来源与过期标志沿用高频的选择规则。
- 快照里的低频结论只来自未过期的低频分析，不受带宽区段 `stale` 影响。带宽区段过期只说明高频结论过期。
- 快照上色用低频结果覆盖现有频谱色调数组中精确中心位于 `[0.89 × f0Hz, 1.05 × lowCutHz]` 的频段，色调取 `missing`。缺少基频时下限取 100 Hz。高频色调沿用原有判据。
