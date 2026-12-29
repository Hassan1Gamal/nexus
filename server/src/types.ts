export type DeviceChassis = 'samsung' | 'dell-dark' | 'import-silver' | 'dell-starlight' | 'legion';
export type DeviceOS = 'ubuntu' | 'win7' | 'win8' | 'win11' | 'linux-mint';

export interface WebServiceLink {
  name: string;
  url: string;
}

export interface DeviceConfig {
  id: string;
  name: string;
  chassis: DeviceChassis;
  role: string;
  os: DeviceOS;
  ip: string;
  tailscaleIp?: string;
  sshUser: string;
  sshPort: number;
  specs: string;
  defaultDropDir: string;
  mediaDirs?: string[];
  webServices?: WebServiceLink[];
  protectNotes?: string;
  sshQuirks?: string;
  rustdeskId?: string;
  macAddress?: string;
  ownerPhoto?: string | null;
  isHost?: boolean;
  mobileOnly?: boolean;
}

export interface DockerContainerInfo {
  name: string;
  status: string;
  state: 'running' | 'exited' | 'restarting' | 'paused' | 'other';
  image: string;
  protected: boolean;
}

export interface ServiceStatusInfo {
  name: string;
  status: string;
  active: boolean;
}

export interface ActiveMediaInfo {
  mpvRunning: boolean;
  watchTrackerUp: boolean;
  details?: string;
}

export interface DeviceTelemetry {
  deviceId: string;
  online: boolean;
  collectedAt: string;
  error?: string;
  os: DeviceOS;
  cpuPercent: number | null;
  cpuFreqMHz: number | null;
  cpuGovernor: string | null;
  cpuTempC: number | null;
  gpuTempC: number | null;
  hddTempC: number | null;
  ramUsedMB: number | null;
  ramTotalMB: number | null;
  ramPercent: number | null;
  diskMount: string | null;
  diskUsedGB: number | null;
  diskTotalGB: number | null;
  diskPercent: number | null;
  uptimeSec: number | null;
  uptimeHuman: string | null;
  loadAvg: [number, number, number] | null;
  containers?: DockerContainerInfo[];
  services?: ServiceStatusInfo[];
  activeMedia?: ActiveMediaInfo | null;
}

export interface FleetDevice extends DeviceConfig {
  online: boolean;
  latencyMs: number | null;
  lastSeen: string | null;
  telemetry: DeviceTelemetry | null;
  ownerPhotoUrl?: string | null;
}

export interface RustDeskStatus {
  configured: boolean;
  serverIp: string | null;
  tailscaleIp: string | null;
  hasPublicKey: boolean;
  localClientFound: boolean;
  localRustDeskPath: string | null;
}

export interface FleetResponse {
  timestamp: string;
  lanUrls: string[];
  onlineCount: number;
  totalCount: number;
  rustdesk: RustDeskStatus;
  devices: FleetDevice[];
}

export interface ProcessInfo {
  pid: number;
  name: string;
  cpuPercent: number;
  memMB: number;
  user: string;
  protected: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtime: string;
  ext: string;
}

export interface DirectoryListingResponse {
  deviceId: string;
  path: string;
  parentPath: string | null;
  bookmarks: Array<{ label: string; path: string }>;
  entries: FileEntry[];
}

export interface TransferProgressEvent {
  transferId: string;
  deviceId: string;
  fileName: string;
  direction: 'upload' | 'download';
  bytesSent: number;
  totalBytes: number;
  percent: number;
  speedMBps: number;
  etaSec: number | null;
}

export interface SubtitlePreviewCue {
  index: number;
  beforeTime: string;
  afterTime: string;
  beforeText: string;
  afterText: string;
}

export interface SubtitleFixResponse {
  ok: boolean;
  detectedEncoding: string;
  mojibakeRepaired: boolean;
  offsetMs: number;
  cueCount: number;
  preview: SubtitlePreviewCue[];
  fixedFileName: string;
  fixedBase64: string;
  fixedContent: string;
  pushed?: {
    deviceId: string;
    remotePath: string;
  };
}

export interface RustDeskInfraConfig {
  serverIp?: string;
  tailscaleIp?: string;
  publicKey?: string;
  localRustDeskPath?: string;
  defaultUnattendedPassword?: string;
  clientReleases?: Record<string, unknown>;
}

export type NoteSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';
export type NoteColorTheme = 'blush' | 'white' | 'amber' | 'emerald' | 'rose';

export interface NoteToastPayload {
  title?: string;
  message: string;
  size?: NoteSize;
  fontSize?: number;
  bold?: boolean;
  colorTheme?: NoteColorTheme;
  textColor?: string;
  bgColor?: string;
  durationSec?: number;
}
