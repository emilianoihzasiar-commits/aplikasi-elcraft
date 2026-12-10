import React from 'react';
import {
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Hammer,
  MapPin,
  Phone,
  Plus,
  X,
} from 'lucide-react';
import type { AttendanceRecord, Employee, ProductionRecord, Task } from '../types';
import { formatRupiah } from '../utils/periodFilter';
import {
  exportAttendanceExcel,
  exportProductionExcel,
  exportSingleEmployeeExcel,
} from '../utils/brosExportImport';

interface EmployeeDetailModalProps {
  employee: Employee | null;
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
  canManage?: boolean;
  onEditEmployee?: (emp: Employee) => void;
  onAssignTask?: (emp: Employee) => void;
  onClose: () => void;
}

export const EmployeeDetailModal: React.FC<EmployeeDetailModalProps> = ({
  employee,
  attendance,
  production,
  tasks,
  canManage = false,
  onEditEmployee,
  onAssignTask,
  onClose,
}) => {
  if (!employee) return null;

  const empAtt = attendance.filter((a) => a.employeeId === employee.id);
  const empProd = production.filter((p) => p.employeeId === employee.id);
  const empTasks = tasks.filter((t) => t.assigneeId === employee.id);

  const presentDays = new Set(empAtt.filter((a) => a.type === 'masuk').map((a) => a.date)).size;
  const totalPcs = empProd.reduce((s, p) => s + p.qty, 0);
  const totalJasa = empProd.reduce((s, p) => s + p.totalJasa, 0);
  const totalNilai = empProd.reduce((s, p) => s + p.totalNilai, 0);
  const doneTasks = empTasks.filter((t) => t.status === 'selesai').length;

  return (
    <div className="fixed inset-0 z-50 bg-[#3B2A22]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Profile Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 px-6 py-5 border-b border-[#F2DCE4]">
          <div className="flex items-center gap-4">
            <img
              src={employee.avatarUrl}
              alt={employee.name}
              className="w-16 h-16 rounded-full object-cover border-2 border-[#C73672] shrink-0"
            />
            <div>
              <h3 className="text-lg font-bold text-[#4A352A]">{employee.name}</h3>
              <p className="text-xs text-[#C73672] font-medium">
                {employee.role} · {employee.department}
                {employee.tenure ? ` · Masa Kerja: ${employee.tenure}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-[#6E564B]">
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

          <div className="flex flex-wrap items-center gap-2 self-end sm:self-start">
            <button
              type="button"
              onClick={() =>
                void exportSingleEmployeeExcel({
                  employee,
                  attendance: empAtt,
                  production: empProd,
                  tasks: empTasks,
                })
              }
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#24724B] bg-[#FFF6F9] hover:bg-[#F2DCE4] border border-[#24724B]/40 rounded-xl cursor-pointer"
              title={`Ekspor seluruh absen & kinerja ${employee.name} ke Excel`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ekspor Excel</span>
            </button>
            {canManage && onEditEmployee && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditEmployee(employee);
                }}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#C73672] bg-[#FFF6F9] border border-[#C73672]/40 rounded-xl cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Data</span>
              </button>
            )}
            {canManage && onAssignTask && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAssignTask(employee);
                }}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#4A352A] bg-[#F07BA6] hover:bg-[#E86D9C] rounded-xl cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Beri Tugas</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[#6E564B] hover:text-[#4A352A] bg-[#FFF6F9] rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4]">
              <p className="text-[11px] text-[#6E564B]">Hari Hadir</p>
              <p className="text-lg font-bold text-[#4A352A]">{presentDays} hari</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4]">
              <p className="text-[11px] text-[#6E564B]">Total Produksi</p>
              <p className="text-lg font-bold text-[#C73672]">{totalPcs} pcs</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4]">
              <p className="text-[11px] text-[#6E564B]">Total Jasa</p>
              <p className="text-lg font-bold text-[#24724B]">{formatRupiah(totalJasa)}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4]">
              <p className="text-[11px] text-[#6E564B]">Nilai Produksi</p>
              <p className="text-lg font-bold text-[#9E630B]">{formatRupiah(totalNilai)}</p>
            </div>
          </div>

          {/* Attendance History */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-[#4A352A] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#C73672]" />
                <span>Riwayat Absensi &amp; Lokasi ({empAtt.length})</span>
              </h4>
              <button
                type="button"
                disabled={empAtt.length === 0}
                onClick={() => void exportAttendanceExcel(empAtt, employee.name)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-[#24724B] bg-[#FFF6F9] hover:bg-[#F2DCE4] border border-[#24724B]/40 rounded-lg cursor-pointer disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Ekspor Excel</span>
              </button>
            </div>
            {empAtt.length === 0 ? (
              <p className="text-xs text-[#6E564B]">Belum ada catatan absensi pada periode ini.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {empAtt.slice(0, 6).map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-3 p-3 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4]"
                  >
                    <img
                      src={att.photoUrl}
                      alt={att.type}
                      className="w-12 h-12 rounded-lg object-cover border border-[#C73672]/40 shrink-0"
                    />
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="font-semibold text-[#4A352A]">
                        {att.type === 'masuk' ? 'Absen Masuk' : 'Absen Pulang'} · {att.date}
                      </p>
                      <p className="text-[11px] text-[#6E564B]">
                        {new Date(att.timestamp).toLocaleTimeString('id-ID', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        (±{att.accuracyMeters}m)
                      </p>
                      <a
                        href={`https://www.google.com/maps?q=${att.latitude},${att.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#C73672] hover:underline mt-0.5"
                      >
                        <span>Lihat Peta</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Production History */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-[#4A352A] flex items-center gap-2">
                <Hammer className="w-4 h-4 text-[#C73672]" />
                <span>Riwayat Produksi ({empProd.length})</span>
              </h4>
              <button
                type="button"
                disabled={empProd.length === 0}
                onClick={() => void exportProductionExcel(empProd, employee.name)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-[#24724B] bg-[#FFF6F9] hover:bg-[#F2DCE4] border border-[#24724B]/40 rounded-lg cursor-pointer disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Ekspor Excel</span>
              </button>
            </div>
            {empProd.length === 0 ? (
              <p className="text-xs text-[#6E564B]">Belum ada hasil produksi pada periode ini.</p>
            ) : (
              <div className="overflow-x-auto border border-[#F2DCE4] rounded-xl">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="bg-[#FFF6F9] text-[#6E564B]">
                    <tr>
                      <th className="py-2 px-3">Tanggal</th>
                      <th className="py-2 px-3">Produk</th>
                      <th className="py-2 px-3">Qty</th>
                      <th className="py-2 px-3">Jasa</th>
                      <th className="py-2 px-3">Nilai</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2DCE4]">
                    {empProd.slice(0, 12).map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 px-3 text-[#6E564B]">{p.date}</td>
                        <td className="py-2 px-3 text-[#4A352A] font-medium">{p.productName}</td>
                        <td className="py-2 px-3 text-[#4A352A]">{p.qty} pcs</td>
                        <td className="py-2 px-3 text-[#C73672]">{formatRupiah(p.totalJasa)}</td>
                        <td className="py-2 px-3 text-[#24724B]">{formatRupiah(p.totalNilai)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Tasks Summary */}
          <div className="space-y-2.5">
            <h4 className="text-sm font-bold text-[#4A352A] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#24724B]" />
              <span>
                Progres Tugas ({doneTasks}/{empTasks.length} Selesai)
              </span>
            </h4>
            {empTasks.length === 0 ? (
              <p className="text-xs text-[#6E564B]">Belum ada tugas ditugaskan.</p>
            ) : (
              <ul className="space-y-2">
                {empTasks.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4] text-xs"
                  >
                    <span className="text-[#4A352A]">{t.title}</span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                        t.status === 'selesai'
                          ? 'bg-[#24724B]/15 text-[#24724B]'
                          : t.status === 'proses'
                          ? 'bg-[#9E630B]/15 text-[#9E630B]'
                          : 'bg-[#B83B44]/15 text-[#B83B44]'
                      }`}
                    >
                      {t.status === 'selesai'
                        ? 'Selesai'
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
