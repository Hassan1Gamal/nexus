$ErrorActionPreference = "Stop"

$Root = "d:\projects\nexus\mobile"
$BuildDir = Join-Path $Root "build"
$JavaHome = "C:\Program Files\Eclipse Adoptium\jdk-17.0.20.101-hotspot\bin"
$SdkRoot = "$env:LOCALAPPDATA\Android\Sdk"
$BuildTools = Join-Path $SdkRoot "build-tools\35.0.0"
$AndroidJar = Join-Path $SdkRoot "platforms\android-35\android.jar"

$Javac = Join-Path $JavaHome "javac.exe"
$Keytool = Join-Path $JavaHome "keytool.exe"
$Aapt2 = Join-Path $BuildTools "aapt2.exe"
$D8 = Join-Path $BuildTools "d8.bat"
$Zipalign = Join-Path $BuildTools "zipalign.exe"
$Apksigner = Join-Path $BuildTools "apksigner.bat"

$KeystoreDir = Join-Path $Root "keystore"
$KeystorePath = Join-Path $KeystoreDir "nexus.jks"
$KeyAlias = "nexus"
$StorePass = "NexusKeystore2026!"

# 1. Clean build directory
if (Test-Path $BuildDir) { Remove-Item -Recurse -Force $BuildDir }
New-Item -ItemType Directory -Force -Path "$BuildDir\compiled_res", "$BuildDir\gen", "$BuildDir\classes", "$BuildDir\dex" | Out-Null

# 2. Generate launcher icons
python (Join-Path $Root "generate_icons.py")
if ($LASTEXITCODE -ne 0) { throw "Icon generation failed" }

# 3. Ensure keystore exists
if (-not (Test-Path $KeystorePath)) {
    New-Item -ItemType Directory -Force -Path $KeystoreDir | Out-Null
    & $Keytool -genkeypair -v -keystore $KeystorePath -alias $KeyAlias `
        -keyalg RSA -keysize 2048 -validity 10000 `
        -storepass $StorePass -keypass $StorePass `
        -dname "CN=Nexus, OU=Mobile, O=Nexus, L=City, S=State, C=US"
    if ($LASTEXITCODE -ne 0) { throw "Keytool failed" }
}

# 4. Compile resources with aapt2
& $Aapt2 compile --dir (Join-Path $Root "res") -o "$BuildDir\compiled_res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

# 5. Link resources & generate R.java + unsigned base APK
& $Aapt2 link -I $AndroidJar `
    --manifest (Join-Path $Root "AndroidManifest.xml") `
    --java "$BuildDir\gen" `
    -o "$BuildDir\base.apk" `
    "$BuildDir\compiled_res.zip" `
    --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 6. Compile Java sources (R.java + MainActivity.java)
$JavaFiles = @(
    Get-ChildItem -Path "$BuildDir\gen" -Recurse -Filter "*.java" | Select-Object -ExpandProperty FullName
    Get-ChildItem -Path (Join-Path $Root "src") -Recurse -Filter "*.java" | Select-Object -ExpandProperty FullName
)
$LambdaStubs = Join-Path $BuildTools "core-lambda-stubs.jar"
$BootCp = if (Test-Path $LambdaStubs) { "$AndroidJar;$LambdaStubs" } else { $AndroidJar }
& $Javac -source 1.8 -target 1.8 -encoding UTF-8 -bootclasspath $BootCp -classpath $AndroidJar -d "$BuildDir\classes" $JavaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 7. Convert bytecode to DEX using d8
$ClassFiles = Get-ChildItem -Path "$BuildDir\classes" -Recurse -Filter "*.class" | Select-Object -ExpandProperty FullName
$env:PATH = "$JavaHome;$env:PATH"
& $D8 --lib $AndroidJar --min-api 24 --output "$BuildDir\dex" $ClassFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 8. Add classes.dex into base.apk
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$BuildDir\base.apk", [System.IO.Compression.ZipArchiveMode]::Update)
$existingDex = $zip.GetEntry("classes.dex")
if ($existingDex) { $existingDex.Delete() }
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$BuildDir\dex\classes.dex", "classes.dex", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
$zip.Dispose()

# 9. Zipalign
& $Zipalign -f -p 4 "$BuildDir\base.apk" "$BuildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# 10. Sign APK
$FinalApk = Join-Path $Root "Nexus.apk"
& $Apksigner sign --ks $KeystorePath --ks-key-alias $KeyAlias `
    --ks-pass "pass:$StorePass" --key-pass "pass:$StorePass" `
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true `
    --out $FinalApk "$BuildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

Write-Output "=== BUILD SUCCESS ==="
Get-Item $FinalApk | Select-Object FullName, Length, LastWriteTime
