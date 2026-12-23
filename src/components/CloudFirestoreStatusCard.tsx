import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Database,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { DriveBackupCounts, FirestoreSyncState } from '../types';
import {
  FIRESTORE_OWNER_EMAIL,
} from '../utils/firestoreSync';
import {
  formatGoogleAuthError,
  signInGoogleDrive,
} from '../utils/googleDriveAuth';

interface CloudFirestoreStatusCardProps {
  state: FirestoreSyncState;
  onSyncNow: () => Promise<void>;
  onRestoreNow: () => Promise<void>;
  onSignedIn: () => Promise<void>;
}

const COUNT_LABELS: Array<{ key: keyof Omit<DriveBackupCounts, 'photos'>; label: string }> = [
  { key: 'employees', label: 'Karyawan' },
  { key: 'attendance', label: 'Absensi' },
  { key: 'products', label: 'Produk' },
  { key: 'production', label: 'Produksi' },
  { key: 'materials', label: 'Stok Bahan' },
  { key: 'procurement', label: 'Kulakan' },
  { key: 'tasks', label: 'Tugas' },
  { key: 'violations', label: 'Pelanggaran' },
  { key: 'activities', label: 'Aktivitas' },
];

function formatTimeIndo(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CloudFirestoreStatusCard: React.FC<CloudFirestoreStatusCardProps> = ({
  state,
  onSyncNow,
  onRestoreNow,
  onSignedIn,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);

  const isBusy =
    signingIn ||
    state.status === 'connecting' ||
    state.status === 'syncing' ||
    state.status === 'restoring';

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setLoginError(null);
    try {
      await signInGoogleDrive({ forceAccountSelect: true });
      await onSignedIn();
    } catch (err) {
      const formatted = formatGoogleAuthError(err);
      setLoginError(formatted.message);
    } finally {
      setSigningIn(false);
    }
  };

  const badgeConfig = (() => {
    switch (state.status) {
      case 'synced':
        return {
          text: 'Aktif & Permanen',
          cls: 'bg-[#24724B]/12 text-[#24724B] border-[#24724B]/30',
        };
      case 'syncing':
        return {
          text: 'Menyimpan...',
          cls: 'bg-[#A34257]/12 text-[#A34257] border-[#A34257]/30',
        };
      case 'restoring':
        return {
          text: 'Memulihkan...',
          cls: 'bg-[#A34257]/12 text-[#A34257] border-[#A34257]/30',
        };
      case 'connecting':
        return {
          text: 'Menghubungkan...',
          cls: 'bg-[#9E630B]/12 text-[#9E630B] border-[#9E630B]/30',
        };
      case 'error':
        return {
          text: 'Perlu Dicek',
          cls: 'bg-[#B83B44]/12 text-[#B83B44] border-[#B83B44]/30',
        };
      default:
        return {
          text: 'Perlu Login Google Owner',
          cls: 'bg-[#9E630B]/12 text-[#9E630B] border-[#9E630B]/30',
        };
    }
  })();

  return (
    <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#24724B]/12 text-[#24724B] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-[#4D2F2D]">
                Database Cloud Permanen
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border ${badgeConfig.cls}`}
              >
                {state.status === 'synced' && <CheckCircle2 className="w-3 h-3" />}
                {(state.status === 'syncing' ||
                  state.status === 'restoring' ||
                  state.status === 'connecting') && (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                )}
                {state.status === 'error' && <AlertTriangle className="w-3 h-3" />}
                {badgeConfig.text}
              </span>
            </div>
            <p className="text-xs text-[#6D5854]">
              Semua data teks otomatis tersimpan permanen di Cloud Firestore sehingga tidak hilang
              saat server tidur atau dimulai ulang. Foto tetap dicadangkan melalui Google Drive di
              bawah.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {state.needsLogin ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleGoogleSignIn()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{signingIn ? 'Membuka Login...' : 'Masuk Google Owner'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onSyncNow()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#24724B] hover:bg-[#1E5F3E] text-white rounded-xl cursor-pointer disabled:opacity-60"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>Sinkron Sekarang</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmRestoreOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#F1ECE9] hover:bg-[#E6DFDA] text-[#4D2F2D] border border-[#D7CEC9] rounded-xl cursor-pointer disabled:opacity-60"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>Pulihkan dari Cloud</span>
              </button>
            </>
          )}
        </div>
      </div>

      {(loginError || (state.status === 'error' && state.message)) && (
        <div className="p-3 bg-[#B83B44]/10 border border-[#B83B44]/30 rounded-xl text-xs text-[#B83B44] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loginError || state.message}</span>
        </div>
      )}

      {state.status !== 'error' && state.message && (
        <div className="text-xs text-[#6D5854] flex flex-wrap items-center gap-x-4 gap-y-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl px-3.5 py-2.5">
          <span>{state.message}</span>
          {state.email && (
            <span>
              Akun: <strong className="text-[#4D2F2D]">{state.email}</strong>
            </span>
          )}
          {state.lastSyncedAt && (
            <span>
              Tersimpan terakhir:{' '}
              <strong className="text-[#4D2F2D]">{formatTimeIndo(state.lastSyncedAt)}</strong>
            </span>
          )}
        </div>
      )}

      {state.counts && (
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
          {COUNT_LABELS.map(({ key, label }) => (
            <div
              key={key}
              className="bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg px-2.5 py-2 text-center"
            >
              <p className="text-sm font-bold text-[#4D2F2D] leading-tight">
                {state.counts?.[key] ?? 0}
              </p>
              <p className="text-[10px] text-[#6D5854] leading-tight mt-0.5">{label}</p>
            </div>
          ))}
        </div>
      )}

      {state.needsLogin && (
        <p className="text-[11px] text-[#6D5854]">
          Login cukup dilakukan sekali memakai akun Owner{' '}
          <strong className="text-[#4D2F2D]">{FIRESTORE_OWNER_EMAIL}</strong>. Setelah itu, browser
          akan mengingat sesi login sehingga setiap perubahan otomatis tersimpan permanen.
        </p>
      )}

      {confirmRestoreOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-base font-bold text-[#4D2F2D]">Pulihkan Data dari Cloud?</h4>
              <button
                type="button"
                onClick={() => setConfirmRestoreOpen(false)}
                className="p-1 text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#6D5854] leading-relaxed">
              Seluruh data karyawan (beserta akses login), absensi, produk, produksi, stok bahan,
              kulakan, tugas, dan pelanggaran di server saat ini akan diganti dengan data permanen
              terakhir dari Cloud Firestore.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRestoreOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold text-[#4D2F2D] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmRestoreOpen(false);
                  void onRestoreNow();
                }}
                className="px-3.5 py-2 text-xs font-bold text-white bg-[#24724B] hover:bg-[#1E5F3E] rounded-xl cursor-pointer"
              >
                Ya, Pulihkan Sekarang
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
