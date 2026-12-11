import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FolderSync,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { DriveSyncMeta } from '../types';
import {
  clearDriveAccessToken,
  getDriveAccessToken,
  initGoogleDriveAuth,
  logoutGoogleDrive,
  signInGoogleDrive,
  TARGET_DRIVE_EMAIL,
} from '../utils/googleDriveAuth';

interface GoogleDriveServerPanelProps {
  authToken: string;
  driveSyncMeta: DriveSyncMeta | null;
  onDriveSyncMetaUpdated: (meta: DriveSyncMeta) => void;
  onWorkspaceRestored: () => Promise<void>;
  onOpenCalendar?: () => void;
}

interface DriveRemoteUser {
  displayName?: string;
  emailAddress?: string;
  photoLink?: string;
}

interface DriveRemoteFile {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export const GoogleDriveServerPanel: React.FC<GoogleDriveServerPanelProps> = ({
  authToken,
  driveSyncMeta,
  onDriveSyncMetaUpdated,
  onWorkspaceRestored,
  onOpenCalendar,
}) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState<boolean>(Boolean(getDriveAccessToken()));
  const [connectedUser, setConnectedUser] = useState<DriveRemoteUser | null>(null);
  const [remoteFile, setRemoteFile] = useState<DriveRemoteFile | null>(null);
  const [isTargetEmailMatch, setIsTargetEmailMatch] = useState<boolean>(false);

  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSyncing, setIsSyncing] = useState<'push' | 'pull' | 'status' | null>(null);
  const [confirmAction, setConfirmAction] = useState<'push' | 'pull' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fetchDriveStatus = useCallback(
    async (explicitToken?: string | null) => {
      const token = explicitToken !== undefined ? explicitToken : getDriveAccessToken();
      setIsSyncing('status');
      try {
        const res = await fetch('/api/drive/status', {
          headers: {
            Authorization: `Bearer ${authToken}`,
            ...(token ? { 'x-drive-access-token': token } : {}),
          },
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          driveSyncMeta?: DriveSyncMeta;
          needsAuth?: boolean;
          connectedUser?: DriveRemoteUser | null;
          isTargetEmailMatch?: boolean;
          remoteFile?: DriveRemoteFile | null;
          error?: string;
        };
        if (data.driveSyncMeta) {
          onDriveSyncMetaUpdated(data.driveSyncMeta);
        }
        if (data.needsAuth) {
          clearDriveAccessToken();
          setHasDriveToken(false);
          setConnectedUser(null);
          setRemoteFile(null);
          setIsTargetEmailMatch(false);
        } else {
          setHasDriveToken(Boolean(token));
          setConnectedUser(data.connectedUser || null);
          setIsTargetEmailMatch(Boolean(data.isTargetEmailMatch));
          setRemoteFile(data.remoteFile || null);
        }
      } finally {
        setIsSyncing(null);
      }
    },
    [authToken, onDriveSyncMetaUpdated]
  );

  useEffect(() => {
    const unsub = initGoogleDriveAuth((user, tokenReady) => {
      setFirebaseUser(user);
      setHasDriveToken(tokenReady);
      if (tokenReady) {
        void fetchDriveStatus(getDriveAccessToken());
      } else {
        setConnectedUser(null);
        setRemoteFile(null);
        setIsTargetEmailMatch(false);
      }
    });
    return unsub;
  }, [fetchDriveStatus]);

  useEffect(() => {
    void fetchDriveStatus(getDriveAccessToken());
  }, [fetchDriveStatus]);

  const handleGoogleSignIn = async () => {
    setFeedback(null);
    setIsSigningIn(true);
    try {
      const { user, accessToken } = await signInGoogleDrive();
      setFirebaseUser(user);
      setHasDriveToken(Boolean(accessToken));
      if (!accessToken) {
        setFeedback({
          type: 'err',
          text: 'Izin akses Google Drive tidak diterima. Pastikan menyetujui izin Google Drive saat masuk.',
        });
        return;
      }
      await fetchDriveStatus(accessToken);
      const email = user.email || '';
      setFeedback({
        type: 'ok',
        text:
          email.toLowerCase() === TARGET_DRIVE_EMAIL.toLowerCase()
            ? `Terhubung ke Google Drive server pusat (${email}).`
            : `Terhubung sebagai ${email}. Disarankan menggunakan akun ${TARGET_DRIVE_EMAIL} untuk server pusat.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? `Gagal masuk dengan Google: ${err.message}`
            : 'Gagal masuk dengan akun Google.',
      });
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    setFeedback(null);
    await logoutGoogleDrive();
    setFirebaseUser(null);
    setHasDriveToken(false);
    setConnectedUser(null);
    setRemoteFile(null);
    setIsTargetEmailMatch(false);
  };

  const executeConfirmedAction = async () => {
    const action = confirmAction;
    if (!action) return;
    setConfirmAction(null);
    setFeedback(null);

    const driveToken = getDriveAccessToken();
    if (!driveToken) {
      setHasDriveToken(false);
      setFeedback({
        type: 'err',
        text: 'Sesi token Google Drive belum aktif. Silakan klik "Sign in with Google" terlebih dahulu.',
      });
      return;
    }

    setIsSyncing(action);
    try {
      const endpoint = action === 'push' ? '/api/drive/push' : '/api/drive/pull';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
          'x-drive-access-token': driveToken,
        },
        body: JSON.stringify({
          fileId: remoteFile?.id || driveSyncMeta?.fileId,
        }),
      });
      const data = await res.json();

      if (res.status === 401 || data?.needsAuth) {
        clearDriveAccessToken();
        setHasDriveToken(false);
        setConnectedUser(null);
        setFeedback({
          type: 'err',
          text: data?.error || 'Sesi Google Drive kedaluwarsa. Silakan Sign in with Google ulang.',
        });
        return;
      }

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data?.error || 'Gagal menyinkronkan data dengan Google Drive.',
        });
        return;
      }

      if (data.driveSyncMeta) {
        onDriveSyncMetaUpdated(data.driveSyncMeta);
      }
      if (data.remoteFile) {
        setRemoteFile(data.remoteFile);
      }
      if (typeof data.isTargetEmailMatch === 'boolean') {
        setIsTargetEmailMatch(data.isTargetEmailMatch);
      }

      if (action === 'pull') {
        await onWorkspaceRestored();
      }

      setFeedback({
        type: 'ok',
        text:
          action === 'push'
            ? `Data server pusat berhasil disimpan ke Google Drive (${data.connectedEmail || TARGET_DRIVE_EMAIL}).`
            : `Data server pusat berhasil dimuat dari Google Drive (${data.connectedEmail || TARGET_DRIVE_EMAIL}).`,
      });
    } catch {
      setFeedback({
        type: 'err',
        text: 'Gagal terhubung ke server saat menyinkronkan Google Drive.',
      });
    } finally {
      setIsSyncing(null);
    }
  };

  const activeEmail =
    connectedUser?.emailAddress || firebaseUser?.email || driveSyncMeta?.connectedEmail || '';
  const folderName = driveSyncMeta?.folderName || 'elcraft karyawan Server';
  const fileName = driveSyncMeta?.fileName || 'elcraft-karyawan-central-db.json';
  const targetEmail = driveSyncMeta?.targetEmail || TARGET_DRIVE_EMAIL;
  const viewLink =
    remoteFile?.webViewLink ||
    (driveSyncMeta?.fileId
      ? `https://drive.google.com/file/d/${driveSyncMeta.fileId}/view`
      : undefined);

  return (
    <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <Cloud className="w-5 h-5 text-[#A34257]" />
              <span>Server Pusat Google Drive</span>
            </h3>
            {hasDriveToken ? (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold border ${
                  isTargetEmailMatch
                    ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
                    : 'bg-[#9E630B]/10 border-[#9E630B]/30 text-[#9E630B]'
                }`}
              >
                <CheckCircle2 className="w-3 h-3" />
                <span>
                  {isTargetEmailMatch
                    ? `Terhubung: ${activeEmail}`
                    : `Akun Aktif: ${activeEmail || 'Google'}`}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-[#F1ECE9] border border-[#D7CEC9] text-[#6D5854]">
                <span>Perlu Masuk Google Drive</span>
              </span>
            )}
          </div>
          <p className="text-xs text-[#6D5854]">
            Akun pusat: <strong className="text-[#4D2F2D]">{targetEmail}</strong> · Berkas:{' '}
            <span className="font-medium text-[#4D2F2D]">
              {folderName}/{fileName}
            </span>
          </p>
        </div>

        {/* Auth or Sync Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {!hasDriveToken ? (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGoogleSignIn()}
              className="inline-flex items-center gap-2.5 px-4 py-2.5 bg-white hover:bg-[#F8F9FA] text-[#1F1F1F] border border-[#747775]/50 rounded-xl text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{isSigningIn ? 'Menghubungkan...' : 'Sign in with Google'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isSyncing !== null}
                onClick={() => setConfirmAction('push')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-50"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>{isSyncing === 'push' ? 'Menyimpan...' : 'Simpan ke Google Drive'}</span>
              </button>

              <button
                type="button"
                disabled={isSyncing !== null}
                onClick={() => setConfirmAction('pull')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#A34257]/50 text-[#A34257] rounded-xl cursor-pointer disabled:opacity-50"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>{isSyncing === 'pull' ? 'Memuat...' : 'Muat dari Google Drive'}</span>
              </button>

              <button
                type="button"
                disabled={isSyncing !== null}
                onClick={() => void fetchDriveStatus()}
                className="p-2 rounded-xl bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
                title="Periksa ulang status Google Drive"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isSyncing === 'status' ? 'animate-spin' : ''}`}
                />
              </button>

              <button
                type="button"
                onClick={() => void handleGoogleLogout()}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#6D5854] hover:text-[#B83B44] rounded-xl cursor-pointer"
                title="Putuskan koneksi Google Drive"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Ganti Akun</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Account Mismatch Warning */}
      {hasDriveToken && activeEmail && !isTargetEmailMatch && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-xl bg-[#9E630B]/10 border border-[#9E630B]/30 text-xs text-[#9E630B]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Saat ini terhubung ke <strong>{activeEmail}</strong>, bukan{' '}
              <strong>{targetEmail}</strong>. Klik &ldquo;Ganti Akun&rdquo; lalu pilih akun{' '}
              <strong>{targetEmail}</strong> agar seluruh data tersimpan di server pusat yang sesuai.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            className="px-3 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#9E630B]/40 text-[#4D2F2D] font-semibold cursor-pointer shrink-0"
          >
            Pilih {targetEmail}
          </button>
        </div>
      )}

      {/* Sync Info Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-[11px] text-[#6D5854]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[#4D2F2D] font-medium">
            <FolderSync className="w-3.5 h-3.5 text-[#A34257]" />
            <span>
              Sinkronisasi terakhir:{' '}
              {driveSyncMeta?.lastSyncedAt
                ? `${new Date(driveSyncMeta.lastSyncedAt).toLocaleString('id-ID')} (${
                    driveSyncMeta.lastDirection === 'pull' ? 'Muat dari Drive' : 'Simpan ke Drive'
                  }${driveSyncMeta.lastSyncedBy ? ` oleh ${driveSyncMeta.lastSyncedBy}` : ''})`
                : 'Belum pernah disinkronkan'}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onOpenCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="inline-flex items-center gap-1 text-[#A34257] font-semibold hover:underline cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Buka Google Kalender</span>
            </button>
          )}
          {viewLink && (
            <a
              href={viewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#A34257] font-semibold hover:underline"
            >
              <span>Lihat Berkas di Drive</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
              : 'bg-[#B83B44]/10 border-[#B83B44]/30 text-[#B83B44]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Mandatory User Confirmation Modal before Mutating/Overwriting Drive or Server Data */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-[#4D2F2D]/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#F2B6C0]/40 text-[#A34257] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#4D2F2D]">
                    {confirmAction === 'push'
                      ? 'Konfirmasi Simpan ke Google Drive'
                      : 'Konfirmasi Muat dari Google Drive'}
                  </h4>
                  <p className="text-[11px] text-[#6D5854]">
                    Akun Google: {activeEmail || targetEmail}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="p-1.5 rounded-lg bg-[#F1ECE9] text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs text-[#4D2F2D] space-y-1.5">
              {confirmAction === 'push' ? (
                <>
                  <p>
                    Tindakan ini akan <strong>membuat atau memperbarui</strong> berkas{' '}
                    <strong>
                      {folderName}/{fileName}
                    </strong>{' '}
                    di Google Drive akun <strong>{activeEmail || targetEmail}</strong>.
                  </p>
                  <p className="text-[#6D5854]">
                    Seluruh data karyawan, absensi, produk master, hasil produksi, tugas, dan
                    aktivitas terbaru akan disimpan sebagai salinan server pusat.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Tindakan ini akan mengunduh berkas{' '}
                    <strong>
                      {folderName}/{fileName}
                    </strong>{' '}
                    dari Google Drive akun <strong>{activeEmail || targetEmail}</strong> dan{' '}
                    <strong className="text-[#B83B44]">menimpa data server aktif saat ini</strong>.
                  </p>
                  <p className="text-[#6D5854]">
                    Pastikan Anda benar-benar ingin memulihkan seluruh data aplikasi dari cadangan
                    Google Drive.
                  </p>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 text-xs font-semibold bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedAction()}
                className={`px-4 py-2 text-xs font-bold rounded-xl cursor-pointer ${
                  confirmAction === 'push'
                    ? 'bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D]'
                    : 'bg-[#A34257] hover:bg-[#8C3448] text-white'
                }`}
              >
                {confirmAction === 'push' ? 'Ya, Simpan ke Drive' : 'Ya, Muat ke Server'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
