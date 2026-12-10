import React, { useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Flag,
  Image as ImageIcon,
  Kanban,
  LayoutList,
  Link2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Task, TaskPriority, TaskStatus } from '../types';
import { compressImageFileToDataUrl } from '../utils/periodFilter';

interface TaskBoardProps {
  tasks: Task[];
  canManageTasks: boolean;
  onAddTaskClick: () => void;
  onUpdateTask: (
    taskId: string,
    payload: {
      status?: TaskStatus;
      proofPhotoDataUrl?: string;
      proofLink?: string;
    }
  ) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
}

const STATUS_BADGES: Record<
  TaskStatus,
  { label: string; badgeClass: string; barClass: string }
> = {
  selesai: {
    label: 'Selesai',
    badgeClass: 'bg-[#24724B]/15 text-[#24724B] border-[#24724B]/30',
    barClass: 'bg-[#B5DEC8]',
  },
  proses: {
    label: 'Proses',
    badgeClass: 'bg-[#9E630B]/15 text-[#9E630B] border-[#9E630B]/30',
    barClass: 'bg-[#F1CE86]',
  },
  terlambat: {
    label: 'Terlambat',
    badgeClass: 'bg-[#B83B44]/15 text-[#B83B44] border-[#B83B44]/30',
    barClass: 'bg-[#EAB0B3]',
  },
};

const PRIORITY_STYLE: Record<TaskPriority, { label: string; className: string }> = {
  Low: { label: 'Rendah', className: 'text-[#6E564B] bg-[#FFF6F9] border-[#F2DCE4]' },
  Medium: { label: 'Sedang', className: 'text-[#C73672] bg-[#F07BA6]/30 border-[#C73672]/30' },
  High: { label: 'Tinggi', className: 'text-[#B83B44] bg-[#B83B44]/10 border-[#B83B44]/30' },
};

export const TaskBoard: React.FC<TaskBoardProps> = ({
  tasks,
  canManageTasks,
  onAddTaskClick,
  onUpdateTask,
  onDeleteTask,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'semua' | TaskStatus>('semua');
  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Proof submission modal
  const [proofTask, setProofTask] = useState<Task | null>(null);
  const [proofLinkInput, setProofLinkInput] = useState('');
  const [proofPhotoDataUrl, setProofPhotoDataUrl] = useState('');
  const [savingProof, setSavingProof] = useState(false);

  // Lightbox for existing task proof photo
  const [inspectTaskPhoto, setInspectTaskPhoto] = useState<Task | null>(null);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      const matchSearch =
        t.title.toLowerCase().includes(search.toLowerCase()) ||
        t.assigneeName.toLowerCase().includes(search.toLowerCase());
      const matchStatus = statusFilter === 'semua' || t.status === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [tasks, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTasks.length / pageSize));
  const paginatedTasks = filteredTasks.slice((page - 1) * pageSize, page * pageSize);

  const openProofModal = (task: Task) => {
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
    try {
      await onUpdateTask(proofTask.id, {
        status: 'selesai',
        proofLink: proofLinkInput.trim(),
        proofPhotoDataUrl: proofPhotoDataUrl || undefined,
      });
      setProofTask(null);
    } finally {
      setSavingProof(false);
    }
  };

  const handleToggleDone = async (task: Task) => {
    const nextStatus: TaskStatus = task.status === 'selesai' ? 'proses' : 'selesai';
    await onUpdateTask(task.id, { status: nextStatus });
  };

  return (
    <section className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[#4A352A]">
            Daftar Tugas (To-Do) Karyawan ({filteredTasks.length})
          </h2>
          <p className="text-xs text-[#6E564B]">
            Centang tugas selesai dan lampirkan foto bukti kerja atau tautan dokumen hasil.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl bg-[#FFF6F9] border border-[#F2DCE4] p-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                viewMode === 'list' ? 'bg-[#F07BA6] text-[#3B261D] font-semibold' : 'text-[#6E564B]'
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
                  ? 'bg-[#F07BA6] text-[#3B261D] font-semibold'
                  : 'text-[#6E564B]'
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
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#F07BA6] hover:bg-[#E86D9C] text-[#3B261D] rounded-xl cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Beri Tugas Baru</span>
            </button>
          )}
        </div>
      </div>

      {/* Search + Status Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#6E564B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari judul tugas atau nama karyawan..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] focus:border-[#C73672] rounded-xl text-[#4A352A] outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(['semua', 'proses', 'selesai', 'terlambat'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-3 py-2 text-xs font-medium rounded-xl border cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#F07BA6] text-[#3B261D] border-[#C73672] font-semibold'
                  : 'bg-[#FFF6F9] text-[#6E564B] border-[#F2DCE4] hover:text-[#4A352A]'
              }`}
            >
              {st === 'semua'
                ? 'Semua'
                : st === 'proses'
                ? 'Proses'
                : st === 'selesai'
                ? 'Selesai'
                : 'Terlambat'}
            </button>
          ))}
        </div>
      </div>

      {viewMode === 'list' ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#F2DCE4] text-[#6E564B]">
                  <th className="py-2.5 px-3">Selesai</th>
                  <th className="py-2.5 px-3">Tugas</th>
                  <th className="py-2.5 px-3">Penerima</th>
                  <th className="py-2.5 px-3">Prioritas</th>
                  <th className="py-2.5 px-3">Tenggat</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Bukti Kerja</th>
                  {canManageTasks && <th className="py-2.5 px-3">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2DCE4]">
                {paginatedTasks.length === 0 ? (
                  <tr>
                    <td colSpan={canManageTasks ? 8 : 7} className="py-8 text-center text-[#6E564B]">
                      Tidak ada tugas yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  paginatedTasks.map((task) => {
                    const badge = STATUS_BADGES[task.status];
                    const prio = PRIORITY_STYLE[task.priority];
                    return (
                      <tr key={task.id} className="hover:bg-[#FFF6F9]/60">
                        <td className="py-3 px-3">
                          <input
                            type="checkbox"
                            checked={task.status === 'selesai'}
                            onChange={() => void handleToggleDone(task)}
                            className="w-4 h-4 accent-[#24724B] cursor-pointer"
                            aria-label={`Tandai ${task.title} selesai`}
                          />
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <p
                            className={`font-semibold ${
                              task.status === 'selesai'
                                ? 'line-through text-[#6E564B]'
                                : 'text-[#4A352A]'
                            }`}
                          >
                            {task.title}
                          </p>
                          {task.description && (
                            <p className="text-[11px] text-[#6E564B] mt-0.5">{task.description}</p>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <img
                              src={task.assigneeAvatar}
                              alt={task.assigneeName}
                              className="w-7 h-7 rounded-full object-cover border border-[#C73672]/50"
                            />
                            <span className="text-[#4A352A] font-medium">{task.assigneeName}</span>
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
                        <td className="py-3 px-3 text-[#6E564B]">{task.deadline}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${badge.badgeClass}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {task.proofPhotoUrl && (
                              <button
                                type="button"
                                onClick={() => setInspectTaskPhoto(task)}
                                className="inline-flex items-center gap-1 text-[#C73672] hover:underline cursor-pointer"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                <span>Foto</span>
                              </button>
                            )}
                            {task.proofLink && (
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
                            <button
                              type="button"
                              onClick={() => openProofModal(task)}
                              className="px-2.5 py-1 rounded-lg bg-[#FFF6F9] border border-[#F2DCE4] hover:border-[#C73672]/50 text-[11px] text-[#4A352A] cursor-pointer"
                            >
                              {task.proofPhotoUrl || task.proofLink ? 'Ubah Bukti' : '+ Lampirkan Bukti'}
                            </button>
                          </div>
                        </td>
                        {canManageTasks && (
                          <td className="py-3 px-3">
                            <button
                              type="button"
                              onClick={() => void onDeleteTask(task.id)}
                              className="p-1.5 text-[#6E564B] hover:text-[#B83B44] cursor-pointer"
                              title="Hapus tugas"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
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
            <div className="flex items-center justify-between pt-2 text-xs text-[#6E564B]">
              <span>
                Halaman {page} dari {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-2 rounded-lg bg-[#FFF6F9] border border-[#F2DCE4] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={page === totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-2 rounded-lg bg-[#FFF6F9] border border-[#F2DCE4] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(['proses', 'selesai', 'terlambat'] as TaskStatus[]).map((colStatus) => {
            const colTasks = filteredTasks.filter((t) => t.status === colStatus);
            const meta = STATUS_BADGES[colStatus];
            return (
              <div
                key={colStatus}
                className="bg-[#FFF6F9] border border-[#F2DCE4] rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-[#F2DCE4]">
                  <span className={`px-2.5 py-1 rounded-md border text-xs font-bold ${meta.badgeClass}`}>
                    {meta.label}
                  </span>
                  <span className="text-xs text-[#6E564B]">{colTasks.length} tugas</span>
                </div>

                <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                  {colTasks.map((task) => (
                    <div
                      key={task.id}
                      className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-xl p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-bold text-[#4A352A]">{task.title}</p>
                        <input
                          type="checkbox"
                          checked={task.status === 'selesai'}
                          onChange={() => void handleToggleDone(task)}
                          className="w-4 h-4 accent-[#24724B] cursor-pointer shrink-0"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[#6E564B]">
                        <span>{task.assigneeName}</span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {task.deadline}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openProofModal(task)}
                          className="text-[11px] text-[#C73672] hover:underline cursor-pointer"
                        >
                          {task.proofPhotoUrl || task.proofLink ? 'Lihat / Ubah Bukti' : '+ Bukti Kerja'}
                        </button>
                        <select
                          value={task.status}
                          onChange={(e) =>
                            void onUpdateTask(task.id, { status: e.target.value as TaskStatus })
                          }
                          className="px-2 py-1 text-[11px] bg-[#FFF6F9] border border-[#F2DCE4] rounded-lg text-[#4A352A]"
                        >
                          <option value="proses">Proses</option>
                          <option value="selesai">Selesai</option>
                          <option value="terlambat">Terlambat</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Proof Photo & Link Attachment Modal */}
      {proofTask && (
        <div className="fixed inset-0 z-50 bg-[#3B2A22]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSubmitProof(e)}
            className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#4A352A]">Lampirkan Bukti Tugas</h3>
                <p className="text-xs text-[#6E564B]">{proofTask.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setProofTask(null)}
                className="p-1.5 text-[#6E564B] hover:text-[#4A352A] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-[#6E564B] mb-1.5">
                Foto Bukti Kerja (Dikompres Otomatis)
              </label>
              <label className="flex items-center justify-center gap-2 p-4 rounded-xl border border-dashed border-[#F2DCE4] hover:border-[#C73672] bg-[#FFF6F9] text-xs text-[#4A352A] cursor-pointer">
                <Camera className="w-4 h-4 text-[#C73672]" />
                <span>{proofPhotoDataUrl ? 'Ganti Foto Bukti' : 'Pilih atau Ambil Foto Bukti'}</span>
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
                  className="mt-2 w-full max-h-48 object-cover rounded-xl border border-[#F2DCE4]"
                />
              )}
            </div>

            <div>
              <label className="block text-xs text-[#6E564B] mb-1.5">
                Tautan Dokumen / Google Drive (Opsional)
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-[#6E564B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="url"
                  value={proofLinkInput}
                  onChange={(e) => setProofLinkInput(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl text-[#4A352A]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProofTask(null)}
                className="px-4 py-2 text-xs text-[#6E564B] bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingProof}
                className="px-4 py-2 text-xs font-bold bg-[#B5DEC8] text-[#4A352A] rounded-xl cursor-pointer flex items-center gap-1.5"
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
        <div className="fixed inset-0 z-50 bg-[#3B2A22]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#F2DCE4]">
              <p className="text-sm font-bold text-[#4A352A] truncate">{inspectTaskPhoto.title}</p>
              <button
                type="button"
                onClick={() => setInspectTaskPhoto(null)}
                className="p-1.5 text-[#6E564B] hover:text-[#4A352A] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <img
                src={inspectTaskPhoto.proofPhotoUrl}
                alt={inspectTaskPhoto.title}
                className="w-full max-h-80 object-cover rounded-xl border border-[#F2DCE4]"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
