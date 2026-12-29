# Project Nexus — Lightweight Multi-Device Remote Control Hub

Ultra-lightweight **Obsidian Matte** command center for controlling and managing a personal fleet of Windows & Linux laptops from **Web**, **Windows Desktop**, and **Android** — powered by self-hosted **RustDesk** (`hbbs`/`hbbr`), direct LAN streaming, SFTP file transfers, and cross-platform on-screen notes.

> **Privacy Note:** This repository contains source code only. All personal IPs, MAC addresses, RustDesk keys, unattended passwords, owner photos, and signing keystores are excluded. Copy the `*.example.json` templates to configure your own fleet.

---

## Components

### 1. Web Dashboard (`client/` + `server/`)
- **Fleet Overview:** Zero-scroll 2×2 grid on desktop (plus a featured host row on mobile) showing live online/offline status, OS, CPU/RAM/disk telemetry, and faded optional owner portraits.
- **One-Click Remote Control:** Launches self-hosted **RustDesk** in safe maximized mode with tuned low-CPU profiles for older/weak laptops (e.g., VP8 + capped FPS + audio enabled).
- **Streaming File Transfer (File Beam):** Zero-RAM streaming SFTP upload/download/browse with protected-path safety guards.
- **Activity & Power Controls:** View running processes, safely end tasks, send **Wake-on-LAN** magic packets, sleep/reboot/shutdown, or open a slide-over **xterm.js SSH terminal**.
- **Send Note (Cross-Platform Overlay):** Broadcast customizable, bold, RTL-aware (Arabic & English) on-screen popup notes to any Windows (Win 7 / 8.1 / 10 / 11) or Linux laptop:
  - Size presets (`S`, `M`, `L`, `XL`, `Full`), font size slider (`18px–72px`), bold toggle, 5 color themes, duration (`5s–30s` or `Stay`).
  - Uses **WinForms** (`schtasks /IT` for Session 0 bypass on remote Win 7/8.1) and **GTK3 + Pango/HarfBuzz** on Linux for crisp RTL Arabic shaping.

### 2. Android Mobile App (`mobile/`)
- Native lightweight **Android WebView wrapper** (`minSdk 24`, `targetSdk 35`) with Obsidian + Blush edge-to-edge theming.
- Connects to your Nexus backend over LAN or Tailscale (editable inside the app with a live **Test** button).
- Built-in **JS-to-Android bridge** (`window.NexusAndroid`):
  - One-tap **Connect** opens RustDesk straight to the chosen laptop and copies the unattended password to the clipboard.
  - Falls back to downloading RustDesk APK directly from your local Nexus server (`/api/android/rustdesk-apk`) instead of external links.
  - Native file picker (`onShowFileChooser`), `DownloadManager` integration, haptic feedback, and quick-copy server settings.

### 3. Windows Desktop App (`desktop/`)
- Native **WinForms + Edge WebView2** shell (~35–55 MB RAM, zero Electron bloat) with dark DWM titlebar and system tray integration.
- **Global escape & PiP hotkeys** (work even if a remote desktop session freezes):
  - `Ctrl+Shift+P` — Toggle Always-on-Top / PiP corner mode.
  - `Ctrl+Shift+F` — Exit / toggle remote RustDesk fullscreen safely.
  - `Ctrl+Shift+X` — Emergency close active remote session.

---

## Project Structure

```text
nexus/
├── client/          # React + Vite + Tailwind web dashboard (desktop & mobile responsive)
├── server/          # Node.js + TypeScript API, SFTP streaming, WOL, SSH WS, Send Note
├── desktop/         # Native Windows C# WinForms + Edge WebView2 shell
├── mobile/          # Native Android APK wrapper source (Java + build.ps1)
├── shared/          # Shared TS types, API contract & devices.example.json
├── infra/           # Self-hosted RustDesk Docker Compose & generic deploy templates
├── Launch-Nexus.ps1 # Windows launcher & lifecycle controller
└── Launch-Nexus.vbs # Silent Windows launcher
```

---

## Quick Setup

1. **Configure your fleet:**
   ```bash
   cp shared/devices.example.json shared/devices.json
   cp infra/rustdesk-config.example.json infra/rustdesk-config.json
   ```
   Fill in your own device IPs, SSH users, RustDesk IDs, server IP, Ed25519 public key, and unattended password.

2. **Deploy self-hosted RustDesk server (`hbbs`/`hbbr`):**
   ```bash
   cd infra/server-rustdesk
   SERVER_IP=YOUR_SERVER_IP docker compose up -d
   ```

3. **Build & run the Web Dashboard + Backend:**
   ```bash
   cd client && npm install && npm run build
   cd ../server && npm install && npm run build
   node dist/index.js
   ```
   Open `http://localhost:3780` (desktop) or `http://<YOUR_PC_IP>:3780` (phone on same Wi-Fi).

4. **Optional — Build Native Apps:**
   - **Windows (`Nexus.exe`):** `powershell -ExecutionPolicy Bypass -File desktop\NexusApp\build.ps1`
   - **Android (`Nexus.apk`):** `powershell -ExecutionPolicy Bypass -File mobile\build.ps1` (requires Android SDK; generates a local signing keystore excluded from Git).

---

## Tech Stack
- **Frontend:** React, TypeScript, Vite, Tailwind CSS, xterm.js
- **Backend:** Node.js, TypeScript, Express, WebSocket (`ws`), `ssh2`, `busboy`
- **Desktop:** C# WinForms, Microsoft Edge WebView2, Win32/DWM APIs
- **Mobile:** Native Android Java WebView shell + `aapt2` / `d8` / `apksigner` build script
- **Remote Engine:** Self-hosted RustDesk (`hbbs` / `hbbr`) via Docker Compose
