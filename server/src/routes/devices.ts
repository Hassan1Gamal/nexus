import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import Busboy from 'busboy';
import { Router } from 'express';
import { DEPLOY_DIR, loadRustDeskConfig, PHOTOS_DIR } from '../config';
import { broadcastDeployDone, broadcastDeployLog, broadcastFleetUpdate } from '../services/events';
import { launchRustDeskConnect } from '../services/rustdesk';
import { escapePosixSingle, isProtectedProcess, isSafeContainerName } from '../services/safety';
import { execSshCommand, execSshStream, withSftp } from '../services/ssh';
import { buildFleetSnapshot, collectDeviceTelemetry } from '../services/telemetry';
import { lookupMacFromArp, normalizeMac, sendWakeOnLan } from '../services/wol';
import { getDevice, getDeviceOwnerPhotoUrl, patchDevice, setDeviceOwnerPhoto } from '../store/devices';
import { NoteColorTheme, NoteSize, ProcessInfo } from '../types';

const router = Router();
const execFileAsync = promisify(execFile);

function isWindowsDevice(osType: string): boolean {
  return osType === 'win7' || osType === 'win8' || osType === 'win11';
}

function getPsExe(): string {
  return path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
}

// 2. Live on-demand SSH telemetry
router.get('/:id/telemetry', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }
  const telemetry = await collectDeviceTelemetry(device);
  res.json(telemetry);
});

// 3. Launch native RustDesk remote control or file transfer (+ optional PiP mode)
router.post('/:id/connect', (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const body = req.body || {};
  const mode: 'control' | 'files' = body.mode === 'files' ? 'files' : 'control';
  const pip = Boolean(body.pip);
  const directIp = Boolean(body.directIp);
  const dryRun = Boolean(body.dryRun);
  const targetOverride = typeof body.targetOverride === 'string' ? body.targetOverride.trim() : undefined;

  try {
    const result = launchRustDeskConnect(device, { mode, pip, targetOverride, directIp, dryRun });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(503).json({
      ok: false,
      launched: false,
      error: message,
      hint: 'Verify RustDesk is staged in d:\\projects\\nexus\\bin\\rustdesk\\rustdesk.exe or configured in infra/rustdesk-config.json.',
    });
  }
});

// 4. Wake-on-LAN (with MAC auto-learn from host ARP table)
router.post('/:id/wake', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const bodyMac = typeof req.body?.macAddress === 'string' ? req.body.macAddress.trim() : '';
  let mac = bodyMac ? normalizeMac(bodyMac) : null;

  if (bodyMac && !mac) {
    res.status(400).json({ ok: false, error: `Invalid MAC address format: ${bodyMac}` });
    return;
  }

  if (mac && mac !== device.macAddress) {
    patchDevice(device.id, { macAddress: mac });
  }

  if (!mac && device.macAddress) {
    mac = normalizeMac(device.macAddress);
  }

  if (!mac) {
    const learned = await lookupMacFromArp(device.ip);
    if (learned) {
      mac = learned;
      patchDevice(device.id, { macAddress: learned });
    }
  }

  if (!mac) {
    res.status(400).json({
      ok: false,
      error: `No MAC address configured or found in ARP table for ${device.name} (${device.ip}). Save its MAC address in Device Settings first.`,
    });
    return;
  }

  try {
    const result = await sendWakeOnLan(mac, device.ip);
    res.json({ ok: true, deviceId: device.id, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: message });
  }
});

// 5. Real SSH power actions & Docker container controls
router.post('/:id/power', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const { action, container, dockerAction } = req.body || {};

  try {
    if (action === 'docker') {
      if (device.os !== 'ubuntu') {
        res.status(400).json({ ok: false, error: 'Docker controls are only supported on Server Lab.' });
        return;
      }
      if (typeof container !== 'string' || !isSafeContainerName(container)) {
        res.status(400).json({ ok: false, error: 'Invalid Docker container name.' });
        return;
      }
      if (dockerAction !== 'start' && dockerAction !== 'stop' && dockerAction !== 'restart') {
        res.status(400).json({ ok: false, error: 'dockerAction must be start, stop, or restart.' });
        return;
      }

      const cmd = `nice -n 19 docker ${dockerAction} ${escapePosixSingle(container)}`;
      const result = await execSshCommand(device, cmd, 20000);
      if (result.code !== 0 && result.code !== null) {
        res.status(500).json({
          ok: false,
          error: result.stderr.trim() || `docker ${dockerAction} exited with code ${result.code}`,
        });
        return;
      }
      res.json({
        ok: true,
        action: `docker:${dockerAction}`,
        container,
        output: result.stdout.trim() || `${container} ${dockerAction}ed`,
      });
      return;
    }

    if (action !== 'lock' && action !== 'sleep' && action !== 'restart') {
      res.status(400).json({ ok: false, error: 'action must be lock, sleep, restart, or docker.' });
      return;
    }

    if (device.isHost) {
      if (action === 'lock') {
        await execFileAsync('rundll32.exe', ['user32.dll,LockWorkStation'], { timeout: 5000 });
      } else if (action === 'sleep') {
        await execFileAsync('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { timeout: 5000 });
      } else {
        await execFileAsync('shutdown', ['/r', '/t', '3', '/c', 'Restart initiated via Project Nexus'], { timeout: 5000 });
      }
      res.json({ ok: true, action, output: `Local host "${action}" dispatched` });
      return;
    }

    let cmd = '';
    if (isWindowsDevice(device.os)) {
      if (action === 'lock') {
        cmd = 'rundll32.exe user32.dll,LockWorkStation';
      } else if (action === 'sleep') {
        cmd = 'rundll32.exe powrprof.dll,SetSuspendState 0,1,0';
      } else {
        cmd = 'shutdown /r /t 3 /c "Restart initiated via Project Nexus"';
      }
    } else if (device.os === 'linux-mint') {
      if (action === 'lock') {
        cmd = 'DISPLAY=:0 loginctl lock-session || DISPLAY=:0 xflock4 || DISPLAY=:0 cinnamon-screensaver-command -l';
      } else if (action === 'sleep') {
        cmd = 'systemctl suspend || sudo -n systemctl suspend';
      } else {
        cmd = 'systemctl reboot || sudo -n systemctl reboot';
      }
    } else {
      // Server Lab (ubuntu headless)
      if (action === 'lock') {
        res.status(400).json({ ok: false, error: 'Server Lab is headless; lock screen is not applicable.' });
        return;
      } else if (action === 'sleep') {
        cmd = 'sudo -n systemctl suspend';
      } else {
        cmd = 'sudo -n shutdown -r +0 "Nexus restart"';
      }
    }

    const result = await execSshCommand(device, cmd, 8000);
    res.json({
      ok: true,
      action,
      output: result.stdout.trim() || result.stderr.trim() || `Command "${action}" dispatched`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, error: message });
  }
});

// 6. Send BIG, centered, Always-on-Top Customizable Note Popup (S / M / L / XL / Full, Bold, Color Themes, Duration)
interface NoteThemePalette {
  bg: string;
  border: string;
  text: string;
  accent: string;
  btnText: string;
}

const NOTE_THEMES: Record<NoteColorTheme, NoteThemePalette> = {
  blush: { bg: '#0E0C10', border: '#F2B8C6', text: '#FFF5F7', accent: '#F2B8C6', btnText: '#1A1014' },
  white: { bg: '#101014', border: '#E4E4E7', text: '#FFFFFF', accent: '#FFFFFF', btnText: '#101014' },
  amber: { bg: '#17120A', border: '#F59E0B', text: '#FFF7ED', accent: '#FBBF24', btnText: '#17120A' },
  emerald: { bg: '#0A1410', border: '#34D399', text: '#ECFDF5', accent: '#34D399', btnText: '#0A1410' },
  rose: { bg: '#1A0B0E', border: '#FB7185', text: '#FFF1F2', accent: '#FB7185', btnText: '#1A0B0E' },
};

const NOTE_SIZE_CONFIG: Record<NoteSize, { width: number; height: number; pad: number; full: boolean }> = {
  sm: { width: 520, height: 250, pad: 24, full: false },
  md: { width: 720, height: 340, pad: 30, full: false },
  lg: { width: 940, height: 460, pad: 36, full: false },
  xl: { width: 1140, height: 580, pad: 44, full: false },
  full: { width: 0, height: 0, pad: 48, full: true },
};

interface ResolvedNoteStyle {
  title: string;
  message: string;
  size: NoteSize;
  fontSize: number;
  bold: boolean;
  colorTheme: NoteColorTheme;
  bgColor: string;
  borderColor: string;
  textColor: string;
  accentColor: string;
  btnTextColor: string;
  durationSec: number;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function buildWindowsNotePopupScript(opt: ResolvedNoteStyle): string {
  const cfg = NOTE_SIZE_CONFIG[opt.size];
  const isRtl = /[\u0600-\u06FF]/.test(opt.message);
  // Separate Base64 UTF-8 strings (100% compatible with Win7 PowerShell 2.0 — no ConvertFrom-Json needed!)
  const titleB64 = Buffer.from(opt.title, 'utf8').toString('base64');
  const msgB64 = Buffer.from(opt.message, 'utf8').toString('base64');
  const [bgR, bgG, bgB] = hexToRgbTuple(opt.bgColor);
  const [bdR, bdG, bdB] = hexToRgbTuple(opt.borderColor);
  const [txR, txG, txB] = hexToRgbTuple(opt.textColor);
  const [acR, acG, acB] = hexToRgbTuple(opt.accentColor);
  const [btR, btG, btB] = hexToRgbTuple(opt.btnTextColor);
  const fontStyle = opt.bold ? 'Bold' : 'Regular';

  const sizeCalc = cfg.full
    ? `$w = [int]($wa.Width * 0.92)\n$h = [int]($wa.Height * 0.82)`
    : `$w = [Math]::Min(${cfg.width}, [int]($wa.Width * 0.92))\n$h = [Math]::Min(${cfg.height}, [int]($wa.Height * 0.84))`;

  const timerBlock =
    opt.durationSec > 0
      ? `$timer = New-Object System.Windows.Forms.Timer\n$timer.Interval = ${opt.durationSec * 1000}\n$timer.Add_Tick({ $timer.Stop(); $form.Close() })\n$timer.Start()`
      : '# durationSec == 0: stay until dismissed';

  return `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$t = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleB64}'))
$m = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${msgB64}'))
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
${sizeCalc}
$form = New-Object System.Windows.Forms.Form
$form.Text = $t
$form.FormBorderStyle = 'None'
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.BackColor = [System.Drawing.Color]::FromArgb(${bgR}, ${bgG}, ${bgB})
$form.Size = New-Object System.Drawing.Size($w, $h)
$form.KeyPreview = $true
$form.Add_Paint({
  param($s, $e)
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(${bdR}, ${bdG}, ${bdB}), 2)
  $e.Graphics.DrawRectangle($pen, 1, 1, $s.Width - 3, $s.Height - 3)
  $pen.Dispose()
})
$hdr = New-Object System.Windows.Forms.Label
$hdr.Text = $t.ToUpper()
$hdr.ForeColor = [System.Drawing.Color]::FromArgb(${acR}, ${acG}, ${acB})
$hdr.Font = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
$hdr.TextAlign = 'MiddleCenter'
$hdr.Location = New-Object System.Drawing.Point(${cfg.pad}, 20)
$hdr.Size = New-Object System.Drawing.Size(($w - ${cfg.pad * 2}), 26)
$form.Controls.Add($hdr)
$lbl = New-Object System.Windows.Forms.Label
$lbl.Text = $m
$lbl.ForeColor = [System.Drawing.Color]::FromArgb(${txR}, ${txG}, ${txB})
$lbl.Font = New-Object System.Drawing.Font('Segoe UI', ${opt.fontSize}, [System.Drawing.FontStyle]::${fontStyle}, [System.Drawing.GraphicsUnit]::Pixel)
$lbl.TextAlign = 'MiddleCenter'
$lbl.RightToLeft = [System.Windows.Forms.RightToLeft]::${isRtl ? 'Yes' : 'No'}
$lbl.Location = New-Object System.Drawing.Point(${cfg.pad}, 54)
$lbl.Size = New-Object System.Drawing.Size(($w - ${cfg.pad * 2}), ($h - 126))
$form.Controls.Add($lbl)
$btn = New-Object System.Windows.Forms.Button
$btn.Text = 'OK'
$btn.FlatStyle = 'Flat'
$btn.FlatAppearance.BorderSize = 0
$btn.BackColor = [System.Drawing.Color]::FromArgb(${acR}, ${acG}, ${acB})
$btn.ForeColor = [System.Drawing.Color]::FromArgb(${btR}, ${btG}, ${btB})
$btn.Font = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
$btn.Size = New-Object System.Drawing.Size(124, 38)
$btn.Location = New-Object System.Drawing.Point([int](($w - 124) / 2), ($h - 58))
$btn.Add_Click({ $form.Close() })
$form.Controls.Add($btn)
$closeClick = { $form.Close() }
$form.Add_Click($closeClick)
$lbl.Add_Click($closeClick)
$hdr.Add_Click($closeClick)
$form.Add_KeyDown({ if ($_.KeyCode -eq 'Escape' -or $_.KeyCode -eq 'Return') { $form.Close() } })
${timerBlock}
[void]$form.ShowDialog()
`;
}

function buildWindowsNotePopupEncoded(opt: ResolvedNoteStyle): string {
  return Buffer.from(buildWindowsNotePopupScript(opt), 'utf16le').toString('base64');
}

function buildLinuxNotePopupPyB64(opt: ResolvedNoteStyle, display: string): string {
  const cfg = NOTE_SIZE_CONFIG[opt.size];
  const payloadB64 = Buffer.from(JSON.stringify({ title: opt.title, message: opt.message }), 'utf8').toString('base64');
  const tkFontPt = Math.max(14, Math.round(opt.fontSize * 0.75));
  const tkWeight = opt.bold ? 'bold' : 'normal';
  const cssWeight = opt.bold ? '700' : '400';
  const sizeExprPy = cfg.full
    ? `w = int(sw * 0.92)\n    h = int(sh * 0.82)`
    : `w = min(${cfg.width}, int(sw * 0.92))\n    h = min(${cfg.height}, int(sh * 0.84))`;
  const durationMs = opt.durationSec * 1000;

  const py = `
import base64, json, os, sys
data = json.loads(base64.b64decode('${payloadB64}').decode('utf-8'))
title = data['title']
msg = data['message']
status_file = '/tmp/nexus_note_status.txt'

def write_status(val):
    try:
        with open(status_file, 'w', encoding='utf-8') as f:
            f.write(val)
    except Exception:
        pass

def run_gtk3():
    import gi
    gi.require_version('Gtk', '3.0')
    gi.require_version('Gdk', '3.0')
    from gi.repository import Gtk, Gdk, GLib, Pango
    if not Gtk.init_check(sys.argv)[0]:
        raise RuntimeError('Gtk.init_check failed for DISPLAY=' + os.environ.get('DISPLAY', ''))
    win = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
    win.set_title(title)
    win.set_decorated(False)
    win.set_keep_above(True)
    win.set_skip_taskbar_hint(True)
    win.set_position(Gtk.WindowPosition.CENTER_ALWAYS)
    win.set_name('nexus-note-win')
    scr = win.get_screen()
    sw = scr.get_width() or 1366
    sh = scr.get_height() or 768
    ${sizeExprPy}
    win.set_default_size(w, h)
    win.set_size_request(w, h)
    css = f"""
    #nexus-note-win {{
      background-color: ${opt.bgColor};
      border: 2px solid ${opt.borderColor};
      border-radius: 18px;
    }}
    #nexus-hdr {{
      color: ${opt.accentColor};
      font-family: "Noto Sans", "DejaVu Sans", sans-serif;
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 2px;
    }}
    #nexus-msg {{
      color: ${opt.textColor};
      font-family: "Noto Sans Arabic", "Noto Sans", "DejaVu Sans", sans-serif;
      font-size: ${opt.fontSize}px;
      font-weight: ${cssWeight};
    }}
    #nexus-ok {{
      background-image: none;
      background-color: ${opt.accentColor};
      color: ${opt.btnTextColor};
      border: none;
      border-radius: 999px;
      padding: 10px 36px;
      font-size: 14px;
      font-weight: 700;
    }}
    """.encode('utf-8')
    provider = Gtk.CssProvider()
    provider.load_from_data(css)
    Gtk.StyleContext.add_provider_for_screen(scr, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    ev = Gtk.EventBox()
    ev.set_visible_window(False)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
    box.set_border_width(${cfg.pad})
    hdr = Gtk.Label(label=title.upper())
    hdr.set_name('nexus-hdr')
    hdr.set_halign(Gtk.Align.CENTER)
    lbl = Gtk.Label(label=msg)
    lbl.set_name('nexus-msg')
    lbl.set_line_wrap(True)
    lbl.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR)
    lbl.set_justify(Gtk.Justification.CENTER)
    lbl.set_halign(Gtk.Align.CENTER)
    lbl.set_valign(Gtk.Align.CENTER)
    lbl.set_max_width_chars(38)
    btn = Gtk.Button(label='OK')
    btn.set_name('nexus-ok')
    btn.set_halign(Gtk.Align.CENTER)
    btn.connect('clicked', lambda *_: Gtk.main_quit())
    box.pack_start(hdr, False, False, 0)
    box.pack_start(lbl, True, True, 0)
    box.pack_start(btn, False, False, 0)
    ev.add(box)
    ev.connect('button-press-event', lambda *_: Gtk.main_quit())
    win.add(ev)
    def on_key(_w, e):
        if e.keyval in (Gdk.KEY_Escape, Gdk.KEY_Return, Gdk.KEY_KP_Enter):
            Gtk.main_quit()
    win.connect('key-press-event', on_key)
    win.connect('destroy', lambda *_: Gtk.main_quit())
    win.show_all()
    win.move((sw - w) // 2, (sh - h) // 2)
    win.present()
    write_status('OK:gtk3-overlay(${display})')
    if ${durationMs} > 0:
        GLib.timeout_add(${durationMs}, lambda: (Gtk.main_quit(), False)[1])
    Gtk.main()

def run_tk():
    import tkinter as tk
    root = tk.Tk()
    root.title(title)
    root.overrideredirect(True)
    root.attributes('-topmost', True)
    root.configure(bg='${opt.borderColor}')
    sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
    ${sizeExprPy}
    x, y = (sw - w) // 2, (sh - h) // 2
    root.geometry(f'{w}x{h}+{x}+{y}')
    inner = tk.Frame(root, bg='${opt.bgColor}')
    inner.pack(fill='both', expand=True, padx=2, pady=2)
    hdr = tk.Label(inner, text=title.upper(), bg='${opt.bgColor}', fg='${opt.accentColor}', font=('DejaVu Sans', 11, 'bold'))
    hdr.pack(pady=(20, 6))
    lbl = tk.Label(inner, text=msg, bg='${opt.bgColor}', fg='${opt.textColor}', font=('DejaVu Sans', ${tkFontPt}, '${tkWeight}'), wraplength=w - ${cfg.pad * 2}, justify='center')
    lbl.pack(expand=True, fill='both', padx=${cfg.pad})
    btn = tk.Button(inner, text='OK', command=root.destroy, bg='${opt.accentColor}', fg='${opt.btnTextColor}', relief='flat', font=('DejaVu Sans', 11, 'bold'), padx=30, pady=7, cursor='hand2')
    btn.pack(pady=(6, 20))
    for wgt in (root, inner, hdr, lbl):
        wgt.bind('<Button-1>', lambda e: root.destroy())
    root.bind('<Escape>', lambda e: root.destroy())
    root.bind('<Return>', lambda e: root.destroy())
    write_status('OK:tkinter-overlay(${display})')
    if ${durationMs} > 0:
        root.after(${durationMs}, root.destroy)
    root.mainloop()

try:
    run_gtk3()
except Exception as e1:
    try:
        run_tk()
    except Exception as e2:
        write_status(f'ERR:gtk3={e1}; tk={e2}')
        sys.exit(1)
`;
  return Buffer.from(py, 'utf8').toString('base64');
}

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

router.post('/:id/toast', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const title = typeof req.body?.title === 'string' && req.body.title.trim()
    ? req.body.title.trim().slice(0, 80)
    : 'Nexus';
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 600) : '';
  const rawSize = typeof req.body?.size === 'string' ? req.body.size.toLowerCase() : 'lg';
  const size: NoteSize =
    rawSize === 'sm' || rawSize === 'md' || rawSize === 'lg' || rawSize === 'xl' || rawSize === 'full'
      ? rawSize
      : 'lg';

  const rawFont = Number(req.body?.fontSize);
  const fontSize = Number.isFinite(rawFont) && rawFont > 0
    ? Math.max(18, Math.min(76, Math.round(rawFont)))
    : 44;
  const bold = typeof req.body?.bold === 'boolean' ? req.body.bold : true;

  const rawTheme = typeof req.body?.colorTheme === 'string' ? req.body.colorTheme.toLowerCase() : 'blush';
  const colorTheme: NoteColorTheme =
    rawTheme === 'blush' || rawTheme === 'white' || rawTheme === 'amber' || rawTheme === 'emerald' || rawTheme === 'rose'
      ? rawTheme
      : 'blush';
  const palette = NOTE_THEMES[colorTheme];

  const bgColor =
    typeof req.body?.bgColor === 'string' && HEX_COLOR_REGEX.test(req.body.bgColor.trim())
      ? req.body.bgColor.trim()
      : palette.bg;
  const textColor =
    typeof req.body?.textColor === 'string' && HEX_COLOR_REGEX.test(req.body.textColor.trim())
      ? req.body.textColor.trim()
      : palette.text;

  const rawDuration = req.body?.durationSec;
  const durationSec =
    rawDuration === 0 || rawDuration === '0'
      ? 0
      : Math.max(0, Math.min(120, Number.isFinite(Number(rawDuration)) ? Math.round(Number(rawDuration)) : 10));

  if (!message) {
    res.status(400).json({ ok: false, error: 'Note message is required.' });
    return;
  }

  const resolved: ResolvedNoteStyle = {
    title,
    message,
    size,
    fontSize,
    bold,
    colorTheme,
    bgColor,
    borderColor: palette.border,
    textColor,
    accentColor: palette.accent,
    btnTextColor: palette.btnText,
    durationSec,
  };

  try {
    if (device.isHost) {
      const enc = buildWindowsNotePopupEncoded(resolved);
      const { spawn } = await import('child_process');
      const child = spawn(
        getPsExe(),
        ['-STA', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc],
        { detached: false, stdio: 'ignore', windowsHide: true }
      );
      child.on('error', () => {});
      child.unref();
      res.json({
        ok: true,
        delivered: true,
        method: 'winforms-overlay',
        size,
        fontSize,
        bold,
        colorTheme,
        durationSec,
      });
      return;
    }

    if (device.os === 'ubuntu' || device.os === 'linux-mint') {
      const display = device.os === 'ubuntu' ? ':1' : ':0';
      const pyB64 = buildLinuxNotePopupPyB64(resolved, display);
      // Resolve XAUTHORITY cleanly, launch GTK3 (preferred for crisp Arabic RTL) / Tkinter overlay detached,
      // and wait briefly for /tmp/nexus_note_status.txt to confirm real startup (never silently fake success!)
      const cmd = [
        'rm -f /tmp/nexus_note_status.txt;',
        `export DISPLAY=${display};`,
        'if [ -f "$HOME/.Xauthority" ]; then export XAUTHORITY="$HOME/.Xauthority";',
        'elif [ -f /tmp/nexus-server-xauth ]; then export XAUTHORITY=/tmp/nexus-server-xauth; fi;',
        `printf '%s' ${escapePosixSingle(pyB64)} | base64 -d > /tmp/nexus_note_popup.py;`,
        'nohup python3 /tmp/nexus_note_popup.py >/tmp/nexus_note_err.log 2>&1 </dev/null &',
        'for i in 1 2 3 4 5 6 7 8 9 10; do [ -s /tmp/nexus_note_status.txt ] && break; sleep 0.2; done;',
        'if [ -s /tmp/nexus_note_status.txt ]; then cat /tmp/nexus_note_status.txt; else echo "ERR:$(cat /tmp/nexus_note_err.log 2>/dev/null | head -n 3)"; fi',
      ].join(' ');

      const execRes = await execSshCommand(device, cmd, 8000);
      const statusOut = execRes.stdout.trim();
      if (!statusOut.startsWith('OK:')) {
        res.status(502).json({
          ok: false,
          delivered: false,
          error: `Linux note overlay failed to start on ${device.name}: ${statusOut || execRes.stderr.trim() || 'no status'}`,
        });
        return;
      }

      const method = statusOut.slice(3).trim();
      if (device.os === 'ubuntu') {
        fetch(`http://${device.ip}:7200/nexus`, {
          method: 'POST',
          headers: { Title: title },
          body: message,
          signal: AbortSignal.timeout(2500),
        }).catch(() => {});
      }

      res.json({
        ok: true,
        delivered: true,
        method,
        size,
        fontSize,
        bold,
        colorTheme,
        durationSec,
      });
      return;
    }

    // Remote Windows (Win7 / Win8.1): SSH runs in Session 0 (invisible!), so write PS2-safe WinForms script
    // via SFTP and launch it into the logged-in user's interactive desktop session (Session 1+) via schtasks /IT!
    const psScript = buildWindowsNotePopupScript(resolved);
    const remotePsPath = 'C:/Windows/Temp/nexus_note.ps1';
    const remoteWinPath = 'C:\\Windows\\Temp\\nexus_note.ps1';
    await withSftp(device, async (sftp) => {
      await new Promise<void>((resolve, reject) => {
        const ws = sftp.createWriteStream(remotePsPath);
        ws.on('close', () => resolve());
        ws.on('error', (err: Error) => reject(err));
        // Write UTF-8 with BOM so PowerShell 2.0/5.1 parses cleanly
        ws.end(Buffer.from(`\uFEFF${psScript}`, 'utf8'));
      });
    });

    const taskTr = `powershell.exe -STA -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${remoteWinPath}"`;
    const schCmd = `schtasks /Create /TN NexusNotePopup /TR "${taskTr.replace(/"/g, '\\"')}" /SC ONCE /ST 23:59 /RL HIGHEST /IT /F && schtasks /Run /TN NexusNotePopup`;
    const schRes = await execSshCommand(device, schCmd, 8000);
    if (schRes.code !== 0 && schRes.code !== null) {
      // Fallback without /RL HIGHEST if non-elevated user
      const fallbackCmd = `schtasks /Create /TN NexusNotePopup /TR "${taskTr.replace(/"/g, '\\"')}" /SC ONCE /ST 23:59 /IT /F && schtasks /Run /TN NexusNotePopup`;
      const fbRes = await execSshCommand(device, fallbackCmd, 8000);
      if (fbRes.code !== 0 && fbRes.code !== null) {
        res.status(502).json({
          ok: false,
          delivered: false,
          error: `Interactive note task failed on ${device.name}: ${fbRes.stderr.trim() || fbRes.stdout.trim()}`,
        });
        return;
      }
    }

    res.json({
      ok: true,
      delivered: true,
      method: 'remote-winforms-interactive',
      size,
      fontSize,
      bold,
      colorTheme,
      durationSec,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, error: errMsg });
  }
});

// 7a. List top processes
router.get('/:id/processes', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  try {
    const processes: ProcessInfo[] = [];

    if (device.isHost) {
      const ps =
        'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 25 | ForEach-Object { "$($_.Id)|$($_.ProcessName)|$([math]::Round($_.CPU,1))|$([math]::Round($_.WorkingSet64/1MB,1))" }';
      const { stdout } = await execFileAsync(
        getPsExe(),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
        { timeout: 7000, windowsHide: true }
      );
      for (const line of stdout.split(/\r?\n/)) {
        const parts = line.trim().split('|');
        if (parts.length < 4) continue;
        const pid = Number(parts[0]);
        const name = parts[1].trim();
        if (!Number.isFinite(pid) || !name) continue;
        processes.push({
          pid,
          name,
          cpuPercent: Number(parts[2]) || 0,
          memMB: Number(parts[3]) || 0,
          user: device.sshUser,
          protected: isProtectedProcess(name) || pid === process.pid,
        });
      }
      res.json({ deviceId: device.id, online: true, processes });
      return;
    }

    if (isWindowsDevice(device.os)) {
      const ps =
        'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 25 | ForEach-Object { "$($_.Id)|$($_.ProcessName)|$([math]::Round($_.CPU,1))|$([math]::Round($_.WorkingSet64/1MB,1))" }';
      const cmd = `powershell -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -Command "${ps.replace(/"/g, '\\"')}"`;
      const result = await execSshCommand(device, cmd, 8000);
      for (const line of result.stdout.split(/\r?\n/)) {
        const parts = line.trim().split('|');
        if (parts.length < 4) continue;
        const pid = Number(parts[0]);
        const name = parts[1].trim();
        if (!Number.isFinite(pid) || !name) continue;
        processes.push({
          pid,
          name,
          cpuPercent: Number(parts[2]) || 0,
          memMB: Number(parts[3]) || 0,
          user: device.sshUser,
          protected: isProtectedProcess(name),
        });
      }
    } else {
      const cmd =
        'nice -n 19 ps -eo pid=,comm=,pcpu=,rss=,user= --sort=-pcpu,-rss | head -n 25';
      const result = await execSshCommand(device, cmd, 8000);
      for (const line of result.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(/\s+/);
        if (parts.length < 5) continue;
        const pid = Number(parts[0]);
        const name = parts[1];
        const cpuPercent = Number(parts[2]) || 0;
        const rssKB = Number(parts[3]) || 0;
        const user = parts[4];
        if (!Number.isFinite(pid) || !name) continue;
        processes.push({
          pid,
          name,
          cpuPercent: Math.round(cpuPercent * 10) / 10,
          memMB: Math.round((rssKB / 1024) * 10) / 10,
          user,
          protected: isProtectedProcess(name) || pid <= 2,
        });
      }
    }

    res.json({ deviceId: device.id, online: true, processes });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ deviceId: device.id, online: false, error: message, processes: [] });
  }
});

// 7b. Kill a non-protected process (with strict blocklist enforcement!)
router.post('/:id/processes/kill', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const rawPid = req.body?.pid;
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const pid = rawPid !== undefined && rawPid !== null ? Number(rawPid) : null;

  if (rawName && isProtectedProcess(rawName)) {
    res.status(403).json({
      ok: false,
      error: `Refused to kill protected system/critical process: ${rawName}`,
    });
    return;
  }

  if (pid !== null && (!Number.isInteger(pid) || pid <= 2)) {
    res.status(403).json({ ok: false, error: `Refused to kill invalid or core PID: ${rawPid}` });
    return;
  }

  if (pid === null && !rawName) {
    res.status(400).json({ ok: false, error: 'Either pid or name is required.' });
    return;
  }

  try {
    if (device.isHost) {
      if (pid === process.pid) {
        res.status(403).json({ ok: false, error: 'Refused to kill Nexus backend process.' });
        return;
      }
      let localName = rawName;
      if (pid !== null) {
        try {
          const { stdout } = await execFileAsync(
            getPsExe(),
            ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).ProcessName`],
            { timeout: 4000, windowsHide: true }
          );
          if (stdout.trim()) localName = stdout.trim();
        } catch {
          // ignore
        }
        if (localName && isProtectedProcess(localName)) {
          res.status(403).json({ ok: false, error: `Refused to kill protected process "${localName}" (PID ${pid})` });
          return;
        }
        await execFileAsync('taskkill', ['/PID', String(pid), '/F'], { timeout: 5000, windowsHide: true });
      } else {
        const safeImg = localName.replace(/[^a-zA-Z0-9_.-]/g, '');
        const img = safeImg.toLowerCase().endsWith('.exe') ? safeImg : `${safeImg}.exe`;
        await execFileAsync('taskkill', ['/IM', img, '/F'], { timeout: 5000, windowsHide: true });
      }
      res.json({ ok: true, killed: { pid, name: localName || undefined }, output: 'Terminated' });
      return;
    }

    // Verify actual process name by PID on target before killing so blocklist can NEVER be bypassed
    let resolvedName = rawName;
    if (pid !== null) {
      if (isWindowsDevice(device.os)) {
        const lookup = await execSshCommand(
          device,
          `powershell -NoProfile -NonInteractive -InputFormat None -Command "(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).ProcessName"`,
          6000
        );
        const foundName = lookup.stdout.trim();
        if (foundName) resolvedName = foundName;
      } else {
        const lookup = await execSshCommand(device, `ps -p ${pid} -o comm= 2>/dev/null`, 5000);
        const foundName = lookup.stdout.trim();
        if (foundName) resolvedName = foundName;
      }

      if (resolvedName && isProtectedProcess(resolvedName)) {
        res.status(403).json({
          ok: false,
          error: `Refused to kill protected process "${resolvedName}" (PID ${pid})`,
        });
        return;
      }
    }

    let killCmd = '';
    if (isWindowsDevice(device.os)) {
      if (pid !== null) {
        killCmd = `taskkill /PID ${pid} /F`;
      } else {
        const safeImg = resolvedName.replace(/[^a-zA-Z0-9_.-]/g, '');
        const img = safeImg.toLowerCase().endsWith('.exe') ? safeImg : `${safeImg}.exe`;
        killCmd = `taskkill /IM ${img} /F`;
      }
    } else {
      if (pid !== null) {
        killCmd = `kill -TERM ${pid}`;
      } else {
        killCmd = `pkill -TERM -x ${escapePosixSingle(resolvedName)}`;
      }
    }

    const result = await execSshCommand(device, killCmd, 7000);
    if (result.code !== 0 && result.code !== null) {
      res.status(400).json({
        ok: false,
        error: result.stderr.trim() || result.stdout.trim() || `Kill failed with code ${result.code}`,
      });
      return;
    }

    res.json({
      ok: true,
      killed: { pid, name: resolvedName || undefined },
      output: result.stdout.trim() || 'Terminated',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, error: message });
  }
});

// 10a. 1-Click Fleet Deploy RustDesk over SSH with live WebSocket logs
router.post('/:id/deploy-rustdesk', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const deployId = `dep_${crypto.randomBytes(5).toString('hex')}`;
  const isWin = isWindowsDevice(device.os);
  const scriptFileName = isWin ? 'deploy-win-host.ps1' : 'deploy-linux-host.sh';
  const localScriptPath = path.join(DEPLOY_DIR, scriptFileName);

  if (!fs.existsSync(localScriptPath)) {
    res.status(404).json({
      ok: false,
      error: `Deployment script not found at ${localScriptPath}. Ensure infra/deploy scripts are staged.`,
    });
    return;
  }

  const infraCfg = loadRustDeskConfig();
  const logs: string[] = [];

  const emitLog = (stream: 'stdout' | 'stderr' | 'system', line: string) => {
    logs.push(`[${stream}] ${line}`);
    broadcastDeployLog({
      deployId,
      deviceId: device.id,
      stream,
      line,
      timestamp: new Date().toISOString(),
    });
  };

  try {
    emitLog('system', `Starting 1-Click RustDesk deploy on ${device.name} (${device.ip})...`);
    const scriptContent = fs.readFileSync(localScriptPath);
    const remoteTempPath = isWin
      ? `C:/Windows/Temp/nexus-${scriptFileName}`
      : `/tmp/nexus-${scriptFileName}`;

    emitLog('system', `Uploading ${scriptFileName} -> ${remoteTempPath} via SFTP...`);
    await withSftp(device, async (sftp) => {
      await new Promise<void>((resolve, reject) => {
        const ws = sftp.createWriteStream(remoteTempPath);
        ws.on('close', () => resolve());
        ws.on('error', (err: Error) => reject(err));
        ws.end(scriptContent);
      });
    });

    const serverIp = infraCfg?.serverIp || '';
    const publicKey = infraCfg?.publicKey || '';
    const password = infraCfg?.defaultUnattendedPassword || '';

    let cmd: string;
    if (isWin) {
      const psArgs = [
        `-ServerIp "${serverIp}"`,
        publicKey ? `-PublicKey "${publicKey}"` : '',
        password ? `-Password "${password}"` : '',
        device.os === 'win7' ? '-UseSciter' : '',
      ]
        .filter(Boolean)
        .join(' ');
      cmd = `powershell -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File "${remoteTempPath}" ${psArgs}`;
    } else {
      const args = [
        `--server ${escapePosixSingle(serverIp)}`,
        publicKey ? `--key ${escapePosixSingle(publicKey)}` : '',
        password ? `--password ${escapePosixSingle(password)}` : '',
        `--user ${escapePosixSingle(device.sshUser)}`,
      ]
        .filter(Boolean)
        .join(' ');
      cmd = `chmod +x ${escapePosixSingle(remoteTempPath)} && sudo -n bash ${escapePosixSingle(remoteTempPath)} ${args}`;
    }

    emitLog('system', 'Executing deployment script remotely...');
    const execResult = await execSshStream(
      device,
      cmd,
      (stream, line) => emitLog(stream, line),
      180000
    );

    // Try to extract RustDesk ID from output (NEXUS_RUSTDESK_ID=<id> or fallback pattern)
    const combinedOutput = `${execResult.stdout}\n${execResult.stderr}`;
    const idMatch =
      combinedOutput.match(/NEXUS_RUSTDESK_ID[=:\s]+([0-9]{6,12})/i) ||
      combinedOutput.match(/RUSTDESK_ID[=:\s]+([0-9]{6,12})/i) ||
      combinedOutput.match(/RustDesk\s+ID[:\s]+([0-9]{6,12})/i);
    const discoveredId = idMatch?.[1];
    if (discoveredId) {
      patchDevice(device.id, { rustdeskId: discoveredId });
      emitLog('system', `Saved RustDesk ID ${discoveredId} for ${device.name}`);
    }

    const ok = execResult.code === 0 || (execResult.code === null && !execResult.timedOut);
    broadcastDeployDone({
      deployId,
      deviceId: device.id,
      ok,
      rustdeskId: discoveredId,
      error: ok ? undefined : `Deploy exited with code ${execResult.code}`,
    });

    res.json({
      ok,
      deployId,
      rustdeskId: discoveredId || device.rustdeskId || '',
      exitCode: execResult.code,
      logs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emitLog('stderr', message);
    broadcastDeployDone({ deployId, deviceId: device.id, ok: false, error: message });
    res.status(502).json({ ok: false, deployId, error: message, logs });
  }
});

// 10b. Download per-device 1-click setup pack
router.get('/:id/installer', (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const installerMap: Record<string, string> = {
    'fathers-laptop': 'Setup-Father-Win7.bat',
    'moms-laptop': 'Setup-Mom-Win8.bat',
    'fatmas-laptop': 'deploy-linux-host.sh',
    'server-lab': 'deploy-linux-host.sh',
  };

  const fileName = installerMap[device.id];
  const fullPath = fileName ? path.join(DEPLOY_DIR, fileName) : '';
  if (!fileName || !fs.existsSync(fullPath)) {
    res.status(404).json({
      ok: false,
      error: `Installer script not found for ${device.name} (${fileName || 'unknown'})`,
    });
    return;
  }

  res.download(fullPath, fileName);
});

// 11. Owner Photo Upload / Serve / Delete (for subtle faded portrait inside laptop screen)
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function removeExistingDevicePhotos(deviceId: string): void {
  if (!fs.existsSync(PHOTOS_DIR)) return;
  for (const ext of ALLOWED_IMAGE_EXTS) {
    const candidate = path.join(PHOTOS_DIR, `${deviceId}${ext}`);
    try {
      if (fs.existsSync(candidate)) {
        fs.unlinkSync(candidate);
      }
    } catch {
      // ignore
    }
  }
}

router.post('/:id/photo', (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const contentType = String(req.headers['content-type'] || '');
  if (!contentType.includes('multipart/form-data')) {
    res.status(400).json({ ok: false, error: 'Expected multipart/form-data with an image file.' });
    return;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let exceededLimit = false;
  let fileReceived = false;
  let detectedExt = '';
  let responded = false;

  const fail = (status: number, error: string) => {
    if (responded) return;
    responded = true;
    res.status(status).json({ ok: false, error });
  };

  const busboy = Busboy({
    headers: req.headers,
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 10 },
  });

  busboy.on('file', (_fieldName, stream, info) => {
    fileReceived = true;
    const rawExt = path.extname(info.filename || '').toLowerCase();
    const mimeExt = MIME_TO_EXT[(info.mimeType || '').toLowerCase()] || '';
    detectedExt = ALLOWED_IMAGE_EXTS.has(rawExt) ? rawExt : mimeExt;

    if (!detectedExt || !ALLOWED_IMAGE_EXTS.has(detectedExt)) {
      stream.resume();
      fail(400, 'Unsupported image format. Allowed: png, jpg, jpeg, webp, gif.');
      return;
    }

    stream.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= MAX_PHOTO_BYTES) {
        chunks.push(chunk);
      }
    });

    stream.on('limit', () => {
      exceededLimit = true;
    });
  });

  busboy.on('error', (err: Error) => {
    fail(400, err.message);
  });

  busboy.on('finish', () => {
    if (responded) return;
    if (!fileReceived || chunks.length === 0) {
      fail(400, 'No image file uploaded.');
      return;
    }
    if (exceededLimit || totalBytes > MAX_PHOTO_BYTES) {
      fail(413, 'Image exceeds maximum size of 10 MB.');
      return;
    }

    try {
      fs.mkdirSync(PHOTOS_DIR, { recursive: true });
      removeExistingDevicePhotos(device.id);
      const fileName = `${device.id}${detectedExt}`;
      const fullPath = path.join(PHOTOS_DIR, fileName);
      fs.writeFileSync(fullPath, Buffer.concat(chunks));

      const updated = setDeviceOwnerPhoto(device.id, fileName);
      const ownerPhotoUrl = updated ? getDeviceOwnerPhotoUrl(updated) : `/api/devices/${encodeURIComponent(device.id)}/photo?v=${Date.now()}`;

      buildFleetSnapshot()
        .then((fleet) => broadcastFleetUpdate(fleet))
        .catch(() => {});

      responded = true;
      res.json({ ok: true, ownerPhotoUrl });
    } catch (err) {
      fail(500, err instanceof Error ? err.message : String(err));
    }
  });

  req.pipe(busboy);
});

router.get('/:id/photo', (req, res) => {
  const device = getDevice(req.params.id);
  if (!device || !device.ownerPhoto) {
    res.status(404).json({ ok: false, error: 'No owner photo configured for this device.' });
    return;
  }

  const safeName = path.basename(device.ownerPhoto);
  const fullPath = path.join(PHOTOS_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ ok: false, error: 'Owner photo file not found.' });
    return;
  }

  const ext = path.extname(safeName).toLowerCase();
  res.setHeader('Content-Type', EXT_TO_MIME[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(fullPath);
});

router.delete('/:id/photo', (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  try {
    removeExistingDevicePhotos(device.id);
    if (device.ownerPhoto) {
      const prevPath = path.join(PHOTOS_DIR, path.basename(device.ownerPhoto));
      if (fs.existsSync(prevPath)) {
        fs.unlinkSync(prevPath);
      }
    }
    setDeviceOwnerPhoto(device.id, null);

    buildFleetSnapshot()
      .then((fleet) => broadcastFleetUpdate(fleet))
      .catch(() => {});

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

export default router;
