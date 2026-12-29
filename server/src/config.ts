import fs from 'fs';
import os from 'os';
import path from 'path';
import { RustDeskInfraConfig, RustDeskStatus } from './types';

// Resolve from server/dist or server/src back to nexus root
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const NEXUS_ROOT = path.resolve(SERVER_ROOT, '..');
export const SHARED_DIR = path.join(NEXUS_ROOT, 'shared');
export const DEVICES_JSON_PATH = path.join(SHARED_DIR, 'devices.json');
export const PHOTOS_DIR = path.join(SHARED_DIR, 'photos');
export const ANDROID_APK_PATH = path.join(NEXUS_ROOT, 'mobile', 'Nexus.apk');
export const RUSTDESK_ANDROID_APK_PATH = path.join(NEXUS_ROOT, 'bin', 'rustdesk', 'rustdesk-android.apk');
export const INFRA_DIR = path.join(NEXUS_ROOT, 'infra');
export const RUSTDESK_CONFIG_PATH = path.join(INFRA_DIR, 'rustdesk-config.json');
export const DEPLOY_DIR = path.join(INFRA_DIR, 'deploy');
export const CLIENT_DIST_DIR = path.join(NEXUS_ROOT, 'client', 'dist');

export const PORT = Number(process.env.NEXUS_PORT || 3780);
export const HOST = process.env.NEXUS_HOST || '0.0.0.0';

export function getLanUrls(): string[] {
  const ips: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
        ips.push(addr.address);
      }
    }
  }
  const priority = (ip: string) => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (ip.startsWith('100.')) return 2; // Tailscale
    return 3;
  };
  ips.sort((a, b) => priority(a) - priority(b));
  const urls = ips.map((ip) => `http://${ip}:${PORT}`);
  return urls.length > 0 ? urls : [`http://localhost:${PORT}`];
}

export function loadRustDeskConfig(): RustDeskInfraConfig | null {
  try {
    if (!fs.existsSync(RUSTDESK_CONFIG_PATH)) {
      return null;
    }
    const raw = fs.readFileSync(RUSTDESK_CONFIG_PATH, 'utf8');
    return JSON.parse(raw) as RustDeskInfraConfig;
  } catch {
    return null;
  }
}

export function resolveLocalRustDeskPath(config?: RustDeskInfraConfig | null): string | null {
  const candidates: string[] = [];
  if (config?.localRustDeskPath) {
    candidates.push(config.localRustDeskPath);
  }
  candidates.push(
    path.join(NEXUS_ROOT, 'bin', 'rustdesk', 'rustdesk.exe'),
    'C:\\Program Files\\RustDesk\\rustdesk.exe',
    'C:\\Program Files (x86)\\RustDesk\\rustdesk.exe',
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'RustDesk', 'rustdesk.exe')
  );

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function getRustDeskStatus(): RustDeskStatus {
  const config = loadRustDeskConfig();
  const localPath = resolveLocalRustDeskPath(config);
  return {
    configured: Boolean(config?.serverIp && config?.publicKey),
    serverIp: config?.serverIp || null,
    tailscaleIp: config?.tailscaleIp || null,
    hasPublicKey: Boolean(config?.publicKey && config.publicKey.trim().length > 10),
    localClientFound: Boolean(localPath),
    localRustDeskPath: localPath,
  };
}
