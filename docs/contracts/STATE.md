status: frozen

# 插件 state 契约（存进工程的那一份）

宿主保存工程时调 `getStateInformation`，打开工程时调 `setStateInformation`。插件在这里存测试结果，重开工程后报告还在。
格式与读写在 `src/session/ProjectState.h` / `.cpp`（不依赖 JUCE），压缩在插件层（`src/plugin/MiciriProcessor.cpp`，JUCE 自带的 zlib）。
测试：`tests/session/state_test.cpp`（格式、坏数据、时序）与 `tests/plugin/state_test.cpp`（处理器之间来回、压缩）。

## 存什么、不存什么

| 存 | 不存 |
|---|---|
| 各项结果（`results`）与被换下来的上一次（`previous`），含置信度 | 音频，任何样本 |
| 方向分析（还要不要重唱那一对、那一对是谁、确认的优势） | 正在进行的那一步的采集与 `live`（进行中的一步按它开始前的状态存） |
| 每步的状态（只存 `idle`、`done`、`invalid` 与作废原因）、做完过几次（`runs`）、最近一次做完的墙钟时刻（`doneAtMs`） | 宿主在离线渲染的标志 |
| 每步的证据包（包络与事件，见 `BRIDGE.md`“证据波形”）与它的 `rev` | 结果里的证据标记（`evidence.marks`）：界面只用证据包 |
| 过期集合；后面几步要用的量（分析哪一路、之前听到过信号、增益步的说话电平、接通步的底噪） | 语言、缩放、指南看过没有：这些是全局设置，在用户设置文件里 |
| 位置步之间报过的改动（上次位置步以来、上两次位置步之间调过增益或换过房间） | |
| 声道提示关掉了没有、话筒类型、测量时的采样率与声道数 | |

## 字节布局

整数一律小端。头 16 字节，后面是块串：

| 偏移 | 类型 | 内容 |
|---|---|---|
| 0 | 4 字节 | 魔数 `MCRS` |
| 4 | u32 | `abi`，现为 1 |
| 8 | u32 | 标志：位 0 为 1 表示块串经 zlib（RFC 1950）压缩；其余位必须为 0 |
| 12 | u32 | 块串的总长（压缩前），上限 4 MiB |
| 16 | | 块串；压缩时是 zlib 流，必须恰好解出上面那么多字节 |

块：4 个字节的名字（ASCII）、u32 长度、内容。块内字段按下面各表的顺序紧挨着写。
字段宽度按类型：`b` 布尔 1 字节（只许 0、1）；`e` 枚举 1 字节（`src/core/result/Enums.h` 里的序号，也就是 `ENUM_*` 名表的下标）；
`i32` 4 字节；`u32` 4 字节；`i64` 8 字节；`n` 计数 8 字节（无符号，不超过 2^53，界面按 JS 的安全整数读）；`f64` IEEE 754 双精度
8 字节（必须有限；写的一侧遇到非有限数写 0）；`i16` 2 字节；`f64×4` 是四个 `f64`。

| 块 | 个数 | 字段 |
|---|---|---|
| `SESS` | 1 | `f64` 采样率（≥ 0）；`u32` 声道数（≤ 64）；`e` 话筒类型；`b` 声道提示已关；`e` 分析哪一路；`b` 之前听到过信号；`b` 有说话电平；`f64` 说话电平（dBFS，A 加权）；`f64` 接通步的底噪（线性）；`b` 上次位置步以来调过增益；`b` 上次位置步以来换过房间；`b` 两次位置步之间调过增益；`b` 两次位置步之间换过房间 |
| `STEP` | 每步一块 | `e` 步骤；`e` 状态（只许 `idle`、`done`、`invalid`）；`e` 作废原因（`RetestReason`）；`f64` 进度秒（≥ 0）；`n` 做完过几次；`i64` 最近一次做完的时刻（Unix 毫秒，0 到 2^53，没做完过为 0） |
| `RSLT` | 每项结果一块 | `u8` 位置（0 现在的结果，1 被换下来的上一次，2 方向分析里的那份）；`u8` 区段（`Section` 序号：无信号、声道、增益、噪声、电流声、设备降噪、混响、D/R、喷麦、齿音、口水音、方向、距离）；`b` 过期（只对位置 0 有意义，其余写 0）；`e` 可信度；`e` 再测原因；然后是这一项的字段（下表） |
| `DIRA` | 0 或 1 | `b` 还要重唱那一对；`i32` 那一对的另一个方向（-1 为没有）；`f64` 确认的优势（dB）。位置 2 的 `RSLT` 必须写在它后面 |
| `EVID` | 每步至多一块 | `e` 步骤；`n` `rev`（≥ 1）；`f64` 时长秒；`f64` 格宽秒；`u32` 格数 c（≤ 65536）；c 个 `i16` 最小值；c 个 `i16` 最大值（都在 -1000..1000）；`u32` 事件数 m（≤ 4096）；m 个事件，每个 25 字节：`e` 种类（`EVIDENCE_EVENT_KINDS`）、`f64` 起点秒、`f64` 长度秒、`f64` 电平 |

`RSLT` 里各项的字段（名字同 `Results.h`；`int` 是 `i32`，`std::int64_t` 是 `i64`，枚举是 `e`，其余是 `f64`）：

| 区段 | 字段 |
|---|---|
| 无信号 | `zeroSeconds`、`maxFrameDbfs`、`p10FrameDbfs`、`riseDb`、`state` |
| 声道 | `floorDbfsL`、`floorDbfsR`、`activeDbfsL`、`activeDbfsR`、`deltaDb`、`weakRiseDb`、`sumOverFloorDb`、`diffOverFloorDb`、`usedFallback`、`kind`、`statusL`、`statusR`、`analysedChannel` |
| 增益 | `samplePeakDbfsL`、`samplePeakDbfsR`、`truePeakDbfsL`、`truePeakDbfsR`、`loudnessLkfs`、`digitalClipRunsL`、`digitalClipRunsR`、`flatPlateauPeaksL`、`flatPlateauPeaksR`、`band`、`digitalClip`、`maybeFlatTop` |
| 噪声 | `noiseDbfs`、`noiseDbfsA`、`snrDb`、`noisePeakDbfs`、`band` |
| 电流声 | `fundamentalHz`、`overFloorDb`、`energySharePct`、`highestHarmonicHz`、`levelDbfs`、`peakDbfs`、`kind`、`slight` |
| 设备降噪 | `longestZeroMs`、`zeroRuns`、`detected` |
| 混响 | `t20Sec`（×4）、`tMidSec`、`bandPnrDb`（×4）、`bandR2`（×4）、`repeatMaxOverMin`、`band`、`gated` |
| D/R | `drDb`、`lowerBoundOnly`、`severity`、`graded` |
| 喷麦 | `worstRatioDb`、`events`、`severity`、`lowSensitivity`、`eventsOverModerate`、`eventsOverHeavy` |
| 齿音 | `midHighDb`、`highDb`、`effectiveBandwidthHz`、`events`、`highOverVowelDb`、`vowelEvents`、`severity`、`highBandDisabled`、`graded` |
| 口水音 | `perMinute`、`loudestRelDb`、`loudestDbfs`、`analysedSeconds`、`count`、`severity` |
| 方向 | `levelDb`（×4）、`brightnessDb`（×4）、`currentIndex`、`bestOtherAdvantageDb`、`kind` |
| 距离 | `closeEvidence`、`farEvidence`、`drDeltaDb`、`plosiveDeltaDb`、`sibilanceDeltaDb`、`empiricalLimitM`、`kind`、`drSign`、`plosiveSign`、`sibilanceSign` |

## 读的规则

宿主给的字节一律当不可信数据。

- 空、短于 16 字节、魔数不符：不是这个插件的，会话从空白开始（话筒类型回到“不确定”）。
- 比自己新：`abi` 比自己大、头里有不认识的标志位、或者块的边界都对但有枚举越界（新版本在同一个 `abi` 里给枚举追加的取值）。
  不读，会话从空白开始；之后宿主取状态时**原样写回宿主给的那份字节**，直到下一次给状态。用旧版本打开、存盘，
  不会把新版本存的结果冲掉，代价是这期间在旧版本里新测的也存不进去（见 `KNOWN_ISSUES.md`）。
  枚举越界不当坏数据，是因为给枚举追加取值是常规改动（比如再测原因、话筒类型）；真坏了的数据恰好只坏在枚举上、块的边界与
  压缩校验都还对的情形极少；真遇上了，这一版读不出、原样带着它，期间新测的也存不进去，和遇上新版本的工程一样。
- 下面任何一条都让整份不用（从空白开始），不会只读一半：`abi` 为 0、总长超过 4 MiB、解压出来的长度不对、
  块的长度超出剩下的字节、块多于 1024 个、布尔不是 0 与 1、非有限数、计数超过 2^53、时刻为负、状态是 `running` 或 `stale`、
  置信度自相矛盾（`isConsistent`）、证据的格数与事件数超过上限或超出块里剩下的字节、包络值超出 ±1000、位置 2 的结果前面没有 `DIRA`。
  这些毛病新版本也写不出来，所以和越界的枚举同时出现时按坏数据算；只有依赖枚举取值的检查（置信度是否自相矛盾）在有越界的
  枚举时不做（越界的取值读成了默认值）。
  每个长度先和剩下的字节、各自的上限比过再分配，所以分配的量跟着实际给的字节走，不会因为一个写坏的长度去要一大块内存。
- 块里缺了末尾的字段（旧版本写得少）：缺的留默认值。块里多出末尾的字节（新版本追加的字段）：不看。
- 不认识的块名，以及认识的块里步骤号、位置、区段超出自己认识的范围：整块原样留着，下次存的时候接在后面写回。

## 写的规则

写出来的东西自己一定读得回：

- 计数写成不超过 2^53，做完的时刻写成 0 到 2^53（电脑时钟再离谱也一样），声道数写成不超过 64，非有限数写成 0。
- 这一版自己的块至多 41 个，总长远在 4 MiB 以内（六份证据各按上限算约 2.2 MB）。读的上限只会被原样带着的不认识的块撑破：
  接在后面写回时，块数或总长到上限就停，后面放不下的不认识的块丢掉（保留前面的，次序不变）。

## 恢复的时机与语义

- 状态可能在 `prepareToPlay` 之前给，也可能在一步进行中给、连续给几次。进行中的那一步按取消处理（不算做完，结果回到开始前），
  然后整份换成读回来的。
- 读回来的结果照原样（过期的仍过期）。之后宿主 `prepare` 的采样率和测量时不同：全部过期；声道数不同：按布局变化的过期规则
  （`RESULT.md`）。给状态时已经 `prepare` 过的，直接和宿主现在的比。
- 证据的 `rev` 严格单调：读回来的每份证据的 `rev` 取存的值与这一步此前用过的最大值加 1 中较大的，界面按（步骤，`rev`）缓存不会拿到旧图。
- 快照的 `restored`：读回来的结果里有接通以外的一步做完过，且之后还没做完接通以外的新的一步。接通观察是界面在没有信号时自己开的，
  它做完不算重测。
- 宿主取状态可能不在消息线程：按 `Session::version()` 与话筒类型缓存，状态没变时直接给上一次的字节。
- 存的内容改了（做完一步、一步作废、用户报改动、关掉声道提示、换话筒类型），插件在消息线程上告诉宿主工程改了
  （`updateHostDisplay` 带 `nonParameterStateChanged`，VST3 里是 `setDirty`）：插件没有参数，宿主没有别的途径知道，
  不说的话宿主关工程时可能不提示保存，新测的结果就没存进去。宿主给状态、宿主 `prepare`、取消、进行中 `live` 的更新都不算。
  JUCE 8.0.8 的 AU 包装不处理这个标志（见 `KNOWN_ISSUES.md`）。

## 大小

压缩前主要是证据包络。一份六步都做过（位置与增益各做两次，有上一次）的合成状态压缩前 118,886 字节，压缩后 22,718 字节
（REAPER 这类把状态写成 base64 的宿主里约 30 KB）；压缩出来不比原来小时不压缩、标志位 0。

## 变更

- 只在块的末尾追加字段，或者加新块；旧版本读新文件时末尾的字段不看、新块原样写回。块内已有字段的顺序、宽度、含义不改。
- 经旧版本存一次盘会丢什么：
  - 块尾追加的字段：旧版本写回时只写自己认识的字段，经它存一次盘就回到默认值。只能放回到默认值也无妨的东西。
  - 新块：原样带回，但旧版本改了结果时它不跟着改。要和某项结果一起走的，写在那一项的块里（新区段的结果、过期标志都在它
    自己的 `RSLT` 块里，旧版本整块原样带回）；不要另开一块记“哪几项怎样”，旧版本换掉那几项时它会对不上。
- 给枚举追加取值、在头里加标志位：不用升 `abi`。旧版本读到越界的取值、不认识的标志位，整份按比自己新处理（见“读的规则”）。
- 事件是定长 25 字节：事件要加字段时换一个新块，不改 `EVID`。
- 改了已有字段的含义、旧版本读了会读错时，`abi` 加 1。
- 改动走契约变更规则：同一个 PR 更新本文件，并新增 `docs/contract-changes/<YYYYMMDD>-<slug>.md`。
