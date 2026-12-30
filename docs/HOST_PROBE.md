<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 宿主探针（仅测试构建）

给做宿主测试的人看。外部的宿主测试脚本读不到 WebView，插件也没有参数可读，所以测试构建的插件自己把计数写成一个 JSON 文件，
脚本去读这个文件，就能断言“插件在各种渲染模式下看到的离线标志”和“离线时分析次数为 0”。

**发布版完全不含这段代码。** 探针的源文件不编进发布版插件，二进制里没有探针代码，也没有下面的环境变量名。

## 开关

| 开关 | 说明 |
|---|---|
| CMake 选项 `MICIRI_HOST_PROBE` | 默认 `OFF`。`ON` 时探针的源文件编进插件，并给插件目标加编译定义 `MICIRI_HOST_PROBE=1` |
| 环境变量 `MICIRI_HOST_PROBE_JSON` | 计数 JSON 的输出路径（宿主进程启动前设好）。没设或为空，就不写计数 |
| 环境变量 `MICIRI_HOST_PROBE_SCRIPT` | 自动操作脚本的路径，见下文“自动操作”。没设或为空，不执行任何动作 |
| 环境变量 `MICIRI_HOST_PROBE_OUT` | 自动操作的输出目录（要事先存在），见下文“输出文件”。没设或为空，不写 step、phrase 与 final 文件 |

三个变量都没设时探针什么都不创建，也不起定时器。

构建：`cmake -S . -B <构建目录> -DJUCE_PATH=<JUCE 检出> -DMICIRI_HOST_PROBE=ON`。ON 构建只用于宿主测试，不得发布。

## 什么时候写

- 消息线程上约每 250 ms 写一次，内容没变就不写。
- `prepareToPlay`、`releaseResources` 和插件实例销毁时各再写一次，所以宿主关掉插件后文件里是最后的数字。
- 写法是先写同目录的临时文件，再原子改名覆盖：读文件的一方永远看不到写了一半的文件。目标目录要事先存在，插件不替你建。
- 写失败（目录不存在、没权限、文件被读者占着）不会影响音频，也不会弹窗；下一个节拍会再试。

## 字段

`schema` 固定为 1；字段改名或含义变化时才升。所有计数从进程里第一个插件实例创建起累计，**同一进程里的多个实例合计，写进同一个文件**，
所以做宿主测试时每个宿主进程只放一个实例，最好每次测试换一个输出路径。

| 字段 | 含义 |
|---|---|
| `schema` | 固定 1 |
| `pid` | 宿主进程号（用来确认读到的是这次启动写的文件） |
| `sampleRate`、`maxBlockSize` | 最近一次 `prepareToPlay` 的采样率与最大块长 |
| `numInputChannels`、`numOutputChannels` | 最近一次 `prepareToPlay` 时主总线的声道数 |
| `prepareCount` | `prepareToPlay` 被调用的次数 |
| `blocksTotal` | 收到的有样本的音频块数（0 样本的调用不计），恒等于 `blocksNonRealtime + blocksRealtime`，也恒等于 `blocksAllZero + blocksNonZero` |
| `blocksNonRealtime` | 宿主告诉插件“现在是离线处理”（`isNonRealtime()` 为真）时收到的块数 |
| `blocksRealtime` | 其余的块数 |
| `blocksAllZero` | 内容全是 0 的块数（+0 与 -0 都算 0；NaN、Inf、非规格化数算有内容） |
| `blocksNonZero` | 有内容的块数 |
| `editorOpens`、`editorCloses` | 编辑器被创建、被销毁的次数 |
| `analysisCount` | 测试的工作线程每调一次分析函数加一（房间步边收边看拍手也算；编辑器开着、信号还不正常时界面自己开的连接观察，一轮做完也算，关窗即取消）；验证宿主与宿主报离线渲染时不开始测试，必须是 0。例外：宿主没报的离线渲染要等快于实时的判断，房间步在那之前边收边看拍手的几次会计入（这一步随后作废），见 `KNOWN_ISSUES.md` |
| `uiReady` | 页面完成启动的次数：页面拿到并应用了第一份快照，向插件报告启动完成。每打开一次窗口（或点一次重试、页面没了以后自动重新加载一次）且页面起来了，加一 |
| `uiFallback` | 编辑器切到兜底面板的次数（缺运行时、页面缺失、启动出错、看门狗超时、页面反复没了都算） |
| `bridgeRoundTrips` | 桥往返次数：页面调一次插件的桥函数并拿到回执，加一（兜底面板显示时回的 not-ready 也算）。为 0 说明页面一次都没调到插件 |
| `uiLostProcess` | 窗口开着时页面没了，原因是系统通知网页进程终止（只有 macOS 有这个通知） |
| `uiLostNoReply` | 窗口开着时页面没了，原因是连续几次探问没有应答（页面卡死，或一直停在启动过程里） |
| `uiLostBlank` | 窗口开着时页面没了，原因是页面变成空白、或已经不是插件的页面 |
| `lastIsNonRealtime` | 最近一个块收到时的离线标志；还没收到任何块时为 `false` |

示例（离线渲染 3 块之后）：

```json
{
  "schema": 1,
  "pid": 12345,
  "sampleRate": 48000,
  "maxBlockSize": 512,
  "numInputChannels": 2,
  "numOutputChannels": 2,
  "prepareCount": 1,
  "blocksTotal": 3,
  "blocksNonRealtime": 3,
  "blocksRealtime": 0,
  "blocksAllZero": 1,
  "blocksNonZero": 2,
  "editorOpens": 0,
  "editorCloses": 0,
  "analysisCount": 0,
  "uiReady": 0,
  "uiFallback": 0,
  "bridgeRoundTrips": 0,
  "uiLostProcess": 0,
  "uiLostNoReply": 0,
  "uiLostBlank": 0,
  "lastIsNonRealtime": true
}
```

界面的几个计数（`ui` 开头的和 `bridgeRoundTrips`）只在编辑器打开时变化，而且从处理器创建起累计、不清零，所以要按开窗前后的增量判。宿主测试判“界面起来了”时，
看一次打开窗口之后 `uiReady` 增量为 1、`uiFallback` 增量为 0、`bridgeRoundTrips` 增量至少为 1（兜底面板回的 not-ready 也计数，
所以它要和 `uiReady` 一起判）；页面要等 WebView2 起来再加载，冷启动要几秒，所以窗口要开够时间再读。`tests/host` 的 `ui-start`
场景就是这样判的：窗口保持 10 秒，并在开窗后的几个时刻截图，图只留在本机。

`uiLost` 开头的三个是页面没了的次数，每次按原因记在其中一个上，发现时就记。之后多半自动重新加载，页面起来了 `uiReady` 再加一；
一分钟里第三次就改显示兜底面板，`uiFallback` 加一。正常跑完应当都是 0。大于 0 时窗口可能看着正常（已经恢复了），
所以要看这三个数，不能只看截图；同样的原因与次数也写在插件的日志里（`page lost: …`）。怎么判见 `src/plugin/PageWatch.h`。

## 自动操作

宿主测试工具读不到也点不了 WebView，所以测试构建的探针可以按脚本自己调用桥上的几个函数，把一段真实录音按测试步骤的时间轴拼好，
挂在轨道上实时播放（1 倍速渲染），插件就像用户在界面上点了一样跑完测试流程。动作直接作用在处理器持有的测试会话上，**不需要打开编辑器**。

脚本是一个 JSON 文件（UTF-8，不超过 1 MiB、10000 个动作）：

```json
{
  "schema": 1,
  "actions": [
    { "at": 0.5, "do": "setMicType", "arg": "condenser" },
    { "at": 1.0, "do": "startStep", "arg": "connect" },
    { "at": 12, "do": "startStep", "arg": "gain" },
    { "at": 200, "do": "reportChange", "arg": "position" },
    { "at": 201, "do": "startStep", "arg": "position" }
  ]
}
```

- `at`：**插件已处理的样本秒**，从探针看到的第一个有样本的块起算（样本数除以收到它们时的采样率；宿主中途换采样率重新准备时，
  之前的样本仍按旧采样率算，时钟不跳），不是墙钟。渲染里样本流是确定的，
  墙钟会被宿主启动、打开工程带偏。还没收到有样本的块时时钟没开始，`at` 为 0 的动作也要等第一块。`at` 不得小于前一个动作的 `at`。
- `do`：六步流程支持 `setMicType`、`startStep`、`cancelStep`、`reportChange`、`dismissChannelPrompt`、`startPhase`、`endPhase`、`backPhase`、`redoPhase`、`finishPhase`。
  `setMicType`、`startStep`、`reportChange` 必须给字符串 `arg`，取值同桥契约的枚举；其余不带 `arg`。
- `setNav` 必须给字符串 `arg`，取值为 `connect`、`gain`、`quiet`、`room`、`position`、`direction`、`report` 或 `phrase`。
  关窗时记下指定页面，清空重测状态和队列，下次开窗以该页为首屏；窗口已打开时回成功，页面状态保持原样。
  `direction` 还没测过时，开窗看到的是说明这一步可选的提示卡，不是准备页（见 `contracts/BRIDGE.md` 的“指向的提示卡”）。
- `startPhraseRef` 开始建参考，读两遍；`startPhraseCheck` 开始循环对照，没参考时回 `no-reference`。
  两个开始动作都会等上一步结束并交出 step 文件。离线渲染等不能开始的情况回 `disabled`。
  `stopPhraseLoop` 停循环，保留最近一遍发布的结果；没有对照循环时回 `no-phase`。
  `deletePhraseRef` 删除参考和对照结果，参考句运行中回 `busy`。这四个动作都不带 `arg`。
- `phases`（可选）：`"auto"`（缺省）或 `"manual"`，决定之后开始的步骤怎样分段，取值以外的一律判脚本不合规。
  六步流程缺省为自动推进，各段首尾相接、按时长推进，下面“拼时间轴”的表照用，五个分段函数（`startPhase` 到 `finishPhase`）都回 `no-phase`。
  关编辑器窗口时，正在跑的若是连接就取消，不管是界面开的还是脚本开的；脚本开 `connect` 时不要同时开关插件窗口。
  `manual` 时同界面一样：第一段随 `startStep` 开始（方向步的第一个方向也待开始），之后每一段待开始，等脚本的 `startPhase`；
  收够最低量后 `endPhase` 可以提前结束，
  没收够回 `not-enough`（记下，接着往下走）。`startPhase` 在上一段还在进行时回 `busy`、每一拍重试，所以可以写在上一段收完之前；
  这一步已经结束时回 `no-phase`。规则与各段的最低量见 `docs/contracts/BRIDGE.md` 的“一段的开始与结束”。
  方向步收完第 4 个方向（确认收完第 2 遍）先停住，要脚本的 `finishPhase` 才分析、往下走，`redoPhase` 重收最后一个方向；
  这两个只在方向步正在收一段时回 `busy`、每一拍重试，所以可以写在最后一段收完之前，但要写在最后一个 `startPhase` 之后；
  别的步骤在跑、方向步在等开始时当场回 `no-phase`（这时停不住，等下去会把后面的动作一起拖住）。`backPhase` 不重试：
  做不到（第 1 个方向、确认的第 1 遍、停住时）当场回 `no-phase`。规则见桥契约的“回到上一段与收完停住”。
  参考句的安静和朗读段自动衔接，不受 `phases` 选项影响。
- 动作按顺序执行。到了 `at` 时若回执是 `busy`（上一步还在跑或还在收尾，比如阶段自动重来拖长了；探针最近一眼还看到有一步在跑时也直接回 `busy`，
  保证上一步的 step 文件先写），这个动作每一拍重试，
  直到不是 `busy`；它后面的动作都等它。其余回执（`bad-step`、`bad-arg`、`disabled`、`no-phase`、`not-enough`、`no-reference`）原样记下，接着往下走。
- 回执与桥相同（`{ok: true}` 或 `{ok: false, reason}`，原因取 `BRIDGE_REASONS`）。
- 脚本读不到、不是合法 JSON、`schema` 不是 1、任何一个动作不合规（未知的 `do`、缺参数、`at` 倒退等）：**一个动作也不执行**，
  原因写进 final 文件的 `script.error`。
- 动作在消息线程的探针定时器上执行。有脚本或输出目录时定时器每 50 ms 一拍，所以动作的实际执行时刻比 `at` 晚不到 50 ms 再加一个块长，
  实际时刻记在日志的 `doneSec` 里；计数 JSON 仍约每 250 ms 写一次。音频线程只多做一次 relaxed 原子加法（每实例的样本计数）。

参考句示例。先在关窗时播放，让 `setNav` 生效。按下文“拼时间轴”的上限，每遍留 18 秒（安静 3 秒、朗读最多 15 秒），建参考两遍留 36 秒。
下面脚本给切换和分析另留约 1 秒。按 1 秒和 19 秒开始的两遍铺建参考音频，按 38 秒开始的一遍铺对照音频。
每遍开头 3 秒留安静。要按这个固定时间轴推进，朗读段应接近计划上限，段内安静短于自动收尾所需时长。
如果素材会触发提前收尾，下一遍的安静段紧接着提前开始，需相应挪动音频和动作的时刻。

```json
{
  "schema": 1,
  "actions": [
    { "at": 0, "do": "setNav", "arg": "phrase" },
    { "at": 1, "do": "startPhraseRef" },
    { "at": 38, "do": "startPhraseCheck" },
    { "at": 57, "do": "stopPhraseLoop" }
  ]
}
```

## 输出文件

写进 `MICIRI_HOST_PROBE_OUT`，写法同计数 JSON（先写临时文件再原子改名；写失败不影响音频，留到下一拍再试）。文件名带宿主进程号，
宿主测试工具在渲染前还有一次“学习”启动也会加载插件，两次的文件不会混在一起。每个宿主进程只放一个插件实例。

- `step-<步骤>-<序号>-pid<进程号>.json`：每一步结束（做完、作废、取消）时写一份。step 和 phrase 文件共用本实例的序号，从 001 起。
  这一步自动重来（倒数后重做一个阶段或整步）不算结束。编辑器开着时从界面开始的步骤也照样写。
- `phrase-<模式>-<序号>-pid<进程号>.json`：建参考用 `ref`，循环对照用 `check`。做完、停止、取消或作废时写一份。
  循环中探针每看到一遍新发布的结果也写一份，以快照的 `phrase.loopSeq` 和 `phrase.takeIndex` 判定。
  探针每拍读取会话当前的结果；同一拍之间若发布了多遍，只能读到最后一遍。停循环时照样写收尾文件，可能再次包含最近一遍的结果。
  `kind` 为 `phrase`，和 step 文件一样带公共字段与动作日志。另有 `seq`、`mode`（`ref` 或 `check`）、
  `phrase`（桥快照的同名根块）、`results.phrase`（同桥快照，没有就是 `null`）、
  `doneSec`（发现结束或结果发布时的样本秒，还没收到样本时为 `null`）和
  `completion`（`left-running` 表示已结束，`take-published` 表示循环中新一遍已发布）。
  一次运行在两拍之间结束，紧接着从编辑器换模式或重开对照循环时，上一次不写收尾文件。探针的开始动作会先为已结束的运行写收尾文件。
- `final-pid<进程号>.json`：`releaseResources` 与实例销毁时各写一次（后写的覆盖先写的）。

| 字段 | step | final | 含义 |
|---|---|---|---|
| `schema` | ✓ | ✓ | 固定 1 |
| `kind` | ✓ | ✓ | `step` 或 `final` |
| `pid` | ✓ | ✓ | 宿主进程号 |
| `processedSec` | ✓ | ✓ | 写文件时插件已处理的样本秒；还没有样本时为 `null` |
| `script` | ✓ | ✓ | `state`（`none` 没给脚本、`ok`、`error`）、`error`（只在 `error` 时有）、`actions`（脚本里的动作数）、`remaining`（还没执行完的） |
| `errors`、`lastError` | ✓ | ✓ | 探针自己出错（异常被吞下、不影响插件）的次数与最近一次的说明，没出过错时 `lastError` 为 `null` |
| `pendingWrites` | ✓ | ✓ | 写失败、排队等下一拍重写的文件数。排满 256 份时丢掉最早的一份，记进 `errors` 与 `lastError` |
| `seq`、`step`、`outcome` | ✓ | | 序号、步骤名、结局：`done` 做完，`invalid` 作废（原因看快照里这一步的 `invalidReason`），`cancelled` 取消。全零停测恢复到 `idle`、`done` 或 `stale` 时也记为 `cancelled`，此时 `snapshot.connect.signalState` 是 `all-zero-from-start` 或 `all-zero-after-signal` |
| `reason`、`stepFiles` | | ✓ | `release` 或 `destroy`；本实例写过几个 step 文件 |
| `snapshot` | ✓ | ✓ | 此刻的快照，见下 |
| `evidence` | ✓ | | 这一步的证据，形状同桥 `getEvidence` 的回执（`{ok: true, evidence}` 或 `{ok: false, reason: "no-evidence"}`），但包络只有 `hopSec` 与 `cells`（格数），没有逐格的 `min`、`max`。作废、取消时是这一步上一次做完的那份（`evidence.rev` 不变），从没做完过就是 `no-evidence` |
| `waiting` | ✓ | ✓ | 到期了但回了 `busy`、正在等的那个动作（字段同下），没有为 `null` |
| `actions` | ✓ | ✓ | 已执行完的动作日志：`index`、`at`、`do`、`arg`、`firstTriedSec`（第一次尝试时的样本秒）、`doneSec`（拿到非 `busy` 回执时）、`busyReplies`、`reply` |

`snapshot` 与桥的快照（`requestInitialState` 的回执）出自同一个拼装函数（`src/plugin/BridgeSnapshot.h`，编辑器也用它），
`micType`、`device`、`recommendedDistance`、`nav`（当前记下的页面位置，可由界面上报、读工程或关窗时的探针 `setNav` 更新）等非界面字段都在，键序相同。区别只有三处：没有编辑器才有的界面字段
`lang`、`uiScale`、`guideSeen`、`langChosen`；`connect.callbackAgeSec` 是会话的占位值（编辑器用墙钟覆盖它）；`fixes` 里没有只有墙钟才看得出的“没有回调”。

音频只存在于内存，探针的输出文件也不写包络的逐格采样：那是由录音派生的波形，测试用的文件用不着它；写出去的只有
分析给出的数值（结果、事件的时刻与电平）和包络的格宽、格数。插件 state 不一样：包络跟着结果存进宿主的工程文件，
这是维护者的决定（重开工程后详情里的证据图还在），格式见 `docs/contracts/STATE.md`，从中能看出什么见
`docs/PRIVACY.zh-CN.md`。输出文件只在宿主测试构建里写，写到测试者自己指定的仓库外目录。

## 拼时间轴：计划时长从哪里读

时长都按样本计，与脚本的 `at` 同一把尺子。最可靠的是读快照（任何一份 step 或 final 文件都有），数值来自 `thresholds.json`：

| 读哪里 | 含义 |
|---|---|
| `snapshot.steps.<步骤>.durationSec` | 这一步的计划时长（空闲时也给出）。方向步追加确认后，进行中的值会变长 |
| `snapshot.live.phase`、`round`、`rounds` | 进行中这一步的阶段与第几遍 |
| `snapshot.live.phaseElapsedSec`、`phaseDurationSec` | 当前这一遍已用与总时长 |
| `snapshot.live.notice`、`noticeSec` | 非 `success` 时这一步要倒数 `noticeSec` 秒后自动重来 |

| 步骤 | 阶段与时长（`thresholds.json` 的键） |
|---|---|
| `connect` | 一段 `no_signal.low_flat_window_s` |
| `gain` | 一段 `session.gain_s` |
| `quiet` | 一段 `session.quiet_s` |
| `room` | 最多 `session.room_max_s`；凑够 `session.room_claps_needed` 下有效拍手、或拍满 `session.room_claps_max` 下就提前收尾 |
| `position` | `soft-clap`：`session.soft_claps` 下 × `session.soft_clap_round_s`；`plosive`、`sibilant`：各 `session.word_list_rounds` 遍 × `session.word_list_round_s`；`natural`：一段 `click.analysis_window_s` |
| `direction` | `direction`：4 个方向 × `session.direction_take_s`；别的方向明显更响时追加 `confirm` 2 遍 × `session.direction_take_s` |
| `phrase` | 每遍直接进入朗读（丢掉开头 `phrase.silence_drop_s`，最多 `phrase.speech_max_s`）；建参考共 `phrase.reference_rounds` 遍，对照重复到停止。检测到连续朗读后再安静 `phrase.speech_end_silence_s` 秒，朗读段可以提前结束 |

自动重来：阶段收满时要求重来（轻拍削波、念得太轻、门限让拍手整组作废等），先丢掉 `session.notice_s` 秒的音频作为倒数，再从这一阶段
的第一遍重来；一步最多自动重来 `session.restarts_max` 次。时间轴上要给这些留余量，后面的 `startStep` 回 `busy` 时会自己等。

六步流程的表格时长按缺省的自动推进给出。`"phases": "manual"` 时字表的几遍合成一段（`rounds` 为 1）；轻拍也是一段，
凑够 `session.soft_claps` 下有效就自己结束，上限 `session.soft_clap_max_s`，到上限不够时退回待开始重拍；每段开头的 `session.click_guard_s` 秒
不进分析，待开始时的音频也不算；阶段要重来时不倒数，退回这一阶段的待开始，等下一个 `startPhase`。

## 对音频与状态的影响

- 不加任何自动化参数，不进插件 state；音频仍然逐位直通。
- 音频线程只做三件事：读一遍块内容判断是否全 0，再做一次 relaxed 原子加一，给本实例的样本计数做一次 relaxed 加法。不分配、不加锁、不做 I/O。
- 文件只在消息线程与宿主的准备线程上写，写文件的动作之间用一把进程内的锁串行化，音频线程碰不到它。
- 自动操作只在测试构建里存在；发布版没有这段代码、没有这些环境变量名，桥与快照的契约不变。

## 给后续代码接钩子

分析线程每做一次分析，调一次 `miciri::probe::noteAnalysis()`（头文件 `src/plugin/HostProbe.h`）。发布构建里它是空函数，
调用不产生任何代码。

## 测试

计数、全 0 判断、JSON 与原子写文件的逻辑不依赖宿主，`tests/plugin/host_probe_test.cpp` 在默认（OFF）构建里照常编译、运行；
带探针的处理器接线由 `tests/plugin/host_probe_processor_test.cpp` 守着，它把处理器源文件在 `MICIRI_HOST_PROBE=1` 下再编一遍。
脚本的解析与按样本秒调度（`busy` 时等待、不合规的脚本一个动作也不执行）在 `tests/plugin/host_probe_script_test.cpp`，同样在 OFF 构建里跑；
`tests/plugin/host_probe_autorun_test.cpp` 用假宿主在没有编辑器时按脚本跑连接步，核对 step、final 文件与快照里的状态。
