# Server Lab (`YOUR_SERVER_IP`) — Headless Architecture & Optional On-Demand GUI

## Why Server Lab Stays Headless (`multi-user.target`)
- **Hardware:** AMD E2-2000 APU (2 cores, thermally capped at **875 MHz**), 3.4 GiB RAM, 82% disk usage.
- **Active Production Workloads:** `emby`, `mediamtx`, `motioneye`, `big-bear-ntfy-app-1`, `telegram-bot`, `klue-server`, `campulse_media_server.py`, plus the newly deployed RustDesk rendezvous/relay server (`hbbs` + `hbbr`, ~2.3 MiB RAM combined).
- **Rule:** Do **NOT** install GNOME, KDE, XFCE, or a display manager (`gdm`/`lightdm`) on `YOUR_SERVER_IP`. A full desktop environment would consume 400–900 MB RAM and cause thermal/CPU throttling.
- **Recommended Management Mode:** SSH Live Terminal + Docker Manager + SFTP File Beam + Web Services (`Emby :8096`, `MotionEye :8765`, `ntfy :7200`, `qBittorrent :9085`) directly through Project Nexus.

## Optional On-Demand Lightweight Headless X11 Session (Only If Ever Needed)
If you ever need a temporary graphical window on `YOUR_SERVER_IP`, run an ephemeral virtual framebuffer (`Xvfb`) + `openbox` without touching `multi-user.target`:

```bash
# One-time minimal packages (~25 MB, zero desktop bloat, does NOT enable graphical boot):
sudo apt-get update && sudo apt-get install -y --no-install-recommends xvfb openbox xterm

# Optional RustDesk Sciter host client (only if you ever want GUI remote to Server Lab):
# https://github.com/rustdesk/rustdesk/releases/download/1.5.5/rustdesk-1.5.5-x86_64-sciter.deb

# Launch on-demand virtual display (stop with Ctrl+C when done):
nice -n 19 ionice -c3 Xvfb :99 -screen 0 1280x720x16 &
DISPLAY=:99 nice -n 19 openbox &
```

When finished, terminate `openbox` and `Xvfb` so Server Lab returns to zero GUI overhead.
