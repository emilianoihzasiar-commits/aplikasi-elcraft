import {
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut,
  type User,
} from 'firebase/auth';
import { auth } from './firebase';

export const TARGET_DRIVE_EMAIL = 'leoiainjember15@gmail.com';
export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
];
export const GOOGLE_DRIVE_SCOPES = GOOGLE_WORKSPACE_SCOPES;

// Keep OAuth access token strictly in memory — never persist to localStorage or sessionStorage
let cachedAccessToken: string | null = null;
// Guard so onAuthStateChanged firing mid-popup does not clear UI state before credentialFromResult completes
let isSigningIn = false;
let inFlightSignIn: Promise<{ user: User; accessToken: string | null }> | null = null;
const tokenListeners = new Set<(hasToken: boolean) => void>();

function setCachedAccessToken(next: string | null): void {
  const prevHas = Boolean(cachedAccessToken);
  cachedAccessToken = next;
  const nextHas = Boolean(next);
  if (prevHas !== nextHas) {
    for (const listener of tokenListeners) {
      try {
        listener(nextHas);
      } catch {
        // ignore subscriber errors
      }
    }
  }
}

export function subscribeDriveToken(listener: (hasToken: boolean) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export interface GoogleSignInOptions {
  forceConsent?: boolean;
  forceAccountSelect?: boolean;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /FBAN|FBAV|Instagram|Line\/|WhatsApp|MicroMessenger|wv\)/i.test(navigator.userAgent || '');
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const displayStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return iosStandalone || displayStandalone;
}

export function initGoogleDriveAuth(
  onUserChanged: (user: User | null, hasToken: boolean) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (isSigningIn) {
      return;
    }
    if (!user) {
      setCachedAccessToken(null);
      onUserChanged(null, false);
      return;
    }
    onUserChanged(user, Boolean(cachedAccessToken));
  });
}

export async function signInGoogleDrive(
  options: GoogleSignInOptions = {}
): Promise<{
  user: User;
  accessToken: string | null;
}> {
  if (inFlightSignIn) {
    return inFlightSignIn;
  }

  const run = async (): Promise<{ user: User; accessToken: string | null }> => {
    isSigningIn = true;
    try {
      const provider = new GoogleAuthProvider();
      for (const scope of GOOGLE_DRIVE_SCOPES) {
        provider.addScope(scope);
      }

      const customParams: Record<string, string> = {
        include_granted_scopes: 'true',
      };

      if (options.forceConsent && options.forceAccountSelect) {
        customParams.prompt = 'select_account consent';
      } else if (options.forceConsent) {
        customParams.prompt = 'consent';
        customParams.login_hint = TARGET_DRIVE_EMAIL;
      } else if (options.forceAccountSelect) {
        customParams.prompt = 'select_account';
      } else {
        customParams.login_hint = TARGET_DRIVE_EMAIL;
      }

      provider.setCustomParameters(customParams);

      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      setCachedAccessToken(credential?.accessToken ?? null);

      return {
        user: result.user,
        accessToken: cachedAccessToken,
      };
    } finally {
      isSigningIn = false;
      inFlightSignIn = null;
    }
  };

  inFlightSignIn = run();
  return inFlightSignIn;
}

export function formatGoogleAuthError(err: unknown): {
  message: string;
  suggestNewTab: boolean;
} {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const rawMessage = err instanceof Error ? err.message : '';
  const embedded = isRunningInIframe() || isInAppBrowser() || isStandalonePwa();

  switch (code) {
    case 'auth/popup-blocked':
      return {
        message: embedded
          ? 'Pop-up login Google diblokir di tampilan ini. Buka aplikasi langsung di tab Chrome/Safari lalu coba lagi.'
          : 'Pop-up login Google diblokir oleh browser. Izinkan pop-up untuk situs ini di pengaturan browser lalu coba lagi.',
        suggestNewTab: embedded,
      };
    case 'auth/popup-closed-by-user':
      return {
        message: embedded
          ? 'Jendela login Google tertutup sebelum selesai. Jika memakai pratinjau, aplikasi terpasang (PWA), atau browser dalam aplikasi (seperti WhatsApp), buka langsung di tab Chrome/Safari lalu ulangi.'
          : 'Jendela login Google ditutup sebelum proses selesai. Klik "Sign in with Google" lagi dan tunggu hingga jendela menutup otomatis.',
        suggestNewTab: embedded,
      };
    case 'auth/cancelled-popup-request':
      return {
        message: 'Permintaan login sebelumnya dibatalkan karena tombol ditekan berulang. Tunggu sebentar lalu klik sekali saja.',
        suggestNewTab: false,
      };
    case 'auth/unauthorized-domain': {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
      return {
        message: `Alamat "${host}" belum terdaftar untuk login Google. Buka aplikasi lewat tautan resmi yang aktif.`,
        suggestNewTab: false,
      };
    }
    case 'auth/web-storage-unsupported':
      return {
        message: 'Penyimpanan/cookie browser diblokir (misalnya mode samaran). Aktifkan cookie atau buka di tab browser biasa.',
        suggestNewTab: embedded,
      };
    case 'auth/network-request-failed':
      return {
        message: 'Koneksi internet terputus saat menghubungi Google. Periksa jaringan lalu coba lagi.',
        suggestNewTab: false,
      };
    case 'auth/internal-error':
      return {
        message: 'Gagal membuka jendela login Google (biasanya karena cookie pihak ketiga atau pop-up dibatasi). Coba buka aplikasi di tab Chrome/Safari penuh.',
        suggestNewTab: true,
      };
    case 'auth/operation-not-allowed':
      return {
        message: 'Metode login Google belum diaktifkan pada proyek Firebase aplikasi ini.',
        suggestNewTab: false,
      };
    default:
      if (/access_denied/i.test(rawMessage)) {
        return {
          message: 'Akses ditolak oleh Google. Pastikan memakai akun yang diizinkan dan menyetujui izin Google Drive & Google Calendar.',
          suggestNewTab: false,
        };
      }
      return {
        message: rawMessage
          ? `Gagal masuk dengan Google: ${rawMessage}`
          : 'Gagal masuk dengan akun Google. Silakan coba lagi.',
        suggestNewTab: embedded,
      };
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearDriveAccessToken(): void {
  setCachedAccessToken(null);
}

export async function logoutGoogleDrive(): Promise<void> {
  setCachedAccessToken(null);
  await signOut(auth);
}
