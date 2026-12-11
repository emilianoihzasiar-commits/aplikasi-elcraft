import React, { useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Hammer,
  Package,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  EMPLOYEE_GROUPS,
  type AttendanceRecord,
  type AuthUser,
  type DriveSyncMeta,
  type Employee,
  type ProductionRecord,
  type Task,
  type UserRole,
} from '../types';
import { formatRupiah } from '../utils/periodFilter';
import {
  exportAttendanceExcel,
  exportEmployeeSummaryExcel,
  exportProductionExcel,
  exportSingleEmployeeExcel,
} from '../utils/brosExportImport';
import { EmployeeFormModal } from './EmployeeFormModal';
import { GoogleDriveServerPanel } from './GoogleDriveServerPanel';

interface OwnerDashboardProps {
  currentUser: AuthUser;
  authToken: string;
  employees: Employee[];
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
  driveSyncMeta: DriveSyncMeta | null;
  onDriveSyncMetaUpdated: (meta: DriveSyncMeta) => void;
  onWorkspaceRestored: () => Promise<void>;
  onOpenCalendar?: () => void;
  onSelectEmployee: (emp: Employee) => void;
  onEmployeesUpdated: (employees: Employee[]) => void;
  onTasksUpdated: (tasks: Task[]) => void;
  onOpenAddTask: (preselectedEmployeeId?: string) => void;
  editingEmployeeExternal?: Employee | null;
  onClearEditingEmployeeExternal?: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  admin: 'Admin Sistem',
  produksi: 'Tim Produksi',
  konten: 'Tim Konten',
  gudang: 'Kepala Gudang',
};

export const OwnerDashboard: React.FC<OwnerDashboardProps> = ({
  currentUser,
  authToken,
  employees,
  attendance,
  production,
  tasks,
  driveSyncMeta,
  onDriveSyncMetaUpdated,
  onWorkspaceRestored,
  onOpenCalendar,
  onSelectEmployee,
  onEmployeesUpdated,
  onTasksUpdated,
  onOpenAddTask,
  editingEmployeeExternal,
  onClearEditingEmployeeExternal,
}) => {
  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';

  const [pendingRoleSelection, setPendingRoleSelection] = useState<Record<string, UserRole>>({});
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Employee Create/Edit Modal
  const [isEmpFormOpen, setIsEmpFormOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Search, Role/Group Filter & Pagination for 100+ employees
  const [empSearch, setEmpSearch] = useState('');
  const [empRoleFilter, setEmpRoleFilter] = useState<UserRole | 'all'>('all');
  const [empGroupFilter, setEmpGroupFilter] = useState<string>('all');
  const [empPage, setEmpPage] = useState(1);
  const [empPageSize, setEmpPageSize] = useState<number>(15);
  const [chartShowAll, setChartShowAll] = useState(false);

  React.useEffect(() => {
    if (editingEmployeeExternal) {
      setEditingEmployee(editingEmployeeExternal);
      setIsEmpFormOpen(true);
    }
  }, [editingEmployeeExternal]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );
  const pendingEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'pending'),
    [employees]
  );

  // KPI Metrics
  const totalPcs = useMemo(() => production.reduce((s, p) => s + p.qty, 0), [production]);
  const totalJasa = useMemo(() => production.reduce((s, p) => s + p.totalJasa, 0), [production]);
  const totalNilai = useMemo(() => production.reduce((s, p) => s + p.totalNilai, 0), [production]);

  // Per-employee stats
  const employeeStats = useMemo(() => {
    return activeEmployees.map((emp) => {
      const empAtt = attendance.filter((a) => a.employeeId === emp.id);
      const presentDays = new Set(empAtt.filter((a) => a.type === 'masuk').map((a) => a.date)).size;
      const empProd = production.filter((p) => p.employeeId === emp.id);
      const pcs = empProd.reduce((s, p) => s + p.qty, 0);
      const jasa = empProd.reduce((s, p) => s + p.totalJasa, 0);
      const nilai = empProd.reduce((s, p) => s + p.totalNilai, 0);
      const empTasks = tasks.filter((t) => t.assigneeId === emp.id);
      const doneTasks = empTasks.filter((t) => t.status === 'selesai').length;
      const taskRate = empTasks.length > 0 ? Math.round((doneTasks / empTasks.length) * 100) : 0;

      return {
        employee: emp,
        presentDays,
        pcs,
        jasa,
        nilai,
        empTasks,
        doneTasks,
        totalTasks: empTasks.length,
        taskRate,
      };
    });
  }, [activeEmployees, attendance, production, tasks]);

  // Top produced products
  const topProducts = useMemo(() => {
    const map = new Map<
      string,
      { productName: string; category: string; pcs: number; jasa: number; nilai: number }
    >();
    for (const p of production) {
      const prev = map.get(p.productId);
      if (prev) {
        prev.pcs += p.qty;
        prev.jasa += p.totalJasa;
        prev.nilai += p.totalNilai;
      } else {
        map.set(p.productId, {
          productName: p.productName,
          category: p.category,
          pcs: p.qty,
          jasa: p.totalJasa,
          nilai: p.totalNilai,
        });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.pcs - a.pcs)
      .slice(0, 6);
  }, [production]);

  const departmentOptions = useMemo(() => {
    const set = new Set<string>(EMPLOYEE_GROUPS);
    for (const e of activeEmployees) {
      if (e.department?.trim()) set.add(e.department.trim());
    }
    return Array.from(set);
  }, [activeEmployees]);

  const filteredEmployeeStats = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employeeStats.filter((s) => {
      if (empRoleFilter !== 'all' && s.employee.userRole !== empRoleFilter) return false;
      if (empGroupFilter !== 'all' && s.employee.department !== empGroupFilter) return false;
      if (!q) return true;
      return (
        s.employee.name.toLowerCase().includes(q) ||
        (s.employee.username || '').toLowerCase().includes(q) ||
        (s.employee.department || '').toLowerCase().includes(q) ||
        (s.employee.role || '').toLowerCase().includes(q)
      );
    });
  }, [employeeStats, empSearch, empRoleFilter, empGroupFilter]);

  const totalEmpPages =
    empPageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredEmployeeStats.length / empPageSize));
  const safeEmpPage = Math.min(empPage, totalEmpPages);

  const paginatedEmployeeStats = useMemo(() => {
    if (empPageSize === 0) return filteredEmployeeStats;
    const start = (safeEmpPage - 1) * empPageSize;
    return filteredEmployeeStats.slice(start, start + empPageSize);
  }, [filteredEmployeeStats, empPageSize, safeEmpPage]);

  const chartStats = useMemo(() => {
    const sorted = [...filteredEmployeeStats].sort((a, b) => b.nilai - a.nilai);
    return chartShowAll ? sorted : sorted.slice(0, 10);
  }, [filteredEmployeeStats, chartShowAll]);

  const maxEmpNilai = Math.max(1, ...filteredEmployeeStats.map((s) => s.nilai));
  const maxTopPcs = Math.max(1, ...topProducts.map((p) => p.pcs));

  // Daily production line trend
  const dailyTrend = useMemo(() => {
    const map = new Map<string, { date: string; pcs: number; nilai: number }>();
    for (const p of production) {
      const prev = map.get(p.date);
      if (prev) {
        prev.pcs += p.qty;
        prev.nilai += p.totalNilai;
      } else {
        map.set(p.date, { date: p.date, pcs: p.qty, nilai: p.totalNilai });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-10);
  }, [production]);

  const openCreateEmployee = () => {
    setEditingEmployee(null);
    setIsEmpFormOpen(true);
  };

  const openEditEmployee = (emp: Employee) => {
    setEditingEmployee(emp);
    setIsEmpFormOpen(true);
  };

  const handleCloseEmpForm = () => {
    setIsEmpFormOpen(false);
    setEditingEmployee(null);
    onClearEditingEmployeeExternal?.();
  };

  const handleApproveEmployee = async (employeeId: string, decision: 'approve' | 'reject') => {
    setActionMsg(null);
    const chosenRole = pendingRoleSelection[employeeId] || 'produksi';
    try {
      const res = await fetch('/api/employees/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          employeeId,
          decision,
          role: chosenRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionMsg({ type: 'err', text: data?.error || 'Gagal memproses persetujuan.' });
        return;
      }
      onEmployeesUpdated(data.employees);
      setActionMsg({
        type: 'ok',
        text:
          decision === 'approve'
            ? `Karyawan disetujui dengan peran ${ROLE_LABELS[chosenRole]}.`
            : 'Pengajuan akun ditolak.',
      });
    } catch {
      setActionMsg({ type: 'err', text: 'Gagal menghubungi server.' });
    }
  };

  const handleRoleChange = async (employeeId: string, role: UserRole) => {
    setActionMsg(null);
    try {
      const res = await fetch(`/api/employees/${employeeId}/role`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionMsg({ type: 'err', text: data?.error || 'Gagal mengubah peran.' });
        return;
      }
      onEmployeesUpdated(data.employees);
      setActionMsg({ type: 'ok', text: `Peran karyawan diperbarui ke ${ROLE_LABELS[role]}.` });
    } catch {
      setActionMsg({ type: 'err', text: 'Gagal menghubungi server.' });
    }
  };

  const handleDeleteEmployee = async (emp: Employee) => {
    if (confirmDeleteId !== emp.id) {
      setConfirmDeleteId(emp.id);
      return;
    }
    setConfirmDeleteId(null);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/employees/${emp.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setActionMsg({ type: 'err', text: data?.error || 'Gagal menghapus karyawan.' });
        return;
      }
      onEmployeesUpdated(data.employees);
      setActionMsg({ type: 'ok', text: `Data karyawan "${emp.name}" dihapus.` });
    } catch {
      setActionMsg({ type: 'err', text: 'Gagal menghubungi server.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#6D5854]">
            <span>Total Produksi</span>
            <Package className="w-4 h-4 text-[#A34257]" />
          </div>
          <p className="text-2xl font-bold text-[#4D2F2D]">{totalPcs.toLocaleString('id-ID')} pcs</p>
          <p className="text-[11px] text-[#6D5854]">{production.length} transaksi produksi</p>
        </div>

        <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#6D5854]">
            <span>Total Biaya Jasa</span>
            <Hammer className="w-4 h-4 text-[#A34257]" />
          </div>
          <p className="text-2xl font-bold text-[#A34257]">{formatRupiah(totalJasa)}</p>
          <p className="text-[11px] text-[#6D5854]">Akumulasi upah perajin</p>
        </div>

        <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#6D5854]">
            <span>Total Nilai Produksi</span>
            <TrendingUp className="w-4 h-4 text-[#24724B]" />
          </div>
          <p className="text-2xl font-bold text-[#24724B]">{formatRupiah(totalNilai)}</p>
          <p className="text-[11px] text-[#6D5854]">Estimasi omzet barang jadi</p>
        </div>

        <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#6D5854]">
            <span>Karyawan Aktif</span>
            <Users className="w-4 h-4 text-[#9E630B]" />
          </div>
          <p className="text-2xl font-bold text-[#4D2F2D]">{activeEmployees.length} orang</p>
          <p className="text-[11px] text-[#9E630B]">
            {pendingEmployees.length > 0
              ? `${pendingEmployees.length} akun menunggu persetujuan`
              : 'Semua akun aktif & terverifikasi'}
          </p>
        </div>
      </div>

      {/* Google Drive Central Server Sync (leoiainjember15@gmail.com) */}
      {isManager && (
        <GoogleDriveServerPanel
          authToken={authToken}
          driveSyncMeta={driveSyncMeta}
          onDriveSyncMetaUpdated={onDriveSyncMetaUpdated}
          onWorkspaceRestored={onWorkspaceRestored}
          onOpenCalendar={onOpenCalendar}
        />
      )}

      {/* Pending Approvals Alert */}
      {isManager && pendingEmployees.length > 0 && (
        <section className="bg-[#FAF7F5] border border-[#9E630B]/50 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-[#9E630B]" />
            <div>
              <h3 className="text-base font-bold text-[#4D2F2D]">
                Persetujuan Akun Karyawan Baru ({pendingEmployees.length})
              </h3>
              <p className="text-xs text-[#6D5854]">
                Tetapkan peran sebelum karyawan dapat masuk (Owner tunggal tidak bisa diduplikasi).
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {pendingEmployees.map((emp) => (
              <div
                key={emp.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]"
              >
                <div>
                  <p className="text-sm font-bold text-[#4D2F2D]">{emp.name}</p>
                  <p className="text-xs text-[#6D5854]">
                    Username: <strong className="text-[#A34257]">@{emp.username}</strong> · HP:{' '}
                    {emp.phone}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={pendingRoleSelection[emp.id] || 'produksi'}
                    onChange={(e) =>
                      setPendingRoleSelection((prev) => ({
                        ...prev,
                        [emp.id]: e.target.value as UserRole,
                      }))
                    }
                    className="px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                  >
                    <option value="produksi">Tim Produksi</option>
                    <option value="konten">Tim Konten</option>
                    <option value="gudang">Kepala Gudang</option>
                    {isManager && <option value="admin">Admin Sistem</option>}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleApproveEmployee(emp.id, 'approve')}
                    className="px-3.5 py-2 text-xs font-bold bg-[#C4D6CC] text-[#4D2F2D] rounded-xl cursor-pointer flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Setujui</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleApproveEmployee(emp.id, 'reject')}
                    className="px-3 py-2 text-xs font-semibold bg-[#B83B44]/15 text-[#B83B44] border border-[#B83B44]/30 rounded-xl cursor-pointer flex items-center gap-1"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Tolak</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {actionMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            actionMsg.type === 'ok'
              ? 'bg-[#24724B]/10 border-[#24724B]/40 text-[#24724B]'
              : 'bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]'
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {/* Visual SVG Bar & Line Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#A34257]" />
                <span>Grafik Nilai Produksi per Karyawan</span>
              </h3>
              <p className="text-xs text-[#6D5854]">
                {chartShowAll
                  ? `Menampilkan seluruh ${chartStats.length} karyawan sesuai filter.`
                  : `Menampilkan ${chartStats.length} output teratas (dari ${filteredEmployeeStats.length} karyawan).`}
              </p>
            </div>
            {filteredEmployeeStats.length > 10 && (
              <button
                type="button"
                onClick={() => setChartShowAll((prev) => !prev)}
                className="px-2.5 py-1 text-[11px] font-semibold bg-[#F1ECE9] border border-[#D7CEC9] hover:border-[#A34257] text-[#A34257] rounded-lg cursor-pointer"
              >
                {chartShowAll ? 'Tampilkan Top 10' : `Lihat Semua (${filteredEmployeeStats.length})`}
              </button>
            )}
          </div>

          <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
            {chartStats.map((stat) => {
              const widthPct =
                stat.nilai > 0 ? Math.max(4, Math.round((stat.nilai / maxEmpNilai) * 100)) : 4;
              return (
                <div key={stat.employee.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => onSelectEmployee(stat.employee)}
                      className="font-semibold text-[#4D2F2D] hover:text-[#A34257] cursor-pointer text-left truncate pr-2"
                    >
                      {stat.employee.name}{' '}
                      <span className="text-[10px] font-normal text-[#6D5854]">
                        ({stat.employee.department})
                      </span>
                    </button>
                    <span className="text-[#A34257] font-bold shrink-0">
                      {formatRupiah(stat.nilai)}
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-[#F1ECE9] border border-[#D7CEC9] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#A34257] to-[#F7C6CE] transition-all duration-500"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {chartStats.length === 0 && (
              <p className="text-xs text-[#6D5854] py-6 text-center">
                Tidak ada karyawan sesuai filter pencarian.
              </p>
            )}
          </div>
        </section>

        <section className="lg:col-span-6 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#A34257]" />
              <span>Tren Produksi Harian &amp; Produk Terlaris</span>
            </h3>
            <p className="text-xs text-[#6D5854]">
              Grafik garis total pcs harian serta rekap model yang paling sering diproduksi.
            </p>
          </div>

          <div className="bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl p-3">
            {dailyTrend.length === 0 ? (
              <p className="text-xs text-[#6D5854] py-8 text-center">
                Belum ada data harian pada periode ini.
              </p>
            ) : (
              <svg viewBox="0 0 420 130" className="w-full h-32 overflow-visible">
                {[25, 55, 85, 110].map((y) => (
                  <line
                    key={y}
                    x1="12"
                    y1={y}
                    x2="408"
                    y2={y}
                    stroke="#D7CEC9"
                    strokeDasharray="3 3"
                  />
                ))}
                {(() => {
                  const maxY = Math.max(1, ...dailyTrend.map((d) => d.pcs));
                  const points = dailyTrend.map((d, i) => {
                    const x =
                      dailyTrend.length === 1
                        ? 210
                        : 24 + (i / (dailyTrend.length - 1)) * 372;
                    const y = 108 - (d.pcs / maxY) * 82;
                    return { x, y, ...d };
                  });
                  const poly = points.map((p) => `${p.x},${p.y}`).join(' ');
                  return (
                    <>
                      {points.length > 1 && (
                        <polyline
                          fill="none"
                          stroke="#A34257"
                          strokeWidth="2.5"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          points={poly}
                        />
                      )}
                      {points.map((p) => (
                        <g key={p.date}>
                          <circle cx={p.x} cy={p.y} r="4" fill="#E89EA9" stroke="#F1ECE9" strokeWidth="1.5" />
                          <text
                            x={p.x}
                            y={p.y - 8}
                            textAnchor="middle"
                            fill="#4D2F2D"
                            fontSize="9"
                            fontWeight="bold"
                          >
                            {p.pcs}
                          </text>
                          <text x={p.x} y="124" textAnchor="middle" fill="#6D5854" fontSize="8">
                            {p.date.slice(5)}
                          </text>
                        </g>
                      ))}
                    </>
                  );
                })()}
              </svg>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold text-[#4D2F2D] flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-[#9E630B]" />
              <span>Rekap Produk Paling Sering Diproduksi</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {topProducts.map((tp) => {
                const pct = Math.max(8, Math.round((tp.pcs / maxTopPcs) * 100));
                return (
                  <div
                    key={tp.productName}
                    className="p-2.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#4D2F2D] truncate pr-2">
                        {tp.productName}
                      </span>
                      <span className="font-bold text-[#A34257] shrink-0">{tp.pcs} pcs</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#FAF7F5] overflow-hidden">
                      <div className="h-full bg-[#C4D6CC]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Per-Employee Performance Table + Create / Edit / Assign Task Actions */}
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#A34257]" />
              <span>Data, Kinerja &amp; Penugasan Karyawan</span>
            </h3>
            <p className="text-xs text-[#6D5854]">
              Tambah atau edit profil karyawan, atur peran, dan berikan tugas langsung per orang.
            </p>
          </div>

          {isManager && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCreateEmployee}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-xl cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Tambah Karyawan</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenAddTask()}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#A34257] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#A34257]/50 rounded-xl cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Input Tugas</span>
              </button>

              <button
                type="button"
                disabled={filteredEmployeeStats.length === 0}
                onClick={() => void exportEmployeeSummaryExcel(filteredEmployeeStats)}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl cursor-pointer disabled:opacity-40"
                title="Ekspor rekap kinerja seluruh karyawan sesuai filter ke Excel"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Ekspor Excel Kinerja</span>
              </button>
            </div>
          )}
        </div>

        {/* Filter, Group & Search Bar for 100+ Employees */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl p-3">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={empSearch}
              onChange={(e) => {
                setEmpSearch(e.target.value);
                setEmpPage(1);
              }}
              placeholder="Cari nama, username, atau kelompok..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <select
              value={empRoleFilter}
              onChange={(e) => {
                setEmpRoleFilter(e.target.value as UserRole | 'all');
                setEmpPage(1);
              }}
              className="w-full px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] outline-none"
            >
              <option value="all">Semua Peran ({activeEmployees.length})</option>
              <option value="produksi">Tim Produksi</option>
              <option value="konten">Tim Konten</option>
              <option value="gudang">Kepala Gudang</option>
              <option value="admin">Admin Sistem</option>
              <option value="owner">Owner</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              value={empGroupFilter}
              onChange={(e) => {
                setEmpGroupFilter(e.target.value);
                setEmpPage(1);
              }}
              className="w-full px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] outline-none"
            >
              <option value="all">Semua Kelompok</option>
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              value={empPageSize}
              onChange={(e) => {
                setEmpPageSize(Number(e.target.value));
                setEmpPage(1);
              }}
              className="w-full px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] outline-none"
            >
              <option value={15}>15 / halaman</option>
              <option value={25}>25 / halaman</option>
              <option value={50}>50 / halaman</option>
              <option value={0}>Semua ({filteredEmployeeStats.length})</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                <th className="py-2.5 px-3">Karyawan</th>
                <th className="py-2.5 px-3">Kelompok / Tim</th>
                <th className="py-2.5 px-3">Peran</th>
                <th className="py-2.5 px-3">Hadir</th>
                <th className="py-2.5 px-3">Produksi</th>
                <th className="py-2.5 px-3">Total Jasa</th>
                <th className="py-2.5 px-3">Nilai Produksi</th>
                <th className="py-2.5 px-3">Progres Tugas</th>
                {isManager && <th className="py-2.5 px-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D7CEC9]">
              {paginatedEmployeeStats.map((s) => {
                const canDelete =
                  isManager &&
                  s.employee.userRole !== 'owner' &&
                  s.employee.id !== currentUser.id;

                return (
                  <tr key={s.employee.id} className="hover:bg-[#F1ECE9]/60">
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => onSelectEmployee(s.employee)}
                        className="flex items-center gap-2.5 text-left cursor-pointer group"
                      >
                        <img
                          src={s.employee.avatarUrl}
                          alt={s.employee.name}
                          className="w-9 h-9 rounded-full object-cover border border-[#A34257]/70 shrink-0"
                        />
                          <div>
                          <p className="font-bold text-[#4D2F2D] group-hover:text-[#A34257] transition-colors">
                            {s.employee.name}
                          </p>
                          <p className="text-[11px] text-[#6D5854]">
                            {s.employee.role}
                            {s.employee.tenure ? ` · ${s.employee.tenure}` : ''}
                            {s.employee.username ? ` · @${s.employee.username}` : ''}
                          </p>
                          {(s.employee.address || s.employee.performanceNote) && (
                            <p className="text-[10px] text-[#6D5854] truncate max-w-[210px]">
                              {[s.employee.performanceNote, s.employee.address].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-1 rounded-md bg-[#F1ECE9] border border-[#D7CEC9] text-[#4D2F2D] text-[11px] whitespace-nowrap">
                        {s.employee.department}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      {isManager && s.employee.userRole !== 'owner' ? (
                        <select
                          value={s.employee.userRole}
                          onChange={(e) =>
                            void handleRoleChange(s.employee.id, e.target.value as UserRole)
                          }
                          className="px-2.5 py-1.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                        >
                          <option value="produksi">Tim Produksi</option>
                          <option value="konten">Tim Konten</option>
                          <option value="gudang">Kepala Gudang</option>
                          {isManager && <option value="admin">Admin Sistem</option>}
                        </select>
                      ) : (
                        <span className="px-2.5 py-1 rounded-md bg-[#F2B6C0]/30 text-[#A34257] font-semibold">
                          {ROLE_LABELS[s.employee.userRole]}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-medium text-[#4D2F2D]">{s.presentDays} hr</td>
                    <td className="py-3 px-3 font-bold text-[#4D2F2D]">{s.pcs} pcs</td>
                    <td className="py-3 px-3 font-semibold text-[#A34257]">{formatRupiah(s.jasa)}</td>
                    <td className="py-3 px-3 font-semibold text-[#24724B]">
                      {formatRupiah(s.nilai)}
                    </td>
                    <td className="py-3 px-3 min-w-[130px]">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-[#4D2F2D]">
                          {s.doneTasks}/{s.totalTasks} tugas
                        </span>
                        <span className="text-[#6D5854]">{s.taskRate}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#F1ECE9] overflow-hidden">
                        <div className="h-full bg-[#C4D6CC]" style={{ width: `${s.taskRate}%` }} />
                      </div>
                    </td>
                    {isManager && (
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditEmployee(s.employee)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] hover:border-[#A34257] text-[#4D2F2D] hover:text-[#A34257] cursor-pointer"
                            title="Edit data karyawan"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenAddTask(s.employee.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F2B6C0]/30 border border-[#A34257]/40 text-[#A34257] hover:bg-[#F2B6C0] hover:text-[#3B2321] font-semibold cursor-pointer"
                            title={`Beri tugas ke ${s.employee.name}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Tugas</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void exportSingleEmployeeExcel({
                                employee: s.employee,
                                attendance: attendance.filter((a) => a.employeeId === s.employee.id),
                                production: production.filter((p) => p.employeeId === s.employee.id),
                                tasks: s.empTasks,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#24724B]/10 border border-[#24724B]/40 text-[#24724B] hover:bg-[#C4D6CC] hover:text-[#4D2F2D] font-semibold cursor-pointer"
                            title={`Ekspor absen & kinerja ${s.employee.name} ke Excel`}
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>Excel</span>
                          </button>

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteEmployee(s.employee)}
                              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border cursor-pointer ${
                                confirmDeleteId === s.employee.id
                                  ? 'bg-[#F2B6C0] text-[#4D2F2D] border-[#B83B44] font-bold'
                                  : 'bg-[#F1ECE9] text-[#6D5854] border-[#D7CEC9] hover:text-[#B83B44]'
                              }`}
                              title="Hapus karyawan"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {confirmDeleteId === s.employee.id && <span>Yakin?</span>}
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {paginatedEmployeeStats.length === 0 && (
                <tr>
                  <td colSpan={isManager ? 9 : 8} className="py-8 text-center text-xs text-[#6D5854]">
                    Tidak ada karyawan yang sesuai dengan filter pencarian.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        {totalEmpPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#D7CEC9] text-xs text-[#6D5854]">
            <span>
              Menampilkan {(safeEmpPage - 1) * empPageSize + 1}–
              {Math.min(safeEmpPage * empPageSize, filteredEmployeeStats.length)} dari{' '}
              {filteredEmployeeStats.length} karyawan
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeEmpPage <= 1}
                onClick={() => setEmpPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] text-[#4D2F2D] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2.5 font-semibold text-[#4D2F2D]">
                Hal. {safeEmpPage} / {totalEmpPages}
              </span>
              <button
                type="button"
                disabled={safeEmpPage >= totalEmpPages}
                onClick={() => setEmpPage((p) => Math.min(totalEmpPages, p + 1))}
                className="p-1.5 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] text-[#4D2F2D] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Per-Employee Task Details */}
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-[#A34257]" />
              <span>Rincian Tugas Tiap Karyawan</span>
            </h3>
            <p className="text-xs text-[#6D5854]">
              Pantau daftar tugas aktif dan progres pengerjaan masing-masing anggota tim.
            </p>
          </div>
          {isManager && (
            <button
              type="button"
              onClick={() => onOpenAddTask()}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Beri Tugas Baru</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {paginatedEmployeeStats.map((s) => (
            <div
              key={s.employee.id}
              className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectEmployee(s.employee)}
                    className="flex items-center gap-2 text-left cursor-pointer group min-w-0"
                  >
                    <img
                      src={s.employee.avatarUrl}
                      alt={s.employee.name}
                      className="w-8 h-8 rounded-full object-cover border border-[#A34257]/60 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#4D2F2D] group-hover:text-[#A34257] truncate">
                        {s.employee.name}
                      </p>
                      <p className="text-[10px] text-[#6D5854]">
                        {s.doneTasks}/{s.totalTasks} selesai ({s.taskRate}%)
                      </p>
                    </div>
                  </button>

                  {isManager && (
                    <button
                      type="button"
                      onClick={() => onOpenAddTask(s.employee.id)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-[#A34257] bg-[#FAF7F5] border border-[#A34257]/40 rounded-lg cursor-pointer shrink-0"
                    >
                      + Tugas
                    </button>
                  )}
                </div>

                {s.empTasks.length === 0 ? (
                  <p className="text-[11px] text-[#6D5854] italic">Belum ada tugas.</p>
                ) : (
                  <ul className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {s.empTasks.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center justify-between gap-2 text-[11px] bg-[#FAF7F5] px-2.5 py-1.5 rounded-lg"
                      >
                        <span
                          className={`truncate ${
                            t.status === 'selesai'
                              ? 'line-through text-[#6D5854]'
                              : 'text-[#4D2F2D]'
                          }`}
                        >
                          {t.title}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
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
          ))}
        </div>
      </section>

      {/* Latest Attendance & Production Feeds */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#A34257]" />
              <span>Absensi Terbaru (Foto &amp; Lokasi GPS)</span>
            </h3>
            <button
              type="button"
              disabled={attendance.length === 0}
              onClick={() => void exportAttendanceExcel(attendance)}
              className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg cursor-pointer disabled:opacity-40 shrink-0"
              title="Ekspor absensi ke Excel"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ekspor Excel</span>
            </button>
          </div>
          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {attendance.slice(0, 8).map((att) => (
              <div
                key={att.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={att.photoUrl}
                    alt={att.employeeName}
                    className="w-10 h-10 rounded-full object-cover border border-[#A34257]/60 shrink-0"
                  />
                  <div className="min-w-0 text-xs">
                    <p className="font-bold text-[#4D2F2D] truncate">
                      {att.employeeName} ·{' '}
                      <span className={att.type === 'masuk' ? 'text-[#24724B]' : 'text-[#9E630B]'}>
                        {att.type === 'masuk' ? 'Masuk' : 'Pulang'}
                      </span>
                    </p>
                    <p className="text-[11px] text-[#6D5854]">
                      {att.date}{' '}
                      {new Date(att.timestamp).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · Akurasi ±{att.accuracyMeters}m
                    </p>
                  </div>
                </div>
                <a
                  href={`https://www.google.com/maps?q=${att.latitude},${att.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-[#A34257] hover:underline flex items-center gap-1 shrink-0"
                >
                  <span>Peta</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
            {attendance.length === 0 && (
              <p className="text-xs text-[#6D5854] py-4 text-center">Belum ada absensi.</p>
            )}
          </div>
        </section>

        <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2">
              <Hammer className="w-4 h-4 text-[#A34257]" />
              <span>Produksi Terbaru</span>
            </h3>
            <button
              type="button"
              disabled={production.length === 0}
              onClick={() => void exportProductionExcel(production)}
              className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg cursor-pointer disabled:opacity-40 shrink-0"
              title="Ekspor produksi ke Excel"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ekspor Excel</span>
            </button>
          </div>
          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {production.slice(0, 8).map((prod) => (
              <div
                key={prod.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-[#4D2F2D] truncate">
                    {prod.employeeName} — {prod.productName}
                  </p>
                  <p className="text-[11px] text-[#6D5854]">
                    {prod.date} · {prod.qty} pcs · Kategori {prod.category}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-bold text-[#A34257]">{formatRupiah(prod.totalJasa)}</p>
                  <p className="text-[11px] text-[#24724B]">{formatRupiah(prod.totalNilai)}</p>
                </div>
              </div>
            ))}
            {production.length === 0 && (
              <p className="text-xs text-[#6D5854] py-4 text-center">Belum ada produksi.</p>
            )}
          </div>
        </section>
      </div>

      {/* Add / Edit Employee Modal */}
      <EmployeeFormModal
        isOpen={isEmpFormOpen}
        employeeToEdit={editingEmployee}
        currentUserRole={currentUser.role}
        authToken={authToken}
        onClose={handleCloseEmpForm}
        onSaved={(updatedEmps, updatedTasks) => {
          onEmployeesUpdated(updatedEmps);
          if (updatedTasks) onTasksUpdated(updatedTasks);
          setActionMsg({
            type: 'ok',
            text: editingEmployee
              ? 'Data karyawan berhasil diperbarui.'
              : 'Karyawan baru berhasil ditambahkan.',
          });
        }}
      />
    </div>
  );
};
