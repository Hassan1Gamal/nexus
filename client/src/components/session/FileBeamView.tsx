import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Folder,
  Film,
  Subtitles,
  Music,
  Archive,
  File as FileIcon,
  ArrowUp,
  UploadCloud,
  Download,
  Trash2,
  Search,
  Check,
  X,
  RefreshCw,
} from 'lucide-react';
import type { ActiveTransfer, DirectoryListingResponse, FileEntry, FleetDevice } from '../../types';
import { deleteRemoteFile, getFileDownloadUrl, listFiles } from '../../lib/api';
import { formatBytes, formatDateShort, formatEta, getFileKind } from '../../lib/format';
import { sound } from '../../lib/sound';

interface FileBeamViewProps {
  device: FleetDevice;
  activeTransfers: ActiveTransfer[];
  onUploadFiles: (device: FleetDevice, files: File[], targetDir: string) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function getFriendlyBookmarks(device: FleetDevice, apiBookmarks?: Array<{ label: string; path: string }>) {
  if (apiBookmarks && apiBookmarks.length > 0) {
    return apiBookmarks.map((b) => ({
      label: b.label === 'Default' ? b.path.split(/[\\/]/).filter(Boolean).pop() || 'Home' : b.label,
      path: b.path,
    }));
  }
  const dirs = [
    device.defaultDropDir,
    ...(device.mediaDirs ?? []).filter((d) => d !== device.defaultDropDir),
  ];
  return dirs.map((p) => {
    const seg = p.split(/[\\/]/).filter(Boolean).pop() || p;
    return { label: seg === 'DATA' ? 'Data' : seg, path: p };
  });
}

export const FileBeamView: React.FC<FileBeamViewProps> = ({
  device,
  activeTransfers,
  onUploadFiles,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [currentPath, setCurrentPath] = useState<string>(device.defaultDropDir);
  const [listing, setListing] = useState<DirectoryListingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  const loadDir = useCallback(
    async (dirPath?: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listFiles(device.id, dirPath);
        setListing(res);
        setCurrentPath(res.path);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open folder');
      } finally {
        setLoading(false);
      }
    },
    [device.id]
  );

  useEffect(() => {
    void loadDir(device.defaultDropDir);
  }, [device.defaultDropDir, loadDir]);

  const handleFilesSelected = async (files: File[]) => {
    if (files.length === 0) return;
    await onUploadFiles(device, files, currentPath || device.defaultDropDir);
    void loadDir(currentPath || device.defaultDropDir);
  };

  const handleDelete = async (entry: FileEntry) => {
    setDeletingPath(entry.path);
    sound.tick();
    try {
      await deleteRemoteFile(device.id, entry.path);
      sound.success();
      setConfirmDeletePath(null);
      onToast('success', 'Removed', entry.name);
      void loadDir(currentPath);
    } catch (err) {
      onToast('error', 'Could not delete', err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingPath(null);
    }
  };

  const renderIcon = (entry: FileEntry) => {
    const kind = getFileKind(entry.name, entry.isDir);
    switch (kind) {
      case 'dir':
        return <Folder className="h-4 w-4 text-[#F2B8C6]" aria-hidden="true" />;
      case 'video':
        return <Film className="h-4 w-4 text-zinc-300" aria-hidden="true" />;
      case 'subtitle':
        return <Subtitles className="h-4 w-4 text-[#F2B8C6]" aria-hidden="true" />;
      case 'audio':
        return <Music className="h-4 w-4 text-zinc-400" aria-hidden="true" />;
      case 'archive':
        return <Archive className="h-4 w-4 text-zinc-400" aria-hidden="true" />;
      default:
        return <FileIcon className="h-4 w-4 text-zinc-500" aria-hidden="true" />;
    }
  };

  const bookmarks = getFriendlyBookmarks(device, listing?.bookmarks);
  const isBookmarkRoot = bookmarks.some((b) => b.path === currentPath);
  const entries = (listing?.entries ?? []).filter((e) =>
    search.trim() ? e.name.toLowerCase().includes(search.trim().toLowerCase()) : true
  );
  const sortedEntries = [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const deviceTransfers = activeTransfers.filter((t) => t.deviceId === device.id);

  return (
    <div className="space-y-5 animate-fade-rise">
      {/* Slim Drag-and-Drop Bar */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          const files = Array.from(e.dataTransfer.files || []);
          void handleFilesSelected(files);
        }}
        className={`glass rounded-2xl px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 transition-colors ${
          isDragOver ? 'border-[#F2B8C6]/60 bg-[#F2B8C6]/[0.06]' : ''
        }`}
      >
        <div className="flex items-center gap-3 text-center sm:text-left">
          <UploadCloud className="h-4 w-4 text-[#F2B8C6] shrink-0" aria-hidden="true" />
          <p className="text-sm text-zinc-300">Drop files or movies to send</p>
        </div>

        <div className="shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              void handleFilesSelected(files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-full bg-white text-zinc-950 hover:bg-zinc-200 px-4 py-1.5 text-xs font-medium transition-colors active:scale-[0.98]"
          >
            Choose Files
          </button>
        </div>
      </div>

      {/* Live Transfer Progress Bars */}
      {deviceTransfers.length > 0 && (
        <div className="space-y-2">
          {deviceTransfers.map((tr) => (
            <div key={tr.transferId} className="glass rounded-2xl px-5 py-3.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-zinc-100 truncate">{tr.fileName}</span>
                <div className="flex items-center gap-3 text-zinc-400 tabular-nums shrink-0">
                  {tr.status === 'uploading' && (
                    <>
                      <span className="text-[#F2B8C6]">{tr.speedMBps.toFixed(1)} MB/s</span>
                      <span>{formatEta(tr.etaSec)}</span>
                      <span className="text-zinc-200">{Math.round(tr.percent)}%</span>
                    </>
                  )}
                  {tr.status === 'complete' && <span className="text-emerald-400">Sent</span>}
                  {tr.status === 'error' && <span className="text-rose-400">{tr.error || 'Failed'}</span>}
                </div>
              </div>
              <div className="mt-2 h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${tr.status === 'complete' ? 100 : Math.min(100, tr.percent)}%`,
                    backgroundColor: tr.status === 'error' ? '#FB7185' : '#F2B8C6',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Folder Toggle Pills + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {listing?.parentPath && !isBookmarkRoot && (
            <button
              type="button"
              onClick={() => listing.parentPath && void loadDir(listing.parentPath)}
              title="Back to parent folder"
              aria-label="Back to parent folder"
              className="glass glass-hover inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs text-zinc-300"
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>..</span>
            </button>
          )}

          {bookmarks.map((bm) => {
            const active = currentPath === bm.path;
            return (
              <button
                key={bm.path}
                type="button"
                onClick={() => {
                  sound.tick();
                  void loadDir(bm.path);
                }}
                className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#F2B8C6] text-[#1A1014]'
                    : 'glass glass-hover text-zinc-300 hover:text-white'
                }`}
              >
                {bm.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-56">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500"
            aria-hidden="true"
          />
          <label htmlFor="folder-search" className="sr-only">
            Search folder
          </label>
          <input
            id="folder-search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search folder…"
            className="w-full rounded-full bg-white/[0.04] border border-white/[0.08] pl-9 pr-4 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#F2B8C6]/50 focus:outline-none"
          />
        </div>
      </div>

      {/* Spacious File List */}
      <div className="glass rounded-2xl overflow-hidden">
        {error ? (
          <div className="py-12 px-6 text-center">
            <p className="text-sm text-zinc-300">{error}</p>
            <button
              type="button"
              onClick={() => void loadDir(currentPath)}
              className="mt-4 glass glass-hover inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs text-zinc-200"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Try Again
            </button>
          </div>
        ) : loading ? (
          <div className="divide-y divide-white/[0.05]">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center justify-between px-5 py-4">
                <div className="flex items-center gap-3">
                  <div className="h-4 w-4 rounded skeleton-shimmer" />
                  <div className="h-3.5 w-48 rounded-full skeleton-shimmer" />
                </div>
                <div className="h-3 w-16 rounded-full skeleton-shimmer" />
              </div>
            ))}
          </div>
        ) : sortedEntries.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm text-zinc-400">
              {search ? 'No matching files found' : 'This folder is empty'}
            </p>
            {!search && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 px-4 py-1.5 text-xs font-medium transition-colors"
              >
                Choose Files
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] max-h-[460px] overflow-y-auto">
            {sortedEntries.map((entry) => {
              const isConfirming = confirmDeletePath === entry.path;

              return (
                <div
                  key={entry.path}
                  className="group flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.025] transition-colors"
                >
                  <button
                    type="button"
                    disabled={!entry.isDir}
                    onClick={() => {
                      if (entry.isDir) {
                        sound.tick();
                        void loadDir(entry.path);
                      }
                    }}
                    className={`flex items-center gap-3.5 min-w-0 flex-1 text-left ${
                      entry.isDir ? 'cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    <span className="shrink-0">{renderIcon(entry)}</span>
                    <span className="text-sm text-zinc-200 group-hover:text-white truncate">
                      {entry.name}
                    </span>
                  </button>

                  <div className="flex items-center gap-4 shrink-0">
                    <span className="hidden sm:inline text-xs text-zinc-500 tabular-nums">
                      {entry.isDir ? 'Folder' : formatBytes(entry.size)}
                    </span>
                    <span className="hidden md:inline text-xs text-zinc-600 tabular-nums w-16 text-right">
                      {formatDateShort(entry.mtime)}
                    </span>

                    {!entry.isDir && (
                      <div className="flex items-center gap-1 opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <a
                          href={getFileDownloadUrl(device.id, entry.path)}
                          download
                          title={`Download ${entry.name}`}
                          aria-label={`Download ${entry.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition-colors"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>

                        {isConfirming ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingPath === entry.path}
                              onClick={() => void handleDelete(entry)}
                              aria-label="Confirm delete"
                              className="flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePath(null)}
                              aria-label="Cancel delete"
                              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.06] text-zinc-400"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePath(entry.path)}
                            title={`Delete ${entry.name}`}
                            aria-label={`Delete ${entry.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-rose-500/15 text-zinc-500 hover:text-rose-300 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
