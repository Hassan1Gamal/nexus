# Nexus Android App

Native Obsidian (`#0A0A0C`) + Blush (`#F2B8C6`) Android shell for **Project Nexus**.

- **APK:** `.\mobile\Nexus.apk`
- **Package:** `com.hassan.nexus`
- **Version:** `1.0.0` (`minSdk 24`, `targetSdk 35`)
- **Default Server URL:** `http://<YOUR_PC_LAN_IP>:3780` (editable anytime inside the app via **Server URL** dialog)

## Install on Phone

### Option A: USB (ADB)
```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r .\mobile\Nexus.apk
```

### Option B: Direct Transfer / Browser Download
1. Copy `.\mobile\Nexus.apk` to your phone (or open `http://<YOUR_PC_LAN_IP>:3780/api/android/apk` in Chrome on your phone while on the same Wi-Fi).
2. Tap `Nexus.apk` and allow **"Install unknown apps"** if prompted.

## RustDesk Android Self-Hosted Config

1. Install **RustDesk Android** directly over LAN (no GitHub required):
   - Open `http://<YOUR_PC_LAN_IP>:3780/api/android/rustdesk-apk` in your phone's browser (or just tap **Connect** inside the Nexus app — it downloads automatically over LAN!).
2. Open **RustDesk** → **Settings** → **Network** → **ID/Relay Server**:
   - **ID Server:** `<YOUR_RUSTDESK_SERVER_IP>`
   - **Relay Server:** `<YOUR_RUSTDESK_SERVER_IP>`
   - **Key:** `<YOUR_ED25519_PUBLIC_KEY>`
3. Save. When you tap **Connect** inside the Nexus app, Nexus automatically copies the unattended password (`<YOUR_UNATTENDED_PASSWORD>`) to your clipboard and opens RustDesk straight to the selected laptop.

## Switching Between LAN & Tailscale

Tap **Server URL** on the offline screen (or the phone/settings icon in the topbar inside the Android app) to switch between:
- LAN: `http://<YOUR_PC_LAN_IP>:3780`
- Tailscale: `http://<your-tailscale-ip>:3780`

The URL is saved locally in `SharedPreferences` and includes a live **Test** button.

## Rebuild From Source

```powershell
powershell -ExecutionPolicy Bypass -File .\mobile\build.ps1
```
