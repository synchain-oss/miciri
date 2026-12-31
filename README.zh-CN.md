[English](README.md) | **简体中文**

# Synchain Miciri

> 录人声之前，先检查录音设置：增益、距离、话筒指向、房混和噪声。

<p align="center"><img src="docs/images/readme/miciri-report-zh.webp" alt="Miciri 的报告页：最上面一行写着增益偏高、先把输入增益调低，下面是两个具体动作和九张结果卡片" width="100%"></p>
<p align="center"><sub>报告先说最该改的一件事，下面是各项读数。真实界面，数值来自一次 REAPER 测试。</sub></p>

录人声要同时顾到好几样东西，刚上手时很难判断该先改哪一样。Miciri 是一个插件，带你做几个简短的测试，然后告诉你最该先改的一件事，并给出背后的数值。它只负责听，音频原样通过。

Miciri 读作 *MIC-i-ri*，名字取自日语的“見切り”，意为看准距离。

[官网](https://www.synchain.cn/zh) · [测试步骤](#测试步骤) · [用户指南](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/USER_GUIDE.zh-CN.md) · [隐私说明](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/PRIVACY.zh-CN.md)

> **状态：开发中，尚未发布。** 现在还没有可以下载的版本。第一个版本会是 0.1.0，正在 [`feature/v1` 分支](https://github.com/synchain-oss/miciri/tree/feature/v1)上开发和测试。在那之前，想试用只能[从源码构建](#从源码构建)。

## 为什么用 Miciri

- **先说最该改的一件事。** 报告一开头给出这件事，再附一到三个具体动作。
- **测试有引导，时间短。** 一共六步，每步从几秒到一分钟左右，距离一步大约一分半钟。
- **改了什么就重测什么。** 挪了话筒或调了增益，只重测那一部分，就能看到“上次 → 现在”。
- **一个词，一个数字。** 每项结果只显示一个词和一个数字，读数和依据点进去再看。
- **它只负责听。** 音频逐位原样通过。Miciri 不录音、不上传，也不发任何网络请求。工程里只保存数值，不保存音频。
- **免费开源。** 以 GPL-3.0-or-later 授权。窗口有英文、简体中文和法文三种语言（法文还没有请母语者审校）。

## 测试步骤

<p align="center"><img src="docs/images/readme/miciri-steps-zh.webp" alt="六个小画面，每步一个：连接、指向（可选）、增益、底噪、房混、距离，各有一句提示，以及倒计时或有效拍手次数" width="100%"></p>
<p align="center"><sub>六个测试步骤，其中指向可选。真实界面，演示数据。</sub></p>

1. 把 Miciri 放在你要录音的那条轨道上，打开输入监听，戴上耳机。
2. 打开窗口说几句话，左边的电平表应该会动。
3. 照着步骤做完，然后改掉报告指出的那一件事，再重测那一部分。

| 步骤 | 你做什么 | Miciri 看什么 |
| --- | --- | --- |
| 连接 | 选话筒类型（也可以跳过），说几句话 | 有没有信号进来、左右声道、采样率和缓冲大小 |
| 指向（可选） | 朝话筒的四个方向各朗读几秒 | 当前指向是不是最响最亮 |
| 增益 | 用你录音时最大的音量发声，最长约 8 秒 | 峰值电平、削波、增益该调高还是调低 |
| 底噪 | 保持安静，最长约 8 秒 | 底噪、电流声、设备有没有处理声音的迹象 |
| 房混 | 站在离话筒约 1 米的地方用力拍手 | 四个频段的混响时间 |
| 距离 | 回到录音的位置：轻拍几下，朗读给出的素材，再自然朗读一小段 | 干声房混比（D/R）、喷麦、齿音、口水音，以及你是更近了还是更远了 |

<p align="center"><img src="docs/images/readme/miciri-retest-zh.webp" alt="两排距离结果。第一次测试时距离卡片显示“未比较”；离话筒远一些再测，卡片显示“更远”，每张卡片都写出之前和现在的数值" width="100%"></p>
<p align="center"><sub>离话筒远一些前后的距离结果。真实界面的卡片，数值来自一次 REAPER 测试。</sub></p>

距离结果告诉你的是：和上一次测试相比，你离话筒更近还是更远。图里的 15 cm 是电容和 USB 话筒的常见建议，这个数字不是测出来的；动圈话筒的建议是大约 5 到 10 cm。各档的界限是经验值，其中不少还没有用真实录音核对过。Miciri 帮你摆好话筒、调好增益，但代替不了房间的声学处理。

测试做完后，“录音”页会听你读或唱一遍，和你之前留下的参考句作比较。这里同样只保存数值，不保存音频。说话时看七项（音量、距离、低频、高频、音色、音高和语速），唱歌时看两项。

## 平台与宿主

- **Windows 10 或 11（x64）：** VST3，需要 WebView2 运行时。
- **Apple 芯片的 macOS：** VST3 与 Audio Unit。
- **轨道：** 单声道和立体声。
- **没有提供：** Intel Mac、Windows ARM、Linux、AAX（Pro Tools）和独立运行版。

| 宿主 | 系统 | 格式 | 目前测了什么 |
| --- | --- | --- | --- |
| REAPER 7.82 | Windows | VST3 | 自动化测试（2026-11-26） |
| REAPER 7.86 | macOS | VST3 与 Audio Unit | 在一台 Apple M1 上做过自动化测试（2026-12-25），之后的改动还没有在 Mac 上重测 |
| Cubase 15 | Windows | VST3 | 在单声道轨上手工试过：窗口能打开，测试步骤能走完（2026-11-24）；离线导出没有测 |

还没有测过：macOS 上的 Cubase、FL Studio、GarageBand、Logic，以及其他所有宿主。每次测试覆盖了什么，见 [DAW_COMPATIBILITY](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/DAW_COMPATIBILITY.md) 和 [KNOWN_ISSUES](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/KNOWN_ISSUES.md)。

## 从源码构建

现在还没有可以下载的版本，想试用只能自己构建。你需要 CMake、Ninja、支持 C++17 的编译器和一份 JUCE 8.0.8。直接 `git clone` 得到的是 `dev` 分支，里面没有源码，所以要指定 `feature/v1`：

```sh
git clone --branch feature/v1 https://github.com/synchain-oss/miciri.git
cd miciri
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DJUCE_PATH=<JUCE checkout>
cmake --build build
```

第一个版本发布后，会有给新手用的安装程序，也有给自己管理插件目录的人用的 zip。两者都没有签名，也未经公证。

## 文档

下面这些文档都在 `feature/v1` 分支上：

- [用户指南](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/USER_GUIDE.zh-CN.md)：各个步骤、报告和“录音”页
- [隐私说明](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/PRIVACY.zh-CN.md)
- [宿主兼容表](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/DAW_COMPATIBILITY.md)与[已知问题](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/KNOWN_ISSUES.md)
- [算法与阈值](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/ALGORITHMS.md)（中文）
- [更新日志](https://github.com/synchain-oss/miciri/blob/feature/v1/CHANGELOG.md)

## 许可证

Miciri 免费开源，以 [GPL-3.0-or-later](LICENSE) 授权。

## Synchain 的其他项目

Miciri 由 [Synchain](https://www.synchain.cn/zh) 制作。

- [SCVB](https://github.com/synchain-oss/scvb)：多轨人声的自动声像与音量平衡
- [Rinne](https://github.com/synchain-oss/rinne)：让通道把信号回送给自己的一对插件（开发中）
