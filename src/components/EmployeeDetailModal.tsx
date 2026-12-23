import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Hammer,
  MapPin,
  Phone,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  VIOLATION_PENALTY_PER_POINT,
  type AttendanceRecord,
  type Employee,
  type ProductionRecord,
  type Task,
  type UserRole,
  type ViolationRecord,
} from '../types';
import { formatDateTimeIndo, formatRupiah } from '../utils/periodFilter';
import {
  exportAttendanceExcel,
  exportProductionExcel,
  exportSingleEmployeeExcel,
} from '../utils/brosExportImport';
import { AvatarCircle } from './AvatarCircle';

interface EmployeeDetailModalProps {
  employee: Employee | null;
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
  violations?: ViolationRecord[];
  authToken?: string;
  currentUserRole?: UserRole;
  currentUserId?: string;
  canManage?: boolean;
  onEditEmployee?: (emp: Employee) => void;
  onAssignTask?: (emp: Employee) => void;
  onAddViolation?: (emp: Employee) => void;
  onEditViolation?: (rec: ViolationRecord, emp: Employee) => void;
  onViolationsUpdated?: (violations: ViolationRecord[]) => void;
  onClose: () => void;
}

export const EmployeeDetailModal: React.FC<EmployeeDetailModalProps> = ({
  employee,
  attendance,
  production,
  tasks,
  violations = [],
  authToken = '',
  currentUserRole,
  currentUserId,
  canManage = false,
  onEditEmployee,
  onAssignTask,
  onAddViolation,
  onEditViolation,
  onViolationsUpdated,
  onClose,
}) => {
  const [confirmDeleteViolationId, setConfirmDeleteViolationId] = useState<string | null>(null);
  const [deletingViolationId, setDeletingViolationId] = useState<string | null>(null);
  const [violationError, setViolationError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmDeleteViolationId(null);
    setViolationError(null);
  }, [employee?.id]);

  useEffect(() => {
    if (!employee) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [employee, onClose]);

  if (!employee) return null;

  const empAtt = attendance.filter((a) => a.employeeId === employee.id);
  const empProd = production.filter((p) => p.employeeId === employee.id);
  const empTasks = tasks.filter((t) => t.assigneeId === employee.id);
  const empViolations = violations.filter((v) => v.employeeId === employee.id);
  const totalViolationPoints = empViolations.reduce((s, v) => s + v.points, 0);
  const totalViolationPenalty = empViolations.reduce((s, v) => s + v.penaltyAmount, 0);

  const canManageTargetViolation =
    canManage &&
    employee.userRole !== 'owner' &&
    !(currentUserRole === 'admin' && (employee.id === currentUserId || employee.userRole === 'admin'));

  const handleDeleteViolation = async (rec: ViolationRecord) => {
    if (!authToken || deletingViolationId) return;
    setDeletingViolationId(rec.id);
    setViolationError(null);
    try {
      const res = await fetch(`/api/violations/${rec.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setViolationError(data?.error || 'Gagal menghapus poin pelanggaran.');
        return;
      }
      setConfirmDeleteViolationId(null);
      onViolationsUpdated?.(data.violations || []);
    } catch {
      setViolationError('Gagal menghubungi server.');
    } finally {
      setDeletingViolationId(null);
    }
  };

  const presentDays = new Set(empAtt.filter((a) => a.type === 'masuk').map((a) => a.date)).size;
  const totalPcs = empProd.reduce((s, p) => s + p.qty, 0);
  const totalJasa = empProd.reduce((s, p) => s + p.totalJasa, 0);
  const totalHpp = empProd.reduce((s, p) => s + (p.totalBiayaBahan || 0), 0);
  const totalNilai = empProd.reduce((s, p) => s + p.totalNilai, 0);
  const netJasa = Math.max(0, totalJasa - totalViolationPenalty);
  const shortfall = Math.max(0, totalViolationPenalty - totalJasa);
  const doneTasks = empTasks.filter((t) => t.status === 'selesai').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Detail karyawan ${employee.name}`}
    >
      <div
        className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Profile Header */}
        <div className="relative flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 px-6 py-5 border-b border-[#D7CEC9]">
          <div className="flex items-center gap-4 pr-20 sm:pr-0 min-w-0">
            <AvatarCircle
              src={employee.avatarUrl}
              name={employee.name}
              className="w-16 h-16 border-2 border-[#A34257] text-lg"
            />
            <div>
              <h3 className="text-lg font-bold text-[#4D2F2D]">{employee.name}</h3>
              <p className="text-xs text-[#A34257] font-medium">
                {employee.role} · {employee.department}
                {employee.tenure ? ` · Masa Kerja: ${employee.tenure}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-[#6D5854]">
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  {employee.address ? `${employee.address} (${employee.location})` : employee.location}
                </span>
                {employee.phone !== '-' && (
                  <span className="flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5" />
                    {employee.phone}
                  </span>
                )}
              </div>
              {employee.performanceNote && (
                <p className="text-[11px] text-[#24724B] mt-1">
                  Kinerja: {employee.performanceNote}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pr-20 sm:pr-0 sm:self-start">
            {canManage && onEditEmployee && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditEmployee(employee);
                }}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#A34257] bg-[#F1ECE9] border border-[#A34257]/40 rounded-xl cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Data</span>
              </button>
            )}
            {canManageTargetViolation && onAddViolation && (
              <button
                type="button"
                onClick={() => onAddViolation(employee)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#B83B44] bg-[#B83B44]/10 hover:bg-[#B83B44]/20 border border-[#B83B44]/35 rounded-xl cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Beri Poin</span>
              </button>
            )}
            {canManage && onAssignTask && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAssignTask(employee);
                }}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-xl cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Beri Tugas</span>
              </button>
            )}
            <div className="absolute top-4 right-4 sm:static flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  void exportSingleEmployeeExcel({
                    employee,
                    attendance: empAtt,
                    production: empProd,
                    tasks: empTasks,
                    violationPoints: totalViolationPoints,
                    violationPenalty: totalViolationPenalty,
                  })
                }
                className="w-8 h-8 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg transition-colors cursor-pointer"
                title={`Ekspor seluruh absen & kinerja ${employee.name} ke Excel`}
                aria-label={`Ekspor seluruh absen & kinerja ${employee.name} ke Excel`}
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup detail karyawan"
                className="w-8 h-8 flex items-center justify-center text-[#6D5854] hover:text-[#4D2F2D] bg-[#F1ECE9] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              <p className="text-[11px] text-[#6D5854]">Hari Hadir</p>
              <p className="text-base sm:text-lg font-bold text-[#4D2F2D] tabular-nums">
                {presentDays} hari
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              <p className="text-[11px] text-[#6D5854]">Total Produksi</p>
              <p className="text-base sm:text-lg font-bold text-[#4D2F2D] tabular-nums">
                {totalPcs} pcs
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              <p className="text-[11px] text-[#6D5854]">Jasa Kotor</p>
              <p className="text-base sm:text-lg font-bold text-[#A34257] tabular-nums">
                {formatRupiah(totalJasa)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#24724B]/35 col-span-2 lg:col-span-1">
              <p className="text-[11px] text-[#6D5854]">Jasa Bersih Dibayar</p>
              <p className="text-base sm:text-lg font-bold text-[#24724B] tabular-nums">
                {formatRupiah(netJasa)}
              </p>
              {totalViolationPenalty > 0 && (
                <p className="text-[10px] text-[#B83B44] mt-0.5 tabular-nums">
                  Potongan -{formatRupiah(totalViolationPenalty)}
                  {shortfall > 0 ? ` (sisa -${formatRupiah(shortfall)})` : ''}
                </p>
              )}
            </div>
            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] col-span-2 lg:col-span-1">
              <p className="text-[11px] text-[#6D5854]">Nilai Produksi</p>
              <p className="text-base sm:text-lg font-bold text-[#24724B] tabular-nums">
                {formatRupiah(totalNilai)}
              </p>
            </div>
          </div>

          {/* Violation Points History */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h4 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      totalViolationPoints > 0 ? 'text-[#B83B44]' : 'text-[#6D5854]'
                    }`}
                  />
                  <span>Poin Pelanggaran ({empViolations.length})</span>
                </h4>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border tabular-nums ${
                    totalViolationPoints > 0
                      ? 'bg-[#B83B44]/12 text-[#B83B44] border-[#B83B44]/30'
                      : 'bg-[#F1ECE9] text-[#6D5854] border-[#D7CEC9]'
                  }`}
                >
                  {totalViolationPoints > 0
                    ? `-${totalViolationPoints} poin · ${formatRupiah(totalViolationPenalty)}`
                    : '0 poin'}
                </span>
              </div>
              {canManageTargetViolation && onAddViolation && (
                <button
                  type="button"
                  onClick={() => onAddViolation(employee)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#B83B44] bg-[#B83B44]/10 hover:bg-[#B83B44]/20 border border-[#B83B44]/35 rounded-lg cursor-pointer shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>Beri Poin</span>
                </button>
              )}
            </div>

            {violationError && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{violationError}</span>
              </div>
            )}

            {empViolations.length === 0 ? (
              <p className="text-xs text-[#6D5854]">
                Belum ada catatan pelanggaran pada periode ini (-1 poin ={' '}
                {formatRupiah(VIOLATION_PENALTY_PER_POINT)}).
              </p>
            ) : (
              <ul className="space-y-2">
                {empViolations.map((v) => {
                  const isConfirming = confirmDeleteViolationId === v.id;
                  const isDeleting = deletingViolationId === v.id;
                  return (
                    <li
                      key={v.id}
                      className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-[#4D2F2D] break-words">{v.reason}</p>
                        <p className="text-[11px] text-[#6D5854] tabular-nums">
                          {formatDateTimeIndo(v.createdAt, v.date)} · Dicatat oleh {v.recordedBy}
                        </p>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded-md bg-[#B83B44]/12 border border-[#B83B44]/30 text-[11px] font-bold text-[#B83B44] tabular-nums whitespace-nowrap">
                          -{v.points} poin · {formatRupiah(v.penaltyAmount)}
                        </span>
                        {canManageTargetViolation && (
                          <div className="flex items-center gap-1">
                            {isConfirming ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteViolation(v)}
                                  className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#B83B44] text-white cursor-pointer disabled:opacity-50"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteViolationId(null)}
                                  className="px-2 py-1 text-[11px] rounded-lg bg-white border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer"
                                >
                                  Batal
                                </button>
                              </>
                            ) : (
                              <>
                                {onEditViolation && (
                                  <button
                                    type="button"
                                    onClick={() => onEditViolation(v, employee)}
                                    title="Ubah poin pelanggaran"
                                    aria-label="Ubah poin pelanggaran"
                                    className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#A34257] hover:bg-white cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteViolationId(v.id)}
                                  title="Hapus poin pelanggaran"
                                  aria-label="Hapus poin pelanggaran"
                                  className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Attendance History */}
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2 min-w-0">
                <Clock className="w-4 h-4 text-[#A34257] shrink-0" />
                <span>Riwayat Absensi Real-Time ({empAtt.length})</span>
              </h4>
              <button
                type="button"
                disabled={empAtt.length === 0}
                onClick={() => void exportAttendanceExcel(empAtt, employee.name)}
                title={`Ekspor absensi ${employee.name} ke Excel`}
                aria-label={`Ekspor absensi ${employee.name} ke Excel`}
                className="w-8 h-8 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg transition-colors cursor-pointer disabled:opacity-40 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
            {empAtt.length === 0 ? (
              <p className="text-xs text-[#6D5854]">Belum ada catatan absensi pada periode ini.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {empAtt.slice(0, 6).map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]"
                  >
                    <img
                      src={att.photoUrl}
                      alt={att.type}
                      className="w-12 h-12 rounded-lg object-cover border border-[#A34257]/40 shrink-0"
                    />
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="font-semibold text-[#4D2F2D]">
                        {att.type === 'masuk' ? 'Absen Masuk' : 'Absen Pulang'} · {att.date}
                      </p>
                      <p className="text-[11px] text-[#6D5854]">
                        {new Date(att.timestamp).toLocaleTimeString('id-ID', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                      <span className="inline-block text-[11px] text-[#24724B] font-medium mt-0.5">
                        Kamera Langsung (Real-Time)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Production History */}
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2 min-w-0">
                <Hammer className="w-4 h-4 text-[#A34257] shrink-0" />
                <span>Riwayat Produksi ({empProd.length})</span>
              </h4>
              <button
                type="button"
                disabled={empProd.length === 0}
                onClick={() => void exportProductionExcel(empProd, employee.name)}
                title={`Ekspor produksi ${employee.name} ke Excel`}
                aria-label={`Ekspor produksi ${employee.name} ke Excel`}
                className="w-8 h-8 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg transition-colors cursor-pointer disabled:opacity-40 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
            {empProd.length === 0 ? (
              <p className="text-xs text-[#6D5854]">Belum ada hasil produksi pada periode ini.</p>
            ) : (
              <div className="overflow-x-auto border border-[#D7CEC9] rounded-xl">
                <table className="w-full min-w-[580px] text-left text-xs">
                  <thead className="bg-[#F1ECE9] text-[#6D5854]">
                    <tr>
                      <th className="py-2 px-3">Tanggal</th>
                      <th className="py-2 px-3">Produk</th>
                      <th className="py-2 px-3 text-right">Qty</th>
                      <th className="py-2 px-3 text-right">Jasa</th>
                      <th className="py-2 px-3 text-right">HPP Bahan</th>
                      <th className="py-2 px-3 text-right">Nilai</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D7CEC9]">
                    {empProd.slice(0, 12).map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 px-3 text-[#6D5854] tabular-nums whitespace-nowrap">
                          {formatDateTimeIndo(p.timestamp, p.date)}
                        </td>
                        <td className="py-2 px-3 text-[#4D2F2D] font-medium">{p.productName}</td>
                        <td className="py-2 px-3 text-right text-[#4D2F2D] tabular-nums whitespace-nowrap">
                          {p.qty} pcs
                        </td>
                        <td className="py-2 px-3 text-right text-[#A34257] font-semibold tabular-nums whitespace-nowrap">
                          {formatRupiah(p.totalJasa)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#A34257] tabular-nums whitespace-nowrap">
                          {formatRupiah(p.totalBiayaBahan || 0)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#24724B] font-semibold tabular-nums whitespace-nowrap">
                          {formatRupiah(p.totalNilai)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-[#D7CEC9] bg-[#F1ECE9] font-bold text-[#4D2F2D]">
                      <td colSpan={2} className="py-2 px-3">
                        Total ({empProd.length} catatan)
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                        {totalPcs} pcs
                      </td>
                      <td className="py-2 px-3 text-right text-[#A34257] tabular-nums whitespace-nowrap">
                        {formatRupiah(totalJasa)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#A34257] tabular-nums whitespace-nowrap">
                        {formatRupiah(totalHpp)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#24724B] tabular-nums whitespace-nowrap">
                        {formatRupiah(totalNilai)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* Tasks Summary */}
          <div className="space-y-2.5">
            <h4 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#24724B]" />
              <span>
                Progres Tugas ({doneTasks}/{empTasks.length} Selesai)
              </span>
            </h4>
            {empTasks.length === 0 ? (
              <p className="text-xs text-[#6D5854]">Belum ada tugas ditugaskan.</p>
            ) : (
              <ul className="space-y-2">
                {empTasks.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs"
                  >
                    <div className="min-w-0">
                      <span className="text-[#4D2F2D] block">{t.title}</span>
                      {(t.createdAt || (t.status === 'selesai' && t.completedAt)) && (
                        <span className="text-[10px] text-[#6D5854] tabular-nums block mt-0.5">
                          {t.createdAt ? `Dibuat ${formatDateTimeIndo(t.createdAt)}` : ''}
                          {t.createdAt && t.status === 'selesai' && t.completedAt ? ' · ' : ''}
                          {t.status === 'selesai' && t.completedAt
                            ? `Selesai ${formatDateTimeIndo(t.completedAt)}`
                            : ''}
                        </span>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                        t.status === 'selesai'
                          ? 'bg-[#24724B]/15 text-[#24724B]'
                          : t.accStatus === 'pending'
                          ? 'bg-[#A34257]/15 text-[#A34257]'
                          : t.status === 'proses'
                          ? 'bg-[#9E630B]/15 text-[#9E630B]'
                          : 'bg-[#B83B44]/15 text-[#B83B44]'
                      }`}
                    >
                      {t.status === 'selesai'
                        ? 'Selesai'
                        : t.accStatus === 'pending'
                        ? 'Menunggu ACC'
                        : t.status === 'proses'
                        ? 'Proses'
                        : 'Terlambat'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
