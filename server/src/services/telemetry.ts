import fs from 'fs';
import os from 'os';
import { getLanUrls, getRustDeskStatus } from '../config';
import {
  listDevices,
  toFleetDevice,
  updateDeviceReachability,
  updateDeviceTelemetry,
} from '../store/devices';
import {
  DeviceConfig,
  DeviceTelemetry,
  DockerContainerInfo,
  FleetResponse,
  ServiceStatusInfo,
} from '../types';
import { execSshCommand, probeTcpPort } from './ssh';

export function formatUptime(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function numOrNull(val: string | undefined): number | null {
  if (!val) return null;
  const n = Number(val.trim());
  return Number.isFinite(n) ? n : null;
}

export async function buildFleetSnapshot(): Promise<FleetResponse> {
  const devices = listDevices();
  await Promise.all(
    devices.map(async (dev) => {
      if (dev.isHost) {
        updateDeviceReachability(dev.id, true, 0);
        return;
      }
      const probe = await probeTcpPort(dev.ip, dev.sshPort || 22, 800);
      updateDeviceReachability(dev.id, probe.online, probe.latencyMs);
    })
  );

  const fleetDevices = devices.map((d) => toFleetDevice(d));
  const onlineCount = fleetDevices.filter((d) => d.online).length;

  return {
    timestamp: new Date().toISOString(),
    lanUrls: getLanUrls(),
    onlineCount,
    totalCount: fleetDevices.length,
    rustdesk: getRustDeskStatus(),
    devices: fleetDevices,
  };
}

function computeCpuPercentFromStat(stat1Raw: string | undefined, stat2Raw: string | undefined): number | null {
  const parseLine = (raw: string | undefined): number[] | null => {
    if (!raw) return null;
    const parts = raw.trim().split(/\s+/);
    if (parts.length < 5 || !parts[0].startsWith('cpu')) return null;
    const nums = parts.slice(1).map((v) => Number(v));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    return nums;
  };
  const s1 = parseLine(stat1Raw);
  const s2 = parseLine(stat2Raw);
  if (!s1 || !s2) return null;
  const total1 = s1.reduce((acc, n) => acc + n, 0);
  const total2 = s2.reduce((acc, n) => acc + n, 0);
  const idle1 = (s1[3] || 0) + (s1[4] || 0);
  const idle2 = (s2[3] || 0) + (s2[4] || 0);
  const dt = total2 - total1;
  const di = idle2 - idle1;
  if (dt <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((dt - di) / dt) * 1000) / 10));
}

function parseServerLabTelemetry(device: DeviceConfig, stdout: string): DeviceTelemetry {
  const sections: Record<string, string> = {};
  let currentKey = '';
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.match(/^===([A-Z0-9_]+)===$/);
    if (match) {
      currentKey = match[1];
      sections[currentKey] = '';
    } else if (currentKey) {
      sections[currentKey] += (sections[currentKey] ? '\n' : '') + rawLine;
    }
  }

  const cpuRaw = numOrNull(sections.CPU_TEMP);
  const gpuRaw = numOrNull(sections.GPU_TEMP);
  const hddRaw = numOrNull(sections.HDD_TEMP);
  const cpuTempC = cpuRaw !== null ? Math.round((cpuRaw > 1000 ? cpuRaw / 1000 : cpuRaw) * 10) / 10 : null;
  const gpuTempC = gpuRaw !== null ? Math.round((gpuRaw > 1000 ? gpuRaw / 1000 : gpuRaw) * 10) / 10 : null;
  const hddTempC = hddRaw !== null ? Math.round((hddRaw > 1000 ? hddRaw / 1000 : hddRaw) * 10) / 10 : null;

  const freqKHz = numOrNull(sections.CPU_FREQ);
  const cpuFreqMHz = freqKHz !== null ? Math.round(freqKHz / 1000) : null;
  const cpuGovernor = sections.CPU_GOV?.trim() || null;

  const cpuPercent = computeCpuPercentFromStat(sections.STAT1, sections.STAT2) ?? numOrNull(sections.CPU_PCT);

  // RAM: "Mem: total used free ..." in MB
  let ramUsedMB: number | null = null;
  let ramTotalMB: number | null = null;
  let ramPercent: number | null = null;
  const ramParts = (sections.RAM || '').trim().split(/\s+/);
  if (ramParts.length >= 3) {
    ramTotalMB = numOrNull(ramParts[1]);
    ramUsedMB = numOrNull(ramParts[2]);
    if (ramTotalMB && ramUsedMB !== null && ramTotalMB > 0) {
      ramPercent = Math.round((ramUsedMB / ramTotalMB) * 1000) / 10;
    }
  }

  // DISK: "filesystem size_bytes used_bytes avail_bytes pct mount"
  let diskMount: string | null = '/DATA';
  let diskUsedGB: number | null = null;
  let diskTotalGB: number | null = null;
  let diskPercent: number | null = null;
  const diskLines = (sections.DISK || '').trim().split(/\r?\n/).filter(Boolean);
  if (diskLines.length > 0) {
    const parts = diskLines[diskLines.length - 1].trim().split(/\s+/);
    if (parts.length >= 6) {
      const totalB = numOrNull(parts[1]);
      const usedB = numOrNull(parts[2]);
      const pctStr = parts[4].replace('%', '');
      diskTotalGB = totalB !== null ? Math.round((totalB / 1024 ** 3) * 10) / 10 : null;
      diskUsedGB = usedB !== null ? Math.round((usedB / 1024 ** 3) * 10) / 10 : null;
      diskPercent = numOrNull(pctStr);
      diskMount = parts[5] || '/DATA';
    }
  }

  const uptimeSec = numOrNull((sections.UPTIME || '').trim().split(/\s+/)[0]);

  let loadAvg: [number, number, number] | null = null;
  const loadParts = (sections.LOAD || '').trim().split(/\s+/);
  if (loadParts.length >= 3) {
    const l1 = numOrNull(loadParts[0]);
    const l5 = numOrNull(loadParts[1]);
    const l15 = numOrNull(loadParts[2]);
    if (l1 !== null && l5 !== null && l15 !== null) {
      loadAvg = [l1, l5, l15];
    }
  }

  const containers: DockerContainerInfo[] = [];
  for (const line of (sections.DOCKER || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|')) continue;
    const [name, status, stateRaw, image] = trimmed.split('|');
    if (!name) continue;
    const s = (stateRaw || '').toLowerCase();
    const state: DockerContainerInfo['state'] =
      s === 'running' || s === 'exited' || s === 'restarting' || s === 'paused' ? s : 'other';
    containers.push({
      name: name.trim(),
      status: (status || '').trim(),
      state,
      image: (image || '').trim(),
      protected: false,
    });
  }

  const services: ServiceStatusInfo[] = [];
  for (const line of (sections.SERVICES || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('=')) continue;
    const [name, status] = trimmed.split('=');
    const st = (status || 'unknown').trim();
    services.push({
      name: name.trim(),
      status: st,
      active: st === 'active',
    });
  }

  return {
    deviceId: device.id,
    online: true,
    collectedAt: new Date().toISOString(),
    os: device.os,
    cpuPercent,
    cpuFreqMHz,
    cpuGovernor,
    cpuTempC,
    gpuTempC,
    hddTempC,
    ramUsedMB,
    ramTotalMB,
    ramPercent,
    diskMount,
    diskUsedGB,
    diskTotalGB,
    diskPercent,
    uptimeSec,
    uptimeHuman: formatUptime(uptimeSec),
    loadAvg,
    containers,
    services,
    activeMedia: null,
  };
}

function parseLinuxMintTelemetry(device: DeviceConfig, stdout: string): DeviceTelemetry {
  const sections: Record<string, string> = {};
  let currentKey = '';
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.match(/^===([A-Z0-9_]+)===$/);
    if (match) {
      currentKey = match[1];
      sections[currentKey] = '';
    } else if (currentKey) {
      sections[currentKey] += (sections[currentKey] ? '\n' : '') + rawLine;
    }
  }

  const cpuPercent = computeCpuPercentFromStat(sections.STAT1, sections.STAT2) ?? numOrNull(sections.CPU_PCT);
  const freqKHz = numOrNull(sections.CPU_FREQ);
  const cpuFreqMHz = freqKHz !== null ? Math.round(freqKHz / 1000) : null;
  const cpuTempRaw = numOrNull(sections.CPU_TEMP);
  const cpuTempC = cpuTempRaw !== null ? Math.round((cpuTempRaw > 1000 ? cpuTempRaw / 1000 : cpuTempRaw) * 10) / 10 : null;

  let ramUsedMB: number | null = null;
  let ramTotalMB: number | null = null;
  let ramPercent: number | null = null;
  const ramParts = (sections.RAM || '').trim().split(/\s+/);
  if (ramParts.length >= 3) {
    ramTotalMB = numOrNull(ramParts[1]);
    ramUsedMB = numOrNull(ramParts[2]);
    if (ramTotalMB && ramUsedMB !== null && ramTotalMB > 0) {
      ramPercent = Math.round((ramUsedMB / ramTotalMB) * 1000) / 10;
    }
  }

  let diskMount: string | null = '/';
  let diskUsedGB: number | null = null;
  let diskTotalGB: number | null = null;
  let diskPercent: number | null = null;
  const diskLines = (sections.DISK || '').trim().split(/\r?\n/).filter(Boolean);
  if (diskLines.length > 0) {
    const parts = diskLines[diskLines.length - 1].trim().split(/\s+/);
    if (parts.length >= 6) {
      const totalB = numOrNull(parts[1]);
      const usedB = numOrNull(parts[2]);
      diskTotalGB = totalB !== null ? Math.round((totalB / 1024 ** 3) * 10) / 10 : null;
      diskUsedGB = usedB !== null ? Math.round((usedB / 1024 ** 3) * 10) / 10 : null;
      diskPercent = numOrNull(parts[4].replace('%', ''));
      diskMount = parts[5] || '/';
    }
  }

  const uptimeSec = numOrNull((sections.UPTIME || '').trim().split(/\s+/)[0]);
  let loadAvg: [number, number, number] | null = null;
  const loadParts = (sections.LOAD || '').trim().split(/\s+/);
  if (loadParts.length >= 3) {
    const l1 = numOrNull(loadParts[0]);
    const l5 = numOrNull(loadParts[1]);
    const l15 = numOrNull(loadParts[2]);
    if (l1 !== null && l5 !== null && l15 !== null) {
      loadAvg = [l1, l5, l15];
    }
  }

  const mpvOut = (sections.MPV || '').trim();
  const watchOut = (sections.WATCH || '').trim();

  return {
    deviceId: device.id,
    online: true,
    collectedAt: new Date().toISOString(),
    os: device.os,
    cpuPercent,
    cpuFreqMHz,
    cpuGovernor: null,
    cpuTempC,
    gpuTempC: null,
    hddTempC: null,
    ramUsedMB,
    ramTotalMB,
    ramPercent,
    diskMount,
    diskUsedGB,
    diskTotalGB,
    diskPercent,
    uptimeSec,
    uptimeHuman: formatUptime(uptimeSec),
    loadAvg,
    activeMedia: {
      mpvRunning: mpvOut.length > 0,
      watchTrackerUp: watchOut === '1',
      details: mpvOut || undefined,
    },
  };
}

function parseWindowsTelemetry(device: DeviceConfig, stdout: string): DeviceTelemetry {
  const map: Record<string, string> = {};
  for (const line of stdout.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      map[line.slice(0, idx).trim().toUpperCase()] = line.slice(idx + 1).trim();
    }
  }

  const cpuPercent = numOrNull(map.CPU);
  const ramTotalMB = numOrNull(map.RAM_TOTAL_MB);
  const ramFreeMB = numOrNull(map.RAM_FREE_MB);
  const ramUsedMB =
    ramTotalMB !== null && ramFreeMB !== null ? Math.max(0, Math.round(ramTotalMB - ramFreeMB)) : null;
  const ramPercent =
    ramTotalMB && ramUsedMB !== null && ramTotalMB > 0
      ? Math.round((ramUsedMB / ramTotalMB) * 1000) / 10
      : null;

  const diskTotalGB = numOrNull(map.DISK_TOTAL_GB);
  const diskFreeGB = numOrNull(map.DISK_FREE_GB);
  const diskUsedGB =
    diskTotalGB !== null && diskFreeGB !== null
      ? Math.max(0, Math.round((diskTotalGB - diskFreeGB) * 10) / 10)
      : null;
  const diskPercent =
    diskTotalGB && diskUsedGB !== null && diskTotalGB > 0
      ? Math.round((diskUsedGB / diskTotalGB) * 100)
      : null;

  const uptimeSec = numOrNull(map.UPTIME_SEC);
  const mpvRunning = map.MPV === '1';
  const watchTrackerUp = map.WATCH === '1';

  return {
    deviceId: device.id,
    online: true,
    collectedAt: new Date().toISOString(),
    os: device.os,
    cpuPercent,
    cpuFreqMHz: numOrNull(map.CPU_MHZ),
    cpuGovernor: null,
    cpuTempC: null,
    gpuTempC: null,
    hddTempC: null,
    ramUsedMB,
    ramTotalMB,
    ramPercent,
    diskMount: map.DISK_DRIVE || 'C:',
    diskUsedGB,
    diskTotalGB,
    diskPercent,
    uptimeSec,
    uptimeHuman: formatUptime(uptimeSec),
    loadAvg: null,
    activeMedia:
      device.os === 'win8'
        ? { mpvRunning, watchTrackerUp }
        : null,
  };
}

async function collectLocalHostTelemetry(device: DeviceConfig): Promise<DeviceTelemetry> {
  const snapCpu = () => {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle;
    }
    return { idle, total, speedMHz: cpus[0]?.speed || null };
  };

  const s1 = snapCpu();
  await new Promise((r) => setTimeout(r, 150));
  const s2 = snapCpu();
  const dt = s2.total - s1.total;
  const di = s2.idle - s1.idle;
  const cpuPercent = dt > 0 ? Math.max(0, Math.min(100, Math.round(((dt - di) / dt) * 1000) / 10)) : 0;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramTotalMB = Math.round(totalMem / (1024 * 1024));
  const ramUsedMB = Math.max(0, Math.round((totalMem - freeMem) / (1024 * 1024)));
  const ramPercent = ramTotalMB > 0 ? Math.round((ramUsedMB / ramTotalMB) * 1000) / 10 : null;

  let diskMount: string | null = 'D:';
  let diskUsedGB: number | null = null;
  let diskTotalGB: number | null = null;
  let diskPercent: number | null = null;

  for (const drive of ['D:\\', 'C:\\']) {
    try {
      const st = fs.statfsSync(drive);
      const totalB = st.blocks * st.bsize;
      const freeB = st.bfree * st.bsize;
      const usedB = Math.max(0, totalB - freeB);
      if (totalB > 0) {
        diskMount = drive.slice(0, 2);
        diskTotalGB = Math.round((totalB / 1024 ** 3) * 10) / 10;
        diskUsedGB = Math.round((usedB / 1024 ** 3) * 10) / 10;
        diskPercent = Math.round((usedB / totalB) * 100);
        break;
      }
    } catch {
      // try next drive
    }
  }

  const uptimeSec = Math.floor(os.uptime());
  const telemetry: DeviceTelemetry = {
    deviceId: device.id,
    online: true,
    collectedAt: new Date().toISOString(),
    os: device.os,
    cpuPercent,
    cpuFreqMHz: s2.speedMHz,
    cpuGovernor: null,
    cpuTempC: null,
    gpuTempC: null,
    hddTempC: null,
    ramUsedMB,
    ramTotalMB,
    ramPercent,
    diskMount,
    diskUsedGB,
    diskTotalGB,
    diskPercent,
    uptimeSec,
    uptimeHuman: formatUptime(uptimeSec),
    loadAvg: null,
    activeMedia: null,
  };
  updateDeviceReachability(device.id, true, 0);
  updateDeviceTelemetry(device.id, telemetry);
  return telemetry;
}

export async function collectDeviceTelemetry(device: DeviceConfig): Promise<DeviceTelemetry> {
  if (device.isHost) {
    return collectLocalHostTelemetry(device);
  }

  const probe = await probeTcpPort(device.ip, device.sshPort || 22, 800);
  updateDeviceReachability(device.id, probe.online, probe.latencyMs);

  if (!probe.online) {
    const offlineTelemetry: DeviceTelemetry = {
      deviceId: device.id,
      online: false,
      collectedAt: new Date().toISOString(),
      error: `Device unreachable (${device.ip}:${device.sshPort})`,
      os: device.os,
      cpuPercent: null,
      cpuFreqMHz: null,
      cpuGovernor: null,
      cpuTempC: null,
      gpuTempC: null,
      hddTempC: null,
      ramUsedMB: null,
      ramTotalMB: null,
      ramPercent: null,
      diskMount: null,
      diskUsedGB: null,
      diskTotalGB: null,
      diskPercent: null,
      uptimeSec: null,
      uptimeHuman: null,
      loadAvg: null,
    };
    updateDeviceTelemetry(device.id, offlineTelemetry);
    return offlineTelemetry;
  }

  try {
    let telemetry: DeviceTelemetry;

    if (device.os === 'ubuntu') {
      // Single ultra-light nice -n 19 command for thermally capped AMD E2-2000 Server Lab
      const cmd = [
        'nice -n 19 sh -c \'',
        'echo "===CPU_TEMP==="; cat /sys/class/hwmon/hwmon2/temp1_input 2>/dev/null || echo "";',
        'echo "===GPU_TEMP==="; cat /sys/class/hwmon/hwmon3/temp1_input 2>/dev/null || echo "";',
        'echo "===HDD_TEMP==="; for h in /sys/class/hwmon/hwmon*; do [ "$(cat "$h/name" 2>/dev/null)" = "drivetemp" ] && cat "$h/temp1_input" 2>/dev/null && break; done;',
        'echo "===CPU_FREQ==="; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo "";',
        'echo "===CPU_GOV==="; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || echo "";',
        'echo "===STAT1==="; head -n 1 /proc/stat; sleep 0.35; echo "===STAT2==="; head -n 1 /proc/stat;',
        'echo "===RAM==="; free -m | awk "/^Mem:/ {print \\$1, \\$2, \\$3, \\$4}";',
        'echo "===DISK==="; df -B1 /DATA 2>/dev/null | tail -n 1 || df -B1 / | tail -n 1;',
        'echo "===UPTIME==="; cat /proc/uptime;',
        'echo "===LOAD==="; cat /proc/loadavg;',
        'echo "===DOCKER==="; docker ps -a --format "{{.Names}}|{{.Status}}|{{.State}}|{{.Image}}" 2>/dev/null || true;',
        'echo "===SERVICES==="; for s in smbd docker ssh casaos; do echo "$s=$(systemctl is-active $s 2>/dev/null || echo inactive)"; done',
        '\'',
      ].join(' ');

      const res = await execSshCommand(device, cmd, 10000);
      telemetry = parseServerLabTelemetry(device, res.stdout);
      if (res.timedOut) {
        telemetry.error = 'Partial telemetry (SSH command timed out)';
      }
    } else if (device.os === 'linux-mint') {
      const cmd = [
        'nice -n 19 sh -c \'',
        'echo "===STAT1==="; head -n 1 /proc/stat; sleep 0.35; echo "===STAT2==="; head -n 1 /proc/stat;',
        'echo "===CPU_FREQ==="; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo "";',
        'echo "===CPU_TEMP==="; cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo "";',
        'echo "===RAM==="; free -m | awk "/^Mem:/ {print \\$1, \\$2, \\$3, \\$4}";',
        'echo "===DISK==="; df -B1 /home 2>/dev/null | tail -n 1 || df -B1 / | tail -n 1;',
        'echo "===UPTIME==="; cat /proc/uptime;',
        'echo "===LOAD==="; cat /proc/loadavg;',
        'echo "===MPV==="; pgrep -a mpv 2>/dev/null | head -n 1 || true;',
        'echo "===WATCH==="; (ss -tln 2>/dev/null | grep -q ":18765" && echo 1) || echo 0',
        '\'',
      ].join(' ');

      const res = await execSshCommand(device, cmd, 10000);
      telemetry = parseLinuxMintTelemetry(device, res.stdout);
    } else {
      // Win7 / Win8: short non-hanging PowerShell one-liner with -InputFormat None
      const driveLetter = device.os === 'win8' ? 'D:' : 'C:';
      const psScript = [
        '$os=Get-WmiObject Win32_OperatingSystem;',
        '$cpu=Get-WmiObject Win32_Processor | Select-Object -First 1;',
        `$d=Get-WmiObject Win32_LogicalDisk -Filter "DeviceID='${driveLetter}'" | Select-Object -First 1;`,
        'if(-not $d){$d=Get-WmiObject Win32_LogicalDisk -Filter "DeviceID=\'C:\'" | Select-Object -First 1};',
        '$up=[int]((Get-Date)-$os.ConvertToDateTime($os.LastBootUpTime)).TotalSeconds;',
        'Write-Output ("CPU=" + $cpu.LoadPercentage);',
        'Write-Output ("CPU_MHZ=" + $cpu.CurrentClockSpeed);',
        'Write-Output ("RAM_TOTAL_MB=" + [math]::Round($os.TotalVisibleMemorySize/1024));',
        'Write-Output ("RAM_FREE_MB=" + [math]::Round($os.FreePhysicalMemory/1024));',
        'Write-Output ("DISK_DRIVE=" + $d.DeviceID);',
        'Write-Output ("DISK_TOTAL_GB=" + [math]::Round($d.Size/1GB,1));',
        'Write-Output ("DISK_FREE_GB=" + [math]::Round($d.FreeSpace/1GB,1));',
        'Write-Output ("UPTIME_SEC=" + $up);',
        '$mpv=if(Get-Process mpv,vlc -ErrorAction SilentlyContinue){1}else{0};',
        'Write-Output ("MPV=" + $mpv);',
      ].join(' ');

      const cmd = `powershell -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -Command "${psScript.replace(/"/g, '\\"')}"`;
      const res = await execSshCommand(device, cmd, device.os === 'win7' ? 8000 : 10000);
      telemetry = parseWindowsTelemetry(device, res.stdout);
      if (device.os === 'win8' && telemetry.activeMedia) {
        const wtProbe = await probeTcpPort(device.ip, 18765, 500);
        telemetry.activeMedia.watchTrackerUp = wtProbe.online;
      }
      if (res.timedOut) {
        telemetry.error = 'Windows telemetry command timed out';
      }
    }

    updateDeviceTelemetry(device.id, telemetry);
    return telemetry;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failedTelemetry: DeviceTelemetry = {
      deviceId: device.id,
      online: true,
      collectedAt: new Date().toISOString(),
      error: `SSH telemetry error: ${message}`,
      os: device.os,
      cpuPercent: null,
      cpuFreqMHz: null,
      cpuGovernor: null,
      cpuTempC: null,
      gpuTempC: null,
      hddTempC: null,
      ramUsedMB: null,
      ramTotalMB: null,
      ramPercent: null,
      diskMount: null,
      diskUsedGB: null,
      diskTotalGB: null,
      diskPercent: null,
      uptimeSec: null,
      uptimeHuman: null,
      loadAvg: null,
    };
    updateDeviceTelemetry(device.id, failedTelemetry);
    return failedTelemetry;
  }
}
