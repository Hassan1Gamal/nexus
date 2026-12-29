import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { Client, ClientChannel, ConnectConfig, SFTPWrapper } from 'ssh2';
import { DeviceConfig } from '../types';

export interface ProbeResult {
  online: boolean;
  latencyMs: number | null;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
}

let cachedPrivateKey: Buffer | null | undefined;

export function loadDefaultPrivateKey(): Buffer | null {
  if (cachedPrivateKey !== undefined) {
    return cachedPrivateKey;
  }
  const sshDir = path.join(os.homedir(), '.ssh');
  const candidates = [
    process.env.NEXUS_SSH_KEY,
    path.join(sshDir, 'id_ed25519'),
    path.join(sshDir, 'id_rsa'),
    path.join(sshDir, 'id_ecdsa'),
  ].filter((p): p is string => Boolean(p));

  for (const keyPath of candidates) {
    try {
      if (fs.existsSync(keyPath)) {
        cachedPrivateKey = fs.readFileSync(keyPath);
        return cachedPrivateKey;
      }
    } catch {
      // Try next key candidate
    }
  }
  cachedPrivateKey = null;
  return null;
}

export function probeTcpPort(host: string, port: number, timeoutMs = 800): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (online: boolean) => {
      if (settled) return;
      settled = true;
      const latencyMs = online ? Math.max(1, Date.now() - start) : null;
      socket.removeAllListeners();
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve({ online, latencyMs });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));

    try {
      socket.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

function buildConnectConfig(device: DeviceConfig, readyTimeoutMs: number): ConnectConfig {
  const privateKey = loadDefaultPrivateKey();
  const cfg: ConnectConfig = {
    host: device.ip,
    port: device.sshPort || 22,
    username: device.sshUser,
    readyTimeout: readyTimeoutMs,
    keepaliveInterval: 10000,
    keepaliveCountMax: 2,
    tryKeyboard: false,
  };
  if (privateKey) {
    cfg.privateKey = privateKey;
  }
  if (process.env.NEXUS_SSH_PASSWORD) {
    cfg.password = process.env.NEXUS_SSH_PASSWORD;
  }
  return cfg;
}

export function createSshClient(device: DeviceConfig, readyTimeoutMs = 5000): Promise<Client> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          client.end();
        } catch {
          // ignore
        }
        reject(new Error(`SSH connection timed out (${device.ip}:${device.sshPort})`));
      }
    }, readyTimeoutMs + 1000);

    client.once('ready', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(client);
    });

    client.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    try {
      client.connect(buildConnectConfig(device, readyTimeoutMs));
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    }
  });
}

export async function execSshCommand(
  device: DeviceConfig,
  command: string,
  timeoutMs?: number
): Promise<ExecResult> {
  // Win7 OpenSSH v8.1 quirk: enforce tighter explicit timeout so commands never hang
  const effectiveTimeout = timeoutMs ?? (device.sshQuirks === 'win7-openssh-v8.1' ? 7500 : 12000);
  const client = await createSshClient(device, Math.min(5000, effectiveTimeout));

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let streamRef: ClientChannel | null = null;

    const cleanup = () => {
      try {
        streamRef?.close();
      } catch {
        // ignore
      }
      try {
        client.end();
      } catch {
        // ignore
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ stdout, stderr: stderr || 'Command timed out', code: null, timedOut: true });
    }, effectiveTimeout);

    client.exec(command, (err, stream) => {
      if (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        }
        return;
      }

      streamRef = stream;
      // Close stdin immediately so Windows PowerShell / Win7 OpenSSH never blocks waiting for input
      try {
        stream.end();
      } catch {
        // ignore
      }

      stream.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });

      stream.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      stream.on('close', (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve({ stdout, stderr, code, timedOut: false });
      });

      stream.on('error', (streamErr: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(streamErr);
      });
    });
  });
}

export async function execSshStream(
  device: DeviceConfig,
  command: string,
  onLine: (stream: 'stdout' | 'stderr', line: string) => void,
  timeoutMs = 180000
): Promise<ExecResult> {
  const client = await createSshClient(device, 8000);

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;
    let streamRef: ClientChannel | null = null;

    const flushBuffer = (kind: 'stdout' | 'stderr', remainder: string) => {
      const cleaned = remainder.replace(/\r$/, '');
      if (cleaned.length > 0) {
        onLine(kind, cleaned);
      }
    };

    const cleanup = () => {
      try {
        streamRef?.close();
      } catch {
        // ignore
      }
      try {
        client.end();
      } catch {
        // ignore
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      flushBuffer('stdout', stdoutBuf);
      flushBuffer('stderr', stderrBuf);
      cleanup();
      resolve({ stdout, stderr: `${stderr}\nCommand timed out`, code: null, timedOut: true });
    }, timeoutMs);

    client.exec(command, (err, stream) => {
      if (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        }
        return;
      }

      streamRef = stream;
      try {
        stream.end();
      } catch {
        // ignore
      }

      stream.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;
        stdoutBuf += text;
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() ?? '';
        for (const line of lines) {
          onLine('stdout', line.replace(/\r$/, ''));
        }
      });

      stream.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderr += text;
        stderrBuf += text;
        const lines = stderrBuf.split('\n');
        stderrBuf = lines.pop() ?? '';
        for (const line of lines) {
          onLine('stderr', line.replace(/\r$/, ''));
        }
      });

      stream.on('close', (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        flushBuffer('stdout', stdoutBuf);
        flushBuffer('stderr', stderrBuf);
        cleanup();
        resolve({ stdout, stderr, code, timedOut: false });
      });

      stream.on('error', (streamErr: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(streamErr);
      });
    });
  });
}

export async function openSftpSession(
  device: DeviceConfig
): Promise<{ client: Client; sftp: SFTPWrapper; close: () => void }> {
  const client = await createSshClient(device, 6000);
  return new Promise((resolve, reject) => {
    client.sftp((err, sftp) => {
      if (err) {
        try {
          client.end();
        } catch {
          // ignore
        }
        reject(err);
        return;
      }
      const close = () => {
        try {
          sftp.end();
        } catch {
          // ignore
        }
        try {
          client.end();
        } catch {
          // ignore
        }
      };
      resolve({ client, sftp, close });
    });
  });
}

export async function withSftp<T>(
  device: DeviceConfig,
  fn: (sftp: SFTPWrapper) => Promise<T>
): Promise<T> {
  const session = await openSftpSession(device);
  try {
    return await fn(session.sftp);
  } finally {
    session.close();
  }
}
