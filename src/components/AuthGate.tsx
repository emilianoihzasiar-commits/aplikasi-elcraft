import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { AuthUser } from '../types';
import { auth } from '../utils/firebase';
import {
  bootstrapRestoreFromFirestore,
  FIRESTORE_OWNER_EMAIL,
} from '../utils/firestoreSync';
import { formatGoogleAuthError, signInGoogleDrive } from '../utils/googleDriveAuth';
import { ElcraftLogo } from './ElcraftLogo';
import {
  CheckCircle2,
  CloudDownload,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';

interface AuthGateProps {
  onAuthenticated: (token: string, user: AuthUser) => void;
  sessionNotice?: string | null;
}

interface AuthStatus {
  hasOwner: boolean;
  isFreshSeed?: boolean;
  isEmptyStore?: boolean;
  requiresEnvAdminCode: boolean;
  registeredCount: number;
  pendingCount: number;
}

type AuthMode = 'login' | 'restore-cloud' | 'setup-owner';

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated, sessionNotice }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [serverNeedsRestore, setServerNeedsRestore] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const autoRestoreAttemptedRef = useRef(false);

  const executeRestore = useCallback(async (allowPopup: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setRestoring(true);
    try {
      const fbUser = auth.currentUser;
      const hasOwnerSession =
        fbUser &&
        fbUser.emailVerified &&
        fbUser.email?.toLowerCase() === FIRESTORE_OWNER_EMAIL.toLowerCase();

      if (!hasOwnerSession) {
        if (!allowPopup) {
          return;
        }
        await signInGoogleDrive({ forceAccountSelect: true });
      }

      const state = await bootstrapRestoreFromFirestore();
      if (state.status === 'synced') {
        const empCount = state.counts?.employees ?? 0;
        const prodCount = state.counts?.products ?? 0;
        const taskCount = state.counts?.tasks ?? 0;
        setServerNeedsRestore(false);
        setMode('login');
        setSuccessMsg(
          `Data berhasil dipulihkan dari Cloud (${empCount} karyawan, ${prodCount} produk, ${taskCount} tugas). Silakan masuk seperti biasa.`
        );
      } else if (state.status === 'idle') {
        setServerNeedsRestore(false);
        setMode('setup-owner');
        setErrorMsg(
          'Belum ada data cadangan di Cloud Firestore. Silakan buat akun Owner pertama kali.'
        );
      } else if (state.status === 'error') {
        setErrorMsg(state.message || 'Gagal memulihkan data dari Cloud Firestore.');
      } else if (allowPopup) {
        setErrorMsg(state.message || 'Gunakan akun Google Owner untuk memulihkan data.');
      }
    } catch (err) {
      if (allowPopup) {
        const formatted = formatGoogleAuthError(err);
        setErrorMsg(formatted.message);
      }
    } finally {
      setRestoring(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: AuthStatus) => {
        if (!active) return;
        const noOwner = !data.hasOwner || Boolean(data.isFreshSeed);
        const needsRestore = noOwner || Boolean(data.isEmptyStore);
        setServerNeedsRestore(needsRestore);
        if (noOwner) {
          setMode('restore-cloud');
        }
      })
      .catch(() => {
        // Keep default login mode when status check fails.
      });
    return () => {
      active = false;
    };
  }, []);

  // Automatically restore if the Owner's browser already holds a verified Google session
  useEffect(() => {
    if (!serverNeedsRestore || autoRestoreAttemptedRef.current) return;
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (
        autoRestoreAttemptedRef.current ||
        !fbUser ||
        !fbUser.emailVerified ||
        fbUser.email?.toLowerCase() !== FIRESTORE_OWNER_EMAIL.toLowerCase()
      ) {
        return;
      }
      autoRestoreAttemptedRef.current = true;
      void executeRestore(false);
    });
    return unsubscribe;
  }, [serverNeedsRestore, executeRestore]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMsg('Username dan password wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'setup-owner' ? '/api/auth/setup-owner' : '/api/auth/login';
      const payload: Record<string, unknown> = {
        username: trimmedUser,
        password,
      };
      if (mode === 'setup-owner' && name.trim()) {
        payload.name = name.trim();
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Terjadi kesalahan saat memproses autentikasi.');
        return;
      }

      onAuthenticated(data.token, data.user);
    } catch {
      setErrorMsg('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen min-h-dvh bg-[#E3DEDB] text-[#4D2F2D] flex flex-col justify-center pl-[calc(1rem+var(--safe-left))] pr-[calc(1rem+var(--safe-right))] pt-[calc(2rem+var(--safe-top))] pb-[calc(2rem+var(--safe-bottom))]">
      <div className="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Left Brand & Info Column */}
        <div className="lg:col-span-5 space-y-5 lg:pt-3">
          <div className="flex items-center gap-3">
            <ElcraftLogo size="lg" />
            <div>
              <span className="text-xl font-bold tracking-tight text-[#4D2F2D] block leading-tight">
                elcraft karyawan
              </span>
              <span className="text-xs font-medium text-[#A34257]">
                elcraft aksesoris · Portal Owner &amp; Karyawan
              </span>
            </div>
          </div>
        </div>

        {/* Right Login / Cloud Restore / Owner Activation Card */}
        <div className="lg:col-span-7 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-6 sm:p-8 shadow-xl">
          {mode === 'restore-cloud' ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#24724B]/12 text-[#24724B] flex items-center justify-center shrink-0">
                  <CloudDownload className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base sm:text-lg font-bold text-[#4D2F2D]">
                    Pulihkan Data dari Cloud
                  </h2>
                  <p className="text-xs sm:text-sm text-[#6D5854]">
                    Server baru saja dimulai ulang. Masuk sekali memakai akun Google Owner agar
                    seluruh akun karyawan dan data kerja kembali muncul, lalu semua tim bisa login
                    seperti biasa.
                  </p>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3.5 bg-[#B83B44]/10 border border-[#B83B44]/30 rounded-xl text-xs sm:text-sm text-[#B83B44]">
                  {errorMsg}
                </div>
              )}

              <button
                type="button"
                disabled={restoring}
                onClick={() => void executeRestore(true)}
                className="w-full py-3.5 px-5 text-sm font-bold text-white bg-[#24724B] hover:bg-[#1E5F3E] disabled:opacity-60 rounded-xl transition-all cursor-pointer inline-flex items-center justify-center gap-2"
              >
                {restoring ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Memulihkan Data dari Cloud...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Masuk Google Owner &amp; Pulihkan Data</span>
                  </>
                )}
              </button>

              <div className="pt-2 border-t border-[#D7CEC9] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#6D5854]">
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => {
                    setErrorMsg(null);
                    setMode('login');
                  }}
                  className="hover:text-[#A34257] underline-offset-2 hover:underline cursor-pointer text-left"
                >
                  Kembali ke halaman login
                </button>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => {
                    setErrorMsg(null);
                    setMode('setup-owner');
                  }}
                  className="hover:text-[#A34257] underline-offset-2 hover:underline cursor-pointer text-left sm:text-right"
                >
                  Buat akun Owner pertama kali
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {successMsg && (
                <div className="p-3.5 bg-[#24724B]/10 border border-[#24724B]/30 rounded-xl text-xs sm:text-sm text-[#24724B] flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{successMsg}</span>
                </div>
              )}

              {!errorMsg && sessionNotice && (
                <div className="p-3.5 bg-[#9E630B]/10 border border-[#9E630B]/35 rounded-xl text-xs sm:text-sm text-[#7A4C06]">
                  {sessionNotice}
                </div>
              )}

              {errorMsg && (
                <div className="p-3.5 bg-[#B83B44]/10 border border-[#B83B44]/30 rounded-xl text-xs sm:text-sm text-[#B83B44]">
                  {errorMsg}
                </div>
              )}

              <div>
                <label htmlFor="auth-username" className="block text-xs font-medium text-[#4D2F2D] mb-1.5">
                  Username (Owner / Admin / Karyawan)
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#6D5854] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Masukkan username akun Anda"
                    autoComplete="username"
                    className="w-full bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl pl-10 pr-4 py-3 text-sm text-[#4D2F2D] placeholder-[#6D5854] outline-none transition-colors"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#4D2F2D] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#6D5854] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    className="w-full bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl pl-10 pr-11 py-3 text-sm text-[#4D2F2D] placeholder-[#6D5854] outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6D5854] hover:text-[#4D2F2D] p-1 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {mode === 'setup-owner' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-[#6D5854] mb-1.5">
                    Nama Lengkap Owner
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: Ibu Rina (Owner elcraft aksesoris)"
                    className="w-full bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl px-3.5 py-3 text-sm text-[#4D2F2D] placeholder-[#6D5854] outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3.5 px-5 text-sm font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] disabled:opacity-60 rounded-xl transition-all cursor-pointer"
              >
                {submitting
                  ? 'Memproses...'
                  : mode === 'setup-owner'
                  ? 'Aktifkan Akun Owner & Masuk'
                  : 'Masuk ke elcraft karyawan'}
              </button>

              {serverNeedsRestore && (
                <div className="pt-2 border-t border-[#D7CEC9] text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setMode('restore-cloud');
                    }}
                    className="text-xs font-semibold text-[#24724B] hover:underline cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    <span>Sudah punya data? Pulihkan dari Cloud (Owner)</span>
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
