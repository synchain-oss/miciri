<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# 架构与目录布局

Miciri 是录音检查插件：音频逐位直通，旁路收样本，在工作线程里分析，结果交给界面显示。本文只写不会轻易变的结构，
契约的细节在 `docs/contracts/`（`RESULT.md`、`THRESHOLDS.md`、`BRIDGE.md`），取舍的理由在 `docs/adr/`。

## 分层与数据流

```
音频线程 ──(无锁队列)──> 工作线程 ──> src/core 纯函数 ──> Result ──> Session 快照 ──> 桥 ──> 界面
 直通、心跳、meter、        收样本、降采样、     analyseX(samples, sr, ctx)         Processor 持有    BridgeApi    只读快照
 削波锁存、推队列           按步骤分段          不依赖 JUCE，double 精度
```

- **所有权**：Session、工作线程和结果都归 Processor；编辑器只读快照，可随时销毁重建，关窗不丢结果。结果（含证据包络，不含音频）经插件 state 跟着工程存，
  重开工程读回来（格式与读写在 `src/session/ProjectState.*`，契约 `docs/contracts/STATE.md`，压缩在插件层）。
  页面停在哪一页、“这一轮重测是从报告发起的、走完队列回报告”的去处、用户在增益警告页按过“仍要继续”、看过指向的提示卡没有也归 Processor（`NavState.h`，页面经 `setNav` 上报，开窗时随快照的 `nav` 取回），
  同样关窗不丢；其中只有页面跟着结果存进工程（重开工程落在那一页、不是重测），窗口开着时宿主给状态不动它。
- **音频线程**：只做直通、心跳、原子 meter、削波锁存、推无锁队列；不分配、不加锁、不做 I/O、不读墙钟、不抛异常；空闲时零开销。
  编辑器开着、信号还不正常时，界面会一轮接一轮地开连接观察（停在哪一页都一样，关窗即取消），这时有一步在跑，不算空闲。
- **时钟**：所有测试时长与测量都用采样计数，墙钟不参与任何测量。墙钟只用在三处，两处是诊断与保护，一处是记时刻：
  - “没有回调”的诊断：回调停了采样计数也停，所以由编辑器的消息线程定时器读心跳计数，秒数给桥快照，只显示、不改步骤状态。
  - 测试进行时，Session 的工作线程用墙钟作废当前这一步：超过 `no_signal.no_callback_s` 没收到音频（`callback-gap`，与上面同一个阈值），
    或音频到达明显快于实时（宿主没报的离线渲染，`offline-render`）。它们只决定这一步作不作废，不进任何结果。
  - 一步做完时，Session 的工作线程记下墙钟时刻，跟着工程存（见 `contracts/STATE.md`），只给报告页顶写“测于”，不进任何判定。
- **core**：`src/core/` 不依赖 JUCE，纯函数，double 精度，禁 `-ffast-math`；阈值只从 `thresholds.json` 来；
  档位判定和连续量分开，golden 只锁连续量。
- **界面**：WebView 里的页面只依赖桥契约；文案走 i18n；不用 `innerHTML` 与原生 `<select>`。
- **页面没了要自己回来**：窗口开着、看得见时，编辑器的定时器约每秒问页面一次还在不在；页面变成空白、没有应答，或 macOS 通知网页进程终止时，
  丢掉旧的网页视图、换一个新的，按开窗那一套重新加载。一分钟里第三次就停下，显示兜底面板；面板显示着的时候没有网页视图，
  卡死的页面不会在后面占处理器。判定是纯状态机（`PageWatch.h`），按节拍计数、不看墙钟；启动看门狗和开窗遮挡闸的计时
  也不含消息线程被宿主卡住的时间（`RunningClock.h`）；发问与重建在 `WebViewHost.cpp`；macOS 的通知在 `PlatformWebViewMac.mm`（给 JUCE 的导航代理补一个方法，不改 JUCE）。
  会话与导航状态归 Processor，所以测量不中断、页面回到原来那一页。

## 目录与归属

| 路径 | 内容 | 怎么加东西 |
|---|---|---|
| `src/core/<模块>/` | 分析库 `miciri_core`，每个模块一个目录 | 新增目录与 `*.cpp`，自动并入，不改 CMake |
| `src/core/result/` | Result 结构、枚举、色调映射 | 契约，改动走变更规则 |
| `src/core/config/` | `Thresholds.h`：阈值的唯一入口 | 阈值先进 `thresholds.json` |
| `src/plugin/` | 插件本体与 `BridgeApi.h`（桥契约的 C++ 一侧） | 有 `CMakeLists.txt` 就加入；依赖 JUCE，`MICIRI_CORE_ONLY` 下自己 `return()` |
| `src/session/` 等 `src/<名>/` | 其余库 | 有 `CMakeLists.txt` 就加入 |
| `web/shared/` | 前端共享层，含 `bridge-api.js`（桥契约的 JS 一侧） | — |
| `web/app/<区>/` | 各页面 | — |
| `tools/<名>/` | 命令行工具，如 wav 转 JSON | 有 `CMakeLists.txt` 就加入 |
| `tests/<区>/` | 测试 | 有 `CMakeLists.txt` 就加入，用 `miciri_add_test` 登记 |
| `thresholds.json`、`thresholds.schema.json`（都在仓根）、`tools/gen-thresholds.cmake` | 阈值数据、schema、生成脚本 | — |
| `cmake/` | `MiciriWarnings`（告警、浮点、sanitizer）、`MiciriJuceGuard`、`MiciriThresholds` | — |
| `upstream/` | 复制来的文件的来源登记 | 见 `upstream/README.md` |

根 `CMakeLists.txt` 不为新模块改动：`src/core/*/*.cpp`、`src/*/CMakeLists.txt`、`tools/*/CMakeLists.txt`、`tests/**/CMakeLists.txt`
都按目录自动收集（`CONFIGURE_DEPENDS`）。第三方头文件库放 `third_party/<名>/`，`pocketfft` 目录存在时自动进 core 的头文件搜索路径。

## 构建

- 选项：`MICIRI_CORE_ONLY`（只建 core 与测试，不需要 JUCE）、`MICIRI_WARNINGS_AS_ERRORS`、`MICIRI_SANITIZER`（`none`、`asan_ubsan`、`tsan`，只作用于 core 与测试）。
- JUCE 只经 `-DJUCE_PATH=<检出>` 传入，`cmake/MiciriJuceGuard.cmake` 核对检出恰好是 `.juce-commit`。
- 本机与 CI 都走 `scripts/build.ps1`；测试都登记进 ctest，DSP golden 带标签 `golden`，分配计数器带标签 `alloc`。
- 插件身份变量定义在根 `CMakeLists.txt`：公司 `Synchain`，厂商码 `Snch`，插件码 `Mcri`，bundle `com.synchain.miciri`，
  VST3 类别 `Fx|Analyzer`；格式只有 VST3 与 AU（macOS）；Windows x64，macOS arm64。不出 Standalone 与 AAX。
