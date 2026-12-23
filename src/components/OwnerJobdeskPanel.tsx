import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Plus,
  Search,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Employee,
  ReminderTarget,
  Task,
  TaskPriority,
  TaskStatus,
} from '../types';
import { formatDateTimeIndo, getLocalDateStr } from '../utils/periodFilter';

interface AddJobdeskPayload {
  title: string;
  description?: string;
  assigneeId: string;
  priority: TaskPriority;
  deadline: string;
  reminderEnabled?: boolean;
  reminderChannelPush?: boolean;
  reminderChannelWhatsapp?: boolean;
  reminderTarget?: ReminderTarget;
}

interface OwnerJobdeskPanelProps {
  currentUser: AuthUser;
  ownerEmployee: Employee | null;
  tasks: Task[];
  totalUnfilteredCount: number;
  onAddTask: (payload: AddJobdeskPayload) => Promise<void>;
  onUpdateTask: (taskId: string, payload: { status?: TaskStatus }) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onOpenAddTaskWithReminder: (ownerId: string) => void;
  onOpenKaryawanTab: () => void;
}

type JobdeskFilter = 'all' | 'active' | 'selesai' | 'terlambat';

const PROGRESS_WIDTH_CLASSES = [
  'w-[0%]',
  'w-[5%]',
  'w-[10%]',
  'w-[15%]',
  'w-[20%]',
  'w-[25%]',
  'w-[30%]',
  'w-[35%]',
  'w-[40%]',
  'w-[45%]',
  'w-[50%]',
  'w-[55%]',
  'w-[60%]',
  'w-[65%]',
  'w-[70%]',
  'w-[75%]',
  'w-[80%]',
  'w-[85%]',
  'w-[90%]',
  'w-[95%]',
  'w-full',
] as const;

const PRIORITY_META: Record<TaskPriority, { label: string; className: string }> = {
  High: {
    label: 'Tinggi',
    className: 'bg-[#B83B44]/10 text-[#B83B44] border-[#B83B44]/25',
  },
  Medium: {
    label: 'Sedang',
    className: 'bg-[#9E630B]/10 text-[#9E630B] border-[#9E630B]/25',
  },
  Low: {
    label: 'Rendah',
    className: 'bg-[#F1ECE9] text-[#6D5854] border-[#D7CEC9]',
  },
};

const STATUS_ORDER: Record<TaskStatus, number> = {
  terlambat: 0,
  proses: 1,
  selesai: 2,
};

function formatDeadlineLabel(deadline: string): string {
  if (!deadline) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    const [y, m, d] = deadline.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    }
  }
  return deadline;
}

export const OwnerJobdeskPanel: React.FC<OwnerJobdeskPanelProps> = ({
  currentUser,
  ownerEmployee,
  tasks,
  totalUnfilteredCount,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onOpenAddTaskWithReminder,
  onOpenKaryawanTab,
}) => {
  const todayStr = getLocalDateStr();
  const targetOwnerId =
    ownerEmployee?.id ?? (currentUser.role === 'owner' ? currentUser.id : null);
  const targetOwnerName =
    ownerEmployee?.name ?? (currentUser.role === 'owner' ? currentUser.name : 'Owner');
  const isSelfOwner = targetOwnerId !== null && currentUser.id === targetOwnerId;

  const addButtonLabel = isSelfOwner ? 'Tambah Tugas Saya' : 'Tambah Tugas';

  const [isAddFormOpen, setIsAddFormOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [deadline, setDeadline] = useState(todayStr);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [filter, setFilter] = useState<JobdeskFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const openAddForm = () => {
    setFormError(null);
    if (!deadline) setDeadline(todayStr);
    setIsAddFormOpen(true);
  };

  const closeAddForm = () => {
    if (isSubmitting) return;
    setIsAddFormOpen(false);
    setFormError(null);
  };

  useEffect(() => {
    if (!isAddFormOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        setIsAddFormOpen(false);
        setFormError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAddFormOpen, isSubmitting]);

  const counts = useMemo(() => {
    let selesai = 0;
    let terlambat = 0;
    let active = 0;
    for (const t of tasks) {
      if (t.status === 'selesai') {
        selesai += 1;
      } else {
        active += 1;
        if (t.status === 'terlambat') terlambat += 1;
      }
    }
    return { total: tasks.length, selesai, terlambat, active };
  }, [tasks]);

  const progressPct = counts.total > 0 ? Math.round((counts.selesai / counts.total) * 100) : 0;
  const progressWidthClass =
    PROGRESS_WIDTH_CLASSES[Math.min(20, Math.max(0, Math.round(progressPct / 5)))];

  const visibleTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks
      .filter((t) => {
        if (filter === 'active' && t.status === 'selesai') return false;
        if (filter === 'selesai' && t.status !== 'selesai') return false;
        if (filter === 'terlambat' && t.status !== 'terlambat') return false;
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          (t.description || '').toLowerCase().includes(q) ||
          (t.createdBy || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const statusDiff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
        if (statusDiff !== 0) return statusDiff;
        const da = a.deadline || '9999-12-31';
        const db = b.deadline || '9999-12-31';
        if (da !== db) return da.localeCompare(db);
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [tasks, filter, searchQuery]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!targetOwnerId || !trimmedTitle || isSubmitting) return;

    setIsSubmitting(true);
    setFormError(null);
    setFeedback(null);
    try {
      await onAddTask({
        title: trimmedTitle,
        description: description.trim() || undefined,
        assigneeId: targetOwnerId,
        priority,
        deadline: deadline || todayStr,
        reminderEnabled: false,
        // Notify Owner when Admin adds a task; avoid self-ringtone when Owner adds their own item.
        reminderChannelPush: !isSelfOwner,
        reminderChannelWhatsapp: false,
        reminderTarget: 'assignee',
      });
      setTitle('');
      setDescription('');
      setPriority('Medium');
      setDeadline(todayStr);
      setIsAddFormOpen(false);
      setFeedback({ type: 'ok', text: `Jobdesk "${trimmedTitle}" berhasil ditambahkan.` });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menambahkan jobdesk.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleDone = async (task: Task) => {
    if (busyTaskId) return;
    const nextStatus: TaskStatus = task.status === 'selesai' ? 'proses' : 'selesai';
    setBusyTaskId(task.id);
    setFeedback(null);
    try {
      await onUpdateTask(task.id, { status: nextStatus });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui status jobdesk.',
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleStatusChange = async (task: Task, nextStatus: TaskStatus) => {
    if (busyTaskId || task.status === nextStatus) return;
    setBusyTaskId(task.id);
    setFeedback(null);
    try {
      await onUpdateTask(task.id, { status: nextStatus });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengubah status jobdesk.',
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDelete = async (task: Task) => {
    if (busyTaskId) return;
    setBusyTaskId(task.id);
    setFeedback(null);
    try {
      await onDeleteTask(task.id);
      setConfirmDeleteId(null);
      setFeedback({ type: 'ok', text: `Jobdesk "${task.title}" dihapus.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus jobdesk.',
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const filterTabs: Array<{ id: JobdeskFilter; label: string; count: number }> = [
    { id: 'all', label: 'Semua', count: counts.total },
    { id: 'active', label: 'Belum Selesai', count: counts.active },
    { id: 'selesai', label: 'Selesai', count: counts.selesai },
    { id: 'terlambat', label: 'Terlambat', count: counts.terlambat },
  ];

  return (
    <div>
      {/* Header, Progress & Checklist (Unified Card) */}
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-[#F2B6C0]/40 border border-[#F2B6C0] flex items-center justify-center shrink-0 text-[#A34257]">
                <ClipboardCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#4D2F2D]">
                  {isSelfOwner ? 'Jobdesk Saya' : `Jobdesk ${targetOwnerName}`}
                </h1>
                <p className="text-xs sm:text-sm text-[#6D5854] mt-0.5">
                  {isSelfOwner
                    ? 'Daftar tugas pribadi Anda yang dapat diisi dan dicentang oleh Anda maupun Admin.'
                    : `Daftar tugas pribadi Owner (${targetOwnerName}). Anda dapat menambah dan mencentang tugas di sini.`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openAddForm}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] transition-colors cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{addButtonLabel}</span>
              </button>

              <button
                type="button"
                onClick={onOpenKaryawanTab}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] transition-colors cursor-pointer shrink-0"
              >
                <Users className="w-4 h-4 text-[#A34257]" />
                <span>Menu Karyawan</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#6D5854]" />
              </button>
            </div>
          </div>

          <div className="bg-[#F1ECE9]/70 border border-[#D7CEC9]/80 rounded-xl p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#4D2F2D]">
                Selesai {counts.selesai} dari {counts.total} tugas ({progressPct}%)
              </span>
              <div className="flex items-center gap-3 text-[#6D5854]">
                <span>{counts.active} belum selesai</span>
                {counts.terlambat > 0 && (
                  <span className="font-semibold text-[#B83B44]">
                    {counts.terlambat} terlambat
                  </span>
                )}
              </div>
            </div>
            <div className="w-full h-2.5 rounded-lg bg-[#E3DEDB] overflow-hidden">
              <div
                className={`h-full rounded-lg bg-[#A34257] transition-all duration-300 ${progressWidthClass}`}
              />
            </div>
          </div>

          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs border ${
                feedback.type === 'ok'
                  ? 'bg-[#24724B]/10 border-[#24724B]/25 text-[#24724B]'
                  : 'bg-[#B83B44]/10 border-[#B83B44]/25 text-[#B83B44]'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}
        </div>

        <div className="border-t border-[#D7CEC9] pt-4 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterTabs.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#4D2F2D] border-[#4D2F2D] text-[#FAF7F5]'
                      : 'bg-[#F1ECE9] border-[#D7CEC9] text-[#6D5854] hover:text-[#4D2F2D]'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-4 h-4 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari jobdesk..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#D7CEC9] bg-white text-[#4D2F2D] placeholder:text-[#9A8783] focus:outline-none focus:border-[#A34257]"
            />
          </div>
        </div>

        {visibleTasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D7CEC9] bg-[#F1ECE9]/50 px-5 py-10 text-center space-y-2">
            <ClipboardCheck className="w-8 h-8 text-[#9A8783] mx-auto" />
            {searchQuery.trim() || filter !== 'all' ? (
              <>
                <p className="text-sm font-medium text-[#4D2F2D]">
                  Tidak ada jobdesk yang cocok dengan filter saat ini.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSearchQuery('');
                  }}
                  className="text-xs font-semibold text-[#A34257] hover:underline cursor-pointer"
                >
                  Tampilkan semua jobdesk
                </button>
              </>
            ) : totalUnfilteredCount > 0 ? (
              <p className="text-sm text-[#6D5854]">
                Tidak ada jobdesk pada periode yang dipilih. Ada{' '}
                <span className="font-semibold text-[#4D2F2D]">{totalUnfilteredCount}</span>{' '}
                jobdesk di periode lain — ubah filter periode di atas untuk melihatnya.
              </p>
            ) : (
              <div className="space-y-2.5">
                <p className="text-sm text-[#6D5854]">
                  Belum ada jobdesk. Klik tombol di bawah untuk menambahkan tugas pertama.
                </p>
                <button
                  type="button"
                  onClick={openAddForm}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{addButtonLabel}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul className="space-y-2.5">
            {visibleTasks.map((task) => {
              const isDone = task.status === 'selesai';
              const isBusy = busyTaskId === task.id;
              const isPastDue =
                !isDone &&
                /^\d{4}-\d{2}-\d{2}$/.test(task.deadline || '') &&
                task.deadline < todayStr;
              const priorityInfo = PRIORITY_META[task.priority] || PRIORITY_META.Medium;
              const isConfirmingDelete = confirmDeleteId === task.id;

              return (
                <li
                  key={task.id}
                  className={`rounded-xl border p-4 transition-colors ${
                    isDone
                      ? 'bg-[#F1ECE9]/60 border-[#D7CEC9]/80'
                      : 'bg-white border-[#D7CEC9] hover:border-[#C5B7B1]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <button
                        type="button"
                        disabled={Boolean(busyTaskId)}
                        aria-label={isDone ? `Tandai "${task.title}" belum selesai` : `Centang "${task.title}" selesai`}
                        aria-pressed={isDone}
                        onClick={() => void handleToggleDone(task)}
                        className={`mt-0.5 w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                          isDone
                            ? 'bg-[#24724B] border-[#24724B] text-white'
                            : 'bg-white border-[#C5B7B1] hover:border-[#A34257]'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isDone ? (
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        ) : null}
                      </button>

                      <div className="flex-1 min-w-0">
                        <p
                          className={`text-sm font-semibold break-words ${
                            isDone ? 'line-through text-[#6D5854]' : 'text-[#4D2F2D]'
                          }`}
                        >
                          {task.title}
                        </p>
                        {task.description && (
                          <p
                            className={`text-xs mt-1 break-words ${
                              isDone ? 'text-[#8B7874] line-through' : 'text-[#6D5854]'
                            }`}
                          >
                            {task.description}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2 text-[11px] text-[#6D5854]">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border font-semibold ${priorityInfo.className}`}
                          >
                            {priorityInfo.label}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 ${
                              isPastDue ? 'text-[#B83B44] font-semibold' : ''
                            }`}
                          >
                            <Calendar className="w-3 h-3" />
                            <span>{formatDeadlineLabel(task.deadline)}</span>
                            {isPastDue && <span>(lewat tenggat)</span>}
                          </span>
                          {(task.createdBy || task.createdAt) && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <User className="w-3 h-3" />
                              <span>
                                {task.createdBy ? `Diisi oleh ${task.createdBy}` : 'Dibuat'}
                                {task.createdAt
                                  ? `${task.createdBy ? ' · ' : ' '}${formatDateTimeIndo(task.createdAt)}`
                                  : ''}
                              </span>
                            </span>
                          )}
                          {isDone && task.completedAt && (
                            <span className="inline-flex items-center gap-1 text-[#24724B] tabular-nums">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Selesai {formatDateTimeIndo(task.completedAt)}</span>
                            </span>
                          )}
                          {task.reminderEnabled && task.reminderAt && (
                            <span className="inline-flex items-center gap-1 text-[#A34257]">
                              <Bell className="w-3 h-3" />
                              <span>Pengingat aktif</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pl-9 sm:pl-0 shrink-0">
                      <select
                        aria-label={`Status untuk ${task.title}`}
                        value={task.status}
                        disabled={Boolean(busyTaskId)}
                        onChange={(e) =>
                          void handleStatusChange(task, e.target.value as TaskStatus)
                        }
                        className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50 focus:outline-none ${
                          task.status === 'selesai'
                            ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
                            : task.status === 'terlambat'
                            ? 'bg-[#B83B44]/10 border-[#B83B44]/30 text-[#B83B44]'
                            : 'bg-[#F1ECE9] border-[#D7CEC9] text-[#4D2F2D]'
                        }`}
                      >
                        <option value="proses">Proses</option>
                        <option value="selesai">Selesai</option>
                        <option value="terlambat">Terlambat</option>
                      </select>

                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(busyTaskId)}
                            onClick={() => void handleDelete(task)}
                            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#B83B44] text-white hover:bg-[#992F37] cursor-pointer disabled:opacity-50"
                          >
                            Hapus
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyTaskId)}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-xs font-medium rounded-lg border border-[#D7CEC9] bg-white text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(busyTaskId)}
                          aria-label={`Hapus jobdesk ${task.title}`}
                          onClick={() => setConfirmDeleteId(task.id)}
                          className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#B83B44] hover:bg-[#B83B44]/10 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        </div>
      </section>

      {/* Quick-Add Modal */}
      {isAddFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-jobdesk-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAddForm();
          }}
        >
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-xl p-5 sm:p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between gap-3">
              <h2 id="add-jobdesk-modal-title" className="text-base font-bold text-[#4D2F2D]">
                Tambah Jobdesk Baru
              </h2>
              <div className="flex items-center gap-2 shrink-0">
                {targetOwnerId && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      closeAddForm();
                      onOpenAddTaskWithReminder(targetOwnerId);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A34257] hover:text-[#7E2F41] cursor-pointer disabled:opacity-50"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>Tambah + Pengingat</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSubmitting}
                  aria-label="Tutup form tambah jobdesk"
                  onClick={closeAddForm}
                  className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {formError && (
              <div className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs border bg-[#B83B44]/10 border-[#B83B44]/25 text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {!targetOwnerId ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-[#9E630B]/30 bg-[#9E630B]/10 px-4 py-3 text-xs text-[#9E630B]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Akun Owner belum ditemukan di daftar karyawan.</span>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Nama Jobdesk / Tugas *
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    maxLength={140}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: Cek stok manik & rekap penjualan harian"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D7CEC9] bg-white text-[#4D2F2D] placeholder:text-[#9A8783] focus:outline-none focus:border-[#A34257]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                      Tenggat
                    </label>
                    <input
                      type="date"
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D7CEC9] bg-white text-[#4D2F2D] focus:outline-none focus:border-[#A34257]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                      Prioritas
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as TaskPriority)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D7CEC9] bg-white text-[#4D2F2D] focus:outline-none focus:border-[#A34257]"
                    >
                      <option value="Low">Rendah</option>
                      <option value="Medium">Sedang</option>
                      <option value="High">Tinggi</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Catatan (opsional)
                  </label>
                  <input
                    type="text"
                    maxLength={400}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Rincian singkat atau pengingat tambahan..."
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D7CEC9] bg-white text-[#4D2F2D] placeholder:text-[#9A8783] focus:outline-none focus:border-[#A34257]"
                  />
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={closeAddForm}
                    className="inline-flex items-center justify-center px-4 py-2.5 text-sm font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || !title.trim()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span>{isSubmitting ? 'Menyimpan...' : 'Tambah Jobdesk'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
