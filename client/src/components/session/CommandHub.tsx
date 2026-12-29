import React, { useEffect, useState } from 'react';
import {
  Monitor,
  PictureInPicture2,
  FolderOpen,
  Send,
  RotateCw,
  AlertCircle,
} from 'lucide-react';
import type { DeviceTelemetry, FleetDevice, SessionTab } from '../../types';
import { formatMB, getFriendlyServiceName } from '../../lib/format';
import {
  sendPowerAction,
  sendToastNotification,
  type NoteColorTheme,
  type NoteSize,
} from '../../lib/api';
import { launchRemoteControl } from '../../lib/android';
import { sound } from '../../lib/sound';

interface CommandHubProps {
  device: FleetDevice;
  telemetry: DeviceTelemetry | null;
  telemetryLoading: boolean;
  telemetryError: string | null;
  onRefreshTelemetry: () => void;
  onSwitchTab: (tab: SessionTab) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

interface NoteStylePrefs {
  size: NoteSize;
  fontSize: number;
  bold: boolean;
  colorTheme: NoteColorTheme;
  durationSec: number;
}

const NOTE_STYLE_STORAGE_KEY = 'nexus.noteStyle.v1';

const DEFAULT_NOTE_STYLE: NoteStylePrefs = {
  size: 'lg',
  fontSize: 44,
  bold: true,
  colorTheme: 'blush',
  durationSec: 10,
};

const NOTE_THEMES: Record<
  NoteColorTheme,
  { label: string; swatch: string; bg: string; border: string; text: string; accent: string }
> = {
  blush: {
    label: 'Blush',
    swatch: '#F2B8C6',
    bg: '#0E0C10',
    border: '#F2B8C6',
    text: '#FFF5F7',
    accent: '#F2B8C6',
  },
  white: {
    label: 'White',
    swatch: '#E4E4E7',
    bg: '#101014',
    border: '#E4E4E7',
    text: '#FFFFFF',
    accent: '#FFFFFF',
  },
  amber: {
    label: 'Amber',
    swatch: '#F59E0B',
    bg: '#17120A',
    border: '#F59E0B',
    text: '#FFF7ED',
    accent: '#FBBF24',
  },
  emerald: {
    label: 'Emerald',
    swatch: '#34D399',
    bg: '#0A1410',
    border: '#34D399',
    text: '#ECFDF5',
    accent: '#34D399',
  },
  rose: {
    label: 'Red',
    swatch: '#FB7185',
    bg: '#1A0B0E',
    border: '#FB7185',
    text: '#FFF1F2',
    accent: '#FB7185',
  },
};

const SIZE_OPTIONS: Array<{ id: NoteSize; label: string }> = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
  { id: 'xl', label: 'XL' },
  { id: 'full', label: 'Full' },
];

const DURATION_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 5, label: '5s' },
  { value: 10, label: '10s' },
  { value: 20, label: '20s' },
  { value: 30, label: '30s' },
  { value: 0, label: 'Stay' },
];

function loadNoteStyle(): NoteStylePrefs {
  try {
    const raw = localStorage.getItem(NOTE_STYLE_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTE_STYLE;
    const parsed = JSON.parse(raw) as Partial<NoteStylePrefs>;
    const size: NoteSize =
      parsed.size && ['sm', 'md', 'lg', 'xl', 'full'].includes(parsed.size)
        ? parsed.size
        : DEFAULT_NOTE_STYLE.size;
    const colorTheme: NoteColorTheme =
      parsed.colorTheme && parsed.colorTheme in NOTE_THEMES
        ? parsed.colorTheme
        : DEFAULT_NOTE_STYLE.colorTheme;
    const fontSize =
      typeof parsed.fontSize === 'number' && parsed.fontSize >= 18 && parsed.fontSize <= 72
        ? Math.round(parsed.fontSize)
        : DEFAULT_NOTE_STYLE.fontSize;
    const bold = typeof parsed.bold === 'boolean' ? parsed.bold : DEFAULT_NOTE_STYLE.bold;
    const durationSec =
      typeof parsed.durationSec === 'number' && [0, 5, 10, 20, 30].includes(parsed.durationSec)
        ? parsed.durationSec
        : DEFAULT_NOTE_STYLE.durationSec;
    return { size, fontSize, bold, colorTheme, durationSec };
  } catch {
    return DEFAULT_NOTE_STYLE;
  }
}

export const CommandHub: React.FC<CommandHubProps> = ({
  device,
  telemetry,
  telemetryLoading,
  telemetryError,
  onRefreshTelemetry,
  onSwitchTab,
  onToast,
}) => {
  const isServer = device.id === 'server-lab';

  const [connectBusy, setConnectBusy] = useState<string | null>(null);
  const [serviceBusy, setServiceBusy] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteStyle, setNoteStyle] = useState<NoteStylePrefs>(() => loadNoteStyle());
  const [noteSending, setNoteSending] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(NOTE_STYLE_STORAGE_KEY, JSON.stringify(noteStyle));
    } catch {
      // Ignore storage quota errors
    }
  }, [noteStyle]);

  const updateNoteStyle = (patch: Partial<NoteStylePrefs>) => {
    setNoteStyle((prev) => ({ ...prev, ...patch }));
  };

  const handleConnect = async (pip: boolean) => {
    setConnectBusy(pip ? 'pip' : 'control');
    sound.tick();
    try {
      const res = await launchRemoteControl(device, pip);
      sound.success();
      onToast('success', res.message, device.name);
    } catch (err) {
      onToast('error', 'Could not connect', err instanceof Error ? err.message : undefined);
    } finally {
      setConnectBusy(null);
    }
  };

  const handleRestartService = async (containerName: string, friendlyLabel: string) => {
    setServiceBusy(containerName);
    sound.tick();
    try {
      await sendPowerAction(device.id, {
        action: 'docker',
        container: containerName,
        dockerAction: 'restart',
      });
      sound.success();
      onToast('success', `${friendlyLabel} restarted`);
      onRefreshTelemetry();
    } catch (err) {
      onToast(
        'error',
        `Could not restart ${friendlyLabel}`,
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setServiceBusy(null);
    }
  };

  const submitNote = async () => {
    if (!noteText.trim() || noteSending) return;
    setNoteSending(true);
    sound.tick();
    try {
      await sendToastNotification(device.id, {
        title: 'Nexus',
        message: noteText.trim(),
        size: noteStyle.size,
        fontSize: noteStyle.fontSize,
        bold: noteStyle.bold,
        colorTheme: noteStyle.colorTheme,
        durationSec: noteStyle.durationSec,
      });
      sound.success();
      setNoteText('');
      onToast('success', `Note sent to ${device.name}`);
    } catch (err) {
      onToast('error', 'Could not send note', err instanceof Error ? err.message : undefined);
    } finally {
      setNoteSending(false);
    }
  };

  const handleSendNote = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitNote();
  };

  const activeTheme = NOTE_THEMES[noteStyle.colorTheme];
  const previewFontPx = Math.max(14, Math.min(36, Math.round(noteStyle.fontSize * 0.52)));
  const previewText = noteText.trim() || 'رسالة واضحة في منتصف الشاشة · Quick note preview';

  return (
    <div className="space-y-9 animate-fade-rise">
      {/* CALM BORDERLESS TYPOGRAPHY STATS STRIP (ZERO BOXES) */}
      <section aria-label="Device Overview">
        {telemetryError && !telemetry ? (
          <div className="flex items-center justify-between gap-4 pb-6 border-b border-white/[0.06] text-xs text-zinc-400">
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-zinc-500" aria-hidden="true" />
              {device.online ? telemetryError : `${device.name} is currently asleep`}
            </span>
            <button
              type="button"
              onClick={onRefreshTelemetry}
              className="text-[#F2B8C6] hover:text-[#F6C8D3] transition-colors"
            >
              Refresh
            </button>
          </div>
        ) : telemetryLoading && !telemetry ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-8 border-b border-white/[0.06]">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-2.5">
                <div className="h-3 w-12 rounded-full skeleton-shimmer" />
                <div className="h-8 w-24 rounded-lg skeleton-shimmer" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-6 gap-x-8 pb-8 border-b border-white/[0.06]">
            {/* CPU */}
            <div>
              <p className="text-xs text-zinc-500">CPU</p>
              <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                <span className="text-3xl sm:text-[34px] font-light tracking-[-0.03em] text-zinc-100">
                  {telemetry?.cpuPercent != null ? `${Math.round(telemetry.cpuPercent)}%` : '—'}
                </span>
                {isServer && telemetry?.cpuTempC != null && (
                  <span className="text-sm font-light text-zinc-400">
                    {Math.round(telemetry.cpuTempC)}°C
                  </span>
                )}
              </div>
            </div>

            {/* RAM */}
            <div>
              <p className="text-xs text-zinc-500">RAM</p>
              <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                <span className="text-3xl sm:text-[34px] font-light tracking-[-0.03em] text-zinc-100">
                  {telemetry?.ramUsedMB != null ? formatMB(telemetry.ramUsedMB) : '—'}
                </span>
                {telemetry?.ramTotalMB != null && (
                  <span className="text-xs text-zinc-500">/ {formatMB(telemetry.ramTotalMB)}</span>
                )}
              </div>
            </div>

            {/* Storage */}
            <div>
              <p className="text-xs text-zinc-500">Storage</p>
              <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                <span className="text-3xl sm:text-[34px] font-light tracking-[-0.03em] text-zinc-100">
                  {telemetry?.diskPercent != null ? `${Math.round(telemetry.diskPercent)}%` : '—'}
                </span>
                {telemetry?.diskTotalGB != null && telemetry?.diskUsedGB != null && (
                  <span className="text-xs text-zinc-500">
                    {Math.max(0, Math.round(telemetry.diskTotalGB - telemetry.diskUsedGB))} GB free
                  </span>
                )}
              </div>
            </div>

            {/* Uptime */}
            <div>
              <p className="text-xs text-zinc-500">Uptime</p>
              <div className="mt-1.5 tabular-nums">
                <span className="text-3xl sm:text-[34px] font-light tracking-[-0.03em] text-zinc-100">
                  {telemetry?.uptimeHuman || '—'}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* HORIZONTAL QUICK ACTIONS ROW (3 CALM GLASS CARDS — UNIFIED FOR ALL DEVICES) */}
      <section aria-label="Quick Actions">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <button
            type="button"
            disabled={connectBusy !== null}
            onClick={() => void handleConnect(false)}
            className="group glass glass-hover rounded-2xl p-5 text-left disabled:opacity-55"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2B8C6]/15 text-[#F2B8C6] mb-3.5">
              <Monitor className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-medium text-zinc-100">
              {connectBusy === 'control' ? 'Connecting…' : 'Connect Fullscreen'}
            </h3>
            <p className="mt-1 text-xs text-zinc-500">Open live desktop</p>
          </button>

          <button
            type="button"
            disabled={connectBusy !== null}
            onClick={() => void handleConnect(true)}
            className="group glass glass-hover rounded-2xl p-5 text-left disabled:opacity-55"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-200 mb-3.5">
              <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-medium text-zinc-100">
              {connectBusy === 'pip' ? 'Opening…' : 'PiP View'}
            </h3>
            <p className="mt-1 text-xs text-zinc-500">Keep screen in corner</p>
          </button>

          <button
            type="button"
            onClick={() => onSwitchTab('files')}
            className="group glass glass-hover rounded-2xl p-5 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-200 mb-3.5">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-medium text-zinc-100">Browse Files</h3>
            <p className="mt-1 text-xs text-zinc-500">
              {isServer ? 'Server files & media' : 'Movies & files'}
            </p>
          </button>
        </div>
      </section>

      {/* SERVER LAB ONLY: CALM HOME SERVICES LIST */}
      {isServer && telemetry?.containers && telemetry.containers.length > 0 && (
        <section aria-label="Home Services" className="space-y-3">
          <h3 className="text-xs font-medium text-zinc-400">Home Services</h3>
          <div className="glass rounded-2xl divide-y divide-white/[0.05] overflow-hidden">
            {telemetry.containers.map((container) => {
              const info = getFriendlyServiceName(container.name);
              const running = container.state === 'running';
              const busy = serviceBusy === container.name;

              return (
                <div
                  key={container.name}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        running
                          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]'
                          : 'bg-zinc-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-sm text-zinc-100 truncate">{info.label}</p>
                      <p className="text-xs text-zinc-500 truncate">{info.subtitle}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={serviceBusy !== null}
                    onClick={() => void handleRestartService(container.name, info.label)}
                    className="glass glass-hover inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs text-zinc-300 hover:text-white disabled:opacity-45 shrink-0"
                  >
                    <RotateCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                    Restart
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* CUSTOMIZABLE SEND NOTE CARD WITH LIVE PREVIEW */}
      <section aria-label="Send Note">
        <form onSubmit={handleSendNote} className="glass rounded-2xl p-5 space-y-4">
          {/* Card Header */}
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-medium text-zinc-100">Send Note</h3>
            <span className="text-xs text-zinc-500">Centered on screen</span>
          </div>

          {/* Message Textarea + Send CTA */}
          <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
            <label htmlFor="send-note-input" className="sr-only">
              Write a message
            </label>
            <textarea
              id="send-note-input"
              rows={2}
              dir="auto"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void submitNote();
                }
              }}
              placeholder={`Write a message for ${device.name}…`}
              className="flex-1 resize-none rounded-2xl bg-white/[0.04] border border-white/[0.08] px-4 py-2.5 text-sm font-arabic text-zinc-100 placeholder:text-zinc-500 focus:border-[#F2B8C6]/50 focus:outline-none leading-relaxed"
            />
            <button
              type="submit"
              disabled={noteSending || !noteText.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#F2B8C6] hover:bg-[#F6C8D3] text-[#1A1014] px-6 py-2.5 text-xs font-medium transition-colors active:scale-[0.98] disabled:opacity-45 shrink-0 sm:self-end"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {noteSending ? 'Sending…' : 'Send'}
            </button>
          </div>

          {/* Clean Style Controls Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
            {/* 1. Window Size */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-500 shrink-0">Window</span>
              <div
                role="group"
                aria-label="Note window size"
                className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] p-0.5"
              >
                {SIZE_OPTIONS.map((opt) => {
                  const active = noteStyle.size === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        sound.tick();
                        updateNoteStyle({ size: opt.id });
                      }}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        active ? 'bg-[#F2B8C6] text-[#1A1014]' : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Duration */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-500 shrink-0">Duration</span>
              <div
                role="group"
                aria-label="Note display duration"
                className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] p-0.5"
              >
                {DURATION_OPTIONS.map((opt) => {
                  const active = noteStyle.durationSec === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        sound.tick();
                        updateNoteStyle({ durationSec: opt.value });
                      }}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors tabular-nums ${
                        active ? 'bg-[#F2B8C6] text-[#1A1014]' : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Font Size Slider + Bold Toggle */}
            <div className="flex items-center gap-3">
              <label htmlFor="note-font-slider" className="text-xs text-zinc-500 shrink-0">
                Text
              </label>
              <input
                id="note-font-slider"
                type="range"
                min={18}
                max={72}
                step={2}
                value={noteStyle.fontSize}
                onChange={(e) => updateNoteStyle({ fontSize: Number(e.target.value) })}
                className="nexus-slider flex-1 min-w-0"
              />
              <span className="text-[11px] text-zinc-300 tabular-nums w-9 text-right shrink-0">
                {noteStyle.fontSize}px
              </span>
              <button
                type="button"
                aria-pressed={noteStyle.bold}
                title="Toggle bold text"
                aria-label="Toggle bold text"
                onClick={() => {
                  sound.tick();
                  updateNoteStyle({ bold: !noteStyle.bold });
                }}
                className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-colors shrink-0 ${
                  noteStyle.bold
                    ? 'bg-[#F2B8C6] text-[#1A1014]'
                    : 'bg-white/[0.05] border border-white/[0.1] text-zinc-400 hover:text-zinc-100'
                }`}
              >
                B
              </button>
            </div>

            {/* 4. Color Swatch Pills */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-500 shrink-0">Color</span>
              <div role="group" aria-label="Note color theme" className="flex items-center gap-2">
                {(Object.keys(NOTE_THEMES) as NoteColorTheme[]).map((themeKey) => {
                  const theme = NOTE_THEMES[themeKey];
                  const active = noteStyle.colorTheme === themeKey;
                  return (
                    <button
                      key={themeKey}
                      type="button"
                      title={theme.label}
                      aria-label={`${theme.label} theme`}
                      aria-pressed={active}
                      onClick={() => {
                        sound.tick();
                        updateNoteStyle({ colorTheme: themeKey });
                      }}
                      className={`h-6 w-6 rounded-full transition-transform active:scale-95 ${
                        active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0E0E12] scale-110' : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: theme.swatch }}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Live Overlay Preview Box */}
          <div
            aria-label="Live note preview"
            className="rounded-2xl px-5 py-5 text-center transition-colors duration-200 flex flex-col items-center justify-center min-h-[104px] gap-2"
            style={{
              backgroundColor: activeTheme.bg,
              border: `1.5px solid ${activeTheme.border}`,
            }}
          >
            <p
              dir="auto"
              className={`font-arabic leading-snug break-words max-w-full whitespace-pre-line ${
                noteStyle.bold ? 'font-bold' : 'font-normal'
              } ${noteText.trim() ? '' : 'opacity-65'}`}
              style={{
                color: activeTheme.text,
                fontSize: `${previewFontPx}px`,
              }}
            >
              {previewText}
            </p>
            <span className="text-[10px] tracking-wide opacity-60 tabular-nums" style={{ color: activeTheme.accent }}>
              {noteStyle.size.toUpperCase()} · {noteStyle.fontSize}px{noteStyle.bold ? ' · Bold' : ''} ·{' '}
              {noteStyle.durationSec === 0 ? 'Stays until clicked' : `Auto-closes in ${noteStyle.durationSec}s`}
            </span>
          </div>
        </form>
      </section>
    </div>
  );
};
