<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 已知问题

## 离线渲染时测试的保护

Miciri 只在实时播放或监听时做测试。宿主告诉插件“正在离线渲染”时，测试不会开始，正在进行的那一步作废。

有的宿主可以关掉这个通知（例如 REAPER 的 “Inform plug-ins of offline rendering state”），这时离线渲染也报成实时。
Miciri 另外比较收到的音频时长与实际经过的时间：明显快于实时（`session.realtime_ratio_max` 倍以上）就把这一步作废，
原因显示为离线渲染。局限：

- 这一判断要等测试开始后至少 `session.realtime_check_min_s` 秒，或者这一步收满时才做；在那之前收到的音频不会被分析，
  房混步边收边看拍手的那几次除外（它们的结果随这一步一起作废）。
- 渲染速度不快于实时（例如宿主的“实时渲染”或很重的工程）时分不出来：这时插件收到的是工程里的音频，测出来的是那段音频，
  不是话筒。测试时请不要同时渲染。

实测过的部分：在 REAPER 7.82（Windows）上，这个偏好关着时，全速离线、1x 离线和在线渲染对插件都报“实时”；开着时，离线渲染报“非实时”。
数据见 [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md)。没有手测过的是上面“偏好关时靠音频快于实时作废”这一支：它只有单元测试，
还没有在宿主里实际试过。

## Test protection during offline rendering

Miciri runs its tests only during real-time playback or monitoring. When the host tells the plug-in that it is rendering
offline, a test will not start, and a step already in progress is voided.

Some hosts let you turn that notice off (for example REAPER's "Inform plug-ins of offline rendering state"), and then
an offline render is reported as real time. Miciri also compares how much audio has arrived with how much time has
actually passed: audio arriving clearly faster than real time (more than `session.realtime_ratio_max` times) voids the
step, and the reason is shown as offline rendering. Limits:

- The check waits until the step has run for at least `session.realtime_check_min_s` seconds, or until the step has
  collected all its audio. Audio received before that is not analysed, except for the room reverb step's live clap checks
  (their results are voided together with the step).
- A render that is not faster than real time (for example the host's "real-time render", or a heavy project) cannot be
  told apart: the plug-in then receives the project's audio and measures that audio, not the microphone. Please do not
  render while running a test.

What has been measured: in REAPER 7.82 on Windows, with that preference off, a full-speed offline render, a 1x offline render and an
online render are all reported to the plug-in as real time; with it on, an offline render is reported as non-real-time. The numbers
are in [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md). What has not been tried by hand is the branch above for the preference being
off, where audio arriving faster than real time voids the step: it is covered by unit tests only and has not been run in a host.

## 宿主兼容（DAW）

下表是摘要，只写实测过的结果。**没测过的一律写“未测”**；测完后每行补上宿主版本、日期和证据，超过 6 个月没有重测的行降回“未验证”。
目前只有 REAPER 有自动化测试记录（Windows 的 VST3，macOS 的 VST3 与 AU）；Cubase 15（Windows）由维护者手动试过：先发现了界面启动的问题，修复后复测通过，测试流程能走完；
其余都没有做过手测。每一行的版本、日期、证据和没有测到的部分，
见 [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md)。开发中用 pluginval 检查插件的基本行为（持续集成用 strictness 10，本机快速检查用 5），那是格式校验，不等于在宿主里能用。

| 宿主 | 系统与格式 | 状态 |
|---|---|---|
| REAPER | Windows，VST3 | 音频与界面启动都已进入自动化测试（REAPER 7.82，2026-11-26）：界面开窗保持 10 秒、页面完成启动，有合成输入时电平表与削波灯的截图也看过；手测未做 |
| REAPER | macOS，VST3 与 AU | 自动测试通过（REAPER 7.86，2026-12-25，一台 Apple M1，提交 `c6fbc0c`，之后的改动还没有在 Mac 上复测）：窗口能打开、开关 20 次、播放时电平表会动、离线导出的音频逐样本直通，中文界面从连接走到报告；测过一步后存盘重开，走带、arm、监听各状态、静音轨和真话筒未测；手测未做 |
| Cubase | Windows，VST3 | 界面启动的缺陷（所有宿主共有的打包缺陷）已修复，界面已复测通过：测试流程能走完，各项都出了读数；走带、arm、监听各状态与离线导出未测（Cubase 15，单声道轨，复测日期 2026-11-24） |
| Cubase | macOS，VST3 | 未测 |
| FL Studio | Windows 与 macOS，VST3 | 未测 |
| GarageBand、Logic | macOS，AU | 未测 |
| 其他宿主 | - | 未测 |

插件收到的是宿主送来的音频：宿主没开监听、轨道没有开启录音准备（arm）、或把轨道静音时，插件收不到信号，连接页会提示“可能”是这些原因。
插件读不到宿主的监听和 arm 状态，所以这类提示只能写“可能”。具体到每个宿主怎么设置，本项目不教，请看宿主自己的说明。

## Host compatibility (DAWs)

The table is a summary and records results that were actually observed. **A host that has not been tested is listed as "Not
tested".** When a host is tested, its row gets the host version, the date and the evidence, and a row that has not been retested
for 6 months goes back to "Unverified". At the moment only REAPER has automated test results (the VST3 on Windows, the VST3 and
the AU on macOS); Cubase 15 on Windows was tried by hand by a maintainer, which first found a UI start-up problem and, after the fix, passed the re-test (the UI
starts and the test flow runs through); nothing else has been tested by hand. The version, date, evidence and the parts that were
not covered for each row are in
[DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md). During development the plug-in is checked with pluginval (strictness 10 in continuous integration, 5 for quick local checks); that
validates the plug-in format and does not mean it works in a host.

| Host | OS and format | Status |
|---|---|---|
| REAPER | Windows, VST3 | Both audio and UI start-up are in the automated tests (REAPER 7.82, 2026-11-26): the window is held open for 10 s and the page finishes starting; the meters and the clip lamp with a synthetic input were also checked in screenshots; manual test not done |
| REAPER | macOS, VST3 and AU | Automated tests passed (REAPER 7.86, 2026-12-25, one Apple M1, commit `c6fbc0c`; later changes have not been re-tested on a Mac yet): the window opens, 20 window toggles, the meters move during playback, audio passes through sample for sample in an offline export, and the Chinese UI works from Connect to the report; saving and reopening after a step has been measured, transport, arm and monitoring states, muted tracks and a real microphone not tested; manual test not done |
| Cubase | Windows, VST3 | The UI start-up defect (a packaging defect shared by all hosts) is fixed and the UI passed the re-test: the test flow runs through and every item gave a reading; transport, arm and monitoring states and offline export not tested (Cubase 15, mono track, re-test date 2026-11-24) |
| Cubase | macOS, VST3 | Not tested |
| FL Studio | Windows and macOS, VST3 | Not tested |
| GarageBand, Logic | macOS, AU | Not tested |
| Any other host | - | Not tested |

The plug-in only sees the audio the host sends it. If monitoring is off, the track is not armed or the track is muted, the plug-in
receives no signal, and the connect step says that is a possible reason. The plug-in cannot read the host's monitoring or arm state,
so it can only say "possibly". How to set that up in each host is not covered here; see the host's own manual.

## 还没有测过的

下面这些没有测过，不要当成“应该可以”：

- 宿主把挂着 Miciri 的轨静音时的自动旁路；
- 真实的硬件输入（自动化测试用的是 REAPER 自带的虚拟音频设备）；
- 运行中改采样率，以及 48 kHz、512 个样本以外的采样率和缓冲大小（例外：macOS 的 REAPER 里用离线导出核对过 44.1、48、96 kHz 的音频直通，测试流程没有）；
- macOS 上 REAPER 以外的宿主；在 macOS 的 REAPER 里，英文与法文界面、测过一步后存盘重开、离线渲染时测试作废也没有测过；
- 关掉宿主的离线通知后，靠“收到的音频明显快于实时”作废离线渲染的那一支：只有单元测试，没有在宿主里试过；
- 所有宿主上的手测：走带、arm、监听的各种状态，反复开关编辑器，离线导出；
- 结果与停的页面存进工程：在 Windows 的 REAPER（VST3）里只试过“读”这一半：载入一份带着已存结果的工程，结果、话筒类型和
  停的页面都读回来了，开窗首屏落在存的那一页，REAPER 另存、重开后插件写回的字节不变。那份工程里的 state 是照格式说明另写的，
  不是在宿主里测出来的；“在宿主里测完一步、存工程、再打开”、撤销，以及测完之后宿主有没有把工程标成已修改
  （关工程时提示保存），都还没在宿主里试过。

## Not tested yet

None of the following has been tested. Please do not read it as "should work":

- The automatic bypass a host applies when it mutes the track that holds Miciri.
- Real hardware input (the automated tests use REAPER's built-in virtual audio device).
- Changing the sample rate while running, and any sample rate or buffer size other than 48 kHz and 512 samples (except that audio
  passthrough was checked at 44.1, 48 and 96 kHz through an offline export in REAPER on macOS; the test flow was not).
- Any host on macOS other than REAPER. In REAPER on macOS, the English and French UI, saving and reopening after a step has been
  measured, and voiding a test during offline rendering have not been tested either.
- The branch that voids an offline render when the host's offline notice is turned off and the audio arrives clearly faster than
  real time: it has unit tests only and has not been tried in a host.
- Manual tests in any host: every transport, arm and monitoring state, opening and closing the editor repeatedly, offline export.
- Saving results and the page the window was on in the project: only the reading half has been tried in a host (REAPER on
  Windows, VST3). Loading a project that holds saved results brings back the results, the mic type and the page, the window
  opens on that page, and the bytes the plug-in writes back stay the same through REAPER saving and reopening the project.
  The state in that project was written from the format description, not measured in the host. Measuring a step in a host,
  saving and reopening, undo, and whether the host marks the project as modified after a test (so that it asks to save on
  close) have not been tried.

## 没有单声道轨的宿主

REAPER 里即使把输出渲染成单声道，插件收到的主总线仍然是两个声道，所以“只有一个声道接收到了信号”“有一个声道明显更响”“两个声道声音一致”这几条提示里
“改成单声道轨道”的建议，在 REAPER 里做不到。这些提示仍然只说“可能”，也不影响测试。FL Studio 等宿主是否也没有单声道轨，未测。
[DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md) 里记着改写这类提示的建议文案，等手测确认后再采用。

## Hosts without mono tracks

In REAPER the plug-in's main bus is two channels even when the output is rendered to a mono file, so the advice "switch to a mono
track" in the notices "only one channel received a signal", "one channel is much louder" and "both channels carry the same sound" cannot be
followed there. Those notices still only say "possibly", and they do not affect the tests. Whether FL Studio and similar hosts are
the same is untested. Suggested rewording for such notices is in [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md); it will be adopted
once a manual test confirms it.

## 没有信号和很安静分不开

话筒没接好、幻象电源没开、增益在最低时，插件收到的是极低的噪声；房间很安静又没人说话时，信号看起来也一样。两种情况在信号上分不开，
所以提示只写“可能”。
检测时最响也低于约 −80 dBFS（按 100 毫秒的平均电平），连接页就写“没有检测到信号”，往下走的按钮（“下一步：指向（可选）”，耳机麦时是“开始增益测试”）锁住。
话筒正常、房间安静，但检测时没人说话，也可能看到它：点“重新检测”，把例句读出来就行，正常说话比这条线响得多。
比它响、但仍低于约 −70 dBFS，说话也不上升的，写“信号极低”，按钮不锁，可以照常往下测。
完全没收到音频、收到的全是零、先有声音后变成全零这三种情形分得清：这时按钮也会锁住，直到收到声音。
“全是零”也包括低于约 −160 dBFS 的残留：轨道上前面的插件即使旁通，也可能留下这样听不见的声音。

## No signal and a very quiet room look the same

A microphone that is not connected, a missing phantom power or a gain at its lowest gives the plug-in a very low noise; so does a very
quiet room with nobody speaking. The two cannot be told apart from the signal, so these hints only say "possibly".
When even the loudest moment of the check stays below about −80 dBFS (average level over 100 ms), the Connect page says "No signal detected" and
locks the button that moves on ("Next: Mic direction (optional)", or "Start the gain test" with a headset). You can also see this with a
working microphone in a quiet room if nobody spoke during the check: press "Check again" and read the example sentence aloud. Normal
speech is far above that line.
When the level is above it but still below about −70 dBFS and does not rise as you speak, the page says "Very low signal" and the button
is not locked: you can carry on testing as usual.
When no audio arrives at all, when everything received is exactly zero, or when the
signal was there and then turned exactly zero, the case is clear, and the button is locked as well until sound arrives. "Exactly zero"
includes a residue below about −160 dBFS, which another plug-in earlier on the track can leave even when it is bypassed.

## 没有增益结果时，拍手前的小声音可能算成一下

找拍手时，增益步的说话电平给出一条线，第一下拍手之前点鼠标、走动这类小声音过不了它。没有测增益、或增益结果已经过期时没有这条线，
这类声音只要高于 `clap.floor_dbfs`、又在第一下真拍手之前出现，就会显示成一下“太轻”。显示了的不会收回，会占一格、不算有效。
测过增益再测房混，这类声音一般过不了这条线。增益测完又在声卡上把增益调低很多，这条线会偏高，轻拍得很轻时可能不被认成一下。

## A small sound before the first clap can count as a clap without a gain result

When claps are found, the speech level from the gain step sets a bar that mouse clicks and footsteps before the first clap do not
reach. Without a gain result, or when it has gone stale, there is no such bar: a sound like that above `clap.floor_dbfs`, heard
before the first real clap, shows as a clap that was too soft. A clap once shown is not taken back, so it keeps its slot and does
not count as valid. With the gain tested before the room reverb, such sounds usually stay below the bar. If you turn the gain down a lot on the interface after the gain step, the bar sits too high
and a very light clap may not be taken as one.

## 有些在增益调好之前测的结果认不出来

底噪、房混和距离（D/R）如果是在增益没调好时测的，增益重测合格后仍写“存疑”，直到这几项自己重测。插件靠增益的测试结果判断，读不到旋钮的位置，
所以有一种情况认不出来：增益本来合格，你调过以后没重测，也没在报告里点“我调了增益”，就测了这几项。调过增益就先重测增益。
底噪还有一种：增益过低、过高或削波时测了底噪，之后只重测增益、结果是“偏低”，底噪就按“偏低”标，原因和建议都照偏低写，看不出它是在更差的增益下测的。
增益测成偏低时，把底噪也重测一次。
较早版本存的工程没有这个标记，里面的旧结果只按现在的增益标。

## Some results measured before the gain was fixed are not recognised

A noise floor, room reverb or distance (D/R) result measured while the gain was not set well stays "Uncertain" after the gain is
tested again and passes, until that result itself is measured again. The plug-in goes by the gain test and cannot read the knob, so it misses one case:
the gain was fine, you changed it, and you measured these results without testing the gain again or pressing "I changed the gain" on
the report. After changing the gain, test it again first. The noise floor has one more case: if you measured it while the gain was
too low, too high or clipped, then tested only the gain again and it came out low, the noise floor is marked as measured at a low
gain, with the reason and advice for a low gain, and nothing shows that it was measured at a worse gain. When the gain comes out
low, re-test the noise floor as well. Projects saved by earlier versions do not have this mark, so the results in them are judged
only by the current gain.

## 判档的数值大多还没有用真实录音标定

`thresholds.json` 里每个阈值都标着状态：`pending`（规格起始值）、`synthetic`（合成信号验证过）或 `calibrated`（在真实录音上核对过）。
按实录标定的只有少数几项（削波检查的电平下限、电流声与啸叫的几项判据，以及人声带宽的 `voice_bandwidth.topcut_speech_left_snr_min_db`），其余仍待标定；各状态各有多少项，见 [ALGORITHMS.md](ALGORITHMS.md)
里阈值表开头的计数（由 `thresholds.json` 生成）。
`voice_bandwidth.topcut_speech_left_snr_min_db` 的依据是公开实录语料（DAPS、VibraVox），只覆盖“不该触发”的一侧：
还缺真实话筒上端截止的实录正例，对真截止的检出损失只在合成信号上量过。
读数本身可以参考；档位（优秀、一般、较差；房混是干、正常、房混较大、房混严重）只是起始判断，不是认证，也不能代替耳朵。房间混响只测 500 Hz 以上。

现有的实录样本是 2026 年 11 月的一批录音：3 间房、2 位说话人、2 支话筒（人声带宽的那一项阈值另用公开语料复核，见上）。说话人和话筒是一一绑定的，分不开“人的差别”和“话筒的差别”；
房间里没有很干的，也没有很大的空间。样本能说明什么、不能说明什么，见 [ALGORITHMS.md](ALGORITHMS.md)。

D/R、喷麦、齿音、口水音按两条线分成优秀、一般、较差。这几条线是经验值，不是标准，也没有验证为质量界线：落在较差不等于录不了，
落在优秀也不保证没有问题。喷麦取一遍素材里最显著的样本，但较差要至少两下超过较差的线：只有一下超过时算一般，
卡上写“1/N 个字超过最低标准线”，所以在推荐距离上偶然喷重一下不会让报告顶部说距离较差。反过来，两下偶然的重喷也会到较差，
这时再测一次距离看是不是偶然。

## Most thresholds are not yet calibrated on real recordings

Every threshold in `thresholds.json` carries a state: `pending` (a starting value), `synthetic` (checked with synthetic signals)
or `calibrated` (checked on real recordings). Only a few are calibrated so far (the level floor of the clipping check, some of
the hum and whistle checks, and `voice_bandwidth.topcut_speech_left_snr_min_db` of the voice bandwidth check); the rest are still waiting.
`voice_bandwidth.topcut_speech_left_snr_min_db` rests on public real recordings (DAPS, VibraVox) and covers only the side where the check
should not fire: there are still no real recordings of a microphone with a true top-end cutoff, and the loss in detecting a true cutoff
has been measured on synthetic signals only. How many thresholds are in each state is the count at the top of the
threshold table in [ALGORITHMS.md](ALGORITHMS.md), which is generated from `thresholds.json`. The numbers are useful as readings;
the bands (excellent, fair, poor; dry, normal, strong reverb, severe reverb) are starting judgements, not a certification, and they do not replace
your ears. Room reverberation is measured above 500 Hz only.

The real recordings so far are one batch from November 2026: 3 rooms, 2 speakers, 2 microphones (the voice bandwidth threshold above was
also checked on public corpora). Each speaker used one microphone,
so the difference between people cannot be told from the difference between microphones; there is no very dry room and no very
large space. What the batch does and does not show is written in [ALGORITHMS.md](ALGORITHMS.md).

The direct-to-reverb ratio (D/R), plosives, sibilance and mouth noise are graded excellent, fair or poor against two lines each. The lines
are rules of thumb, not a standard, and have not been validated as quality limits: poor does not mean you cannot record, and excellent
does not promise there is no problem. Plosives take the most prominent sample of the reading material, but poor needs at least two words
over the poor line: with only one the card is fair and says "1/N words over the minimum standard line", so a single accidental pop at the
suggested distance does not make the top of the report call the distance poor. Two accidental pops still reach poor; if that
happens, re-test the distance to see whether it was a one-off.

## 口水音的档位只是粗提示

口水音的检测会把 t、k 的送气音误算进去，所以读数会偏高；有的说话人刻意咂嘴时，读数仍到不了较差，所以没有提示不等于没有口水音。
次数按录音时长（录音素材的总长，含停顿）折算成每分钟，素材读得短时读数会高一点。读数在线附近时，档位可能时有时无。
把它当作“可能有”的粗提示，不要当作结论，也不要拿它和别人的读数比。

## The mouth-noise grade is only a rough hint

The mouth-noise detector also counts the aspiration of t and k, so its count reads high. Some speakers who smack their lips on
purpose still do not reach poor, so no hint does not mean no mouth noise. The count is turned into a rate per minute of recording
(the reading material, pauses included), and a short reading makes it read a little higher. Near a line the
grade can come and go. Treat it as a rough "possibly", not as a conclusion, and do not compare your reading with other
people's.

## 支持的平台和声道布局

v1 提供 Windows x64 的 VST3，以及 macOS arm64 的 VST3 与 Audio Unit。没有 Intel Mac、Windows ARM、Linux、AAX（Pro Tools）和独立运行版。
插件只接受输入输出相同的单声道或立体声布局，其他布局宿主会拒绝加载；这两种之外的情形未测。
macOS 的 VST3 与 Audio Unit 在一台 Apple M1 上用 REAPER 测过一轮（范围见 [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md)），
其他宿主和其他 Mac 没有测过。

## Supported platforms and channel layouts

v1 ships a VST3 for Windows x64, and a VST3 and an Audio Unit for macOS arm64. There is no Intel Mac, Windows ARM, Linux, AAX
(Pro Tools) or standalone build. The plug-in accepts only a mono or a stereo layout with the same input and output; a host is
refused any other layout, and anything outside those two layouts is untested. The macOS VST3 and Audio Unit have been tested once in
REAPER on an Apple M1 (what was covered is in [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md)); other hosts and other Macs are untested.

## 没有签名和公证

macOS 的安装包没有签名，插件只有不带发行者身份的 ad-hoc 签名，两者都没有公证，下载后系统会拦截，需要手动解除隔离，步骤见
[USER_GUIDE.zh-CN.md](USER_GUIDE.zh-CN.md)。
Windows 的安装包同样没有签名，SmartScreen 可能提示“未知发布者”。

## Not signed or notarized

The macOS package is not signed, the plug-ins only carry an ad-hoc signature that names no publisher, and neither is notarized, so
macOS blocks them after a download and you have to clear the quarantine flag yourself; the steps are in [USER_GUIDE.md](USER_GUIDE.md). The Windows installer is not signed either, and
SmartScreen may show "unknown publisher".

## 插件窗口停在兜底面板

插件窗口起不来时，会换成一块说明面板（兜底面板），文字跟随界面语言，下面有一个“重试”按钮和几行诊断信息。音频不受影响，照常直通。
诊断信息里有一行 `script … > frame … > bridge … > ready …`，依次是页面脚本开始运行、外壳画出来、页面第一次调到插件、
页面拿到并应用了第一份数据的毫秒数，没走到的那一步写“-”；页面脚本出错时最后一行会写出错的位置。反馈问题时请把这几行原样发来。

2026-11-24 之前的构建（包括预览构建 `bd472d4`）有一个打包缺陷：页面调插件用的脚本缺了一个文件，所以在**任何宿主**里界面都起不来，
外壳出来以后主区一直空着，15 秒后切到这块面板。修复后的构建没有这个问题。

## The plug-in window stays on the fallback panel

When the plug-in window cannot start, it is replaced by an explanation panel (the fallback panel) in the UI language, with a Retry
button and a few lines of diagnostics. Audio is not affected and still passes through. One diagnostics line reads
`script … > frame … > bridge … > ready …`: the milliseconds at which the page script started, the shell was drawn, the page first
reached the plug-in, and the page received and applied its first data; a step that was never reached shows "-". When a page script
fails, the last line says where. When you report a problem, please send these lines as they are.

Builds before 2026-11-24 (including the preview build `bd472d4`) have a packaging defect: the script the page uses to call the
plug-in was missing a file, so the UI could not start in **any host**; after the shell appeared the main area stayed empty, and
after 15 s the window switched to this panel. Builds with the fix do not have this problem.

## 插件窗口开着时页面没了

页面由系统的网页组件显示。它的进程可能崩溃，或者在内存紧张时被系统收走；macOS 上实测出现过一次整个窗口变白、不再恢复，
那一次的原因没有查清。
现在插件会发现，并自己重新加载：窗口先显示占位底色，过几秒页面回来，停在原来那一页。结果和正在进行的测量都在插件里，不受影响；
开着的弹窗、没确认的选择这类临时状态不恢复。

- macOS 上收到系统的通知就立刻重来。页面变成空白要一两秒、页面卡住没有反应要六七秒才会发现，所以不会马上恢复。
- 窗口最小化、隐藏时不检查，macOS 上被别的窗口完全盖住时也不检查；窗口重新露出来以后才会发现并恢复。
- 一分钟里第三次没了就不再自动重来，改显示上面说的兜底面板，点“重试”再加载。诊断信息里会多一行 `page lost …`，
  写着这扇窗口开着期间一共几次、每种原因各几次：`web process ended`（网页进程终止，只有 macOS 分得出）、`no reply`（没有反应）、
  `blank page`（空白页）。Windows 上网页进程崩溃会记成后两种之一。反馈问题时请连这一行一起发来。

Windows 上网页进程真的崩溃时能不能恢复没有实测过，只测过页面变空白、跳到空白页和卡住。

## The page disappears while the plug-in window is open

The page is shown by the system's web component. Its process can crash, or be ended by the system when memory runs low; on macOS
we once saw the whole window turn white and stay that way, and have not found out why. The plug-in now notices and loads the page again by itself: the window
shows the placeholder background, and a few seconds later the page is back where it was. Results and a measurement in progress live
in the plug-in and are not affected; temporary state such as an open dialog or an unconfirmed choice is not restored.

- On macOS the plug-in reloads as soon as the system reports that the process ended. A page that turned blank is noticed after a
  second or two, and a page that hangs after six or seven seconds, so these do not recover at once.
- Nothing is checked while the window is minimised or hidden, or, on macOS, completely covered by other windows; the page is
  noticed and recovered once the window can be seen again.
- When this happens for the third time within a minute, the plug-in stops reloading and shows the fallback panel described above;
  Retry loads the page again. The diagnostics then have an extra line, `page lost …`, with the total for this window and the count
  per cause: `web process ended` (only macOS can tell), `no reply` and `blank page`. On Windows a crashed web process is counted as
  one of the last two. When you report a problem, please include this line.

Recovery after a real crash of the web process has not been tested on Windows; only a page that turns blank, goes to a blank page or
hangs has.

## Windows 上缺 WebView2 运行时

插件窗口用 Microsoft Edge WebView2 运行时绘制，新版 Windows 10 和 11 自带。缺它时插件显示一块说明面板，而不是正常窗口；
从微软安装 Evergreen 运行时即可。音频不受影响，照常直通。

## Missing WebView2 Runtime on Windows

The plug-in window is drawn with the Microsoft Edge WebView2 Runtime, which is part of current Windows 10 and 11. Without it the
plug-in shows an explanation panel instead of its usual window; install the Evergreen runtime from Microsoft. Audio is not
affected and still passes through.

## Windows 上同时开着几个宿主

所有 Miciri 窗口，不论在几个宿主进程里，共用同一个 WebView2 数据目录 `%LOCALAPPDATA%\Synchain\Miciri\WebView2`。
用两个测试进程同时开着试过：后开的窗口接入已经在跑的浏览器进程，没有冲突。REAPER 与 Cubase 这样的真实宿主的组合没有测过。
目录里只有网页缓存，没有录音和测量结果。限制：

- 窗口开不出来、说明面板写着“WebView2 环境没有启动”（英文界面下是 “The WebView2 environment did not start”）时，常见原因是这个目录不可写，或被别的程序用不同的设置占着。
  先确认目录可写；仍不行就关掉所有开着 Miciri 窗口的宿主，删掉这个目录再打开，Miciri 会重建它。
- 宿主以不同权限级别运行（一个以管理员身份、一个不是）时没有测过。若后开的窗口开不出来，会是上面那块说明面板；
  请先让两个宿主以同一权限级别运行再试。

## Several hosts open at once on Windows

Every Miciri window, in however many host processes, uses the same WebView2 data folder,
`%LOCALAPPDATA%\Synchain\Miciri\WebView2`. With two test processes open at the same time, the window opened later joined the
browser process that was already running, and they did not conflict. Real hosts such as REAPER and Cubase together have not been
tested. The folder holds only web page cache, no recordings and no measurement results. Limits:

- If the window does not open and you see the panel saying “The WebView2 environment did not start”, the usual causes are that the
  folder is not writable, or that another program holds it with different settings. Check that the folder is writable; if that
  is not it, close every host that has a Miciri window open, delete the folder, and open the plug-in again. Miciri recreates it.
- Hosts running at different privilege levels (one as administrator, one not) have not been tested. If the window opened later
  does not open, it will be the panel above; please run both hosts at the same privilege level and try again.

## 用音箱监听可能啸叫

监听打开、又用音箱外放时，话筒会拾到音箱的声音，可能啸叫，也会影响测量。请戴耳机，不得已用音箱时把音量调低。这不是插件的缺陷，
但第一屏会提醒。

## Speaker monitoring can feed back

With monitoring on and speakers playing, the microphone picks the speakers up. That can cause feedback and it disturbs the
measurements. Wear headphones, or turn the speakers down. This is not a plug-in defect, and the first screen reminds you.

## 工程里存的结果

测试结果跟着工程存（格式见 [contracts/STATE.md](contracts/STATE.md)）。局限：

- 用旧版本的 Miciri 打开新版本存的工程：旧版本读不懂新格式（或者读到它不认识的取值），报告从空白开始；存工程时它把新版本存的
  那份原样写回，所以之后再用新版本打开，结果还在。代价是在旧版本里新测的结果存不进去。
- 房混步拍手的逐下判定只在测的时候有，不存：重开工程后房混卡还在，房混没测成时说明换成一句不带次数的“读数不够确定”，
  那一组拍手的小图要重测才有。
- “测于”的时刻取的是做完那一步时电脑的时钟，时钟不对它也不对。
- 一步进行中宿主给插件状态（比如撤销、载入预设）时，这一步按取消处理，要重新开始：宿主给的状态会换掉结果，测到一半的数据
  不能接到换过的结果上。界面上不另行说明为什么停了。
- 插件测完会告诉宿主工程改了，宿主关工程时才会提示保存。macOS 的 AU 版做不到（插件所用的 JUCE 8.0.8 的 AU 部分不转这个通知）：
  测完请自己在宿主里存一次工程。

## Results saved in the project

Test results are saved with the project (format in [contracts/STATE.md](contracts/STATE.md)). Limits:

- Opening a project saved by a newer Miciri in an older one: the older version cannot read the newer format (or finds a value it
  does not know), so the report starts empty; when the project is saved it writes the newer version's data back unchanged, so
  the results are still there the next time the newer version opens it. The cost is that results measured in the older version
  meanwhile are not saved.
- The per-clap verdicts of the Room reverb step exist only while it runs and are not saved: after reopening, the Reverb T20 card
  is there; if the room reverb could not be judged, the explanation becomes a general "this reading is not certain enough" without the clap
  counts, and the small clap chart needs a retest.
- "Measured" uses the computer's clock when the step finished; if the clock was wrong, so is the time.
- If the host hands the plug-in its state while a step is running (for example on undo or when loading a preset), that step is
  cancelled and has to be started again: the host's state replaces the results, and half-measured data cannot be joined to
  them. The window does not say why the step stopped.
- After a test the plug-in tells the host that the project changed, so the host asks to save when you close it. The macOS Audio
  Unit cannot do this (the Audio Unit part of JUCE 8.0.8, which the plug-in uses, does not pass the notice on): after testing,
  save the project in the host yourself.

## 法语界面还没有请母语者审校

插件窗口的法语文案（含应用内指南和原生兜底面板）由维护者写成，没有请母语者审校，措辞可能不地道，也可能留有拼写或排版的疏漏。
发现问题请开 issue，写明哪一页、哪一句。

- 法语的爆破音素材和齿音素材是按发音挑的，还没有拿检测器在真实录音上标定过：哪些词最容易触发读数、读数能不能和中英文素材直接比，都没有测过。
- 版面在预览页上按 1120×700 逐个状态核对过；在宿主里只在 REAPER 里看过连接页首屏和报告页（读回来的结果）。详情窗、远程模式、其他各步的页面，以及 macOS 上的 WebKit，还没有看过。
- 安装向导和使用指南没有法语版。

## French UI has not been reviewed by a native speaker

The French text of the plug-in window (the in-app guide and the native fallback panel included) was written by a maintainer and has
not been reviewed by a native speaker, so some wording may be unidiomatic and there may be spelling or typography slips. If you
find one, open an issue and say which page and which sentence.

- The French plosive and sibilant material was chosen by sound and has not been calibrated against the detector on real
  recordings: which words trigger the readings most easily, and whether the readings compare directly with the Chinese and English
  material, have not been tested.
- The layout was checked state by state on the preview page at 1120×700. Inside a host, only the first screen of the connect page and
  the report page (results read back from a project) have been looked at, in REAPER. The detail window, the remote mode, the other
  steps, and WebKit on macOS have not.
- The installer wizard and the user guide are not translated into French.
