import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Settings,
  Terminal as TerminalIcon,
  PictureInPicture2,
} from 'lucide-react';
import type {
  ActiveTransfer,
  DeployLogEntry,
  DeviceTelemetry,
  FleetDevice,
  SessionTab,
} from '../types';
import { fetchTelemetry } from '../lib/api';
import { launchRemoteControl } from '../lib/android';
import { getShortOsName } from '../lib/format';
import { sound } from '../lib/sound';
import { CommandHub } from './session/CommandHub';
import { FileBeamView } from './session/FileBeamView';
import { ProcessPowerView } from './session/ProcessPowerView';
import { TerminalDrawer } from './TerminalDrawer';
import { DeviceSettingsModal } from './DeviceSettingsModal';

interface SessionCommandViewProps {
  device: FleetDevice;
  activeTransfers: Record<string, ActiveTransfer>;
  deployLogs: DeployLogEntry[];
  onBack: () => void;
  onDeviceUpdated: (device: FleetDevice) => void;
  onUploadFiles: (device: FleetDevice, files: File[], targetDir: string) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

const WORKSPACE_TABS: Array<{ id: SessionTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'files', label: 'Files' },
  { id: 'activity', label: 'Activity' },
];

export const SessionCommandView: React.FC<SessionCommandViewProps> = ({
  device,
  activeTransfers,
  deployLogs,
  onBack,
  onDeviceUpdated,
  onUploadFiles,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<SessionTab>('overview');
  const [telemetry, setTelemetry] = useState<DeviceTelemetry | null>(device.telemetry ?? null);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectBusy, setConnectBusy] = useState(false);

  const loadTelemetry = useCallback(async () => {
    setTelemetryLoading(true);
    setTelemetryError(null);
    try {
      const data = await fetchTelemetry(device.id);
      if (!data.online && data.error) {
        setTelemetryError(data.error);
      } else {
        setTelemetry(data);
      }
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : 'Unable to reach device');
    } finally {
      setTelemetryLoading(false);
    }
  }, [device.id]);

  useEffect(() => {
    void loadTelemetry();
    const interval = window.setInterval(() => {
      void loadTelemetry();
    }, 15000);
    return () => window.clearInterval(interval);
  }, [loadTelemetry]);

  // Esc closes overlays first, then returns to Devices stage
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (settingsOpen) {
        e.stopPropagation();
        setSettingsOpen(false);
        sound.tick();
      } else if (terminalOpen) {
        e.stopPropagation();
        setTerminalOpen(false);
        sound.tick();
      } else {
        const target = e.target as HTMLElement | null;
        const isTyping =
          target &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        if (!isTyping) {
          sound.tick();
          onBack();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack, settingsOpen, terminalOpen]);

  const handleConnect = async (pip: boolean) => {
    setConnectBusy(true);
    sound.tick();
    try {
      const res = await launchRemoteControl(device, pip);
      sound.success();
      onToast('success', res.message, device.name);
    } catch (err) {
      onToast('error', 'Could not connect', err instanceof Error ? err.message : undefined);
    } finally {
      setConnectBusy(false);
    }
  };

  const transferList = Object.values(activeTransfers);
  const shortOs = getShortOsName(device.os);

  return (
    <>
      <div className="relative z-10 min-h-[100dvh] w-full flex flex-col animate-fade-rise">
        {/* UNIFIED MINIMAL TOP HEADER */}
        <header className="sticky top-0 z-20 bg-[#0A0A0C]/80 backdrop-blur-2xl border-b border-white/[0.06]">
          <div className="mx-auto w-full max-w-5xl px-4 sm:px-8 h-16 flex items-center justify-between gap-3">
            {/* Left: Back Pill + Status Dot + Device Name (hover reveals IP · OS) */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  sound.tick();
                  onBack();
                }}
                className="glass glass-hover inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs text-zinc-300 hover:text-white shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Devices</span>
              </button>

              <div className="group relative flex items-center gap-2 min-w-0">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    device.online
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.55)]'
                      : 'bg-zinc-600'
                  }`}
                />
                <h1 className="text-sm sm:text-[15px] font-medium tracking-[-0.015em] text-zinc-100 truncate cursor-default">
                  {device.name}
                </h1>

                {/* Subtle hover tooltip: {ip} · {os} */}
                <div
                  role="tooltip"
                  className="pointer-events-none absolute left-0 top-full mt-2 whitespace-nowrap rounded-full bg-[#16161B] border border-white/[0.1] px-3 py-1 text-[11px] text-zinc-300 tabular-nums opacity-0 group-hover:opacity-100 transition-opacity duration-200 shadow-xl z-30"
                >
                  {device.ip} · {shortOs}
                </div>
              </div>
            </div>

            {/* Right: Settings, Terminal, PiP View, Connect */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  sound.tick();
                  setSettingsOpen(true);
                }}
                title="Settings"
                aria-label="Device Settings"
                className="glass glass-hover flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:text-white"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  sound.tick();
                  setTerminalOpen(true);
                }}
                title="Terminal"
                aria-label="Open Terminal"
                className="glass glass-hover flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:text-white"
              >
                <TerminalIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                disabled={connectBusy}
                onClick={() => void handleConnect(true)}
                title="PiP View"
                aria-label="Open PiP View"
                className="glass glass-hover flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:text-white disabled:opacity-50"
              >
                <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                disabled={connectBusy}
                onClick={() => void handleConnect(false)}
                className="rounded-full bg-[#F2B8C6] hover:bg-[#F6C8D3] text-[#1A1014] px-4 sm:px-5 py-1.5 text-xs font-medium transition-colors active:scale-[0.98] disabled:opacity-55"
              >
                {connectBusy ? 'Connecting…' : 'Connect'}
              </button>
            </div>
          </div>
        </header>

        {/* WORKSPACE BODY */}
        <main id="main-content" className="mx-auto w-full max-w-5xl flex-1 px-4 sm:px-8 pt-7 pb-16">
          {/* CLEAN SEGMENTED TOP NAVIGATION BAR */}
          <nav aria-label="Device sections" className="mb-9 flex justify-center sm:justify-start">
            <div className="glass inline-flex items-center gap-1 rounded-full p-1 max-w-full overflow-x-auto">
              {WORKSPACE_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      sound.tick();
                      setActiveTab(tab.id);
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`rounded-full px-4 sm:px-5 py-1.5 text-xs font-medium transition-all duration-200 shrink-0 ${
                      active
                        ? 'bg-white/[0.11] text-white'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* ACTIVE TAB CONTENT */}
          {activeTab === 'overview' && (
            <CommandHub
              device={device}
              telemetry={telemetry}
              telemetryLoading={telemetryLoading}
              telemetryError={telemetryError}
              onRefreshTelemetry={() => void loadTelemetry()}
              onSwitchTab={(tab) => {
                sound.tick();
                setActiveTab(tab);
              }}
              onToast={onToast}
            />
          )}

          {activeTab === 'files' && (
            <FileBeamView
              device={device}
              activeTransfers={transferList}
              onUploadFiles={onUploadFiles}
              onToast={onToast}
            />
          )}

          {activeTab === 'activity' && (
            <ProcessPowerView device={device} onToast={onToast} />
          )}
        </main>
      </div>

      {/* RIGHT SLIDE-OVER TERMINAL DRAWER */}
      {terminalOpen && (
        <TerminalDrawer device={device} onClose={() => setTerminalOpen(false)} />
      )}

      {/* DEVICE SETTINGS MODAL */}
      {settingsOpen && (
        <DeviceSettingsModal
          device={device}
          deployLogs={deployLogs.filter((l) => l.deviceId === device.id)}
          onClose={() => setSettingsOpen(false)}
          onDeviceUpdated={onDeviceUpdated}
          onToast={onToast}
        />
      )}
    </>
  );
};
