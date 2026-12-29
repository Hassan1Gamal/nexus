import React, { useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, Smartphone } from 'lucide-react';
import type { ActiveTransfer, FleetDevice, FleetResponse } from '../types';
import { isAndroidApp } from '../lib/android';
import { LaptopSilhouette } from './LaptopSilhouette';

interface FleetStageProps {
  fleet: FleetResponse | null;
  loading: boolean;
  error: string | null;
  wakingIds: Record<string, boolean>;
  activeTransfers: Record<string, ActiveTransfer>;
  onRefresh: () => void;
  onOpenDevice: (device: FleetDevice) => void;
  onWakeDevice: (device: FleetDevice) => void;
  onOpenDeviceSettings: (device: FleetDevice) => void;
  onDropFiles: (device: FleetDevice, files: File[]) => void;
}

export const FleetStage: React.FC<FleetStageProps> = ({
  fleet,
  loading,
  error,
  wakingIds,
  activeTransfers,
  onRefresh,
  onOpenDevice,
  onWakeDevice,
  onOpenDeviceSettings,
  onDropFiles,
}) => {
  const inAndroid = isAndroidApp();
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 640 : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const onChange = () => setIsNarrowViewport(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const showMobileOnly = inAndroid || isNarrowViewport;
  const allDevices = fleet?.devices ?? [];
  const featuredHost = showMobileOnly ? allDevices.find((d) => d.mobileOnly) ?? null : null;
  const gridDevices = allDevices.filter((d) => !d.mobileOnly);
  const visibleDevices = featuredHost ? [featuredHost, ...gridDevices] : gridDevices;

  const totalCount = visibleDevices.length || (showMobileOnly ? 5 : 4);
  const onlineCount = visibleDevices.filter((d) => d.online).length;

  const getDeviceActiveTransfer = (deviceId: string): ActiveTransfer | undefined => {
    return Object.values(activeTransfers).find(
      (t) => t.deviceId === deviceId && t.status === 'uploading'
    );
  };

  return (
    <div className="relative z-10 h-[100dvh] w-full overflow-hidden flex flex-col justify-between px-4 sm:px-8 py-3.5 sm:py-5 animate-fade-rise">
      {/* Minimal Top Bar */}
      <header className="mx-auto w-full max-w-5xl flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full"
            style={{
              background: 'linear-gradient(135deg, #F6C8D3 0%, #F2B8C6 60%, #D98A9E 100%)',
              boxShadow: '0 0 12px rgba(242, 184, 198, 0.45)',
            }}
          />
          <span className="text-[15px] font-medium tracking-[-0.02em] text-zinc-100">Nexus</span>
        </div>

        <div className="flex items-center gap-2">
          {inAndroid && (
            <button
              type="button"
              onClick={() => window.NexusAndroid?.openServerSettings()}
              title="Server URL"
              aria-label="Server URL Settings"
              className="glass glass-hover flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:text-white"
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh devices"
            aria-label="Refresh devices"
            className="glass glass-hover inline-flex items-center gap-2 rounded-full px-3.5 sm:px-4 py-1.5 text-xs text-zinc-300 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F2B8C6]/50"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                onlineCount > 0 ? 'bg-emerald-400' : 'bg-zinc-600'
              }`}
            />
            <span>
              {totalCount} Devices · {onlineCount} Online
            </span>
            {loading && <RefreshCw className="h-3 w-3 animate-spin text-zinc-400" aria-hidden="true" />}
          </button>
        </div>
      </header>

      {/* Compact No-Scroll Devices Stage */}
      <main
        id="main-content"
        className="mx-auto w-full max-w-4xl flex-1 min-h-0 flex flex-col justify-center gap-3.5 sm:gap-5"
      >
        {error && !fleet && (
          <div className="mx-auto max-w-sm glass rounded-3xl p-6 text-center">
            <AlertCircle className="mx-auto h-6 w-6 text-rose-400 mb-3" aria-hidden="true" />
            <h2 className="text-sm font-medium text-zinc-100">Unable to reach Nexus</h2>
            <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-4 rounded-full bg-[#F2B8C6] hover:bg-[#F6C8D3] text-[#1A1014] px-5 py-2 text-xs font-medium transition-colors"
            >
              Try Again
            </button>
          </div>
        )}

        {loading && !fleet && !error && (
          <div
            aria-label="Loading devices"
            className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-10 sm:gap-y-6 items-center"
          >
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="flex flex-col items-center py-2">
                <div className="w-[80%] max-w-[140px] sm:max-w-[200px] aspect-[16/10] rounded-t-xl skeleton-shimmer" />
                <div className="mt-1 h-2.5 w-[90%] max-w-[155px] sm:max-w-[225px] rounded-b-lg skeleton-shimmer" />
                <div className="mt-3 h-3.5 w-20 sm:w-24 rounded-full skeleton-shimmer" />
                <div className="mt-1.5 h-2.5 w-10 rounded-full skeleton-shimmer" />
                <div className="mt-2 h-6 w-16 rounded-full skeleton-shimmer" />
              </div>
            ))}
          </div>
        )}

        {/* Featured Host Laptop (Legion 5 — Mobile / Android Only) */}
        {featuredHost && (
          <section aria-label="Main Computer" className="w-full max-w-md mx-auto">
            <LaptopSilhouette
              device={featuredHost}
              index={0}
              variant="featured"
              activeTransfer={getDeviceActiveTransfer(featuredHost.id)}
              isWaking={Boolean(wakingIds[featuredHost.id])}
              onOpen={onOpenDevice}
              onWake={onWakeDevice}
              onOpenSettings={onOpenDeviceSettings}
              onDropFiles={onDropFiles}
            />
          </section>
        )}

        {/* Compact 2x2 Spatial Grid of Remote Devices */}
        {gridDevices.length > 0 && (
          <section
            aria-label="Home Devices"
            className="grid grid-cols-2 gap-x-2.5 gap-y-4 sm:gap-x-10 sm:gap-y-5 lg:gap-x-16 lg:gap-y-6 items-center"
          >
            {gridDevices.map((device, index) => (
              <LaptopSilhouette
                key={device.id}
                device={device}
                index={featuredHost ? index + 1 : index}
                activeTransfer={getDeviceActiveTransfer(device.id)}
                isWaking={Boolean(wakingIds[device.id])}
                onOpen={onOpenDevice}
                onWake={onWakeDevice}
                onOpenSettings={onOpenDeviceSettings}
                onDropFiles={onDropFiles}
              />
            ))}
          </section>
        )}
      </main>

      {/* Quiet Single-Line Footer Hint */}
      <footer className="mx-auto w-full max-w-5xl text-center shrink-0">
        <p className="text-[11px] text-zinc-600 truncate">
          Drop any file onto an online device to send it directly
        </p>
      </footer>
    </div>
  );
};
