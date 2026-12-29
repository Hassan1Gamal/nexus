import type { DeviceOS, ProcessInfo } from '../types';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || Number.isNaN(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[i]}`;
}

export function formatMB(mb: number | null | undefined): string {
  if (mb == null || Number.isNaN(mb)) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  if (m < 60) return `${m}m ${s.toString().padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatOffsetMs(ms: number): string {
  if (ms === 0) return '0.0s';
  const sign = ms > 0 ? '+' : '-';
  const abs = Math.abs(ms);
  return `${sign}${(abs / 1000).toFixed(1)}s`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function getShortOsName(os: DeviceOS): string {
  switch (os) {
    case 'ubuntu':
      return 'Ubuntu';
    case 'win7':
      return 'Windows 7';
    case 'win8':
      return 'Windows 8.1';
    case 'win11':
      return 'Windows 11';
    case 'linux-mint':
      return 'Mint 22.3';
    default:
      return 'Home OS';
  }
}

export function getFileKind(
  name: string,
  isDir: boolean
): 'dir' | 'video' | 'subtitle' | 'audio' | 'archive' | 'code' | 'file' {
  if (isDir) return 'dir';
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['mkv', 'mp4', 'avi', 'mov', 'webm', 'm4v', 'ts'].includes(ext)) return 'video';
  if (['srt', 'ass', 'ssa', 'vtt', 'sub'].includes(ext)) return 'subtitle';
  if (['mp3', 'flac', 'wav', 'aac', 'm4a', 'ogg'].includes(ext)) return 'audio';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'iso'].includes(ext)) return 'archive';
  if (['json', 'ts', 'js', 'sh', 'ps1', 'yml', 'yaml', 'conf', 'log', 'txt', 'md'].includes(ext))
    return 'code';
  return 'file';
}

export function getFriendlyServiceName(containerName: string): { label: string; subtitle: string } {
  const key = containerName.toLowerCase();
  if (key.includes('emby')) return { label: 'Media Server', subtitle: 'Movies & TV streaming' };
  if (key.includes('motioneye')) return { label: 'Home Cameras', subtitle: 'Live camera view' };
  if (key.includes('mediamtx')) return { label: 'Camera Streams', subtitle: 'Video stream bridge' };
  if (key.includes('ntfy')) return { label: 'Notifications', subtitle: 'Home alerts' };
  if (key === 'hbbs' || key === 'hbbr' || key.includes('rustdesk'))
    return { label: key === 'hbbr' ? 'Remote Relay' : 'Remote Engine', subtitle: 'Screen sharing service' };
  if (key.includes('telegram')) return { label: 'Assistant Bot', subtitle: 'Messaging helper' };
  if (key.includes('klue')) return { label: 'Smart Hub', subtitle: 'Home automation' };
  if (key.includes('qbittorrent')) return { label: 'Downloads', subtitle: 'Media downloader' };
  const clean = containerName.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { label: clean, subtitle: 'Home service' };
}

const IGNORED_PROCESS_PATTERNS = [
  /^kworker/i,
  /^ksoftirqd/i,
  /^kswapd/i,
  /^kcompactd/i,
  /^migration/i,
  /^rcu_/i,
  /^watchdog/i,
  /^cpuhp/i,
  /^irq\//i,
  /^scsi_/i,
  /^jbd2/i,
  /^ext4/i,
  /^systemd/i,
  /^dbus/i,
  /^gvfs/i,
  /^at-spi/i,
  /^xdg-/i,
  /^pipewire/i,
  /^wireplumber/i,
  /^pulseaudio/i,
  /^polkit/i,
  /^udisks/i,
  /^upower/i,
  /^accounts-daemon/i,
  /^networkmanager/i,
  /^wpa_supplicant/i,
  /^avahi/i,
  /^cron/i,
  /^rsyslog/i,
  /^containerd/i,
  /^dockerd/i,
  /^sshd/i,
  /^sftp-server/i,
  /^svchost/i,
  /^csrss/i,
  /^wininit/i,
  /^winlogon/i,
  /^lsass/i,
  /^services$/i,
  /^smss$/i,
  /^idle$/i,
  /^system$/i,
  /^registry$/i,
  /^fontdrvhost/i,
  /^dwm$/i,
  /^conhost/i,
  /^runtimebroker/i,
  /^searchindexer/i,
  /^spoolsv/i,
  /^lightdm/i,
  /^xorg$/i,
  /^xfconfd/i,
  /^xfsettingsd/i,
  /^upstart/i,
  /^ps$/i,
];

export interface FriendlyAppItem {
  id: string;
  pid: number;
  rawName: string;
  label: string;
  cpuPercent: number;
  memMB: number;
  protected: boolean;
}

export function mapFriendlyApps(processes: ProcessInfo[]): FriendlyAppItem[] {
  const friendly: FriendlyAppItem[] = [];

  for (const proc of processes) {
    const cleanRaw = proc.name.replace(/\.exe$/i, '').trim();
    if (!cleanRaw) continue;
    if (IGNORED_PROCESS_PATTERNS.some((rx) => rx.test(cleanRaw))) continue;

    const lower = cleanRaw.toLowerCase();
    let label = '';

    if (lower.includes('mpv')) label = 'Media Player';
    else if (lower.includes('vlc')) label = 'VLC Player';
    else if (lower.includes('mpc-hc') || lower.includes('mpc-be')) label = 'Media Player Classic';
    else if (lower.includes('chrome') || lower.includes('chromium')) label = 'Web Browser';
    else if (lower.includes('brave')) label = 'Brave Browser';
    else if (lower.includes('firefox')) label = 'Firefox';
    else if (lower.includes('msedge') || lower === 'edge') label = 'Edge Browser';
    else if (lower.includes('rustdesk')) label = 'Remote Control';
    else if (lower === 'nemo' || lower === 'thunar' || lower === 'dolphin') label = 'File Manager';
    else if (lower === 'explorer') label = 'Desktop';
    else if (lower === 'xfwm4' || lower === 'xfdesktop' || lower === 'xfce4-panel' || lower === 'cinnamon')
      label = 'Desktop';
    else if (lower === 'smbd' || lower === 'nmbd') label = 'File Sharing';
    else if (lower.includes('watch-tracker') || lower.includes('watch_tracker')) label = 'Watch Tracker';
    else if (lower.includes('sawtak')) label = 'Voice Assistant';
    else if (lower.includes('emby')) label = 'Media Server';
    else if (lower.includes('motioneye') || lower.includes('motion')) label = 'Home Cameras';
    else if (lower.includes('qbittorrent')) label = 'Downloads';
    else if (lower.includes('code')) label = 'Code Editor';
    else if (lower.includes('discord')) label = 'Discord';
    else if (lower.includes('telegram')) label = 'Telegram';
    else if (lower.includes('spotify')) label = 'Music';
    else if (lower.includes('libreoffice') || lower.includes('soffice')) label = 'Documents';
    else if (lower.includes('python')) label = 'Background Helper';
    else if (lower.includes('bash') || lower.includes('zsh') || lower.includes('powershell') || lower === 'cmd')
      label = 'Terminal Session';
    else {
      // Skip obscure tiny helper binaries that are 0% CPU and < 12MB
      if (proc.cpuPercent < 0.2 && proc.memMB < 12) continue;
      label = cleanRaw.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    }

    // Deduplicate identical friendly labels by summing CPU & RAM (keep highest-mem PID for Close)
    const existing = friendly.find((f) => f.label === label);
    if (existing) {
      existing.cpuPercent = Number((existing.cpuPercent + proc.cpuPercent).toFixed(1));
      existing.memMB = Number((existing.memMB + proc.memMB).toFixed(1));
      existing.protected = existing.protected || proc.protected;
    } else {
      friendly.push({
        id: `${label}-${proc.pid}`,
        pid: proc.pid,
        rawName: proc.name,
        label,
        cpuPercent: proc.cpuPercent,
        memMB: proc.memMB,
        protected: proc.protected,
      });
    }
  }

  return friendly.sort((a, b) => b.memMB - a.memMB || b.cpuPercent - a.cpuPercent).slice(0, 12);
}
