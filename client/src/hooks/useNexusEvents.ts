import { useEffect, useRef, useState } from 'react';
import { getWsUrl } from '../lib/api';
import type { DeployLogEntry, FleetResponse, TransferProgressEvent } from '../types';

export interface NexusWsHandlers {
  onFleetUpdate?: (fleet: FleetResponse) => void;
  onTransferProgress?: (ev: TransferProgressEvent) => void;
  onTransferComplete?: (ev: {
    transferId: string;
    deviceId: string;
    fileName: string;
    remotePath: string;
    sizeBytes: number;
    durationMs: number;
    avgSpeedMBps: number;
  }) => void;
  onTransferError?: (ev: {
    transferId: string;
    deviceId: string;
    fileName: string;
    error: string;
  }) => void;
  onDeployLog?: (ev: DeployLogEntry) => void;
  onDeployDone?: (ev: {
    deployId: string;
    deviceId: string;
    ok: boolean;
    rustdeskId?: string;
    error?: string;
  }) => void;
}

export function useNexusEvents(handlers: NexusWsHandlers): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let alive = true;

    const connect = () => {
      if (!alive) return;
      try {
        ws = new WebSocket(getWsUrl('/ws/events'));
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (!alive) return;
        setConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as { type: string; data: unknown };
          switch (msg.type) {
            case 'fleet:update':
              handlersRef.current.onFleetUpdate?.(msg.data as FleetResponse);
              break;
            case 'transfer:progress':
              handlersRef.current.onTransferProgress?.(msg.data as TransferProgressEvent);
              break;
            case 'transfer:complete':
              handlersRef.current.onTransferComplete?.(msg.data as never);
              break;
            case 'transfer:error':
              handlersRef.current.onTransferError?.(msg.data as never);
              break;
            case 'deploy:log':
              handlersRef.current.onDeployLog?.(msg.data as DeployLogEntry);
              break;
            case 'deploy:done':
              handlersRef.current.onDeployDone?.(msg.data as never);
              break;
            default:
              break;
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (!alive) return;
        setConnected(false);
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (!alive || reconnectTimer !== null) return;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, 2500);
    };

    connect();

    return () => {
      alive = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  return { connected };
}
