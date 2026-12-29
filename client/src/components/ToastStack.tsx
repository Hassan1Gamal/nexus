import React from 'react';
import { Check, AlertCircle, Info, X } from 'lucide-react';
import type { ToastItem } from '../types';

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed inset-x-0 top-5 z-50 flex flex-col items-center gap-2 px-4 pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto inline-flex items-center gap-2.5 max-w-md rounded-full bg-[#141418]/92 border border-white/[0.1] pl-3.5 pr-2.5 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.65)] backdrop-blur-2xl animate-fade-rise"
        >
          {toast.type === 'success' && (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-400">
              <Check className="h-3 w-3" aria-hidden="true" />
            </span>
          )}
          {toast.type === 'error' && (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-400/15 text-rose-400">
              <AlertCircle className="h-3 w-3" aria-hidden="true" />
            </span>
          )}
          {toast.type === 'info' && (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#F2B8C6]/15 text-[#F2B8C6]">
              <Info className="h-3 w-3" aria-hidden="true" />
            </span>
          )}

          <div className="min-w-0 flex items-center gap-2 text-xs">
            <span className="font-medium text-zinc-100 truncate">{toast.title}</span>
            {toast.description && (
              <span className="hidden sm:inline text-zinc-400 truncate max-w-[200px]">
                · {toast.description}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:text-zinc-200 transition-colors"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
};
