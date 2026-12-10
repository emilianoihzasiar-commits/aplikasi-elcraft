import React, { useEffect, useState } from 'react';
import { AuthUser } from '../types';
import { ElcraftLogo } from './ElcraftLogo';
import {
  ShieldCheck,
  LogIn,
  Eye,
  EyeOff,
  Lock,
  User,
  CheckCircle2,
} from 'lucide-react';

interface AuthGateProps {
  onAuthenticated: (token: string, user: AuthUser) => void;
}

interface AuthStatus {
  hasOwner: boolean;
  requiresEnvAdminCode: boolean;
  registeredCount: number;
  pendingCount: number;
}

type AuthMode = 'login' | 'setup-owner';

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [mode, setMode] = useState<AuthMode>('login');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: AuthStatus) => {
        if (!active) return;
        setStatus(data);
        if (!data.hasOwner) {
          setMode('setup-owner');
        }
      })
      .catch(() => {
        if (active) {
          setStatus({ hasOwner: false, requiresEnvAdminCode: false, registeredCount: 0, pendingCount: 0 });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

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

  const showOwnerTab = status ? !status.hasOwner : false;

  return (
    <div className="min-h-screen bg-[#FFF6F9] text-[#4A352A] flex flex-col justify-center px-4 py-8">
      <div className="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Left Brand & Info Column */}
        <div className="lg:col-span-5 space-y-5 lg:pt-3">
          <div className="flex items-center gap-3">
            <ElcraftLogo size="lg" />
            <div>
              <span className="text-xl font-bold tracking-tight text-[#4A352A] block leading-tight">
                elcraft karyawan
              </span>
              <span className="text-xs font-medium text-[#C73672]">
                elcraft aksesoris · Portal Owner &amp; Admin
              </span>
            </div>
          </div>

        </div>

        {/* Right Login / Owner Activation Card */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl p-6 sm:p-8 shadow-xl">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl mb-6">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#FFFFFF] text-[#C73672] border border-[#F2DCE4] shadow-xs'
                  : 'text-[#6E564B] hover:text-[#4A352A]'
              }`}
            >
              <LogIn className="w-4 h-4" />
              <span>Masuk (Owner / Admin)</span>
            </button>

            {showOwnerTab && (
              <button
                type="button"
                onClick={() => switchMode('setup-owner')}
                className={`flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  mode === 'setup-owner'
                    ? 'bg-[#FFFFFF] text-[#C73672] border border-[#F2DCE4] shadow-xs'
                    : 'text-[#6E564B] hover:text-[#4A352A]'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Aktivasi Owner</span>
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {successMsg && (
              <div className="p-3.5 bg-[#24724B]/10 border border-[#24724B]/30 rounded-xl text-xs sm:text-sm text-[#24724B] flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="p-3.5 bg-[#B83B44]/10 border border-[#B83B44]/30 rounded-xl text-xs sm:text-sm text-[#B83B44]">
                {errorMsg}
              </div>
            )}

            <div>
              <label htmlFor="auth-username" className="block text-xs font-medium text-[#4A352A] mb-1.5">
                Username Owner / Admin
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-[#6E564B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Contoh: owner.bros atau admin.bros"
                  autoComplete="username"
                  className="w-full bg-[#FFF6F9] border border-[#F2DCE4] focus:border-[#C73672] rounded-xl pl-10 pr-4 py-3 text-sm text-[#4A352A] placeholder-[#6E564B] outline-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-[#4A352A] mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#6E564B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="w-full bg-[#FFF6F9] border border-[#F2DCE4] focus:border-[#C73672] rounded-xl pl-10 pr-11 py-3 text-sm text-[#4A352A] placeholder-[#6E564B] outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6E564B] hover:text-[#4A352A] p-1 cursor-pointer"
                  aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'setup-owner' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#6E564B] mb-1.5">
                  Nama Lengkap Owner
                </label>
                <input
                  id="auth-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Ibu Rina (Owner elcraft aksesoris)"
                  className="w-full bg-[#FFF6F9] border border-[#F2DCE4] focus:border-[#C73672] rounded-xl px-3.5 py-3 text-sm text-[#4A352A] placeholder-[#6E564B] outline-none"
                />
              </div>
            )}

            <div className="p-3 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4] text-xs text-[#6E564B]">
              {mode === 'setup-owner'
                ? 'Setelah aktif, Anda dapat menambahkan akun Admin Sistem (akses penuh setara Owner) dan seluruh data karyawan di Dashboard.'
                : 'Hanya akun Owner dan Admin Sistem yang diizinkan masuk. Hubungi Owner atau Admin jika membutuhkan akun Admin baru.'}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 px-5 text-sm font-bold text-[#4A352A] bg-[#F07BA6] hover:bg-[#E86D9C] disabled:opacity-60 rounded-xl transition-all cursor-pointer"
            >
              {submitting
                ? 'Memproses...'
                : mode === 'setup-owner'
                ? 'Aktifkan Akun Owner & Masuk'
                : 'Masuk ke elcraft karyawan'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
