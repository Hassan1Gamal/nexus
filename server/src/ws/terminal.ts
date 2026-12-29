import WebSocket from 'ws';
import { Client, ClientChannel } from 'ssh2';
import { createSshClient } from '../services/ssh';
import { getDevice } from '../store/devices';

interface TerminalClientMessage {
  type?: string;
  data?: string;
  cols?: number;
  rows?: number;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore
    }
  }
}

export async function handleTerminalWebSocket(ws: WebSocket, deviceId: string): Promise<void> {
  const device = getDevice(deviceId);
  if (!device) {
    sendJson(ws, { type: 'error', message: `Device not found: ${deviceId}` });
    ws.close(1008, 'Device not found');
    return;
  }

  let sshClient: Client | null = null;
  let shellStream: ClientChannel | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    try {
      shellStream?.close();
    } catch {
      // ignore
    }
    try {
      sshClient?.end();
    } catch {
      // ignore
    }
  };

  ws.on('close', cleanup);
  ws.on('error', cleanup);

  try {
    sshClient = await createSshClient(device, 7000);
    if (closed || ws.readyState !== WebSocket.OPEN) {
      cleanup();
      return;
    }

    sshClient.shell(
      {
        term: 'xterm-256color',
        cols: 120,
        rows: 32,
      },
      (err, stream) => {
        if (err) {
          sendJson(ws, { type: 'error', message: `Failed to open PTY shell: ${err.message}` });
          cleanup();
          ws.close();
          return;
        }

        shellStream = stream;
        sendJson(ws, { type: 'connected', deviceId: device.id, host: device.ip });

        stream.on('data', (chunk: Buffer) => {
          sendJson(ws, { type: 'output', data: chunk.toString('utf8') });
        });

        stream.stderr?.on('data', (chunk: Buffer) => {
          sendJson(ws, { type: 'output', data: chunk.toString('utf8') });
        });

        stream.on('close', (code: number | null) => {
          sendJson(ws, { type: 'closed', code: code ?? 0 });
          cleanup();
          if (ws.readyState === WebSocket.OPEN) {
            ws.close();
          }
        });

        stream.on('error', (streamErr: Error) => {
          sendJson(ws, { type: 'error', message: streamErr.message });
          cleanup();
        });
      }
    );

    ws.on('message', (raw) => {
      if (!shellStream) return;
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      try {
        const msg = JSON.parse(text) as TerminalClientMessage;
        if (msg.type === 'input' && typeof msg.data === 'string') {
          shellStream.write(msg.data);
          return;
        }
        if (msg.type === 'resize') {
          const cols = Math.max(20, Math.min(400, Number(msg.cols) || 120));
          const rows = Math.max(5, Math.min(120, Number(msg.rows) || 32));
          shellStream.setWindow(rows, cols, 0, 0);
          return;
        }
      } catch {
        // Allow raw string input fallback
        shellStream.write(text);
      }
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(ws, {
      type: 'error',
      message: `Cannot connect SSH terminal to ${device.name} (${device.ip}): ${message}`,
    });
    cleanup();
    if (ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  }
}
