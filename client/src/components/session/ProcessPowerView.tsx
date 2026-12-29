import React, { useCallback, useEffect, useState } from 'react';
import { Power, Moon, RotateCw, Lock, RefreshCw, Check } from 'lucide-react';
import type { FleetDevice, ProcessInfo } from '../../types';
import { fetchProcesses, killProcess, sendPowerAction, wakeDevice } from '../../lib/api';
import { formatMB, mapFriendlyApps, type FriendlyAppItem } from '../../lib/format';
import { sound } from '../../lib/sound';

interface ProcessPowerViewProps {
  device: FleetDevice;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const ProcessPowerView: React.FC<ProcessPowerViewProps> = ({ device, onToast }) => {
  const [rawProcesses, setRawProcesses] = useState<ProcessInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [closingPid, setClosingPid] = useState<number | null>(null);

  const [confirmPower, setConfirmPower] = useState<'sleep' | 'restart' | null>(null);
  const [powerBusy, setPowerBusy] = useState<string | null>(null);

  const loadApps = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchProcesses(device.id);
      if (!res.online && res.error) {
        setError(res.error);
        setRawProcesses([]);
      } else {
        setRawProcesses(res.processes || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load active apps');
      setRawProcesses([]);
    } finally {
      setLoading(false);
    }
  }, [device.id]);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  const handleCloseApp = async (app: FriendlyAppItem) => {
    setClosingPid(app.pid);
    sound.tick();
    try {
      await killProcess(device.id, app.pid, app.rawName);
      sound.success();
      onToast('success', `Closed ${app.label}`);
      void loadApps();
    } catch (err) {
      onToast('error', `Could not close ${app.label}`, err instanceof Error ? err.message : undefined);
    } finally {
      setClosingPid(null);
    }
  };

  const handlePower = async (action: 'wake' | 'sleep' | 'restart' | 'lock') => {
    setPowerBusy(action);
    sound.tick();
    try {
      if (action === 'wake') {
        await wakeDevice(device.id);
        sound.wakePulse();
        onToast('success', `Wake signal sent to ${device.name}`);
      } else {
        await sendPowerAction(device.id, { action });
        sound.success();
        setConfirmPower(null);
        const label =
          action === 'lock' ? 'Locked' : action === 'sleep' ? 'Going to sleep' : 'Restarting';
        onToast('success', `${device.name} · ${label}`);
      }
    } catch (err) {
      onToast('error', 'Action failed', err instanceof Error ? err.message : undefined);
    } finally {
      setPowerBusy(null);
    }
  };

  const apps = mapFriendlyApps(rawProcesses);

  return (
    <div className="space-y-8 animate-fade-rise">
      {/* Clean Power Controls Strip */}
      <section aria-label="Power Controls">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={powerBusy !== null}
            onClick={() => void handlePower('wake')}
            className="glass glass-hover inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-medium text-zinc-200 disabled:opacity-45"
          >
            <Power className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            Wake
          </button>

          {confirmPower === 'sleep' ? (
            <button
              type="button"
              disabled={powerBusy !== null}
              onClick={() => void handlePower('sleep')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F2B8C6] text-[#1A1014] px-5 py-2 text-xs font-medium"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Confirm Sleep
            </button>
          ) : (
            <button
              type="button"
              disabled={powerBusy !== null}
              onClick={() => setConfirmPower('sleep')}
              className="glass glass-hover inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-medium text-zinc-200 disabled:opacity-45"
            >
              <Moon className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              Sleep
            </button>
          )}

          {confirmPower === 'restart' ? (
            <button
              type="button"
              disabled={powerBusy !== null}
              onClick={() => void handlePower('restart')}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-400 text-zinc-950 px-5 py-2 text-xs font-medium"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Confirm Restart
            </button>
          ) : (
            <button
              type="button"
              disabled={powerBusy !== null}
              onClick={() => setConfirmPower('restart')}
              className="glass glass-hover inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-medium text-zinc-200 disabled:opacity-45"
            >
              <RotateCw className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              Restart
            </button>
          )}

          <button
            type="button"
            disabled={powerBusy !== null}
            onClick={() => void handlePower('lock')}
            className="glass glass-hover inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-medium text-zinc-200 disabled:opacity-45"
          >
            <Lock className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
            Lock
          </button>
        </div>
      </section>

      {/* Consumer-Friendly Active Apps List */}
      <section aria-label="Active Apps" className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-medium text-zinc-400">Active Apps</h3>
          <button
            type="button"
            onClick={() => void loadApps()}
            disabled={loading}
            aria-label="Refresh active apps"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-200 transition-colors"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>

        <div className="glass rounded-2xl overflow-hidden">
          {error ? (
            <div className="py-10 px-6 text-center">
              <p className="text-sm text-zinc-400">{error}</p>
              <button
                type="button"
                onClick={() => void loadApps()}
                className="mt-3 glass glass-hover rounded-full px-4 py-1.5 text-xs text-zinc-200"
              >
                Try Again
              </button>
            </div>
          ) : loading ? (
            <div className="divide-y divide-white/[0.05]">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center justify-between px-5 py-4">
                  <div className="h-3.5 w-36 rounded-full skeleton-shimmer" />
                  <div className="h-3 w-24 rounded-full skeleton-shimmer" />
                </div>
              ))}
            </div>
          ) : apps.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-zinc-500">
              No active apps right now
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {apps.map((app) => (
                <div
                  key={app.id}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-100 truncate">{app.label}</p>
                    <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
                      {app.cpuPercent.toFixed(1)}% CPU · {formatMB(app.memMB)}
                    </p>
                  </div>

                  {app.protected ? (
                    <span className="text-[11px] text-zinc-600 shrink-0">Essential</span>
                  ) : (
                    <button
                      type="button"
                      disabled={closingPid === app.pid}
                      onClick={() => void handleCloseApp(app)}
                      className="glass glass-hover rounded-full px-4 py-1 text-xs text-zinc-300 hover:text-white disabled:opacity-45 shrink-0"
                    >
                      {closingPid === app.pid ? 'Closing…' : 'Close'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
