import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FolderOpen,
  FolderSync,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { DriveBackupCounts, DriveSyncMeta } from '../types';
import {
  clearDriveAccessToken,
  formatGoogleAuthError,
  getDriveAccessToken,
  initGoogleDriveAuth,
  isInAppBrowser,
  isRunningInIframe,
  isStandalonePwa,
  logoutGoogleDrive,
  signInGoogleDrive,
  TARGET_DRIVE_EMAIL,
  type GoogleSignInOptions,
} from '../utils/googleDriveAuth';

interface GoogleDriveServerPanelProps {
  authToken: string;
  driveSyncMeta: DriveSyncMeta | null;
  onDriveSyncMetaUpdated: (meta: DriveSyncMeta) => void;
  autoSyncEnabled?: boolean;
  autoSyncStatus?: 'idle' | 'syncing' | 'error';
  hasUnsyncedChanges?: boolean;
  onAutoSyncChange?: (enabled: boolean) => void;
  onSynced?: () => void;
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

const BACKUP_COUNT_LABELS: Array<{ key: keyof DriveBackupCounts; label: string }> = [
  { key: 'employees', label: 'Karyawan' },
  { key: 'attendance', label: 'Absensi' },
  { key: 'products', label: 'Produk' },
  { key: 'production', label: 'Produksi' },
  { key: 'materials', label: 'Stok Bahan' },
  { key: 'procurement', label: 'Kulakan' },
  { key: 'tasks', label: 'Tugas' },
  { key: 'violations', label: 'Pelanggaran' },
  { key: 'activities', label: 'Aktivitas' },
  { key: 'photos', label: 'Foto' },
];

export const GoogleDriveServerPanel: React.FC<GoogleDriveServerPanelProps> = ({
  authToken,
  driveSyncMeta,
  onDriveSyncMetaUpdated,
  autoSyncEnabled = false,
  autoSyncStatus = 'idle',
  hasUnsyncedChanges = false,
  onAutoSyncChange,
  onSynced,
  onWorkspaceRestored,
  onOpenCalendar,
}) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState<boolean>(Boolean(getDriveAccessToken()));
  const [connectedUser, setConnectedUser] = useState<DriveRemoteUser | null>(null);
  const [remoteFile, setRemoteFile] = useState<DriveRemoteFile | null>(null);
  const [remoteFolderLink, setRemoteFolderLink] = useState<string | undefined>(undefined);
  const [liveCounts, setLiveCounts] = useState<DriveBackupCounts | null>(null);
  const [isTargetEmailMatch, setIsTargetEmailMatch] = useState<boolean>(false);

  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSyncing, setIsSyncing] = useState<'push' | 'pull' | 'status' | null>(null);
  const [confirmAction, setConfirmAction] = useState<'push' | 'pull' | 'enable-auto-sync' | null>(
    null
  );
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    scopeMissing?: boolean;
    suggestNewTab?: boolean;
  } | null>(null);
  const [preferAccountSelect, setPreferAccountSelect] = useState(false);
  const [preferConsent, setPreferConsent] = useState(false);
  const statusReqIdRef = useRef(0);

  const fetchDriveStatus = useCallback(
    async (
      explicitToken?: string | null,
      options?: { showError?: boolean }
    ): Promise<{
      ok: boolean;
      error?: string;
      scopeMissing?: boolean;
      apiDisabled?: boolean;
      email?: string;
      isTargetEmailMatch?: boolean;
    }> => {
      const reqId = ++statusReqIdRef.current;
      const token = explicitToken !== undefined ? explicitToken : getDriveAccessToken();
      setIsSyncing('status');
      try {
        const res = await fetch('/api/drive/status', {
          headers: {
            Authorization: `Bearer ${authToken}`,
            ...(token ? { 'x-google-access-token': token } : {}),
          },
        });
        const data = (await res.json().catch(() => ({}))) as {
          driveSyncMeta?: DriveSyncMeta;
          counts?: DriveBackupCounts;
          folderLink?: string;
          needsAuth?: boolean;
          scopeMissing?: boolean;
          apiDisabled?: boolean;
          connectedUser?: DriveRemoteUser | null;
          isTargetEmailMatch?: boolean;
          remoteFile?: DriveRemoteFile | null;
          error?: string;
        };
        if (reqId !== statusReqIdRef.current) {
          return { ok: false };
        }
        if (data.driveSyncMeta) {
          onDriveSyncMetaUpdated(data.driveSyncMeta);
        }
        if (data.counts) {
          setLiveCounts(data.counts);
        }
        if (data.folderLink) {
          setRemoteFolderLink(data.folderLink);
        }
        const embedded = isRunningInIframe() || isInAppBrowser() || isStandalonePwa();
        if (!res.ok) {
          const message = data.error || 'Gagal memeriksa status koneksi Google Drive.';
          if (data.scopeMissing) setPreferConsent(true);
          if (options?.showError) {
            setFeedback({
              type: 'err',
              text: message,
              scopeMissing: Boolean(data.scopeMissing),
              suggestNewTab: embedded && !data.apiDisabled,
            });
          }
          return {
            ok: false,
            error: message,
            scopeMissing: Boolean(data.scopeMissing),
            apiDisabled: Boolean(data.apiDisabled),
          };
        }
        if (data.needsAuth) {
          if (token && token === getDriveAccessToken()) {
            clearDriveAccessToken();
          }
          if (!token && getDriveAccessToken()) {
            return { ok: false };
          }
          setHasDriveToken(false);
          setConnectedUser(null);
          setRemoteFile(null);
          setIsTargetEmailMatch(false);
          if (data.scopeMissing) setPreferConsent(true);
          const message =
            data.error ||
            (token
              ? 'Sesi Google Drive ditolak atau sudah kedaluwarsa. Silakan masuk ulang dengan Google.'
              : undefined);
          if (message && (options?.showError || token)) {
            setFeedback({
              type: 'err',
              text: message,
              scopeMissing: Boolean(data.scopeMissing),
              suggestNewTab: embedded && !data.apiDisabled,
            });
          }
          return {
            ok: false,
            error: message,
            scopeMissing: Boolean(data.scopeMissing),
            apiDisabled: Boolean(data.apiDisabled),
          };
        }
        if (data.error) {
          setConnectedUser(null);
          setRemoteFile(null);
          setIsTargetEmailMatch(false);
          if (data.scopeMissing) setPreferConsent(true);
          setFeedback({
            type: 'err',
            text: data.error,
            scopeMissing: Boolean(data.scopeMissing),
            suggestNewTab: embedded && !data.apiDisabled,
          });
          return {
            ok: false,
            error: data.error,
            scopeMissing: Boolean(data.scopeMissing),
            apiDisabled: Boolean(data.apiDisabled),
          };
        }
        setPreferConsent(false);
        setHasDriveToken(Boolean(token));
        setConnectedUser(data.connectedUser || null);
        setIsTargetEmailMatch(Boolean(data.isTargetEmailMatch));
        setRemoteFile(data.remoteFile || null);
        return {
          ok: true,
          email: data.connectedUser?.emailAddress,
          isTargetEmailMatch: Boolean(data.isTargetEmailMatch),
        };
      } catch {
        if (reqId !== statusReqIdRef.current) {
          return { ok: false };
        }
        const message = 'Gagal menghubungi server saat memeriksa status Google Drive.';
        if (options?.showError || token) {
          setFeedback({ type: 'err', text: message });
        }
        return { ok: false, error: message };
      } finally {
        if (reqId === statusReqIdRef.current) {
          setIsSyncing(null);
        }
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

  const handleGoogleSignIn = async (options?: GoogleSignInOptions) => {
    setFeedback(null);
    setIsSigningIn(true);
    try {
      const mergedOptions: GoogleSignInOptions = {
        forceAccountSelect: preferAccountSelect,
        forceConsent: preferConsent,
        ...options,
      };
      const { user, accessToken } = await signInGoogleDrive(mergedOptions);
      setFirebaseUser(user);
      setPreferAccountSelect(false);
      if (!accessToken) {
        setHasDriveToken(false);
        setPreferConsent(true);
        setFeedback({
          type: 'err',
          text: 'Izin akses Google Drive tidak diterima. Klik "Minta Ulang Izin Google" lalu centang kotak izin Google Drive & Google Calendar.',
          scopeMissing: true,
          suggestNewTab: isRunningInIframe() || isInAppBrowser() || isStandalonePwa(),
        });
        return;
      }
      const status = await fetchDriveStatus(accessToken, { showError: true });
      if (!status.ok) {
        if (status.error) {
          setFeedback({
            type: 'err',
            text: status.error,
            scopeMissing: Boolean(status.scopeMissing),
            suggestNewTab:
              !status.apiDisabled &&
              (isRunningInIframe() || isInAppBrowser() || isStandalonePwa()),
          });
        }
        return;
      }
      const email = status.email || user.email || '';
      const matched =
        status.isTargetEmailMatch ?? email.toLowerCase() === TARGET_DRIVE_EMAIL.toLowerCase();
      setFeedback({
        type: 'ok',
        text: matched
          ? `Terhubung ke Google Drive server pusat (${email}).`
          : `Terhubung sebagai ${email}. Disarankan menggunakan akun ${TARGET_DRIVE_EMAIL} untuk server pusat.`,
      });
    } catch (err) {
      const formatted = formatGoogleAuthError(err);
      setFeedback({
        type: 'err',
        text: formatted.message,
        suggestNewTab: formatted.suggestNewTab,
      });
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    setFeedback(null);
    setPreferAccountSelect(true);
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

    if (action === 'enable-auto-sync') {
      if (!getDriveAccessToken()) {
        setHasDriveToken(false);
        setFeedback({
          type: 'err',
          text: 'Sesi Google Drive belum aktif. Silakan klik "Sign in with Google" terlebih dahulu.',
        });
        return;
      }
      onAutoSyncChange?.(true);
      setFeedback({
        type: 'ok',
        text: 'Sinkron otomatis Google Drive aktif. Setiap perubahan data selama sesi Google aktif akan otomatis disimpan ke Drive.',
      });
      return;
    }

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
          'x-google-access-token': driveToken,
        },
        body: JSON.stringify({
          fileId: remoteFile?.id || driveSyncMeta?.fileId,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401 || data?.needsAuth) {
        clearDriveAccessToken();
        setHasDriveToken(false);
        setConnectedUser(null);
        setFeedback({
          type: 'err',
          text: data?.error || 'Sesi Google Drive kedaluwarsa. Silakan Sign in with Google ulang.',
          scopeMissing: Boolean(data?.scopeMissing),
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
      if (data.counts) {
        setLiveCounts(data.counts as DriveBackupCounts);
      }
      if (data.folderLink) {
        setRemoteFolderLink(String(data.folderLink));
      }
      if (data.remoteFile) {
        setRemoteFile(data.remoteFile);
      }
      if (typeof data.isTargetEmailMatch === 'boolean') {
        setIsTargetEmailMatch(data.isTargetEmailMatch);
      }
      onSynced?.();

      if (action === 'pull') {
        await onWorkspaceRestored();
      }

      const emailLabel = data.connectedEmail || TARGET_DRIVE_EMAIL;
      if (action === 'push') {
        const photosTotal = Number(data.photosTotal || 0);
        const photosUploaded = Number(data.photosUploaded || 0);
        const photosFailed = Number(data.photosFailed || 0);
        const photoNote =
          photosTotal > 0
            ? ` (${photosUploaded > 0 ? `${photosUploaded} foto baru diunggah, ` : ''}total ${photosTotal} foto${photosFailed > 0 ? `, ${photosFailed} gagal` : ''})`
            : '';
        setFeedback({
          type: 'ok',
          text: `Seluruh data${photoNote} berhasil disimpan ke Google Drive (${emailLabel}).`,
        });
      } else {
        const photosRestored = Number(data.photosRestored || 0);
        const photosFailed = Number(data.photosFailed || 0);
        const photoNote =
          photosRestored > 0 || photosFailed > 0
            ? ` (${photosRestored} foto dipulihkan${photosFailed > 0 ? `, ${photosFailed} gagal` : ''})`
            : '';
        setFeedback({
          type: 'ok',
          text: `Seluruh data${photoNote} berhasil dimuat dari Google Drive (${emailLabel}).`,
        });
      }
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
  const folderLink =
    remoteFolderLink ||
    (driveSyncMeta?.folderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(driveSyncMeta.folderId)}`
      : undefined);
  const viewLink =
    remoteFile?.webViewLink ||
    (driveSyncMeta?.fileId
      ? `https://drive.google.com/file/d/${driveSyncMeta.fileId}/view`
      : undefined);
  const displayCounts = liveCounts || driveSyncMeta?.lastCounts || null;
  const isEmbeddedContext = isRunningInIframe() || isInAppBrowser() || isStandalonePwa();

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
            ) : firebaseUser?.email ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-[#9E630B]/10 border border-[#9E630B]/30 text-[#9E630B]">
                <span>Gmail Terhubung · Perlu Perpanjang Akses Drive</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-[#F1ECE9] border border-[#D7CEC9] text-[#6D5854]">
                <span>Perlu Masuk Google Drive</span>
              </span>
            )}
            {hasDriveToken && autoSyncEnabled && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#24724B]/10 border border-[#24724B]/30 text-[#24724B]">
                <RefreshCw className={`w-3 h-3 ${autoSyncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                <span>
                  {autoSyncStatus === 'syncing'
                    ? 'Menyinkronkan...'
                    : autoSyncStatus === 'error'
                    ? 'Auto-Sinkron Gagal'
                    : 'Auto-Sinkron Aktif'}
                </span>
              </span>
            )}
            {hasDriveToken && hasUnsyncedChanges && !autoSyncEnabled && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#9E630B]/10 border border-[#9E630B]/30 text-[#9E630B]">
                <span>Ada data baru belum disimpan</span>
              </span>
            )}
          </div>
          <p className="text-xs text-[#6D5854]">
            Akun pusat: <strong className="text-[#4D2F2D]">{targetEmail}</strong> · Folder:{' '}
            <span className="font-medium text-[#4D2F2D]">{folderName}</span>{' '}
            <span className="text-[#9A8783]">({fileName} + Foto/)</span>
          </p>
          {!hasDriveToken && firebaseUser?.email && (
            <p className="text-[11px] text-[#6D5854]">
              Akun Gmail <strong className="text-[#4D2F2D]">{firebaseUser.email}</strong> tetap
              terhubung untuk Database Cloud Permanen. Izin sementara Google Drive &amp; Kalender
              otomatis berakhir setelah ±1 jam atau saat halaman dimuat ulang — klik{' '}
              <strong>Sign in with Google</strong> untuk memperpanjang akses kapan saja.
            </p>
          )}
          {!hasDriveToken && isEmbeddedContext && (
            <p className="text-[11px] text-[#9E630B]">
              Tips: jika jendela login Google tertutup/diblokir di tampilan ini, buka lewat{' '}
              <strong>Buka di Tab Baru</strong> (Chrome/Safari) lalu centang izin Google Drive saat
              masuk.
            </p>
          )}
        </div>

        {/* Auth or Sync Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {!hasDriveToken ? (
            <>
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
              {isEmbeddedContext && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 bg-[#F1ECE9] hover:bg-[#D7CEC9] text-[#4D2F2D] border border-[#D7CEC9] rounded-xl text-xs font-semibold transition-colors"
                >
                  <span>Buka di Tab Baru</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isSyncing !== null}
                onClick={() => setConfirmAction('push')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-50"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>{isSyncing === 'push' ? 'Menyimpan...' : 'Simpan Semua ke Drive'}</span>
              </button>

              {onAutoSyncChange && (
                <button
                  type="button"
                  disabled={isSyncing !== null}
                  onClick={() => {
                    if (autoSyncEnabled) {
                      onAutoSyncChange(false);
                      setFeedback({
                        type: 'ok',
                        text: 'Sinkron otomatis dimatikan. Anda tetap bisa klik "Simpan Semua ke Drive" kapan saja.',
                      });
                    } else {
                      setConfirmAction('enable-auto-sync');
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border cursor-pointer disabled:opacity-50 transition-colors ${
                    autoSyncEnabled
                      ? 'bg-[#24724B]/12 border-[#24724B]/40 text-[#24724B] hover:bg-[#24724B]/20'
                      : 'bg-[#F1ECE9] border-[#D7CEC9] text-[#4D2F2D] hover:bg-[#D7CEC9]'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${autoSyncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                  <span>{autoSyncEnabled ? 'Auto-Sinkron: Aktif' : 'Aktifkan Auto-Sinkron'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={isSyncing !== null}
                onClick={() => setConfirmAction('pull')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#A34257]/50 text-[#A34257] rounded-xl cursor-pointer disabled:opacity-50"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>{isSyncing === 'pull' ? 'Memuat...' : 'Muat dari Drive'}</span>
              </button>

              <button
                type="button"
                disabled={isSyncing !== null}
                onClick={() => void fetchDriveStatus(undefined, { showError: true })}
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
            onClick={() => void handleGoogleSignIn({ forceAccountSelect: true })}
            className="px-3 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#9E630B]/40 text-[#4D2F2D] font-semibold cursor-pointer shrink-0"
          >
            Pilih {targetEmail}
          </button>
        </div>
      )}

      {/* Sync Info Strip */}
      <div className="rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] px-3.5 py-2.5 space-y-2.5 text-[11px] text-[#6D5854]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-[#4D2F2D] font-medium">
              <FolderSync className="w-3.5 h-3.5 text-[#A34257]" />
              <span>
                Sinkronisasi terakhir:{' '}
                {driveSyncMeta?.lastSyncedAt
                  ? `${new Date(driveSyncMeta.lastSyncedAt).toLocaleString('id-ID')} (${
                      driveSyncMeta.lastDirection === 'pull'
                        ? 'Muat dari Drive'
                        : driveSyncMeta.lastMode === 'auto'
                        ? 'Otomatis ke Drive'
                        : 'Simpan ke Drive'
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
                <span>Google Kalender</span>
              </button>
            )}
            {folderLink && (
              <a
                href={folderLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#A34257] font-semibold hover:underline"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Buka Folder di Drive</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {viewLink && (
              <a
                href={viewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#A34257] font-semibold hover:underline"
              >
                <span>Lihat Berkas DB</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        {displayCounts && (
          <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-1.5 pt-2 border-t border-[#D7CEC9]/80">
            {BACKUP_COUNT_LABELS.map(({ key, label }) => (
              <div
                key={key}
                className="px-2 py-1 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9]/70 flex items-center justify-between lg:flex-col lg:items-start gap-0.5"
              >
                <span className="text-[10px] text-[#6D5854] truncate">{label}</span>
                <span className="text-xs font-bold text-[#4D2F2D] tabular-nums">
                  {displayCounts[key] ?? 0}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 p-3 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
              : 'bg-[#B83B44]/10 border-[#B83B44]/30 text-[#B83B44]'
          }`}
        >
          <span>{feedback.text}</span>
          {feedback.type === 'err' && (feedback.scopeMissing || feedback.suggestNewTab) && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {feedback.scopeMissing && (
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void handleGoogleSignIn({ forceConsent: true })}
                  className="px-3 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#B83B44]/40 text-[#4D2F2D] font-semibold hover:bg-white cursor-pointer disabled:opacity-50"
                >
                  Minta Ulang Izin Google
                </button>
              )}
              {feedback.suggestNewTab && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#B83B44]/40 text-[#4D2F2D] font-semibold hover:bg-white"
                >
                  <span>Buka di Tab Baru</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}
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
                      ? 'Konfirmasi Simpan Semua ke Google Drive'
                      : confirmAction === 'enable-auto-sync'
                      ? 'Aktifkan Sinkron Otomatis ke Google Drive'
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
                    Tindakan ini akan <strong>membuat atau memperbarui</strong> folder{' '}
                    <strong>{folderName}</strong> (berkas <strong>{fileName}</strong> beserta folder{' '}
                    <strong>Foto/</strong>) di Google Drive akun{' '}
                    <strong>{activeEmail || targetEmail}</strong>.
                  </p>
                  <p className="text-[#6D5854]">
                    Mencakup seluruh data karyawan, absensi, produk master, hasil produksi, stok
                    bahan, catatan &amp; pengajuan kulakan, tugas, poin pelanggaran, aktivitas,
                    lokasi kerja, pengaturan pengingat, dan semua foto yang diunggah (hanya foto
                    baru yang diunggah ulang).
                  </p>
                </>
              ) : confirmAction === 'enable-auto-sync' ? (
                <>
                  <p>
                    Selama Anda tetap terhubung dengan Google pada sesi ini, setiap perubahan data
                    di aplikasi akan <strong>otomatis memperbarui</strong> berkas{' '}
                    <strong>{fileName}</strong> dan foto baru di folder{' '}
                    <strong>{folderName}</strong> pada Google Drive akun{' '}
                    <strong>{activeEmail || targetEmail}</strong>.
                  </p>
                  <p className="text-[#6D5854]">
                    Jika halaman dimuat ulang atau sesi Google berakhir (sekitar 1 jam), sinkron
                    otomatis akan berhenti demi keamanan hingga Anda masuk kembali dengan Google.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Tindakan ini akan mengunduh berkas{' '}
                    <strong>
                      {folderName}/{fileName}
                    </strong>{' '}
                    beserta foto yang hilang dari Google Drive akun{' '}
                    <strong>{activeEmail || targetEmail}</strong> dan{' '}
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
                    : confirmAction === 'enable-auto-sync'
                    ? 'bg-[#24724B] hover:bg-[#1D5C3C] text-white'
                    : 'bg-[#A34257] hover:bg-[#8C3448] text-white'
                }`}
              >
                {confirmAction === 'push'
                  ? 'Ya, Simpan Semua ke Drive'
                  : confirmAction === 'enable-auto-sync'
                  ? 'Ya, Aktifkan Auto-Sinkron'
                  : 'Ya, Muat ke Server'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
