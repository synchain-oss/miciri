<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Derived from synchain-oss/rinne; see upstream/fonts.json -->

# web/fonts/

界面用的五个离线字体文件（四个字体族，Miciri Mono 有 Regular 与 Medium 两个）。插件完全离线，`web/` 一律经本地 `@font-face`（`web/shared/tokens.css`）引用它们，
不得出现任何在线字体服务的域名。文件由 CMake 编进插件二进制（`src/plugin/CMakeLists.txt` 按 `web/fonts/*` 的 woff2 扩展名收录，
`ResourceProvider` 按 `font/woff2` 提供），不需要改清单。

许可：四个字体族都是 SIL Open Font License 1.1，逐个版权行见 `REUSE.toml`，来源、改动与改名依据见 `THIRD-PARTY-NOTICES.md` 和
`third_party/fonts/`。

| 文件 | 来源 | 字形数 | 字节数 | 用途 |
| --- | --- | --- | --- | --- |
| `SpaceGrotesk.woff2` | Space Grotesk 2.000，固定到 wght=600 | 354 | 19200 | 标题、大数字、主按钮 |
| `MiciriSans.woff2` | IBM Plex Sans 3.201，可变字体，字重轴收窄到 wght=400 到 600（默认 400）、固定到 wdth=100，改名 | 355 | 46436 | 正文与小字 |
| `MiciriMono.woff2` | IBM Plex Mono 2.3 Regular（400），改名 | 349 | 18612 | 标签、读数、状态灯 |
| `MiciriMono-Medium.woff2` | IBM Plex Mono 2.3 Medium（500），改名，字符集与 Regular 相同 | 349 | 19224 | 浅玻璃面上的英文等宽小标签（字重 500） |
| `NotoSansSC.woff2` | Noto Sans SC 2.004，字重轴收窄到 300 到 700 | 4172 | 1068812 | 汉字与全角标点，三条字体栈共同的内嵌回退 |

字形数是 cmap 里的码位数；字节数是 `scripts/fetch_fonts.py` 当前产出的大小，重跑后在同一个 PR 里更新这张表。

## 命名

IBM Plex 的保留字体名是 "Plex"。子集化属于 Modified Version，按 OFL-1.1 第 3 条不得再用这个名字，
所以 `name` 表的 nameID 1、3、4、6（以及有则 16、17）、文件名和 CSS 族名都是 Miciri Sans 与 Miciri Mono。
Medium 文件按 Medium 不是 Regular、Bold、Italic 的惯例写：排版族名（nameID 16）Miciri Mono，样式名（17）Medium，族名（1）与全名（4）
Miciri Mono Medium，PostScript 名（6）MiciriMono-Medium，OS/2 的 usWeightClass 为 500；族内样式名（2）仍是 Regular。
Miciri Sans 是可变字体，收窄后留下 400、500、600 三个命名实例，上游给它们写的 PostScript 名记录都带 "Plex"，改名时删掉了，
实例里指向它们的 postscriptNameID 改成 0xFFFF（规范里表示「没有」），不留悬空的引用。
版权、商标声明、许可证声明与网址（nameID 0、7、13、14）原样保留，按第 2 条随分发物带走。
Noto Sans SC 的保留字体名是 "Source"，Space Grotesk 没有保留字体名，这两款只改了字重和字符集，没有改名。

## 字符集

字符集宽覆盖，让界面加词条时不必因为缺字回头改字体。拉丁三款拿到全部非汉字字符，Noto Sans SC 拿到全集：

1. `web/` 下 js、mjs、html、css 去掉注释后出现的全部非 ASCII 字符（上屏文本的真实来源）。只跳过逐字收录的 JUCE 前端脚本
   （`web/js/juce/`，第三方代码，不是界面文本）和 `web/fonts/` 自己，其余目录一律扫描，生成脚本与检查用同一条范围规则；
2. GB 2312 一级汉字 3755 字，覆盖通用规范汉字一级 3500 字的绝大部分常用字；
3. ASCII 可打印字符、Latin-1 补充、拉丁扩展 A；
4. 兜底字符：弯引号、破折号、省略号、窄不换行空格、箭头、数学符号、中日韩标点、全角形式。

汉字只覆盖上面的集合，不是通用规范汉字一级 3500 字的精确超集。集合之外的字（例如用户的轨道名里的生僻字）不会出方块：
三条字体栈在 Noto Sans SC 之后依次回退到 `-apple-system`、`"PingFang SC"`、`system-ui`、`"Segoe UI"`、`"Microsoft YaHei"`，
即宿主系统自带的中文字体（Miciri Mono 一栈在 Noto 之后是 `ui-monospace`、`"Cascadia Code"`、`Consolas`、`monospace`），
所以回退显示的是系统字体的字形，字重和字形风格与内嵌字体略有差异。

Noto Sans SC 自己没有的字符由前面的拉丁字体提供，三条字体栈都是「拉丁族、Noto Sans SC、系统字体」。

法语排版用窄不换行空格 U+202F。Space Grotesk、Miciri Mono 与 Noto Sans SC 没有这个字形，
`fetch_fonts.py` 把它指向细空格（没有就指向不换行空格）的字形，这样宽度在整条字体栈里是确定的。

## 字重

字重合同有四条：Space Grotesk 600；Miciri Sans 400 到 600（可变字体，默认 400）；Miciri Mono 400 与 500（两个静态文件）；Noto Sans SC 300 到 700。
`tokens.css` 里 `@font-face` 声明的区间不窄于实际内嵌的字重，是为了让区间内的字重请求落到内嵌字形而不是整族回退，
配合 `font-synthesis: none`，缺字重时宁可走字体栈，也不合成伪粗体。

- Miciri Sans 的 500、600 是真字形：浅玻璃面上 11.5px 及以下的小字和步骤条用 `--fw-ui`（500，深色面上设回 400），
  警示横幅与少数强调用 500、600。
  英文 500 比 400 宽约 2%，600 宽约 3.5%，给窄位加粗前先看会不会折行。
- Miciri Mono 是 400 与 500 两个静态文件：IBM Plex Mono 没有可变版本，所以 500 要单独带一个文件。两个 `@font-face` 各声明自己的那一档
  （`font-weight: 400` 与 `font-weight: 500`），区间不重叠：Regular 若写成 400 到 500，500 的请求落到哪个文件取决于声明顺序。
  浏览器的字体匹配会把请求 300 落到 400，请求 600 及以上落到 500（不合成）。界面里只有两处请求了 600：增益、安静、房间结果页里
  刻度条标记旁的 15px 数字（`.bands__mkv` 里的 `.sc-num`，字重从父级的 600 继承）和当前步骤的“进阶”角标，它们现在画成 500，比以前的 400 更接近写的 600。
  浅玻璃面上的英文等宽小标签、下拉、药丸、芯片、刻度与读数单位用 `--fw-ui`（500）；深色面上设回 400。
  Plex Mono 是等宽字体，Regular 与 Medium 里每个字符的字宽都是 600 单位，所以加重不会让任何一处折行或被裁切。
- 标题、大数字与主按钮用 Space Grotesk 600。

## 核对

```
node scripts/run-checks.mjs --only fonts
```

`scripts/checks.d/fonts.mjs` 直接读五个 woff2 的 `name`、`cmap`、`OS/2`、`fvar` 表（只需要钉版 Node），核对：

- 五个字体文件都在，`web/` 下没有它们之外的字体文件；
- 族名与 PostScript 名等于登记名，署名记录（nameID 0、13、14）都在，署名记录之外没有保留字体名（Plex、Source）；
- nameID 0 的版权行与 `REUSE.toml` 里该文件的登记逐字一致；
- `web/` 里去掉注释后的每个非 ASCII 字符，五个字体合起来至少有一个有字形；
- 每个 `@font-face` 指向登记的文件，族名一致，声明的字重区间盖住内嵌的字重，五个字体文件都被声明，同一族的字重区间不重叠；
- 单个 woff2 不超过 1.5 MiB，合计不超过 2 MiB（它们编进每个插件二进制）。

这些检查在 `compliance` 组里，随每个 PR 跑。词条里新增了字体里没有的字，它会判红并列出字符。

字重区间那一条只看声明盖不盖得住内嵌字重，Miciri Sans 退回只有 400 的静态字体时它照样通过。所以页面冒烟里的
`web-preview/tests/smoke-fonts-core.mjs` 另外钉住 `MiciriSans.woff2` 的 wght 轴是 400 到 600、`MiciriMono.woff2` 是 400、
`MiciriMono-Medium.woff2` 是 500（以及它的 name 表），`tokens.css` 里两个 Miciri Mono 的 `@font-face` 各声明恰好一档。
页面冒烟（`web-preview/tests/lib/fonts.mjs`）在页面里核对 Miciri Mono 的 400 与 500 两个字面都已加载，
`web-preview/tests/lib/legibility.mjs` 另用画布按 `--ff-mono` 把同一行拉丁字画成 400 与 500，500 的墨量必须多出至少 6%（实测 10px 时约 16%）。

## 重新生成

只在字符覆盖检查报红、或升级上游字体时，在能联网的开发机上运行；禁止手改 woff2：

```
python scripts/fetch_fonts.py
```

需要 Python 3 与 `fontTools`、`brotli`，装进独立的虚拟环境，不要装进全局；当前产物由 fontTools 4.62.1 与 brotli 1.2.1 生成，
升级它们可能让输出字节变化。这两个版本只写在这里，没有钉进 `requirements-tools.txt`：脚本是维护者手动运行的，不进 CI，
钉进去会让每个 CI job 都装一遍用不到的依赖，还要为 CI 与本机各补一份哈希闭包；产物的可复现靠源文件的 sha256 与上面写明的版本。脚本从 google/fonts 的同一个钉死的提交下载上游字体并校验 sha256，同样的输入产出逐字节相同的文件。
已经下载好源文件时可以用 `--source-dir 目录` 离线重跑，`--print-charset` 只打印字符集统计、不联网、不写文件。
网络不通又必须改词条时，先让词条用现有字符集里有的字，网络恢复后再重跑本脚本。

重跑之后同一个 PR 里：更新上面表格的字形数与字节数；改了上游提交、字符集或改动方式时同步 `THIRD-PARTY-NOTICES.md`
与 `third_party/fonts/SOURCE.txt`；改了登记名时同步 `scripts/checks.d/fonts.mjs` 里的期望值。
