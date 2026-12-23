import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Download, Minus, Plus, Printer, Search, Square, X } from 'lucide-react';
import type { MaterialStockItem } from '../types';
import {
  BARCODE_LABEL_PRESETS,
  type BarcodeLabelPresetId,
  generateBarcodeLabelsPdf,
} from '../utils/barcodeLabelPdf';
import { FormattedNumberInput } from './FormattedNumberInput';

interface BarcodeLabelPrintModalProps {
  open: boolean;
  onClose: () => void;
  materials: MaterialStockItem[];
  initialMaterialId?: string | null;
}

export const BarcodeLabelPrintModal: React.FC<BarcodeLabelPrintModalProps> = ({
  open,
  onClose,
  materials,
  initialMaterialId,
}) => {
  const [presetId, setPresetId] = useState<BarcodeLabelPresetId>('a4_24');
  const [showStoreName, setShowStoreName] = useState(true);
  const [showUnit, setShowUnit] = useState(true);
  const [showNotes, setShowNotes] = useState(false);
  const [cutBorder, setCutBorder] = useState(true);
  const [search, setSearch] = useState('');
  const [copiesMap, setCopiesMap] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSuccessMsg(null);
    setSearch('');
    const next: Record<string, number> = {};
    if (initialMaterialId) {
      next[initialMaterialId] = 6;
    } else {
      for (const m of materials) {
        if (m.barcode.trim()) next[m.id] = 1;
      }
    }
    setCopiesMap(next);
  }, [open, initialMaterialId, materials]);

  const printableMaterials = useMemo(
    () => materials.filter((m) => Boolean(m.barcode && m.barcode.trim())),
    [materials]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return printableMaterials;
    return printableMaterials.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.variant || '').toLowerCase().includes(q) ||
        m.barcode.toLowerCase().includes(q) ||
        (m.supplierName || '').toLowerCase().includes(q)
    );
  }, [printableMaterials, search]);

  const preset =
    BARCODE_LABEL_PRESETS.find((p) => p.id === presetId) || BARCODE_LABEL_PRESETS[0];

  const summary = useMemo(() => {
    let selectedItems = 0;
    let totalLabels = 0;
    for (const m of printableMaterials) {
      const c = Math.max(0, Math.floor(Number(copiesMap[m.id]) || 0));
      if (c > 0) {
        selectedItems += 1;
        totalLabels += c;
      }
    }
    const perPage = preset.cols * preset.rows;
    const totalPages = totalLabels > 0 ? Math.ceil(totalLabels / perPage) : 0;
    return { selectedItems, totalLabels, totalPages };
  }, [printableMaterials, copiesMap, preset]);

  if (!open) return null;

  const setItemCopies = (id: string, val: number) => {
    const clamped = Math.max(0, Math.min(200, Math.floor(Number(val) || 0)));
    setCopiesMap((prev) => ({ ...prev, [id]: clamped }));
  };

  const handleSelectAllFiltered = () => {
    setCopiesMap((prev) => {
      const next = { ...prev };
      for (const m of filtered) {
        next[m.id] = next[m.id] && next[m.id] > 0 ? next[m.id] : 1;
      }
      return next;
    });
  };

  const handleReset = () => {
    setCopiesMap({});
  };

  const handleGenerate = () => {
    if (generating) return;
    setError(null);
    setSuccessMsg(null);
    const items = printableMaterials
      .map((material) => ({
        material,
        copies: Math.max(0, Math.floor(Number(copiesMap[material.id]) || 0)),
      }))
      .filter((x) => x.copies > 0);

    if (items.length === 0) {
      setError('Pilih minimal 1 bahan dengan jumlah cetak lebih dari 0.');
      return;
    }

    setGenerating(true);
    try {
      const result = generateBarcodeLabelsPdf(items, {
        presetId,
        showStoreName,
        showUnit,
        showNotes,
        cutBorder,
      });
      setSuccessMsg(
        `PDF siap cetak diunduh (${result.totalLabels} label, ${result.totalPages} halaman).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file PDF barcode.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-print-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#D7CEC9] shrink-0">
          <div>
            <h3
              id="barcode-print-title"
              className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
            >
              <Printer className="w-5 h-5 text-[#A34257]" />
              <span>Cetak Stiker Label Barcode (PDF)</span>
            </h3>
            <p className="text-xs text-[#6D5854] mt-0.5">
              Pilih ukuran kertas, barang yang ingin diberi label, lalu unduh PDF siap tempel di rak atau kemasan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup cetak label barcode"
            className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Settings */}
        <div className="px-5 py-3.5 border-b border-[#D7CEC9] bg-[#F1ECE9]/60 space-y-3 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {BARCODE_LABEL_PRESETS.map((p) => {
              const active = p.id === presetId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPresetId(p.id)}
                  className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#F2B6C0]/35 border-[#A34257] text-[#3B2321]'
                      : 'bg-white border-[#D7CEC9] text-[#4D2F2D] hover:bg-[#FAF7F5]'
                  }`}
                >
                  <p className="text-xs font-bold">{p.label}</p>
                  <p className="text-[10px] text-[#6D5854] mt-0.5 leading-snug">{p.description}</p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#4D2F2D]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showStoreName}
                onChange={(e) => setShowStoreName(e.target.checked)}
                className="accent-[#A34257]"
              />
              <span>Tampilkan nama toko</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showUnit}
                onChange={(e) => setShowUnit(e.target.checked)}
                className="accent-[#A34257]"
              />
              <span>Tampilkan satuan &amp; konversi</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showNotes}
                onChange={(e) => setShowNotes(e.target.checked)}
                className="accent-[#A34257]"
              />
              <span>Tampilkan catatan rak</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cutBorder}
                onChange={(e) => setCutBorder(e.target.checked)}
                className="accent-[#A34257]"
              />
              <span>Garis potong putus-putus</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari bahan atau kode barcode..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white border border-[#D7CEC9] hover:bg-[#FAF7F5] text-[#4D2F2D] cursor-pointer"
            >
              Pilih Semua
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white border border-[#D7CEC9] hover:bg-[#FAF7F5] text-[#6D5854] cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Item list */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
          {error && (
            <div className="p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/35 text-xs text-[#B83B44]">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="p-2.5 rounded-xl bg-[#24724B]/10 border border-[#24724B]/35 text-xs text-[#24724B] font-medium">
              {successMsg}
            </div>
          )}

          {filtered.length === 0 ? (
            <p className="text-xs text-[#6D5854] text-center py-10">
              Tidak ada bahan berbarcode yang cocok dengan pencarian.
            </p>
          ) : (
            filtered.map((m) => {
              const copies = Math.max(0, Math.floor(Number(copiesMap[m.id]) || 0));
              const selected = copies > 0;
              return (
                <div
                  key={m.id}
                  className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                    selected
                      ? 'bg-white border-[#A34257]/45'
                      : 'bg-[#FAF7F5] border-[#D7CEC9]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setItemCopies(m.id, selected ? 0 : 1)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {selected ? (
                      <CheckSquare className="w-4 h-4 text-[#A34257] shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-[#9A8783] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#4D2F2D] truncate">
                        {m.name}
                        {m.variant ? (
                          <span className="font-normal text-[#6D5854]"> — {m.variant}</span>
                        ) : null}
                      </p>
                      <p className="text-[11px] font-mono text-[#6D5854] truncate">
                        {m.barcode}{' '}
                        <span className="font-sans">
                          · {m.unit}
                          {m.purchaseUnit && m.conversionFactor && m.conversionFactor > 1
                            ? ` (1 ${m.purchaseUnit} = ${m.conversionFactor} ${m.unit})`
                            : ''}
                        </span>
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setItemCopies(m.id, copies - 1)}
                      aria-label={`Kurangi jumlah label ${m.name}`}
                      className="w-7 h-7 rounded-lg bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] flex items-center justify-center text-[#4D2F2D] cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <FormattedNumberInput
                      value={copies}
                      onValueChange={(val) => setItemCopies(m.id, Number(val) || 0)}
                      aria-label={`Jumlah label ${m.name}`}
                      className="w-12 text-center py-1 text-xs font-bold tabular-nums bg-white border border-[#D7CEC9] rounded-lg text-[#4D2F2D] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setItemCopies(m.id, copies + 1)}
                      aria-label={`Tambah jumlah label ${m.name}`}
                      className="w-7 h-7 rounded-lg bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] flex items-center justify-center text-[#4D2F2D] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-[#D7CEC9] bg-[#F1ECE9]/60 shrink-0">
          <div className="text-xs text-[#6D5854] tabular-nums">
            <strong className="text-[#4D2F2D]">{summary.selectedItems}</strong> item ·{' '}
            <strong className="text-[#4D2F2D]">{summary.totalLabels}</strong> label ·{' '}
            <strong className="text-[#A34257]">{summary.totalPages}</strong> halaman
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs text-[#6D5854] bg-white border border-[#D7CEC9] rounded-xl cursor-pointer hover:bg-[#FAF7F5]"
            >
              Tutup
            </button>
            <button
              type="button"
              disabled={generating || summary.totalLabels === 0}
              onClick={handleGenerate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{generating ? 'Membuat PDF...' : 'Unduh PDF Siap Cetak'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
