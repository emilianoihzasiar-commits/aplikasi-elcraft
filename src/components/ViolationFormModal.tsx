import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Loader2, X } from 'lucide-react';
import {
  VIOLATION_PENALTY_PER_POINT,
  type Employee,
  type ViolationRecord,
} from '../types';
import { formatRupiah, getLocalDateStr } from '../utils/periodFilter';
import { FormattedNumberInput } from './FormattedNumberInput';

interface ViolationFormModalProps {
  authToken: string;
  employee: Employee;
  editingRecord: ViolationRecord | null;
  onClose: () => void;
  onSaved: (violations: ViolationRecord[], isEdit: boolean) => void;
}

const QUICK_POINTS = [1, 2, 3, 5];

export const ViolationFormModal: React.FC<ViolationFormModalProps> = ({
  authToken,
  employee,
  editingRecord,
  onClose,
  onSaved,
}) => {
  const [date, setDate] = useState(editingRecord?.date || getLocalDateStr());
  const [points, setPoints] = useState(String(editingRecord?.points ?? 1));
  const [reason, setReason] = useState(editingRecord?.reason || '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setDate(editingRecord?.date || getLocalDateStr());
    setPoints(String(editingRecord?.points ?? 1));
    setReason(editingRecord?.reason || '');
    setFormError(null);
  }, [employee.id, editingRecord]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saving, onClose]);

  const parsedPoints = Number.isInteger(Number(points)) && Number(points) >= 1 ? Number(points) : 0;
  const penaltyPreview = parsedPoints * VIOLATION_PENALTY_PER_POINT;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const pts = Number(points);
    if (!Number.isInteger(pts) || pts < 1 || pts > 100) {
      setFormError('Jumlah poin pelanggaran harus bilangan bulat 1 sampai 100.');
      return;
    }
    if (!reason.trim()) {
      setFormError('Keterangan pelanggaran wajib diisi.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const endpoint = editingRecord ? `/api/violations/${editingRecord.id}` : '/api/violations';
      const method = editingRecord ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          ...(editingRecord ? {} : { employeeId: employee.id }),
          date: date || getLocalDateStr(),
          points: pts,
          reason: reason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data?.error || 'Gagal menyimpan poin pelanggaran.');
        return;
      }
      onSaved(data.violations || [], Boolean(editingRecord));
      onClose();
    } catch {
      setFormError('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="violation-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 my-auto"
      >
        <div className="flex items-center justify-between gap-3">
          <h3
            id="violation-modal-title"
            className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-[#B83B44] shrink-0" />
            <span>{editingRecord ? 'Ubah Poin Pelanggaran' : 'Beri Poin Pelanggaran'}</span>
          </h3>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup form poin pelanggaran"
            className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Target Employee */}
        <div className="flex items-center gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
          <img
            src={employee.avatarUrl}
            alt={employee.name}
            className="w-10 h-10 rounded-full object-cover border border-[#A34257]/60 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#4D2F2D] truncate">{employee.name}</p>
            <p className="text-[11px] text-[#6D5854] truncate">
              {employee.role} · {employee.department}
            </p>
          </div>
        </div>

        {formError && (
          <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">Tanggal *</label>
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[11px] font-semibold text-[#6D5854]">
              Jumlah Poin (minus) *
            </label>
            <span className="text-[10px] text-[#6D5854]">
              -1 poin = {formatRupiah(VIOLATION_PENALTY_PER_POINT)}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {QUICK_POINTS.map((qp) => {
              const active = Number(points) === qp;
              return (
                <button
                  key={qp}
                  type="button"
                  onClick={() => setPoints(String(qp))}
                  className={`py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer tabular-nums ${
                    active
                      ? 'bg-[#B83B44] text-white border-[#B83B44]'
                      : 'bg-white text-[#4D2F2D] border-[#D7CEC9] hover:border-[#B83B44]/50'
                  }`}
                >
                  -{qp}
                </button>
              );
            })}
          </div>

          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#B83B44] pointer-events-none">
              −
            </span>
            <FormattedNumberInput
              required
              aria-label="Jumlah poin pelanggaran"
              value={points}
              onValueChange={(val) => setPoints(val)}
              className="w-full pl-7 pr-14 py-2 text-xs sm:text-sm font-bold bg-white border border-[#D7CEC9] focus:border-[#B83B44] rounded-xl text-[#B83B44] outline-none tabular-nums"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#6D5854] pointer-events-none">
              poin
            </span>
          </div>

          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/30 text-xs">
            <span className="text-[#4D2F2D] font-medium">Setara Potongan</span>
            <span className="font-bold text-[#B83B44] tabular-nums">
              {parsedPoints > 0
                ? `-${parsedPoints} poin · ${formatRupiah(penaltyPreview)}`
                : 'Rp 0'}
            </span>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
            Keterangan Pelanggaran *
          </label>
          <textarea
            required
            autoFocus
            rows={3}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Contoh: Terlambat masuk kerja tanpa izin, tidak merapikan meja produksi..."
            className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none resize-none"
          />
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs sm:text-sm font-bold rounded-xl bg-[#B83B44] hover:bg-[#9E2F37] text-white cursor-pointer disabled:opacity-50"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {saving ? 'Menyimpan...' : editingRecord ? 'Simpan Perubahan' : 'Simpan Poin'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};
