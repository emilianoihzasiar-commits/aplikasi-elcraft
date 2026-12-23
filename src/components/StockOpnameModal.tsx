import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Minus,
  Plus,
  ScanBarcode,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { MaterialStockItem, StockMovementRecord } from '../types';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { FormattedNumberInput } from './FormattedNumberInput';

interface OpnameRow {
  materialId: string;
  physicalQty: string;
  reason: string;
}

interface StockOpnameModalProps {
  open: boolean;
  onClose: () => void;
  authToken: string;
  materials: MaterialStockItem[];
  onSaved: (
    updatedMaterials: MaterialStockItem[],
    updatedMovements: StockMovementRecord[],
    summary: { batchRef: string; checkedCount: number; changedCount: number }
  ) => void;
}

export const StockOpnameModal: React.FC<StockOpnameModalProps> = ({
  open,
  onClose,
  authToken,
  materials,
  onSaved,
}) => {
  const [rows, setRows] = useState<OpnameRow[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [globalNote, setGlobalNote] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const materialsById = useMemo(() => {
    const map = new Map<string, MaterialStockItem>();
    for (const m of materials) map.set(m.id, m);
    return map;
  }, [materials]);

  const materialsByBarcode = useMemo(() => {
    const map = new Map<string, MaterialStockItem>();
    for (const m of materials) {
      if (m.barcode.trim()) map.set(m.barcode.trim().toLowerCase(), m);
    }
    return map;
  }, [materials]);

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const addedIds = new Set(rows.map((r) => r.materialId));
    return materials
      .filter((m) => {
        if (addedIds.has(m.id)) return false;
        return (
          m.name.toLowerCase().includes(q) ||
          (m.variant || '').toLowerCase().includes(q) ||
          m.barcode.toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
  }, [materials, rows, searchQuery]);

  if (!open) return null;

  const upsertRowFromScan = (item: MaterialStockItem, incrementIfPresent: boolean) => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.materialId === item.id);
      if (idx >= 0) {
        if (!incrementIfPresent) return prev;
        const currentNum = Number(prev[idx].physicalQty);
        const nextNum = Number.isFinite(currentNum) ? currentNum + 1 : 1;
        const next = [...prev];
        next[idx] = { ...next[idx], physicalQty: String(Math.round(nextNum * 100) / 100) };
        return next;
      }
      return [
        {
          materialId: item.id,
          physicalQty: incrementIfPresent ? '1' : String(item.quantity),
          reason: '',
        },
        ...prev,
      ];
    });
  };

  const handleScanCode = (code: string) => {
    const cleaned = code.trim().toLowerCase();
    const matched = materialsByBarcode.get(cleaned);
    if (!matched) {
      setScanFeedback(`Barcode "${code}" tidak ditemukan di stok gudang.`);
      setError(`Barcode "${code}" belum terdaftar di master stok.`);
      return;
    }
    setError(null);
    const alreadyExists = rows.some((r) => r.materialId === matched.id);
    upsertRowFromScan(matched, alreadyExists);
    setScanFeedback(
      alreadyExists
        ? `+1 dihitung: ${matched.name}`
        : `Ditambahkan: ${matched.name} (sistem: ${matched.quantity} ${matched.unit})`
    );
  };

  const handleAddSingle = (item: MaterialStockItem) => {
    setError(null);
    upsertRowFromScan(item, false);
    setSearchQuery('');
    searchInputRef.current?.focus();
  };

  const handleLoadAll = () => {
    setError(null);
    const existingIds = new Set(rows.map((r) => r.materialId));
    const missing = materials
      .filter((m) => !existingIds.has(m.id))
      .map((m) => ({
        materialId: m.id,
        physicalQty: String(m.quantity),
        reason: '',
      }));
    if (missing.length === 0) return;
    setRows((prev) => [...prev, ...missing]);
  };

  const updateRow = (materialId: string, patch: Partial<OpnameRow>) => {
    setRows((prev) => prev.map((r) => (r.materialId === materialId ? { ...r, ...patch } : r)));
  };

  const adjustRowQty = (materialId: string, delta: number) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.materialId !== materialId) return r;
        const curr = Number(r.physicalQty);
        const next = Math.max(0, Math.round(((Number.isFinite(curr) ? curr : 0) + delta) * 100) / 100);
        return { ...r, physicalQty: String(next) };
      })
    );
  };

  const removeRow = (materialId: string) => {
    setRows((prev) => prev.filter((r) => r.materialId !== materialId));
  };

  const stats = rows.reduce(
    (acc, r) => {
      const mat = materialsById.get(r.materialId);
      if (!mat) return acc;
      const phys = Number(r.physicalQty);
      if (!Number.isFinite(phys) || phys < 0) return acc;
      const diff = Math.round((phys - mat.quantity) * 100) / 100;
      acc.checked += 1;
      if (diff !== 0) acc.changed += 1;
      if (diff > 0) acc.surplus += diff;
      if (diff < 0) acc.shortage += Math.abs(diff);
      return acc;
    },
    { checked: 0, changed: 0, surplus: 0, shortage: 0 }
  );

  const handleClose = () => {
    if (saving) return;
    setIsScannerOpen(false);
    setError(null);
    setScanFeedback(null);
    onClose();
  };

  const handleSave = async () => {
    if (saving || rows.length === 0) return;

    const entries: Array<{ materialId: string; physicalQty: number; reason?: string }> = [];
    for (const r of rows) {
      const parsed = Number(r.physicalQty);
      if (!Number.isFinite(parsed) || parsed < 0) {
        const mat = materialsById.get(r.materialId);
        setError(`Jumlah fisik untuk "${mat?.name || 'item'}" harus angka 0 atau lebih.`);
        return;
      }
      entries.push({
        materialId: r.materialId,
        physicalQty: Math.round(parsed * 100) / 100,
        ...(r.reason.trim() ? { reason: r.reason.trim() } : {}),
      });
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/materials/opname', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          entries,
          note: globalNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Gagal menyimpan hasil stock opname.');
        return;
      }
      setRows([]);
      setGlobalNote('');
      setSearchQuery('');
      setScanFeedback(null);
      onSaved(data.materials || [], data.stockMovements || [], {
        batchRef: data.batchRef || 'OPN',
        checkedCount: Number(data.checkedCount) || entries.length,
        changedCount: Number(data.changedCount) || 0,
      });
      onClose();
    } catch {
      setError('Gagal terhubung ke server. Periksa koneksi Anda.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[65] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-opname-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) handleClose();
        }}
      >
        <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#D7CEC9] shrink-0">
            <div>
              <h3
                id="stock-opname-title"
                className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
              >
                <ClipboardCheck className="w-5 h-5 text-[#A34257]" />
                <span>Stock Opname Cepat</span>
              </h3>
              <p className="text-xs text-[#6D5854] mt-0.5">
                Scan barcode atau cari bahan untuk membandingkan stok sistem dengan hitung fisik. Setiap selisih otomatis tercatat permanen di Riwayat Mutasi.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={handleClose}
              aria-label="Tutup stock opname"
              className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Search & Scan Toolbar */}
          <div className="px-5 py-3.5 bg-[#F1ECE9]/60 border-b border-[#D7CEC9] space-y-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchQuery.trim()) {
                      e.preventDefault();
                      const exact = materialsByBarcode.get(searchQuery.trim().toLowerCase());
                      if (exact) {
                        handleScanCode(searchQuery.trim());
                        setSearchQuery('');
                      } else if (searchSuggestions.length === 1) {
                        handleAddSingle(searchSuggestions[0]);
                      }
                    }
                  }}
                  placeholder="Scan barcode atau ketik nama bahan..."
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
                {searchSuggestions.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-[#D7CEC9] bg-white shadow-lg overflow-hidden">
                    {searchSuggestions.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleAddSingle(m)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#FAF7F5] border-b last:border-b-0 border-[#F1ECE9] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#4D2F2D] truncate">
                            {m.name}
                            {m.variant ? ` (${m.variant})` : ''}
                          </p>
                          <p className="text-[11px] font-mono text-[#6D5854] truncate">
                            {m.barcode}
                          </p>
                        </div>
                        <span className="text-xs font-bold text-[#A34257] tabular-nums shrink-0">
                          {m.quantity} {m.unit}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setScanFeedback(null);
                  setIsScannerOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-[#A34257] hover:bg-[#8B3548] text-white cursor-pointer shrink-0"
              >
                <ScanBarcode className="w-4 h-4" />
                <span>Scan Kamera</span>
              </button>

              <button
                type="button"
                disabled={materials.length === 0 || rows.length >= materials.length}
                onClick={handleLoadAll}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-white hover:bg-[#FAF7F5] border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer disabled:opacity-45 shrink-0"
              >
                <span>Muat Semua ({materials.length})</span>
              </button>
            </div>

            {error && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/35 text-xs text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {!error && scanFeedback && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-[#24724B]/10 border border-[#24724B]/30 text-xs text-[#24724B]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{scanFeedback}</span>
              </div>
            )}
          </div>

          {/* Items List */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
            {rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D7CEC9] bg-white px-4 py-12 text-center space-y-2">
                <ScanBarcode className="w-8 h-8 text-[#9A8783] mx-auto" />
                <p className="text-xs sm:text-sm font-medium text-[#6D5854]">
                  Belum ada item di daftar hitung opname.
                </p>
                <p className="text-xs text-[#9A8783]">
                  Scan barcode dengan kamera/USB, cari nama bahan di atas, atau klik Muat Semua.
                </p>
              </div>
            ) : (
              rows.map((r) => {
                const mat = materialsById.get(r.materialId);
                if (!mat) return null;
                const phys = Number(r.physicalQty);
                const valid = r.physicalQty.trim() !== '' && Number.isFinite(phys) && phys >= 0;
                const diff = valid ? Math.round((phys - mat.quantity) * 100) / 100 : 0;

                return (
                  <div
                    key={r.materialId}
                    className={`rounded-xl border p-3.5 space-y-2.5 bg-white ${
                      diff !== 0
                        ? 'border-[#9E630B]/50'
                        : 'border-[#D7CEC9]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#4D2F2D] truncate">
                          {mat.name}
                          {mat.variant ? (
                            <span className="font-medium text-[#6D5854]"> ({mat.variant})</span>
                          ) : null}
                        </p>
                        <p className="text-[11px] font-mono text-[#6D5854]">
                          {mat.barcode} · Stok sistem:{' '}
                          <span className="font-bold text-[#4D2F2D] tabular-nums">
                            {mat.quantity.toLocaleString('id-ID')} {mat.unit}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => removeRow(r.materialId)}
                        aria-label={`Hapus ${mat.name} dari daftar opname`}
                        className="p-1.5 rounded-lg text-[#9A8783] hover:text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => adjustRowQty(r.materialId, -1)}
                          aria-label="Kurangi 1"
                          className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#D7CEC9] bg-[#FAF7F5] hover:bg-[#F1ECE9] text-[#4D2F2D] cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <FormattedNumberInput
                          allowDecimal
                          aria-label={`Hitung fisik ${mat.name}`}
                          value={r.physicalQty}
                          onValueChange={(val) => updateRow(r.materialId, { physicalQty: val })}
                          className="w-24 px-2.5 py-1.5 text-center text-sm font-bold bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => adjustRowQty(r.materialId, 1)}
                          aria-label="Tambah 1"
                          className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#D7CEC9] bg-[#FAF7F5] hover:bg-[#F1ECE9] text-[#4D2F2D] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-xs font-semibold text-[#6D5854] pl-1">
                          {mat.unit}
                        </span>
                      </div>

                      <div className="text-xs font-bold tabular-nums ml-auto">
                        {diff === 0 ? (
                          <span className="text-[#24724B]">Sesuai (0)</span>
                        ) : diff > 0 ? (
                          <span className="text-[#24724B]">
                            Selisih +{diff.toLocaleString('id-ID')} {mat.unit}
                          </span>
                        ) : (
                          <span className="text-[#B83B44]">
                            Selisih {diff.toLocaleString('id-ID')} {mat.unit}
                          </span>
                        )}
                      </div>
                    </div>

                    {diff !== 0 && (
                      <input
                        type="text"
                        maxLength={240}
                        value={r.reason}
                        onChange={(e) => updateRow(r.materialId, { reason: e.target.value })}
                        placeholder="Alasan selisih (misal: rusak, susut, salah hitung sebelumnya)..."
                        className="w-full px-3 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-4 border-t border-[#D7CEC9] bg-[#FAF7F5] space-y-3 shrink-0">
            <input
              type="text"
              maxLength={240}
              value={globalNote}
              onChange={(e) => setGlobalNote(e.target.value)}
              placeholder="Catatan sesi opname (opsional, misal: Opname rak A akhir pekan)"
              className="w-full px-3 py-2 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-[#6D5854] tabular-nums">
                Dicek: <span className="font-bold text-[#4D2F2D]">{stats.checked}</span> · Berubah:{' '}
                <span className="font-bold text-[#A34257]">{stats.changed}</span>
                {stats.surplus > 0 && (
                  <span className="text-[#24724B] ml-2">+{stats.surplus.toLocaleString('id-ID')}</span>
                )}
                {stats.shortage > 0 && (
                  <span className="text-[#B83B44] ml-2">-{stats.shortage.toLocaleString('id-ID')}</span>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleClose}
                  className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={saving || rows.length === 0}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] cursor-pointer disabled:opacity-45"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ClipboardCheck className="w-4 h-4" />
                  )}
                  <span>{saving ? 'Menyimpan...' : 'Simpan Hasil Opname'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <BarcodeScannerModal
        open={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleScanCode}
        continuous
        title="Scan Beruntun Stock Opname"
        subtitle="Scan barcode berulang kali untuk menghitung fisik (+1 tiap scan barang yang sama)."
        lastScanMessage={scanFeedback}
      />
    </>
  );
};
