import React, { useRef, useState } from 'react';
import { UploadCloud, Settings } from 'lucide-react';
import type { ActiveTransfer, FleetDevice } from '../types';

interface LaptopSilhouetteProps {
  device: FleetDevice;
  index: number;
  variant?: 'grid' | 'featured';
  activeTransfer?: ActiveTransfer;
  isWaking?: boolean;
  onOpen: (device: FleetDevice) => void;
  onWake: (device: FleetDevice) => void;
  onOpenSettings: (device: FleetDevice) => void;
  onDropFiles: (device: FleetDevice, files: File[]) => void;
}

function getChassisStyle(device: FleetDevice) {
  switch (device.chassis) {
    case 'legion':
      return {
        lid: 'linear-gradient(165deg, #2D3139 0%, #23262C 55%, #16181D 100%)',
        deck: 'linear-gradient(180deg, #2B2F37 0%, #1B1E24 100%)',
        lip: 'linear-gradient(180deg, #23262C 0%, #111317 100%)',
        screen:
          'radial-gradient(ellipse 85% 75% at 50% 35%, rgba(148, 163, 184, 0.20) 0%, rgba(17, 20, 28, 0.94) 68%, #0A0B0F 100%)',
      };
    case 'samsung':
      return {
        lid: 'linear-gradient(165deg, #25262C 0%, #15161B 60%, #0E0F13 100%)',
        deck: 'linear-gradient(180deg, #272830 0%, #16171C 100%)',
        lip: 'linear-gradient(180deg, #1F2028 0%, #0E0F13 100%)',
        screen:
          'radial-gradient(ellipse 85% 75% at 50% 35%, rgba(242, 184, 198, 0.16) 0%, rgba(16, 17, 22, 0.94) 68%, #0B0B0E 100%)',
      };
    case 'dell-dark':
      return {
        lid: 'linear-gradient(165deg, #292D36 0%, #171A22 60%, #101218 100%)',
        deck: 'linear-gradient(180deg, #2B2F39 0%, #181B23 100%)',
        lip: 'linear-gradient(180deg, #21252F 0%, #101218 100%)',
        screen:
          'radial-gradient(ellipse 85% 75% at 55% 32%, rgba(242, 184, 198, 0.14) 0%, rgba(16, 18, 25, 0.94) 68%, #0B0C10 100%)',
      };
    case 'import-silver':
      return {
        lid: 'linear-gradient(165deg, #8E939E 0%, #636872 50%, #3F434C 100%)',
        deck: 'linear-gradient(180deg, #A4A9B4 0%, #727782 100%)',
        lip: 'linear-gradient(180deg, #838893 0%, #4E525B 100%)',
        screen:
          'radial-gradient(ellipse 85% 75% at 48% 34%, rgba(242, 184, 198, 0.18) 0%, rgba(22, 20, 24, 0.94) 68%, #0D0C0F 100%)',
      };
    case 'dell-starlight':
    default:
      return {
        lid: 'linear-gradient(165deg, #988C94 0%, #695F66 52%, #40393F 100%)',
        deck: 'linear-gradient(180deg, #AEA1AA 0%, #7A6E76 100%)',
        lip: 'linear-gradient(180deg, #8A7D86 0%, #4F464D 100%)',
        screen:
          'radial-gradient(ellipse 85% 75% at 52% 34%, rgba(242, 184, 198, 0.22) 0%, rgba(24, 18, 23, 0.94) 68%, #0D0A0D 100%)',
      };
  }
}

export const LaptopSilhouette: React.FC<LaptopSilhouetteProps> = ({
  device,
  index,
  variant = 'grid',
  activeTransfer,
  isWaking = false,
  onOpen,
  onWake,
  onOpenSettings,
  onDropFiles,
}) => {
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);

  const style = getChassisStyle(device);
  const isTransferring = activeTransfer && activeTransfer.status === 'uploading';
  const transferPct = isTransferring ? Math.min(100, Math.max(0, activeTransfer.percent)) : 0;
  const ringCircumference = 2 * Math.PI * 18;
  const ringOffset = ringCircumference * (1 - transferPct / 100);

  const handleDragEnter = (e: React.DragEvent) => {
    if (!device.online) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!device.online) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (!device.online) return;
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      onDropFiles(device, files);
    }
  };

  const handlePrimaryClick = () => {
    if (device.online) {
      onOpen(device);
    } else {
      onWake(device);
    }
  };

  /* FEATURED HORIZONTAL ROW (used for Legion 5 on Mobile / Android) */
  if (variant === 'featured') {
    return (
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`glass glass-hover relative w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3 select-none ${
          isDragOver ? 'border-[#F2B8C6]/60 bg-[#F2B8C6]/[0.06]' : ''
        }`}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={handlePrimaryClick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handlePrimaryClick();
            }
          }}
          className="flex items-center gap-3.5 min-w-0 flex-1 cursor-pointer focus:outline-none"
        >
          {/* Compact Legion 5 Hardware Thumbnail */}
          <div className="relative w-[84px] shrink-0">
            <div
              className="relative mx-auto w-[86%] aspect-[16/10.2] rounded-t-[7px] rounded-b-[2px] p-[2.5px]"
              style={{
                background: style.lid,
                boxShadow: '0 0 0 1px rgba(255,255,255,0.12), 0 8px 18px -6px rgba(0,0,0,0.8)',
              }}
            >
              <div className="laptop-screen relative h-full w-full overflow-hidden rounded-[4.5px] bg-[#0B0B0E]">
                <div className="relative h-full w-full" style={{ background: style.screen }}>
                  {device.ownerPhotoUrl && (
                    <>
                      <img
                        src={device.ownerPhotoUrl}
                        alt=""
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top"
                        style={{
                          opacity: 0.28,
                          filter: 'grayscale(55%) contrast(0.95) brightness(0.82)',
                        }}
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'radial-gradient(ellipse 85% 85% at 50% 42%, rgba(242,184,198,0.08) 0%, rgba(10,10,12,0.56) 72%, rgba(10,10,12,0.88) 100%)',
                        }}
                      />
                    </>
                  )}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(125deg, rgba(255,255,255,0.09) 0%, transparent 52%)',
                    }}
                  />
                </div>
              </div>
            </div>
            <div
              aria-hidden="true"
              className="mx-auto h-[4px] w-full rounded-b-full"
              style={{
                background: style.lip,
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18)',
              }}
            />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)] shrink-0" />
              <h2 className="text-[14px] font-medium tracking-[-0.015em] text-zinc-100 truncate">
                {device.name}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-500 truncate">Online · Main PC</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpen(device)}
          className="rounded-full bg-[#F2B8C6] hover:bg-[#F6C8D3] text-[#1A1014] px-4 py-1 text-[11px] font-medium transition-colors active:scale-[0.97] shrink-0"
        >
          Open
        </button>
      </div>
    );
  }

  /* STANDARD 2x2 GRID HARDWARE SILHOUETTE */
  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="group relative flex flex-col items-center justify-center px-1.5 py-1.5 sm:px-4 sm:py-2.5 select-none"
    >
      {/* Subtle Blush Drag-and-Drop Aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-1 rounded-[1.75rem] transition-opacity duration-300"
        style={{
          opacity: isDragOver ? 1 : 0,
          background:
            'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(242,184,198,0.16) 0%, transparent 72%)',
          boxShadow: isDragOver ? 'inset 0 0 0 1px rgba(242,184,198,0.42)' : 'none',
        }}
      />

      {/* Ambient Floor Glow */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-14 sm:bottom-20 left-1/2 -translate-x-1/2 h-11 sm:h-14 w-32 sm:w-52 rounded-full blur-2xl sm:blur-3xl transition-opacity duration-500 ${
          isWaking ? 'animate-wake-glow' : ''
        }`}
        style={{
          background: device.online || isWaking ? '#F2B8C6' : '#FFFFFF',
          opacity: isWaking
            ? 0.45
            : isDragOver
              ? 0.32
              : device.online
                ? 0.14
                : 0.03,
        }}
      />

      {/* Compact Minimalist Laptop Hardware Silhouette */}
      <div
        role="button"
        tabIndex={0}
        aria-label={`${device.name}, ${device.online ? 'Online' : 'Sleep'}. Press Enter to ${
          device.online ? 'open' : 'wake'
        }. Shortcut ${index + 1}`}
        onClick={handlePrimaryClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handlePrimaryClick();
          }
        }}
        className="relative w-full max-w-[144px] sm:max-w-[228px] lg:max-w-[252px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F2B8C6]/60 focus-visible:ring-offset-4 focus-visible:ring-offset-[#0A0A0C] rounded-2xl transition-transform duration-500 ease-apple group-hover:-translate-y-1"
      >
        {/* Lid */}
        <div
          className="relative mx-auto w-[84%] aspect-[16/10.2] rounded-t-[10px] sm:rounded-t-[13px] rounded-b-[2px] p-[3.5px] sm:p-[5px]"
          style={{
            background: style.lid,
            boxShadow: isDragOver
              ? '0 0 0 1px rgba(242,184,198,0.5), 0 18px 38px -16px rgba(0,0,0,0.85)'
              : '0 0 0 1px rgba(255,255,255,0.12), 0 18px 38px -16px rgba(0,0,0,0.85)',
          }}
        >
          {/* Inner Display (.laptop-screen) */}
          <div className="laptop-screen relative h-full w-full overflow-hidden rounded-[6px] sm:rounded-[8px] bg-[#0B0B0E]">
            {/* Ambient Base Wallpaper */}
            <div
              className="relative h-full w-full transition-opacity duration-500"
              style={{
                background: style.screen,
                opacity: device.online || isWaking || isDragOver ? 1 : 0.4,
              }}
            >
              {/* Optional Owner Photo Wallpaper (Subtle Theme-Matched Fade) */}
              {device.ownerPhotoUrl && (
                <>
                  <img
                    src={device.ownerPhotoUrl}
                    alt=""
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500"
                    style={{
                      opacity: device.online ? 0.28 : 0.16,
                      filter: 'grayscale(55%) contrast(0.95) brightness(0.82)',
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(ellipse 85% 85% at 50% 42%, rgba(242,184,198,0.08) 0%, rgba(10,10,12,0.56) 72%, rgba(10,10,12,0.88) 100%)',
                    }}
                  />
                </>
              )}

              {/* Soft diagonal glass reflection */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(125deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.015) 36%, transparent 54%)',
                }}
              />

              {/* Subtle center light bloom when online or waking */}
              {(device.online || isWaking) && !device.ownerPhotoUrl && (
                <div
                  aria-hidden="true"
                  className={`absolute inset-0 flex items-center justify-center ${
                    isWaking ? 'animate-pulse' : ''
                  }`}
                >
                  <div className="h-10 w-20 rounded-full bg-[#F2B8C6]/20 blur-xl" />
                </div>
              )}

              {/* Drag-and-Drop Overlay */}
              {isDragOver && !isTransferring && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0A0A0C]/75 backdrop-blur-sm">
                  <UploadCloud className="h-5 w-5 text-[#F2B8C6]" aria-hidden="true" />
                  <span className="mt-1 text-[10px] font-medium text-zinc-100">Drop to Send</span>
                </div>
              )}

              {/* Live Transfer Progress Ring */}
              {isTransferring && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0A0A0C]/82 backdrop-blur-sm">
                  <div className="relative h-10 w-10 flex items-center justify-center">
                    <svg className="h-10 w-10 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
                      <circle
                        cx="22"
                        cy="22"
                        r="18"
                        fill="none"
                        stroke="rgba(255,255,255,0.1)"
                        strokeWidth="2.5"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r="18"
                        fill="none"
                        stroke="#F2B8C6"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringOffset}
                        className="transition-all duration-200"
                      />
                    </svg>
                    <span className="absolute text-[9px] font-medium tabular-nums text-white">
                      {Math.round(transferPct)}%
                    </span>
                  </div>
                  <span className="mt-0.5 text-[9px] text-zinc-400 tabular-nums">
                    {activeTransfer.speedMBps.toFixed(1)} MB/s
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Minimalist Base Deck */}
        <div className="relative mx-auto w-[98%]">
          <div
            className="mx-auto h-[9px] sm:h-[12px] w-full rounded-t-[2px] rounded-b-[7px]"
            style={{
              background: style.deck,
              transform: 'perspective(380px) rotateX(45deg)',
              transformOrigin: 'top center',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2)',
            }}
          />
          <div
            aria-hidden="true"
            className="relative -mt-[3px] mx-auto h-[4px] sm:h-[5px] w-[96%] rounded-b-full"
            style={{
              background: style.lip,
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16), 0 6px 14px rgba(0,0,0,0.8)',
            }}
          >
            <div className="mx-auto h-[2px] w-7 sm:w-9 rounded-b-full bg-black/40" />
          </div>
        </div>

        {/* Soft Floor Shadow */}
        <div
          aria-hidden="true"
          className="mx-auto mt-0.5 h-2 w-[78%] rounded-full bg-black/70 blur-md transition-opacity duration-300 group-hover:opacity-60"
        />
      </div>

      {/* Calm Compact Label + Single Action Pill */}
      <div className="mt-2 sm:mt-3.5 flex flex-col items-center text-center">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <span
            className={`h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full shrink-0 ${
              device.online
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]'
                : isWaking
                  ? 'bg-[#F2B8C6] animate-pulse'
                  : 'bg-zinc-600'
            }`}
          />
          <h2 className="text-[13px] sm:text-[15px] font-medium tracking-[-0.015em] text-zinc-100 leading-tight">
            {device.name}
          </h2>
        </div>

        <p className="mt-0.5 text-[11px] text-zinc-500">
          {device.online ? 'Online' : isWaking ? 'Waking…' : 'Sleep'}
        </p>

        <div className="mt-1.5 sm:mt-2.5 flex items-center gap-1.5">
          {device.online ? (
            <button
              type="button"
              onClick={() => onOpen(device)}
              className="rounded-full bg-[#F2B8C6] hover:bg-[#F6C8D3] text-[#1A1014] px-4 sm:px-5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium transition-all duration-200 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F2B8C6]"
            >
              Open
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isWaking}
                onClick={() => onWake(device)}
                className="glass glass-hover rounded-full px-4 sm:px-5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium text-zinc-200 hover:text-white active:scale-[0.97] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
              >
                {isWaking ? 'Waking…' : 'Wake'}
              </button>
              <button
                type="button"
                onClick={() => onOpenSettings(device)}
                title={`${device.name} Settings`}
                aria-label={`${device.name} Settings`}
                className="glass glass-hover flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-100"
              >
                <Settings className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
