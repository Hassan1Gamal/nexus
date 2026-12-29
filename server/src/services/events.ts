import WebSocket from 'ws';
import { FleetResponse, TransferProgressEvent } from '../types';

const eventClients = new Set<WebSocket>();

export function registerEventClient(ws: WebSocket): void {
  eventClients.add(ws);
  ws.on('close', () => {
    eventClients.delete(ws);
  });
  ws.on('error', () => {
    eventClients.delete(ws);
  });
}

export function getEventClientCount(): number {
  return eventClients.size;
}

function broadcast(type: string, data: unknown): void {
  if (eventClients.size === 0) return;
  const payload = JSON.stringify({ type, data });
  for (const ws of eventClients) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(payload);
      } catch {
        // Ignore broken sockets; close handler cleans them up
      }
    }
  }
}

export function broadcastFleetUpdate(fleet: FleetResponse): void {
  broadcast('fleet:update', fleet);
}

export function broadcastTransferProgress(progress: TransferProgressEvent): void {
  broadcast('transfer:progress', progress);
}

export function broadcastTransferComplete(info: {
  transferId: string;
  deviceId: string;
  fileName: string;
  remotePath: string;
  sizeBytes: number;
  durationMs: number;
  avgSpeedMBps: number;
}): void {
  broadcast('transfer:complete', info);
}

export function broadcastTransferError(info: {
  transferId: string;
  deviceId: string;
  fileName: string;
  error: string;
}): void {
  broadcast('transfer:error', info);
}

export function broadcastDeployLog(info: {
  deployId: string;
  deviceId: string;
  stream: 'stdout' | 'stderr' | 'system';
  line: string;
  timestamp: string;
}): void {
  broadcast('deploy:log', info);
}

export function broadcastDeployDone(info: {
  deployId: string;
  deviceId: string;
  ok: boolean;
  rustdeskId?: string;
  error?: string;
}): void {
  broadcast('deploy:done', info);
}
