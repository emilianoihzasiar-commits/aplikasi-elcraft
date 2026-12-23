import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2, PackagePlus, PlusCircle, Search, Trash2, X } from 'lucide-react';
import type { ActivityItem, ProductMaster, Task } from '../types';
import { getLocalDateStr } from '../utils/periodFilter';
import { FormattedNumberInput } from './FormattedNumberInput';

interface DraftItem {
  rowKey: string;
  productId: string;
  qty: string;
}

const CATEGORY_ORDER: Record<string, number> = {
  Bros: 0,
  Cincin: 1,
  Gelang: 2,
  Kalung: 3,
  Lainnya: 4,
};

function createEmptyItem(index: number): DraftItem {
  return {
    rowKey: `prop-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    productId: '',
    qty: '1',
  };
}

interface ProposeProductionModalProps {
  isOpen: boolean;
  authToken: string;
  products: ProductMaster[];
  onClose: () => void;
  onCreated: (task: Task, activities?: ActivityItem[]) => void;
}

export const ProposeProductionModal: React.FC<ProposeProductionModalProps> = ({
  isOpen,
  authToken,
  products,
  onClose,
  onCreated,
}) => {
  const [items, setItems] = useState<DraftItem[]>(() => [createEmptyItem(0)]);
  const [productSearch, setProductSearch] = useState('');
  const [deadline, setDeadline] = useState(getLocalDateStr());
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setItems([createEmptyItem(0)]);
    setProductSearch('');
    setDeadline(getLocalDateStr());
    setDescription('');
    setErrorMsg('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  const productOptions = useMemo(
    () => [...products].sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [products]
  );

  const productMap = useMemo(() => {
    const map = new Map<string, ProductMaster>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return productOptions;
    return productOptions.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
    );
  }, [productOptions, productSearch]);

  const groupByCategory = (list: ProductMaster[]): Array<[string, ProductMaster[]]> => {
    const map = new Map<string, ProductMaster[]>();
    for (const p of list) {
      const cat = p.category || 'Lainnya';
      const arr = map.get(cat) || [];
      arr.push(p);
      map.set(cat, arr);
    }
    return Array.from(map.entries()).sort((a, b) => {
      const oa = CATEGORY_ORDER[a[0]] ?? 99;
      const ob = CATEGORY_ORDER[b[0]] ?? 99;
      if (oa !== ob) return oa - ob;
      return a[0].localeCompare(b[0], 'id');
    });
  };

  const { totalQty, filledCount } = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const row of items) {
      const n = Number(row.qty);
      if (row.productId && productMap.has(row.productId) && Number.isFinite(n) && n > 0) {
        total += Math.round(n);
        count += 1;
      }
    }
    return { totalQty: total, filledCount: count };
  }, [items, productMap]);

  if (!isOpen) return null;

  const maxRows = Math.min(50, Math.max(1, productOptions.length));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');

    if (productOptions.length === 0) {
      setErrorMsg('Belum ada data produk di Master Produk. Hubungi Owner atau Admin.');
      return;
    }

    const selectedRows = items.filter((r) => r.productId !== '');
    if (selectedRows.length === 0) {
      setErrorMsg('Pilih minimal 1 produk dan isi jumlah pcs.');
      return;
    }

    const seen = new Set<string>();
    const parsed: Array<{ productId: string; productName: string; qty: number }> = [];
    for (const row of selectedRows) {
      const prod = productMap.get(row.productId);
      if (!prod) {
        setErrorMsg('Produk yang dipilih tidak ditemukan di Master Produk.');
        return;
      }
      if (seen.has(prod.id)) {
        setErrorMsg(`Produk "${prod.name}" dipilih lebih dari sekali. Gabungkan jumlah pcs-nya.`);
        return;
      }
      seen.add(prod.id);
      const qtyNum = Number(row.qty);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        setErrorMsg(`Jumlah pcs untuk "${prod.name}" harus lebih dari 0.`);
        return;
      }
      parsed.push({
        productId: prod.id,
        productName: prod.name,
        qty: Math.round(qtyNum),
      });
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/tasks/self-production', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          productionItems: parsed,
          deadline: deadline || getLocalDateStr(),
          description: description.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Gagal mengajukan pembuatan stok.');
        return;
      }
      onCreated(data.task as Task, Array.isArray(data.activities) ? data.activities : undefined);
      onClose();
    } catch {
      setErrorMsg('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="propose-production-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-xl p-5 sm:p-6 space-y-4 my-auto"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3
              id="propose-production-title"
              className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
            >
              <PackagePlus className="w-4 h-4 text-[#A34257] shrink-0" />
              <span>Ajukan Pembuatan Stok</span>
            </h3>
            <p className="text-[11px] text-[#6D5854] mt-0.5">
              Setelah selesai dibuat, centang produknya di tab Tugas untuk menunggu ACC Owner/Admin.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Tutup form pengajuan stok"
            className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Product List Builder */}
        <div className="space-y-2.5 p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#4D2F2D]">
              Pilih Produk &amp; Jumlah *
            </span>
            {filledCount > 0 && (
              <span className="text-[11px] font-semibold text-[#A34257] tabular-nums">
                {filledCount} produk · {totalQty.toLocaleString('id-ID')} pcs
              </span>
            )}
          </div>

          {productOptions.length > 6 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Cari nama produk atau kategori..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
              />
            </div>
          )}

          {productOptions.length === 0 ? (
            <p className="text-xs text-[#6D5854] py-3 text-center">
              Belum ada produk di Master Produk.
            </p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
              {items.map((row) => {
                const otherSelected = new Set(
                  items.filter((r) => r.rowKey !== row.rowKey && r.productId).map((r) => r.productId)
                );
                const available = filteredProducts.filter(
                  (p) => p.id === row.productId || !otherSelected.has(p.id)
                );
                // Keep currently selected product visible even when search filters it out
                if (row.productId && !available.some((p) => p.id === row.productId)) {
                  const current = productMap.get(row.productId);
                  if (current) available.unshift(current);
                }
                const grouped = groupByCategory(available);

                return (
                  <div key={row.rowKey} className="flex items-center gap-2">
                    <select
                      required
                      aria-label="Pilih produk"
                      value={row.productId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setItems((prev) =>
                          prev.map((r) => (r.rowKey === row.rowKey ? { ...r, productId: val } : r))
                        );
                      }}
                      className="flex-1 min-w-0 px-2.5 py-2 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
                    >
                      <option value="">-- Pilih produk --</option>
                      {grouped.map(([cat, list]) => (
                        <optgroup key={cat} label={cat}>
                          {list.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>

                    <div className="relative w-24 shrink-0">
                      <FormattedNumberInput
                        required
                        aria-label="Jumlah pcs"
                        value={row.qty}
                        onValueChange={(val) => {
                          setItems((prev) =>
                            prev.map((r) => (r.rowKey === row.rowKey ? { ...r, qty: val } : r))
                          );
                        }}
                        className="w-full pl-2.5 pr-8 py-2 text-xs font-semibold bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none tabular-nums"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[#6D5854] pointer-events-none">
                        pcs
                      </span>
                    </div>

                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) => prev.filter((r) => r.rowKey !== row.rowKey))
                        }
                        aria-label="Hapus baris produk"
                        className="p-1.5 text-[#6D5854] hover:text-[#B83B44] hover:bg-[#B83B44]/10 rounded-lg cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {productOptions.length > 0 && items.length < maxRows && (
            <button
              type="button"
              onClick={() => setItems((prev) => [...prev, createEmptyItem(prev.length)])}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#A34257] hover:underline cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Tambah Produk Lain</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5">
            <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
              Target Tanggal *
            </label>
            <input
              type="date"
              required
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>

          <div className="sm:col-span-7">
            <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
              Catatan (opsional)
            </label>
            <input
              type="text"
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contoh: Stok warna cream menipis"
              className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={submitting || productOptions.length === 0}
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs sm:text-sm font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] cursor-pointer disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <PackagePlus className="w-4 h-4" />
            )}
            <span>{submitting ? 'Mengajukan...' : 'Ajukan Pembuatan'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
