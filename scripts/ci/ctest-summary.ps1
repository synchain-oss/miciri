#Requires -Version 7.0
# SPDX-License-Identifier: GPL-3.0-or-later
#
# 读 ctest --output-junit 写的 JUnit，build-win 与 build-mac 在 ctest 之后调用：
#   - step summary（GITHUB_STEP_SUMMARY；不在 CI 里就打到控制台）：没有失败时一行总数，有跳过或禁用的用例就另报个数，
#     不算进通过；有失败时一张表，列出前 10 个失败的用例、ctest 给的原因与耗时，多出的只报个数（完整内容在 JUnit 产物里）
#   - 每个失败的用例一条 ::error 注释（最多 10 条）。用例输出里认得出仓内源码位置（Catch2 的 `path:line`
#     或 MSVC 的 `path(line)`，路径在 src/、tests/、tools/ 下）就挂到那一行，消息带上那一行起的几行输出。
# 这样不下载整份日志，从 check run 的注释与 summary 就能看出哪个用例、为什么失败。
# 哪些算失败与 ctest 的判红一致：没跑成的用例（找不到可执行文件、缺必需文件、fixture 失败）也算。
# 本脚本只做诊断、不做判决：ctest 那一步自己判红；这里找不到文件、文件为空、解析或汇总出错都只打 warning，退出码 0。
#   pwsh scripts/ci/ctest-summary.ps1 -JUnit <file> [-Label <平台>]
#   pwsh scripts/ci/ctest-summary.ps1 -SelfTest        解析、计数、定位、转义与截断的正反例；空文件与坏 XML 各写一个临时文件、起子进程核退出码
[CmdletBinding()]
param(
    [string]$JUnit = '',
    [string]$Label = 'ctest',
    [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
$MaxListed = 10
$MaxMessage = 300
# 只认这几个第一方目录：JUCE 检出在工作区里、构建树里也有生成的源码，挂到那里的注释点不开
$SourceDirs = @('src/', 'tests/', 'tools/')

# 工作流命令的转义：消息里 % 与换行；属性值里再加 : 与 ,
function ConvertTo-CommandData([string]$Text) { $Text.Replace('%', '%25').Replace("`r", '%0D').Replace("`n", '%0A') }
function ConvertTo-CommandProperty([string]$Text) { (ConvertTo-CommandData $Text).Replace(':', '%3A').Replace(',', '%2C') }

# 一个用例的结论：pass、fail 或 skip。ctest 的写法（4.3 实测）：
#   status=run 是跑完且通过；fail 带 <failure>（超时、崩溃也是）；disabled 是用例被禁用；
#   notrun 带 <skipped message=…>：message 以 SKIP_ 开头（SKIP_RETURN_CODE、SKIP_REGULAR_EXPRESSION）是用例自己要求跳过，
#   其余（Unable to find executable、Required Files Missing、Fixture dependency failed 等）ctest 都计入失败并判红。
# 认不出的 status 按失败列出，不悄悄算通过。
function Get-CtestOutcome([Xml.XmlElement]$Case) {
    if ($Case.SelectSingleNode('failure')) { return 'fail' }
    $skipped = $Case.SelectSingleNode('skipped')
    switch -CaseSensitive ($Case.GetAttribute('status')) {
        'run' { return 'pass' }
        'disabled' { return 'skip' }
        'notrun' { if ($skipped -and $skipped.GetAttribute('message') -cmatch '^(SKIP_|Disabled$)') { return 'skip' } }
    }
    'fail'
}

function Get-CtestFailure([xml]$Doc) {
    @($Doc.SelectNodes('//testcase') | Where-Object { (Get-CtestOutcome $_) -eq 'fail' } |
            ForEach-Object {
                $f = $_.SelectSingleNode('failure') ?? $_.SelectSingleNode('skipped')
                $out = $_.SelectSingleNode('system-out')
                [pscustomobject]@{
                    Name    = $_.GetAttribute('name')
                    Message = $f ? $f.GetAttribute('message') : ''
                    Time    = $_.GetAttribute('time')
                    Output  = $out ? $out.InnerText : ''
                }
            })
}

# 输出里第一处认得出的第一方源码位置：{ File（仓内相对路径）, Line, Text（那一行起最多 3 行）}，没有就 $null。
# $Exists 判断相对路径在仓里是否存在，自测时换成不碰文件系统的版本。
function Find-SourceLocation([string]$Output, [string]$Root, [scriptblock]$Exists) {
    $rootN = ($Root -replace '\\', '/').TrimEnd('/') + '/'
    $lines = $Output -split '\r?\n'
    # Catch2 先打印 TEST_CASE / SECTION 所在的 path(line)，断言失败的 path(line): FAILED: 在后面：
    # 先找带 FAILED 或 error 的行，找不到再退回第一处位置
    $order = @(0..($lines.Count - 1) | Where-Object { $lines[$_] -match 'FAILED|\berror\b' }) +
        @(0..($lines.Count - 1) | Where-Object { $lines[$_] -notmatch 'FAILED|\berror\b' })
    foreach ($i in $order) {
        foreach ($m in [regex]::Matches($lines[$i], '((?:[A-Za-z]:)?[^\s:()<>"'']+\.(?:cpp|cc|cxx|c|h|hpp|mm))(?::(\d+)|\((\d+)\))')) {
            $file = $m.Groups[1].Value -replace '\\', '/'
            if ($file -match '^(?:[A-Za-z]:)?/') {
                if (-not $file.StartsWith($rootN, [StringComparison]::OrdinalIgnoreCase)) { continue }
                $file = $file.Substring($rootN.Length)
            }
            if (-not ($SourceDirs | Where-Object { $file.StartsWith($_) })) { continue }
            if (-not (& $Exists $file)) { continue }
            $text = (($lines[$i..([Math]::Min($i + 2, $lines.Count - 1))] | ForEach-Object { $_.Trim() } | Where-Object { $_ }) -join ' / ')
            # 消息里的源码位置同样写成仓内相对路径：runner 的工作区路径对读注释的人没有用
            $text = $text.Replace($m.Groups[1].Value, $file)
            return [pscustomobject]@{ File = $file; Line = [int]($m.Groups[2].Success ? $m.Groups[2].Value : $m.Groups[3].Value); Text = $text }
        }
    }
    $null
}

function Format-Annotation($Failure, [string]$Root, [scriptblock]$Exists) {
    $loc = Find-SourceLocation $Failure.Output $Root $Exists
    $reason = $Failure.Message ? $Failure.Message : 'failed'
    $msg = $loc ? "$reason - $($loc.Text)" : $reason
    if ($msg.Length -gt $MaxMessage) { $msg = $msg.Substring(0, $MaxMessage) + '...' }
    $props = 'title=' + (ConvertTo-CommandProperty "ctest $($Failure.Name)")
    if ($loc) { $props = 'file=' + (ConvertTo-CommandProperty $loc.File) + ",line=$($loc.Line)," + $props }
    '::error {0}::{1}' -f $props, (ConvertTo-CommandData $msg)
}

function Format-Summary([string]$Name, [int]$Total, [int]$Skipped, [object[]]$Failures) {
    $cell = { param($s) ("$s" -replace '\|', '\|' -replace '\r?\n', ' ') }
    $tail = $Skipped ? ", $Skipped skipped or disabled" : ''
    if (-not $Total) { return @("ctest ($Name): the JUnit file lists no tests") }
    if (-not $Failures.Count) { return @($Skipped ? "ctest ($Name): $($Total - $Skipped) of $Total tests passed$tail" : "ctest ($Name): all $Total tests passed") }
    $out = @("### ctest ($Name): $($Failures.Count) of $Total tests failed$tail", '', '| Test | Reason | Time (s) |', '|---|---|---|')
    foreach ($f in $Failures | Select-Object -First $MaxListed) {
        $out += "| $(& $cell $f.Name) | $(& $cell ($f.Message ? $f.Message : 'failed')) | $(& $cell $f.Time) |"
    }
    if ($Failures.Count -gt $MaxListed) { $out += '', "...and $($Failures.Count - $MaxListed) more; the full list is in the JUnit artifact." }
    $out
}

# 读 JUnit 文本，返回 @{ Summary; Annotations }。空文本与坏 XML 抛错，由调用处打 warning
# （[xml]$null 不抛错，所以空文本要单独判）。
function Get-Report([string]$Text, [string]$Name, [string]$Root, [scriptblock]$Exists) {
    if (-not "$Text".Trim()) { throw 'the file is empty' }
    $doc = [xml]$Text
    $failures = @(Get-CtestFailure $doc)
    $cases = @($doc.SelectNodes('//testcase'))
    $skipped = @($cases | Where-Object { (Get-CtestOutcome $_) -eq 'skip' }).Count
    @{
        Summary     = @(Format-Summary $Name $cases.Count $skipped $failures)
        Annotations = @($failures | Select-Object -First $MaxListed | ForEach-Object { Format-Annotation $_ $Root $Exists })
    }
}

function Invoke-SelfTest {
    $root = 'D:/a/miciri/miciri'
    $exists = { param($p) $p -in @('tests/contracts/result_test.cpp', 'src/core/level.cpp') }
    $case = { param($name, $status, $msg, $out)
        $body = switch ($status) {
            'fail' { "<failure message=`"$msg`"/>" }
            'notrun' { "<skipped message=`"$msg`"/>" }
            default { '' } # run、disabled 都没有子元素
        }
        "<testcase name=`"$name`" classname=`"$name`" time=`"0.5`" status=`"$status`">$body<system-out>$([Security.SecurityElement]::Escape($out))</system-out></testcase>"
    }
    $doc = { param([string[]]$cases) [xml]"<?xml version=`"1.0`"?><testsuite name=`"x`" tests=`"$($cases.Count)`">$($cases -join '')</testsuite>" }
    $catch2 = "Randomness seeded to: 1`n$('-' * 79)`nresult contract`n$('-' * 79)`nD:\a\miciri\miciri\tests\contracts\result_test.cpp(30)`n$('.' * 79)`n`nD:\a\miciri\miciri\tests\contracts\result_test.cpp(42): FAILED:`n  REQUIRE( a == b )`nwith expansion:`n  1 == 2"
    $noFail = "D:/a/miciri/miciri/tests/contracts/result_test.cpp:7`nsomething else"
    $clang = "/Users/runner/work/miciri/miciri/src/core/level.cpp:17: FAILED:`n  CHECK( x )"
    $juce = "D:/a/miciri/miciri/JUCE/modules/juce_core/x.cpp:9: FAILED:"
    $mixed = (& $doc @((& $case 'ok' 'run' '' 'fine'), (& $case 'bad' 'fail' 'Failed' $catch2), (& $case 'off' 'disabled' '' 'Disabled'), (& $case 'skip' 'notrun' 'SKIP_RETURN_CODE=77' ''), (& $case 'crash' 'fail' 'SEGFAULT' $juce)))
    $fails = @(Get-CtestFailure $mixed)
    $many = @(Get-CtestFailure (& $doc @(1..13 | ForEach-Object { & $case "t$_" 'fail' 'Failed' '' })))
    $annBad = Format-Annotation $fails[0] $root $exists
    $annMac = Format-Annotation ([pscustomobject]@{ Name = 'lvl'; Message = 'Failed'; Time = '1'; Output = $clang }) '/Users/runner/work/miciri/miciri' $exists
    $annJuce = Format-Annotation $fails[1] $root $exists
    $annNoFail = Format-Annotation ([pscustomobject]@{ Name = 'nf'; Message = 'Timeout'; Time = '1'; Output = $noFail }) $root $exists
    $annEsc = Format-Annotation ([pscustomobject]@{ Name = 'a,b:c'; Message = "50%`nnext"; Time = '1'; Output = '' }) $root $exists
    $annLong = Format-Annotation ([pscustomobject]@{ Name = 'long'; Message = ('x' * 500); Time = '1'; Output = '' }) $root $exists
    $sumMany = @(Format-Summary 'win' 13 0 $many)
    $report = { param([string[]]$cases) Get-Report (& $doc $cases).OuterXml 'mac' $root $exists }
    $repPass = & $report @(1..3 | ForEach-Object { & $case "p$_" 'run' '' '' })
    $repSkip = & $report @((& $case 'ok' 'run' '' ''), (& $case 'off' 'disabled' '' 'Disabled'), (& $case 'skip' 'notrun' 'SKIP_REGULAR_EXPRESSION_MATCHED' ''))
    $repNoExe = & $report @((& $case 'ok' 'run' '' ''), (& $case 'gone' 'notrun' 'Unable to find executable' ''), (& $case 'fix' 'notrun' 'Fixture dependency failed' ''), (& $case 'odd' 'weird' '' ''))
    # 空文件与坏 XML：走真正的命令行入口，退出码必须是 0 且只有一条 warning
    $child = { param([string]$content)
        $tmp = New-TemporaryFile
        try {
            [IO.File]::WriteAllText($tmp.FullName, $content)
            $o = @(& (Get-Process -Id $PID).Path -NoProfile -File $PSCommandPath -JUnit $tmp.FullName 2>&1 | ForEach-Object { "$_" })
            $LASTEXITCODE -eq 0 -and $o.Count -eq 1 -and $o[0].StartsWith('::warning title=ctest summary::')
        } finally { Remove-Item -LiteralPath $tmp.FullName -Force }
    }
    $checks = @(
        # 正例
        @('失败的用例恰好两个（run、disabled 与自己要求跳过的不算）', ($fails.Count -eq 2 -and $fails[0].Name -eq 'bad' -and $fails[1].Name -eq 'crash')),
        @('MSVC 的 path(line) 挂到仓内相对路径', ($annBad -like '::error file=tests/contracts/result_test.cpp,line=42,title=ctest bad::Failed - tests/contracts/result_test.cpp(42): FAILED: / REQUIRE( a == b ) / *')),
        @('没有 FAILED 行时退回第一处位置', ($annNoFail -like '::error file=tests/contracts/result_test.cpp,line=7,*')),
        @('clang 的 path:line 挂到仓内相对路径', ($annMac -like '::error file=src/core/level.cpp,line=17,*')),
        @('全部通过时一行总数', ($repPass.Summary.Count -eq 1 -and $repPass.Summary[0] -ceq 'ctest (mac): all 3 tests passed' -and -not $repPass.Annotations.Count)),
        @('跳过与禁用的单独计数', ($repSkip.Summary.Count -eq 1 -and $repSkip.Summary[0] -ceq 'ctest (mac): 1 of 3 tests passed, 2 skipped or disabled')),
        # 坏样例：没跑成的不该算通过、空文件与坏 XML 不该判红、不该挂文件、不该漏转义、不该超长、不该列满 13 行
        @('没跑成的用例与认不出的 status 按失败列出', ($repNoExe.Summary[0] -ceq '### ctest (mac): 3 of 4 tests failed' -and $repNoExe.Annotations[0] -ceq '::error title=ctest gone::Unable to find executable')),
        @('空文件只打 warning、退出码 0', (& $child '')),
        @('坏 XML 只打 warning、退出码 0', (& $child '<testsuite><testcase')),
        @('JUCE 里的位置不挂文件', ($annJuce -eq '::error title=ctest crash::SEGFAULT')),
        @('属性与消息按工作流命令转义', ($annEsc -eq '::error title=ctest a%2Cb%3Ac::50%25%0Anext')),
        @('超长消息截断', ($annLong.Length -lt 400 -and $annLong.EndsWith('...'))),
        @('超过 10 个失败只列 10 行并报余数', (($sumMany | Where-Object { $_ -clike '| t[0-9]*' }).Count -eq 10 -and ($sumMany -join "`n") -like '*and 3 more*'))
    )
    $bad = @($checks | Where-Object { -not $_[1] })
    foreach ($c in $bad) { Write-Host "自测失败：$($c[0])" }
    if ($bad.Count) { exit 1 }
    Write-Host 'ctest-summary 自测通过（正例 6、坏样例 7）'
    exit 0
}

if ($SelfTest) { Invoke-SelfTest }

if (-not $JUnit -or -not (Test-Path -LiteralPath $JUnit -PathType Leaf)) {
    Write-Host "::warning title=ctest summary::no JUnit file at $JUnit (ctest may have stopped before writing it)"
    exit 0
}
$root = $env:GITHUB_WORKSPACE ? $env:GITHUB_WORKSPACE : (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$exists = { param($p) Test-Path -LiteralPath (Join-Path $root $p) -PathType Leaf }
try {
    $report = Get-Report (Get-Content -LiteralPath $JUnit -Raw) $Label $root $exists
    if ($env:GITHUB_STEP_SUMMARY) { $report.Summary | Out-File -LiteralPath $env:GITHUB_STEP_SUMMARY -Append -Encoding utf8 }
    else { $report.Summary | ForEach-Object { Write-Host $_ } }
    $report.Annotations | ForEach-Object { Write-Host $_ }
} catch {
    Write-Host "::warning title=ctest summary::$(ConvertTo-CommandData "could not summarize ${JUnit}: $($_.Exception.Message)")"
}
exit 0
