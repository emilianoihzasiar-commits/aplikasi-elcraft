import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Users,
  Volume2,
} from 'lucide-react';
import type {
  Employee,
  ReminderSettings,
  Task,
} from '../types';
import {
  formatReminderLocalDatetime,
  playVoiceNotificationRingtone,
  registerDevicePushSubscription,
  showLocalDeviceNotification,
  unlockReminderAudio,
} from '../utils/reminders';

interface ReminderWhatsappPanelProps {
  authToken: string;
  canManage: boolean;
  currentUserName?: string;
  tasks: Task[];
  employees: Employee[];
  reminderSettings: ReminderSettings | null;
  onSettingsUpdated: (settings: ReminderSettings) => void;
  onEmployeesUpdated?: (employees: Employee[]) => void;
  onPushStateChanged?: (userDevices: number, activeEmployeeIds: string[]) => void;
}

export const ReminderWhatsappPanel: React.FC<ReminderWhatsappPanelProps> = ({
  authToken,
  canManage,
  currentUserName,
  tasks,
  employees,
  reminderSettings,
  onSettingsUpdated,
  onEmployeesUpdated,
  onPushStateChanged,
}) => {
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [activeDeviceCount, setActiveDeviceCount] = useState(0);
  const [userDeviceCount, setUserDeviceCount] = useState(0);
  const [pushActiveEmployeeIds, setPushActiveEmployeeIds] = useState<string[]>([]);

  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );

  const [activatingPush, setActivatingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [testingVoice, setTestingVoice] = useState(false);
  const [empSearch, setEmpSearch] = useState('');
  const [togglingEmpId, setTogglingEmpId] = useState<string | null>(null);
  const [bulkToggling, setBulkToggling] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(
    null
  );

  const loadReminderConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/reminders/config', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setVapidPublicKey(data.vapidPublicKey || '');
      setActiveDeviceCount(Number(data.activeDeviceCount) || 0);
      const uCount = Number(data.userDeviceCount) || 0;
      const activeIds = Array.isArray(data.pushActiveEmployeeIds)
        ? (data.pushActiveEmployeeIds as string[])
        : [];
      setUserDeviceCount(uCount);
      setPushActiveEmployeeIds(activeIds);
      onPushStateChanged?.(uCount, activeIds);
      if (data.reminderSettings) {
        onSettingsUpdated(data.reminderSettings);
      }
    } catch {
      // ignore network error
    }
  }, [authToken, onSettingsUpdated, onPushStateChanged]);

  useEffect(() => {
    void loadReminderConfig();
  }, [loadReminderConfig]);

  const scheduledTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== 'selesai' && t.reminderEnabled && t.reminderAt)
        .sort((a, b) => Date.parse(a.reminderAt || '') - Date.parse(b.reminderAt || '')),
    [tasks]
  );

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );

  const filteredNotificationEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return activeEmployees
      .filter(
        (e) =>
          !q ||
          e.name.toLowerCase().includes(q) ||
          e.department.toLowerCase().includes(q) ||
          e.role.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if (a.userRole === 'owner') return -1;
        if (b.userRole === 'owner') return 1;
        return a.name.localeCompare(b.name, 'id');
      });
  }, [activeEmployees, empSearch]);

  const enabledNotifCount = useMemo(
    () => activeEmployees.filter((e) => e.notificationsEnabled !== false).length,
    [activeEmployees]
  );

  const handleToggleEmployeeNotification = async (emp: Employee) => {
    const nextValue = emp.notificationsEnabled === false;
    setFeedback(null);
    setTogglingEmpId(emp.id);
    try {
      const res = await fetch(`/api/employees/${emp.id}/notifications`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ notificationsEnabled: nextValue }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal memperbarui status notifikasi karyawan.' });
        return;
      }
      if (Array.isArray(data.employees)) {
        onEmployeesUpdated?.(data.employees);
      }
      setFeedback({
        type: 'ok',
        text: nextValue
          ? `${emp.name} kini akan menerima push notifikasi & pop-up tugas di HP.`
          : `${emp.name} dinonaktifkan — tidak akan menerima push notifikasi atau pop-up tugas.`,
      });
    } finally {
      setTogglingEmpId(null);
    }
  };

  const handleBulkNotificationToggle = async (enabled: boolean, scope: 'all' | 'staff') => {
    setFeedback(null);
    setBulkToggling(true);
    try {
      const res = await fetch('/api/employees/notifications/bulk', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ enabled, scope }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal memperbarui notifikasi massal.' });
        return;
      }
      if (Array.isArray(data.employees)) {
        onEmployeesUpdated?.(data.employees);
      }
      setFeedback({
        type: 'ok',
        text: enabled
          ? 'Semua karyawan aktif diizinkan menerima push notifikasi & pop-up.'
          : 'Notifikasi untuk seluruh staf dinonaktifkan (hanya Owner/Admin yang tetap aktif).',
      });
    } finally {
      setBulkToggling(false);
    }
  };

  const handleActivatePush = async () => {
    setFeedback(null);
    setActivatingPush(true);
    try {
      const res = await registerDevicePushSubscription(authToken, vapidPublicKey);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifPermission(Notification.permission);
      }
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Gagal mengaktifkan notifikasi HP.' });
        return;
      }
      await loadReminderConfig();
      await showLocalDeviceNotification(
        'Notifikasi HP Aktif — elcraft karyawan',
        'Pengingat tugas to-do karyawan siap dikirim langsung ke HP ini.',
        'elcraft-push-activated'
      );
      setFeedback({
        type: res.error ? 'warn' : 'ok',
        text:
          res.error ||
          'Notifikasi di HP berhasil diaktifkan! Anda akan menerima pemberitahuan saat pengingat tugas jatuh tempo.',
      });
    } finally {
      setActivatingPush(false);
    }
  };

  const handleTestVoiceRingtone = async () => {
    setFeedback(null);
    unlockReminderAudio();
    setTestingVoice(true);
    try {
      const sampleName =
        currentUserName ||
        activeEmployees.find((e) => e.userRole !== 'owner')?.name ||
        activeEmployees[0]?.name ||
        'Karyawan';
      await playVoiceNotificationRingtone(sampleName, authToken);
      setFeedback({
        type: 'ok',
        text: `Memutar nada dering suara: "Tugas baru, ${sampleName}".`,
      });
    } finally {
      setTestingVoice(false);
    }
  };

  const handleTestPush = async () => {
    setFeedback(null);
    unlockReminderAudio();
    setTestingPush(true);
    try {
      const res = await fetch('/api/reminders/test-push', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal mengirim tes notifikasi HP.' });
        return;
      }
      const spokenName = data.alert?.assigneeName || currentUserName || 'Karyawan';
      void playVoiceNotificationRingtone(spokenName, authToken);
      await showLocalDeviceNotification(
        data.alert?.title || 'Tes Notifikasi elcraft karyawan',
        data.alert?.body || 'Pengingat tugas to-do karyawan di HP berjalan lancar.',
        'elcraft-test-push'
      );
      setFeedback({
        type: 'ok',
        text:
          data.sentCount > 0
            ? `Tes notifikasi + nada dering suara terkirim ke ${data.sentCount} perangkat terdaftar!`
            : 'Tes notifikasi lokal & nada dering suara dijalankan. Klik "Aktifkan Notifikasi di HP" untuk menerima push saat layar terkunci.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  return (
    <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
            <BellRing className="w-5 h-5 text-[#A34257]" />
            <span>
              {canManage
                ? 'Pengingat Notifikasi HP Karyawan'
                : 'Notifikasi Push & Pop-Up Tugas di HP Saya'}
            </span>
          </h2>
          <p className="text-xs text-[#6D5854]">
            {canManage
              ? 'Karyawan yang login di HP mereka akan langsung menerima push notifikasi & pop-up tugas saat jadwal pengingat tiba.'
              : 'Aktifkan notifikasi agar setiap tugas baru dan pengingat dari Owner muncul sebagai push notifikasi & pop-up di HP Anda.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold ${
              notifPermission === 'granted' && userDeviceCount > 0
                ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
                : 'bg-[#9E630B]/10 border-[#9E630B]/30 text-[#9E630B]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>
              {notifPermission === 'granted'
                ? `HP Saya Aktif (${userDeviceCount || 1} perangkat)`
                : 'Notif HP Belum Aktif'}
            </span>
          </span>

          {canManage && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#D7CEC9] bg-[#F1ECE9] text-[#4D2F2D] font-semibold">
              <span>{pushActiveEmployeeIds.length} Akun HP Terhubung ({activeDeviceCount} device)</span>
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {/* Card 1: Phone Push Notification Controls */}
        <div className="bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-[#4D2F2D] flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-[#A34257]" />
                <span>
                  {canManage
                    ? '1. Notifikasi Pengingat di HP (PWA Push)'
                    : 'Notifikasi Push & Pop-Up di HP Anda'}
                </span>
              </h3>
              <p className="text-[11px] text-[#6D5854] mt-0.5">
                Muncul langsung di layar HP Android/iPhone dan sebagai pop-up di dalam aplikasi saat jadwal pengingat tugas tiba.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={activatingPush || notifPermission === 'unsupported'}
              onClick={() => void handleActivatePush()}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-50"
            >
              {activatingPush ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BellRing className="w-3.5 h-3.5" />
              )}
              <span>
                {notifPermission === 'granted'
                  ? 'Perbarui Perangkat HP Ini'
                  : 'Aktifkan Notifikasi di HP'}
              </span>
            </button>

            <button
              type="button"
              disabled={testingPush}
              onClick={() => void handleTestPush()}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#FAF7F5] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-50"
            >
              {testingPush ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5 text-[#A34257]" />
              )}
              <span>Tes Push &amp; Pop-Up HP</span>
            </button>

            <button
              type="button"
              disabled={testingVoice}
              onClick={() => void handleTestVoiceRingtone()}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#FAF7F5] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-50"
              title='Putar nada dering suara "Tugas baru (nama karyawan)"'
            >
              {testingVoice ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-[#A34257]" />
              )}
              <span>Tes Nada Dering Suara</span>
            </button>
          </div>

          <p className="text-[11px] text-[#6D5854] leading-relaxed">
            Tips HP: Di Android buka lewat Chrome lalu izinkan notifikasi. Di iPhone, pasang
            aplikasi ke Layar Utama lewat Safari terlebih dahulu agar notifikasi iOS aktif.
          </p>
        </div>

      </div>

      {/* Owner / Admin: Per-Employee Notification Recipient Selector */}
      {canManage && activeEmployees.length > 0 && (
        <div className="bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
            <div>
              <h3 className="text-xs font-bold text-[#4D2F2D] flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#A34257]" />
                <span>
                  2. Pilih Karyawan Penerima Notifikasi HP ({enabledNotifCount}/{activeEmployees.length} Aktif)
                </span>
              </h3>
              <p className="text-[11px] text-[#6D5854] mt-0.5">
                Tentukan karyawan mana saja yang menerima push notifikasi &amp; pop-up pengingat tugas. Karyawan yang dimatikan tidak akan dikirimi notifikasi.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={bulkToggling}
                onClick={() => void handleBulkNotificationToggle(true, 'all')}
                className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#24724B]/15 hover:bg-[#24724B]/25 text-[#24724B] rounded-lg cursor-pointer disabled:opacity-50"
              >
                Aktifkan Semua
              </button>
              <button
                type="button"
                disabled={bulkToggling}
                onClick={() => void handleBulkNotificationToggle(false, 'staff')}
                className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#FAF7F5] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#6D5854] rounded-lg cursor-pointer disabled:opacity-50"
              >
                Nonaktifkan Semua Staf
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              placeholder="Cari nama atau tim karyawan..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
            {filteredNotificationEmployees.map((emp) => {
              const isEnabled = emp.notificationsEnabled !== false;
              const isPushConnected = pushActiveEmployeeIds.includes(emp.id);
              const isBusy = togglingEmpId === emp.id;

              return (
                <div
                  key={emp.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-colors ${
                    isEnabled
                      ? 'bg-[#FAF7F5] border-[#D7CEC9]'
                      : 'bg-[#FAF7F5]/60 border-[#D7CEC9]/70 opacity-80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={emp.avatarUrl}
                      alt={emp.name}
                      className="w-9 h-9 rounded-full object-cover border border-[#A34257]/40 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#4D2F2D] truncate">{emp.name}</p>
                      <p className="text-[10px] text-[#6D5854] truncate">
                        {emp.department}
                        {emp.username ? ` · @${emp.username}` : ' · Belum ada login'}
                      </p>
                      <p
                        className={`text-[10px] font-semibold mt-0.5 ${
                          !isEnabled
                            ? 'text-[#B83B44]'
                            : isPushConnected
                            ? 'text-[#24724B]'
                            : 'text-[#9E630B]'
                        }`}
                      >
                        {!isEnabled
                          ? 'Notifikasi Dimatikan'
                          : isPushConnected
                          ? 'Push HP Terhubung'
                          : emp.hasAccount
                          ? 'Siap Pop-Up (Menunggu izin HP)'
                          : 'Belum dibuat akun login'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleEmployeeNotification(emp)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer shrink-0 disabled:opacity-50 ${
                      isEnabled
                        ? 'bg-[#24724B]/15 hover:bg-[#24724B]/25 text-[#24724B] border border-[#24724B]/30'
                        : 'bg-[#F1ECE9] hover:bg-[#D7CEC9] text-[#6D5854] border border-[#D7CEC9]'
                    }`}
                    title={
                      isEnabled
                        ? 'Klik untuk matikan notifikasi karyawan ini'
                        : 'Klik untuk aktifkan notifikasi karyawan ini'
                    }
                  >
                    {isBusy ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : isEnabled ? (
                      <Bell className="w-3 h-3" />
                    ) : (
                      <BellOff className="w-3 h-3" />
                    )}
                    <span>{isEnabled ? 'Terima' : 'Tidak'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-[#24724B]/10 border-[#24724B]/40 text-[#24724B]'
              : feedback.type === 'warn'
              ? 'bg-[#9E630B]/10 border-[#9E630B]/40 text-[#9E630B]'
              : 'bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {scheduledTasks.length > 0 && (
        <div className="space-y-2 pt-1">
          <p className="text-xs font-bold text-[#4D2F2D]">
            Jadwal Pengingat Aktif ({scheduledTasks.length} tugas)
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {scheduledTasks.slice(0, 6).map((t) => (
              <div
                key={t.id}
                className="p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#4D2F2D] truncate">{t.title}</p>
                  <p className="text-[11px] text-[#6D5854] truncate">
                    {t.assigneeName} · Jadwal: {formatReminderLocalDatetime(t.reminderAt)}
                  </p>
                  <p className="text-[10px] font-semibold mt-0.5 text-[#A34257]">
                    {t.reminderSentAt
                      ? `Terkirim ${formatReminderLocalDatetime(t.reminderSentAt)}`
                      : 'Menunggu jadwal pengingat'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
