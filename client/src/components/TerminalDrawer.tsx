import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { X, RefreshCw, Trash2, AlertCircle } from 'lucide-react';
import type { FleetDevice } from '../types';
import { getWsUrl } from '../lib/api';

interface TerminalDrawerProps {
  device: FleetDevice;
  onClose: () => void;
}

type TermStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

function getQuickPills(device: FleetDevice): Array<{ label: string; cmd: string }> {
  if (device.os === 'win7' || device.os === 'win8') {
    return [
      { label: 'uptime', cmd: 'net statistics workstation | findstr since' },
      { label: 'Movies', cmd: `dir "${device.defaultDropDir.replace(/\//g, '\\')}"` },
      { label: 'df -h', cmd: 'wmic logicaldisk get caption,freespace,size' },
    ];
  }
  return [
    { label: 'uptime', cmd: 'uptime && free -h' },
    { label: 'Movies', cmd: `ls -lh "${device.defaultDropDir}"` },
    { label: 'df -h', cmd: 'df -h' },
  ];
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({ device, onClose }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [status, setStatus] = useState<TermStatus>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const pills = getQuickPills(device);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    setStatus('connecting');
    setErrorMsg(null);

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
      fontSize: 12.5,
      lineHeight: 1.42,
      scrollback: 2000,
      theme: {
        background: '#0A0A0C',
        foreground: '#E4E4E7',
        cursor: '#F2B8C6',
        cursorAccent: '#0A0A0C',
        selectionBackground: 'rgba(242, 184, 198, 0.25)',
        black: '#18181B',
        red: '#FB7185',
        green: '#34D399',
        yellow: '#FBBF24',
        blue: '#93C5FD',
        magenta: '#F2B8C6',
        cyan: '#67E8F9',
        white: '#F4F4F5',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    termRef.current = term;

    const doFit = () => {
      try {
        fitAddon.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // Ignore fit errors during slide transition
      }
    };

    const rafId = requestAnimationFrame(doFit);
    const ro = new ResizeObserver(doFit);
    ro.observe(container);

    term.writeln(`\x1b[90mConnecting to ${device.name}...\x1b[0m`);

    const ws = new WebSocket(getWsUrl(`/ws/terminal/${encodeURIComponent(device.id)}`));
    wsRef.current = ws;

    ws.onopen = () => doFit();

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as {
          type: string;
          data?: string;
          message?: string;
          code?: number;
        };
        if (msg.type === 'connected') {
          setStatus('connected');
          setErrorMsg(null);
          doFit();
        } else if (msg.type === 'output' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'error') {
          setStatus('error');
          setErrorMsg(msg.message || 'Connection error');
          term.writeln(`\r\n\x1b[31m${msg.message || 'Connection error'}\x1b[0m`);
        } else if (msg.type === 'closed') {
          setStatus('disconnected');
          term.writeln(`\r\n\x1b[90mSession closed\x1b[0m`);
        }
      } catch {
        if (typeof ev.data === 'string') term.write(ev.data);
      }
    };

    ws.onerror = () => {
      setStatus('error');
      setErrorMsg('Unable to reach device terminal');
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
    };

    const disp = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      disp.dispose();
      ws.close();
      wsRef.current = null;
      term.dispose();
      termRef.current = null;
    };
  }, [device.id, device.name, nonce]);

  const sendCommand = (cmd: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: `${cmd}\r` }));
      termRef.current?.focus();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${device.name} Terminal`}
      className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-xl h-[100dvh] bg-[#0A0A0C]/95 border-l border-white/[0.08] backdrop-blur-2xl flex flex-col shadow-[-20px_0_60px_rgba(0,0,0,0.75)] animate-slide-right">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                status === 'connected'
                  ? 'bg-emerald-400'
                  : status === 'connecting'
                    ? 'bg-[#F2B8C6] animate-pulse'
                    : 'bg-zinc-600'
              }`}
            />
            <span className="text-sm font-medium text-zinc-100 truncate">
              {device.name} · Terminal
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => termRef.current?.clear()}
              title="Clear"
              aria-label="Clear terminal"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.04] hover:bg-white/[0.09] text-zinc-400 hover:text-white transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setNonce((n) => n + 1)}
              title="Reconnect"
              aria-label="Reconnect terminal"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.04] hover:bg-white/[0.09] text-zinc-400 hover:text-white transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close terminal"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.04] hover:bg-white/[0.09] text-zinc-400 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 3 Clean Quick Command Pills */}
        <div className="flex items-center gap-2 px-5 py-3 border-b border-white/[0.05]">
          {pills.map((pill) => (
            <button
              key={pill.label}
              type="button"
              disabled={status !== 'connected'}
              onClick={() => sendCommand(pill.cmd)}
              className="glass glass-hover rounded-full px-3.5 py-1 text-xs text-zinc-300 hover:text-white disabled:opacity-40"
            >
              {pill.label}
            </button>
          ))}
        </div>

        {/* Error notice */}
        {errorMsg && (
          <div className="flex items-center justify-between gap-2 px-5 py-2.5 bg-rose-500/10 border-b border-rose-500/20 text-xs text-rose-200">
            <span className="inline-flex items-center gap-2 truncate">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={() => setNonce((n) => n + 1)}
              className="rounded-full bg-rose-500/20 px-3 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {/* Live xterm Container */}
        <div ref={hostRef} className="flex-1 min-h-0 w-full bg-[#0A0A0C]" />
      </aside>
    </div>
  );
};
