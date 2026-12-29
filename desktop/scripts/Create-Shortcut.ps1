<#
.SYNOPSIS
    Creates a clean Windows Desktop shortcut (Nexus.lnk) with the custom Obsidian Matte icon.
#>
param(
    [string]$DesktopPath = [Environment]::GetFolderPath('Desktop')
)

$ErrorActionPreference = 'Stop'
$desktopDir = Split-Path -Parent $PSScriptRoot
$nexusRoot = Split-Path -Parent $desktopDir
$exePath = Join-Path $desktopDir 'NexusApp\bin\Nexus.exe'
$vbsPath = Join-Path $nexusRoot 'Launch-Nexus.vbs'
$iconPath = Join-Path $desktopDir 'assets\nexus.ico'

if (!(Test-Path $iconPath)) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'Generate-Icon.ps1') -OutPath $iconPath
}

$target = if (Test-Path $exePath) { $exePath } else { $vbsPath }
$shortcutPath = Join-Path $DesktopPath 'Nexus.lnk'

$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($shortcutPath)
$lnk.TargetPath = $target
$lnk.WorkingDirectory = $nexusRoot
$lnk.IconLocation = "$iconPath,0"
$lnk.Description = 'Project Nexus — Personal Fleet Command Center'
$lnk.WindowStyle = 1
$lnk.Save()

Write-Host "Desktop shortcut created: $shortcutPath -> $target"
