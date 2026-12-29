<#
.SYNOPSIS
    Project Nexus — Production Launcher & App-Window Controller.
.DESCRIPTION
    Ensures the Node.js Nexus backend is running in production mode serving client\dist on
    http://localhost:3780 (and LAN http://<host-ip>:3780 for Mobile PWA), then launches the
    native Windows 11 WebView2 desktop shell (Nexus.exe) or falls back cleanly to a zero-chrome
    Microsoft Edge --app window.
.PARAMETER EdgeApp
    Force launching in Microsoft Edge --app window mode instead of Nexus.exe.
.PARAMETER ServerOnly
    Start/verify the production backend and print Local + LAN URLs without opening a desktop window.
.PARAMETER Stop
    Cleanly stop any running Nexus desktop shell and Nexus backend process on port 3780.
.PARAMETER RebuildDesktop
    Recompile Nexus.exe from source before launching.
#>
[CmdletBinding()]
param(
    [switch]$EdgeApp,
    [switch]$ServerOnly,
    [switch]$Stop,
    [switch]$RebuildDesktop,
    [int]$Port = 3780
)

$ErrorActionPreference = 'Stop'
$NexusRoot = $PSScriptRoot
$ServerDir = Join-Path $NexusRoot 'server'
$ClientDist = Join-Path $NexusRoot 'client\dist'
$DesktopExe = Join-Path $NexusRoot 'desktop\NexusApp\bin\Nexus.exe'
$BuildScript = Join-Path $NexusRoot 'desktop\NexusApp\build.ps1'
$LocalUrl = "http://localhost:$Port"

function Get-LanIp {
    try {
        $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object {
                $_.IPAddress -match '^(192\.168\.|10\.)' -and
                $_.InterfaceAlias -notmatch 'vEthernet|WSL|Tailscale|Loopback|Virtual'
            } |
            Sort-Object InterfaceMetric |
            Select-Object -First 1 -ExpandProperty IPAddress
        if ($ip) { return $ip }
    } catch {}
    return '127.0.0.1'
}

function Test-NexusBackend {
    param([int]$TargetPort)
    try {
        # Probe 127.0.0.1 directly (backend binds IPv4 0.0.0.0; avoids 2s IPv6 [::1] fallback delay)
        $req1 = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$TargetPort/api/health")
        $req1.Proxy = $null
        $req1.Timeout = 1500
        $resp1 = $req1.GetResponse()
        $ok1 = ([int]$resp1.StatusCode -eq 200)
        $resp1.Close()
        if (!$ok1) { return $false }

        $req2 = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$TargetPort/api/fleet")
        $req2.Proxy = $null
        $req2.Timeout = 4000
        $resp2 = $req2.GetResponse()
        $ok2 = ([int]$resp2.StatusCode -eq 200)
        $resp2.Close()
        return $ok2
    } catch {
        return $false
    }
}

function Stop-NexusProcesses {
    param([int]$TargetPort)
    Get-Process -Name 'Nexus' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess -gt 0) {
            Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
        }
    }
}

if ($Stop) {
    Stop-NexusProcesses -TargetPort $Port
    Write-Host "Project Nexus stopped (port $Port cleared)." -ForegroundColor Cyan
    exit 0
}

if ($RebuildDesktop) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $BuildScript
}

$LanIp = Get-LanIp
$LanUrl = "http://${LanIp}:$Port"

# Ensure backend is running in production mode if ServerOnly or EdgeApp (Nexus.exe also auto-starts it!)
function Start-NexusBackendProduction {
    if (Test-NexusBackend -TargetPort $Port) {
        return $true
    }

    if (!(Test-Path $ServerDir)) {
        throw "Backend directory not found: $ServerDir"
    }

    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    $nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }

    $distEntry = Join-Path $ServerDir 'dist\index.js'
    $tsxCli = Join-Path $ServerDir 'node_modules\tsx\dist\cli.mjs'
    $tsEntry = Join-Path $ServerDir 'src\index.ts'

    if (Test-Path $distEntry) {
        $procArgs = "`"$distEntry`""
    } elseif ((Test-Path $tsxCli) -and (Test-Path $tsEntry)) {
        $procArgs = "`"$tsxCli`" `"$tsEntry`""
    } else {
        throw "No built backend entry found at $distEntry. Run 'npm run build' in $ServerDir first."
    }

    $logDir = Join-Path $env:LOCALAPPDATA 'ProjectNexus\logs'
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $outLog = Join-Path $logDir 'server-stdout.log'
    $errLog = Join-Path $logDir 'server-stderr.log'

    $prevNodeEnv = $env:NODE_ENV
    $prevPort = $env:NEXUS_PORT
    try {
        $env:NODE_ENV = 'production'
        $env:NEXUS_PORT = "$Port"
        # Redirect to log files so child node.exe never inherits caller stdout/stderr pipes or pops a console
        Start-Process -FilePath $nodeExe -ArgumentList $procArgs -WorkingDirectory $ServerDir -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog | Out-Null
    } finally {
        $env:NODE_ENV = $prevNodeEnv
        $env:NEXUS_PORT = $prevPort
    }

    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 300
        if (Test-NexusBackend -TargetPort $Port) {
            return $true
        }
    }
    return $false
}

$backendReady = Start-NexusBackendProduction
if (!$backendReady) {
    Write-Warning "Nexus backend did not respond on $LocalUrl/api/fleet within timeout."
}

$distStatus = if (Test-Path (Join-Path $ClientDist 'index.html')) { 'serving client\dist (production)' } else { 'client\dist not built yet' }
Write-Host ""
Write-Host "  PROJECT NEXUS · PRODUCTION ENGINE" -ForegroundColor White
Write-Host "  Desktop URL : $LocalUrl" -ForegroundColor Cyan
Write-Host "  Mobile LAN  : $LanUrl" -ForegroundColor Green
Write-Host "  Frontend    : $distStatus" -ForegroundColor DarkGray
Write-Host ""

if ($ServerOnly) {
    exit 0
}

# Prefer native Windows 11 WebView2 Desktop Shell (Nexus.exe)
if (!$EdgeApp -and (Test-Path $DesktopExe)) {
    Start-Process -FilePath $DesktopExe -WorkingDirectory $NexusRoot
    exit 0
}

# Fallback: Ultra-clean zero-chrome Microsoft Edge App Window
$edgePaths = @(
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
)
$edgeExe = $edgePaths | Where-Object { Test-Path $_ } | Select-Object -First 1
if (!$edgeExe) {
    throw "Neither Nexus.exe nor Microsoft Edge was found."
}

$edgeProfile = Join-Path $env:LOCALAPPDATA 'ProjectNexus\EdgeAppProfile'
New-Item -ItemType Directory -Force -Path $edgeProfile | Out-Null

Start-Process -FilePath $edgeExe -ArgumentList @(
    "--app=$LocalUrl",
    "--user-data-dir=`"$edgeProfile`"",
    '--window-size=1380,860',
    '--class=ProjectNexus',
    '--force-dark-mode'
)
