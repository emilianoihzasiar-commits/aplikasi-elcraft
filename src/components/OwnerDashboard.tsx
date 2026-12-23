import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  Hammer,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  type AttendanceRecord,
  type AuthUser,
  type Employee,
  type MaterialStockItem,
  type ProcurementRecord,
  type ProductionRecord,
  type Task,
  type UserRole,
  type ViolationRecord,
} from '../types';
import { formatRupiah } from '../utils/periodFilter';
import {
  exportAttendanceExcel,
  exportEmployeeSummaryExcel,
  exportProductionExcel,
  exportSingleEmployeeExcel,
} from '../utils/brosExportImport';
import { EmployeeFormModal } from './EmployeeFormModal';
import { AvatarCircle } from './AvatarCircle';

interface OwnerDashboardProps {
  currentUser: AuthUser;
  authToken: string;
  employees: Employee[];
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
  violations: ViolationRecord[];
  procurement?: ProcurementRecord[];
  materials?: MaterialStockItem[];
  onSelectEmployee: (emp: Employee) => void;
  onEmployeesUpdated: (employees: Employee[]) => void;
  onTasksUpdated: (tasks: Task[]) => void;
  onOpenAddTask: (preselectedEmployeeId?: string) => void;
  onOpenAddViolation: (emp: Employee) => void;
  editingEmployeeExternal?: Employee | null;
  onClearEditingEmployeeExternal?: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  produksi: 'Tim Produksi',
  konten: 'Tim Konten',
  gudang: 'Tim Gudang',
};

const EMPLOYEE_GROUP_TABS: Array<{ id: UserRole | 'all'; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'produksi', label: 'Tim Produksi' },
  { id: 'konten', label: 'Tim Konten' },
  { id: 'admin', label: 'Admin' },
  { id: 'gudang', label: 'Tim Gudang' },
];

export const OwnerDashboard: React.FC<OwnerDashboardProps> = ({
  currentUser,
  authToken,
  employees,
  attendance,
  production,
  tasks,
  violations,
  procurement = [],
  materials = [],
  onSelectEmployee,
  onEmployeesUpdated,
  onTasksUpdated,
  onOpenAddTask,
  onOpenAddViolation,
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
  const [empPage, setEmpPage] = useState(1);
  const empPageSize = 15;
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
      const empViolations = violations.filter((v) => v.employeeId === emp.id);
      const violationPoints = empViolations.reduce((s, v) => s + v.points, 0);
      const violationPenalty = empViolations.reduce((s, v) => s + v.penaltyAmount, 0);
      const netJasa = Math.max(0, jasa - violationPenalty);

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
        violationPoints,
        violationPenalty,
        netJasa,
      };
    });
  }, [activeEmployees, attendance, production, tasks, violations]);

  // Period Financial Summary (Accounting View)
  const financialSummary = useMemo(() => {
    let totalPcs = 0;
    let totalNilai = 0;
    let totalHpp = 0;
    let totalJasaKotor = 0;
    for (const p of production) {
      totalPcs += p.qty;
      totalNilai += p.totalNilai;
      totalHpp += p.totalBiayaBahan || 0;
      totalJasaKotor += p.totalJasa;
    }

    const totalPotongan = violations.reduce((s, v) => s + v.penaltyAmount, 0);
    const activeIds = new Set(employeeStats.map((e) => e.employee.id));
    const archivedJasa = production.reduce(
      (s, p) => (activeIds.has(p.employeeId) ? s : s + p.totalJasa),
      0
    );
    const totalJasaBersih =
      employeeStats.reduce((s, e) => s + e.netJasa, 0) + archivedJasa;
    const unabsorbedPotongan = Math.max(
      0,
      employeeStats.reduce((s, e) => s + Math.max(0, e.violationPenalty - e.jasa), 0)
    );
    const totalLabaKotor = totalNilai - totalHpp - totalJasaBersih;
    const marginPct = totalNilai > 0 ? Math.round((totalLabaKotor / totalNilai) * 1000) / 10 : 0;

    let kulakanApproved = 0;
    let kulakanApprovedCount = 0;
    let kulakanPending = 0;
    let kulakanPendingCount = 0;
    for (const rec of procurement) {
      if (rec.status === 'rejected') continue;
      if (rec.status === 'pending') {
        kulakanPending += rec.totalPrice || 0;
        kulakanPendingCount += 1;
      } else {
        kulakanApproved += rec.totalPrice || 0;
        kulakanApprovedCount += 1;
      }
    }

    const stockValuation = materials.reduce((s, m) => {
      const unitCost = m.unitPrice || m.pricePerPcs || 0;
      return s + (m.quantity > 0 && unitCost > 0 ? m.quantity * unitCost : 0);
    }, 0);

    return {
      totalPcs,
      totalNilai,
      totalHpp,
      totalJasaKotor,
      totalPotongan,
      unabsorbedPotongan,
      totalJasaBersih,
      totalLabaKotor,
      marginPct,
      kulakanApproved,
      kulakanApprovedCount,
      kulakanPending,
      kulakanPendingCount,
      stockValuation,
    };
  }, [production, violations, employeeStats, procurement, materials]);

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

  const roleCounts = useMemo(() => {
    const counts: Record<UserRole | 'all', number> = {
      all: activeEmployees.length,
      owner: 0,
      admin: 0,
      produksi: 0,
      konten: 0,
      gudang: 0,
    };
    for (const e of activeEmployees) {
      counts[e.userRole] = (counts[e.userRole] || 0) + 1;
    }
    return counts;
  }, [activeEmployees]);

  const filteredEmployeeStats = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employeeStats.filter((s) => {
      if (empRoleFilter !== 'all' && s.employee.userRole !== empRoleFilter) return false;
      if (!q) return true;
      const roleLabel = ROLE_LABELS[s.employee.userRole] || '';
      return (
        s.employee.name.toLowerCase().includes(q) ||
        (s.employee.username || '').toLowerCase().includes(q) ||
        (s.employee.department || '').toLowerCase().includes(q) ||
        (s.employee.role || '').toLowerCase().includes(q) ||
        roleLabel.toLowerCase().includes(q) ||
        s.employee.userRole.toLowerCase().includes(q)
      );
    });
  }, [employeeStats, empSearch, empRoleFilter]);

  const totalEmpPages = Math.max(1, Math.ceil(filteredEmployeeStats.length / empPageSize));
  const safeEmpPage = Math.min(empPage, totalEmpPages);

  const tableTotals = useMemo(() => {
    let pcs = 0;
    let jasa = 0;
    let netJasa = 0;
    let nilai = 0;
    let violationPoints = 0;
    let violationPenalty = 0;
    for (const s of filteredEmployeeStats) {
      pcs += s.pcs;
      jasa += s.jasa;
      netJasa += s.netJasa;
      nilai += s.nilai;
      violationPoints += s.violationPoints;
      violationPenalty += s.violationPenalty;
    }
    return { pcs, jasa, netJasa, nilai, violationPoints, violationPenalty };
  }, [filteredEmployeeStats]);

  const paginatedEmployeeStats = useMemo(() => {
    const start = (safeEmpPage - 1) * empPageSize;
    return filteredEmployeeStats.slice(start, start + empPageSize);
  }, [filteredEmployeeStats, safeEmpPage]);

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
                    {isManager && <option value="admin">Admin</option>}
                    <option value="gudang">Tim Gudang</option>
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

      {/* Accounting Summary: Production Revenue, COGS, Net Payroll, Gross Profit & Purchases */}
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#A34257]" />
              <span>Ringkasan Keuangan &amp; Payroll Periode</span>
            </h3>
            <p className="text-xs text-[#6D5854]">
              Perhitungan otomatis dari produksi ter-ACC, potongan poin, kulakan di-ACC, dan nilai stok gudang.
            </p>
          </div>
          <p className="text-[11px] text-[#6D5854] tabular-nums">
            Total output: <strong className="text-[#4D2F2D]">{financialSummary.totalPcs} pcs</strong>
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:gap-y-4 sm:gap-x-6 border-t border-[#D7CEC9] pt-4">
          <div className="py-2 sm:py-0">
            <p className="text-[11px] text-[#6D5854]">Nilai Produksi (Est.)</p>
            <p className="text-lg font-bold text-[#24724B] tabular-nums mt-0.5">
              {formatRupiah(financialSummary.totalNilai)}
            </p>
            <p className="text-[10px] text-[#6D5854] mt-0.5">Pendapatan kotor produksi</p>
          </div>

          <div className="py-2 sm:py-0">
            <p className="text-[11px] text-[#6D5854]">HPP Bahan Terpakai</p>
            <p className="text-lg font-bold text-[#A34257] tabular-nums mt-0.5">
              {formatRupiah(financialSummary.totalHpp)}
            </p>
            <p className="text-[10px] text-[#6D5854] mt-0.5">Beban bahan baku produksi</p>
          </div>

          <div className="py-2 sm:py-0">
            <p className="text-[11px] text-[#6D5854]">Jasa Bersih Dibayar</p>
            <p className="text-lg font-bold text-[#A34257] tabular-nums mt-0.5">
              {formatRupiah(financialSummary.totalJasaBersih)}
            </p>
            <p className="text-[10px] text-[#6D5854] mt-0.5 tabular-nums">
              {financialSummary.totalPotongan > 0 ? (
                <>
                  Kotor {formatRupiah(financialSummary.totalJasaKotor)} ·{' '}
                  <span className="text-[#B83B44]">
                    Potongan -{formatRupiah(financialSummary.totalPotongan)}
                    {financialSummary.unabsorbedPotongan > 0
                      ? ` (sisa -${formatRupiah(financialSummary.unabsorbedPotongan)})`
                      : ''}
                  </span>
                </>
              ) : (
                `Kotor ${formatRupiah(financialSummary.totalJasaKotor)} · tanpa potongan`
              )}
            </p>
          </div>

          <div className="py-2 sm:py-0">
            <p className="text-[11px] text-[#6D5854]">Est. Laba Kotor</p>
            <p
              className={`text-lg font-bold tabular-nums mt-0.5 ${
                financialSummary.totalLabaKotor >= 0 ? 'text-[#24724B]' : 'text-[#B83B44]'
              }`}
            >
              {formatRupiah(financialSummary.totalLabaKotor)}
            </p>
            <p className="text-[10px] text-[#6D5854] mt-0.5 tabular-nums">
              {financialSummary.totalNilai > 0
                ? `Margin ${financialSummary.marginPct.toFixed(1)}%${
                    financialSummary.totalLabaKotor < 0 ? ' (rugi)' : ''
                  }`
                : 'Belum ada produksi'}
            </p>
          </div>

          <div className="py-2 sm:py-0">
            <p className="text-[11px] text-[#6D5854]">Belanja Kulakan (Di-ACC)</p>
            <p className="text-lg font-bold text-[#A34257] tabular-nums mt-0.5">
              {formatRupiah(financialSummary.kulakanApproved)}
            </p>
            <p className="text-[10px] text-[#6D5854] mt-0.5 tabular-nums">
              {financialSummary.kulakanApprovedCount} transaksi
              {financialSummary.kulakanPendingCount > 0
                ? ` · ${financialSummary.kulakanPendingCount} tunggu ACC`
                : ''}
            </p>
          </div>

          <div className="py-2 sm:py-0">
            <p className="text-[11px] text-[#6D5854]">Nilai Stok Gudang</p>
            <p className="text-lg font-bold text-[#4D2F2D] tabular-nums mt-0.5">
              {formatRupiah(financialSummary.stockValuation)}
            </p>
            <p className="text-[10px] text-[#6D5854] mt-0.5 tabular-nums">
              {materials.length} jenis bahan tercatat
            </p>
          </div>
        </div>
      </section>

      {/* Visual SVG Bar & Line Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#24724B]" />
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
                className="px-2.5 py-1 text-[11px] font-semibold bg-[#F1ECE9] border border-[#D7CEC9] hover:border-[#24724B] text-[#24724B] rounded-lg cursor-pointer"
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
                      className="font-semibold text-[#4D2F2D] hover:text-[#24724B] cursor-pointer text-left truncate pr-2"
                    >
                      {stat.employee.name}{' '}
                      <span className="text-[10px] font-normal text-[#6D5854]">
                        ({stat.employee.department})
                      </span>
                    </button>
                    <span className="text-[#24724B] font-bold shrink-0 tabular-nums">
                      {formatRupiah(stat.nilai)}
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-[#F1ECE9] border border-[#D7CEC9] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#24724B] transition-all duration-500"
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
      <section className="relative bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        {isManager && (
          <button
            type="button"
            disabled={filteredEmployeeStats.length === 0}
            onClick={() => void exportEmployeeSummaryExcel(filteredEmployeeStats)}
            className="absolute top-5 right-5 sm:top-6 sm:right-6 w-9 h-9 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl transition-colors cursor-pointer disabled:opacity-40"
            title="Ekspor rekap kinerja karyawan ke Excel"
            aria-label="Ekspor rekap kinerja karyawan ke Excel"
          >
            <Download className="w-4 h-4" />
          </button>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pr-12">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#A34257] shrink-0" />
              <span>Data, Kinerja &amp; Penugasan Karyawan</span>
            </h3>
            <p className="text-xs text-[#6D5854]">
              Tambah atau edit profil karyawan, atur peran, dan berikan tugas langsung per orang.
            </p>
          </div>

          {isManager && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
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
            </div>
          )}
        </div>

        {/* Employee Group Quick Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {EMPLOYEE_GROUP_TABS.map((tab) => {
            const active = empRoleFilter === tab.id;
            const count = roleCounts[tab.id] || 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setEmpRoleFilter(tab.id);
                  setEmpPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#A34257] text-white border-[#A34257]'
                    : 'bg-[#F1ECE9] text-[#4D2F2D] border-[#D7CEC9] hover:border-[#A34257]/50'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-[#FAF7F5] text-[#6D5854]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Single Unified Search Bar */}
        <div className="flex items-center gap-1.5 bg-[#F1ECE9] border border-[#D7CEC9] focus-within:border-[#A34257] focus-within:bg-[#FAF7F5] rounded-xl pl-3 pr-2 py-1.5 transition-colors">
          <Search className="w-4 h-4 text-[#6D5854] shrink-0 pointer-events-none" />
          <input
            type="text"
            value={empSearch}
            onChange={(e) => {
              setEmpSearch(e.target.value);
              setEmpPage(1);
            }}
            placeholder="Cari nama, username, posisi, kelompok, atau divisi..."
            aria-label="Cari nama, username, posisi, kelompok, atau divisi"
            className="flex-1 min-w-0 bg-transparent py-1 text-xs sm:text-sm text-[#4D2F2D] placeholder:text-[#9A8783] outline-none"
          />
          {empSearch && (
            <button
              type="button"
              onClick={() => {
                setEmpSearch('');
                setEmpPage(1);
              }}
              aria-label="Hapus pencarian"
              title="Hapus pencarian"
              className="w-7 h-7 flex items-center justify-center rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#E8E0DC] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1160px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                <th className="py-2.5 px-3">Karyawan</th>
                <th className="py-2.5 px-3">Kelompok / Tim</th>
                <th className="py-2.5 px-3">Peran</th>
                <th className="py-2.5 px-3 text-right">Hadir</th>
                <th className="py-2.5 px-3 text-right">Produksi</th>
                <th className="py-2.5 px-3 text-right">Jasa Kotor</th>
                <th className="py-2.5 px-3 text-right">Jasa Bersih</th>
                <th className="py-2.5 px-3 text-right">Nilai Produksi</th>
                <th className="py-2.5 px-3">Progres Tugas</th>
                <th className="py-2.5 px-3 text-right">Poin</th>
                {isManager && <th className="py-2.5 px-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D7CEC9]">
              {paginatedEmployeeStats.map((s) => {
                const canDelete =
                  isManager &&
                  s.employee.userRole !== 'owner' &&
                  s.employee.id !== currentUser.id;
                const canPenalize =
                  isManager &&
                  s.employee.userRole !== 'owner' &&
                  !(
                    currentUser.role === 'admin' &&
                    (s.employee.id === currentUser.id || s.employee.userRole === 'admin')
                  );

                return (
                  <tr key={s.employee.id} className="hover:bg-[#F1ECE9]/60">
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => onSelectEmployee(s.employee)}
                        className="flex items-center gap-2.5 text-left cursor-pointer group"
                      >
                        <AvatarCircle
                          src={s.employee.avatarUrl}
                          name={s.employee.name}
                          className="w-9 h-9 border border-[#A34257]/70 text-xs"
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
                    <td className="py-3 px-3 text-[#4D2F2D] text-[11px] whitespace-nowrap">
                      {s.employee.department === 'Admin Sistem'
                        ? 'Admin'
                        : s.employee.department || ROLE_LABELS[s.employee.userRole]}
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
                          {isManager && <option value="admin">Admin</option>}
                          <option value="gudang">Tim Gudang</option>
                        </select>
                      ) : (
                        <span className="text-[#A34257] font-semibold">
                          {ROLE_LABELS[s.employee.userRole]}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-medium text-[#4D2F2D] tabular-nums whitespace-nowrap">
                      {s.presentDays} hr
                    </td>
                    <td className="py-3 px-3 text-right font-bold text-[#4D2F2D] tabular-nums whitespace-nowrap">
                      {s.pcs} pcs
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-[#A34257] tabular-nums whitespace-nowrap">
                      {formatRupiah(s.jasa)}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                      <p className="font-bold text-[#24724B]">{formatRupiah(s.netJasa)}</p>
                      {s.violationPenalty > 0 && (
                        <p className="text-[10px] text-[#B83B44]">
                          -{formatRupiah(s.violationPenalty)}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-[#24724B] tabular-nums whitespace-nowrap">
                      {formatRupiah(s.nilai)}
                    </td>
                    <td className="py-3 px-3 min-w-[130px]">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-[#4D2F2D] tabular-nums">
                          {s.doneTasks}/{s.totalTasks} tugas
                        </span>
                        <span className="text-[#6D5854] tabular-nums">{s.taskRate}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#F1ECE9] overflow-hidden">
                        <div className="h-full bg-[#24724B]" style={{ width: `${s.taskRate}%` }} />
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectEmployee(s.employee)}
                        className="text-right cursor-pointer group"
                        title="Lihat riwayat poin pelanggaran"
                      >
                        {s.violationPoints > 0 ? (
                          <>
                            <p className="font-bold text-[#B83B44] group-hover:underline tabular-nums">
                              -{s.violationPoints} poin
                            </p>
                            <p className="text-[10px] text-[#B83B44]/85 tabular-nums">
                              {formatRupiah(s.violationPenalty)}
                            </p>
                          </>
                        ) : (
                          <span className="text-[#6D5854] tabular-nums">0</span>
                        )}
                      </button>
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

                          {canPenalize && (
                            <button
                              type="button"
                              onClick={() => onOpenAddViolation(s.employee)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#B83B44]/10 border border-[#B83B44]/35 text-[#B83B44] hover:bg-[#B83B44] hover:text-white font-semibold cursor-pointer whitespace-nowrap"
                              title={`Beri poin pelanggaran ke ${s.employee.name} (-1 = Rp 10.000)`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Poin</span>
                            </button>
                          )}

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
                                violationPoints: s.violationPoints,
                                violationPenalty: s.violationPenalty,
                              })
                            }
                            className="inline-flex items-center justify-center p-1.5 rounded-lg bg-[#24724B]/10 border border-[#24724B]/40 text-[#24724B] hover:bg-[#C4D6CC] hover:text-[#4D2F2D] transition-colors cursor-pointer"
                            title={`Ekspor absen & kinerja ${s.employee.name} ke Excel`}
                            aria-label={`Ekspor absen & kinerja ${s.employee.name} ke Excel`}
                          >
                            <Download className="w-3.5 h-3.5" />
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
                  <td colSpan={isManager ? 11 : 10} className="py-8 text-center text-xs text-[#6D5854]">
                    Tidak ada karyawan yang sesuai dengan filter pencarian.
                  </td>
                </tr>
              )}
            </tbody>
            {filteredEmployeeStats.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-[#D7CEC9] bg-[#F1ECE9] text-[#4D2F2D]">
                  <td colSpan={4} className="py-2.5 px-3 font-bold">
                    Total ({filteredEmployeeStats.length} karyawan)
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                    {tableTotals.pcs} pcs
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#A34257] tabular-nums whitespace-nowrap">
                    {formatRupiah(tableTotals.jasa)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#24724B] tabular-nums whitespace-nowrap">
                    {formatRupiah(tableTotals.netJasa)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#24724B] tabular-nums whitespace-nowrap">
                    {formatRupiah(tableTotals.nilai)}
                  </td>
                  <td className="py-2.5 px-3" />
                  <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                    {tableTotals.violationPoints > 0 ? (
                      <span className="text-[#B83B44]">
                        -{tableTotals.violationPoints} ({formatRupiah(tableTotals.violationPenalty)})
                      </span>
                    ) : (
                      <span className="text-[#6D5854]">0</span>
                    )}
                  </td>
                  {isManager && <td className="py-2.5 px-3" />}
                </tr>
              </tfoot>
            )}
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
                    <AvatarCircle
                      src={s.employee.avatarUrl}
                      name={s.employee.name}
                      className="w-8 h-8 border border-[#A34257]/60 text-[11px]"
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
          ))}
        </div>
      </section>

      {/* Latest Attendance & Production Feeds */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2 min-w-0">
              <Clock className="w-4 h-4 text-[#A34257] shrink-0" />
              <span>Absensi Terbaru (Foto Real-Time)</span>
            </h3>
            <button
              type="button"
              disabled={attendance.length === 0}
              onClick={() => void exportAttendanceExcel(attendance)}
              className="w-8 h-8 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg transition-colors cursor-pointer disabled:opacity-40 shrink-0"
              title="Ekspor absensi ke Excel"
              aria-label="Ekspor absensi ke Excel"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {attendance.slice(0, 8).map((att) => (
              <div
                key={att.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <AvatarCircle
                    src={att.photoUrl}
                    name={att.employeeName}
                    className="w-10 h-10 border border-[#A34257]/60 text-xs"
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
                      · Kamera Langsung
                    </p>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-[#24724B]/10 text-[#24724B] text-[10px] font-semibold shrink-0">
                  Real-Time
                </span>
              </div>
            ))}
            {attendance.length === 0 && (
              <p className="text-xs text-[#6D5854] py-4 text-center">Belum ada absensi.</p>
            )}
          </div>
        </section>

        <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2 min-w-0">
              <Hammer className="w-4 h-4 text-[#A34257] shrink-0" />
              <span>Produksi Terbaru</span>
            </h3>
            <button
              type="button"
              disabled={production.length === 0}
              onClick={() => void exportProductionExcel(production)}
              className="w-8 h-8 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-lg transition-colors cursor-pointer disabled:opacity-40 shrink-0"
              title="Ekspor produksi ke Excel"
              aria-label="Ekspor produksi ke Excel"
            >
              <Download className="w-3.5 h-3.5" />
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
