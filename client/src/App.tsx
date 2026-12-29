import React, { useCallback, useEffect, useState } from 'react';
import type { ActiveTransfer, DeployLogEntry, FleetDevice, FleetResponse, ToastItem } from './types';
import { fetchFleet, uploadFileStreaming, wakeDevice } from './lib/api';
import { sound } from './lib/sound';
import { useNexusEvents } from './hooks/useNexusEvents';
import { FleetStage } from './components/FleetStage';
import { SessionCommandView } from './components/SessionCommandView';
import { DeviceSettingsModal } from './components/DeviceSettingsModal';
import { ToastStack } from './components/ToastStack';

export const App: React.FC = () => {
  const [fleet, setFleet] = useState<FleetResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [settingsDeviceId, setSettingsDeviceId] = useState<string | null>(null);
  const [wakingIds, setWakingIds] = useState<Record<string, boolean>>({});

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [activeTransfers, setActiveTransfers] = useState<Record<string, ActiveTransfer>>({});
  const [deployLogs, setDeployLogs] = useState<DeployLogEntry[]>([]);

  const pushToast = useCallback(
    (type: 'success' | 'error' | 'info', title: string, description?: string) => {
      const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-2), { id, type, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadFleet = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await fetchFleet();
      setFleet(data);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Unable to reach Nexus server');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFleet(false);
    const interval = window.setInterval(() => {
      void loadFleet(true);
    }, 20000);
    return () => window.clearInterval(interval);
  }, [loadFleet]);

  useNexusEvents({
    onFleetUpdate: (nextFleet) => {
      setFleet(nextFleet);
      setLoading(false);
      setError(null);
    },
    onTransferProgress: (ev) => {
      setActiveTransfers((prev) => ({
        ...prev,
        [ev.transferId]: {
          ...ev,
          status: 'uploading',
        },
      }));
    },
    onTransferComplete: (ev) => {
      setActiveTransfers((prev) => {
        const existing = prev[ev.transferId];
        return {
          ...prev,
          [ev.transferId]: {
            transferId: ev.transferId,
            deviceId: ev.deviceId,
            fileName: ev.fileName,
            direction: existing?.direction ?? 'upload',
            bytesSent: ev.sizeBytes,
            totalBytes: ev.sizeBytes,
            percent: 100,
            speedMBps: ev.avgSpeedMBps,
            etaSec: 0,
            status: 'complete',
            remotePath: ev.remotePath,
          },
        };
      });
      window.setTimeout(() => {
        setActiveTransfers((prev) => {
          const copy = { ...prev };
          delete copy[ev.transferId];
          return copy;
        });
      }, 5000);
    },
    onTransferError: (ev) => {
      setActiveTransfers((prev) => ({
        ...prev,
        [ev.transferId]: {
          transferId: ev.transferId,
          deviceId: ev.deviceId,
          fileName: ev.fileName,
          direction: 'upload',
          bytesSent: 0,
          totalBytes: 0,
          percent: 0,
          speedMBps: 0,
          etaSec: null,
          status: 'error',
          error: ev.error,
        },
      }));
    },
    onDeployLog: (entry) => {
      setDeployLogs((prev) => [...prev.slice(-100), entry]);
    },
    onDeployDone: (ev) => {
      if (ev.ok) {
        sound.success();
        pushToast('success', 'Remote Engine Ready', ev.rustdeskId ? `ID ${ev.rustdeskId}` : undefined);
        void loadFleet(true);
      } else if (ev.error) {
        pushToast('error', 'Setup failed', ev.error);
      }
    },
  });

  const handleOpenDevice = useCallback((device: FleetDevice) => {
    sound.zoomIn();
    setSettingsDeviceId(null);
    setSelectedDeviceId(device.id);
  }, []);

  const handleWakeDevice = useCallback(
    async (device: FleetDevice) => {
      if (wakingIds[device.id]) return;
      setWakingIds((prev) => ({ ...prev, [device.id]: true }));
      sound.wakePulse();
      try {
        await wakeDevice(device.id);
        pushToast('success', `Waking ${device.name}`);
        window.setTimeout(() => {
          void loadFleet(true);
        }, 4500);
      } catch (err) {
        pushToast(
          'error',
          `Could not wake ${device.name}`,
          err instanceof Error ? err.message : 'Check MAC address in Settings'
        );
      } finally {
        window.setTimeout(() => {
          setWakingIds((prev) => ({ ...prev, [device.id]: false }));
        }, 3200);
      }
    },
    [loadFleet, pushToast, wakingIds]
  );

  const handleDeviceUpdated = useCallback((updated: FleetDevice) => {
    setFleet((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        devices: prev.devices.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)),
      };
    });
  }, []);

  const handleUploadFiles = useCallback(
    async (device: FleetDevice, files: File[], targetDir: string) => {
      if (files.length === 0) return;

      for (const file of files) {
        const transferId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        sound.tick();
        pushToast('info', `Sending to ${device.name}`, file.name);

        setActiveTransfers((prev) => ({
          ...prev,
          [transferId]: {
            transferId,
            deviceId: device.id,
            fileName: file.name,
            direction: 'upload',
            bytesSent: 0,
            totalBytes: file.size,
            percent: 0,
            speedMBps: 0,
            etaSec: null,
            status: 'uploading',
          },
        }));

        try {
          const res = await uploadFileStreaming(
            device.id,
            file,
            targetDir,
            transferId,
            (loaded, total, speedMBps, etaSec) => {
              const percent = total > 0 ? Math.min(99, (loaded / total) * 100) : 0;
              setActiveTransfers((prev) => {
                const cur = prev[transferId];
                if (cur && cur.status === 'complete') return prev;
                return {
                  ...prev,
                  [transferId]: {
                    transferId,
                    deviceId: device.id,
                    fileName: file.name,
                    direction: 'upload',
                    bytesSent: loaded,
                    totalBytes: total,
                    percent,
                    speedMBps,
                    etaSec,
                    status: 'uploading',
                  },
                };
              });
            }
          );

          const uploaded = res.files?.[0];
          sound.success();
          setActiveTransfers((prev) => ({
            ...prev,
            [transferId]: {
              transferId,
              deviceId: device.id,
              fileName: file.name,
              direction: 'upload',
              bytesSent: file.size,
              totalBytes: file.size,
              percent: 100,
              speedMBps: uploaded?.avgSpeedMBps ?? 0,
              etaSec: 0,
              status: 'complete',
              remotePath: uploaded?.remotePath,
            },
          }));
          pushToast('success', `Sent ${file.name}`, device.name);
          window.setTimeout(() => {
            setActiveTransfers((prev) => {
              const copy = { ...prev };
              delete copy[transferId];
              return copy;
            });
          }, 4500);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setActiveTransfers((prev) => ({
            ...prev,
            [transferId]: {
              transferId,
              deviceId: device.id,
              fileName: file.name,
              direction: 'upload',
              bytesSent: 0,
              totalBytes: file.size,
              percent: 0,
              speedMBps: 0,
              etaSec: null,
              status: 'error',
              error: msg,
            },
          }));
          pushToast('error', `Could not send ${file.name}`, msg);
        }
      }
    },
    [pushToast]
  );

  // Stage keyboard shortcuts: 1-4 select devices, Esc closes stage modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (selectedDeviceId) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape' && settingsDeviceId) {
        setSettingsDeviceId(null);
        sound.tick();
        return;
      }
      if (isTyping || settingsDeviceId) return;

      const idx = Number(e.key) - 1;
      const visible = (fleet?.devices ?? []).filter((d) => !d.mobileOnly);
      if (idx >= 0 && idx < 4 && visible[idx]) {
        const d = visible[idx];
        if (d.online) handleOpenDevice(d);
        else void handleWakeDevice(d);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fleet, handleOpenDevice, handleWakeDevice, selectedDeviceId, settingsDeviceId]);

  const selectedDevice = fleet?.devices.find((d) => d.id === selectedDeviceId) ?? null;
  const settingsDevice = fleet?.devices.find((d) => d.id === settingsDeviceId) ?? null;

  return (
    <div className="relative min-h-[100dvh] w-full bg-[#0A0A0C] text-zinc-100 overflow-x-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-[#F2B8C6] focus:px-4 focus:py-2 focus:text-xs focus:font-medium focus:text-[#1A1014]"
      >
        Skip to content
      </a>

      {/* Subtle Ambient Top Blush Radial Glow */}
      <div aria-hidden="true" className="nexus-ambient-glow" />

      {selectedDevice ? (
        <SessionCommandView
          device={selectedDevice}
          activeTransfers={activeTransfers}
          deployLogs={deployLogs}
          onBack={() => setSelectedDeviceId(null)}
          onDeviceUpdated={handleDeviceUpdated}
          onUploadFiles={handleUploadFiles}
          onToast={pushToast}
        />
      ) : (
        <FleetStage
          fleet={fleet}
          loading={loading}
          error={error}
          wakingIds={wakingIds}
          activeTransfers={activeTransfers}
          onRefresh={() => {
            sound.tick();
            void loadFleet(false);
          }}
          onOpenDevice={handleOpenDevice}
          onWakeDevice={(device) => void handleWakeDevice(device)}
          onOpenDeviceSettings={(device) => {
            sound.tick();
            setSettingsDeviceId(device.id);
          }}
          onDropFiles={(device, files) => {
            void handleUploadFiles(device, files, device.defaultDropDir);
          }}
        />
      )}

      {/* Offline Device Settings Modal (accessible from Home Stage) */}
      {settingsDevice && !selectedDevice && (
        <DeviceSettingsModal
          device={settingsDevice}
          deployLogs={deployLogs.filter((l) => l.deviceId === settingsDevice.id)}
          showOpenWorkspace
          onClose={() => setSettingsDeviceId(null)}
          onOpenWorkspace={handleOpenDevice}
          onDeviceUpdated={handleDeviceUpdated}
          onToast={pushToast}
        />
      )}

      {/* Whisper-Quiet Top Center Toasts */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default App;
