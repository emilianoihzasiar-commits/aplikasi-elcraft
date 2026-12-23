import { registerSW } from 'virtual:pwa-register';

declare const __APP_BUILD_ID__: string;

const CURRENT_BUILD_ID = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : 'dev';
const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_CHECK_THROTTLE_MS = 30 * 1000;

export interface PwaUpdateState {
  updateAvailable: boolean;
  isUpdating: boolean;
}

type Listener = (state: PwaUpdateState) => void;

const listeners = new Set<Listener>();
let state: PwaUpdateState = { updateAvailable: false, isUpdating: false };
let swRegistration: ServiceWorkerRegistration | null = null;
let triggerSwUpdate: ((reloadPage?: boolean) => Promise<void>) | null = null;
let initialized = false;
let lastCheckAt = 0;
let reloadTriggered = false;

function emit() {
  for (const listener of listeners) {
    listener(state);
  }
}

function setState(patch: Partial<PwaUpdateState>) {
  const next = { ...state, ...patch };
  if (
    next.updateAvailable === state.updateAvailable &&
    next.isUpdating === state.isUpdating
  ) {
    return;
  }
  state = next;
  emit();
}

function isUserBusyInFormOrModal(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  ) {
    return true;
  }
  return Boolean(document.querySelector('div.fixed.inset-0.z-50, div.fixed.inset-0.z-\\[60\\]'));
}

function safeReloadOnce() {
  if (reloadTriggered || typeof window === 'undefined') return;
  reloadTriggered = true;
  window.location.reload();
}

async function checkBuildVersionJson(): Promise<boolean> {
  if (CURRENT_BUILD_ID === 'dev' || typeof window === 'undefined' || !navigator.onLine) {
    return false;
  }
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { buildId?: string };
    if (typeof data?.buildId === 'string' && data.buildId && data.buildId !== CURRENT_BUILD_ID) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function checkForAppUpdate(force = false): Promise<boolean> {
  if (typeof window === 'undefined' || !navigator.onLine) return state.updateAvailable;
  const now = Date.now();
  if (!force && now - lastCheckAt < AUTO_CHECK_THROTTLE_MS) {
    return state.updateAvailable;
  }
  lastCheckAt = now;

  try {
    if (swRegistration) {
      await swRegistration.update();
      if (swRegistration.waiting) {
        setState({ updateAvailable: true });
        return true;
      }
    }
  } catch {
    // ignore transient offline/network update check errors
  }

  const newerBuild = await checkBuildVersionJson();
  if (newerBuild) {
    setState({ updateAvailable: true });
    return true;
  }
  return state.updateAvailable;
}

export async function applyAppUpdate(): Promise<void> {
  if (state.isUpdating || typeof window === 'undefined') return;
  setState({ isUpdating: true });

  try {
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (triggerSwUpdate) {
      await triggerSwUpdate(false);
    }
    if (swRegistration) {
      await swRegistration.update().catch(() => undefined);
    }

    // Clear outdated Workbox precaches only so login session & push subscription remain intact
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !key.includes('google-fonts') && !key.includes('gstatic-fonts'))
          .map((key) => caches.delete(key))
      );
    }
  } catch {
    // proceed to reload anyway
  }

  safeReloadOnce();
}

export function subscribePwaUpdate(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function initPwaUpdater(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      if (!isUserBusyInFormOrModal()) {
        safeReloadOnce();
      } else {
        setState({ updateAvailable: true });
      }
    });

    triggerSwUpdate = registerSW({
      immediate: true,
      onNeedRefresh() {
        setState({ updateAvailable: true });
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        swRegistration = registration;
        void checkForAppUpdate(true);
      },
    });
  } else {
    void checkForAppUpdate(true);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdate(false);
    }
  });
  window.addEventListener('online', () => {
    void checkForAppUpdate(true);
  });
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdate(false);
    }
  }, UPDATE_CHECK_INTERVAL_MS);
}
