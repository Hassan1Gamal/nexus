import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadRustDeskConfig, resolveLocalRustDeskPath } from '../config';
import { DeviceConfig } from '../types';

export interface ConnectOptions {
  mode: 'control' | 'files';
  pip: boolean;
  targetOverride?: string;
  directIp?: boolean;
  dryRun?: boolean;
}

export interface ConnectResult {
  ok: boolean;
  launched: boolean;
  dryRun?: boolean;
  mode: 'control' | 'files';
  pip: boolean;
  fullscreen: boolean;
  clipboardSyncEnabled: boolean;
  performanceProfile: 'low-cpu-vp8-15fps' | 'low-cpu-vp8-24fps' | 'balanced';
  target: string;
  directLanTarget: string;
  unattendedPasswordApplied: boolean;
  executable: string;
  args: string[];
  pid?: number;
}

function getRustDeskConfigDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'RustDesk', 'config');
  }
  return path.join(os.homedir(), '.config', 'rustdesk');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Surgically sets a key=value inside a specific TOML section (or top-level when section === null),
 * preserving all other sections, comments, and multi-line arrays (such as encrypted peer password).
 */
function upsertTomlKey(content: string, section: string | null, key: string, valueLiteral: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.length > 0 ? content.split(/\r?\n/) : [];
  const keyRegex = new RegExp(`^\\s*${escapeRegExp(key)}\\s*=`);
  const sectionHeaderRegex = /^\s*\[([^\]]+)\]\s*$/;

  if (section === null) {
    // Top-level: scan until the first [section] header
    let firstSectionIdx = lines.findIndex((l) => sectionHeaderRegex.test(l));
    if (firstSectionIdx === -1) firstSectionIdx = lines.length;

    for (let i = 0; i < firstSectionIdx; i++) {
      if (keyRegex.test(lines[i])) {
        lines[i] = `${key} = ${valueLiteral}`;
        return lines.join(eol);
      }
    }

    // Insert right before the first section (keeping a blank line before the section if present)
    let insertAt = firstSectionIdx;
    while (insertAt > 0 && lines[insertAt - 1].trim() === '') {
      insertAt--;
    }
    lines.splice(insertAt, 0, `${key} = ${valueLiteral}`);
    return lines.join(eol);
  }

  // Named [section]
  let secStart = -1;
  let secEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(sectionHeaderRegex);
    if (m) {
      if (secStart === -1) {
        if (m[1].trim() === section) {
          secStart = i;
        }
      } else {
        secEnd = i;
        break;
      }
    }
  }

  if (secStart === -1) {
    // Append new section at the end
    if (lines.length > 0 && lines[lines.length - 1].trim() !== '') {
      lines.push('');
    }
    lines.push(`[${section}]`);
    lines.push(`${key} = ${valueLiteral}`);
    return lines.join(eol);
  }

  for (let i = secStart + 1; i < secEnd; i++) {
    if (keyRegex.test(lines[i])) {
      lines[i] = `${key} = ${valueLiteral}`;
      return lines.join(eol);
    }
  }

  // Insert at end of this section (before trailing blank lines)
  let insertAt = secEnd;
  while (insertAt > secStart + 1 && lines[insertAt - 1].trim() === '') {
    insertAt--;
  }
  lines.splice(insertAt, 0, `${key} = ${valueLiteral}`);
  return lines.join(eol);
}

function formatDartDouble(v: unknown, fallback: number): string {
  const n = Number(v);
  const safe = Number.isFinite(n) ? n : fallback;
  return Number.isInteger(safe) ? `${safe}.0` : String(safe);
}

function updateWmRemoteDesktopJson(content: string, mode: 'maximized' | 'fullscreen' | 'windowed'): string {
  const existingMatch = content.match(/^\s*wm_RemoteDesktop\s*=\s*'([^']*)'/m);
  let width: unknown = 1230.0;
  let height: unknown = 768.0;
  let offsetWidth: unknown = 120.0;
  let offsetHeight: unknown = 80.0;

  if (existingMatch && existingMatch[1]) {
    try {
      const parsed = JSON.parse(existingMatch[1]) as Record<string, unknown>;
      if (parsed.width !== undefined) width = parsed.width;
      if (parsed.height !== undefined) height = parsed.height;
      if (parsed.offsetWidth !== undefined) offsetWidth = parsed.offsetWidth;
      if (parsed.offsetHeight !== undefined) offsetHeight = parsed.offsetHeight;
    } catch {
      // Use clean default geometry
    }
  }

  const isMaximized = mode === 'maximized';
  const isFullscreen = mode === 'fullscreen';
  // IMPORTANT: RustDesk's Flutter/Dart JSON parser expects strict doubles (e.g. 1230.0, NOT integer 1230).
  const wmJson = `{"width":${formatDartDouble(width, 1230)},"height":${formatDartDouble(height, 768)},"offsetWidth":${formatDartDouble(offsetWidth, 120)},"offsetHeight":${formatDartDouble(offsetHeight, 80)},"isMaximized":${isMaximized},"isFullscreen":${isFullscreen}}`;
  return upsertTomlKey(content, 'ui_flutter', 'wm_RemoteDesktop', `'${wmJson}'`);
}

const LOW_POWER_DEVICE_IDS = new Set(['server-lab', 'fatmas-laptop', 'fathers-laptop']);

function isLowPowerHost(device: DeviceConfig): boolean {
  return LOW_POWER_DEVICE_IDS.has(device.id) || device.os === 'win7';
}

function getLowPowerFps(device: DeviceConfig): '15' | '24' {
  // Server Lab is thermally capped at 875 MHz (AMD E2-2000) and hosts Docker services — keep encoder gentle at 15 FPS
  return device.id === 'server-lab' ? '15' : '24';
}

function prepareRustDeskSessionConfig(
  device: DeviceConfig,
  target: string,
  windowMode: 'maximized' | 'fullscreen' | 'windowed'
): void {
  try {
    const configDir = getRustDeskConfigDir();
    const peersDir = path.join(configDir, 'peers');
    fs.mkdirSync(peersDir, { recursive: true });
    const lowPower = isLowPowerHost(device);

    // 1. Ensure controller global options enable seamless clipboard, adaptive scaling, and visible toolbar
    const globalPath = path.join(configDir, 'RustDesk2.toml');
    if (fs.existsSync(globalPath)) {
      let globalContent = fs.readFileSync(globalPath, 'utf8');
      globalContent = upsertTomlKey(globalContent, 'options', 'enable-clipboard', "'Y'");
      globalContent = upsertTomlKey(globalContent, 'options', 'enable-file-copy-paste', "'Y'");
      globalContent = upsertTomlKey(globalContent, 'options', 'sync-init-clipboard', "'Y'");
      globalContent = upsertTomlKey(globalContent, 'options', 'enable-audio', "'Y'");
      globalContent = upsertTomlKey(globalContent, 'options', 'view-style', "'adaptive'");
      globalContent = upsertTomlKey(globalContent, 'options', 'collapse_toolbar', "'N'");
      fs.writeFileSync(globalPath, globalContent, 'utf8');
    }

    // 2. Update RustDesk_local.toml so brand-new peers inherit maximized (non-trapping) vs windowed PiP state
    const localPath = path.join(configDir, 'RustDesk_local.toml');
    let localContent = fs.existsSync(localPath) ? fs.readFileSync(localPath, 'utf8') : '';
    localContent = updateWmRemoteDesktopJson(localContent, windowMode);
    fs.writeFileSync(localPath, localContent, 'utf8');

    // 3. Update per-peer TOML (preserves saved password bytes while guaranteeing adaptive view, clipboard,
    //    visible toolbar, interactive input, non-trapping maximized window, and low-CPU profile on dual-core hosts)
    const peerKey = target.replace(/:\d+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
    if (peerKey) {
      const peerPath = path.join(peersDir, `${peerKey}.toml`);
      let peerContent = fs.existsSync(peerPath) ? fs.readFileSync(peerPath, 'utf8') : '';
      peerContent = upsertTomlKey(peerContent, null, 'view_style', "'adaptive'");
      peerContent = upsertTomlKey(peerContent, null, 'disable_audio', 'false');
      peerContent = upsertTomlKey(peerContent, null, 'disable_clipboard', 'false');
      peerContent = upsertTomlKey(peerContent, null, 'enable-file-copy-paste', 'true');
      peerContent = upsertTomlKey(peerContent, null, 'sync-init-clipboard', 'true');
      peerContent = upsertTomlKey(peerContent, null, 'view_only', 'false');
      peerContent = upsertTomlKey(peerContent, 'options', 'collapse_toolbar', "'N'");
      peerContent = upsertTomlKey(peerContent, 'options', 'remote-menubar-edge', "'top'");
      if (lowPower) {
        // Ultra-low-CPU profile for low-TDP dual-core hosts (Server Lab 875MHz E2-2000 -> 15fps; other low-power hosts -> 24fps):
        // VP8 avoids VAAPI H.264 decoder contention with mpv and keeps CPU usage gentle.
        const targetFps = getLowPowerFps(device);
        peerContent = upsertTomlKey(peerContent, null, 'image_quality', "'low'");
        peerContent = upsertTomlKey(peerContent, 'options', 'custom-fps', `'${targetFps}'`);
        peerContent = upsertTomlKey(peerContent, 'options', 'codec-preference', "'vp8'");
      }
      peerContent = updateWmRemoteDesktopJson(peerContent, windowMode);
      fs.writeFileSync(peerPath, peerContent, 'utf8');
    }
  } catch (err) {
    console.error('[Nexus] Warning preparing RustDesk session config:', err instanceof Error ? err.message : err);
  }
}

function launchPipPositioner(): void {
  // Uses Win32 SetWindowPos via -EncodedCommand (zero quote mangling) to dock the RustDesk session window
  // as a floating Always-on-Top PiP corner window, re-applying after Flutter's initial window layout restore.
  const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NexusPipWin32 {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern int GetSystemMetrics(int nIndex);
}
"@
$HWND_TOPMOST = [IntPtr]::new(-1)
$SWP_SHOWWINDOW = 0x0040
$screenW = [NexusPipWin32]::GetSystemMetrics(0)
$screenH = [NexusPipWin32]::GetSystemMetrics(1)
$pipW = [Math]::Min(540, [Math]::Max(400, [int]($screenW * 0.30)))
$pipH = [Math]::Min(340, [Math]::Max(250, [int]($pipW * 0.625)))
$posX = $screenW - $pipW - 24
$posY = $screenH - $pipH - 72
$appliedCount = 0
for ($i = 0; $i -lt 45; $i++) {
  Start-Sleep -Milliseconds 300
  $procs = Get-Process -Name "rustdesk" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'Remote Desktop|File Transfer' }
  if ($procs) {
    foreach ($p in $procs) {
      [NexusPipWin32]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
      [NexusPipWin32]::SetWindowPos($p.MainWindowHandle, $HWND_TOPMOST, $posX, $posY, $pipW, $pipH, $SWP_SHOWWINDOW) | Out-Null
    }
    $appliedCount++
    if ($appliedCount -ge 4) { break }
    Start-Sleep -Milliseconds 500
  }
}
`;

  try {
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const psExe = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    const child = spawn(
      psExe,
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { detached: false, stdio: 'ignore', windowsHide: true }
    );
    child.on('error', (err) => {
      console.error('[Nexus] PiP positioner error:', err.message);
    });
    child.unref();
  } catch {
    // Non-fatal: RustDesk itself already launched
  }
}

export function launchRustDeskConnect(device: DeviceConfig, opts: ConnectOptions): ConnectResult {
  const infraCfg = loadRustDeskConfig();
  const exePath = resolveLocalRustDeskPath(infraCfg);
  if (!exePath) {
    throw new Error(
      'Local rustdesk.exe not found. Ensure infra/rustdesk-config.json is configured or RustDesk is staged in nexus/bin/rustdesk/rustdesk.exe.'
    );
  }

  const directLanPort = device.id === 'server-lab' ? 21128 : 21118;
  const directLanTarget = `${device.ip}:${directLanPort}`;
  const target = (
    opts.targetOverride ||
    (opts.directIp ? device.ip : device.rustdeskId || device.ip) ||
    ''
  ).trim();
  if (!target) {
    throw new Error(`No RustDesk ID or IP configured for ${device.name}`);
  }

  // Default Control mode uses Safe Maximized Full-Screen (fills entire work area cleanly while keeping
  // titlebar, Close button, Taskbar, Alt+Tab, and Ctrl+Shift+F/X escape hatches 100% accessible with ZERO keyboard-grab trap).
  const windowMode: 'maximized' | 'fullscreen' | 'windowed' =
    opts.mode === 'control' ? (opts.pip ? 'windowed' : 'maximized') : 'windowed';
  const fullscreen = windowMode !== 'windowed';
  const performanceProfile: 'low-cpu-vp8-15fps' | 'low-cpu-vp8-24fps' | 'balanced' = isLowPowerHost(device)
    ? getLowPowerFps(device) === '15'
      ? 'low-cpu-vp8-15fps'
      : 'low-cpu-vp8-24fps'
    : 'balanced';
  const flag = opts.mode === 'files' ? '--file-transfer' : '--connect';
  const password = infraCfg?.defaultUnattendedPassword?.trim() || '';
  const realArgs = password ? [flag, target, '--password', password] : [flag, target];
  const displayArgs = password ? [flag, target, '--password', '***'] : [flag, target];

  if (opts.dryRun) {
    return {
      ok: true,
      launched: false,
      dryRun: true,
      mode: opts.mode,
      pip: opts.pip,
      fullscreen,
      clipboardSyncEnabled: true,
      performanceProfile,
      target,
      directLanTarget,
      unattendedPasswordApplied: Boolean(password),
      executable: exePath,
      args: displayArgs,
    };
  }

  // Pre-configure peer & local RustDesk TOML for adaptive view, clipboard sync, visible toolbar,
  // non-trapping maximized vs PiP mode, and low-CPU VP8/15fps profile on weak dual-core hosts
  if (opts.mode === 'control') {
    prepareRustDeskSessionConfig(device, target, windowMode);
  }

  const child = spawn(exePath, realArgs, {
    cwd: path.dirname(exePath),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.on('error', (err) => {
    console.error(`[Nexus] Failed to spawn RustDesk (${exePath}):`, err.message);
  });
  child.unref();

  if (opts.pip && process.platform === 'win32') {
    launchPipPositioner();
  }

  return {
    ok: true,
    launched: true,
    mode: opts.mode,
    pip: opts.pip,
    fullscreen,
    clipboardSyncEnabled: true,
    performanceProfile,
    target,
    directLanTarget,
    unattendedPasswordApplied: Boolean(password),
    executable: exePath,
    args: displayArgs,
    pid: child.pid,
  };
}
