const PROTECTED_PROCESS_NAMES = new Set([
  'sawtak-bridge',
  'sawtak',
  'sawtak-ai',
  'sshd',
  'ssh',
  'dockerd',
  'docker',
  'containerd',
  'containerd-shim',
  'systemd',
  'init',
  'system',
  'system idle process',
  'idle',
  'csrss',
  'csrss.exe',
  'wininit',
  'wininit.exe',
  'lsass',
  'lsass.exe',
  'smss',
  'smss.exe',
  'services',
  'services.exe',
  'svchost',
  'svchost.exe',
  'winlogon',
  'winlogon.exe',
  'explorer',
  'explorer.exe',
  'dwm',
  'dwm.exe',
  'hbbs',
  'hbbr',
  'rustdesk',
  'nexus',
  'nexus.exe',
  'node',
  'node.exe',
]);

const PROTECTED_EXACT_PATHS = new Set([
  '/',
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/lib',
  '/lib64',
  '/opt',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/srv',
  '/sys',
  '/tmp',
  '/usr',
  '/var',
  '/data',
  '/data/appdata',
  'c:',
  'c:/',
  'd:',
  'd:/',
  'e:',
  'e:/',
  'c:/windows',
  'c:/program files',
  'c:/program files (x86)',
  'c:/programdata',
  'c:/users',
]);

const PROTECTED_PATH_PREFIXES = [
  '/bin/',
  '/boot/',
  '/dev/',
  '/etc/',
  '/lib/',
  '/lib64/',
  '/proc/',
  '/root/',
  '/sbin/',
  '/sys/',
  '/usr/',
  '/var/lib/',
  '/data/appdata/',
  'c:/windows/',
  'c:/program files/',
  'c:/program files (x86)/',
  'c:/programdata/',
];

export function isProtectedProcess(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return true;
  const base = normalized.replace(/\.exe$/, '');
  if (PROTECTED_PROCESS_NAMES.has(normalized) || PROTECTED_PROCESS_NAMES.has(base)) {
    return true;
  }
  if (
    normalized.includes('sawtak') ||
    normalized.includes('sshd') ||
    normalized.includes('dockerd') ||
    normalized.includes('systemd')
  ) {
    return true;
  }
  return false;
}

export function normalizeRemotePath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
}

export function isProtectedPath(rawPath: string): boolean {
  if (!rawPath || !rawPath.trim()) return true;
  const normalized = normalizeRemotePath(rawPath);
  const lower = normalized.toLowerCase();
  const stripped = lower.length > 1 && lower.endsWith('/') && !/^[a-z]:\/$/.test(lower)
    ? lower.slice(0, -1)
    : lower;

  // Reject path traversal
  if (stripped.split('/').includes('..')) {
    return true;
  }

  // Never touch Sawtak AI or sawtak-bridge anywhere
  if (stripped.includes('sawtak')) {
    return true;
  }

  // Exact root or top-level system directories
  if (PROTECTED_EXACT_PATHS.has(stripped) || /^[a-z]:\/?$/.test(stripped)) {
    return true;
  }

  // Inside system directories
  for (const prefix of PROTECTED_PATH_PREFIXES) {
    if (stripped.startsWith(prefix)) {
      return true;
    }
  }

  return false;
}

export function isSafeContainerName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name);
}

export function escapePosixSingle(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function sanitizeFileName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() || 'upload.bin';
  return base.replace(/[<>:"|?*\x00-\x1F]/g, '_').trim() || 'upload.bin';
}
