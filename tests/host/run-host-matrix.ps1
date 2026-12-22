#Requires -Version 7.4
# SPDX-License-Identifier: GPL-3.0-or-later
#
# REAPER 宿主矩阵（Windows、VST3），只在本机跑，不进 CI。用法与前提见 tests/host/README.md。
#   pwsh tests/host/run-host-matrix.ps1 -HarnessDir <reaper-harness 的克隆> -CfgDir <私有 REAPER 配置目录>
#       [-JucePath <目录>] [-PluginDir <含 Miciri.vst3 的目录，给了就不重建>] [-ResultDir <目录>]
#       [-SkipMarker <文件>]... [-Only <场景 id 的正则>] [-Tags <标签,标签>] [-Rerun failed] [-Repeat <n>]
#       [-Baseline <截图基线目录> [-UpdateBaseline]]
# 做的事：核对 reaper-harness 的钉版提交 → 构建探针版插件 → 开跑前确认没有 reaper.exe → 在新建的临时目录里
# 设 USERPROFILE 与 WEBVIEW2_USER_DATA_FOLDER 再跑 reaper-harness → 把插件真实写入的目录跑前跑后各列一次 → 打印每一行的判定与数值（开窗截图只报张数与位置，图留在结果目录里）
# → 用工具的 report.ps1 写一份不超过 40 行的短报告（结果目录里的 report-<时间>.md），给了基线就列出和基线相比变了的截图。
# 结果文件名里的构建标签是本仓 HEAD 的 12 位提交号，结果对应到产生它的源码。
# 退出码沿用 reaper-harness：0 全 PASS，1 有 FAIL，2 有 INCOMPLETE，3 整套被 SKIPPED（没跑，不算通过），64 被守卫或用法错误拒绝；
# 其余都通过（0）时，跑完仍有 reaper.exe 在、或短报告没写成也报 2；已经是 1、2、3、64 时保持原码，残留进程只打印；
# 插件数据目录的前后差异只报告，不当失败；截图变了只列在报告里，不改退出码（要人看过再决定是否接受为新基线）。
[CmdletBinding()]
param(
    [string]$HarnessDir = $env:MICIRI_REAPER_HARNESS,
    [string]$CfgDir = $env:MICIRI_REAPER_CFG,
    [string]$JucePath = $env:MICIRI_JUCE_PATH,
    [string]$PluginDir = '',
    [string]$ResultDir = '',
    [string[]]$SkipMarker = @(),
    [string]$Only = '',
    [string]$Tags = '',
    [ValidateSet('', 'failed')][string]$Rerun = '',
    [int]$Repeat = 1,
    [string]$Baseline = '',
    [switch]$UpdateBaseline
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
# 相对路径按调用者当前所在的目录解析（下面要进仓根）；路径不必已存在
function Resolve-Abs([string]$Path) { if ($Path) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path) } else { '' } }
$HarnessDir = Resolve-Abs $HarnessDir; $CfgDir = Resolve-Abs $CfgDir; $JucePath = Resolve-Abs $JucePath; $PluginDir = Resolve-Abs $PluginDir; $ResultDir = Resolve-Abs $ResultDir; $Baseline = Resolve-Abs $Baseline
$SkipMarker = @($SkipMarker | ForEach-Object { Resolve-Abs $_ })
Set-Location $Root

if (-not $HarnessDir) { throw '需要 -HarnessDir 或环境变量 MICIRI_REAPER_HARNESS（reaper-harness 的单独克隆，不放进本仓）' }
if (-not $CfgDir) { throw '需要 -CfgDir 或环境变量 MICIRI_REAPER_CFG（用 reaper-harness 的 doctor.ps1 -Init 建的私有配置目录，不是 REAPER 默认目录）' }
if ($UpdateBaseline -and -not $Baseline) { throw '-UpdateBaseline 要和 -Baseline 一起给' }
# 只跑一部分时全 PASS 也只覆盖了部分截图，拿它当基线会让下次整套跑把其余截图都报成新的
if ($UpdateBaseline -and ($Only -or $Tags -or $Rerun)) { throw '-UpdateBaseline 只能用在整套运行上，不能和 -Only、-Tags、-Rerun 一起给' }
# 截图只留在本机：基线目录放进仓库就可能被提交，开跑前就拒绝，免得跑完才发现
if ($Baseline -and ($Baseline.TrimEnd('\', '/') -eq $Root -or $Baseline.StartsWith($Root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase))) {
    throw '截图基线目录不能在仓库里（截图只留在本机，不进版本库）'
}
# 构建标签：本仓 HEAD 的 12 位提交号（工具要求 [0-9A-Za-z._-]{1,40}）
$label = "$(git -C $Root rev-parse --short=12 HEAD)".Trim()
if ($label -notmatch '^[0-9a-f]{12}$') { throw "取不到本仓的提交号：$label" }
# 工作区有未提交的改动时，构建出的插件不等于这个提交，标签加 -dirty，免得结果被当成该提交的
if ("$(git -C $Root status --porcelain)".Trim()) { $label += '-dirty'; Write-Host "工作区有未提交的改动，构建标签记为 $label" }

# 1. 钉版：每次结果都要对应到产生它的工具版本
$pin = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'reaper-harness.commit') -Raw).Trim()
$have = "$(git -C $HarnessDir rev-parse HEAD)".Trim()
if ($have -ne $pin) { throw "reaper-harness 检出是 $have，应为 tests/host/reaper-harness.commit 的 $pin" }

# 2. 不与用户自己的 REAPER 抢：有 reaper.exe 就不开始（reaper-harness 自己也会拒绝）
function Get-ReaperPids { @(Get-Process -Name reaper -ErrorAction SilentlyContinue | ForEach-Object Id) }
# 跳过标记文件已存在时整套会被 reaper-harness 跳过、不启动 REAPER，用户自己的 REAPER 在不在都不碍事
$markerOn = @($SkipMarker | Where-Object { Test-Path -LiteralPath $_ }).Count -gt 0
if (-not $markerOn -and @(Get-ReaperPids).Count) { throw '已有 reaper.exe 在运行：不开始，也不替你结束它。先关掉它再试' }

# 3. 探针构建（只用于宿主测试，不得发布）
if (-not $PluginDir) {
    $built = @(& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'build-probe.ps1') -JucePath $JucePath)
    if ($LASTEXITCODE) { $built | Select-Object -Last 20 | ForEach-Object { Write-Host $_ }; throw '探针版构建失败，见上面的输出' }
    $PluginDir = $built | Select-Object -Last 1
}
if (-not (Test-Path -LiteralPath (Join-Path $PluginDir 'Miciri.vst3/Contents/Resources/moduleinfo.json'))) { throw "$PluginDir 里没有可测的 Miciri.vst3" }
# 电平表场景要循环播放的合成输入（只含合成信号，写在被忽略的 build-host-feeds/ 下，配置里按相对路径引用）
$null = & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'make-feed.ps1') -OutDir 'build-host-feeds'
if ($LASTEXITCODE) { throw '生成合成输入失败（tests/host/make-feed.ps1）' }
if (-not $ResultDir) { $ResultDir = Join-Path $Root 'build-host-probe/host-results' }
New-Item -ItemType Directory -Force -Path $ResultDir | Out-Null

# 4. 插件真实写入的目录的列表（名字、大小、修改时间）。插件用 JUCE 的已知文件夹接口取这两个目录，
#    不读 APPDATA、LOCALAPPDATA 环境变量；本机实测它们跟着 USERPROFILE 走，落在下面第 5 步的临时用户目录里。
#    真实目录仍前后各列一次、如实报告，防止哪台机器上不是这样。不删任何东西。
function Get-DirListing([string]$Dir) {
    $map = @{}
    if (Test-Path -LiteralPath $Dir) {
        Get-ChildItem -LiteralPath $Dir -Recurse -Force -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer } | ForEach-Object {
            $map[$_.FullName.Substring($Dir.Length).TrimStart('\')] = "$($_.Length)@$($_.LastWriteTimeUtc.Ticks)"
        }
    }
    $map
}
$watch = @{
    'LocalAppData/Synchain/Miciri' = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Synchain\Miciri')
    'AppData/Synchain/Miciri'      = (Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Synchain\Miciri')
}
$before = @{}; foreach ($k in $watch.Keys) { $before[$k] = Get-DirListing $watch[$k] }

# 5. 本进程新建的临时目录：只给 USERPROFILE 与 WEBVIEW2_USER_DATA_FOLDER 用，目录由本进程新建，不做任何删除。
#    不重定向 APPDATA、LOCALAPPDATA：reaper-harness 的守卫用 $env:APPDATA 判断私有目录不在 REAPER 默认目录里并列出它，
#    扫描盾用 %LOCALAPPDATA% 找系统 VST3 目录；改掉它们，守卫就去查一个假目录，而 REAPER 自己仍按真实目录扫描。
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('miciri-host-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
$saved = @{ USERPROFILE = $env:USERPROFILE; WEBVIEW2_USER_DATA_FOLDER = $env:WEBVIEW2_USER_DATA_FOLDER }
$env:USERPROFILE = Join-Path $scratch 'profile'; New-Item -ItemType Directory -Path $env:USERPROFILE | Out-Null
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $scratch 'webview2'; New-Item -ItemType Directory -Path $env:WEBVIEW2_USER_DATA_FOLDER | Out-Null
# 预先写好“已选中文、看过引导”的界面设置，开窗直接进流程页：不写的话每次都停在首次打开的选语言页，选完还有引导盖住页面，截图拍不到真实页面。
# 键名与 src/plugin/UiDefaultsStore.cpp 一致；只写在上面新建的临时用户目录里，不碰用户自己的设置。
$uiDefaults = Join-Path $env:USERPROFILE 'AppData/Roaming/Synchain/Miciri'; New-Item -ItemType Directory -Path $uiDefaults | Out-Null
Set-Content -LiteralPath (Join-Path $uiDefaults 'ui-defaults.settings') -Encoding utf8NoBOM -Value @(
    '<?xml version="1.0" encoding="UTF-8"?>', '', '<PROPERTIES>', '  <VALUE name="guide_seen" val="1"/>', '  <VALUE name="lang" val="zh"/>', '  <VALUE name="lang_chosen" val="1"/>', '</PROPERTIES>')

$runArgs = @('-NoProfile', '-File', (Join-Path $HarnessDir 'run.ps1'), '-Config', (Join-Path $Root 'reaper-harness.json'),
    '-CfgDir', $CfgDir, '-PluginDir', $PluginDir, '-ResultDir', $ResultDir, '-BuildLabel', $label, '-Repeat', $Repeat)
foreach ($m in $SkipMarker) { $runArgs += @('-SkipMarker', $m) }
if ($Only) { $runArgs += @('-Only', $Only) }
if ($Tags) { $runArgs += @('-Tags', $Tags) }
if ($Rerun) { $runArgs += @('-Rerun', $Rerun) }
$stamp = Get-Date
try { & pwsh @runArgs; $code = $LASTEXITCODE }
finally { foreach ($k in $saved.Keys) { Set-Item -Path "env:$k" -Value $saved[$k] } }

# 6. 跑后核对
$problems = @()
# 刚被结束的进程要一会儿才从列表里消失：最多等 15 秒
for ($i = 0; $i -lt 30 -and -not $markerOn -and @(Get-ReaperPids).Count; $i++) { Start-Sleep -Milliseconds 500 }
if (-not $markerOn -and @(Get-ReaperPids).Count) { $problems += "跑完仍有 reaper.exe 在：$((Get-ReaperPids) -join ',')（不替你结束它）" }
foreach ($k in $watch.Keys) {
    $after = Get-DirListing $watch[$k]; $changed = @()
    foreach ($f in $after.Keys) { if (-not $before[$k].ContainsKey($f)) { $changed += "added:$f" } elseif ($before[$k][$f] -ne $after[$f]) { $changed += "changed:$f" } }
    foreach ($f in $before[$k].Keys) { if (-not $after.ContainsKey($f)) { $changed += "removed:$f" } }
    Write-Host ("插件数据目录 {0}：跑前 {1} 个文件，跑后 {2} 个，差异 {3} 项" -f $k, $before[$k].Count, $after.Count, $changed.Count)
    $changed | Select-Object -First 8 | ForEach-Object { Write-Host "  $_" }
}
# 结果 JSON 里某个字段可能没有（比如没有 facts 的行）：严格模式下直接取会报错，所以统一经这里读
function Get-Prop($Object, [string]$Name) {
    if ($null -ne $Object -and $Object.PSObject.Properties[$Name]) { $Object.PSObject.Properties[$Name].Value }
}
$sawShots = $false
$result = Get-ChildItem -LiteralPath $ResultDir -Filter "*-miciri-host-$label.json" -File | Where-Object { $_.LastWriteTime -ge $stamp } |
    Sort-Object LastWriteTime | Select-Object -Last 1
if ($result) {
    $r = Get-Content -LiteralPath $result.FullName -Raw | ConvertFrom-Json
    Write-Host ("REAPER {0}，判定 {1}，启动 {2} 次，工具提交 {3}" -f $r.reaper, $r.verdict, $r.launches, $pin.Substring(0, 7))
    $runs = @($r.runs)
    for ($n = 0; $n -lt $runs.Count; $n++) {
        if ($runs.Count -gt 1) { Write-Host "-- 第 $($n + 1) 轮 --" }
        foreach ($row in $runs[$n].scenarios) {
            Write-Host ("[{0}] {1} ({2:N1}s)" -f $row.status, $row.id, $row.seconds)
            foreach ($part in ($row.detail -split ' \| ')) { Write-Host "    $part" }
            # 开窗后截的图：每个状态一行（张数、尺寸、相对结果目录的位置）。图只留在本机的结果目录里
            foreach ($st in @(Get-Prop (Get-Prop $row 'facts') 'states')) {
                $shots = @(Get-Prop $st 'shots')
                if (-not $shots.Count) { continue }
                $taken = @($shots | Where-Object { Get-Prop $_ 'taken' })
                $first = $taken | Select-Object -First 1
                $where = if ($first) { '{0}x{1}，{2}' -f (Get-Prop $first 'width'), (Get-Prop $first 'height'), (Split-Path -Parent (Get-Prop $first 'path')) } else { '没有一张存下来' }
                Write-Host ("    截图 {0}：{1}/{2} 张（{3} ms），{4}" -f (Get-Prop $st 'name'), $taken.Count, $shots.Count, (($shots | ForEach-Object { Get-Prop $_ 'at' }) -join '、'), $where)
                $sawShots = $true
            }
        }
    }
    if ($sawShots) { Write-Host "截图在 $ResultDir 下面，只留在本机：不提交，不贴到 PR 或评论里" }
    # 7. 短报告：没通过的场景与（给了基线时）变了的截图，最多 40 行；完整细节仍在结果文件里
    $report = Join-Path $ResultDir ('report-' + $result.BaseName + '.md')
    $reportArgs = @('-NoProfile', '-File', (Join-Path $HarnessDir 'report.ps1'), '-Result', $result.FullName, '-Out', $report, '-MaxLines', 40)
    if ($Baseline) { $reportArgs += @('-Baseline', $Baseline) }
    if ($UpdateBaseline) { $reportArgs += '-UpdateBaseline' }
    $null = & pwsh @reportArgs; $reportCode = $LASTEXITCODE
    if (Test-Path -LiteralPath $report) {
        Write-Host "---- 短报告 $report（退出码 $reportCode）----"
        Get-Content -LiteralPath $report | ForEach-Object { Write-Host $_ }
    } else { $problems += "短报告没写成（report.ps1 退出码 $reportCode）" }
    # 报告的判定只会和工具的退出码一致或更严（例如场景缺行记 INCOMPLETE）；工具判了 0 而报告不是 0 时以报告为准
    if ($code -eq 0 -and $reportCode -ne 0) { $code = $reportCode }
} else { $problems += '没找到这次的结果文件' }
foreach ($p in $problems) { Write-Host "问题：$p" }
if ($code -eq 0 -and $problems.Count) { $code = 2 }
exit $code
