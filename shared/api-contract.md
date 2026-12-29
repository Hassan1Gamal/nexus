# Project Nexus — Shared Backend API & WebSocket Contract

- **Base URL (Local / Native App):** `http://localhost:3780`
- **Base URL (LAN / Mobile PWA):** `http://<host-lan-ip>:3780` (binds `0.0.0.0`, configurable via `NEXUS_PORT`)
- **Static Frontend:** Server serves `d:\projects\nexus\client\dist` automatically when present (with SPA fallback for non-`/api` and non-`/ws` routes).
- **Shared TypeScript Types:** `d:\projects\nexus\shared\types.ts`
- **Device Registry:** `d:\projects\nexus\shared\devices.json`

---

## 1. Health & Fleet

### `GET /api/health`
Returns server status and LAN URLs.
```json
{
  "ok": true,
  "service": "nexus",
  "version": "1.0.0",
  "port": 3780,
  "lanUrls": ["http://192.168.1.10:3780"],
  "uptimeSec": 42
}
```

### `GET /api/fleet`
Runs a fast parallel TCP port 22 probe (800ms timeout) across all 4 laptops and returns live online status, latency, cached telemetry, and RustDesk status.
```json
{
  "timestamp": "2026-12-29T08:00:00.000Z",
  "lanUrls": ["http://192.168.1.10:3780"],
  "onlineCount": 1,
  "totalCount": 4,
  "rustdesk": {
    "configured": true,
    "serverIp": "192.168.1.20",
    "tailscaleIp": "100.64.0.1",
    "hasPublicKey": true,
    "localClientFound": true,
    "localRustDeskPath": "d:\\projects\\nexus\\bin\\rustdesk\\rustdesk.exe"
  },
  "devices": [
    {
      "id": "server-lab",
      "name": "Server Lab",
      "chassis": "samsung",
      "role": "Samsung Home Server",
      "os": "ubuntu",
      "ip": "192.168.1.20",
      "tailscaleIp": "100.64.0.1",
      "sshUser": "user",
      "sshPort": 22,
      "specs": "AMD E2-2000 · 3.4 GB RAM · Ubuntu",
      "defaultDropDir": "/DATA/Media",
      "mediaDirs": ["/DATA/Media", "/DATA"],
      "webServices": [
        { "name": "Emby", "url": "http://192.168.1.20:8096" }
      ],
      "protectNotes": "Thermally capped 875MHz; always nice -n 19 ionice -c3",
      "rustdeskId": "",
      "macAddress": "",
      "online": true,
      "latencyMs": 3,
      "lastSeen": "2026-12-29T08:00:00.000Z",
      "telemetry": null
    }
  ]
}
```

### `PATCH /api/devices/:id`
Persists editable device fields to `shared/devices.json`.
- **Body (any subset):**
  ```json
  {
    "rustdeskId": "123456789",
    "macAddress": "AA:BB:CC:DD:EE:FF",
    "defaultDropDir": "D:/Movies",
    "mediaDirs": ["D:/Movies", "E:/Anime"],
    "ip": "192.168.1.21",
    "sshUser": "user",
    "sshPort": 22
  }
  ```
- **Response `200`:** `{ "ok": true, "device": FleetDevice }`

---

## 2. Live Telemetry

### `GET /api/devices/:id/telemetry`
Collects live SSH telemetry on demand. Never crashes on offline devices — returns `200` with `online: false` and `error` message when unreachable.
```json
{
  "deviceId": "server-lab",
  "online": true,
  "collectedAt": "2026-12-29T08:00:00.000Z",
  "os": "ubuntu",
  "cpuPercent": 14.2,
  "cpuFreqMHz": 875,
  "cpuGovernor": "ondemand",
  "cpuTempC": 58.5,
  "gpuTempC": 59.0,
  "hddTempC": 37.0,
  "ramUsedMB": 1240,
  "ramTotalMB": 3480,
  "ramPercent": 35.6,
  "diskMount": "/DATA",
  "diskUsedGB": 353.0,
  "diskTotalGB": 457.0,
  "diskPercent": 82,
  "uptimeSec": 720000,
  "uptimeHuman": "8d 8h 0m",
  "loadAvg": [0.35, 0.28, 0.22],
  "containers": [
    { "name": "emby", "status": "Up 8 days", "state": "running", "image": "linuxserver/emby:4.9.5", "protected": false }
  ],
  "services": [
    { "name": "smbd", "status": "active", "active": true },
    { "name": "docker", "status": "active", "active": true },
    { "name": "ssh", "status": "active", "active": true },
    { "name": "casaos", "status": "active", "active": true }
  ],
  "activeMedia": null
}
```
*(For `linux-mint` / `win8`, `activeMedia` is `{ mpvRunning: boolean, watchTrackerUp: boolean, details?: string }`.)*

---

## 3. Remote Control, Wake-on-LAN, Power, Toast

### `POST /api/devices/:id/connect`
Launches native `rustdesk.exe` on the host PC.
- **Body:** `{ "mode": "control" | "files", "pip": false, "targetOverride": "" }`
- **Response `200`:** `{ "ok": true, "launched": true, "mode": "control", "pip": false, "target": "192.168.1.21", "pid": 12345 }`
- **Response `400/503`:** `{ "ok": false, "error": "...", "hint": "..." }`

### `POST /api/devices/:id/wake`
Sends UDP Wake-on-LAN magic packets (auto-learns MAC from host `arp -a` if not saved yet).
- **Body (optional):** `{ "macAddress": "AA:BB:CC:DD:EE:FF" }`
- **Response `200`:** `{ "ok": true, "deviceId": "...", "macAddress": "AA:BB:CC:DD:EE:FF", "packetsSent": 3, "broadcastTargets": ["255.255.255.255", "192.168.1.255"] }`

### `POST /api/devices/:id/power`
- **System action body:** `{ "action": "lock" | "sleep" | "restart" }`
- **Docker action body (`server-lab`):** `{ "action": "docker", "container": "emby", "dockerAction": "start" | "stop" | "restart" }`
- **Response `200`:** `{ "ok": true, "action": "...", "output": "..." }`

### `POST /api/devices/:id/toast`
Sends an on-screen notification to the laptop (Windows `msg *` + balloon, Linux `notify-send`, Server `ntfy` + `wall`).
- **Body:** `{ "title": "Nexus", "message": "Dinner is ready!" }`
- **Response `200`:** `{ "ok": true, "delivered": true, "method": "ntfy+wall" }`

---

## 4. Processes

### `GET /api/devices/:id/processes`
Lists top 25 processes by CPU/RAM with `protected` flags.
- **Response `200`:** `{ "deviceId": "...", "online": true, "processes": ProcessInfo[] }`

### `POST /api/devices/:id/processes/kill`
Kills a non-protected process. Protected processes (`sawtak-bridge`, `sshd`, `dockerd`, `System`, `csrss`, `hbbs`, `hbbr`, etc.) return **`403 Forbidden`**.
- **Body:** `{ "pid": 4321, "name": "vlc" }`
- **Response `200`:** `{ "ok": true, "killed": { "pid": 4321, "name": "vlc" } }`

---

## 5. High-Speed Streaming File Beam (SFTP, 0 RAM Buffering)

### `GET /api/devices/:id/files?path=<dir>`
Lists directory entries via SFTP. Defaults to `device.defaultDropDir`.
- **Response `200`:** `DirectoryListingResponse`

### `POST /api/devices/:id/files/upload?dir=<dir>&transferId=<optional>`
Streams multipart file upload (`multipart/form-data`, field name `file`) directly to SFTP `createWriteStream` with **zero RAM buffering**. Emits live `transfer:progress` / `transfer:complete` WebSocket events on `/ws/events`.
- **Response `200`:**
  ```json
  {
    "ok": true,
    "transferId": "tr_abc123",
    "files": [
      {
        "fileName": "Dune.mkv",
        "remotePath": "/DATA/Media/Dune.mkv",
        "sizeBytes": 4294967296,
        "durationMs": 42000,
        "avgSpeedMBps": 97.5
      }
    ]
  }
  ```

### `GET /api/devices/:id/files/download?path=<remotePath>`
Streams remote file directly to HTTP response as attachment.

### `DELETE /api/devices/:id/files?path=<remotePath>`
Deletes a file safely. Protected paths (`/`, `C:/Windows`, `Sawtak AI`, `/DATA/AppData`, etc.) return **`403 Forbidden`**.
- **Response `200`:** `{ "ok": true, "deletedPath": "..." }`

---

## 6. Arabic Subtitle Doctor

### `POST /api/subtitles/fix`
Accepts either:
- `multipart/form-data`: `file` (`.srt`), `offsetMs` (int, default `0`), `pushDeviceId` (optional), `pushDir` (optional), `outputFileName` (optional)
- `application/json`: `{ "content"?: string, "base64"?: string, "deviceId"?: string, "remotePath"?: string, "offsetMs"?: number, "pushDeviceId"?: string, "pushDir"?: string, "outputFileName"?: string, "overwriteRemote"?: boolean }`

Repairs Windows-1256 / ISO-8859-6 / UTF-16 / Latin-1 double-encoded mojibake (`Ù…Ø±Ø­Ø¨Ø§` -> `مرحبا`) to **UTF-8 with BOM**, shifts all SRT timestamps by `offsetMs`, returns before/after preview of the first 5 cues, and optionally uploads the fixed `.srt` via SFTP.
- **Response `200`:** `SubtitleFixResponse`

---

## 7. 1-Click Fleet Deploy & Installer Downloads

### `POST /api/devices/:id/deploy-rustdesk`
Uploads & runs the matching `infra/deploy/` script over SSH, streaming live logs to `/ws/events` (`deploy:log`, `deploy:done`), and saves any discovered RustDesk ID.
- **Response `200`:** `{ "ok": true, "deployId": "...", "rustdeskId": "...", "logs": string[] }`

### `GET /api/devices/:id/installer`
Downloads the ready-to-run per-device setup script from `infra/deploy/` (e.g., `deploy-win-host.ps1`, `deploy-win-host.ps1`, `deploy-linux-host.sh`).

---

## 8. WebSockets

### `WS /ws/events`
Real-time event stream (JSON frames):
- `{ "type": "fleet:update", "data": FleetResponse }`
- `{ "type": "transfer:progress", "data": TransferProgressEvent }`
- `{ "type": "transfer:complete", "data": { "transferId", "deviceId", "fileName", "remotePath", "sizeBytes", "durationMs", "avgSpeedMBps" } }`
- `{ "type": "transfer:error", "data": { "transferId", "deviceId", "fileName", "error" } }`
- `{ "type": "deploy:log", "data": { "deployId", "deviceId", "stream": "stdout"|"stderr"|"system", "line", "timestamp" } }`
- `{ "type": "deploy:done", "data": { "deployId", "deviceId", "ok", "rustdeskId"?, "error"? } }`

### `WS /ws/terminal/:id`
Interactive SSH PTY shell for `xterm.js`.
- **Client -> Server (JSON):**
  - `{ "type": "input", "data": "ls -la\r" }`
  - `{ "type": "resize", "cols": 120, "rows": 32 }`
- **Server -> Client (JSON):**
  - `{ "type": "connected", "deviceId": "server-lab", "host": "192.168.1.20" }`
  - `{ "type": "output", "data": "..." }`
  - `{ "type": "error", "message": "..." }`
  - `{ "type": "closed", "code": 0 }`
