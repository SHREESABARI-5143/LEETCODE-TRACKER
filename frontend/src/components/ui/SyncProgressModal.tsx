import React from 'react';
import { RefreshCw, CheckCircle2, X } from 'lucide-react';

export interface SyncProgressState {
  isOpen: boolean;
  title: string;
  year?: number;
  completed: number;
  total: number;
  progressPercentage: number;
  successful: number;
  failed: number;
  elapsedTimeMs: number;
  isFinished: boolean;
  error?: string | null;
}

interface Props {
  progress: SyncProgressState;
  onClose: () => void;
}

export default function SyncProgressModal({ progress, onClose }: Props) {
  if (!progress.isOpen) return null;

  const total = progress.total || 0;
  const completed = progress.isFinished ? Math.max(progress.completed || 0, total) : (progress.completed || 0);
  const successful = progress.successful || (progress.isFinished ? Math.max(0, completed - (progress.failed || 0)) : 0);
  const failed = progress.failed || 0;
  const pct = progress.isFinished ? 100 : (progress.progressPercentage || (total > 0 ? Math.round((completed / total) * 100) : 0));

  return (
    <div className="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-md animate-fade-in">
      <div className="bg-[#0F172A] text-white px-4 py-3 rounded-xl shadow-2xl border border-slate-700/80 flex items-center justify-between gap-3 min-w-[340px]">
        <div className="flex items-center gap-2.5 min-w-0">
          {progress.isFinished ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          ) : (
            <RefreshCw className="w-4 h-4 text-amber-400 animate-spin flex-shrink-0" />
          )}

          <div className="text-xs font-semibold truncate leading-tight tracking-wide">
            {!progress.isFinished ? (
              <span>
                Syncing... {completed}/{total} ({pct}%) — {successful} OK, {failed} failed
              </span>
            ) : (
              <span className="text-emerald-300">
                Sync Complete! {completed}/{total} (100%) — {successful} OK, {failed} failed
              </span>
            )}
          </div>
        </div>

        <button
          onClick={onClose}
          className="text-slate-400 hover:text-white hover:bg-slate-800 p-1 rounded-md transition-colors border-none bg-transparent cursor-pointer flex-shrink-0 ml-2"
          title="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
