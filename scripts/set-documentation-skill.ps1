#Requires -Version 7.0
param(
    [Parameter(Mandatory)]
    [ValidateSet('codex', 'claude-code', 'workbuddy')]
    [string] $Harness,
    [switch] $Disable
)

$ErrorActionPreference = 'Stop'
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$skillPath = Join-Path $repoRoot 'plugins/taskbar/skills/documentation-governance'
$agentDirectory = switch ($Harness) {
    'codex' { '.agents' }
    'claude-code' { '.claude' }
    'workbuddy' { '.workbuddy' }
}
$linkPath = Join-Path $repoRoot "$agentDirectory/skills/documentation-governance"
$existing = Get-Item -LiteralPath $linkPath -Force -ErrorAction SilentlyContinue

if ($null -ne $existing) {
    if (-not ($existing.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        throw "入口已存在且不是目录链接，未改动：$linkPath"
    }
    $target = $existing.ResolveLinkTarget($true)
    $comparison = if ($IsWindows) { [System.StringComparison]::OrdinalIgnoreCase } else { [System.StringComparison]::Ordinal }
    if ($null -eq $target -or -not [string]::Equals($target.FullName, $skillPath, $comparison)) {
        throw "入口指向其他位置，未改动：$linkPath"
    }
}

if ($Disable) {
    if ($null -ne $existing) {
        # 只移除当前仓库的目录链接，不递归删除目标。
        [System.IO.Directory]::Delete($linkPath)
    }
    Write-Output "已停用 $Harness 的本地 documentation-governance 入口。"
    return
}

if (-not (Test-Path -LiteralPath (Join-Path $skillPath 'SKILL.md') -PathType Leaf)) {
    throw "找不到 skill 源码：$skillPath"
}
if ($null -eq $existing) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $linkPath) -Force | Out-Null
    $linkType = if ($IsWindows) { 'Junction' } else { 'SymbolicLink' }
    New-Item -ItemType $linkType -Path $linkPath -Target $skillPath | Out-Null
}
Write-Output "已启用 $Harness 的本地 documentation-governance 入口：$linkPath"
