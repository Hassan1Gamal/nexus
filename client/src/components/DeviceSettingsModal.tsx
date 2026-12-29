import React, { useEffect, useRef, useState } from 'react';
import { X, Save, Download, Rocket, ArrowUpRight, ImagePlus, Trash2, Copy } from 'lucide-react';
import type { DeployLogEntry, FleetDevice } from '../types';
import {
  deleteDevicePhoto,
  deployRustDesk,
  fetchAndroidConfig,
  getInstallerDownloadUrl,
  patchDevice,
  uploadDevicePhoto,
} from '../lib/api';
import { isAndroidApp, triggerAndroidHaptic } from '../lib/android';
import { sound } from '../lib/sound';

interface DeviceSettingsModalProps {
  device: FleetDevice;
  deployLogs: DeployLogEntry[];
  showOpenWorkspace?: boolean;
  onClose: () => void;
  onOpenWorkspace?: (device: FleetDevice) => void;
  onDeviceUpdated: (device: FleetDevice) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const DeviceSettingsModal: React.FC<DeviceSettingsModalProps> = ({
  device,
  deployLogs,
  showOpenWorkspace = false,
  onClose,
  onOpenWorkspace,
  onDeviceUpdated,
  onToast,
}) => {
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [rustdeskId, setRustdeskId] = useState(device.rustdeskId ?? '');
  const [macAddress, setMacAddress] = useState(device.macAddress ?? '');
  const [ip, setIp] = useState(device.ip);
  const [defaultDropDir, setDefaultDropDir] = useState(device.defaultDropDir ?? '');
  const [photoUrl, setPhotoUrl] = useState<string | null>(device.ownerPhotoUrl ?? null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [androidCfg, setAndroidCfg] = useState<{ serverIp: string; publicKey: string } | null>(null);
  const inAndroid = isAndroidApp();

  useEffect(() => {
    setRustdeskId(device.rustdeskId ?? '');
    setMacAddress(device.macAddress ?? '');
    setIp(device.ip);
    setDefaultDropDir(device.defaultDropDir ?? '');
    setPhotoUrl(device.ownerPhotoUrl ?? null);
  }, [device]);

  useEffect(() => {
    if (!inAndroid) return;
    void fetchAndroidConfig()
      .then((cfg) => {
        if (cfg.serverIp || cfg.publicKey) {
          setAndroidCfg({
            serverIp: cfg.serverIp || '',
            publicKey: cfg.publicKey || '',
          });
        }
      })
      .catch(() => {
        setAndroidCfg({ serverIp: '', publicKey: '' });
      });
  }, [inAndroid]);

  const handleCopyAndroidValue = (label: string, value: string) => {
    if (!value) return;
    triggerAndroidHaptic();
    if (window.NexusAndroid?.copyText) {
      window.NexusAndroid.copyText(value);
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(value);
    }
    onToast('success', `${label} copied`, value);
  };

  const handlePhotoSelect = async (file: File) => {
    setPhotoBusy(true);
    sound.tick();
    try {
      const res = await uploadDevicePhoto(device.id, file);
      setPhotoUrl(res.ownerPhotoUrl);
      onDeviceUpdated({ ...device, ownerPhotoUrl: res.ownerPhotoUrl });
      sound.success();
      onToast('success', 'Owner photo updated', device.name);
    } catch (err) {
      onToast('error', 'Photo upload failed', err instanceof Error ? err.message : undefined);
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleRemovePhoto = async () => {
    setPhotoBusy(true);
    sound.tick();
    try {
      await deleteDevicePhoto(device.id);
      setPhotoUrl(null);
      onDeviceUpdated({ ...device, ownerPhoto: null, ownerPhotoUrl: null });
      sound.success();
      onToast('success', 'Owner photo removed', device.name);
    } catch (err) {
      onToast('error', 'Could not remove photo', err instanceof Error ? err.message : undefined);
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await patchDevice(device.id, {
        rustdeskId: rustdeskId.trim(),
        macAddress: macAddress.trim(),
        ip: ip.trim(),
        defaultDropDir: defaultDropDir.trim(),
      });
      onDeviceUpdated({ ...res.device, ownerPhotoUrl: photoUrl });
      sound.success();
      onToast('success', 'Settings saved', device.name);
      onClose();
    } catch (err) {
      onToast('error', 'Could not save settings', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeploy = async () => {
    setDeploying(true);
    sound.tick();
    try {
      const res = await deployRustDesk(device.id);
      sound.success();
      onToast(
        'success',
        'Remote Engine Installed',
        res.rustdeskId ? `ID ${res.rustdeskId}` : device.name
      );
    } catch (err) {
      onToast('error', 'Installation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setDeploying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-fade-rise overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md glass rounded-3xl p-6 sm:p-7 shadow-[0_24px_70px_rgba(0,0,0,0.75)] my-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="settings-modal-title"
              className="text-base font-medium tracking-[-0.015em] text-zinc-100"
            >
              {device.name} Settings
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">Appearance, connection &amp; folder preferences</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.04] hover:bg-white/[0.09] text-zinc-400 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Owner Photo Wallpaper Section */}
        <div className="mt-5 pb-5 border-b border-white/[0.06] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {/* Screen-Matched Faded Thumbnail Preview */}
            <div className="relative h-12 w-[74px] shrink-0 overflow-hidden rounded-lg border border-white/[0.12] bg-[#0B0B0E]">
              <div
                className="absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 85% 75% at 50% 35%, rgba(242,184,198,0.18) 0%, rgba(16,17,22,0.95) 70%, #0B0B0E 100%)',
                }}
              />
              {photoUrl ? (
                <>
                  <img
                    src={photoUrl}
                    alt={`${device.name} owner preview`}
                    className="absolute inset-0 h-full w-full object-cover object-top"
                    style={{
                      opacity: 0.34,
                      filter: 'grayscale(55%) contrast(0.95) brightness(0.82)',
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(ellipse 85% 85% at 50% 42%, rgba(242,184,198,0.08) 0%, rgba(10,10,12,0.56) 72%, rgba(10,10,12,0.88) 100%)',
                    }}
                  />
                </>
              ) : (
                <div className="relative flex h-full w-full items-center justify-center">
                  <ImagePlus className="h-3.5 w-3.5 text-zinc-600" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="min-w-0">
              <p className="text-xs font-medium text-zinc-200">Owner Photo</p>
              <p className="text-[11px] text-zinc-500 mt-0.5">Subtle faded portrait on screen</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handlePhotoSelect(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={photoBusy}
              onClick={() => photoInputRef.current?.click()}
              className="glass glass-hover rounded-full px-3 py-1.5 text-[11px] font-medium text-zinc-200 disabled:opacity-50"
            >
              {photoBusy ? 'Saving…' : 'Upload Photo'}
            </button>
            {photoUrl && (
              <button
                type="button"
                disabled={photoBusy}
                onClick={() => void handleRemovePhoto()}
                title="Remove photo"
                aria-label="Remove owner photo"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.04] hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 transition-colors disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Settings Form */}
        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="set-rdid" className="block text-[11px] text-zinc-400 mb-1.5">
                Remote ID
              </label>
              <input
                id="set-rdid"
                type="text"
                value={rustdeskId}
                onChange={(e) => setRustdeskId(e.target.value)}
                placeholder="Auto or direct IP"
                className="w-full rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 tabular-nums focus:border-[#F2B8C6]/50 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="set-mac" className="block text-[11px] text-zinc-400 mb-1.5">
                MAC Address
              </label>
              <input
                id="set-mac"
                type="text"
                value={macAddress}
                onChange={(e) => setMacAddress(e.target.value)}
                placeholder="AA:BB:CC:DD:EE:FF"
                className="w-full rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 tabular-nums focus:border-[#F2B8C6]/50 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="set-ip" className="block text-[11px] text-zinc-400 mb-1.5">
                Local IP
              </label>
              <input
                id="set-ip"
                type="text"
                value={ip}
                onChange={(e) => setIp(e.target.value)}
                className="w-full rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-xs text-zinc-100 tabular-nums focus:border-[#F2B8C6]/50 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="set-drop" className="block text-[11px] text-zinc-400 mb-1.5">
                Default Folder
              </label>
              <input
                id="set-drop"
                type="text"
                value={defaultDropDir}
                onChange={(e) => setDefaultDropDir(e.target.value)}
                className="w-full rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-xs text-zinc-100 focus:border-[#F2B8C6]/50 focus:outline-none"
              />
            </div>
          </div>

          {/* Android RustDesk Server Config Helper */}
          {inAndroid && androidCfg && (
            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-zinc-500">RustDesk Android Server</p>
                <span className="text-[11px] text-zinc-300 tabular-nums">{androidCfg.serverIp}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyAndroidValue('Server IP', androidCfg.serverIp)}
                  className="glass glass-hover inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs text-zinc-200"
                >
                  <Copy className="h-3 w-3 text-[#F2B8C6]" aria-hidden="true" />
                  Copy Server IP
                </button>
                {androidCfg.publicKey && (
                  <button
                    type="button"
                    onClick={() => handleCopyAndroidValue('Server Key', androidCfg.publicKey)}
                    className="glass glass-hover inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs text-zinc-200"
                  >
                    <Copy className="h-3 w-3 text-[#F2B8C6]" aria-hidden="true" />
                    Copy Key
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Setup & Installer Actions */}
          <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
            <p className="text-[11px] text-zinc-500">Remote Setup</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={deploying}
                onClick={() => void handleDeploy()}
                className="glass glass-hover inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs text-zinc-200 disabled:opacity-50"
              >
                <Rocket className="h-3.5 w-3.5 text-[#F2B8C6]" aria-hidden="true" />
                {deploying ? 'Installing…' : 'Install Remote Engine'}
              </button>

              <a
                href={getInstallerDownloadUrl(device.id)}
                download
                className="glass glass-hover inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs text-zinc-300"
              >
                <Download className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                Download 1-Click Installer
              </a>
            </div>

            {deployLogs.length > 0 && (
              <div className="mt-2 rounded-xl bg-black/50 border border-white/[0.06] p-3 font-mono text-[11px] max-h-28 overflow-y-auto space-y-0.5 text-zinc-300">
                {deployLogs.slice(-20).map((log, idx) => (
                  <div key={`${log.timestamp}-${idx}`} className={log.stream === 'stderr' ? 'text-rose-300' : ''}>
                    {log.line}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Buttons */}
          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
            {showOpenWorkspace && onOpenWorkspace ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWorkspace(device);
                }}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                <span>Open Workspace</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F2B8C6] hover:bg-[#F6C8D3] text-[#1A1014] px-5 py-2 text-xs font-medium transition-colors active:scale-[0.98] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
