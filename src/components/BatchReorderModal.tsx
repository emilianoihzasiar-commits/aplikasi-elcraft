import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  Plus,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ActivityItem,
  MaterialStockItem,
  ProcurementChannel,
  ProcurementRecord,
} from '../types';
import {
  resolveConvertedStockQty,
  sanitizeConversionFactor,
  suggestConversionFactor,
} from '../utils/unitConversion';
import { FormattedNumberInput } from './FormattedNumberInput';

interface BatchReorderRow {
  rowKey: string;
  material: MaterialStockItem;
  selected: boolean;
  qty: string;
  unit: string;
  conversionFactor: string;
  storeName: string;
  channel: ProcurementChannel;
  isExtraStore?: boolean;
}

interface BatchReorderModalProps {
  open: boolean;
  onClose: () => void;
  authToken: string;
  materials: MaterialStockItem[];
  isManager: boolean;
  onSubmitted: (data: {
    procurement: ProcurementRecord[];
    activities?: ActivityItem[];
    createdCount: number;
  }) => void;
}

function getLocalDateStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultSuggestedOrderQty(m: MaterialStockItem): number {
  const target =
    typeof m.minStock === 'number' && m.minStock > 0
      ? Math.max(m.minStock * 2 - Math.max(0, m.quantity), m.minStock)
      : 10;
  const orderUnit = m.purchaseUnit?.trim() || m.unit;
  const factor =
    m.conversionFactor && m.conversionFactor > 1 && orderUnit.toLowerCase() !== m.unit.toLowerCase()
      ? m.conversionFactor
      : suggestConversionFactor(orderUnit, m.unit) || 1;
  if (factor > 1) {
    return Math.max(1, Math.ceil(target / factor));
  }
  return Math.max(1, Math.ceil(target));
}

export const BatchReorderModal: React.FC<BatchReorderModalProps> = ({
  open,
  onClose,
  authToken,
  materials,
  isManager,
  onSubmitted,
}) => {
  const [rows, setRows] = useState<BatchReorderRow[]>([]);
  const [estimatedArrival, setEstimatedArrival] = useState('');
  const [globalNotes, setGlobalNotes] = useState('');
  const [autoApprove, setAutoApprove] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setGlobalNotes('');
    setEstimatedArrival('');
    setAutoApprove(false);

    const lowItems = materials
      .filter(
        (m) =>
          m.quantity <= 0 ||
          (typeof m.minStock === 'number' && m.minStock > 0 && m.quantity <= m.minStock)
      )
      .sort((a, b) => a.quantity - b.quantity);

    setRows(
      lowItems.map((m) => {
        const orderUnit = m.purchaseUnit?.trim() || m.unit || 'pcs';
        const autoFactor =
          sanitizeConversionFactor(m.conversionFactor) ||
          suggestConversionFactor(orderUnit, m.unit);
        return {
          rowKey: `br-${m.id}-0`,
          material: m,
          selected: true,
          qty: String(defaultSuggestedOrderQty(m)),
          unit: orderUnit,
          conversionFactor:
            autoFactor && autoFactor > 1 && orderUnit.toLowerCase() !== m.unit.toLowerCase()
              ? String(autoFactor)
              : '',
          storeName: m.supplierName?.trim() || '',
          channel: m.supplierChannel || 'toko_offline',
          isExtraStore: false,
        };
      })
    );
  }, [open, materials]);

  const selectedCount = useMemo(() => rows.filter((r) => r.selected).length, [rows]);

  if (!open) return null;

  const updateRow = (idx: number, patch: Partial<BatchReorderRow>) => {
    setRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const splitRowToAnotherStore = (idx: number) => {
    setRows((prev) => {
      const source = prev[idx];
      if (!source) return prev;
      const clone: BatchReorderRow = {
        ...source,
        rowKey: `br-${source.material.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        selected: true,
        storeName: '',
        isExtraStore: true,
      };
      return [...prev.slice(0, idx + 1), clone, ...prev.slice(idx + 1)];
    });
  };

  const removeExtraRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleAll = (checked: boolean) => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: checked })));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const chosen = rows.filter((r) => r.selected);
    if (chosen.length === 0) {
      setError('Pilih minimal 1 bahan yang akan diajukan kulakan.');
      return;
    }

    const payloadItems = chosen.map((r) => {
      const displayName = r.material.variant?.trim()
        ? `${r.material.name} (${r.material.variant.trim()})`
        : r.material.name;
      const factor = sanitizeConversionFactor(r.conversionFactor);
      return {
        materialId: r.material.id,
        itemName: displayName,
        qty: Math.max(0.01, Number(r.qty) || 1),
        unit: r.unit.trim() || r.material.unit || 'pcs',
        targetStockUnit: r.material.unit,
        ...(factor && factor > 0 ? { conversionFactor: factor } : {}),
        storeName: r.storeName.trim() || r.material.supplierName?.trim() || 'Supplier belum ditentukan',
        channel: r.channel,
        ...(r.material.supplierWhatsapp ? { storeWhatsapp: r.material.supplierWhatsapp } : {}),
        unitPrice: Number(r.material.purchasePrice || r.material.unitPrice || 0) || 0,
      };
    });

    setSubmitting(true);
    try {
      const res = await fetch('/api/procurement/batch-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          date: getLocalDateStr(),
          estimatedArrival: estimatedArrival || undefined,
          notes: globalNotes.trim() || undefined,
          asRequest: isManager ? !autoApprove : true,
          items: payloadItems,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Gagal mengajukan kulakan massal.');
        return;
      }
      onSubmitted({
        procurement: data.procurement || [],
        activities: data.activities,
        createdCount: Number(data.createdCount || payloadItems.length),
      });
      onClose();
    } catch {
      setError('Gagal menghubungi server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-reorder-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#D7CEC9] shrink-0">
          <div>
            <h3
              id="batch-reorder-title"
              className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
            >
              <AlertTriangle className="w-5 h-5 text-[#9E630B]" />
              <span>Ajukan Kulakan Sekaligus ({rows.length} Bahan Kritis)</span>
            </h3>
            <p className="text-xs text-[#6D5854] mt-0.5">
              Seluruh bahan berstatus habis atau menipis otomatis tercentang. Sesuaikan jumlah beli dan konversi bila perlu.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Tutup pengajuan kulakan sekaligus"
            className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Global controls */}
        <div className="px-5 py-3 border-b border-[#D7CEC9] bg-[#F1ECE9]/60 grid grid-cols-1 sm:grid-cols-3 gap-2.5 shrink-0">
          <div>
            <label className="block text-[11px] text-[#6D5854] mb-1">
              Estimasi Tiba Bersama (opsional)
            </label>
            <input
              type="date"
              value={estimatedArrival}
              onChange={(e) => setEstimatedArrival(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-[#6D5854] mb-1">
              Catatan Pengajuan (opsional)
            </label>
            <input
              type="text"
              value={globalNotes}
              onChange={(e) => setGlobalNotes(e.target.value)}
              placeholder="Misal: Prioritas produksi minggu ini"
              className="w-full px-3 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>
          {isManager && (
            <div className="sm:col-span-3 flex flex-wrap items-center gap-4 pt-0.5 text-xs text-[#4D2F2D]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="batchMode"
                  checked={!autoApprove}
                  onChange={() => setAutoApprove(false)}
                  className="accent-[#A34257]"
                />
                <span>Ajukan dulu (status Menunggu ACC)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="batchMode"
                  checked={autoApprove}
                  onChange={() => setAutoApprove(true)}
                  className="accent-[#A34257]"
                />
                <span>Langsung ACC (masuk menu Pengiriman Barang)</span>
              </label>
            </div>
          )}
        </div>

        {/* Rows */}
        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-2.5">
          {error && (
            <div className="p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/35 text-xs text-[#B83B44]">
              {error}
            </div>
          )}

          {rows.length > 0 && (
            <div className="flex items-center justify-between text-xs text-[#6D5854] pb-1">
              <span>
                Terpilih: <strong className="text-[#4D2F2D] tabular-nums">{selectedCount}</strong> dari{' '}
                {rows.length} bahan
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleAll(true)}
                  className="text-[11px] font-semibold text-[#A34257] hover:underline cursor-pointer"
                >
                  Pilih semua
                </button>
                <button
                  type="button"
                  onClick={() => toggleAll(false)}
                  className="text-[11px] font-semibold text-[#6D5854] hover:underline cursor-pointer"
                >
                  Lepas semua
                </button>
              </div>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6D5854]">
              Semua stok bahan saat ini dalam kondisi aman.
            </div>
          ) : (
            rows.map((r, idx) => {
              const isOut = r.material.quantity <= 0;
              const conv = resolveConvertedStockQty(
                Number(r.qty) || 0,
                r.unit,
                r.material,
                sanitizeConversionFactor(r.conversionFactor)
              );
              const showFactor =
                r.unit.trim().toLowerCase() !== r.material.unit.trim().toLowerCase() ||
                Boolean(r.conversionFactor);

              return (
                <div
                  key={r.rowKey}
                  className={`rounded-xl border p-3 space-y-2 transition-colors ${
                    r.selected
                      ? r.isExtraStore
                        ? 'bg-white border-[#A34257]/55 ml-3 sm:ml-6'
                        : 'bg-white border-[#A34257]/40'
                      : 'bg-[#FAF7F5] border-[#D7CEC9] opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => updateRow(idx, { selected: !r.selected })}
                      className="flex items-start gap-2 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      {r.selected ? (
                        <CheckSquare className="w-4 h-4 text-[#A34257] shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-4 h-4 text-[#9A8783] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#4D2F2D] truncate">
                          {r.material.name}
                          {r.material.variant ? (
                            <span className="font-normal text-[#6D5854]">
                              {' '}
                              — {r.material.variant}
                            </span>
                          ) : null}
                          {r.isExtraStore && (
                            <span className="ml-1.5 text-[10px] font-semibold text-[#A34257]">
                              (Toko tambahan)
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#6D5854] tabular-nums">
                          Sisa:{' '}
                          <strong className={isOut ? 'text-[#B83B44]' : 'text-[#9E630B]'}>
                            {r.material.quantity.toLocaleString('id-ID')} {r.material.unit}
                          </strong>
                          {typeof r.material.minStock === 'number' && r.material.minStock > 0
                            ? ` (min ${r.material.minStock.toLocaleString('id-ID')} ${r.material.unit})`
                            : ''}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => splitRowToAnotherStore(idx)}
                        title="Pecah pembelian bahan ini ke toko lain"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#A34257]/35 bg-[#A34257]/10 hover:bg-[#A34257]/20 text-[#A34257] text-[10px] font-bold cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Toko</span>
                      </button>
                      {r.isExtraStore ? (
                        <button
                          type="button"
                          onClick={() => removeExtraRow(idx)}
                          title="Hapus baris toko tambahan"
                          aria-label="Hapus baris toko tambahan"
                          className="p-1 rounded-md text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                            isOut
                              ? 'bg-[#B83B44]/10 border-[#B83B44]/35 text-[#B83B44]'
                              : 'bg-[#9E630B]/10 border-[#9E630B]/35 text-[#9E630B]'
                          }`}
                        >
                          {isOut ? 'Habis' : 'Menipis'}
                        </span>
                      )}
                    </div>
                  </div>

                  {r.selected && (
                    <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 pt-1 border-t border-[#F1ECE9]">
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6D5854] mb-0.5">Qty Beli</label>
                        <FormattedNumberInput
                          allowDecimal
                          value={r.qty}
                          onValueChange={(val) => updateRow(idx, { qty: val })}
                          className="w-full px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6D5854] mb-0.5">Satuan Beli</label>
                        <input
                          type="text"
                          value={r.unit}
                          onChange={(e) => {
                            const nextUnit = e.target.value;
                            const suggested = suggestConversionFactor(nextUnit, r.material.unit);
                            updateRow(idx, {
                              unit: nextUnit,
                              ...(suggested && suggested > 1
                                ? { conversionFactor: String(suggested) }
                                : {}),
                            });
                          }}
                          className="w-full px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6D5854] mb-0.5">
                          Isi / {r.unit || 'unit'} ({r.material.unit})
                        </label>
                        <FormattedNumberInput
                          allowDecimal
                          value={r.conversionFactor}
                          placeholder={showFactor ? 'mis. 144' : '1'}
                          onValueChange={(val) => updateRow(idx, { conversionFactor: val })}
                          className="w-full px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] text-[#6D5854] mb-0.5">Supplier / Toko</label>
                        <input
                          type="text"
                          value={r.storeName}
                          onChange={(e) => updateRow(idx, { storeName: e.target.value })}
                          placeholder="Nama toko / supplier"
                          className="w-full px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6D5854] mb-0.5">Jalur</label>
                        <select
                          value={r.channel}
                          onChange={(e) =>
                            updateRow(idx, { channel: e.target.value as ProcurementChannel })
                          }
                          className="w-full px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                        >
                          <option value="toko_offline">Toko</option>
                          <option value="whatsapp">WhatsApp</option>
                          <option value="online">Online</option>
                        </select>
                      </div>
                      <div className="col-span-2 sm:col-span-12 text-[11px] text-[#24724B] flex items-center gap-1 tabular-nums">
                        <ArrowRight className="w-3 h-3 shrink-0" />
                        <span>
                          Masuk stok saat diterima:{' '}
                          <strong>
                            +{conv.addedQty.toLocaleString('id-ID')} {conv.targetUnit}
                          </strong>
                          {conv.didConvert
                            ? ` (${Number(r.qty || 0).toLocaleString('id-ID')} ${r.unit} × ${conv.usedFactor.toLocaleString('id-ID')})`
                            : ''}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-[#D7CEC9] bg-[#F1ECE9]/60 shrink-0">
          <span className="text-xs text-[#6D5854] tabular-nums">
            <strong className="text-[#4D2F2D]">{selectedCount}</strong> pengajuan akan dibuat
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-3.5 py-2 text-xs text-[#6D5854] bg-white border border-[#D7CEC9] rounded-xl cursor-pointer hover:bg-[#FAF7F5]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || selectedCount === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-45"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Mengirim...'
                  : isManager && autoApprove
                  ? 'Simpan & ACC Pengiriman'
                  : 'Kirim Pengajuan Kulakan'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
