import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  LogOut,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { GoogleCalendarEvent, Task } from '../types';
import { getLocalDateStr } from '../utils/periodFilter';
import {
  clearDriveAccessToken,
  formatGoogleAuthError,
  getDriveAccessToken,
  initGoogleDriveAuth,
  logoutGoogleDrive,
  signInGoogleDrive,
  TARGET_DRIVE_EMAIL,
  type GoogleSignInOptions,
} from '../utils/googleDriveAuth';

interface GoogleCalendarPanelProps {
  authToken: string;
  tasks: Task[];
  onActivityLogged?: () => Promise<void>;
}

interface ConnectedUserInfo {
  displayName?: string;
  emailAddress?: string;
}

interface EventFormState {
  eventId?: string;
  summary: string;
  date: string;
  allDay: boolean;
  startTime: string;
  endTime: string;
  location: string;
  description: string;
}

type PendingCalendarMutation =
  | { kind: 'create'; payload: EventFormState }
  | { kind: 'update'; payload: EventFormState }
  | { kind: 'delete'; event: GoogleCalendarEvent }
  | { kind: 'sync-tasks'; tasks: Task[] };

function formatEventTimeLabel(ev: GoogleCalendarEvent): string {
  if (!ev.start) return '-';
  if (ev.allDay) {
    const parsed = new Date(`${ev.start}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return `${ev.start} (Sepanjang hari)`;
    return `${parsed.toLocaleDateString('id-ID', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })} · Sepanjang hari`;
  }
  const startD = new Date(ev.start);
  const endD = ev.end ? new Date(ev.end) : null;
  if (Number.isNaN(startD.getTime())) return ev.start;
  const datePart = startD.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const startClock = startD.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const endClock =
    endD && !Number.isNaN(endD.getTime())
      ? endD.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : '';
  return endClock ? `${datePart} · ${startClock}–${endClock}` : `${datePart} · ${startClock}`;
}

function eventToFormState(ev: GoogleCalendarEvent): EventFormState {
  if (ev.allDay) {
    return {
      eventId: ev.id,
      summary: ev.summary,
      date: ev.start.slice(0, 10) || getLocalDateStr(),
      allDay: true,
      startTime: '09:00',
      endTime: '10:00',
      location: ev.location || '',
      description: ev.description || '',
    };
  }
  const startD = new Date(ev.start);
  const endD = new Date(ev.end);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = !Number.isNaN(startD.getTime())
    ? `${startD.getFullYear()}-${pad(startD.getMonth() + 1)}-${pad(startD.getDate())}`
    : getLocalDateStr();
  const startTime = !Number.isNaN(startD.getTime())
    ? `${pad(startD.getHours())}:${pad(startD.getMinutes())}`
    : '09:00';
  const endTime = !Number.isNaN(endD.getTime())
    ? `${pad(endD.getHours())}:${pad(endD.getMinutes())}`
    : '10:00';

  return {
    eventId: ev.id,
    summary: ev.summary,
    date,
    allDay: false,
    startTime,
    endTime: endTime > startTime ? endTime : '23:59',
    location: ev.location || '',
    description: ev.description || '',
  };
}

export const GoogleCalendarPanel: React.FC<GoogleCalendarPanelProps> = ({
  authToken,
  tasks,
  onActivityLogged,
}) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [hasToken, setHasToken] = useState<boolean>(Boolean(getDriveAccessToken()));
  const [connectedUser, setConnectedUser] = useState<ConnectedUserInfo | null>(null);
  const [isTargetEmailMatch, setIsTargetEmailMatch] = useState(false);

  const [events, setEvents] = useState<GoogleCalendarEvent[]>([]);
  const [rangePreset, setRangePreset] = useState<'upcoming' | 'thisMonth'>('upcoming');
  const [isLoading, setIsLoading] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    scopeMissing?: boolean;
    suggestNewTab?: boolean;
  } | null>(null);

  // Create / Edit Event Modal
  const [formState, setFormState] = useState<EventFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Selected tasks to sync as deadlines
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);

  // Mandatory confirmation dialog state
  const [pendingMutation, setPendingMutation] = useState<PendingCalendarMutation | null>(null);

  const syncableTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'selesai'),
    [tasks]
  );

  const fetchCalendarEvents = useCallback(
    async (
      explicitToken?: string | null
    ): Promise<{ ok: boolean; error?: string; scopeMissing?: boolean; email?: string }> => {
      const token = explicitToken !== undefined ? explicitToken : getDriveAccessToken();
      if (!token) {
        setHasToken(false);
        setEvents([]);
        setConnectedUser(null);
        setIsTargetEmailMatch(false);
        return { ok: false };
      }

      setIsLoading(true);
      try {
        const now = new Date();
        let timeMin: string;
        let timeMax: string;
        if (rangePreset === 'thisMonth') {
          const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
          const endMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
          timeMin = startMonth.toISOString();
          timeMax = endMonth.toISOString();
        } else {
          timeMin = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
          timeMax = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString();
        }

        const qs = new URLSearchParams({ timeMin, timeMax }).toString();
        const res = await fetch(`/api/calendar/events?${qs}`, {
          headers: {
            Authorization: `Bearer ${authToken}`,
            'x-google-access-token': token,
          },
        });
        const data = await res.json().catch(() => ({}));

        if (res.status === 401 || data?.needsAuth) {
          clearDriveAccessToken();
          setHasToken(false);
          setEvents([]);
          setConnectedUser(null);
          setIsTargetEmailMatch(false);
          const message =
            data?.error ||
            (data?.scopeMissing
              ? 'Izin Google Calendar belum diberikan. Klik "Minta Ulang Izin Google" dan centang izin Google Calendar.'
              : 'Sesi Google kedaluwarsa. Silakan klik "Sign in with Google" ulang.');
          setFeedback({
            type: 'err',
            text: message,
            scopeMissing: Boolean(data?.scopeMissing),
          });
          return { ok: false, error: message, scopeMissing: Boolean(data?.scopeMissing) };
        }

        if (!res.ok) {
          const message = data?.error || 'Gagal memuat jadwal dari Google Calendar.';
          setFeedback({
            type: 'err',
            text: message,
            scopeMissing: Boolean(data?.scopeMissing),
          });
          return { ok: false, error: message, scopeMissing: Boolean(data?.scopeMissing) };
        }

        setHasToken(true);
        setConnectedUser(data.connectedUser || null);
        setIsTargetEmailMatch(Boolean(data.isTargetEmailMatch));
        setEvents(Array.isArray(data.events) ? data.events : []);
        return { ok: true, email: data.connectedUser?.emailAddress };
      } catch {
        const message = 'Gagal menghubungi server saat memuat Google Calendar.';
        setFeedback({ type: 'err', text: message });
        return { ok: false, error: message };
      } finally {
        setIsLoading(false);
      }
    },
    [authToken, rangePreset]
  );

  useEffect(() => {
    const unsub = initGoogleDriveAuth((user, tokenReady) => {
      setFirebaseUser(user);
      setHasToken(tokenReady);
      if (tokenReady) {
        void fetchCalendarEvents(getDriveAccessToken());
      } else {
        setEvents([]);
        setConnectedUser(null);
        setIsTargetEmailMatch(false);
      }
    });
    return unsub;
  }, [fetchCalendarEvents]);

  useEffect(() => {
    if (getDriveAccessToken()) {
      void fetchCalendarEvents(getDriveAccessToken());
    }
  }, [fetchCalendarEvents]);

  const handleGoogleSignIn = async (options?: GoogleSignInOptions) => {
    setFeedback(null);
    setIsSigningIn(true);
    try {
      const { user, accessToken } = await signInGoogleDrive(options);
      setFirebaseUser(user);
      if (!accessToken) {
        setHasToken(false);
        setFeedback({
          type: 'err',
          text: 'Token akses Google tidak diterima. Klik "Minta Ulang Izin Google" lalu centang izin Google Calendar & Google Drive.',
          scopeMissing: true,
        });
        return;
      }
      const status = await fetchCalendarEvents(accessToken);
      if (!status.ok) {
        setFeedback({
          type: 'err',
          text:
            status.error ||
            'Masuk Google berhasil, tetapi akses Google Calendar ditolak. Pastikan izin Google Calendar dicentang.',
          scopeMissing: Boolean(status.scopeMissing),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Google Calendar terhubung ke ${status.email || user.email || TARGET_DRIVE_EMAIL}.`,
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

  const handleLogoutGoogle = async () => {
    setFeedback(null);
    await logoutGoogleDrive();
    setFirebaseUser(null);
    setHasToken(false);
    setConnectedUser(null);
    setEvents([]);
    setIsTargetEmailMatch(false);
  };

  const openNewEventModal = () => {
    setFormError(null);
    setFormState({
      summary: '',
      date: getLocalDateStr(),
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      location: 'Workshop elcraft aksesoris',
      description: '',
    });
  };

  const handleStageFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState) return;
    if (!formState.summary.trim()) {
      setFormError('Judul agenda wajib diisi.');
      return;
    }
    if (!formState.allDay && formState.endTime <= formState.startTime) {
      setFormError('Jam selesai harus lebih lambat dari jam mulai.');
      return;
    }
    setFormError(null);
    setPendingMutation({
      kind: formState.eventId ? 'update' : 'create',
      payload: { ...formState, summary: formState.summary.trim() },
    });
  };

  const executeConfirmedMutation = async () => {
    const mutation = pendingMutation;
    if (!mutation) return;
    setPendingMutation(null);
    setFeedback(null);

    const token = getDriveAccessToken();
    if (!token) {
      setHasToken(false);
      setFeedback({
        type: 'err',
        text: 'Sesi Google belum aktif. Silakan klik "Sign in with Google" terlebih dahulu.',
      });
      return;
    }

    setIsMutating(true);
    try {
      let res: Response;
      if (mutation.kind === 'create') {
        res = await fetch('/api/calendar/events', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
            'x-google-access-token': token,
          },
          body: JSON.stringify(mutation.payload),
        });
      } else if (mutation.kind === 'update') {
        res = await fetch(`/api/calendar/events/${encodeURIComponent(mutation.payload.eventId!)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
            'x-google-access-token': token,
          },
          body: JSON.stringify(mutation.payload),
        });
      } else if (mutation.kind === 'delete') {
        res = await fetch(`/api/calendar/events/${encodeURIComponent(mutation.event.id)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${authToken}`,
            'x-google-access-token': token,
          },
        });
      } else {
        res = await fetch('/api/calendar/sync-tasks', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
            'x-google-access-token': token,
          },
          body: JSON.stringify({ taskIds: mutation.tasks.map((t) => t.id) }),
        });
      }

      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || data?.needsAuth) {
        clearDriveAccessToken();
        setHasToken(false);
        setConnectedUser(null);
        setFeedback({
          type: 'err',
          text: data?.error || 'Sesi Google kedaluwarsa. Silakan Sign in with Google ulang.',
          scopeMissing: Boolean(data?.scopeMissing),
        });
        return;
      }

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data?.error || 'Operasi Google Calendar gagal dijalankan.',
        });
        return;
      }

      if (mutation.kind === 'create' || mutation.kind === 'update') {
        setFormState(null);
      }
      if (mutation.kind === 'sync-tasks') {
        setSelectedTaskIds([]);
      }

      await fetchCalendarEvents(token);
      if (onActivityLogged && (mutation.kind === 'create' || mutation.kind === 'sync-tasks')) {
        await onActivityLogged();
      }

      const successText =
        mutation.kind === 'create'
          ? `Agenda "${mutation.payload.summary}" berhasil ditambahkan ke Google Calendar.`
          : mutation.kind === 'update'
          ? `Agenda "${mutation.payload.summary}" berhasil diperbarui di Google Calendar.`
          : mutation.kind === 'delete'
          ? `Agenda "${mutation.event.summary}" telah dihapus dari Google Calendar.`
          : `${mutation.tasks.length} tenggat tugas berhasil disinkronkan ke Google Calendar.`;

      setFeedback({ type: 'ok', text: successText });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server untuk memperbarui Google Calendar.' });
    } finally {
      setIsMutating(false);
    }
  };

  const toggleTaskSelection = (taskId: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const activeEmail = connectedUser?.emailAddress || firebaseUser?.email || '';

  return (
    <div className="space-y-6">
      {/* Header Connection Card */}
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
                <Calendar className="w-5 h-5 text-[#A34257]" />
                <span>Google Calendar — Jadwal &amp; Tenggat Tim</span>
              </h2>
              {hasToken ? (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold border ${
                    isTargetEmailMatch
                      ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
                      : 'bg-[#9E630B]/10 border-[#9E630B]/30 text-[#9E630B]'
                  }`}
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Terhubung: {activeEmail || 'Google'}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-[#F1ECE9] border border-[#D7CEC9] text-[#6D5854]">
                  <span>Belum Terhubung</span>
                </span>
              )}
            </div>
            <p className="text-xs text-[#6D5854]">
              Lihat agenda, buat jadwal produksi/rapat, dan kirim tenggat tugas karyawan ke Google
              Calendar (<strong className="text-[#4D2F2D]">{TARGET_DRIVE_EMAIL}</strong>).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!hasToken ? (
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
                <select
                  value={rangePreset}
                  onChange={(e) => setRangePreset(e.target.value as 'upcoming' | 'thisMonth')}
                  className="px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                >
                  <option value="upcoming">Agenda Terdekat (±45 Hari)</option>
                  <option value="thisMonth">Bulan Ini</option>
                </select>

                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => void fetchCalendarEvents()}
                  className="p-2 rounded-xl bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
                  title="Muat ulang agenda Google Calendar"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={openNewEventModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D] rounded-xl cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>Agenda Baru</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleLogoutGoogle()}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#6D5854] hover:text-[#B83B44] rounded-xl cursor-pointer"
                  title="Ganti akun Google"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Ganti Akun</span>
                </button>
              </>
            )}
          </div>
        </div>

        {hasToken && activeEmail && !isTargetEmailMatch && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-xl bg-[#9E630B]/10 border border-[#9E630B]/30 text-xs text-[#9E630B]">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Kalender terhubung ke <strong>{activeEmail}</strong>, bukan{' '}
                <strong>{TARGET_DRIVE_EMAIL}</strong>. Klik &ldquo;Ganti Akun&rdquo; jika ingin
                memakai kalender pusat <strong>{TARGET_DRIVE_EMAIL}</strong>.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleSignIn({ forceAccountSelect: true })}
              className="px-3 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#9E630B]/40 text-[#4D2F2D] font-semibold cursor-pointer shrink-0"
            >
              Pilih {TARGET_DRIVE_EMAIL}
            </button>
          </div>
        )}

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
      </section>

      {hasToken ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Calendar Events List */}
          <section className="lg:col-span-7 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#4D2F2D]">
                  Daftar Agenda Google Calendar ({events.length})
                </h3>
                <p className="text-xs text-[#6D5854]">
                  Menampilkan agenda dari kalender utama akun Google yang terhubung.
                </p>
              </div>
              <a
                href="https://calendar.google.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#A34257] hover:underline shrink-0"
              >
                <span>Buka Google Calendar</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {isLoading ? (
              <div className="py-10 text-center text-xs text-[#6D5854]">
                Memuat agenda dari Google Calendar...
              </div>
            ) : events.length === 0 ? (
              <div className="py-10 px-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-center space-y-2">
                <p className="text-xs font-semibold text-[#4D2F2D]">
                  Belum ada agenda pada rentang waktu ini.
                </p>
                <p className="text-[11px] text-[#6D5854]">
                  Klik &ldquo;Agenda Baru&rdquo; atau sinkronkan tenggat tugas karyawan di sebelah
                  kanan.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {events.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <h4 className="text-sm font-bold text-[#4D2F2D] break-words">
                          {ev.summary}
                        </h4>
                        <p className="text-xs text-[#A34257] font-medium flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>{formatEventTimeLabel(ev)}</span>
                        </p>
                        {ev.location && (
                          <p className="text-[11px] text-[#6D5854] flex items-center gap-1.5">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>{ev.location}</span>
                          </p>
                        )}
                        {ev.description && (
                          <p className="text-[11px] text-[#6D5854] whitespace-pre-line pt-1">
                            {ev.description}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {ev.htmlLink && (
                          <a
                            href={ev.htmlLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9] text-[#6D5854] hover:text-[#A34257]"
                            title="Lihat di Google Calendar"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() => {
                            setFormError(null);
                            setFormState(eventToFormState(ev));
                          }}
                          className="p-1.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9] text-[#4D2F2D] hover:border-[#A34257] hover:text-[#A34257] cursor-pointer disabled:opacity-40"
                          title="Edit agenda"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() => setPendingMutation({ kind: 'delete', event: ev })}
                          className="p-1.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9] text-[#6D5854] hover:border-[#B83B44] hover:text-[#B83B44] cursor-pointer disabled:opacity-40"
                          title="Hapus agenda"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Sync Active Employee Tasks to Google Calendar */}
          <section className="lg:col-span-5 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#A34257]" />
                <span>Kirim Tenggat Tugas ke Kalender</span>
              </h3>
              <p className="text-xs text-[#6D5854]">
                Pilih tugas aktif karyawan untuk dimasukkan sebagai pengingat di Google Calendar.
              </p>
            </div>

            {syncableTasks.length === 0 ? (
              <div className="py-8 px-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-center text-xs text-[#6D5854]">
                Semua tugas karyawan sudah berstatus selesai.
              </div>
            ) : (
              <>
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {syncableTasks.map((task) => {
                    const checked = selectedTaskIds.includes(task.id);
                    return (
                      <label
                        key={task.id}
                        className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#F2B6C0]/25 border-[#A34257]/60'
                            : 'bg-[#F1ECE9] border-[#D7CEC9] hover:border-[#A34257]/40'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTaskSelection(task.id)}
                          className="mt-0.5 w-4 h-4 accent-[#A34257] cursor-pointer"
                        />
                        <div className="min-w-0 flex-1 text-xs">
                          <p className="font-bold text-[#4D2F2D] truncate">{task.title}</p>
                          <p className="text-[11px] text-[#6D5854]">
                            {task.assigneeName} · Tenggat:{' '}
                            <strong className="text-[#A34257]">{task.deadline}</strong>
                            {task.createdBy && !task.selfSubmitted && (
                              <span> · Dari {task.createdBy}</span>
                            )}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#D7CEC9]">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedTaskIds(
                        selectedTaskIds.length === syncableTasks.length
                          ? []
                          : syncableTasks.map((t) => t.id)
                      )
                    }
                    className="text-xs font-semibold text-[#A34257] hover:underline cursor-pointer"
                  >
                    {selectedTaskIds.length === syncableTasks.length
                      ? 'Batal Pilih Semua'
                      : `Pilih Semua (${syncableTasks.length})`}
                  </button>

                  <button
                    type="button"
                    disabled={selectedTaskIds.length === 0 || isMutating}
                    onClick={() => {
                      const chosen = syncableTasks.filter((t) => selectedTaskIds.includes(t.id));
                      if (chosen.length > 0) {
                        setPendingMutation({ kind: 'sync-tasks', tasks: chosen });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-40"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    <span>Kirim ({selectedTaskIds.length}) ke Kalender</span>
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      ) : (
        <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-8 text-center space-y-3">
          <Calendar className="w-10 h-10 text-[#A34257] mx-auto" />
          <h3 className="text-base font-bold text-[#4D2F2D]">
            Hubungkan Google Calendar Anda
          </h3>
          <p className="text-xs text-[#6D5854] max-w-md mx-auto">
            Klik tombol <strong>Sign in with Google</strong> di kanan atas menggunakan akun{' '}
            <strong>{TARGET_DRIVE_EMAIL}</strong> untuk melihat agenda tim, menambah jadwal, dan
            menyinkronkan tenggat tugas karyawan.
          </p>
        </section>
      )}

      {/* Create / Edit Calendar Event Modal */}
      {formState && (
        <div className="fixed inset-0 z-50 bg-[#4D2F2D]/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleStageFormSubmit}
            className="w-full max-w-md bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#4D2F2D]">
                {formState.eventId ? 'Edit Agenda Google Calendar' : 'Buat Agenda Google Calendar'}
              </h3>
              <button
                type="button"
                onClick={() => setFormState(null)}
                className="p-1.5 rounded-lg bg-[#F1ECE9] text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/30 text-xs text-[#B83B44]">
                {formError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[#6D5854] mb-1">Judul Agenda *</label>
                <input
                  type="text"
                  required
                  value={formState.summary}
                  onChange={(e) => setFormState({ ...formState, summary: e.target.value })}
                  placeholder="Contoh: Briefing Produksi Bros & Gelang"
                  className="w-full px-3 py-2 bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#6D5854] mb-1">Tanggal *</label>
                  <input
                    type="date"
                    required
                    value={formState.date}
                    onChange={(e) => setFormState({ ...formState, date: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#4D2F2D] font-medium">
                    <input
                      type="checkbox"
                      checked={formState.allDay}
                      onChange={(e) => setFormState({ ...formState, allDay: e.target.checked })}
                      className="w-4 h-4 accent-[#A34257]"
                    />
                    <span>Sepanjang hari</span>
                  </label>
                </div>
              </div>

              {!formState.allDay && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#6D5854] mb-1">Jam Mulai</label>
                    <input
                      type="time"
                      required
                      value={formState.startTime}
                      onChange={(e) => setFormState({ ...formState, startTime: e.target.value })}
                      className="w-full px-3 py-2 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[#6D5854] mb-1">Jam Selesai</label>
                    <input
                      type="time"
                      required
                      value={formState.endTime}
                      onChange={(e) => setFormState({ ...formState, endTime: e.target.value })}
                      className="w-full px-3 py-2 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[#6D5854] mb-1">Lokasi (Opsional)</label>
                <input
                  type="text"
                  value={formState.location}
                  onChange={(e) => setFormState({ ...formState, location: e.target.value })}
                  placeholder="Workshop elcraft aksesoris"
                  className="w-full px-3 py-2 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>

              <div>
                <label className="block text-[#6D5854] mb-1">Catatan / Deskripsi (Opsional)</label>
                <textarea
                  rows={3}
                  value={formState.description}
                  onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                  placeholder="Detail agenda atau target pengerjaan..."
                  className="w-full px-3 py-2 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none resize-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormState(null)}
                className="px-4 py-2 text-xs font-semibold bg-[#F1ECE9] border border-[#D7CEC9] text-[#4D2F2D] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D] rounded-xl cursor-pointer"
              >
                {formState.eventId ? 'Lanjut Perbarui' : 'Lanjut Simpan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory User Confirmation Dialog for All Calendar Mutations */}
      {pendingMutation && (
        <div className="fixed inset-0 z-[60] bg-[#4D2F2D]/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#F2B6C0]/40 text-[#A34257] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#4D2F2D]">
                    {pendingMutation.kind === 'create'
                      ? 'Konfirmasi Tambah Agenda Kalender'
                      : pendingMutation.kind === 'update'
                      ? 'Konfirmasi Ubah Agenda Kalender'
                      : pendingMutation.kind === 'delete'
                      ? 'Konfirmasi Hapus Agenda Kalender'
                      : 'Konfirmasi Sinkronisasi Tugas ke Kalender'}
                  </h4>
                  <p className="text-[11px] text-[#6D5854]">
                    Google Calendar: {activeEmail || TARGET_DRIVE_EMAIL}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingMutation(null)}
                className="p-1.5 rounded-lg bg-[#F1ECE9] text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs text-[#4D2F2D] space-y-1.5">
              {pendingMutation.kind === 'create' && (
                <>
                  <p>
                    Akan menambahkan agenda baru ke Google Calendar{' '}
                    <strong>{activeEmail || TARGET_DRIVE_EMAIL}</strong>:
                  </p>
                  <p className="font-bold text-[#A34257]">{pendingMutation.payload.summary}</p>
                  <p className="text-[#6D5854]">
                    Tanggal: {pendingMutation.payload.date}{' '}
                    {pendingMutation.payload.allDay
                      ? '(Sepanjang hari)'
                      : `· ${pendingMutation.payload.startTime}–${pendingMutation.payload.endTime} WIB`}
                  </p>
                </>
              )}

              {pendingMutation.kind === 'update' && (
                <>
                  <p>
                    Akan memperbarui agenda di Google Calendar{' '}
                    <strong>{activeEmail || TARGET_DRIVE_EMAIL}</strong>:
                  </p>
                  <p className="font-bold text-[#A34257]">{pendingMutation.payload.summary}</p>
                  <p className="text-[#6D5854]">
                    Tanggal: {pendingMutation.payload.date}{' '}
                    {pendingMutation.payload.allDay
                      ? '(Sepanjang hari)'
                      : `· ${pendingMutation.payload.startTime}–${pendingMutation.payload.endTime} WIB`}
                  </p>
                </>
              )}

              {pendingMutation.kind === 'delete' && (
                <>
                  <p>
                    Akan <strong className="text-[#B83B44]">menghapus permanen</strong> agenda
                    berikut dari Google Calendar{' '}
                    <strong>{activeEmail || TARGET_DRIVE_EMAIL}</strong>:
                  </p>
                  <p className="font-bold text-[#B83B44]">{pendingMutation.event.summary}</p>
                  <p className="text-[#6D5854]">{formatEventTimeLabel(pendingMutation.event)}</p>
                </>
              )}

              {pendingMutation.kind === 'sync-tasks' && (
                <>
                  <p>
                    Akan membuat <strong>{pendingMutation.tasks.length}</strong> agenda pengingat
                    tenggat tugas di Google Calendar{' '}
                    <strong>{activeEmail || TARGET_DRIVE_EMAIL}</strong>:
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#6D5854] max-h-32 overflow-y-auto">
                    {pendingMutation.tasks.map((t) => (
                      <li key={t.id}>
                        <span className="text-[#4D2F2D] font-medium">{t.title}</span> ({t.assigneeName}{' '}
                        · {t.deadline})
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingMutation(null)}
                className="px-4 py-2 text-xs font-semibold bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isMutating}
                onClick={() => void executeConfirmedMutation()}
                className={`px-4 py-2 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50 ${
                  pendingMutation.kind === 'delete'
                    ? 'bg-[#B83B44] hover:bg-[#962D35] text-white'
                    : 'bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#4D2F2D]'
                }`}
              >
                {pendingMutation.kind === 'delete' ? 'Ya, Hapus Agenda' : 'Ya, Lanjutkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
