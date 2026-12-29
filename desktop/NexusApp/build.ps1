<#
.SYNOPSIS
    Builds Project Nexus Native Windows Desktop Shell (Nexus.exe) using Windows .NET 4.x x64 csc.exe
    and embedded Microsoft Edge WebView2 (no .NET SDK required; falls back to dotnet build if SDK is present).
#>
param(
    [switch]$Clean
)

$ErrorActionPreference = 'Stop'
$appDir = $PSScriptRoot
$desktopDir = Split-Path -Parent $appDir
$outDir = Join-Path $appDir 'bin'
$pkgDir = Join-Path $appDir 'packages\webview2'
$iconPath = Join-Path $desktopDir 'assets\nexus.ico'
$genIconScript = Join-Path $desktopDir 'scripts\Generate-Icon.ps1'

if ($Clean -and (Test-Path $outDir)) {
    Remove-Item -Recurse -Force $outDir
}

# 1. Ensure Obsidian Matte .ico exists
if (!(Test-Path $iconPath)) {
    Write-Host '[1/4] Generating Obsidian Matte nexus.ico...'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $genIconScript -OutPath $iconPath
    if ($LASTEXITCODE -ne 0 -or !(Test-Path $iconPath)) {
        throw "Icon generation failed."
    }
}

# 2. Ensure WebView2 binaries are present
$wvCore = Join-Path $pkgDir 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$wvWinForms = Join-Path $pkgDir 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$wvLoader = Join-Path $pkgDir 'runtimes\win-x64\native\WebView2Loader.dll'

if (!(Test-Path $wvCore) -or !(Test-Path $wvWinForms) -or !(Test-Path $wvLoader)) {
    Write-Host '[2/4] Downloading Microsoft.Web.WebView2 NuGet package...'
    $ProgressPreference = 'SilentlyContinue'
    $nupkgDir = Join-Path $appDir 'packages'
    New-Item -ItemType Directory -Force -Path $nupkgDir | Out-Null
    $nupkg = Join-Path $nupkgDir 'Microsoft.Web.WebView2.nupkg'
    Invoke-WebRequest -Uri 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4443.33/microsoft.web.webview2.1.0.4443.33.nupkg' -OutFile $nupkg
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
    [System.IO.Compression.ZipFile]::ExtractToDirectory($nupkg, $pkgDir)
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null

# 3. Compile native x64 Nexus.exe via Windows built-in csc.exe
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path $csc)) {
    throw "C# compiler not found at $csc"
}

$exeOut = Join-Path $outDir 'Nexus.exe'
$sources = @(
    (Join-Path $appDir 'Program.cs'),
    (Join-Path $appDir 'NativeMethods.cs'),
    (Join-Path $appDir 'DarkMenuRenderer.cs'),
    (Join-Path $appDir 'RustDeskController.cs'),
    (Join-Path $appDir 'BackendManager.cs'),
    (Join-Path $appDir 'MainForm.cs')
)

Write-Host "[3/4] Compiling $exeOut (x64, winexe, WebView2)..."
$cscArgs = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    "/out:$exeOut",
    "/win32icon:$iconPath",
    "/win32manifest:$(Join-Path $appDir 'app.manifest')",
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Net.Http.dll',
    "/r:$wvCore",
    "/r:$wvWinForms"
) + $sources

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

# 4. Stage WebView2 runtime DLLs & HighDPI app.config next to Nexus.exe
Write-Host '[4/4] Staging WebView2 runtime dependencies...'
Copy-Item -Force $wvCore $outDir
Copy-Item -Force $wvWinForms $outDir
Copy-Item -Force $wvLoader $outDir
Copy-Item -Force (Join-Path $appDir 'Nexus.exe.config') (Join-Path $outDir 'Nexus.exe.config')

$exeInfo = Get-Item $exeOut
Write-Host "BUILD SUCCESS: $($exeInfo.FullName) ($($exeInfo.Length) bytes)"
