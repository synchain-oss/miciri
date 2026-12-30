status: frozen

# 桥契约（界面与插件之间）

两份同源文件：`web/shared/bridge-api.js` 与 `src/plugin/BridgeApi.h`。它们列出消息名、状态枚举和快照字段，
`tests/contracts/bridge_parity_test.cpp` 逐项对拍（表名、内容、顺序、版本号），任何一边多一项、少一项或顺序不同都判红。
传输层是 `web/shared/bridge.js`，只按这里的名表接线，不复制字段语义。

## 版本与扩展

- `BRIDGE_API_VERSION` 当前是 7，快照的 `apiVersion` 带同一个数（`setNav` 与根上的 `nav` 是追加，不升版本，见 `docs/contract-changes/20261130-reopen-page.md`；根末尾的 `langChosen` 同样是追加，见 `docs/contract-changes/20261218-first-run-lang.md`；`nav` 末尾的 `gainAck` 与 `steps.<id>` 末尾的 `badGain` 也是，见 `docs/contract-changes/20261223-gain-lock.md`；`gainAck` 后面的 `dirSeen` 也是，见 `docs/contract-changes/20261223-direction-intro.md`）。版本 2 删掉了 D/R 的档位、决策表的几种房间建议和
  距离的绝对判断，见 `docs/contract-changes/20261121-calibration-fallbacks.md`；版本 3 让位置步四项分三档，删掉了三项的
  `overReference` 与 `bands` 里的三个参考值，见 `docs/contract-changes/20261128-graded-voice.md`；版本 4 让方向步在手动开始时
  收完四个方向（确认的两遍）先停住，等 `finishPhase` 才分析、往下走，`endPhase` 结束最后一个方向不再直接出结果，
  见 `docs/contract-changes/20261129-direction-redo.md`。
  版本 5 的带宽以人声为准，`cutoffHz` 只给未过期的底噪断崖，区段结论为人声 `cutoff` 时为 0。
  版本 6 去掉参考句对照的前置安静段（删去 `ENUM_STEP_PHASE` 的 `phrase-silence`）及底噪差、增益差字段（删去 `RESULT_PHRASE` 的 `gainDb`、`silenceDeltaDb`、`silenceLimitDb`、`silenceReliable`），见 `docs/contract-changes/20261205-phrase-bigscreen-no-silence.md`。
  版本 7 支持勾选确认项与逐项判定，见 `docs/contract-changes/20261205-phrase-checks.md`。
- 同一版本内**只追加**：新函数、新事件、新字段、枚举新值只能加在表末尾，已有项不改名、不删除、不调换顺序。
  界面必须忽略不认识的字段与枚举值（当作 `unknown` 或不显示）。
- 改名、删除、调换顺序、改字段含义：升版本号，并按 `CLAUDE.md` 的契约变更规则新增 `docs/contract-changes/<日期>-<名字>.md`。
- 要新增名字：同一个提交里改 JS、`BridgeApi.h`（枚举改 `src/core/result/Enums.h`）和本文，三处对拍才会绿。

## 函数（界面调原生，`BRIDGE_FUNCTIONS`）

回执是 `{ok: true}` 或 `{ok: false, reason}`，`reason` 取 `BRIDGE_REASONS`。宿主此刻显示兜底面板时一律回 `not-ready`，不改任何状态。

| 函数                           | 参数                                                     | 说明                                                                                                                                                                                                                           |
| ------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `requestInitialState`          | 无                                                       | 回快照。页面首次装载、编辑器重建后都要调一次；桥不代调、不缓存                                                                                                                                                                 |
| `setLang`                      | `"zh"`、`"en"` 或 `"fr"`                                 | 追加 `"fr"`（法语）。不认识回 `bad-lang`；大小写与地区后缀（`"fr-FR"`）不归一，按不认识处理。被接受就算“用户显式选过语言”（之后快照的 `langChosen` 为真），语言没变也一样                                                      |
| `setUiScale` / `commitUiScale` | 缩放档位 / 无                                            | 窗口缩放的 10 秒确认回退：先设置，确认才提交；没有待确认项回 `no-pending`                                                                                                                                                      |
| `setGuideSeen`                 | 布尔                                                     | 指南已看                                                                                                                                                                                                                       |
| `setMicType`                   | `ENUM_MIC_TYPE` 之一                                     | 影响“增益偏低”是否算问题、耳机麦是否做方向测试                                                                                                                                                                                 |
| `startStep`                    | `ENUM_STEP_ID` 之一                                      | 开始或重测一步；步骤正忙回 `busy`，不认识回 `bad-step`，此刻不能测试回 `disabled`                                                                                                                                              |
| `cancelStep`                   | 无                                                       | 放弃当前步：这一步回到开始前的状态，旧结果不动                                                                                                                                                                                 |
| `reportChange`                 | `ENUM_CHANGE_KIND` 之一                                  | 用户说“我动过了”：对应结果按过期规则标 `stale`                                                                                                                                                                                 |
| `dismissChannelPrompt`         | 无                                                       | “两路是同一个声音”的“不再提醒”                                                                                                                                                                                                 |
| `openExternal`                 | 链接                                                     | 交给系统浏览器，页面不自己打开外链                                                                                                                                                                                             |
| `showLicense`                  | 无                                                       | 打开许可证                                                                                                                                                                                                                     |
| `clearClipLatch`               | 无                                                       | 用户点削波灯：立即熄灯，单声道和立体声都清；已经发生的削波不会再把灯点亮，之后的新削波会                                                                                                                                       |
| `getEvidence`                  | `ENUM_STEP_ID` 之一                                      | 追加。回 `{ok: true, evidence}`，`evidence` 是这一步最近一次做完时的证据波形（见下文“证据波形”）；不认识回 `bad-step`，这一步没做完过回 `no-evidence`。只读，不改状态、不推快照                                                |
| `startPhase`                   | 无                                                       | 追加。开始正在等开始（`live.waiting`）的那一段；没有这样的一段回 `no-phase`。见下文“一段的开始与结束”                                                                                                                          |
| `endPhase`                     | 无                                                       | 追加。结束正在进行、已收够最低量（`live.canEnd`）的那一段；还没收够回 `not-enough`，没有正在进行、可以手动结束的一段回 `no-phase`                                                                                              |
| `backPhase`                    | 无                                                       | 版本 4。回到上一段（`live.canBack`）：正在收的这一段（待开始或收到一半）和上一段收到的都丢掉，回到上一段的待开始；不能回时回 `no-phase`。见下文“回到上一段与收完停住”                                                          |
| `redoPhase`                    | 无                                                       | 版本 4。收完停住时（`live.held`）丢掉最后一段，回到它的待开始；没有停住回 `no-phase`                                                                                                                                           |
| `finishPhase`                  | 无                                                       | 版本 4。收完停住时完成这一阶段：做这一阶段的分析，往下走或收完这一步；没有停住回 `no-phase`                                                                                                                                    |
| `setNav`                       | 对象 `{page, retest, queue, armed, gainAck, dirSeen}`（`SNAPSHOT_NAV`） | 追加。页面每次换了页、“从报告发起的重测”的去处变了、用户在增益警告页按了“仍要继续”、或看过了指向的提示卡，就把现在的位置报给处理器，窗口关了也留着。只记下，不推快照；不认识的页面、超长的字符串、类型不符、字段互相矛盾回 `bad-arg`，不改已记着的。见下文“重开窗口回到上次的页面” |
| `startPhraseRef`               | 无                                                       | 追加。开始参考句建参考（两遍朗读，两遍互比对齐且期间未报改动才保存特征并清掉旧的对照结果）；正忙回 `busy`，此刻不能测试回 `disabled`                                                                                           |
| `startPhraseCheck`             | 无                                                       | 追加。开始参考句循环对照（每遍朗读，出一次 `results.phrase` 后继续下一遍）；正忙回 `busy`，此刻不能测试回 `disabled`，没有参考回 `no-reference`                                                                                |
| `stopPhraseLoop`               | 无                                                       | 追加。结束参考句循环对照并保留最近一遍已出的对照结果；没有循环对照在跑回 `no-phase`                                                                                                                                            |
| `deletePhraseRef`              | 无                                                       | 追加。删除已存的参考句特征（同时清掉对照结果）；参考句运行中回 `busy`                                                                                                                                                          |
| `setPhraseChecks`              | 非空数组，元素为 `ENUM_PHRASE_CHECK_ITEM` 中不重复的名字 | 保存勾选，立即重判已有对照结果并推送快照。空数组、类型不符、重复或未知项回 `bad-arg`。采集步骤或参考句运行中回 `busy`                                                                                                          |

失败原因（`BRIDGE_REASONS`）：`bad-lang` 语言不认识；`bad-scale` 缩放档位越界；`bad-step` 步骤名不认识；`bad-arg` 其他参数类型不符；
`no-pending` 没有待确认的缩放；`scale-locked` 此时不允许改缩放；`not-ready` 宿主在显示兜底面板；`busy` 当前步骤正忙；
`disabled` 此刻不能测试：宿主在离线渲染、宿主是插件验证工具、音频还没准备好，或分配采集缓冲、起分析线程失败（追加）。
`busy` 也包括刚取消或作废的那一步还在做收尾分析的片刻（取消不等分析做完），稍后重试即可。
`no-evidence` 这一步还没有证据波形：没做完过（作废、取消的不算）（追加）。
`no-phase` 没有在等开始（`startPhase`）或正在进行、可以手动结束（`endPhase`）的一段，不能回到上一段（`backPhase`），
或没有收完停住（`redoPhase`、`finishPhase`），或没有参考句循环对照在跑（`stopPhraseLoop`），包括没有步骤在跑和自动推进的时候；`not-enough` 这一段还没收够最低量（追加）；`no-reference` 还没有建好的参考句特征（追加）。
越界或类型不符一律由 C++ 侧夹取或拒绝，界面不校验。

## 事件（原生推给界面，`BRIDGE_EVENTS`）

纯下行，界面只订阅。

| 事件            | 载荷           | 说明                                                                                                                                                                                                                                                                                                        |
| --------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `miciri.state`  | 完整快照       | 状态变化时推送，节流在 C++ 侧；界面按整体替换，不做 diff                                                                                                                                                                                                                                                    |
| `miciri.meters` | `METER_FIELDS` | 电平，dBFS；单声道只用 L 一路；高频事件，和快照分开。`peakDbfs*` 是两次读取之间的真峰值（4 倍插值，采样率高于 96 kHz 时 2 倍，与增益步同一个核），`levelDbfs*` 是同一段的均方根；`clipLatch*` 的字段名沿用，意思是“削波灯亮着”：最后一次削波之后 5 秒内为真，点灯清除后为假（原生侧按墙钟计时，界面只照画） |
| `miciri.error`  | `{reason}`     | 带外错误，`reason` 取 `BRIDGE_REASONS`                                                                                                                                                                                                                                                                      |

## 快照

`SNAPSHOT_ROOT`：`apiVersion`、`lang`（`"zh"`、`"en"` 或 `"fr"`；首次启动按系统语言选，之后以用户选的为准）、`uiScale`、`guideSeen`、`micType`，加四个对象：

- `device`（`SNAPSHOT_DEVICE`）：采样率、缓冲大小、`layout`（`ENUM_CHANNEL_LAYOUT`）、宿主名（用于“没有单声道轨的宿主”那条文案）、
  `offlineRender`（宿主正在离线渲染，测试暂停；追加字段）。宿主自己报离线渲染时为真；宿主没报、但测试中音频到得明显快于实时
  （`session.realtime_ratio_max` 倍以上）时也为真，并保持到下一次开始测试。
- `connect`（`SNAPSHOT_CONNECT`）：接通与诊断面板所需。`signalState` 取 `ENUM_SIGNAL_STATE`；`channelStatusL/R` 取
  `ENUM_CHANNEL_STATUS`；`channelPrompt` 取 `ENUM_CHANNEL_PROMPT`，是声道检查结果加宿主能力换算出的界面提示；
  `callbackAgeSec` 由编辑器的消息线程定时器按墙钟读心跳得出，其余都来自采样计数。`signalState`、`allZero`、`noiseDbfs`
  来自 `startStep("connect")` 的观察窗（`no_signal.low_flat_window_s` 秒），也会由其他测量步的全零停测更新。
  测量步至少收完一段，且从开始到此时送去分析的那一路（立体声轨是 `analysedChannel`）始终全 0 或同一个非零常数（直流）、
  时长达到 `no_signal.strict_zero_window_s` 秒，就停测。倒数、待开始和点击保护丢掉的样本不算；阶段重来、回到上一段
  或重测时丢掉的样本里有信号，这些样本和丢掉的段都不算（丢掉的也全是静音时照样算进去）。接通观察和测量步都把
  幅度不超过 `no_signal.silent_amplitude`（约 −160 dBFS）的样本当作 0。之前接通时听到过信号是 `all-zero-after-signal`，否则是 `all-zero-from-start`。
  接通观察里末尾全 0、前面有过信号也是 `all-zero-after-signal`；前面最响也低于 `no_signal.near_silence_dbfs` 的不算有过信号。
  整个观察窗不是全 0，但最响一帧去掉直流后低于 `no_signal.near_silence_dbfs`（−80 dBFS）时是 `near-silence`（追加的取值，
  见 `docs/contract-changes/20261227-near-silence.md`）：和全零一样算没有信号，界面锁住开始；只由接通观察给出，测量步不因此停测。
  `noiseDbfs` 是帧电平的 P10，`allZero` 表示全 0 达到上述时长且没有正常信号。还没有诊断时 `signalState` 是 `waiting`、`noiseDbfs` 是 `null`。
- `steps`：键是 `ENUM_STEP_ID`，值有 `SNAPSHOT_STEP` 的字段；`status` 取 `ENUM_STEP_STATUS`，`invalidReason` 取 `ENUM_RETEST_REASON`。
  全零停测按取消处理，恢复这一步开始前的状态，不写新的 `invalidReason`。这一步的结果、上次结果、证据、`runs` 和 `doneAtMs` 不变，
  只有 `results.noSignal` 更新，原诊断移到 `previous.noSignal`。
  作废的原因里，`offline-render`（宿主在离线渲染，或音频明显快于实时）与 `layout-changed`（测试中声道数变了）是追加的；
  `overflow`、`callback-gap`、`rate-changed` 同样只出现在作废上。`too-quiet`（声音太小）是追加的，只出现在指向结果的 `retestReason` 上：指向排在增益前面，它先看录音电平合不合用，削波是 `clipped`，太小是 `too-quiet`（见 `docs/contract-changes/20261130-direction-first.md`）；流程里步骤的先后只在页面的步骤表里，不是契约，`ENUM_STEP_ID` 与 `ENUM_NAV_PAGE` 的顺序不变。做完的一步只要它产出的某一项过期，`status` 就是 `stale`。
- `results`：键是 `RESULT_SECTIONS`，没做过的步骤没有这个键。每个区段的字段 = 该结果的专有字段（`RESULT_<区段>`）
  加 `RESULT_COMMON`：`tone`（`ENUM_TONE`）、`reliability`、`retestReason`、`stale`。专有字段的名字就是
  `src/core/result/Results.h` 里 measures 与 verdict 字段的 camelCase 名，档位字段（`band`、`kind`、`severity`、`state`）取对应的 `ENUM_*`。
  `tone` 是卡片的颜色：再测时一律 `none`；D/R、喷麦、齿音、口水音按三档给绿、琥珀、红，`graded` 为 `false`（D/R 只有下限且低于优秀的线、
  齿音比不了）时 `none`，这时 `severity` 不是判定，界面写“未分档”；设备处理与距离没有色调。
  数组量（`t20Sec`、`bandPnrDb`、`bandR2`、`levelDb`、`brightnessDb`）是 JSON 数组。
  `directRatio` 是 `drDb`、`lowerBoundOnly`、`severity`、`graded`；`plosive` 末尾是 `eventsOverModerate`、`eventsOverHeavy`（超过一般、较差那条线的音节数），
  `sibilance` 末尾是 `graded`。三档的规则见 `RESULT.md` 的“三档与推荐距离”。
  `plosive` 与 `sibilance` 再在末尾追加 `loudestDbfs`（最响一次的峰值，dBFS；口径见“电平管外的圆点”）：`events` 为 0 时不是测量值（为 0），
  读回的旧工程没有这一项时为 `null`。只追加，桥版本仍为 7。
  `distance` 的字段：`closeEvidence`、`farEvidence` 是重测后指向更近、更远的项数；`drDeltaDb`、`plosiveDeltaDb`、`sibilanceDeltaDb`
  是“现在减上次”（dB），对应的 `drSign`、`plosiveSign`、`sibilanceSign`（`ENUM_DISTANCE_SIGN`）是 `not-compared`、`gain-changed`、
  `room-changed` 时不是测量值（为 0），界面不显示数值；`empiricalLimitM` 是按 T20 估的经验距离上限（米，经验值，没有 T20 时为 0）；
  `kind` 取 `ENUM_DISTANCE_CASE`。规则见 `RESULT.md` 的“距离标尺的前后对比”。
  末尾追加 `bandwidth`（`RESULT_BANDWIDTH`）：依次为 `state`（`ENUM_BANDWIDTH_STATE`，`unknown`、`ok`、`cutoff`、`lacking`）、
  `cutoffHz`（未过期的底噪截止频率；没有，或区段结论为人声 `cutoff` 时为 0）、`source`（`ENUM_BANDWIDTH_SOURCE`，`noise`、`speech`、`sentence`）、
  `marginDb` 与 `levelDb`（底噪测量余量与 26 个频带电平），末尾追加
  `cause`（`ENUM_BANDWIDTH_CAUSE`，`unknown`、`path`、`mic`；人声 `cutoff` 在没有可靠停顿、无法区分话筒与音频路径时原因可为空即 `unknown`）、
  `unknownReason`（`ENUM_BANDWIDTH_UNKNOWN`，`none`、`sample-rate`、`too-short`、`no-pause`、`few-sibilants`、`low-level`、`invalid-input`、`hf-masked`；其中 `no-pause` 也包括最低 20% 安静帧混进人声、缺少平稳非人声停顿的情况；`hf-masked` 是追加在末尾的取值，表示本应判 `ok`，但 16 kHz 起各段人声都不高出停顿，高频被底噪或嘶声盖住、分不清是否截断，界面对它有单独的提示）、
  `hfRatioDb`、`midOverNoiseDb`、`hfOverNoiseDb`、`sibilantFrames`（选中人声的读数，缺测为 null），
  再追加 `voiceCutoffHz`（人声分析检出的截止频率 Hz，未检出为 0）、`lackingFromHz`（缺失高频起点 Hz，无缺失为 0）、
  `spectrumSpeechDb`、`spectrumNoiseDb`（30 段 1/3 倍频程人声与底噪频谱 dBFS，超出有效频率范围为 null）与
  `spectrumTone`（30 段色调，`ENUM_SPECTRUM_TONE`：`none`、`ok`、`missing`）；没有人声读数时频率与频谱电平均为 null。色调可单独承载低频缺失，两个分析都没有可用色调时按原有人声读数规则给数组或 null。
  末尾再追加 `lowCutState`（`ENUM_LOWCUT_STATE`：`unknown`、`ok`、`lowcut`）、`lowCutReason`（`ENUM_LOWCUT_REASON`：`none`、`path`、`voice`、`no-pause`、`no-voiced`、`high-f0`、`noise-masked`、`low-level`、`sample-rate`、`too-short`、`invalid-input`），以及 `lowCutHz` 与 `f0Hz`（Hz，缺测为 null）。旧工程与纯底噪测量默认 `unknown / none`。
  快照里的低频结论只来自未过期的低频分析，不受带宽区段 `stale` 影响。带宽区段过期只说明高频结论过期。
  带宽专属字段末尾追加布尔值 `dark`。仅在选中的人声高频结论为 `ok` 且达到偏暗提示条件时为真。旧快照缺少该字段时按假处理。
  安静步频带曲线从 1 kHz 起，每倍频程 6 带。
  再追加 `phrase`（`RESULT_PHRASE`）：依次为 `state`（`ENUM_PHRASE_STATE`：`unknown`、`rejected`、`consistent`、`different`）、
  `unknownReason`（`ENUM_PHRASE_UNKNOWN_REASON`：`none`、`insufficient-points`、`missing-measures`）、`hint`（`ENUM_PHRASE_HINT`：`none`、`gain-changed`（已停用占位，不再产出）、`closer`、`farther`）、
  `levelDeltaDb`、`lowDeltaDb`、`highDeltaDb`、`alphaDeltaDb`、`f0DeltaSemitones`、`roomDeltaDb`、`rate`、
  `levelLimitDb`、`lowLimitDb`、`highLimitDb`、`alphaLimitDb`、`takeIndex`，末尾追加
  `f0LimitSemitones`、`rateLimitLog2`、`distanceLevelLimitDb`（电平容差与远近电平下限取大）、`distanceLowSupportDb`（同向低频门限）、
  `checkStatuses`（七个状态，按 `ENUM_PHRASE_CHECK_ITEM` 顺序）。缺测数值为 `null`。
  `consistent` 绿、`different` 琥珀、`rejected` 红、`unknown` 无色。不进步骤条，不进“最该改”。

- 根上追加 `nav`（`SNAPSHOT_NAV`，在 `restored` 之前）：页面经 `setNav` 上报、留在处理器里的页面级位置，重开窗口、重开工程时用来决定首屏，
  见“重开窗口回到上次的页面”。
- 根上追加 `phrase`（`SNAPSHOT_PHRASE`，在 `restored` 之后）：参考句对照独立页的运行状态与参考元数据，见下文“参考句对照”。
- 根上追加 `quietBandwidth` 和 `speechBandwidth`（按此顺序），`connect` 末尾追加 `bandwidth`。
  三者形状同 `RESULT_BANDWIDTH` 加公共字段，没有测量时为 `null`。
  `quietBandwidth` 给最近一次安静测量的原始结论、读数与自己的过期标志。安静步的频谱读它。
  `connect.bandwidth` 给最近一轮接通的人声尝试（即使该轮测不出，也供接通页说明原因）。
  连接页对无法识别的人声不确定理由使用通用的测不出文案。
  `speechBandwidth` 给最近一次距离步朗读的人声分析。低频过期时，`lowCutState` 为 `unknown`，`lowCutReason` 为 `none`，`lowCutHz` 和 `f0Hz` 为 `null`。
  距离页的高频、低频结论和频谱图均读 `speechBandwidth`。报告与电平卡读 `results.bandwidth`。
  `bands` 末尾追加 `voiceHfRatioLackingDb`（人声高频相对中频的档界）与 `voiceSpectrumHz`（30 段 1/3 倍频程的名义中心频率，25 Hz 至 20 kHz）。
- 根末尾追加 `langChosen`（布尔，界面字段，和 `lang`、`uiScale`、`guideSeen` 一样只有编辑器给）：用户显式选过界面语言。
  为假时页面在首份快照后先显示选语言页，见下文“首次打开的选语言页”。快照里没有这个字段（旧的原生端）按选过处理，不显示。

## 流程页用的追加字段（`bands`、`live`）

- `bands`（`SNAPSHOT_BANDS`）：档位边界，由 `thresholds.json` 换算（`gain.tp_*_dbfs`、`gain.target_peak_dbfs`、`noise.snr_*_db`、
  `reverb.*_below_s`、`gain.clip_advice_drop_db`、`reverb.bands_hz`、`distance.*_resolution_db`），单位在键名后缀里。界面画区间条、目标区和文案里的数都从这里取，自己不写数字。
  `drResolutionDb`、`plosiveResolutionDb`、`sibilanceResolutionDb` 是距离标尺里“现在减上次”要超过多少才算一个方向的迹象。
  目标区（电平管上的绿区）是 `tpQuietDbfs` 到 `tpLoudDbfs`。
- `live`（`SNAPSHOT_LIVE`）：正在进行的那一步的实时信息。同一时刻只有一步在跑（`startStep` 在忙时回 `busy`），所以不按步骤分键；
  没有步骤在跑时 `phase` 是 `none`，`claps` 是空数组，`clapsNeeded`、`clapsMax` 仍有值（准备页要写“凑够几下、最多几下”）。
    - `phase`（`ENUM_STEP_PHASE`）：位置步依次是 `soft-clap`、`plosive`、`sibilant`、`natural`；方向步是 `direction` 与 `confirm`；
      参考句对照只有 `phrase-speech`（版本 6 起去掉了前置安静段 `phrase-silence`）；其余步骤只有 `none`。界面只认枚举名，不认顺序：哪几个阶段、第几部分由界面的步骤表决定，阶段增减不改契约。
    - `round`、`rounds`：当前阶段里第几遍或第几下（从 1 起）和总数；`phaseElapsedSec`、`phaseDurationSec`：当前这一遍（这一下）
      已用和总时长（采样计数）。只有一遍的阶段（包括 `none`）就是整个阶段。
    - `claps`：房间步到目前为止每一下拍手的判定（`ENUM_CLAP_STATE`，按拍的先后），尾巴还没收完的那一下先不报，没拍的不在数组里；
      报出的几下不再收回、不改判定，新的一下接在后面（`clapDetails`、`taps` 也一样）；
      `clapsNeeded`、`clapsMax`：凑够几下有效、最多拍几下。`valid` 是 500 Hz 与 1 kHz 都量出了衰减；`truncated` 是其中一个频带的尾巴被门限切掉，
      只作废这一下；门限作废的太多、主指标给不出时整组作废，这时 `notice` 是 `gated`。房间步结束后 `claps` 保留到下一次开始这一步，失败页要用它画每一下的判定。
    - `directionIndex`：方向步当前是第几个方向（0 起，0 是开始时面对的方向）。`confirm` 阶段两遍，第 1 遍是 0，第 2 遍是那个更响的方向。
    - `notice`（`ENUM_FLOW_NOTICE`）、`noticeSec`：测试中的提示。`success` 是这一步完成；`spoiled` 安静时检测到声音；`clap-clipped` 轻拍削波了；
      `too-quiet` 念得太轻；`gated` 设备的降噪或噪声门让这组拍手作废；`redo` 其他需要重来的情况。除 `success` 外都表示这一阶段要重来：
      自动推进时将在 `noticeSec` 秒后自动重新开始；手动开始时（追加）这一阶段已退回待开始（`waiting` 为真），`noticeSec` 为 0，
      提示一直留着，用户开始这一段时清掉。
    - `clapDetails`（追加，每项是 `SNAPSHOT_CLAP_DETAIL`）：与 `claps` 一一对应的明细。`timeSec` 这一下在本步里的时刻，`peakDbfs` 峰值，
      `clipped` 是否削波，`bandStatus`（`ENUM_CLAP_BAND_STATUS`）与 `t20Sec` 按 `bands.t20BandsHz` 的顺序给各频带的状态与 T20（拟合不出为 0）。
      房间步结束后与 `claps` 一起保留。
    - `taps`、`tapsNeeded`（追加）：手动开始时位置步轻拍每一下的判定（`ENUM_TAP_STATE`，按拍的先后），尾巴还没收完的那一下先不报。
      `valid` 没削波、量得出直达声，算进 D/R；`clipped` 削波了，`unmeasured` 没削波但量不出，这两种都不算数。轻拍阶段之外、自动推进时
      与没有步骤在跑时 `taps` 是空数组；`tapsNeeded` 一直有值，是凑够几下有效就自己结束（`session.soft_claps`）。
    - `waiting`、`canEnd`、`need`、`needLeft`、`heard`（追加）：一段的开始与结束，见下一节。自动推进或没有步骤在跑时
      `waiting`、`canEnd` 为假，`need` 是 `none`，两个数是 0。
    - `held`、`canBack`、`again`（版本 4）：回到上一段与收完停住，见“回到上一段与收完停住”。自动推进或没有步骤在跑时
      两个布尔为假，`again` 是 `none`。
- `steps.<id>.durationSec` 在 `idle` 时也给出这一步的计划时长（准备页写“约 N 秒”）。
- `steps.<id>.evidenceRev`、`steps.<id>.runs`（追加）：见下文“证据波形”。
- `steps.<id>.doneAtMs`（追加）：这一步最近一次做完的墙钟时刻（Unix 毫秒，工作线程上取），没做完过为 0；作废、取消不动它。
  跟着结果存进工程，报告页顶那一行写“测于”用它。
- `steps.<id>.badGain`（追加，布尔）：这一步最近一次做完时增益没过关。只有底噪、房混、距离三步会为真；作废、取消、因没有声音停下、
  宿主改采样率都不动它，这一步自己再做完一次才重新判。也跟着结果存进工程。规则和用法见下文“增益没过关时的警告页”。
- `restored`（根上追加，布尔）：现在的结果是重开工程时从插件 state 读回来的（读回来的结果里有接通以外的一步做完过），
  而且之后还没做完接通以外的新的一步。接通观察是界面在没有信号时自己开的，它做完不清掉这个标志。报告页据此在顶上写一行
  “这些是工程里存的上次结果，测于 …”，时刻取接通以外各步的 `doneAtMs`：都在同一天时写最近的那个（带时分），不在同一天时写
  最早与最近的日期（“测于 11月1日 至 11月30日”），免得早先测的卡看着像刚测的；为假时不写。格式与恢复规则见 `STATE.md`。
  重开工程时首屏是存的那一页（`nav`）；存的是报告，开窗就看到这一行。

## 一段的开始与结束（追加：`startPhase`、`endPhase`、`live` 末尾五个字段）

会话按两种方式分段，插件由界面驱动时用手动开始，宿主测试的探针默认用自动推进（见 `docs/HOST_PROBE.md`）。

- 自动推进：段首尾相接，按时长推进，与没有这五个字段时相同。
- 手动开始：`startStep` 开始这一步的第一段（方向步除外：第一个方向也先待开始，用户要先坐回去、摆好话筒）；
  之后每一段先“待开始”（`waiting` 为真），界面调 `startPhase` 才开始收。
  待开始时收到的音频全部丢掉，不计时、不进分析，可以一直等。一段收够最低量后 `canEnd` 为真，界面可以调 `endPhase` 提前结束；
  到时长上限（`phaseDurationSec`）照样自动结束，房间步凑够有效拍手也照样自动收尾。
  轻拍不按遍计时（`rounds` 为 1）：一直听，凑够 `tapsNeeded` 下有效就自己结束、进下一段，上限是 `session.soft_clap_max_s`；
  到上限有效的不够 `direct_ratio.min_clean_claps` 下就退回这一段的待开始重拍，削波把能用的几下刷掉了时 `notice` 是 `clap-clipped`，否则是 `redo`。字表的几遍合成一段（`rounds` 为 1），一口气念完再结束；
  自然念一段 `session.natural_read_s`（自动推进仍是 `click.analysis_window_s`），到时间有声秒数还不够也照样结束。
  方向步每个方向、确认的每一遍各是一段。阶段要重来时回到这一阶段的待开始，不倒数（见 `notice`）。
- 用户的点击会被话筒录进去：一段开始后先丢掉 `session.click_guard_s` 秒；用户结束时，最后这么长的一段也不进分析。
  到上限或自动收尾时没有点击，照常全收。证据波形的时间轴只算分析用到的样本，待开始与这两段都不算。
- `need`（`ENUM_PHASE_NEED`）是最低量的单位：`seconds` 这一段的秒数（安静步，由电流声与底噪两项分析的下限推出），
  `voice-seconds` 其中有声的秒数（增益、自然念、方向；有声帧的规则与说话电平相同），`claps` 能用的拍手下数（房间：有效的；轻拍：没削波、量得出直达声的），
  `syllables` 字表里听到的音节数（就是各自分析找到的事件）。`needLeft` 是还差多少（够了是 0），`heard` 是这一段已收到多少，单位同 `need`；
  待开始时给的是下一段的量。一段里够了之后 `canEnd` 一直为真，后面的音频不会把它收回去；`heard` 也停在够了的那一刻、不再增长
  （够了就不再数，有声秒数每数一次都要重算全部帧），按时间结束的段界面这时说“够了”；凑够数就自己结束的房间拍手与轻拍不倒数、
  不说“够了”，差一下时说“再拍一下就自动结束（继续）”。这一段的进度看 `phaseElapsedSec`。各段的最低量见 `thresholds.json` 的 `session` 组。
- 意图在原生的工作线程上、喂下一块音频之前执行，计时仍按采样计数；回执 `ok` 只表示已收下，状态随后面的快照变化。
  收下时那一段已经到了上限、换成了下一段，这个意图就不起作用。

## 回到上一段与收完停住（版本 4：`backPhase`、`redoPhase`、`finishPhase`、`live` 末尾三个字段）

只在手动开始时、只在方向步里有。其余步骤与自动推进时三个函数都回 `no-phase`，宿主测试的时间轴不变。

- `canBack`：可以回到上一段。方向步从第 2 个方向起、确认的第 2 遍为真，待开始与收到一半时都可以按。`backPhase` 丢掉
  正在收的这一段和上一段收到的音频，回到上一段的待开始（`waiting` 为真）；进度与证据波形一起退回上一段的起点。
  不会退到上一个阶段：确认的第 1 遍不能回到四个方向。
- `held`：这一阶段的最后一段收完了（到上限或 `endPhase`），先停住，不做分析。方向步收完第 4 个方向、确认收完第 2 遍时为真。
  停住时 `waiting`、`canEnd`、`canBack` 为假，收到的音频丢掉，可以一直等。`finishPhase` 做这一阶段的分析：方向需要确认时
  进确认的第 1 遍（待开始），否则这一步收完、出结果；`redoPhase` 丢掉最后一段，回到它的待开始，原地再收一次。
- `again`（`ENUM_TAKE_AGAIN`）：这一段是怎么来的。`back` 是从下一段回来的，`redo` 是收完停住后重测的，`none` 是照计划来的；
  一直保留到换下一段，开始、收到一半时也不变。界面据此写“回到上一个：让某一面朝你”“原地再念，不用转”，不写怎么转：
  用户按下时可能已经转过了，也可能没转。`directionIndex` 照常指向这一段的方向。
- 意图和 `startPhase` 一样在原生的工作线程上、喂下一块音频之前执行；快照还没跟上时按的，按收下时的状态判断，做不到就不起作用。
- `cancelStep`、过期规则，以及离线渲染与验证宿主下不开始测试的保护，都不因分段方式而变。

## 建议与“最该改”（追加：`fixes`、`advice`、`previous`）

- `fixes`：`ENUM_FIX_ITEM` 的数组，第一项就是“最该改”，空数组表示没有要改的。`no-signal`（接通的状态是问题，包括编辑器按墙钟判出的没有回调）与
  `digital-clip` 固定在前（有数字削波时 `gain` 不再单列，免得同一个原因说两次）；其余按 影响 × 置信度 ÷ 修改代价 排序，表在
  `thresholds.json` 的 `priority` 分组。要再测的、过期的结果不进候选。固定在前的两项只看是否过期、不看置信度：削波样本与接通状态都是直接数出来的，
  这一步即使因为太短等原因要再测，削波或没信号也已经发生，照样列出。候选条件见 `RESULT.md` 的“进最该改”一栏：轻微电流声、没确认的方向、
  D/R、喷麦、齿音、口水音（不管哪一档）与距离都不进。
- `advice`（`SNAPSHOT_ADVICE`）：`room` 取 `ENUM_ROOM_ADVICE`（只看 T20：干、正常 `good`，偏混 `move-closer-then-treat`，很混
  `change-room-and-move-closer`；没有 T20、要再测或过期时 `unknown`），`distance` 取 `ENUM_DISTANCE_ADVICE`（可能离远了时 `move-closer`），
  `directionPrompt` 取 `ENUM_DIRECTION_PROMPT`（方向测试的提示放在哪；没测过方向不算问题；T20 干或正常且可能离远了时 `main-button`）。
  追加 `plosive`（`ENUM_PLOSIVE_ADVICE`）、`sibilance`（`ENUM_SIBILANCE_ADVICE`）、`click`（`ENUM_CLICK_ADVICE`）：对应结果较差时的提示，
  只在各自的卡上，规则与每个建议键的意思见 `RESULT.md` 的“三档与推荐距离”。
  文案由界面按这些名字取词条。
- 三档（版本 3）：`results.sibilance` 有 `highOverVowelDb`（dB）与 `vowelEvents`（为 0 时 `highOverVowelDb` 不是测量值）。
  `bands` 末尾是八条线和一个个数：`drModerateBelowDb`、`drHeavyBelowDb`、`plosiveModerateAboveDb`、`plosiveHeavyAboveDb`、
  `plosiveHeavyMinEvents`（喷麦较差要至少几个音节超过较差的线）、`sibilanceModerateAboveDb`、`sibilanceHeavyAboveDb`、
  `clickModeratePerMin`、`clickHeavyPerMin`，界面只在详情里写这几条线，自己不写数字。
- 报告顶部的结论：`fixes` 为空、四步都有结果时，界面看位置步四张卡里有没有当前、可信、较差（`tone` 为 `red`）的。有就不写“可以开始录音了”，
  改成琥珀的“现在的结论”：增益、安静和房间合格，位置有几项较差；动作只列较差的卡上提示的短句（按卡的顺序，最多三条），主按钮重测位置；方向检查不放进这里，提示留在方向卡的小按钮上。
  还有步骤没测时，灰色那句不说“已测的几项没有要改的”。四项仍不进 `fixes`，“复制结果”里也不把这句写成“最该改”。
- `recommendedDistance`（`SNAPSHOT_RECOMMENDED_DISTANCE`，根上追加）：`aroundLowCm`、`aroundHighCm` 是“约 …”（两端相等时是一个数，
  不等时是一段），`minCm`、`maxCm` 是范围。按 `micType` 给，耳机麦为 `null`。不是测量值，位置步与距离卡显示它。
- `previous`：形状与 `results` 相同，每个区段是被最近一次新结果换下来的那一次（“上次→现在”），没有上次的区段不出现。
  跟着结果存进插件 state（`STATE.md`），重开工程后还在；`stale` 恒为 `false`，`direction` 的 `repeatIndex` 为 -1。
- `results.direction` 追加 `repeatIndex`、`confirmedAdvantageDb`：那一对是当前方向与 `repeatIndex`，只在还要重唱这一对、
  或重唱后确认成立（`kind` 为 `maybe-reversed`）时给出，其余为 -1；`confirmedAdvantageDb` 只在确认成立时给出两次里较小的
  优势（dB），其余为 `null`（重唱后没确认也是 `null`）。

## 证据波形（追加：`getEvidence`、`evidenceRev`、`runs`）

报告详情里画的波形与事件标记。界面看到 `steps.<id>.evidenceRev` 变了再调 `getEvidence(stepId)` 取一次，不要每帧取。

- `steps.<id>.runs`：这一步做完过几次，0 表示没做过；作废、取消的不算。`steps.<id>.evidenceRev`：这一步的证据更新过几次，没有证据为 0。
  两者都在这一步做完时加 1，全零停测时都不加。作废（`invalid`）、取消、过期（用户说动过了、换了房间、采样率或声道数变了）都不动证据，
  它和这一步留着的旧结果是同一次测试。两者都跟着结果存进插件 state（`STATE.md`）。宿主给状态时 `runs` 换成存的值；
  每份读回来的证据的 `rev` 取存的值与这一步此前用过的最大值加 1 中较大的，所以一个插件实例里同一步的两份不同证据
  不会有相同的 `rev`，界面按（步骤，`rev`）缓存不会拿到旧图；读回来的状态里没有某一步的证据时，它的 `evidenceRev` 是 0（没有证据），
  之后新做完的那份仍接着此前用过的最大值往上数。每步只留最近一份（包络最多 `evidence_cells_max` 格 × 2 个 16 位整数，约 32 KB，加事件）。
- 回执载荷 `EvidencePack`（`EVIDENCE_PACK`）：`stepId`、`rev`（等于取的那一刻的 `evidenceRev`）、`durationSec`、`envelope`、`events`。
- 时间轴：相对这一步开始的采样计时，只算分析实际用到的样本：阶段重来时倒数的那段与被丢掉的那次不算，`durationSec` 就是这些样本的时长。
  事件与包络在同一条轴上；位置步的喷麦、齿音、口水音标记由会话换算到这条轴（三项分析各自从自己那段音频的开头计时）。
- `envelope`（`EVIDENCE_ENVELOPE`）：被分析的那一路（单声道轨就是唯一那一路；立体声轨是开始这一步时的分析声道，声道检查给出，
  没做过时是左路），每格的最小、最大样本，取整到 -1000..1000 的整数（千分之一满刻度，超过满刻度的夹到 ±1000，NaN 不计入，合并前后都一样；整格都是 NaN 时记 0）。
  `min`、`max` 等长，第 i 格是 `[i·hopSec, (i+1)·hopSec)` 里的样本，最后一格可能不满。格数不超过 `session.evidence_cells_max`（现为 8192）；
  `hopSec` 是不短于 `session.evidence_hop_min_s`（现为 2 ms）的最少整数个采样（基础格）的整数倍，取让格数不超限的最小倍数，
  所以 `hopSec` ≥ max(`evidence_hop_min_s`, `durationSec` / `evidence_cells_max`)，多出的不到一个基础格。
- `events`（每项是 `EVIDENCE_EVENT`）：这一步各结果的证据标记里只取三种，`kind` 取 `EVIDENCE_EVENT_KINDS`，其余种类不输出。按 `timeSec` 排序，
  最多 `session.evidence_events_max`（现为 200）个，超出时留最早的。`timeSec` 是起点，`durSec` 是长度。`levelDb` 的口径随种类：
    - `plosive`：起音段低频峰值相对同音节元音稳态低频电平，dB（相对值）；
    - `sibilance`：这个擦音 6–12 kHz 减底噪后的均方电平，dBFS；高频项关闭（`highBandDisabled`）时是 3–6 kHz；
    - `mouth`（口水音）：约 `click.highpass_hz` 高通之后的峰值，dBFS，与 `click.loudestDbfs` 同口径。
- 隐私：包络是由录到的音频派生的数据：每格只有最小、最大两个千分之一满刻度的整数，听不出说了什么，但格很细（接通、增益、安静
  几步约 2 ms 一格），从中能看出响度、节奏，粗略估得出音高的起伏。它跟着结果存进插件 state，
  也就是宿主的工程文件里（`STATE.md`），这是维护者的决定：重开工程后详情里的证据图还在。除此之外不写盘（宿主测试探针的
  输出文件也只写格宽与格数，见 `HOST_PROBE.md`）、不上传、不进“复制结果”、不写日志、不进 issue。

## 重开窗口回到上次的页面（追加：`setNav`、根上的 `nav`）

编辑器随窗口销毁重建，结果在处理器的会话里、关窗不丢；页面的位置也一样留在处理器里。页面是写的一方：每次导航变化经 `setNav` 上报；
开窗时从首份快照（`requestInitialState` 的回执）根上的 `nav` 取回，再决定首屏。一个处理器实例一份；新实例（从没开过窗）是接通页。
其中的 `page` 跟着工程存（插件 state 的 `PAGE` 块，见 `STATE.md`）：重开工程后 `nav` 是存的那一页、不是重测（`retest`、`armed` 为假，
`queue` 为空，`gainAck` 为 null，`dirSeen` 为假），没存、读不出、不认得的是接通页；窗口开着时宿主给状态，`nav` 不变。

- `nav`（`SNAPSHOT_NAV`）与 `setNav` 的参数同形：
    - `page`（`ENUM_NAV_PAGE`）：停在哪一页，步骤条上的六页（`connect`、`gain`、`quiet`、`room`、`position`、`direction`）、`report` 或独立页 `phrase`（`phrase` 同样不允许 `retest: true`）。
    - `retest`：这一轮重测是从报告发起的（顶部卡的“重测这几项”、卡角的重测图标、详情里的重测按钮）。每一步做完，页面都停在这一步自己的结果页，由用户点“继续”：队列还有下一步就去它的准备页，没有了回报告。
    - `queue`：这一轮之后还要做的几步（步骤名，按顺序，不含当前页；“重测增益和安静”停在增益时是 `["quiet"]`）。
    - `armed`：正停在这一页的准备页等用户点开始（队列的下一步，或方向：要先摆好话筒）。
    - `gainAck`（追加，整数或 null）：用户在增益警告页按“仍要继续”时，是哪一次增益结果；没按过是 null。
      用法见下文“增益没过关时的警告页”。它和停在哪一页、是不是重测都无关，任何页面都可以带。
    - `dirSeen`（追加，布尔）：用户看过指向的“可选”提示卡，或已经打开过指向的准备页。用法见下文“指向的提示卡”。同样任何页面都可以带。
- 窗口没关、页面自己没了又重新加载时（网页进程终止、空白页、没有应答），走的是同一套：新页面从首份快照的 `nav` 取回位置，
  有一步在跑就落在这一步。桥函数与载荷没有变化，页面不用为它做什么。
- 只记页面级位置。详情弹窗、远距离大字模式、成功屏、指南气泡这类瞬时状态不恢复；指南首次启动的自动打开不受影响。
- 校验（`setNav` 回 `bad-arg`，处理器侧的存取一律经同一套校验）：`page` 必填，必须是 `ENUM_NAV_PAGE` 里的名字，长度不超过 16 个字符；
  `retest`、`armed`、`dirSeen` 给了就必须是布尔（缺省为假）；`queue` 给了就必须是步骤名数组（缺省为空，最多 `ENUM_STEP_ID` 的个数项，名字同样不超过 16 个字符）；
  `gainAck` 给了就必须是 null 或不小于 0 的 32 位整数（缺省为 null，小数、布尔、字符串都不收）；
  不是重测时没有 `armed` 与 `queue`；重测时 `page` 不是 `report`，`queue` 里没有重复、没有 `connect`、没有 `page`。多出来的字段忽略。
  处理器的 `setNavState` 存之前过同一套校验，不合格的（页面下标越界、字段互相矛盾）存成接通页、没有重测，不会存下之后出快照时越界读页面名表的状态。
  工程里读出来的页面同样不可信：校验不过的一律当作接通页、没有重测（`NavState.h` 的 `fromSavedPage` 经 `sanitised`）。
- 页面怎么用（界面的约定，不是原生的行为）：
    - 首屏取 `nav.page`；`page` 不认识、这一页此刻没有（耳机麦没有方向步）或 `nav` 不是对象，回到接通页，`retest`、`queue`、`armed` 一并作废（它们是按原来那一页记的）；快照里没有 `nav` 这个字段（旧的原生端）时照旧按结果挑首屏。
    - 窗口关着时有一步在跑：首屏是这一步（接通观察不算）。它就是 `nav.page` 时，`retest` 与 `queue` 接着算，做完停在这一步的结果页，继续按钮写队列的下一项或“回到报告”。
    - 窗口关着时这一步在后台做完了：`armed` 的页回到那一页的准备页；否则落在这一步（`nav.page`）的结果页，`queue` 照旧、继续按钮还在（页面此刻的位置仍是 `{page, retest: true, queue, armed: false}`，所以做完停着时关窗再开也是同一页）；作废了的停在这一页、不再算重测。
    - 回到报告页时此刻没有信号：仍回报告，左栏的信号状态与各步“开始”的锁照常（接通观察停在哪一页都在听）。
    - 上报的时机：页面在点了报告里的重测时就把 `{page: 第一步, retest: true, queue}` 报上去，不等第一份“在跑”的快照，这之间关窗也接得上；开始被拒就撤回、报回报告页。
      页面被强制换页（话筒改成耳机麦、方向步没了）时，重测的去处跟着作废，报的是页面落脚的那一页、没有重测。
- 隐私：只有页面 id、步骤名、增益结果的编号和看过提示卡没有，不含音频、不含路径。存进工程的只有页面 id。

### 增益没过关时的警告页（追加：`nav` 末尾的 `gainAck`）

底噪、房混、距离的结论受增益影响。增益没过关时，页面在这三步的准备页之前先显示一页警告；用户可以去调增益，也可以“仍要继续”。
这是界面的约定：原生端不加锁，`startStep` 照常接受，宿主测试的探针不受影响。

- 没过关（`flow-core.js` 的 `gainLock`，按这个顺序判）：没有 `results.gain`；它的 `stale` 为真；`digitalClip` 或 `maybeFlatTop` 为真；
  `band` 是 `too-quiet` 或 `too-loud`。`quiet` 与 `loud` 不算。
- 用户按“仍要继续”后，页面把此刻的增益结果记成一个数，经 `setNav` 报上来：`steps.gain.runs` 的两倍，结果已过期再加 1（没测过增益时是 0）。
  只有 `gainAck` 等于现在算出来的数时才算数，三步一起不再警告。增益重测做完、或结果才过期，这个数都会变，自然不再算数，
  窗口关着时变的也一样。数没变而增益变了（没测过增益就报了改动、宿主换了工程里的结果）时，页面把它清成 null。
- 原生端只校验、保存、带回这个数，不判断它算不算数。关窗再开还在；新实例和重开工程都是 null。
- 旧的原生端没有这个字段：页面当作没按过，在本窗口内自己记着，关窗后要再按一次。
- 警告页的颜色：没有增益结果、结果过期是琥珀，其余是红（`flow-core.js` 的 `gateTone`）。
- 增益没过关时，不管按没按过，底噪、房混、`directRatio` 的卡都标存疑、变灰：步骤自己的结果页照常写结论，原因写在卡底；报告和详情
  在结论的位置写“存疑”。这三项如果是在增益调好之前测的，增益重测合格后仍标存疑，直到它们自己重测；中间增益又重测过几次都一样。
- “之前测的”由原生端记在那一步上（`steps.<id>.badGain`，规则在 `Session.cpp` 的 `measuredUnderBadGain`）：做完的那一刻，增益按上面的
  规则没过关，就为真；底噪还包括增益偏低（`quiet`）。增益合格时测的，之后增益再怎么变都不改它。它跟着工程存。
- 旧的原生端没有 `badGain`：页面当作不是，只按现在的增益标存疑。

### 指向的提示卡（追加：`nav` 末尾的 `dirSeen`）

指向可以不做。第一次进到这一步、本来要显示准备页时，页面先显示一张卡说明它可选，可以跳过去增益，也可以现在就测。
这是界面的约定，原生端不参与：`startStep("direction")` 照常接受。

- 出的条件（`flow-core.js` 的 `dirIntro`）：`dirSeen` 为假，`steps.direction.status` 是 `idle`，也没有 `results.direction`。
  有结果、过期、作废、正在测都算测过，不出。耳机麦没有这一步。
- 页面在这几种时候把 `dirSeen` 记成真：按了卡上任一个按钮；从卡上翻到别的页；没经过卡就打开了指向的准备页
  （报告的“去测试”、报告顶部的按钮、详情里的按钮、单项重测、重测队列走到指向）；指向开始测了。记成真以后不再清掉。
- 原生端只校验、保存、带回。关窗再开还在；新实例和重开工程都是假，所以指向还没测过时会再提示一次（工程里存着指向的结果就不出）。
  停在卡上时关窗再开，还是这张卡。
- 旧的原生端没有这个字段：页面当作没看过，在本窗口内自己记着，关窗后再提示一次。

## 首次打开的选语言页（追加：根末尾的 `langChosen`）

第一次打开插件时界面语言是按系统语言猜的，用户不一定知道右上角能换。所以还没有显式选过语言时，页面先盖一页让用户选。

- `langChosen`（布尔）：用户级设置里记着“显式选过语言”就为真。原生端在开窗时读一次；`setLang` 被接受后立刻为真
  （随后推的那份快照就带着），不管语言有没有变、设置文件写没写进去。
- 设置文件写不进去时，这次选择仍在本进程里记着：同一个宿主进程里之后开的窗口 `langChosen` 仍为真、`lang` 仍是刚选的语言。
  重开宿主后以文件为准，可能再问一次。
- 同时开着的别的插件窗口不会被通知：它们各自在开窗时读过一次，可能各问一次。不做跨窗口、跨进程的通知。
- 页面怎么用（界面的约定，不是原生的行为）：
    - `langChosen` 严格为 `false` 才显示；字段缺失（旧的原生端）、不是布尔，都按选过处理。
    - 这一页盖住整个窗口，三种语言各一行，当前的 `lang`（没选过时就是按系统语言猜的那一种）那一行是主按钮；
      系统语言不是这三种时原生给的是 `"en"`，英文那一行是主按钮。
    - 点哪一行都调 `setLang`（接受预选的那一行也调，否则“选过”写不下去），并且不等回执就收起：这个页面在这次开窗里不再显示，
      之后的快照里 `langChosen` 仍为假（回执晚到、调用失败）也一样。
    - 排在首次启动的指南之前：这一页收起后才自动打开指南，指南用刚选的语言。
- 隐私：只有一个布尔，不含路径。

## 参考句对照（追加：`startPhraseRef`、`startPhraseCheck`、`stopPhraseLoop`、`deletePhraseRef`、`setPhraseChecks`、根上的 `phrase`、`results.phrase`）

参考句对照是独立页面，不进六步流程，步骤条与报告的“全部测完”判定都不包含它；与常规步骤共用采集与工作线程、互斥运行。

- 根上的 `phrase`（`SNAPSHOT_PHRASE`）：
    - `mode`（`ENUM_PHRASE_MODE`）：`none`、`reference`（建参考中）、`compare`（循环对照中）。
    - `status`（`ENUM_STEP_STATUS`）：`idle`、`running`、`done`、`invalid`。
    - `invalidReason`（`ENUM_RETEST_REASON`）：采集作废原因（`offline-render`、`overflow`、`callback-gap`、`rate-changed`、`layout-changed` 等）。
    - `hasReference`（布尔）：是否已有保存的两遍参考特征。
    - `refCreatedAtMs`（整数，Unix 毫秒）：有参考时为建立时刻，无参考为 0。
    - `refSampleRate`（数字，Hz）：有参考时为建立参考时的采样率，无参考为 0。
    - `refError`（`ENUM_PHRASE_REF_ERROR`）：`none`、`mismatch`（两遍不是同一句）、`insufficient-points`（干净活跃点不够）、`changed-during`（本次建参考期间报过任何改动）；建参考失败时填，原参考不被覆盖。
    - `takeIndex`（整数）：最近一遍完成的对照编号（从 1 起，无对照结果时为 0）。
    - `loopSeq`（整数）：当前 `results.phrase` 所属对照循环的序号（会话内单调递增，无对照结果时为 0）；与 `takeIndex` 一起区分新一轮循环的第 1 遍和旧循环的第 1 遍。
    - `checks`：当前勾选项数组，按 `ENUM_PHRASE_CHECK_ITEM` 顺序返回。
- `ENUM_PHRASE_CHECK_ITEM` 顺序为 `level`、`distance`、`low`、`high`、`alpha`、`pitch`、`rate`。
  `ENUM_PHRASE_CHECK_STATUS` 顺序为 `unchecked`、`pass`、`fail`、`unknown`。
- `setPhraseChecks` 保留两遍参考、最近对照遍数和过期标记。说话为默认勾选（新工程，以及没存过勾选的旧工程），包含全部七项。唱歌勾选 `distance`、`high`。
  工程里存过的勾选原样读回，不跟着预设改。
- 每遍只有朗读段 `phrase-speech`（最长 15 s，丢掉开头 `phrase.silence_drop_s` = 0.3 s 避开点击声，最短有效时长 1 s；手动 `endPhase` 需在扣除开头 `phrase.silence_drop_s` 和结尾点击保护 `session.click_guard_s` 后仍满 1 s 才允许结束，或在连续朗读达到 `phrase.speech_vad_min_voice_s` 后检测到约 1 s 连续安静时自动结束）。
- 建参考共 2 遍（`live.rounds` 为 2），两遍互比通过对齐且特征未超存储上限后存为参考（只存特征）并清掉旧的 `results.phrase`。采样率超出 8–768 kHz（`phrase.sample_rate_hz`）时 `startPhraseRef` 与 `startPhraseCheck` 均回 `disabled`。
- 对照为连续循环（`live.rounds` 为 0）：每遍完成后立即更新 `results.phrase`、`phrase.takeIndex` 与 `phrase.loopSeq`（新结果覆盖旧结果），继续下一遍；调 `stopPhraseLoop` 结束循环并保留最近一遍结果，调 `cancelStep` 取消并恢复开始前的状态与旧结果（运行期间上报的过期标记保留）。窗口关闭（编辑器析构）时自动停掉进行中的对照循环并保留最后一次对照结果；建参考关窗照旧继续。
- `deletePhraseRef` 删除参考特征并清掉 `results.phrase`；参考句运行中回 `busy`。

## 电平管外的圆点（追加：`plosive.loudestDbfs`、`sibilance.loudestDbfs`）

左栏电平管的刻度是绝对电平。位置步的三项各给一个“最响一次”的绝对峰值，画成管外的圆点，和管上人声的峰值放在一起看：
增益不变、人声峰值保持在目标区间时，看得出喷麦、齿音、口水音离满刻度和人声有多远。直混比是比值、没有电平，不上管。

- `click.loudestDbfs`（口水音）：见下一节，约 `click.highpass_hz` 高通之后的峰值。
- `plosive.loudestDbfs`（喷麦）：最重的那一下（`worstRatioDb` 所在的音节）起音峰值窗口里不滤波的样本峰值。窗口就是量瞬态比时取低频峰值的那一段
  （起音前后 `plosive.peak_window_ms`，按包络帧覆盖的样本算）。取最重的一下而不取峰值最大的音节：字表里每个音节都是一个事件，峰值最大的
  多半只是元音最响的那个字。不滤波：爆发的能量主要在低频，电平管量的是整段信号，滤掉低频就和管上的峰值对不上了。
- `sibilance.loudestDbfs`（齿音）：各擦音所在帧覆盖的样本，先经 `sibilance.mid_high_band_hz` 下沿（现为 3 kHz）的巴特沃斯高通
  （`sibilance.peak_filter_order` 阶），再取峰值，各擦音里取最大。要先滤波：擦音帧只要求 3-12 kHz 比 200-1500 Hz 高，200 Hz 以下
  （呼吸、闷响、浊擦音的基频）不看，首尾两帧和并进来的帧间空隙还会盖到紧挨着的元音，这些成分的样本峰值往往比擦音本身大，
  不滤波的峰值就成了元音或闷响的。高通而不是 3-12 kHz 带通：12 kHz 以上也是擦音的能量，采样率低时（例如 22.05 kHz）带通的上沿也放不下。
- 三项都是样本峰值，在分析采样率上量（最高 48 kHz，更高的先整数倍抽取）；管上的液面是真峰值，同一段信号的样本峰值只会比它低一点。
  喷麦、口水音的结果不随增益过期（瞬态比、每分钟次数与增益无关），这两个区段的 `stale` 照旧；但三个圆点都是位置步那一次的绝对电平，
  增益一变三个都不再准。
- 次数为 0（`click.count`、`plosive.events`、`sibilance.events`）时不是测量值（为 0）；读回的旧工程没有后两项，为 `null`。这两种情况界面都不画圆点。
  颜色跟卡片的 `tone`，不分档（`none`）时画灰色。
- 过期：位置步的 `status` 是 `stale`，或者齿音区段的 `stale` 为真，三个圆点都画成过期。齿音区段随调增益、挪位置、换房间、采样率变化过期，
  界面拿它当这一次绝对电平的过期标志，齿音 0 次不画圆点时也一样。各自区段的 `stale` 也让自己的圆点过期；不过快照里位置步产出的
  任一项过期时，位置步已经是 `stale`，所以实际流程里三个圆点总是一起过期。齿音区段带着三个圆点一起过期是有意的耦合：改动齿音或位置步的
  过期规则时，要同步复核这三个圆点。过期的圆点和标签画灰色虚线，悬停提示与读屏文字加“已过期”。字段和原生的过期规则都没有变
  （见 `docs/contract-changes/20261207-meter-dots-stale-after-gain.md`）。

## 口水音的口径与三档的显示

- `click.loudestRelDb` 与 `click.loudestDbfs` 是约 `click.highpass_hz`（现为 2 kHz）高通之后的峰值，前者相对本人语音，后者是绝对电平；
  `count` 为 0 时这两项不是测量值（留 0），界面不显示数值，也不在电平管上画圆点。
- 位置步四项的词是“优秀、一般、较差”，按 `severity` 写，颜色用 `tone`，界面不按数值自己分档。`graded` 为 `false` 时写“未分档”、无色；
  要再测时写“无法判断”。不写“正常”或“少”，档位也不当作距离标尺的证据。
- `direction.repeatIndex` 与 `directionIndex` 用同一套编号：0 是测试开始时面对的方向。界面里的“方向 n”就是这个编号加 1，
  重唱确认的文案用它点出要重唱的那两个方向，不写转了多少度。

## 约束

- 载荷只含数值与枚举名，不含音频、不含路径；界面文案全部走 i18n，不从原生拿句子。
- 单位：电平 dBFS 或 dB，频率 Hz，时间秒（`Ms` 结尾的字段是毫秒），距离米（`M` 结尾），占比 `Pct` 结尾为百分数。
