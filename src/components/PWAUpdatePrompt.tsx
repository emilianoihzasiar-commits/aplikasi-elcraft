import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import {
  applyAppUpdate,
  subscribePwaUpdate,
  type PwaUpdateState,
} from '../utils/pwaUpdate';

export const PWAUpdatePrompt: React.FC = () => {
  const [updateState, setUpdateState] = useState<PwaUpdateState>({
    updateAvailable: false,
    isUpdating: false,
  });
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    return subscribePwaUpdate((next) => {
      setUpdateState(next);
      if (next.updateAvailable) {
        setDismissed(false);
      }
    });
  }, []);

  if (!updateState.updateAvailable || dismissed) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+var(--safe-bottom))] sm:bottom-[calc(1rem+var(--safe-bottom))] right-[calc(1rem+var(--safe-right))] left-[calc(1rem+var(--safe-left))] sm:left-auto z-50 max-w-sm flex items-center justify-between gap-3 rounded-2xl bg-[#FAF7F5] border border-[#A34257]/45 px-4 py-3 text-xs text-[#4D2F2D] shadow-2xl"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-xl bg-[#F2B6C0]/45 text-[#A34257] flex items-center justify-center shrink-0">
          <RefreshCw className={`w-4 h-4 ${updateState.isUpdating ? 'animate-spin' : ''}`} />
        </div>
        <div className="min-w-0">
          <p className="font-bold text-[#4D2F2D] leading-tight">Pembaruan tersedia</p>
          <p className="text-[11px] text-[#6D5854] truncate">
            Perbarui tanpa perlu instal ulang.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={updateState.isUpdating}
          onClick={() => void applyAppUpdate()}
          className="px-3 py-1.5 rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
        >
          {updateState.isUpdating ? 'Memuat...' : 'Perbarui'}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Tutup pemberitahuan pembaruan"
          className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
