import React, { useEffect, useMemo, useState } from 'react';
import type { Employee, TaskPriority } from '../types';
import { X, PlusCircle, Flag } from 'lucide-react';
import { getLocalDateStr } from '../utils/periodFilter';

interface AddTaskModalProps {
  isOpen: boolean;
  employees: Employee[];
  preselectedAssigneeId?: string | null;
  onClose: () => void;
  onAdd: (newTask: {
    title: string;
    description?: string;
    assigneeId: string;
    priority: TaskPriority;
    deadline: string;
  }) => Promise<void> | void;
}

export const AddTaskModal: React.FC<AddTaskModalProps> = ({
  isOpen,
  employees,
  preselectedAssigneeId,
  onClose,
  onAdd,
}) => {
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [deadline, setDeadline] = useState(getLocalDateStr());
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    const list = activeEmployees.length > 0 ? activeEmployees : employees;
    if (preselectedAssigneeId && list.some((e) => e.id === preselectedAssigneeId)) {
      setAssigneeId(preselectedAssigneeId);
    } else if (!assigneeId || !list.some((e) => e.id === assigneeId)) {
      setAssigneeId(list[0]?.id || '');
    }
  }, [isOpen, preselectedAssigneeId, activeEmployees, employees, assigneeId]);

  if (!isOpen) return null;

  const selectableEmployees = activeEmployees.length > 0 ? activeEmployees : employees;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!title.trim()) {
      setErrorMsg('Judul tugas wajib diisi.');
      return;
    }
    if (!assigneeId) {
      setErrorMsg('Pilih karyawan penerima tugas terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      await onAdd({
        title: title.trim(),
        description: description.trim() || undefined,
        assigneeId,
        priority,
        deadline,
      });
      setTitle('');
      setDescription('');
      setPriority('Medium');
      onClose();
    } catch {
      setErrorMsg('Gagal menyimpan tugas. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9]">
          <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
            <PlusCircle className="w-5 h-5 text-[#A34257]" />
            <span>Tambah Tugas Karyawan</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#6D5854] mb-1.5">Judul Tugas</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Packing 25 pcs Bros Juntai order Reseller"
              className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
              Instruksi / Catatan (Opsional)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Rincian pekerjaan atau target hasil..."
              className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
                Ditugaskan Kepada
              </label>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                required
              >
                {selectableEmployees.length === 0 ? (
                  <option value="">Belum ada karyawan aktif</option>
                ) : (
                  selectableEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.department})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
                Tenggat Waktu
              </label>
              <input
                type="date"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
              Tingkat Prioritas
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['Low', 'Medium', 'High'] as TaskPriority[]).map((p) => {
                const isSelected = priority === p;
                const label = p === 'Low' ? 'Rendah' : p === 'Medium' ? 'Sedang' : 'Tinggi';
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl border text-xs font-medium cursor-pointer ${
                      isSelected
                        ? 'bg-[#F2B6C0]/30 border-[#A34257] text-[#A34257]'
                        : 'bg-[#F1ECE9] border-[#D7CEC9] text-[#6D5854]'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || selectableEmployees.length === 0}
              className="px-5 py-2 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-xl cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : 'Kirim Tugas'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
