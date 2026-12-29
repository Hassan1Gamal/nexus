import fs from 'fs';
import path from 'path';
import { DEVICES_JSON_PATH, PHOTOS_DIR } from '../config';
import { DeviceConfig, DeviceTelemetry, FleetDevice } from '../types';

interface RuntimeDeviceState {
  online: boolean;
  latencyMs: number | null;
  lastSeen: string | null;
  telemetry: DeviceTelemetry | null;
}

let cachedDevices: DeviceConfig[] = [];
let cachedMtimeMs = 0;
const runtimeState = new Map<string, RuntimeDeviceState>();

function ensureLoaded(): DeviceConfig[] {
  try {
    const mtimeMs = fs.statSync(DEVICES_JSON_PATH).mtimeMs;
    if (cachedDevices.length === 0 || mtimeMs !== cachedMtimeMs) {
      reloadDevices();
    }
  } catch {
    if (cachedDevices.length === 0) {
      reloadDevices();
    }
  }
  return cachedDevices;
}

export function reloadDevices(): DeviceConfig[] {
  const stat = fs.statSync(DEVICES_JSON_PATH);
  const raw = fs.readFileSync(DEVICES_JSON_PATH, 'utf8');
  cachedDevices = JSON.parse(raw) as DeviceConfig[];
  cachedMtimeMs = stat.mtimeMs;
  return cachedDevices;
}

export function listDevices(): DeviceConfig[] {
  return ensureLoaded().map((d) => ({ ...d }));
}

export function getDevice(id: string): DeviceConfig | undefined {
  const found = ensureLoaded().find((d) => d.id === id);
  return found ? { ...found } : undefined;
}

export function getDeviceRuntime(id: string): RuntimeDeviceState {
  return (
    runtimeState.get(id) || {
      online: false,
      latencyMs: null,
      lastSeen: null,
      telemetry: null,
    }
  );
}

export function updateDeviceReachability(id: string, online: boolean, latencyMs: number | null): void {
  const prev = getDeviceRuntime(id);
  runtimeState.set(id, {
    ...prev,
    online,
    latencyMs: online ? latencyMs : null,
    lastSeen: online ? new Date().toISOString() : prev.lastSeen,
  });
}

export function updateDeviceTelemetry(id: string, telemetry: DeviceTelemetry): void {
  const prev = getDeviceRuntime(id);
  runtimeState.set(id, {
    ...prev,
    online: telemetry.online,
    lastSeen: telemetry.online ? telemetry.collectedAt : prev.lastSeen,
    telemetry,
  });
}

export function getDeviceOwnerPhotoUrl(device: DeviceConfig): string | null {
  if (!device.ownerPhoto) return null;
  const safeName = path.basename(device.ownerPhoto);
  const fullPath = path.join(PHOTOS_DIR, safeName);
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return null;
    return `/api/devices/${encodeURIComponent(device.id)}/photo?v=${Math.floor(stat.mtimeMs)}`;
  } catch {
    return null;
  }
}

export function toFleetDevice(device: DeviceConfig): FleetDevice {
  const rt = getDeviceRuntime(device.id);
  return {
    ...device,
    online: rt.online,
    latencyMs: rt.latencyMs,
    lastSeen: rt.lastSeen,
    telemetry: rt.telemetry,
    ownerPhotoUrl: getDeviceOwnerPhotoUrl(device),
  };
}

export function setDeviceOwnerPhoto(id: string, filename: string | null): DeviceConfig | null {
  const devices = ensureLoaded();
  const idx = devices.findIndex((d) => d.id === id);
  if (idx === -1) return null;
  const updated: DeviceConfig = { ...devices[idx], ownerPhoto: filename };
  devices[idx] = updated;
  persistDevices(devices);
  return { ...updated };
}

export interface DevicePatchInput {
  rustdeskId?: string;
  macAddress?: string;
  defaultDropDir?: string;
  mediaDirs?: string[];
  ip?: string;
  sshUser?: string;
  sshPort?: number;
}

export function patchDevice(id: string, patch: DevicePatchInput): DeviceConfig | null {
  const devices = ensureLoaded();
  const idx = devices.findIndex((d) => d.id === id);
  if (idx === -1) return null;

  const current = { ...devices[idx] };

  if (typeof patch.rustdeskId === 'string') {
    current.rustdeskId = patch.rustdeskId.trim();
  }
  if (typeof patch.macAddress === 'string') {
    const cleaned = patch.macAddress.trim().replace(/-/g, ':').toUpperCase();
    current.macAddress = cleaned;
  }
  if (typeof patch.defaultDropDir === 'string' && patch.defaultDropDir.trim()) {
    current.defaultDropDir = patch.defaultDropDir.trim();
  }
  if (Array.isArray(patch.mediaDirs)) {
    current.mediaDirs = patch.mediaDirs
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim());
  }
  if (typeof patch.ip === 'string' && patch.ip.trim()) {
    current.ip = patch.ip.trim();
  }
  if (typeof patch.sshUser === 'string' && patch.sshUser.trim()) {
    current.sshUser = patch.sshUser.trim();
  }
  if (typeof patch.sshPort === 'number' && Number.isInteger(patch.sshPort) && patch.sshPort > 0 && patch.sshPort <= 65535) {
    current.sshPort = patch.sshPort;
  }

  devices[idx] = current;
  persistDevices(devices);
  return { ...current };
}

function persistDevices(devices: DeviceConfig[]): void {
  const dir = path.dirname(DEVICES_JSON_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${DEVICES_JSON_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(devices, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, DEVICES_JSON_PATH);
}
