import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Image as ImageIcon,
  Layers,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { AuthUser, ProductionRecord } from '../types';
import { formatRupiah, formatTimeOnlyIndo } from '../utils/periodFilter';
import { exportProductionExcel } from '../utils/brosExportImport';

interface ProductionPanelProps {
  currentUser: AuthUser;
  production: ProductionRecord[];
  onOpenTasksTab: () => void;
  onOpenAddTask?: () => void;
  onOpenProposeProduction?: () => void;
}

function formatDateShort(dateStr: string): string {
  const iso = dateStr.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    }
  }
  return dateStr || '-';
}

export const ProductionPanel: React.FC<ProductionPanelProps> = ({
  currentUser,
  production,
  onOpenTasksTab,
  onOpenAddTask,
  onOpenProposeProduction,
}) => {
  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const canSeeAllEmployees = isManager || currentUser.role === 'gudang';
  const [inspectRecord, setInspectRecord] = useState<ProductionRecord | null>(null);
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const hasMultipleEmployees = useMemo(() => {
    const set = new Set<string>();
    for (const r of production) {
      if (r.employeeName.trim()) set.add(r.employeeName.trim());
      if (set.size > 1) return true;
    }
    return false;
  }, [production]);

  const showEmployeeHint = canSeeAllEmployees || hasMultipleEmployees;
  const hasActiveFilter = Boolean(search.trim() || dateFilter);

  const filteredProduction = useMemo(() => {
    const q = search.trim().toLowerCase();
    return production.filter((rec) => {
      if (dateFilter && rec.date.slice(0, 10) !== dateFilter) {
        return false;
      }
      if (q) {
        const haystack = [
          rec.employeeName,
          rec.productName,
          rec.category || '',
          rec.date,
          formatDateShort(rec.date),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [production, search, dateFilter]);

  const resetFilters = () => {
    setSearch('');
    setDateFilter('');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(filteredProduction.length / pageSize));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  useEffect(() => {
    if (!inspectRecord) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectRecord(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectRecord]);

  const totals = useMemo(() => {
    let qty = 0;
    let jasa = 0;
    let hpp = 0;
    let nilai = 0;
    for (const r of filteredProduction) {
      qty += r.qty;
      jasa += r.totalJasa;
      hpp += r.totalBiayaBahan || 0;
      nilai += r.totalNilai;
    }
    return { qty, jasa, hpp, nilai, grossProfit: nilai - hpp - jasa };
  }, [filteredProduction]);

  const paginatedProduction = filteredProduction.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      {/* Quick task actions */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {isManager && onOpenAddTask && (
          <button
            type="button"
            onClick={onOpenAddTask}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Beri Tugas Baru</span>
          </button>
        )}
        {!isManager && onOpenProposeProduction && (
          <button
            type="button"
            onClick={onOpenProposeProduction}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ajukan Produksi</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenTasksTab}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#FAF7F5] hover:bg-[#F1ECE9] text-[#4D2F2D] border border-[#D7CEC9] rounded-xl cursor-pointer"
        >
          <ClipboardList className="w-3.5 h-3.5 text-[#A34257]" />
          <span>Buka Tab Tugas</span>
        </button>
      </div>

      {/* Full-width Read-only Production Log Table */}
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#A34257] shrink-0" />
              <span>
                Daftar Hasil Produksi ({filteredProduction.length}
                {hasActiveFilter ? ` / ${production.length}` : ''})
              </span>
            </h3>
            <p className="text-xs text-[#6D5854]">
              Diisi otomatis dari item tugas produksi yang telah di-ACC oleh Owner atau Admin.
            </p>
          </div>
          <button
            type="button"
            disabled={filteredProduction.length === 0}
            onClick={() => void exportProductionExcel(filteredProduction)}
            className="w-9 h-9 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            title="Ekspor daftar hasil produksi ke Excel"
            aria-label="Ekspor daftar hasil produksi ke Excel"
          >
            <Download className="w-4 h-4" />
          </button>
        </div>

        {/* Single Unified Search Bar */}
        <div className="flex items-center gap-1.5 bg-[#F1ECE9] border border-[#D7CEC9] focus-within:border-[#A34257] focus-within:bg-[#FAF7F5] rounded-xl pl-3 pr-1.5 py-1.5 transition-colors">
          <Search className="w-4 h-4 text-[#6D5854] shrink-0 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={
              showEmployeeHint
                ? 'Cari karyawan, produk, atau tanggal...'
                : 'Cari produk atau tanggal...'
            }
            aria-label={
              showEmployeeHint
                ? 'Cari karyawan, produk, atau tanggal'
                : 'Cari produk atau tanggal'
            }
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

          {dateFilter && (
            <span className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-lg bg-[#A34257]/12 border border-[#A34257]/30 text-[#A34257] text-[11px] font-semibold whitespace-nowrap shrink-0">
              <span>{formatDateShort(dateFilter)}</span>
              <button
                type="button"
                onClick={() => {
                  setDateFilter('');
                  setPage(1);
                }}
                aria-label="Hapus filter tanggal"
                title="Hapus filter tanggal"
                className="p-0.5 rounded hover:bg-[#A34257]/20 transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}

          <div className="relative shrink-0 w-8 h-8 rounded-lg overflow-hidden">
            <input
              type="date"
              aria-label="Pilih tanggal produksi"
              title="Filter tanggal produksi"
              value={dateFilter}
              onClick={(e) => {
                try {
                  if (window.self === window.top) {
                    (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                  }
                } catch {
                  // ignore if picker is already open or unsupported
                }
              }}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setPage(1);
              }}
              className="peer absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:p-0 [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:cursor-pointer"
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none w-8 h-8 flex items-center justify-center rounded-lg border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#A34257]/40 ${
                dateFilter
                  ? 'bg-[#A34257] text-white border-[#A34257]'
                  : 'bg-[#FAF7F5] text-[#6D5854] border-[#D7CEC9] peer-hover:text-[#4D2F2D] peer-hover:border-[#A34257]/50'
              }`}
            >
              <Calendar className="w-4 h-4" />
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                <th className="py-2.5 px-3">Tanggal</th>
                <th className="py-2.5 px-3">Karyawan</th>
                <th className="py-2.5 px-3">Produk</th>
                <th className="py-2.5 px-3">Kategori</th>
                <th className="py-2.5 px-3 text-right">Qty</th>
                <th className="py-2.5 px-3 text-right">Total Jasa</th>
                <th className="py-2.5 px-3 text-right">HPP Bahan</th>
                <th className="py-2.5 px-3 text-right">Nilai Produksi</th>
                <th className="py-2.5 px-3">Sumber / Bukti</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D7CEC9]">
              {paginatedProduction.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[#6D5854]">
                    {hasActiveFilter ? (
                      <div className="space-y-2">
                        <p>Tidak ada hasil produksi yang cocok dengan filter yang dipilih.</p>
                        <button
                          type="button"
                          onClick={resetFilters}
                          className="text-xs font-semibold text-[#A34257] hover:underline cursor-pointer"
                        >
                          Reset Filter
                        </button>
                      </div>
                    ) : (
                      'Belum ada hasil produksi pada periode ini. Hasil produksi akan muncul otomatis setelah item tugas di-ACC di tab Tugas.'
                    )}
                  </td>
                </tr>
              ) : (
                paginatedProduction.map((rec) => (
                  <tr key={rec.id} className="hover:bg-[#F1ECE9]/60">
                    <td className="py-2.5 px-3 text-[#4D2F2D] tabular-nums whitespace-nowrap">
                      <span className="block">{formatDateShort(rec.date)}</span>
                      {formatTimeOnlyIndo(rec.timestamp) && (
                        <span className="block text-[10px] text-[#6D5854]">
                          {formatTimeOnlyIndo(rec.timestamp)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#4D2F2D]">
                      {rec.employeeName}
                    </td>
                    <td className="py-2.5 px-3 text-[#4D2F2D]">
                      <p className="font-medium">{rec.productName}</p>
                      {rec.notes && (
                        <p className="text-[10px] text-[#6D5854] truncate max-w-[260px]">
                          {rec.notes}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[#6D5854] whitespace-nowrap">
                      {rec.category}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#4D2F2D] tabular-nums whitespace-nowrap">
                      {rec.qty} pcs
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#A34257] tabular-nums whitespace-nowrap">
                      {formatRupiah(rec.totalJasa)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-medium text-[#A34257] tabular-nums whitespace-nowrap">
                      {formatRupiah(rec.totalBiayaBahan || 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#24724B] tabular-nums whitespace-nowrap">
                      {formatRupiah(rec.totalNilai)}
                    </td>
                    <td className="py-2.5 px-3">
                      {rec.source === 'task-acc' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#24724B] whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Ter-ACC</span>
                        </span>
                      ) : rec.photoUrl ? (
                        <button
                          type="button"
                          onClick={() => setInspectRecord(rec)}
                          className="inline-flex items-center gap-1 text-[#A34257] hover:underline cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>Foto</span>
                        </button>
                      ) : (
                        <span className="text-[#6D5854] text-[11px]">Riwayat</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredProduction.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-[#D7CEC9] bg-[#F1ECE9] text-[#4D2F2D]">
                  <td colSpan={4} className="py-2.5 px-3 font-bold">
                    Total {hasActiveFilter ? 'Hasil Filter' : 'Periode'} ({filteredProduction.length} catatan)
                    <span
                      className={`ml-2 text-[11px] font-semibold tabular-nums ${
                        totals.grossProfit >= 0 ? 'text-[#24724B]' : 'text-[#B83B44]'
                      }`}
                    >
                      · Est. Laba Kotor: {formatRupiah(totals.grossProfit)}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                    {totals.qty} pcs
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#A34257] tabular-nums whitespace-nowrap">
                    {formatRupiah(totals.jasa)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#A34257] tabular-nums whitespace-nowrap">
                    {formatRupiah(totals.hpp)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#24724B] tabular-nums whitespace-nowrap">
                    {formatRupiah(totals.nilai)}
                  </td>
                  <td className="py-2.5 px-3" />
                </tr>
              </tfoot>
            )}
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
                aria-label="Halaman sebelumnya"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={page === totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                aria-label="Halaman berikutnya"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Historical Production Proof Photo Lightbox */}
      {inspectRecord && inspectRecord.photoUrl && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInspectRecord(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Foto bukti produksi ${inspectRecord.productName}`}
        >
          <div
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl max-w-md w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#D7CEC9]">
              <div>
                <p className="text-sm font-bold text-[#4D2F2D]">{inspectRecord.productName}</p>
                <p className="text-xs text-[#6D5854]">
                  {inspectRecord.employeeName} · {inspectRecord.qty} pcs ({inspectRecord.date})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRecord(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
                aria-label="Tutup foto"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <img
                src={inspectRecord.photoUrl}
                alt={inspectRecord.productName}
                referrerPolicy="no-referrer"
                className="w-full max-h-80 object-cover rounded-xl border border-[#D7CEC9]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
