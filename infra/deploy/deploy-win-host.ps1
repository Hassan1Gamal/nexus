<#
.SYNOPSIS
    Project Nexus - 1-Click Unattended RustDesk Host Deployment for Windows (Win7 / Win8.1 / Win10 / Win11).
.DESCRIPTION
    Downloads and installs RustDesk 1.5.5 as a persistent Windows Service, configures the self-hosted
    Project Nexus ID/Relay server (YOUR_SERVER_IP) and Ed25519 public key, sets a permanent unattended
    password, enables Direct LAN IP access (TCP 21118), opens the Windows Firewall rule, and prints
    the host's RustDesk ID in machine-readable format (NEXUS_RUSTDESK_ID=<id>).
.NOTES
    Compatible with PowerShell 2.0+ (Windows 7 SP1) through PowerShell 5.1 (Windows 10/11).
    Must be executed with Administrator privileges.
#>

param(
    [string]$ServerIp = "YOUR_SERVER_IP",
    [string]$PublicKey = "YOUR_ED25519_PUBLIC_KEY",
    [string]$Password = "YOUR_UNATTENDED_PASSWORD",
    [string]$DownloadUrl = "",
    [switch]$UseSciter,
    [switch]$SkipFirewall
)

$ErrorActionPreference = "Stop"

function Write-Step {
    param([string]$Message)
    Write-Host "[NEXUS-DEPLOY] $Message" -ForegroundColor Cyan
}

function Write-WarnMsg {
    param([string]$Message)
    Write-Host "[NEXUS-WARN]   $Message" -ForegroundColor Yellow
}

# 1. Verify Administrator elevation
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Error "Administrator privileges are required. Please right-click and 'Run as Administrator'."
    exit 1
}

# 2. Enable TLS 1.2 for GitHub HTTPS downloads on Windows 7 / Windows 8.1
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
} catch {
    try {
        [Net.ServicePointManager]::SecurityProtocol = 3072
    } catch {
        Write-WarnMsg "Could not force TLS 1.2 via ServicePointManager; will rely on OS defaults or curl."
    }
}

# 3. Detect OS & RAM to pick optimal RustDesk 1.5.5 build
$osVer = [System.Environment]::OSVersion.Version
$isWin7 = ($osVer.Major -eq 6 -and $osVer.Minor -le 1)
$isWin81 = ($osVer.Major -eq 6 -and ($osVer.Minor -eq 2 -or $osVer.Minor -eq 3))
$totalRamGB = 4.0
try {
    $cs = Get-WmiObject -Class Win32_ComputerSystem -ErrorAction SilentlyContinue
    if ($cs -and $cs.TotalPhysicalMemory) {
        $totalRamGB = [math]::Round(($cs.TotalPhysicalMemory / 1GB), 2)
    }
} catch {}

Write-Step "Detected Windows $($osVer.Major).$($osVer.Minor) | RAM: $totalRamGB GB"

$urlSciter = "https://github.com/rustdesk/rustdesk/releases/download/1.5.5/rustdesk-1.5.5-x86-sciter.exe"
$urlX64    = "https://github.com/rustdesk/rustdesk/releases/download/1.5.5/rustdesk-1.5.5-x86_64.exe"

if ([string]::IsNullOrEmpty($DownloadUrl)) {
    if ($UseSciter -or $isWin7 -or ($totalRamGB -le 2.5)) {
        $DownloadUrl = $urlSciter
        $buildType = "x86-sciter (Win7 / Low-RAM optimized)"
    } elseif ($isWin81) {
        $DownloadUrl = $urlX64
        $buildType = "x86_64 (Windows 8.1 64-bit)"
    } else {
        $DownloadUrl = $urlX64
        $buildType = "x86_64 (Windows 10/11 64-bit)"
    }
} else {
    $buildType = "custom URL"
}

Write-Step "Selected RustDesk 1.5.5 build: $buildType"
Write-Step "Download URL: $DownloadUrl"

# 4. Download installer/executable cleanly
$tempDir = Join-Path $env:TEMP "nexus-rustdesk-setup"
if (-not (Test-Path $tempDir)) {
    New-Item -ItemType Directory -Force -Path $tempDir | Out-Null
}
$installerPath = Join-Path $tempDir "rustdesk-installer.exe"

Write-Step "Downloading RustDesk to $installerPath ..."
$downloaded = $false
try {
    $wc = New-Object System.Net.WebClient
    $wc.Headers.Add("User-Agent", "ProjectNexus-Deploy/1.0")
    $wc.DownloadFile($DownloadUrl, $installerPath)
    $downloaded = $true
} catch {
    Write-WarnMsg "WebClient download failed ($($_.Exception.Message)); trying curl.exe fallback..."
    $curlCmd = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curlCmd) {
        & $curlCmd.Source -fL --retry 3 -o $installerPath $DownloadUrl
        if ($LASTEXITCODE -eq 0) { $downloaded = $true }
    }
}

if (-not $downloaded -or -not (Test-Path $installerPath) -or ((Get-Item $installerPath).Length -lt 5000000)) {
    Write-Error "Failed to download a valid RustDesk binary from $DownloadUrl"
    exit 1
}
$sizeMB = [math]::Round(((Get-Item $installerPath).Length / 1MB), 2)
Write-Step "Downloaded $sizeMB MB successfully."

# 5. Stop any existing RustDesk service & processes before installing
Write-Step "Stopping existing RustDesk processes/service if present..."
$existingSvc = Get-Service -Name "RustDesk" -ErrorAction SilentlyContinue
if ($existingSvc -and $existingSvc.Status -ne "Stopped") {
    try { Stop-Service -Name "RustDesk" -Force -ErrorAction SilentlyContinue } catch {}
    Start-Sleep -Seconds 2
}
Get-Process -Name "rustdesk" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

# 6. Install RustDesk silently as Windows Service
Write-Step "Running silent install (--silent-install)..."
$proc = Start-Process -FilePath $installerPath -ArgumentList "--silent-install" -PassThru
$waited = 0
while (-not $proc.HasExited -and $waited -lt 90) {
    Start-Sleep -Seconds 2
    $waited += 2
}

# Locate installed rustdesk.exe
$candidatePaths = @(
    "$env:ProgramFiles\RustDesk\rustdesk.exe",
    "${env:ProgramFiles(x86)}\RustDesk\rustdesk.exe"
)
$rustdeskExe = $null
for ($retry = 0; $retry -lt 10; $retry++) {
    foreach ($p in $candidatePaths) {
        if ($p -and (Test-Path $p)) {
            $rustdeskExe = $p
            break
        }
    }
    if ($rustdeskExe) { break }
    Start-Sleep -Seconds 2
}

if (-not $rustdeskExe) {
    Write-WarnMsg "Silent installer did not populate Program Files automatically; staging binary manually..."
    $fallbackDir = "$env:ProgramFiles\RustDesk"
    if ($DownloadUrl -match "x86-sciter" -and ${env:ProgramFiles(x86)}) {
        $fallbackDir = "${env:ProgramFiles(x86)}\RustDesk"
    }
    New-Item -ItemType Directory -Force -Path $fallbackDir | Out-Null
    $rustdeskExe = Join-Path $fallbackDir "rustdesk.exe"
    Copy-Item -Path $installerPath -Destination $rustdeskExe -Force
    Start-Process -FilePath $rustdeskExe -ArgumentList "--install-service" -Wait -NoNewWindow
}

Write-Step "Installed RustDesk binary: $rustdeskExe"

# Ensure Windows Service exists
$svc = Get-Service -Name "RustDesk" -ErrorAction SilentlyContinue
if (-not $svc) {
    Write-Step "Registering RustDesk Windows Service..."
    Start-Process -FilePath $rustdeskExe -ArgumentList "--install-service" -Wait -NoNewWindow
    Start-Sleep -Seconds 3
    $svc = Get-Service -Name "RustDesk" -ErrorAction SilentlyContinue
}

# 7. Stop service cleanly before writing RustDesk2.toml (prevents overwrite race)
if ($svc -and $svc.Status -ne "Stopped") {
    Stop-Service -Name "RustDesk" -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
}
Get-Process -Name "rustdesk" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

$tomlContent = @"
rendezvous_server = '${ServerIp}:21116'
nat_type = 1
serial = 0

[options]
custom-rendezvous-server = '${ServerIp}'
relay-server = '${ServerIp}'
key = '${PublicKey}'
direct-server = 'Y'
enable-audio = 'Y'
enable-clipboard = 'Y'
enable-file-copy-paste = 'Y'
verification-method = 'use-both-passwords'
av1-test = 'N'
"@

$configDirs = @(
    "C:\Windows\ServiceProfiles\LocalService\AppData\Roaming\RustDesk\config",
    (Join-Path $env:APPDATA "RustDesk\config")
)

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
foreach ($dir in $configDirs) {
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    $tomlPath = Join-Path $dir "RustDesk2.toml"
    [System.IO.File]::WriteAllText($tomlPath, $tomlContent, $utf8NoBom)
    Write-Step "Wrote configuration: $tomlPath"
}

# 8. Start RustDesk Service & set Automatic startup
Write-Step "Enabling and starting RustDesk Windows Service..."
try {
    Set-Service -Name "RustDesk" -StartupType Automatic -ErrorAction SilentlyContinue
    Start-Service -Name "RustDesk" -ErrorAction Stop
} catch {
    & sc.exe config RustDesk start= auto | Out-Null
    & sc.exe start RustDesk | Out-Null
}
Start-Sleep -Seconds 4

# 9. Set permanent unattended password
Write-Step "Configuring permanent unattended access password..."
$pwProc = Start-Process -FilePath $rustdeskExe -ArgumentList "--password", $Password -Wait -PassThru -NoNewWindow
if ($pwProc.ExitCode -ne 0) {
    Write-WarnMsg "--password returned exit code $($pwProc.ExitCode); retrying once after service warm-up..."
    Start-Sleep -Seconds 3
    Start-Process -FilePath $rustdeskExe -ArgumentList "--password", $Password -Wait -NoNewWindow
}

# 10. Open Windows Firewall for Direct LAN IP Access (TCP 21118)
if (-not $SkipFirewall) {
    Write-Step "Configuring Windows Firewall rule for Direct LAN IP (TCP 21118)..."
    & netsh.exe advfirewall firewall delete rule name="Project Nexus RustDesk Direct LAN" 2>$null | Out-Null
    & netsh.exe advfirewall firewall add rule name="Project Nexus RustDesk Direct LAN" dir=in action=allow protocol=TCP localport=21118 profile=private,domain | Out-Null
}

# 11. Fetch and display the RustDesk ID
Start-Sleep -Seconds 2
$rustdeskId = ""
for ($i = 0; $i -lt 5; $i++) {
    try {
        $rawId = (& $rustdeskExe --get-id 2>$null | Out-String).Trim()
        # Extract last numeric token (RustDesk CLI sometimes prints Windows version header lines)
        $lines = $rawId -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\d{6,12}$' }
        if ($lines) {
            $rustdeskId = ($lines | Select-Object -Last 1)
            break
        }
    } catch {}
    Start-Sleep -Seconds 2
}

$localIp = ""
try {
    $nic = Get-WmiObject Win32_NetworkAdapterConfiguration -Filter "IPEnabled=True" | Where-Object { $_.IPAddress } | Select-Object -First 1
    if ($nic) {
        $localIp = ($nic.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1)
    }
} catch {}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  PROJECT NEXUS - RUSTDESK HOST DEPLOYMENT COMPLETE" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  ID / Relay Server : $ServerIp"
Write-Host "  Direct LAN Access : ENABLED (port 21118)"
Write-Host "  Host LAN IP       : $localIp"
Write-Host "  Host RustDesk ID  : $rustdeskId"
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "NEXUS_RUSTDESK_ID=$rustdeskId"
Write-Host "NEXUS_DIRECT_IP=$localIp"
Write-Host "NEXUS_SERVER_IP=$ServerIp"
