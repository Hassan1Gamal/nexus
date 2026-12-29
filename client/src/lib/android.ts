import type { FleetDevice } from '../types';
import { connectDevice } from './api';

export interface NexusAndroidBridge {
  isAndroid(): boolean;
  connectRustDesk(rustdeskId: string, ip: string, deviceName: string): void;
  copyText(text: string): void;
  openExternal(url: string): void;
  openServerSettings(): void;
  vibrate(): void;
  getAppVersion(): string;
}

declare global {
  interface Window {
    NexusAndroid?: NexusAndroidBridge;
  }
}

export function isAndroidApp(): boolean {
  try {
    return Boolean(typeof window !== 'undefined' && window.NexusAndroid?.isAndroid?.());
  } catch {
    return false;
  }
}

export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function triggerAndroidHaptic(): void {
  try {
    window.NexusAndroid?.vibrate?.();
  } catch {
    // Ignore when bridge unavailable
  }
}

export async function launchRemoteControl(
  device: FleetDevice,
  pip: boolean
): Promise<{ mode: 'android' | 'mobile-uri' | 'desktop'; message: string }> {
  const target = (device.rustdeskId && device.rustdeskId.trim()) || device.ip;

  if (isAndroidApp()) {
    triggerAndroidHaptic();
    window.NexusAndroid!.connectRustDesk(target, device.ip, device.name);
    return { mode: 'android', message: `Opening ${device.name} in RustDesk` };
  }

  if (isMobileBrowser()) {
    window.location.href = `rustdesk://connection/new/${encodeURIComponent(target)}`;
    return { mode: 'mobile-uri', message: `Opening ${device.name} in RustDesk` };
  }

  await connectDevice(device.id, { mode: 'control', pip });
  return {
    mode: 'desktop',
    message: pip ? 'PiP View opened' : 'Connected',
  };
}
