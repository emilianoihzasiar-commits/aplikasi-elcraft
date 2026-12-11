import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const TARGET_DRIVE_EMAIL = 'leoiainjember15@gmail.com';
export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
];
export const GOOGLE_DRIVE_SCOPES = GOOGLE_WORKSPACE_SCOPES;

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);

// Keep OAuth access token strictly in memory — never persist to localStorage or sessionStorage
let cachedAccessToken: string | null = null;

export function initGoogleDriveAuth(
  onUserChanged: (user: User | null, hasToken: boolean) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedAccessToken = null;
    }
    onUserChanged(user, Boolean(cachedAccessToken));
  });
}

export async function signInGoogleDrive(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    login_hint: TARGET_DRIVE_EMAIL,
    prompt: 'select_account',
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedAccessToken = credential?.accessToken ?? null;

  return {
    user: result.user,
    accessToken: cachedAccessToken,
  };
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearDriveAccessToken(): void {
  cachedAccessToken = null;
}

export async function logoutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  await signOut(auth);
}
