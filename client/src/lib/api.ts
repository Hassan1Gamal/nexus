import type {
  DeviceTelemetry,
  DirectoryListingResponse,
  FleetDevice,
  FleetResponse,
  ProcessListResponse,
  SubtitleFixResponse,
} from '../types';

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (!res.ok) {
      throw new Error(text || `HTTP ${res.status}`);
    }
    throw new Error('Invalid JSON response from Nexus server');
  }
  if (!res.ok) {
    const errObj = data as { error?: string; message?: string; hint?: string } | null;
    const msg = errObj?.error || errObj?.message || `Request failed (${res.status})`;
    const full = errObj?.hint ? `${msg} — ${errObj.hint}` : msg;
    throw new Error(full);
  }
  return data as T;
}

export function getWsUrl(path: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}

export async function fetchFleet(): Promise<FleetResponse> {
  const res = await fetch('/api/fleet', { cache: 'no-store' });
  return parseJson<FleetResponse>(res);
}

export async function fetchTelemetry(deviceId: string): Promise<DeviceTelemetry> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/telemetry`, {
    cache: 'no-store',
  });
  return parseJson<DeviceTelemetry>(res);
}

export async function patchDevice(
  deviceId: string,
  payload: Partial<{
    rustdeskId: string;
    macAddress: string;
    defaultDropDir: string;
    mediaDirs: string[];
    ip: string;
    sshUser: string;
    sshPort: number;
  }>
): Promise<{ ok: boolean; device: FleetDevice }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson<{ ok: boolean; device: FleetDevice }>(res);
}

export async function connectDevice(
  deviceId: string,
  opts: { mode?: 'control' | 'files'; pip?: boolean; targetOverride?: string } = {}
): Promise<{ ok: boolean; launched: boolean; mode: string; pip: boolean; target: string; pid?: number }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: opts.mode ?? 'control',
      pip: opts.pip ?? false,
      ...(opts.targetOverride ? { targetOverride: opts.targetOverride } : {}),
    }),
  });
  return parseJson(res);
}

export async function wakeDevice(
  deviceId: string,
  macAddress?: string
): Promise<{ ok: boolean; deviceId: string; macAddress: string; packetsSent: number; broadcastTargets: string[] }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/wake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(macAddress ? { macAddress } : {}),
  });
  return parseJson(res);
}

export async function sendPowerAction(
  deviceId: string,
  payload:
    | { action: 'lock' | 'sleep' | 'restart' }
    | { action: 'docker'; container: string; dockerAction: 'start' | 'stop' | 'restart' }
): Promise<{ ok: boolean; action: string; output?: string }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/power`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export type NoteSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';
export type NoteColorTheme = 'blush' | 'white' | 'amber' | 'emerald' | 'rose';

export interface SendNotePayload {
  title?: string;
  message: string;
  size?: NoteSize;
  fontSize?: number;
  bold?: boolean;
  colorTheme?: NoteColorTheme;
  durationSec?: number;
}

export async function sendToastNotification(
  deviceId: string,
  payload: SendNotePayload
): Promise<{ ok: boolean; delivered: boolean; method: string }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/toast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function fetchAndroidConfig(): Promise<{
  serverIp: string | null;
  tailscaleIp: string | null;
  publicKey: string | null;
  defaultUnattendedPassword: string | null;
}> {
  const res = await fetch('/api/android/config', { cache: 'no-store' });
  return parseJson(res);
}

export async function fetchProcesses(deviceId: string): Promise<ProcessListResponse> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/processes`, {
    cache: 'no-store',
  });
  return parseJson<ProcessListResponse>(res);
}

export async function killProcess(
  deviceId: string,
  pid: number,
  name: string
): Promise<{ ok: boolean; killed: { pid: number; name: string } }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/processes/kill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pid, name }),
  });
  return parseJson(res);
}

export async function listFiles(deviceId: string, dirPath?: string): Promise<DirectoryListingResponse> {
  const qs = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/files${qs}`, {
    cache: 'no-store',
  });
  return parseJson<DirectoryListingResponse>(res);
}

export function getFileDownloadUrl(deviceId: string, remotePath: string): string {
  return `/api/devices/${encodeURIComponent(deviceId)}/files/download?path=${encodeURIComponent(remotePath)}`;
}

export function getInstallerDownloadUrl(deviceId: string): string {
  return `/api/devices/${encodeURIComponent(deviceId)}/installer`;
}

export async function deleteRemoteFile(
  deviceId: string,
  remotePath: string
): Promise<{ ok: boolean; deletedPath: string }> {
  const res = await fetch(
    `/api/devices/${encodeURIComponent(deviceId)}/files?path=${encodeURIComponent(remotePath)}`,
    { method: 'DELETE' }
  );
  return parseJson(res);
}

export interface UploadResult {
  ok: boolean;
  transferId: string;
  files: Array<{
    fileName: string;
    remotePath: string;
    sizeBytes: number;
    durationMs: number;
    avgSpeedMBps: number;
  }>;
}

export function uploadFileStreaming(
  deviceId: string,
  file: File,
  targetDir: string,
  transferId: string,
  onClientProgress?: (loaded: number, total: number, speedMBps: number, etaSec: number | null) => void
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const url = `/api/devices/${encodeURIComponent(deviceId)}/files/upload?dir=${encodeURIComponent(targetDir)}&transferId=${encodeURIComponent(transferId)}`;
    xhr.open('POST', url, true);

    const startTime = performance.now();

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable || !onClientProgress) return;
      const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.05);
      const speedBps = ev.loaded / elapsedSec;
      const speedMBps = speedBps / (1024 * 1024);
      const remaining = ev.total - ev.loaded;
      const etaSec = speedBps > 0 ? remaining / speedBps : null;
      onClientProgress(ev.loaded, ev.total, speedMBps, etaSec);
    };

    xhr.onload = () => {
      try {
        const data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data as UploadResult);
        } else {
          reject(new Error(data?.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while streaming file'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));

    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export async function fixSubtitleFromFile(params: {
  file: File;
  offsetMs: number;
  pushDeviceId?: string;
  pushDir?: string;
  outputFileName?: string;
}): Promise<SubtitleFixResponse> {
  const form = new FormData();
  form.append('file', params.file, params.file.name);
  form.append('offsetMs', String(params.offsetMs));
  if (params.pushDeviceId) form.append('pushDeviceId', params.pushDeviceId);
  if (params.pushDir) form.append('pushDir', params.pushDir);
  if (params.outputFileName) form.append('outputFileName', params.outputFileName);

  const res = await fetch('/api/subtitles/fix', {
    method: 'POST',
    body: form,
  });
  return parseJson<SubtitleFixResponse>(res);
}

export async function fixSubtitleFromJson(payload: {
  content?: string;
  base64?: string;
  deviceId?: string;
  remotePath?: string;
  offsetMs: number;
  pushDeviceId?: string;
  pushDir?: string;
  outputFileName?: string;
  overwriteRemote?: boolean;
}): Promise<SubtitleFixResponse> {
  const res = await fetch('/api/subtitles/fix', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson<SubtitleFixResponse>(res);
}

export async function deployRustDesk(
  deviceId: string
): Promise<{ ok: boolean; deployId: string; rustdeskId?: string; logs?: string[] }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/deploy-rustdesk`, {
    method: 'POST',
  });
  return parseJson(res);
}

export async function uploadDevicePhoto(
  deviceId: string,
  file: File
): Promise<{ ok: boolean; ownerPhotoUrl: string }> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/photo`, {
    method: 'POST',
    body: form,
  });
  return parseJson(res);
}

export async function deleteDevicePhoto(deviceId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/photo`, {
    method: 'DELETE',
  });
  return parseJson(res);
}
