import type { Task, TaskAlertKind } from '../types';

export function normalizeIndoPhoneClient(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length < 8 || digits.length > 16) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function buildTaskWhatsappMessageClient(task: Task): string {
  const priorityLabel =
    task.priority === 'High' ? 'Tinggi' : task.priority === 'Medium' ? 'Sedang' : 'Rendah';
  const statusLabel =
    task.status === 'selesai'
      ? 'Selesai'
      : task.accStatus === 'pending'
      ? 'Menunggu ACC'
      : task.status === 'terlambat'
      ? 'Terlambat'
      : 'Proses';
  const itemsText =
    Array.isArray(task.productionItems) && task.productionItems.length > 0
      ? `Daftar Produk: ${task.productionItems.map((it) => `${it.productName} ${it.qty} pcs`).join(', ')}`
      : '';
  return [
    '*[Pengingat Tugas elcraft karyawan]*',
    `Tugas: ${task.title}`,
    itemsText,
    `Karyawan: ${task.assigneeName}`,
    `Tenggat: ${task.deadline}`,
    `Prioritas: ${priorityLabel} | Status: ${statusLabel}`,
    task.description ? `Catatan: ${task.description}` : '',
    'Mohon dicek dan diperbarui di aplikasi elcraft karyawan.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildWhatsappDeepLink(phone: string, message: string): string {
  const normalized = normalizeIndoPhoneClient(phone);
  if (!normalized) return '';
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function showLocalDeviceNotification(
  title: string,
  body: string,
  tag = 'elcraft-task-reminder'
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag,
          requireInteraction: true,
        });
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

let sharedAudioCtx: AudioContext | null = null;
const cachedVoiceBuffers = new Map<string, ArrayBuffer>();
let lastVoicePlayAt = 0;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export function unlockReminderAudio(): void {
  try {
    const ctx = getSharedAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // ignore autoplay unlock errors
  }
}

export function playReminderChime(): number {
  const ctx = getSharedAudioContext();
  if (!ctx) return 0;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    // Original custom ringtone melody (C5 -> E5 -> G5 -> C6 warm chime)
    const notes = [
      { freq: 523.25, delay: 0, dur: 0.22 },
      { freq: 659.25, delay: 0.12, dur: 0.22 },
      { freq: 783.99, delay: 0.24, dur: 0.24 },
      { freq: 1046.5, delay: 0.36, dur: 0.42 },
    ];
    notes.forEach(({ freq, delay, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0.001, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.14, now + delay + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.02);
    });
    return 720;
  } catch {
    return 0;
  }
}

function speakIndonesianFallback(phrase: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(phrase);
    utter.lang = 'id-ID';
    utter.rate = 0.96;
    utter.pitch = 1.02;
    const voices = window.speechSynthesis.getVoices();
    const idVoice = voices.find((v) => v.lang.toLowerCase().startsWith('id'));
    if (idVoice) utter.voice = idVoice;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech synthesis restrictions
  }
}

export async function playVoiceNotificationRingtone(
  employeeName: string,
  authToken?: string | null,
  kind: TaskAlertKind = 'task-assigned'
): Promise<void> {
  if (typeof window === 'undefined') return;
  const nowMs = Date.now();
  if (nowMs - lastVoicePlayAt < 1800) return;
  lastVoicePlayAt = nowMs;

  const chimeDelayMs = playReminderChime();

  // Informational peer / ACC result notifications play a gentle chime only
  if (
    kind === 'production-peer-info' ||
    kind === 'acc-approved' ||
    kind === 'acc-rejected' ||
    kind === 'procurement-approved' ||
    kind === 'procurement-rejected' ||
    kind === 'procurement-received'
  ) {
    return;
  }

  const cleanName = employeeName.trim() || 'Karyawan';
  if (kind === 'procurement-request') {
    window.setTimeout(() => {
      speakIndonesianFallback(`Pengajuan kulakan baru dari ${cleanName}.`);
    }, chimeDelayMs);
    return;
  }
  if (kind === 'procurement-arrival-reminder') {
    window.setTimeout(() => {
      speakIndonesianFallback('Pengingat barang kulakan tiba. Silakan cek menu Pengiriman Barang.');
    }, chimeDelayMs);
    return;
  }
  const isAccRequest = kind === 'acc-request';
  const spokenPhrase = isAccRequest
    ? `Tugas selesai, pengajuan ACC dari ${cleanName}.`
    : `Tugas baru, ${cleanName}`;
  const cacheKey = `${isAccRequest ? 'acc' : 'task'}:${cleanName.toLowerCase()}`;

  let audioBufferData: ArrayBuffer | null = cachedVoiceBuffers.get(cacheKey) || null;

  if (!audioBufferData && authToken) {
    try {
      const kindParam = isAccRequest ? '&kind=acc' : '';
      const res = await fetch(
        `/api/reminders/voice-ringtone?name=${encodeURIComponent(cleanName)}${kindParam}&v=2`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 44) {
          audioBufferData = buf;
          cachedVoiceBuffers.set(cacheKey, buf);
        }
      }
    } catch {
      // network error, fall back to local speech synthesis
    }
  }

  const waitMs = Math.max(0, chimeDelayMs - 120);
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  if (audioBufferData) {
    try {
      const ctx = getSharedAudioContext();
      if (ctx) {
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        const decoded = await ctx.decodeAudioData(audioBufferData.slice(0));
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        const gain = ctx.createGain();
        gain.gain.value = 1.0;
        source.connect(gain);
        gain.connect(ctx.destination);
        source.start(0);
        return;
      }

      const blob = new Blob([audioBufferData], { type: 'audio/wav' });
      const blobUrl = URL.createObjectURL(blob);
      const audioEl = new Audio(blobUrl);
      audioEl.onended = () => URL.revokeObjectURL(blobUrl);
      audioEl.onerror = () => URL.revokeObjectURL(blobUrl);
      await audioEl.play();
      return;
    } catch {
      // fall through to Web Speech API
    }
  }

  speakIndonesianFallback(spokenPhrase);
}

async function subscribePushWithCurrentPermission(
  authToken: string,
  vapidPublicKey: string
): Promise<{ ok: boolean; subscribed: boolean; error?: string }> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: true, subscribed: false };
  }

  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    if (!registration || !registration.pushManager) {
      return { ok: true, subscribed: false };
    }

    let sub = await registration.pushManager.getSubscription();
    if (!sub && vapidPublicKey) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    if (sub) {
      const ua = navigator.userAgent;
      const deviceLabel = /iphone|ipad/i.test(ua)
        ? 'iPhone / iPad PWA'
        : /android/i.test(ua)
        ? 'Android HP'
        : 'Browser Desktop';
      const res = await fetch('/api/reminders/push-subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          subscription: sub.toJSON(),
          deviceLabel,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return {
          ok: false,
          subscribed: false,
          error: data?.error || 'Gagal mendaftarkan perangkat ke server.',
        };
      }
      return { ok: true, subscribed: true };
    }

    return { ok: true, subscribed: false };
  } catch (err) {
    return {
      ok: true,
      subscribed: false,
      error:
        err instanceof Error
          ? `Notifikasi lokal aktif (Push latar belakang: ${err.message}).`
          : undefined,
    };
  }
}

export async function syncExistingPushSubscription(
  authToken: string,
  vapidPublicKey: string
): Promise<{ ok: boolean; subscribed: boolean }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, subscribed: false };
  }
  if (Notification.permission !== 'granted') {
    return { ok: false, subscribed: false };
  }
  const res = await subscribePushWithCurrentPermission(authToken, vapidPublicKey);
  return { ok: res.ok, subscribed: res.subscribed };
}

export async function registerDevicePushSubscription(
  authToken: string,
  vapidPublicKey: string
): Promise<{ ok: boolean; error?: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, error: 'Browser tidak mendukung notifikasi sistem.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      error:
        permission === 'denied'
          ? 'Izin notifikasi diblokir. Aktifkan izin Notifikasi untuk situs ini di pengaturan Chrome/Safari HP.'
          : 'Izin notifikasi belum disetujui.',
    };
  }

  const res = await subscribePushWithCurrentPermission(authToken, vapidPublicKey);
  return { ok: res.ok, error: res.error };
}

export function formatReminderLocalDatetime(isoString?: string): string {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function toDatetimeLocalInputValue(isoOrDate?: string): string {
  const base = isoOrDate ? new Date(isoOrDate) : new Date(Date.now() + 60 * 60 * 1000);
  const d = Number.isNaN(base.getTime()) ? new Date(Date.now() + 60 * 60 * 1000) : base;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}
