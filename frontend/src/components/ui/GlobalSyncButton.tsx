import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuthStore } from '../../store/authStore';
import { studentsApi } from '../../api/client';
import SyncProgressModal, { SyncProgressState } from './SyncProgressModal';

interface Props {
  year?: number;
  className?: string;
  onSyncComplete?: () => void;
  label?: string;
}

export default function GlobalSyncButton({ year, className = '', onSyncComplete, label }: Props) {
  const { user } = useAuthStore();
  const [isSyncing, setIsSyncing] = useState(false);

  // Sync modal progress state
  const [modalProgress, setModalProgress] = useState<SyncProgressState>({
    isOpen: false,
    title: year ? `Year ${year} LeetCode Sync` : 'Overall LeetCode Sync',
    year,
    completed: 0,
    total: 0,
    progressPercentage: 0,
    successful: 0,
    failed: 0,
    elapsedTimeMs: 0,
    isFinished: false,
  });

  // Allow only Admin, Placement or HOD to trigger overall sync
  const canSync = user?.role === 'admin' || user?.role === 'hod' || user?.role === 'placement';

  const handleStartSync = async () => {
    if (!canSync) {
      toast.error('Only Admins, Placement Officers, or HODs can trigger sync');
      return;
    }

    if (isSyncing || (window as any)._isSyncRunning) {
      // Re-open modal if already running
      setModalProgress(prev => ({ ...prev, isOpen: true }));
      return;
    }

    (window as any)._isSyncRunning = true;
    setIsSyncing(true);

    // Reset and open modal
    setModalProgress({
      isOpen: true,
      title: year ? `Year ${year} LeetCode Sync` : 'Overall LeetCode Sync',
      year,
      completed: 0,
      total: 0,
      progressPercentage: 0,
      successful: 0,
      failed: 0,
      elapsedTimeMs: 0,
      isFinished: false,
      error: null,
    });

    try {
      const finalRes = await studentsApi.syncAllWithProgress({
        year,
        pollIntervalMs: 600,
        timeoutMs: 300_000,
        onProgress: ({ completed, total, progressPercentage, successful, failed, elapsedTimeMs }) => {
          setModalProgress(prev => ({
            ...prev,
            completed,
            total,
            progressPercentage,
            successful,
            failed,
            elapsedTimeMs: elapsedTimeMs || prev.elapsedTimeMs,
          }));
        },
      });

      const finalData = finalRes?.data || {};
      setModalProgress(prev => {
        const total = finalData.total || prev.total;
        const successful = finalData.successful ?? prev.successful;
        const failed = finalData.failed ?? prev.failed;
        const completed = finalData.completed || total;
        return {
          ...prev,
          completed,
          total,
          successful,
          failed,
          progressPercentage: 100,
          isFinished: true,
        };
      });

      toast.success(`Sync complete for ${year ? `Year ${year}` : 'all students'}!`);
      if (onSyncComplete) onSyncComplete();
      window.dispatchEvent(new CustomEvent('sync-completed'));
    } catch (err: any) {
      const msg = err?.message || 'Failed to sync';
      setModalProgress(prev => ({
        ...prev,
        isFinished: true,
        error: msg,
      }));
      toast.error(msg);
    } finally {
      setIsSyncing(false);
      (window as any)._isSyncRunning = false;
    }
  };

  const handleCloseModal = () => {
    setModalProgress(prev => ({ ...prev, isOpen: false }));
    if (modalProgress.isFinished) {
      if (onSyncComplete) onSyncComplete();
      window.dispatchEvent(new CustomEvent('sync-completed'));
    }
  };

  return (
    <>
      <div className={`inline-flex items-center gap-2 ${className}`}>
        <button
          onClick={handleStartSync}
          disabled={isSyncing}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#C58A22] hover:bg-[#A87418] transition-colors border-none cursor-pointer flex items-center gap-1.5 shadow-xs disabled:opacity-70"
          title="Fetch live LeetCode statistics and rankings"
        >
          <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
          <span>{label || (year ? `Sync Year ${year}` : 'Overall Sync')}</span>
        </button>
      </div>

      {/* Live Sync Progress Modal */}
      <SyncProgressModal
        progress={modalProgress}
        onClose={handleCloseModal}
      />
    </>
  );
}
