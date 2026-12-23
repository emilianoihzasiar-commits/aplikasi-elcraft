import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  History,
  Loader2,
  Lock,
  Search,
  X,
} from 'lucide-react';
import type { StockMovementRecord, StockMovementType } from '../types';
import { exportStockMovementsExcel } from '../utils/brosExportImport';

export const STOCK_MOVEMENT_META: Record<
  StockMovementType,
  { label: string; colorClass: string }
> = {
  in_procurement: {
    label: 'Masuk Kulakan',
    colorClass: 'text-[#24724B] border-[#24724B]/35 bg-[#24724B]/10',
  },
  in_initial: {
    label: 'Stok Awal',
    colorClass: 'text-[#24724B] border-[#24724B]/35 bg-[#24724B]/10',
  },
  adjust_in: {
    label: 'Tambah Manual',
    colorClass: 'text-[#24724B] border-[#24724B]/35 bg-[#24724B]/10',
  },
  adjust_out: {
    label: 'Kurang Manual',
    colorClass: 'text-[#B83B44] border-[#B83B44]/35 bg-[#B83B44]/10',
  },
  opname: {
    label: 'Stock Opname',
    colorClass: 'text-[#9E630B] border-[#9E630B]/35 bg-[#9E630B]/10',
  },
  edit: {
    label: 'Ubah Manual',
    colorClass: 'text-[#4D2F2D] border-[#D7CEC9] bg-[#F1ECE9]',
  },
  import: {
    label: 'Impor Excel',
    colorClass: 'text-[#A34257] border-[#A34257]/35 bg-[#A34257]/10',
  },
  delete: {
    label: 'Hapus Item',
    colorClass: 'text-[#B83B44] border-[#B83B44]/35 bg-[#B83B44]/10',
  },
};

const ARCHIVE_PAGE_SIZE = 500;

interface StockLedgerModalProps {
  open: boolean;
  onClose: () => void;
  authToken?: string;
  movements: StockMovementRecord[];
  totalCount?: number;
  filterMaterialId?: string | null;
  filterMaterialName?: string | null;
  onClearMaterialFilter?: () => void;
  onMovementsLoaded?: (movements: StockMovementRecord[], total?: number) => void;
}

export const StockLedgerModal: React.FC<StockLedgerModalProps> = ({
  open,
  onClose,
  authToken,
  movements,
  totalCount,
  filterMaterialId,
  filterMaterialName,
  onClearMaterialFilter,
  onMovementsLoaded,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [exporting, setExporting] = useState(false);

  const [extraMovements, setExtraMovements] = useState<StockMovementRecord[]>([]);
  const [serverTotal, setServerTotal] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingScoped, setLoadingScoped] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scopedMovements, setScopedMovements] = useState<StockMovementRecord[] | null>(null);
  const [scopedTotal, setScopedTotal] = useState<number | null>(null);

  // Merge base + loaded archive pages without duplicates (newest-first preserved)
  const mergedAll = useMemo(() => {
    const map = new Map<string, StockMovementRecord>();
    for (const m of movements) map.set(m.id, m);
    for (const m of extraMovements) {
      if (!map.has(m.id)) map.set(m.id, m);
    }
    return Array.from(map.values()).sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
  }, [movements, extraMovements]);

  // Reset archive error when closed
  useEffect(() => {
    if (!open) {
      setLoadError(null);
      return;
    }
    setServerTotal(typeof totalCount === 'number' ? totalCount : null);
  }, [open, totalCount]);

  // When filtering by a specific material, fetch full server history for that material
  useEffect(() => {
    if (!open || !filterMaterialId || !authToken) {
      setScopedMovements(null);
      setScopedTotal(null);
      return;
    }
    let cancelled = false;
    setLoadingScoped(true);
    setLoadError(null);
    const params = new URLSearchParams({
      materialId: filterMaterialId,
      offset: '0',
      limit: String(ARCHIVE_PAGE_SIZE),
    });
    fetch(`/api/stock-movements?${params.toString()}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || 'Gagal memuat arsip mutasi bahan.');
        if (cancelled) return;
        const rows = Array.isArray(data.stockMovements)
          ? (data.stockMovements as StockMovementRecord[])
          : [];
        setScopedMovements(rows);
        setScopedTotal(typeof data.total === 'number' ? data.total : rows.length);
      })
      .catch((err) => {
        if (!cancelled) {
          setScopedMovements(null);
          setScopedTotal(null);
          setLoadError(err instanceof Error ? err.message : 'Gagal memuat riwayat bahan.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingScoped(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, filterMaterialId, authToken]);

  const activeSource = filterMaterialId && scopedMovements ? scopedMovements : mergedAll;
  const effectiveTotal = filterMaterialId
    ? scopedTotal ?? activeSource.filter((m) => m.materialId === filterMaterialId).length
    : serverTotal ?? Math.max(totalCount ?? 0, mergedAll.length);
  const currentLoadedCount = filterMaterialId && scopedMovements ? scopedMovements.length : mergedAll.length;
  const hasMoreArchive = Boolean(authToken && currentLoadedCount < effectiveTotal);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeSource.filter((m) => {
      if (filterMaterialId && m.materialId !== filterMaterialId) return false;
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (!q) return true;
      return (
        m.materialName.toLowerCase().includes(q) ||
        m.barcode.toLowerCase().includes(q) ||
        m.actorName.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        (m.referenceId || '').toLowerCase().includes(q)
      );
    });
  }, [activeSource, filterMaterialId, typeFilter, search]);

  const totals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const r of filtered) {
      if (r.delta > 0) totalIn += r.delta;
      else if (r.delta < 0) totalOut += Math.abs(r.delta);
    }
    return {
      totalIn: Math.round(totalIn * 10000) / 10000,
      totalOut: Math.round(totalOut * 10000) / 10000,
      count: filtered.length,
    };
  }, [filtered]);

  if (!open) return null;

  const handleLoadMore = async () => {
    if (!authToken || loadingMore) return;
    setLoadingMore(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({
        offset: String(currentLoadedCount),
        limit: String(ARCHIVE_PAGE_SIZE),
      });
      if (filterMaterialId) params.set('materialId', filterMaterialId);

      const res = await fetch(`/api/stock-movements?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(data?.error || 'Gagal memuat arsip mutasi lebih lama.');
        return;
      }
      const incoming = Array.isArray(data.stockMovements)
        ? (data.stockMovements as StockMovementRecord[])
        : [];
      const nextTotal = typeof data.total === 'number' ? data.total : effectiveTotal;

      if (filterMaterialId && scopedMovements) {
        const map = new Map<string, StockMovementRecord>();
        for (const m of scopedMovements) map.set(m.id, m);
        for (const m of incoming) if (!map.has(m.id)) map.set(m.id, m);
        setScopedMovements(Array.from(map.values()));
        setScopedTotal(nextTotal);
      } else {
        const map = new Map<string, StockMovementRecord>();
        for (const m of mergedAll) map.set(m.id, m);
        for (const m of incoming) if (!map.has(m.id)) map.set(m.id, m);
        const merged = Array.from(map.values()).sort((a, b) =>
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        );
        setExtraMovements((prev) => {
          const em = new Map<string, StockMovementRecord>();
          for (const item of prev) em.set(item.id, item);
          for (const item of incoming) em.set(item.id, item);
          return Array.from(em.values());
        });
        setServerTotal(nextTotal);
        onMovementsLoaded?.(merged, nextTotal);
      }
    } catch {
      setLoadError('Gagal menghubungi server untuk memuat arsip mutasi.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleExport = async () => {
    if (exporting || filtered.length === 0) return;
    setExporting(true);
    try {
      await exportStockMovementsExcel(
        filtered,
        filterMaterialName || 'Semua_Bahan'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-ledger-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#D7CEC9] shrink-0">
          <div className="min-w-0">
            <h3
              id="stock-ledger-title"
              className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
            >
              <History className="w-5 h-5 text-[#A34257] shrink-0" />
              <span>Riwayat Mutasi Stok (Audit Trail Permanen)</span>
            </h3>
            <p className="text-xs text-[#6D5854] mt-0.5 flex items-center gap-1.5">
              <Lock className="w-3 h-3 text-[#24724B] shrink-0" />
              <span>Catatan bersifat permanen (hanya bisa ditambah, tidak dapat diubah atau dihapus).</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup riwayat mutasi"
            className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary & Filters */}
        <div className="px-5 py-3.5 border-b border-[#D7CEC9] bg-[#F1ECE9]/60 space-y-3 shrink-0">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-white border border-[#D7CEC9] px-3 py-2">
              <p className="text-[11px] text-[#6D5854]">Ditampilkan / Arsip</p>
              <p className="text-base font-bold text-[#4D2F2D] tabular-nums">
                {totals.count.toLocaleString('id-ID')}
                {effectiveTotal > currentLoadedCount && (
                  <span className="text-[11px] font-medium text-[#6D5854]">
                    {' '}
                    / {effectiveTotal.toLocaleString('id-ID')}
                  </span>
                )}
              </p>
            </div>
            <div className="rounded-xl bg-white border border-[#D7CEC9] px-3 py-2">
              <p className="text-[11px] text-[#6D5854]">Total Masuk</p>
              <p className="text-base font-bold text-[#24724B] tabular-nums">
                +{totals.totalIn.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="rounded-xl bg-white border border-[#D7CEC9] px-3 py-2">
              <p className="text-[11px] text-[#6D5854]">Total Keluar</p>
              <p className="text-base font-bold text-[#B83B44] tabular-nums">
                -{totals.totalOut.toLocaleString('id-ID')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari bahan, barcode, pelaku, alasan, atau kode ref..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <select
              aria-label="Filter jenis mutasi"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none cursor-pointer"
            >
              <option value="all">Semua Jenis</option>
              {(Object.keys(STOCK_MOVEMENT_META) as StockMovementType[]).map((key) => (
                <option key={key} value={key}>
                  {STOCK_MOVEMENT_META[key].label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={exporting || filtered.length === 0}
              onClick={() => void handleExport()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-white hover:bg-[#FAF7F5] border border-[#24724B]/40 text-[#24724B] cursor-pointer disabled:opacity-45 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exporting ? 'Mengekspor...' : 'Ekspor Excel'}</span>
            </button>
          </div>

          {filterMaterialId && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-white border border-[#A34257]/35 text-xs">
              <span className="text-[#4D2F2D] truncate">
                Menampilkan mutasi untuk:{' '}
                <strong className="text-[#A34257]">{filterMaterialName || filterMaterialId}</strong>
              </span>
              {onClearMaterialFilter && (
                <button
                  type="button"
                  onClick={onClearMaterialFilter}
                  className="text-[11px] font-semibold text-[#A34257] hover:underline cursor-pointer shrink-0"
                >
                  Lihat semua
                </button>
              )}
            </div>
          )}

          {loadError && (
            <div className="px-3 py-2 rounded-lg bg-[#B83B44]/10 border border-[#B83B44]/35 text-xs text-[#B83B44]">
              {loadError}
            </div>
          )}
        </div>

        {/* Records List */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loadingScoped ? (
            <div className="py-12 text-center text-xs text-[#6D5854] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#A34257]" />
              <span>Memuat riwayat mutasi bahan...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D7CEC9] bg-white px-4 py-12 text-center space-y-2">
              <History className="w-8 h-8 text-[#9A8783] mx-auto" />
              <p className="text-xs sm:text-sm text-[#6D5854]">
                Belum ada catatan mutasi stok yang cocok.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((m) => {
                const meta = STOCK_MOVEMENT_META[m.type] || STOCK_MOVEMENT_META.edit;
                const timeLabel = m.createdAt
                  ? new Date(m.createdAt).toLocaleString('id-ID', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '-';
                return (
                  <div
                    key={m.id}
                    className="rounded-xl border border-[#D7CEC9] bg-white p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${meta.colorClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-[#4D2F2D] truncate">
                          {m.materialName}
                        </span>
                        {m.barcode && (
                          <span className="text-[11px] font-mono text-[#6D5854]">
                            {m.barcode}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#4D2F2D] break-words">{m.reason}</p>
                      <p className="text-[11px] text-[#6D5854]">
                        {timeLabel} · Oleh{' '}
                        <span className="font-semibold text-[#4D2F2D]">{m.actorName}</span> (
                        {m.actorRole})
                        {m.referenceId ? (
                          <span className="font-mono text-[#9A8783]"> · Ref: {m.referenceId}</span>
                        ) : null}
                      </p>
                    </div>

                    <div className="sm:text-right shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-1 border-t sm:border-t-0 pt-2 sm:pt-0 border-[#F1ECE9]">
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          m.delta > 0
                            ? 'text-[#24724B]'
                            : m.delta < 0
                            ? 'text-[#B83B44]'
                            : 'text-[#6D5854]'
                        }`}
                      >
                        {m.delta > 0 ? `+${m.delta.toLocaleString('id-ID')}` : m.delta.toLocaleString('id-ID')}{' '}
                        {m.unit}
                      </span>
                      <span className="text-[11px] text-[#6D5854] tabular-nums">
                        {m.qtyBefore.toLocaleString('id-ID')} →{' '}
                        <strong className="text-[#4D2F2D]">
                          {m.qtyAfter.toLocaleString('id-ID')}
                        </strong>
                      </span>
                    </div>
                  </div>
                );
              })}

              {hasMoreArchive && (
                <div className="pt-3 text-center space-y-1.5">
                  <p className="text-[11px] text-[#6D5854] tabular-nums">
                    Menampilkan {currentLoadedCount.toLocaleString('id-ID')} dari{' '}
                    {effectiveTotal.toLocaleString('id-ID')} mutasi arsip.
                  </p>
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
                  >
                    {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {loadingMore
                        ? 'Memuat arsip lebih lama...'
                        : `Muat Lebih Lama (+${Math.min(
                            ARCHIVE_PAGE_SIZE,
                            effectiveTotal - currentLoadedCount
                          ).toLocaleString('id-ID')})`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
