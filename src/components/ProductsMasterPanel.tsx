import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileSpreadsheet,
  Gem,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AuthUser, BeadIngredient, ProductCategory, ProductMaster } from '../types';
import { formatRupiah } from '../utils/periodFilter';
import {
  downloadProductTemplateExcel,
  parseProductsSpreadsheet,
} from '../utils/brosExportImport';

interface ProductsMasterPanelProps {
  currentUser: AuthUser;
  authToken: string;
  products: ProductMaster[];
  onProductsUpdated: (products: ProductMaster[]) => void;
}

const CATEGORIES: ProductCategory[] = ['Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya'];

export const ProductsMasterPanel: React.FC<ProductsMasterPanelProps> = ({
  currentUser,
  authToken,
  products,
  onProductsUpdated,
}) => {
  const canEdit =
    currentUser.role === 'owner' ||
    currentUser.role === 'admin' ||
    currentUser.role === 'gudang';

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'Semua' | ProductCategory>('Semua');
  const [page, setPage] = useState(1);
  const pageSize = 9;

  const [editingProduct, setEditingProduct] = useState<ProductMaster | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Bros');
  const [jasaPerPcs, setJasaPerPcs] = useState('2000');
  const [nilaiJualPerPcs, setNilaiJualPerPcs] = useState('40000');
  const [beads, setBeads] = useState<BeadIngredient[]>([]);

  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      const matchSearch =
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.sku.toLowerCase().includes(search.toLowerCase());
      const matchCat = categoryFilter === 'Semua' || p.category === categoryFilter;
      return matchSearch && matchCat;
    });
  }, [products, search, categoryFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const openCreateModal = () => {
    setEditingProduct(null);
    setSku(`BRS-${100 + products.length + 1}`);
    setName('');
    setCategory('Bros');
    setJasaPerPcs('2000');
    setNilaiJualPerPcs('40000');
    setBeads([
      {
        id: `bead-new-${Date.now()}`,
        beadName: 'Mutiara Sintetis 8mm',
        unit: 'butir',
        qtyPerPcs: 10,
        pricePerBead: 350,
      },
    ]);
    setIsModalOpen(true);
  };

  const openEditModal = (product: ProductMaster) => {
    setEditingProduct(product);
    setSku(product.sku);
    setName(product.name);
    setCategory(product.category);
    setJasaPerPcs(String(product.jasaPerPcs));
    setNilaiJualPerPcs(String(product.nilaiJualPerPcs));
    setBeads(product.beads.map((b) => ({ ...b })));
    setIsModalOpen(true);
  };

  const addBeadRow = () => {
    setBeads((prev) => [
      ...prev,
      {
        id: `bead-${Date.now()}-${prev.length}`,
        beadName: '',
        unit: 'butir',
        qtyPerPcs: 1,
        pricePerBead: 250,
      },
    ]);
  };

  const updateBead = (idx: number, patch: Partial<BeadIngredient>) => {
    setBeads((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  };

  const removeBead = (idx: number) => {
    setBeads((prev) => prev.filter((_, i) => i !== idx));
  };

  const liveBeadCost = beads.reduce(
    (sum, b) => sum + (Number(b.qtyPerPcs) || 0) * (Number(b.pricePerBead) || 0),
    0
  );

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const url = editingProduct ? `/api/products/${editingProduct.id}` : '/api/products';
      const method = editingProduct ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          sku,
          name,
          category,
          jasaPerPcs: Number(jasaPerPcs) || 0,
          nilaiJualPerPcs: Number(nilaiJualPerPcs) || 0,
          beads: beads.filter((b) => b.beadName.trim()),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menyimpan produk.' });
        return;
      }
      onProductsUpdated(data.products);
      setIsModalOpen(false);
      setFeedback({
        type: 'ok',
        text: editingProduct
          ? `Produk "${name}" berhasil diperbarui.`
          : `Produk baru "${name}" berhasil ditambahkan.`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal terhubung ke server.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (product: ProductMaster) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/products/${product.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menghapus produk.' });
        return;
      }
      onProductsUpdated(data.products);
      setFeedback({ type: 'ok', text: `Produk "${product.name}" dihapus.` });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server.' });
    }
  };

  const handleImportSpreadsheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    setFeedback(null);
    try {
      const parsed = await parseProductsSpreadsheet(file);
      if (parsed.length === 0) {
        setFeedback({
          type: 'err',
          text: 'Tidak ada baris produk yang valid di file tersebut. Gunakan template yang tersedia.',
        });
        return;
      }

      const res = await fetch('/api/products/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ products: parsed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal mengimpor produk.' });
        return;
      }
      onProductsUpdated(data.products);
      setFeedback({
        type: 'ok',
        text: `Berhasil mengimpor ${data.importedCount} produk master beserta rincian maniknya.`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal membaca file Excel/CSV produk.' });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#4A352A] flex items-center gap-2">
              <Gem className="w-5 h-5 text-[#C73672]" />
              <span>Master Produk & Resep Manik-Manik ({products.length})</span>
            </h2>
            <p className="text-xs text-[#6E564B]">
              Setiap produk mencakup biaya jasa per pcs, nilai jual per pcs, dan rincian manik penyusunnya.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void downloadProductTemplateExcel()}
              className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#C73672] bg-[#FFF6F9] hover:bg-[#F2DCE4] border border-[#C73672]/40 rounded-xl cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Template Excel</span>
            </button>

            {canEdit && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleImportSpreadsheet(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#24724B] bg-[#FFF6F9] hover:bg-[#F2DCE4] border border-[#24724B]/40 rounded-xl cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{importing ? 'Mengimpor...' : 'Impor Produk Excel'}</span>
                </button>

                <button
                  type="button"
                  onClick={openCreateModal}
                  className="flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-[#4A352A] bg-[#F07BA6] hover:bg-[#E86D9C] rounded-xl cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Tambah Produk</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6E564B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama produk atau SKU..."
              className="w-full pl-9 pr-3 py-2.5 text-xs bg-[#FFF6F9] border border-[#F2DCE4] focus:border-[#C73672] rounded-xl text-[#4A352A] outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['Semua', ...CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategoryFilter(cat);
                  setPage(1);
                }}
                className={`px-3 py-2 text-xs font-medium rounded-xl border cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-[#F07BA6] text-[#3B261D] border-[#C73672] font-semibold'
                    : 'bg-[#FFF6F9] text-[#6E564B] border-[#F2DCE4] hover:text-[#4A352A]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-xl border text-xs ${
              feedback.type === 'ok'
                ? 'bg-[#24724B]/10 border-[#24724B]/40 text-[#24724B]'
                : 'bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {/* Product Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {paginated.map((prod) => (
          <article
            key={prod.id}
            className="bg-[#FFFFFF] border border-[#F2DCE4] hover:border-[#C73672]/50 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold text-[#C73672]">
                    {prod.sku} · {prod.category}
                  </span>
                  <h3 className="text-base font-bold text-[#4A352A] mt-0.5">{prod.name}</h3>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(prod)}
                      className="p-2 rounded-lg text-[#6E564B] hover:text-[#C73672] hover:bg-[#FFF6F9] cursor-pointer"
                      title="Ubah produk"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteProduct(prod)}
                      className="p-2 rounded-lg text-[#6E564B] hover:text-[#B83B44] hover:bg-[#FFF6F9] cursor-pointer"
                      title="Hapus produk"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-[#FFF6F9] border border-[#F2DCE4] text-xs">
                <div>
                  <p className="text-[10px] text-[#6E564B]">Jasa/pcs</p>
                  <p className="font-bold text-[#C73672]">{formatRupiah(prod.jasaPerPcs)}</p>
                </div>
                <div>
                  <p className="text-[10px] text-[#6E564B]">Jual/pcs</p>
                  <p className="font-bold text-[#24724B]">{formatRupiah(prod.nilaiJualPerPcs)}</p>
                </div>
                <div>
                  <p className="text-[10px] text-[#6E564B]">Bahan/pcs</p>
                  <p className="font-bold text-[#9E630B]">{formatRupiah(prod.biayaBahanPerPcs)}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[#6E564B]">
                  Komposisi Manik ({prod.beads.length} item):
                </p>
                {prod.beads.length === 0 ? (
                  <p className="text-xs text-[#6E564B] italic">Belum ada rincian manik.</p>
                ) : (
                  <ul className="space-y-1 max-h-32 overflow-y-auto pr-1">
                    {prod.beads.map((b) => (
                      <li
                        key={b.id}
                        className="flex items-center justify-between gap-2 text-xs text-[#4A352A] bg-[#FFF6F9]/70 px-2.5 py-1.5 rounded-lg"
                      >
                        <span className="truncate">{b.beadName}</span>
                        <span className="text-[11px] text-[#6E564B] shrink-0">
                          {b.qtyPerPcs} {b.unit} × {formatRupiah(b.pricePerBead)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between bg-[#FFFFFF] border border-[#F2DCE4] rounded-xl px-4 py-3 text-xs text-[#6E564B]">
          <span>
            Halaman {page} dari {totalPages} ({filtered.length} produk)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-2 rounded-lg bg-[#FFF6F9] border border-[#F2DCE4] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page === totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-2 rounded-lg bg-[#FFF6F9] border border-[#F2DCE4] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#3B2A22]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSaveProduct(e)}
            className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-2xl w-full max-w-2xl p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#4A352A]">
                {editingProduct ? 'Ubah Produk Master' : 'Tambah Produk Master Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-[#6E564B] hover:text-[#4A352A] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#6E564B] mb-1">SKU</label>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl text-[#4A352A]"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#6E564B] mb-1">Nama Produk</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Bros Varian Juntai"
                  className="w-full px-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl text-[#4A352A]"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#6E564B] mb-1">Kategori</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ProductCategory)}
                  className="w-full px-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl text-[#4A352A]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#6E564B] mb-1">Biaya Jasa / Pcs (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={jasaPerPcs}
                  onChange={(e) => setJasaPerPcs(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl text-[#4A352A]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#6E564B] mb-1">Nilai Jual / Pcs (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={nilaiJualPerPcs}
                  onChange={(e) => setNilaiJualPerPcs(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl text-[#4A352A]"
                  required
                />
              </div>
            </div>

            {/* Bead ingredients editor */}
            <div className="space-y-2.5 pt-2 border-t border-[#F2DCE4]">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-[#4A352A]">Rincian Manik-Manik per Pcs</p>
                  <p className="text-[11px] text-[#9E630B]">
                    Estimasi biaya bahan otomatis: {formatRupiah(liveBeadCost)} / pcs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addBeadRow}
                  className="px-3 py-1.5 text-xs font-semibold text-[#C73672] bg-[#FFF6F9] border border-[#C73672]/40 rounded-lg cursor-pointer"
                >
                  + Tambah Manik
                </button>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {beads.map((b, idx) => (
                  <div
                    key={b.id}
                    className="grid grid-cols-12 gap-2 items-center bg-[#FFF6F9] p-2 rounded-xl border border-[#F2DCE4]"
                  >
                    <input
                      type="text"
                      value={b.beadName}
                      onChange={(e) => updateBead(idx, { beadName: e.target.value })}
                      placeholder="Nama Manik"
                      className="col-span-4 px-2.5 py-1.5 text-xs bg-[#FFFFFF] border border-[#F2DCE4] rounded-lg text-[#4A352A]"
                    />
                    <input
                      type="number"
                      step="0.1"
                      min={0.1}
                      value={b.qtyPerPcs}
                      onChange={(e) =>
                        updateBead(idx, { qtyPerPcs: Math.max(0.1, Number(e.target.value) || 1) })
                      }
                      placeholder="Jml"
                      className="col-span-2 px-2 py-1.5 text-xs bg-[#FFFFFF] border border-[#F2DCE4] rounded-lg text-[#4A352A]"
                    />
                    <select
                      value={b.unit}
                      onChange={(e) =>
                        updateBead(idx, { unit: e.target.value as BeadIngredient['unit'] })
                      }
                      className="col-span-2 px-1.5 py-1.5 text-xs bg-[#FFFFFF] border border-[#F2DCE4] rounded-lg text-[#4A352A]"
                    >
                      <option value="butir">butir</option>
                      <option value="pcs">pcs</option>
                      <option value="gram">gram</option>
                      <option value="cm">cm</option>
                    </select>
                    <input
                      type="number"
                      min={0}
                      value={b.pricePerBead}
                      onChange={(e) =>
                        updateBead(idx, { pricePerBead: Math.max(0, Number(e.target.value) || 0) })
                      }
                      placeholder="Rp/unit"
                      className="col-span-3 px-2 py-1.5 text-xs bg-[#FFFFFF] border border-[#F2DCE4] rounded-lg text-[#4A352A]"
                    />
                    <button
                      type="button"
                      onClick={() => removeBead(idx)}
                      className="col-span-1 p-1.5 text-[#6E564B] hover:text-[#B83B44] cursor-pointer flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 text-xs text-[#6E564B] bg-[#FFF6F9] border border-[#F2DCE4] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-bold bg-[#F07BA6] hover:bg-[#E86D9C] text-[#3B261D] rounded-xl cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Produk'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
