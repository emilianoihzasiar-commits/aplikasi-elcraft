import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  Flag,
  Image as ImageIcon,
  Kanban,
  LayoutList,
  Link2,
  Package,
  Plus,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  Square,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Employee,
  ProductionTaskItem,
  ReminderTarget,
  Task,
  TaskAccStatus,
  TaskPriority,
  TaskStatus,
} from '../types';
import { compressImageFileToDataUrl, formatDateTimeIndo } from '../utils/periodFilter';
import {
  formatReminderLocalDatetime,
  toDatetimeLocalInputValue,
} from '../utils/reminders';

interface TaskBoardProps {
  currentUser: AuthUser;
  tasks: Task[];
  employees?: Employee[];
  pushActiveEmployeeIds?: string[];
  ownerWhatsapp?: string;
  canManageTasks: boolean;
  onAddTaskClick: () => void;
  onProposeProductionClick?: () => void;
  onUpdateTask: (
    taskId: string,
    payload: {
      status?: TaskStatus;
      proofPhotoDataUrl?: string;
      proofLink?: string;
      reminderEnabled?: boolean;
      reminderAt?: string;
      reminderChannelPush?: boolean;
      reminderChannelWhatsapp?: boolean;
      reminderTarget?: ReminderTarget;
      resetReminderSent?: boolean;
    }
  ) => Promise<void>;
  onToggleProductionItem?: (
    taskId: string,
    itemId: string | undefined,
    completed: boolean
  ) => Promise<void>;
  onReviewAcc?: (
    taskId: string,
    decision: 'approve' | 'reject',
    itemId?: string,
    note?: string
  ) => Promise<void>;
  onTriggerTaskReminder?: (taskId: string) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
}

const STATUS_BADGES: Record<
  TaskStatus,
  { label: string; badgeClass: string; barClass: string }
> = {
  selesai: {
    label: 'Selesai',
    badgeClass: 'bg-[#24724B]/15 text-[#24724B] border-[#24724B]/30',
    barClass: 'bg-[#C4D6CC]',
  },
  proses: {
    label: 'Proses',
    badgeClass: 'bg-[#9E630B]/15 text-[#9E630B] border-[#9E630B]/30',
    barClass: 'bg-[#DEC193]',
  },
  terlambat: {
    label: 'Terlambat',
    badgeClass: 'bg-[#B83B44]/15 text-[#B83B44] border-[#B83B44]/30',
    barClass: 'bg-[#F2B6C0]',
  },
};

const PRIORITY_STYLE: Record<TaskPriority, { label: string; className: string }> = {
  Low: { label: 'Rendah', className: 'text-[#6D5854] bg-[#F1ECE9] border-[#D7CEC9]' },
  Medium: { label: 'Sedang', className: 'text-[#A34257] bg-[#F2B6C0]/30 border-[#A34257]/30' },
  High: { label: 'Tinggi', className: 'text-[#B83B44] bg-[#B83B44]/10 border-[#B83B44]/30' },
};

type StatusFilterKey = 'semua' | 'proses' | 'menunggu_acc' | 'selesai' | 'terlambat';
type KanbanColKey = 'proses' | 'menunggu_acc' | 'selesai' | 'terlambat';

function isSafeHttpUrl(raw?: string): boolean {
  return typeof raw === 'string' && /^https?:\/\//i.test(raw.trim());
}

function getEffectiveItemAccStatus(item: ProductionTaskItem, task: Task): TaskAccStatus {
  if (item.accStatus) return item.accStatus;
  if (task.status === 'selesai' && item.completed) return 'approved';
  return item.completed ? 'pending' : 'none';
}

export const TaskBoard: React.FC<TaskBoardProps> = ({
  currentUser,
  tasks,
  employees = [],
  pushActiveEmployeeIds = [],
  ownerWhatsapp = '',
  canManageTasks,
  onAddTaskClick,
  onProposeProductionClick,
  onUpdateTask,
  onToggleProductionItem,
  onReviewAcc,
  onTriggerTaskReminder,
  onDeleteTask,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>('semua');
  const [isStatusMenuOpen, setIsStatusMenuOpen] = useState(false);
  const statusFilterRef = useRef<HTMLDivElement>(null);
  const [productionScope, setProductionScope] = useState<'all' | 'mine'>('all');
  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');

  useEffect(() => {
    if (!isStatusMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (statusFilterRef.current && !statusFilterRef.current.contains(e.target as Node)) {
        setIsStatusMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsStatusMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isStatusMenuOpen]);
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [busyTaskKey, setBusyTaskKey] = useState<string | null>(null);
  const [confirmCancelTaskId, setConfirmCancelTaskId] = useState<string | null>(null);
  const pageSize = 10;

  // Proof submission modal (non-production tasks only)
  const [proofTask, setProofTask] = useState<Task | null>(null);
  const [proofLinkInput, setProofLinkInput] = useState('');
  const [proofPhotoDataUrl, setProofPhotoDataUrl] = useState('');
  const [savingProof, setSavingProof] = useState(false);

  // ACC review modal (Owner / Admin only — used for per-item Revisi, ACC Semua, or legacy ACC)
  const [accReviewState, setAccReviewState] = useState<{
    task: Task;
    decision: 'approve' | 'reject';
    itemId?: string;
    itemLabel?: string;
  } | null>(null);
  const [accReviewNote, setAccReviewNote] = useState('');
  const [submittingAccReview, setSubmittingAccReview] = useState(false);

  // Reminder modal for existing task
  const [reminderTask, setReminderTask] = useState<Task | null>(null);
  const [remEnabled, setRemEnabled] = useState(true);
  const [remAt, setRemAt] = useState(() => toDatetimeLocalInputValue());
  const [remPush, setRemPush] = useState(true);
  const [remTarget, setRemTarget] = useState<ReminderTarget>('assignee');
  const [savingReminder, setSavingReminder] = useState(false);
  const [triggeringTaskId, setTriggeringTaskId] = useState<string | null>(null);

  // Lightbox for existing task proof photo
  const [inspectTaskPhoto, setInspectTaskPhoto] = useState<Task | null>(null);

  const isProductionUser = currentUser.role === 'produksi';

  const checkIsProductionTask = (task: Task): boolean => {
    if (task.taskType === 'produksi' || task.assigneeRole === 'produksi') return true;
    const emp = employees.find((e) => e.id === task.assigneeId);
    return emp?.userRole === 'produksi';
  };

  const pendingAccCount = useMemo(
    () => tasks.filter((t) => t.status !== 'selesai' && t.accStatus === 'pending').length,
    [tasks]
  );

  const myTaskCount = useMemo(
    () => tasks.filter((t) => t.assigneeId === currentUser.id).length,
    [tasks, currentUser.id]
  );

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (isProductionUser && productionScope === 'mine' && t.assigneeId !== currentUser.id) {
        return false;
      }
      const matchItems =
        Array.isArray(t.productionItems) &&
        t.productionItems.some((it) => it.productName.toLowerCase().includes(q));
      const isPendingAcc = t.status !== 'selesai' && t.accStatus === 'pending';
      const statusText = isPendingAcc
        ? 'menunggu acc'
        : t.status === 'proses'
        ? 'proses'
        : t.status === 'selesai'
        ? 'selesai'
        : t.status === 'terlambat'
        ? 'terlambat'
        : t.status;
      const matchSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.assigneeName.toLowerCase().includes(q) ||
        (t.createdBy || '').toLowerCase().includes(q) ||
        (t.deadline || '').toLowerCase().includes(q) ||
        statusText.includes(q) ||
        matchItems;
      const matchStatus =
        statusFilter === 'semua'
          ? true
          : statusFilter === 'menunggu_acc'
          ? isPendingAcc
          : t.status === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [tasks, search, statusFilter, isProductionUser, productionScope, currentUser.id]);

  const totalPages = Math.max(1, Math.ceil(filteredTasks.length / pageSize));
  const paginatedTasks = filteredTasks.slice((page - 1) * pageSize, page * pageSize);

  const getAssignerDisplay = (task: Task): string | null => {
    const raw = (task.createdBy || '').trim();
    if (!raw) return null;
    if (task.selfSubmitted) return `Pengajuan oleh ${raw}`;
    const creatorEmp = employees.find(
      (e) => e.name.trim().toLowerCase() === raw.toLowerCase()
    );
    const roleTag =
      creatorEmp?.userRole === 'owner'
        ? 'Owner'
        : creatorEmp?.userRole === 'admin'
        ? 'Admin'
        : null;
    return roleTag ? `${raw} (${roleTag})` : raw;
  };

  const openProofModal = (task: Task) => {
    if (checkIsProductionTask(task)) return;
    setActionError('');
    setProofTask(task);
    setProofLinkInput(task.proofLink || '');
    setProofPhotoDataUrl('');
  };

  const handleProofPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const compressed = await compressImageFileToDataUrl(file, 960, 0.72);
    setProofPhotoDataUrl(compressed);
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proofTask) return;
    setSavingProof(true);
    setActionError('');
    try {
      await onUpdateTask(proofTask.id, {
        status: 'selesai',
        proofLink: proofLinkInput.trim(),
        proofPhotoDataUrl: proofPhotoDataUrl || undefined,
      });
      setProofTask(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyimpan bukti tugas.');
    } finally {
      setSavingProof(false);
    }
  };

  const handleToggleDone = async (task: Task) => {
    const isProd = checkIsProductionTask(task);
    if (isProd) return;
    if (!canManageTasks && task.assigneeId !== currentUser.id) return;
    setActionError('');
    setActionSuccess('');
    setBusyTaskKey(`task:${task.id}`);
    try {
      const nextStatus: TaskStatus = task.status === 'selesai' ? 'proses' : 'selesai';
      await onUpdateTask(task.id, { status: nextStatus });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memperbarui status tugas.');
    } finally {
      setBusyTaskKey(null);
    }
  };

  const handleToggleProductionItem = async (
    task: Task,
    itemId: string | undefined,
    nextCompleted: boolean,
    itemLabel?: string
  ) => {
    if (canManageTasks || task.assigneeId !== currentUser.id || !onToggleProductionItem) return;
    setActionError('');
    setActionSuccess('');
    setBusyTaskKey(`item:${task.id}:${itemId || 'legacy'}`);
    try {
      await onToggleProductionItem(task.id, itemId, nextCompleted);
      if (nextCompleted) {
        setActionSuccess(
          `${itemLabel || task.title} dicentang selesai. Notifikasi dikirim ke Owner/Admin untuk ACC.`
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal mencentang item produk.');
    } finally {
      setBusyTaskKey(null);
    }
  };

  const handleQuickApproveItem = async (task: Task, item: ProductionTaskItem) => {
    if (!canManageTasks || !onReviewAcc) return;
    setActionError('');
    setActionSuccess('');
    setBusyTaskKey(`acc:${task.id}:${item.id}`);
    try {
      await onReviewAcc(task.id, 'approve', item.id);
      setActionSuccess(
        `${item.productName} (${item.qty} pcs) berhasil di-ACC dan tercatat di Daftar Hasil Produksi.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyetujui (ACC) item.');
    } finally {
      setBusyTaskKey(null);
    }
  };

  const handleSubmitAccReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accReviewState || !onReviewAcc) return;
    setSubmittingAccReview(true);
    setActionError('');
    setActionSuccess('');
    try {
      await onReviewAcc(
        accReviewState.task.id,
        accReviewState.decision,
        accReviewState.itemId,
        accReviewNote.trim() || undefined
      );
      if (accReviewState.decision === 'approve') {
        const hasItems =
          Array.isArray(accReviewState.task.productionItems) &&
          accReviewState.task.productionItems.length > 0;
        setActionSuccess(
          hasItems
            ? `${accReviewState.itemLabel || 'Item terpilih'} berhasil di-ACC dan tercatat di Daftar Hasil Produksi.`
            : `${accReviewState.task.title} berhasil di-ACC selesai.`
        );
      } else {
        setActionSuccess(
          `Catatan revisi untuk ${accReviewState.itemLabel || accReviewState.task.title} telah dikirim ke ${accReviewState.task.assigneeName}.`
        );
      }
      setAccReviewState(null);
      setAccReviewNote('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyimpan tinjauan ACC.');
    } finally {
      setSubmittingAccReview(false);
    }
  };

  const openReminderModal = (task: Task) => {
    setReminderTask(task);
    setRemEnabled(task.reminderEnabled ?? true);
    setRemAt(toDatetimeLocalInputValue(task.reminderAt));
    setRemPush(task.reminderChannelPush ?? true);
    setRemTarget(task.reminderTarget || 'assignee');
  };

  const handleSaveReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reminderTask) return;
    setSavingReminder(true);
    setActionError('');
    try {
      await onUpdateTask(reminderTask.id, {
        reminderEnabled: remEnabled,
        reminderAt: remEnabled && remAt ? new Date(remAt).toISOString() : undefined,
        reminderChannelPush: remPush,
        reminderChannelWhatsapp: false,
        reminderTarget: remTarget,
        resetReminderSent: true,
      });
      setReminderTask(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyimpan pengingat.');
    } finally {
      setSavingReminder(false);
    }
  };

  const handleTriggerNow = async (taskId: string) => {
    if (!onTriggerTaskReminder) return;
    setTriggeringTaskId(taskId);
    try {
      await onTriggerTaskReminder(taskId);
    } finally {
      setTriggeringTaskId(null);
    }
  };

  const renderStatusBadge = (task: Task) => {
    const badge = STATUS_BADGES[task.status];
    if (task.status !== 'selesai' && task.accStatus === 'pending') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-semibold bg-[#A34257]/15 text-[#A34257] border-[#A34257]/40 whitespace-nowrap">
          <Clock className="w-3 h-3" />
          <span>Menunggu ACC</span>
        </span>
      );
    }
    return (
      <div className="inline-flex flex-col items-start gap-0.5">
        <span
          className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap ${badge.badgeClass}`}
        >
          {badge.label}
        </span>
        {task.status !== 'selesai' && task.accStatus === 'rejected' && (
          <span className="text-[10px] font-semibold text-[#B83B44]">Perlu Revisi ACC</span>
        )}
      </div>
    );
  };

  const renderProductionItemsList = (task: Task) => {
    const items = task.productionItems;
    if (!Array.isArray(items) || items.length === 0) return null;
    const isOwn = task.assigneeId === currentUser.id;
    const canEmployeeTick = isOwn && !canManageTasks && Boolean(onToggleProductionItem);
    const doneCount = items.filter((it) => it.completed).length;
    const approvedCount = items.filter(
      (it) => getEffectiveItemAccStatus(it, task) === 'approved'
    ).length;
    const totalPcs = items.reduce((s, it) => s + (Number(it.qty) || 0), 0);

    return (
      <div className="mt-2 space-y-1.5 rounded-xl bg-[#F1ECE9]/80 border border-[#D7CEC9] p-2.5">
        <ul className="space-y-1.5">
          {items.map((item) => {
            const effAcc = getEffectiveItemAccStatus(item, task);
            const isApproved = effAcc === 'approved';
            const isPending = item.completed && effAcc === 'pending';
            const isRejected = effAcc === 'rejected';
            const isBusy =
              busyTaskKey === `item:${task.id}:${item.id}` ||
              busyTaskKey === `acc:${task.id}:${item.id}`;
            const itemLabel = `${item.productName} (${item.qty} pcs)`;

            return (
              <li
                key={item.id}
                className="space-y-1 border-b border-[#D7CEC9]/60 last:border-b-0 pb-1.5 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  {canEmployeeTick && !isApproved ? (
                    <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(item.completed)}
                        disabled={isBusy}
                        onChange={(e) =>
                          void handleToggleProductionItem(
                            task,
                            item.id,
                            e.target.checked,
                            itemLabel
                          )
                        }
                        className="w-3.5 h-3.5 accent-[#24724B] cursor-pointer shrink-0 disabled:opacity-50"
                        aria-label={`Centang selesai ${itemLabel}`}
                      />
                      <span
                        className={`truncate ${
                          item.completed
                            ? 'text-[#A34257] font-semibold'
                            : 'text-[#4D2F2D] font-medium'
                        }`}
                      >
                        {item.productName}
                      </span>
                      <span className="font-bold text-[#A34257] shrink-0 tabular-nums">
                        {item.qty} pcs
                      </span>
                    </label>
                  ) : (
                    <span className="flex items-center gap-1.5 min-w-0 flex-1">
                      {isApproved ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#24724B] shrink-0" />
                      ) : isPending ? (
                        <CheckSquare className="w-3.5 h-3.5 text-[#A34257] shrink-0" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-[#6D5854]/60 shrink-0" />
                      )}
                      <span
                        className={`truncate ${
                          isApproved
                            ? 'line-through text-[#6D5854]'
                            : isPending
                            ? 'text-[#A34257] font-semibold'
                            : 'text-[#4D2F2D] font-medium'
                        }`}
                      >
                        {item.productName}
                      </span>
                      <span className="font-bold text-[#A34257] shrink-0 tabular-nums">
                        {item.qty} pcs
                      </span>
                    </span>
                  )}

                  <div className="flex items-center gap-1 shrink-0">
                    {canManageTasks ? (
                      isPending && onReviewAcc ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleQuickApproveItem(task, item)}
                            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#24724B] hover:opacity-90 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                            title={`ACC ${itemLabel}`}
                          >
                            <Check className="w-3 h-3" />
                            <span>{isBusy ? '...' : 'ACC'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setActionError('');
                              setActionSuccess('');
                              setAccReviewNote('');
                              setAccReviewState({
                                task,
                                decision: 'reject',
                                itemId: item.id,
                                itemLabel,
                              });
                            }}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FAF7F5] border border-[#B83B44]/40 text-[#B83B44] hover:bg-[#B83B44]/10 text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                            title={`Minta revisi ${itemLabel}`}
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Revisi</span>
                          </button>
                        </>
                      ) : isApproved ? (
                        <span className="px-1.5 py-0.5 rounded bg-[#24724B]/12 text-[#24724B] text-[10px] font-semibold">
                          Di-ACC
                        </span>
                      ) : isRejected ? (
                        <span className="text-[10px] font-semibold text-[#B83B44]">
                          Menunggu revisi
                        </span>
                      ) : (
                        <span className="text-[10px] text-[#6D5854]">Belum selesai</span>
                      )
                    ) : isApproved ? (
                      <span className="px-1.5 py-0.5 rounded bg-[#24724B]/12 text-[#24724B] text-[10px] font-semibold">
                        Di-ACC
                      </span>
                    ) : isPending ? (
                      <span className="px-1.5 py-0.5 rounded bg-[#A34257]/12 text-[#A34257] text-[10px] font-semibold">
                        Menunggu ACC
                      </span>
                    ) : isRejected ? (
                      <span className="px-1.5 py-0.5 rounded bg-[#B83B44]/12 text-[#B83B44] text-[10px] font-semibold">
                        Revisi
                      </span>
                    ) : null}
                  </div>
                </div>

                {isRejected && item.accReviewNote && (canManageTasks || isOwn) && (
                  <p className="text-[10px] text-[#B83B44] bg-[#B83B44]/10 rounded-md px-2 py-0.5 ml-5">
                    <strong>Revisi:</strong> {item.accReviewNote}
                  </p>
                )}
                {(item.completedAt || item.accReviewedAt) && (
                  <p className="text-[10px] text-[#6D5854] ml-5 tabular-nums">
                    {item.completedAt ? `Dicek: ${formatDateTimeIndo(item.completedAt)}` : ''}
                    {item.completedAt && item.accReviewedAt ? ' · ' : ''}
                    {item.accReviewedAt
                      ? `${isApproved ? 'ACC' : isRejected ? 'Revisi' : 'Dicek'}: ${formatDateTimeIndo(
                          item.accReviewedAt
                        )}`
                      : ''}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between pt-1 border-t border-[#D7CEC9]/80 text-[10px] text-[#6D5854]">
          <span>
            {doneCount}/{items.length} dicentang · {approvedCount}/{items.length} di-ACC
          </span>
          <span className="font-semibold text-[#4D2F2D] tabular-nums">{totalPcs} pcs</span>
        </div>
      </div>
    );
  };

  const renderTaskCheckboxCell = (task: Task) => {
    const isProd = checkIsProductionTask(task);
    const isOwn = task.assigneeId === currentUser.id;

    if (isProd) {
      const items = Array.isArray(task.productionItems) ? task.productionItems : [];
      if (items.length > 0) {
        const approvedCount = items.filter(
          (it) => getEffectiveItemAccStatus(it, task) === 'approved'
        ).length;
        const pendingCount = items.filter(
          (it) => it.completed && getEffectiveItemAccStatus(it, task) === 'pending'
        ).length;
        return (
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-md border text-[10px] font-bold tabular-nums whitespace-nowrap ${
              approvedCount === items.length
                ? 'bg-[#24724B]/12 border-[#24724B]/30 text-[#24724B]'
                : pendingCount > 0
                ? 'bg-[#A34257]/12 border-[#A34257]/35 text-[#A34257]'
                : 'bg-[#F1ECE9] border-[#D7CEC9] text-[#6D5854]'
            }`}
            title={`${approvedCount} dari ${items.length} produk sudah di-ACC`}
          >
            {approvedCount === items.length ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : pendingCount > 0 ? (
              <Clock className="w-3 h-3" />
            ) : (
              <Package className="w-3 h-3" />
            )}
            <span>
              {approvedCount}/{items.length}
            </span>
          </span>
        );
      }

      // Legacy production task without product items
      if (isOwn && !canManageTasks && task.status !== 'selesai' && onToggleProductionItem) {
        const isPending = task.accStatus === 'pending';
        return (
          <input
            type="checkbox"
            checked={isPending}
            disabled={busyTaskKey === `item:${task.id}:legacy`}
            onChange={(e) => void handleToggleProductionItem(task, undefined, e.target.checked)}
            className="w-4 h-4 accent-[#24724B] cursor-pointer disabled:opacity-50"
            aria-label={`Centang selesai ${task.title}`}
          />
        );
      }

      return (
        <span
          className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#F1ECE9] border border-[#D7CEC9] text-[#6D5854]"
          title={
            task.status === 'selesai'
              ? 'Sudah di-ACC selesai'
              : task.accStatus === 'pending'
              ? 'Menunggu ACC Owner/Admin'
              : 'Dicentang oleh karyawan penerima'
          }
        >
          {task.status === 'selesai' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#24724B]" />
          ) : task.accStatus === 'pending' ? (
            <Clock className="w-3.5 h-3.5 text-[#A34257]" />
          ) : (
            <Square className="w-3 h-3 text-[#6D5854]/60" />
          )}
        </span>
      );
    }

    const canToggle = canManageTasks || isOwn;
    if (!canToggle) {
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#F1ECE9] border border-[#D7CEC9] text-[#6D5854]">
          {task.status === 'selesai' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#24724B]" />
          ) : (
            <Square className="w-3 h-3 text-[#6D5854]/60" />
          )}
        </span>
      );
    }

    return (
      <input
        type="checkbox"
        checked={task.status === 'selesai'}
        disabled={busyTaskKey === `task:${task.id}`}
        onChange={() => void handleToggleDone(task)}
        className="w-4 h-4 accent-[#24724B] cursor-pointer disabled:opacity-50"
        aria-label={`Tandai ${task.title} selesai`}
      />
    );
  };

  const renderProofOrAccControls = (task: Task, compact = false) => {
    const isProd = checkIsProductionTask(task);
    const isOwn = task.assigneeId === currentUser.id;

    if (isProd) {
      const items = Array.isArray(task.productionItems) ? task.productionItems : [];
      const pendingCount =
        items.length > 0
          ? items.filter((it) => it.completed && getEffectiveItemAccStatus(it, task) === 'pending')
              .length
          : task.accStatus === 'pending'
          ? 1
          : 0;

      if (canManageTasks) {
        if (task.status === 'selesai') {
          return (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#24724B]/10 border border-[#24724B]/30 text-[11px] font-semibold text-[#24724B] whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Semua Di-ACC</span>
            </span>
          );
        }
        if (pendingCount > 0 && onReviewAcc) {
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActionError('');
                  setActionSuccess('');
                  setAccReviewNote('');
                  setAccReviewState({ task, decision: 'approve' });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#24724B] hover:opacity-90 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{items.length > 0 ? `ACC Semua (${pendingCount})` : 'ACC Selesai'}</span>
              </button>
              {items.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActionError('');
                    setActionSuccess('');
                    setAccReviewNote('');
                    setAccReviewState({ task, decision: 'reject' });
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#B83B44]/40 text-[#B83B44] hover:bg-[#B83B44]/10 text-[11px] font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Revisi</span>
                </button>
              )}
            </div>
          );
        }
        return (
          <span className="text-[11px] text-[#6D5854]">
            {task.accStatus === 'rejected'
              ? 'Menunggu revisi karyawan'
              : 'Menunggu karyawan mencentang'}
          </span>
        );
      }

      if (isOwn) {
        const hasApproved =
          task.status === 'selesai' ||
          task.accStatus === 'approved' ||
          items.some((it) => getEffectiveItemAccStatus(it, task) === 'approved');
        const canCancelOwnProposal = Boolean(task.selfSubmitted) && !hasApproved;
        const cancelControl = canCancelOwnProposal ? (
          confirmCancelTaskId === task.id ? (
            <div className="inline-flex items-center gap-1 mt-1">
              <button
                type="button"
                disabled={busyTaskKey === `cancel:${task.id}`}
                onClick={async () => {
                  setBusyTaskKey(`cancel:${task.id}`);
                  try {
                    await onDeleteTask(task.id);
                    setConfirmCancelTaskId(null);
                  } finally {
                    setBusyTaskKey(null);
                  }
                }}
                className="px-2 py-0.5 text-[10px] font-semibold rounded-md bg-[#B83B44] text-white cursor-pointer disabled:opacity-50"
              >
                Batalkan
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancelTaskId(null)}
                className="px-1.5 py-0.5 text-[10px] rounded-md bg-[#FAF7F5] border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer"
              >
                Tidak
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmCancelTaskId(task.id)}
              className="mt-1 text-[10px] font-medium text-[#6D5854] hover:text-[#B83B44] hover:underline cursor-pointer self-start"
            >
              Batalkan pengajuan
            </button>
          )
        ) : null;

        if (task.status === 'selesai') {
          return (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#24724B]/10 border border-[#24724B]/30 text-[11px] font-semibold text-[#24724B] whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Semua Di-ACC</span>
            </span>
          );
        }
        if (pendingCount > 0) {
          return (
            <div className="flex flex-col items-start">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#A34257]/10 border border-[#A34257]/35 text-[11px] font-semibold text-[#A34257] whitespace-nowrap">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  {items.length > 0 ? `${pendingCount} item menunggu ACC` : 'Menunggu ACC'}
                </span>
              </span>
              {cancelControl}
            </div>
          );
        }
        return (
          <div className="flex flex-col items-start">
            <span className="text-[11px] text-[#6D5854]">
              {items.length > 0 ? 'Centang list produk saat selesai' : 'Centang tugas saat selesai'}
            </span>
            {cancelControl}
          </div>
        );
      }

      return (
        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] text-[10px] font-medium text-[#6D5854] whitespace-nowrap">
          <Eye className="w-3 h-3" />
          <span>Hanya Lihat</span>
        </span>
      );
    }

    // Non-production task (existing photo/link proof behavior)
    return (
      <div className="flex flex-wrap items-center gap-2">
        {!compact && task.proofPhotoUrl && (
          <button
            type="button"
            onClick={() => setInspectTaskPhoto(task)}
            className="inline-flex items-center gap-1 text-[#A34257] hover:underline cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Foto</span>
          </button>
        )}
        {!compact && isSafeHttpUrl(task.proofLink) && (
          <a
            href={task.proofLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#24724B] hover:underline"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Dokumen</span>
          </a>
        )}
        {(canManageTasks || isOwn) && (
          <button
            type="button"
            onClick={() => openProofModal(task)}
            className={
              compact
                ? 'text-[11px] text-[#A34257] hover:underline cursor-pointer'
                : 'px-2.5 py-1 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] hover:border-[#A34257]/50 text-[11px] text-[#4D2F2D] cursor-pointer'
            }
          >
            {task.proofPhotoUrl || task.proofLink
              ? compact
                ? 'Lihat / Ubah Bukti'
                : 'Ubah Bukti'
              : compact
              ? '+ Bukti Kerja'
              : '+ Lampirkan Bukti'}
          </button>
        )}
      </div>
    );
  };

  const kanbanColumns: Array<{ key: KanbanColKey; label: string; badgeClass: string }> = [
    { key: 'proses', label: 'Proses', badgeClass: STATUS_BADGES.proses.badgeClass },
    {
      key: 'menunggu_acc',
      label: 'Menunggu ACC',
      badgeClass: 'bg-[#A34257]/15 text-[#A34257] border-[#A34257]/40',
    },
    { key: 'selesai', label: 'Selesai', badgeClass: STATUS_BADGES.selesai.badgeClass },
    { key: 'terlambat', label: 'Terlambat', badgeClass: STATUS_BADGES.terlambat.badgeClass },
  ];

  return (
    <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[#4D2F2D]">
            Daftar Tugas (To-Do) Karyawan ({filteredTasks.length})
          </h2>
          <p className="text-xs text-[#6D5854]">
            {isProductionUser
              ? 'Centang satu per satu produk pada tugas Anda saat selesai (tanpa unggah foto). Owner/Admin otomatis mendapat notifikasi untuk klik ACC. Tugas rekan hanya bisa dilihat.'
              : canManageTasks
              ? 'Saat karyawan produksi mencentang produk selesai, Anda akan mendapat notifikasi. Klik ACC untuk menyetujui dan mencatat otomatis ke Daftar Hasil Produksi.'
              : 'Centang tugas selesai dan lampirkan foto bukti kerja atau tautan dokumen hasil.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] p-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                viewMode === 'list' ? 'bg-[#F2B6C0] text-[#3B2321] font-semibold' : 'text-[#6D5854]'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span>Daftar</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                viewMode === 'kanban'
                  ? 'bg-[#F2B6C0] text-[#3B2321] font-semibold'
                  : 'text-[#6D5854]'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
          </div>

          {canManageTasks && (
            <button
              type="button"
              onClick={onAddTaskClick}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Beri Tugas Baru</span>
            </button>
          )}
          {!canManageTasks && onProposeProductionClick && (
            <button
              type="button"
              onClick={onProposeProductionClick}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Ajukan Produksi</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44] flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="p-1 hover:bg-[#B83B44]/10 rounded cursor-pointer"
            aria-label="Tutup pesan"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3 rounded-xl bg-[#24724B]/10 border border-[#24724B]/35 text-xs text-[#24724B] flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{actionSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionSuccess('')}
            className="p-1 hover:bg-[#24724B]/10 rounded cursor-pointer"
            aria-label="Tutup pesan"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {isProductionUser && (
        <div className="inline-flex rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] p-1">
          <button
            type="button"
            onClick={() => {
              setProductionScope('all');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              productionScope === 'all'
                ? 'bg-[#FAF7F5] text-[#A34257] border border-[#D7CEC9]'
                : 'text-[#6D5854]'
            }`}
          >
            Semua Tugas Produksi ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setProductionScope('mine');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              productionScope === 'mine'
                ? 'bg-[#FAF7F5] text-[#A34257] border border-[#D7CEC9]'
                : 'text-[#6D5854]'
            }`}
          >
            Tugas Saya ({myTaskCount})
          </button>
        </div>
      )}

      {/* Single Unified Search Bar with Inline Status Filter Icon */}
      <div className="flex items-center gap-1.5 bg-[#F1ECE9] border border-[#D7CEC9] focus-within:border-[#A34257] focus-within:bg-[#FAF7F5] rounded-xl pl-3 pr-1.5 py-1.5 transition-colors">
        <Search className="w-4 h-4 text-[#6D5854] shrink-0 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Cari judul tugas, produk, karyawan, atau status..."
          aria-label="Cari judul tugas, produk, karyawan, atau status"
          className="flex-1 min-w-0 bg-transparent py-1 text-xs sm:text-sm text-[#4D2F2D] placeholder:text-[#9A8783] outline-none"
        />

        {search && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setPage(1);
            }}
            aria-label="Hapus pencarian"
            title="Hapus pencarian"
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#E8E0DC] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {statusFilter !== 'semua' && (
          <span className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-lg bg-[#A34257]/12 border border-[#A34257]/30 text-[#A34257] text-[11px] font-semibold whitespace-nowrap shrink-0">
            <span>
              {statusFilter === 'proses'
                ? 'Proses'
                : statusFilter === 'menunggu_acc'
                ? 'Menunggu ACC'
                : statusFilter === 'selesai'
                ? 'Selesai'
                : 'Terlambat'}
            </span>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('semua');
                setPage(1);
              }}
              aria-label="Hapus filter status"
              title="Hapus filter status"
              className="p-0.5 rounded hover:bg-[#A34257]/20 transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        )}

        <div ref={statusFilterRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setIsStatusMenuOpen((prev) => !prev)}
            aria-haspopup="listbox"
            aria-expanded={isStatusMenuOpen}
            aria-label="Filter status tugas"
            title="Filter status tugas"
            className={`relative w-8 h-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              statusFilter !== 'semua'
                ? 'bg-[#A34257] text-white border-[#A34257]'
                : 'bg-[#FAF7F5] text-[#6D5854] hover:text-[#4D2F2D] border-[#D7CEC9] hover:border-[#A34257]/50'
            }`}
          >
            <Filter className="w-4 h-4" />
            {pendingAccCount > 0 && statusFilter !== 'menunggu_acc' && (
              <span
                title={`${pendingAccCount} tugas menunggu ACC`}
                className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#B83B44] text-white text-[9px] font-bold tabular-nums flex items-center justify-center leading-none"
              >
                {pendingAccCount}
              </span>
            )}
          </button>

          {isStatusMenuOpen && (
            <div
              role="listbox"
              aria-label="Filter status tugas"
              className="absolute right-0 top-full mt-2 w-52 bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl shadow-2xl p-1.5 z-30 space-y-1"
            >
              {(['semua', 'proses', 'menunggu_acc', 'selesai', 'terlambat'] as const).map((st) => {
                const active = statusFilter === st;
                const label =
                  st === 'semua'
                    ? 'Semua'
                    : st === 'proses'
                    ? 'Proses'
                    : st === 'menunggu_acc'
                    ? 'Menunggu ACC'
                    : st === 'selesai'
                    ? 'Selesai'
                    : 'Terlambat';
                return (
                  <button
                    key={st}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      setStatusFilter(st);
                      setPage(1);
                      setIsStatusMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg transition-colors cursor-pointer text-left ${
                      active
                        ? 'bg-[#F2B6C0]/30 text-[#A34257] font-semibold'
                        : 'text-[#3B2321] hover:bg-[#F1ECE9]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span>{label}</span>
                      {st === 'menunggu_acc' && pendingAccCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-[#A34257] text-white text-[10px] font-bold tabular-nums leading-none">
                          {pendingAccCount}
                        </span>
                      )}
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-[#A34257] shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {viewMode === 'list' ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                  <th className="py-2.5 px-3">Selesai</th>
                  <th className="py-2.5 px-3">Tugas &amp; Produk</th>
                  <th className="py-2.5 px-3">Penerima</th>
                  <th className="py-2.5 px-3">Prioritas</th>
                  <th className="py-2.5 px-3">Tenggat</th>
                  <th className="py-2.5 px-3">Pengingat HP</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Bukti / ACC</th>
                  {canManageTasks && <th className="py-2.5 px-3">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D7CEC9]">
                {paginatedTasks.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canManageTasks ? 9 : 8}
                      className="py-8 text-center text-[#6D5854]"
                    >
                      Tidak ada tugas yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  paginatedTasks.map((task) => {
                    const prio = PRIORITY_STYLE[task.priority];
                    const isProd = checkIsProductionTask(task);
                    const isOwn = task.assigneeId === currentUser.id;
                    const isPeerReadOnly = !canManageTasks && !isOwn;
                    return (
                      <tr
                        key={task.id}
                        className={`align-top hover:bg-[#F1ECE9]/60 ${
                          isOwn && isProductionUser ? 'bg-[#F2B6C0]/10' : ''
                        }`}
                      >
                        <td className="py-3 px-3 pt-3.5">{renderTaskCheckboxCell(task)}</td>
                        <td className="py-3 px-3 min-w-[230px] max-w-sm">
                          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                            {isProd && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#A34257]/12 text-[#A34257] text-[10px] font-semibold">
                                <Package className="w-2.5 h-2.5" />
                                <span>Produksi</span>
                              </span>
                            )}
                            {task.selfSubmitted && (
                              <span className="px-1.5 py-0.5 rounded bg-[#9E630B]/12 text-[#9E630B] border border-[#9E630B]/30 text-[10px] font-semibold">
                                Pengajuan
                              </span>
                            )}
                            {isProductionUser && isOwn && (
                              <span className="px-1.5 py-0.5 rounded bg-[#24724B]/12 text-[#24724B] text-[10px] font-semibold">
                                Tugas Anda
                              </span>
                            )}
                            {isPeerReadOnly && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F1ECE9] border border-[#D7CEC9] text-[#6D5854] text-[10px] font-medium">
                                <Eye className="w-2.5 h-2.5" />
                                <span>Hanya Lihat</span>
                              </span>
                            )}
                          </div>
                          <p
                            className={`font-semibold ${
                              task.status === 'selesai'
                                ? 'line-through text-[#6D5854]'
                                : 'text-[#4D2F2D]'
                            }`}
                          >
                            {task.title}
                          </p>
                          {renderProductionItemsList(task)}
                          {task.description && (
                            <p className="text-[11px] text-[#6D5854] mt-1">{task.description}</p>
                          )}
                          {(getAssignerDisplay(task) || task.createdAt) && (
                            <p className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[#6D5854] mt-1.5 bg-[#F1ECE9] border border-[#D7CEC9] rounded-md px-1.5 py-0.5 tabular-nums">
                              <UserCheck className="w-3 h-3 text-[#A34257] shrink-0" />
                              {getAssignerDisplay(task) && (
                                <span>
                                  {task.selfSubmitted ? '' : 'Diberikan oleh '}
                                  <strong className="text-[#4D2F2D]">
                                    {getAssignerDisplay(task)}
                                  </strong>
                                </span>
                              )}
                              {task.createdAt && (
                                <span className="text-[#6D5854]">
                                  {getAssignerDisplay(task) ? '· ' : 'Dibuat '}
                                  {formatDateTimeIndo(task.createdAt)}
                                </span>
                              )}
                            </p>
                          )}
                          {task.accRequestNote && (canManageTasks || isOwn) && (
                            <p className="text-[10px] text-[#A34257] bg-[#F2B6C0]/20 border border-[#A34257]/25 rounded-lg px-2 py-1 mt-1.5">
                              <strong>Catatan ACC:</strong> {task.accRequestNote}
                            </p>
                          )}
                          {task.accStatus === 'rejected' &&
                            task.accReviewNote &&
                            (!task.productionItems || task.productionItems.length === 0) &&
                            (canManageTasks || isOwn) && (
                              <p className="text-[10px] text-[#B83B44] bg-[#B83B44]/10 border border-[#B83B44]/25 rounded-lg px-2 py-1 mt-1.5">
                                <strong>Revisi ({task.accReviewedBy || 'Admin'}):</strong>{' '}
                                {task.accReviewNote}
                              </p>
                            )}
                          {task.accStatus === 'approved' && task.accReviewedBy && (
                            <p className="text-[10px] text-[#24724B] mt-1 tabular-nums">
                              Di-ACC oleh {task.accReviewedBy}
                              {task.accReviewedAt ? ` · ${formatDateTimeIndo(task.accReviewedAt)}` : ''}
                            </p>
                          )}
                          {(task.accRequestedAt ||
                            (task.accStatus === 'rejected' && task.accReviewedAt) ||
                            (task.status === 'selesai' && task.completedAt)) && (
                            <p className="text-[10px] text-[#6D5854] mt-1 tabular-nums">
                              {task.accRequestedAt
                                ? `Minta ACC: ${formatDateTimeIndo(task.accRequestedAt)}`
                                : ''}
                              {task.accRequestedAt &&
                              ((task.accStatus === 'rejected' && task.accReviewedAt) ||
                                (task.status === 'selesai' && task.completedAt))
                                ? ' · '
                                : ''}
                              {task.accStatus === 'rejected' && task.accReviewedAt
                                ? `Revisi: ${formatDateTimeIndo(task.accReviewedAt)}`
                                : task.status === 'selesai' && task.completedAt
                                ? `Selesai: ${formatDateTimeIndo(task.completedAt)}`
                                : ''}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <img
                              src={task.assigneeAvatar}
                              alt={task.assigneeName}
                              className="w-7 h-7 rounded-full object-cover border border-[#A34257]/50 shrink-0"
                            />
                            <div>
                              <span className="text-[#4D2F2D] font-medium block">
                                {task.assigneeName}
                              </span>
                              {canManageTasks &&
                                (() => {
                                  const assigneeEmp = employees.find(
                                    (e) => e.id === task.assigneeId
                                  );
                                  if (assigneeEmp?.notificationsEnabled === false) {
                                    return (
                                      <span className="text-[10px] font-semibold text-[#B83B44]">
                                        Notif Dimatikan
                                      </span>
                                    );
                                  }
                                  return (
                                    <span
                                      className={`text-[10px] font-medium ${
                                        pushActiveEmployeeIds.includes(task.assigneeId)
                                          ? 'text-[#24724B]'
                                          : 'text-[#6D5854]'
                                      }`}
                                    >
                                      {pushActiveEmployeeIds.includes(task.assigneeId)
                                        ? 'Push HP Aktif'
                                        : 'Push HP Belum Aktif'}
                                    </span>
                                  );
                                })()}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${prio.className}`}
                          >
                            <Flag className="w-3 h-3" />
                            <span>{prio.label}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 text-[#6D5854] whitespace-nowrap">
                          {task.deadline}
                        </td>
                        <td className="py-3 px-3">
                          <div className="space-y-1">
                            {task.reminderEnabled && task.reminderAt ? (
                              <p className="text-[11px] font-medium text-[#A34257] flex items-center gap-1">
                                <BellRing className="w-3 h-3 shrink-0" />
                                <span>{formatReminderLocalDatetime(task.reminderAt)}</span>
                              </p>
                            ) : (
                              <p className="text-[11px] text-[#6D5854]">Belum dijadwalkan</p>
                            )}
                            {!isPeerReadOnly && canManageTasks && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openReminderModal(task)}
                                  className="px-2 py-0.5 rounded-md bg-[#F1ECE9] border border-[#D7CEC9] hover:border-[#A34257] text-[10px] font-semibold text-[#4D2F2D] cursor-pointer"
                                >
                                  {task.reminderEnabled ? 'Ubah Jadwal' : '+ Pengingat'}
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3">{renderStatusBadge(task)}</td>
                        <td className="py-3 px-3">{renderProofOrAccControls(task)}</td>
                        {canManageTasks && (
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1">
                              {onTriggerTaskReminder && (
                                <button
                                  type="button"
                                  disabled={triggeringTaskId === task.id}
                                  onClick={() => void handleTriggerNow(task.id)}
                                  className="p-1.5 text-[#A34257] hover:bg-[#F2B6C0]/30 rounded-lg cursor-pointer disabled:opacity-40"
                                  title="Kirim notifikasi pengingat HP sekarang"
                                >
                                  <Bell className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void onDeleteTask(task.id)}
                                className="p-1.5 text-[#6D5854] hover:text-[#B83B44] cursor-pointer"
                                title="Hapus tugas"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-[#6D5854]">
              <span>
                Halaman {page} dari {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={page === totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {kanbanColumns.map((col) => {
            const colTasks = filteredTasks.filter((t) => {
              const isPendingAcc = t.status !== 'selesai' && t.accStatus === 'pending';
              if (col.key === 'menunggu_acc') return isPendingAcc;
              if (col.key === 'proses') return t.status === 'proses' && !isPendingAcc;
              if (col.key === 'terlambat') return t.status === 'terlambat' && !isPendingAcc;
              return t.status === 'selesai';
            });
            return (
              <div
                key={col.key}
                className="bg-[#F1ECE9] border border-[#D7CEC9] rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-[#D7CEC9]">
                  <span
                    className={`px-2.5 py-1 rounded-md border text-xs font-bold ${col.badgeClass}`}
                  >
                    {col.label}
                  </span>
                  <span className="text-xs text-[#6D5854]">{colTasks.length} tugas</span>
                </div>

                <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
                  {colTasks.map((task) => {
                    const isProd = checkIsProductionTask(task);
                    const isOwn = task.assigneeId === currentUser.id;
                    const canChangeStatus = !isProd && (canManageTasks || isOwn);
                    return (
                      <div
                        key={task.id}
                        className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {(isProd || task.selfSubmitted) && (
                              <div className="flex flex-wrap items-center gap-1 mb-1">
                                {isProd && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#A34257]/12 text-[#A34257] text-[10px] font-semibold">
                                    <Package className="w-2.5 h-2.5" />
                                    <span>Produksi</span>
                                  </span>
                                )}
                                {task.selfSubmitted && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#9E630B]/12 text-[#9E630B] border border-[#9E630B]/30 text-[10px] font-semibold">
                                    Pengajuan
                                  </span>
                                )}
                              </div>
                            )}
                            <p className="text-xs font-bold text-[#4D2F2D]">{task.title}</p>
                          </div>
                          {renderTaskCheckboxCell(task)}
                        </div>
                        {renderProductionItemsList(task)}
                        {task.accRequestNote && (canManageTasks || isOwn) && (
                          <p className="text-[10px] text-[#A34257] bg-[#F2B6C0]/20 rounded-lg px-2 py-1">
                            Catatan ACC: {task.accRequestNote}
                          </p>
                        )}
                        <div className="flex items-center justify-between text-[11px] text-[#6D5854]">
                          <span className="truncate font-medium">{task.assigneeName}</span>
                          <span className="flex items-center gap-1 shrink-0">
                            <Clock className="w-3 h-3" />
                            {task.deadline}
                          </span>
                        </div>
                        {(getAssignerDisplay(task) || task.createdAt) && (
                          <p className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[#6D5854] bg-[#FAF7F5] border border-[#D7CEC9] rounded-md px-1.5 py-0.5 w-fit max-w-full tabular-nums">
                            <UserCheck className="w-3 h-3 text-[#A34257] shrink-0" />
                            {getAssignerDisplay(task) && (
                              <span className="truncate">
                                {task.selfSubmitted ? '' : 'Diberikan oleh '}
                                <strong className="text-[#4D2F2D]">
                                  {getAssignerDisplay(task)}
                                </strong>
                              </span>
                            )}
                            {task.createdAt && (
                              <span className="text-[#6D5854] shrink-0">
                                {getAssignerDisplay(task) ? '· ' : 'Dibuat '}
                                {formatDateTimeIndo(task.createdAt)}
                              </span>
                            )}
                          </p>
                        )}
                        {(task.accRequestedAt ||
                          task.accReviewedAt ||
                          (task.status === 'selesai' && task.completedAt)) && (
                          <p className="text-[10px] text-[#6D5854] tabular-nums">
                            {task.accRequestedAt
                              ? `Minta ACC: ${formatDateTimeIndo(task.accRequestedAt)}`
                              : ''}
                            {task.accRequestedAt &&
                            (task.accReviewedAt || (task.status === 'selesai' && task.completedAt))
                              ? ' · '
                              : ''}
                            {task.accReviewedAt
                              ? `${task.accStatus === 'rejected' ? 'Revisi' : 'Di-ACC'}: ${formatDateTimeIndo(
                                  task.accReviewedAt
                                )}`
                              : task.status === 'selesai' && task.completedAt
                              ? `Selesai: ${formatDateTimeIndo(task.completedAt)}`
                              : ''}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {renderProofOrAccControls(task, true)}
                          {canChangeStatus && (
                            <select
                              value={task.status}
                              onChange={(e) =>
                                void onUpdateTask(task.id, {
                                  status: e.target.value as TaskStatus,
                                }).catch((err) =>
                                  setActionError(
                                    err instanceof Error ? err.message : 'Gagal mengubah status.'
                                  )
                                )
                              }
                              className="px-2 py-1 text-[11px] bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                            >
                              <option value="proses">Proses</option>
                              <option value="selesai">Selesai</option>
                              <option value="terlambat">Terlambat</option>
                            </select>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {colTasks.length === 0 && (
                    <p className="text-[11px] text-[#6D5854] text-center py-4 italic">Kosong</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ACC Review Modal (Owner / Admin — Revisi item, ACC Semua, or legacy task ACC) */}
      {accReviewState &&
        (() => {
          const allItems = Array.isArray(accReviewState.task.productionItems)
            ? accReviewState.task.productionItems
            : [];
          const pendingItems = allItems.filter(
            (it) =>
              it.completed && getEffectiveItemAccStatus(it, accReviewState.task) === 'pending'
          );
          const isBatchApprove =
            accReviewState.decision === 'approve' && !accReviewState.itemId && allItems.length > 0;

          return (
            <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4">
              <form
                onSubmit={(e) => void handleSubmitAccReview(e)}
                className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[#4D2F2D]">
                      {accReviewState.decision === 'approve'
                        ? accReviewState.itemLabel
                          ? `ACC ${accReviewState.itemLabel}`
                          : isBatchApprove
                          ? `ACC Semua Item (${pendingItems.length})`
                          : 'ACC Tugas Produksi Selesai'
                        : accReviewState.itemLabel
                        ? `Minta Revisi: ${accReviewState.itemLabel}`
                        : 'Minta Revisi Tugas Produksi'}
                    </h3>
                    <p className="text-xs text-[#6D5854] mt-0.5">
                      {accReviewState.task.assigneeName} · {accReviewState.task.title}
                      {(getAssignerDisplay(accReviewState.task) ||
                        accReviewState.task.createdAt) && (
                        <span className="block text-[11px] mt-0.5 tabular-nums">
                          {getAssignerDisplay(accReviewState.task) && (
                            <>
                              {accReviewState.task.selfSubmitted ? '' : 'Diberikan oleh '}
                              <strong className="text-[#4D2F2D]">
                                {getAssignerDisplay(accReviewState.task)}
                              </strong>
                            </>
                          )}
                          {accReviewState.task.createdAt
                            ? `${getAssignerDisplay(accReviewState.task) ? ' · ' : 'Dibuat '}${formatDateTimeIndo(
                                accReviewState.task.createdAt
                              )}`
                            : ''}
                        </span>
                      )}
                      {accReviewState.task.accRequestedAt && (
                        <span className="block text-[11px] mt-0.5 tabular-nums">
                          Minta ACC: {formatDateTimeIndo(accReviewState.task.accRequestedAt)}
                        </span>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAccReviewState(null)}
                    className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {accReviewState.itemLabel ? (
                  <div className="rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] px-3.5 py-2.5 text-xs font-semibold text-[#4D2F2D]">
                    {accReviewState.itemLabel}
                  </div>
                ) : pendingItems.length > 0 ? (
                  <div className="rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] p-3 space-y-1.5">
                    <p className="text-[10px] font-bold uppercase text-[#6D5854]">
                      Item yang Sudah Dicentang Karyawan ({pendingItems.length})
                    </p>
                    {pendingItems.map((it) => (
                      <div
                        key={it.id}
                        className="flex items-center justify-between text-xs text-[#4D2F2D]"
                      >
                        <span>{it.productName}</span>
                        <span className="font-bold text-[#A34257] tabular-nums">{it.qty} pcs</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {accReviewState.decision === 'approve' && allItems.length > 0 && (
                  <p className="text-[11px] text-[#24724B] bg-[#24724B]/10 border border-[#24724B]/25 rounded-xl px-3 py-2">
                    Item yang di-ACC akan otomatis dicatat ke <strong>Daftar Hasil Produksi</strong>{' '}
                    dan tidak dapat dibatalkan centangnya oleh karyawan.
                  </p>
                )}

                {accReviewState.decision === 'reject' && (
                  <p className="text-[11px] text-[#6D5854] bg-[#B83B44]/8 border border-[#B83B44]/20 rounded-xl px-3 py-2">
                    Centang akan dikembalikan ke status belum selesai agar karyawan dapat
                    memperbaiki dan mencentang ulang.
                  </p>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
                    {accReviewState.decision === 'approve'
                      ? 'Catatan (Opsional)'
                      : 'Catatan Revisi untuk Karyawan (Opsional)'}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={300}
                    value={accReviewNote}
                    onChange={(e) => setAccReviewNote(e.target.value)}
                    placeholder={
                      accReviewState.decision === 'approve'
                        ? 'Contoh: Jumlah sesuai dan rapi, terima kasih.'
                        : 'Contoh: Kurang 2 pcs atau pemasangan peniti kurang rapi.'
                    }
                    className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none resize-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAccReviewState(null)}
                    className="px-4 py-2 text-xs text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={submittingAccReview}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50 ${
                      accReviewState.decision === 'approve'
                        ? 'bg-[#24724B] text-white hover:opacity-90'
                        : 'bg-[#B83B44] text-white hover:opacity-90'
                    }`}
                  >
                    {accReviewState.decision === 'approve' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {submittingAccReview
                            ? 'Menyimpan...'
                            : isBatchApprove
                            ? `ACC Semua (${pendingItems.length})`
                            : 'ACC Selesai'}
                        </span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{submittingAccReview ? 'Mengirim...' : 'Kirim Revisi'}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

      {/* Proof Photo & Link Attachment Modal (Non-production tasks only) */}
      {proofTask && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSubmitProof(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#4D2F2D]">Lampirkan Bukti Tugas</h3>
                <p className="text-xs text-[#6D5854]">{proofTask.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setProofTask(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-[#6D5854] mb-1.5">
                Foto Bukti Kerja (Dikompres Otomatis)
              </label>
              <label className="flex items-center justify-center gap-2 p-4 rounded-xl border border-dashed border-[#D7CEC9] hover:border-[#A34257] bg-[#F1ECE9] text-xs text-[#4D2F2D] cursor-pointer">
                <Camera className="w-4 h-4 text-[#A34257]" />
                <span>
                  {proofPhotoDataUrl ? 'Ganti Foto Bukti' : 'Pilih atau Ambil Foto Bukti'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleProofPhotoSelected(e)}
                  className="hidden"
                />
              </label>
              {(proofPhotoDataUrl || proofTask.proofPhotoUrl) && (
                <img
                  src={proofPhotoDataUrl || proofTask.proofPhotoUrl}
                  alt="Pratinjau bukti"
                  className="mt-2 w-full max-h-48 object-cover rounded-xl border border-[#D7CEC9]"
                />
              )}
            </div>

            <div>
              <label className="block text-xs text-[#6D5854] mb-1.5">
                Tautan Dokumen / Google Drive (Opsional)
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="url"
                  value={proofLinkInput}
                  onChange={(e) => setProofLinkInput(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProofTask(null)}
                className="px-4 py-2 text-xs text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingProof}
                className="px-4 py-2 text-xs font-bold bg-[#C4D6CC] text-[#4D2F2D] rounded-xl cursor-pointer flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{savingProof ? 'Menyimpan...' : 'Simpan Bukti & Tandai Selesai'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inspect Proof Photo Modal */}
      {inspectTaskPhoto && inspectTaskPhoto.proofPhotoUrl && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#D7CEC9]">
              <p className="text-sm font-bold text-[#4D2F2D] truncate">{inspectTaskPhoto.title}</p>
              <button
                type="button"
                onClick={() => setInspectTaskPhoto(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <img
                src={inspectTaskPhoto.proofPhotoUrl}
                alt={inspectTaskPhoto.title}
                className="w-full max-h-80 object-cover rounded-xl border border-[#D7CEC9]"
              />
            </div>
          </div>
        </div>
      )}

      {/* Task Reminder Configuration Modal */}
      {reminderTask && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveReminder(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                  <BellRing className="w-4 h-4 text-[#A34257]" />
                  <span>Atur Pengingat Tugas</span>
                </h3>
                <p className="text-xs text-[#6D5854] mt-0.5">{reminderTask.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setReminderTask(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] cursor-pointer">
              <span className="text-xs font-semibold text-[#4D2F2D]">
                Aktifkan Pengingat Otomatis
              </span>
              <input
                type="checkbox"
                checked={remEnabled}
                onChange={(e) => setRemEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#A34257]"
              />
            </label>

            {remEnabled && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-[#6D5854] mb-1">
                    Tanggal &amp; Jam Pengingat
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={remAt}
                    onChange={(e) => setRemAt(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                  />
                </div>

                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-[#4D2F2D] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={remPush}
                      onChange={(e) => setRemPush(e.target.checked)}
                      className="accent-[#A34257]"
                    />
                    <Smartphone className="w-3.5 h-3.5 text-[#A34257]" />
                    <span>Push &amp; Pop-Up HP</span>
                  </label>
                </div>

                <div>
                  <label className="block text-xs text-[#6D5854] mb-1">
                    Penerima Pengingat (Push HP)
                  </label>
                  <select
                    value={remTarget}
                    onChange={(e) => setRemTarget(e.target.value as ReminderTarget)}
                    className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                  >
                    <option value="assignee">HP Karyawan Penerima</option>
                    <option value="both">Keduanya (HP Karyawan &amp; Owner)</option>
                    <option value="owner">HP Owner / Admin Saja</option>
                  </select>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {onTriggerTaskReminder ? (
                <button
                  type="button"
                  onClick={() => void handleTriggerNow(reminderTask.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#A34257] bg-[#F2B6C0]/25 rounded-xl cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Kirim Notif Sekarang</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setReminderTask(null)}
                  className="px-4 py-2 text-xs text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingReminder}
                  className="px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingReminder ? 'Menyimpan...' : 'Simpan Pengingat'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
