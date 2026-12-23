import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Gem,
  Image as ImageIcon,
  Loader2,
  Package,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FormattedNumberInput } from './FormattedNumberInput';
import type {
  ActivityItem,
  AuthUser,
  BeadIngredient,
  MaterialStockItem,
  ProcurementRecord,
  ProductCategory,
  ProductMaster,
  StockMovementRecord,
} from '../types';
import { compressImageFileToDataUrl, formatRupiah } from '../utils/periodFilter';
import {
  downloadProductTemplateExcel,
  parseProductsSpreadsheet,
} from '../utils/brosExportImport';
import { MaterialStockSection } from './MaterialStockSection';

interface ProductsMasterPanelProps {
  currentUser: AuthUser;
  authToken: string;
  products: ProductMaster[];
  onProductsUpdated: (products: ProductMaster[]) => void;
  materials: MaterialStockItem[];
  stockMovements: StockMovementRecord[];
  stockMovementsTotal?: number;
  procurement: ProcurementRecord[];
  onMaterialsUpdated: (materials: MaterialStockItem[]) => void;
  onStockMovementsUpdated: (movements: StockMovementRecord[], total?: number) => void;
  onProcurementUpdated?: (records: ProcurementRecord[]) => void;
  onActivitiesUpdated?: (activities: ActivityItem[]) => void;
  activeSubTab: 'produk' | 'stok';
  onSubTabChange: (tab: 'produk' | 'stok') => void;
  onOpenShippingTab?: () => void;
}

const CATEGORIES: ProductCategory[] = ['Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya'];

export const ProductsMasterPanel: React.FC<ProductsMasterPanelProps> = ({
  currentUser,
  authToken,
  products,
  onProductsUpdated,
  materials,
  stockMovements,
  stockMovementsTotal,
  procurement,
  onMaterialsUpdated,
  onStockMovementsUpdated,
  onProcurementUpdated,
  onActivitiesUpdated,
  activeSubTab,
  onSubTabChange,
  onOpenShippingTab,
}) => {
  const canEdit =
    currentUser.role === 'owner' ||
    currentUser.role === 'admin' ||
    currentUser.role === 'gudang';
  const canDelete = currentUser.role === 'owner' || currentUser.role === 'admin';

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 100;

  // Single & bulk selection state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkEditOpen, setIsBulkEditOpen] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkFields, setBulkFields] = useState({
    category: false,
    jasaPerPcs: false,
    nilaiJualPerPcs: false,
    hargaCoret: false,
    hargaFinalShopee: false,
  });
  const [bulkValues, setBulkValues] = useState({
    category: 'Bros' as ProductCategory,
    jasaPerPcs: '',
    nilaiJualPerPcs: '',
    hargaCoret: '',
    hargaFinalShopee: '',
  });

  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductMaster | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Bros');
  const [jasaPerPcs, setJasaPerPcs] = useState('2000');
  const [nilaiJualPerPcs, setNilaiJualPerPcs] = useState('40000');
  const [hargaCoret, setHargaCoret] = useState('52000');
  const [hargaFinalShopee, setHargaFinalShopee] = useState('43500');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const [removePhoto, setRemovePhoto] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [beads, setBeads] = useState<BeadIngredient[]>([]);

  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return products.filter(
      (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
    );
  }, [products, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allPageSelected =
    paginated.length > 0 && paginated.every((p) => selectedIdSet.has(p.id));
  const selectedProduct = useMemo(
    () => (selectedProductId ? products.find((p) => p.id === selectedProductId) ?? null : null),
    [products, selectedProductId]
  );

  // Drop stale selected IDs when products list updates
  useEffect(() => {
    const valid = new Set(products.map((p) => p.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [products]);

  const toggleSelectProduct = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPage = () => {
    const pageIds = paginated.map((p) => p.id);
    if (allPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const openBulkEditModal = () => {
    setBulkError(null);
    if (selectedIds.length === 1) {
      const target = products.find((p) => p.id === selectedIds[0]);
      if (target) {
        openEditModal(target);
        return;
      }
    }
    setBulkFields({
      category: false,
      jasaPerPcs: false,
      nilaiJualPerPcs: false,
      hargaCoret: false,
      hargaFinalShopee: false,
    });
    setBulkValues({
      category: 'Bros',
      jasaPerPcs: '',
      nilaiJualPerPcs: '',
      hargaCoret: '',
      hargaFinalShopee: '',
    });
    setIsBulkEditOpen(true);
  };

  const handleBulkEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkBusy || selectedIds.length === 0) return;
    const patch: Record<string, unknown> = {};
    if (bulkFields.category) patch.category = bulkValues.category;
    if (bulkFields.jasaPerPcs) patch.jasaPerPcs = Number(bulkValues.jasaPerPcs) || 0;
    if (bulkFields.nilaiJualPerPcs) patch.nilaiJualPerPcs = Number(bulkValues.nilaiJualPerPcs) || 0;
    if (bulkFields.hargaCoret) patch.hargaCoret = Number(bulkValues.hargaCoret) || 0;
    if (bulkFields.hargaFinalShopee) patch.hargaFinalShopee = Number(bulkValues.hargaFinalShopee) || 0;

    if (Object.keys(patch).length === 0) {
      setBulkError('Centang minimal 1 kolom yang ingin diubah.');
      return;
    }

    setBulkBusy(true);
    setBulkError(null);
    try {
      const res = await fetch('/api/products/bulk-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ ids: selectedIds, patch }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBulkError(data?.error || 'Gagal mengedit produk massal.');
        return;
      }
      onProductsUpdated(data.products || []);
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);
      setIsBulkEditOpen(false);
      setSelectedIds([]);
      setFeedback({
        type: 'ok',
        text: `${data.updatedCount ?? selectedIds.length} produk berhasil diperbarui.`,
      });
    } catch {
      setBulkError('Gagal menghubungi server.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDeleteConfirm = async () => {
    if (bulkBusy || selectedIds.length === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const res = await fetch('/api/products/bulk-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBulkError(data?.error || 'Gagal menghapus produk terpilih.');
        return;
      }
      onProductsUpdated(data.products || []);
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);
      setConfirmBulkDelete(false);
      setSelectedIds([]);
      setFeedback({
        type: 'ok',
        text: `${data.deletedCount ?? selectedIds.length} produk berhasil dihapus.`,
      });
    } catch {
      setBulkError('Gagal menghubungi server.');
    } finally {
      setBulkBusy(false);
    }
  };

  useEffect(() => {
    if (!selectedProduct || isModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingProduct) {
        setSelectedProductId(null);
        setDetailError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedProduct, isModalOpen, deletingProduct]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setSku(`BRS-${100 + products.length + 1}`);
    setName('');
    setCategory('Bros');
    setJasaPerPcs('2000');
    setNilaiJualPerPcs('40000');
    setHargaCoret('52000');
    setHargaFinalShopee('43500');
    setPhotoDataUrl('');
    setPhotoPreview('');
    setRemovePhoto(false);
    setFormError(null);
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
    setHargaCoret(String(product.hargaCoret ?? 0));
    setHargaFinalShopee(String(product.hargaFinalShopee ?? 0));
    setPhotoDataUrl('');
    setPhotoPreview(product.photoUrl || '');
    setRemovePhoto(false);
    setFormError(null);
    setBeads(product.beads.map((b) => ({ ...b })));
    setIsModalOpen(true);
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file, 800, 0.8);
      setPhotoDataUrl(compressed);
      setPhotoPreview(compressed);
      setRemovePhoto(false);
    } catch {
      setFormError('Gagal memproses foto produk. Pastikan file gambar valid.');
    }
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
    setFormError(null);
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
          hargaCoret: Number(hargaCoret) || 0,
          hargaFinalShopee: Number(hargaFinalShopee) || 0,
          ...(photoDataUrl ? { photoDataUrl } : {}),
          ...(removePhoto ? { removePhoto: true } : {}),
          beads: beads.filter((b) => b.beadName.trim()),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data?.error || 'Gagal menyimpan produk.');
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
      setFormError('Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (product: ProductMaster) => {
    if (deletingProduct) return;
    setDeletingProduct(true);
    setFeedback(null);
    setDetailError(null);
    try {
      const res = await fetch(`/api/products/${product.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setDetailError(data?.error || 'Gagal menghapus produk.');
        return;
      }
      onProductsUpdated(data.products);
      setSelectedProductId(null);
      setFeedback({ type: 'ok', text: `Produk "${product.name}" dihapus.` });
    } catch {
      setDetailError('Gagal menghubungi server.');
    } finally {
      setDeletingProduct(false);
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
      <div
        role="tablist"
        aria-label="Menu produk dan stok"
        className="flex sm:inline-flex w-full sm:w-auto max-w-full overflow-hidden p-1 rounded-xl bg-[#FAF7F5] border border-[#D7CEC9] gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'produk'}
          onClick={() => onSubTabChange('produk')}
          className={`flex-auto sm:flex-initial min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-bold rounded-lg transition-colors cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
            activeSubTab === 'produk'
              ? 'bg-[#F2B6C0] text-[#3B2321]'
              : 'text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9]'
          }`}
        >
          <Gem className="w-3.5 h-3.5 shrink-0" />
          <span>Master Produk ({products.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'stok'}
          onClick={() => onSubTabChange('stok')}
          className={`flex-auto sm:flex-initial min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2 text-[11px] sm:text-xs font-bold rounded-lg transition-colors cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
            activeSubTab === 'stok'
              ? 'bg-[#F2B6C0] text-[#3B2321]'
              : 'text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9]'
          }`}
        >
          <Package className="w-3.5 h-3.5 shrink-0" />
          <span>Stok Manik &amp; Bahan ({materials.length})</span>
        </button>
      </div>

      {activeSubTab === 'stok' ? (
        <MaterialStockSection
          authToken={authToken}
          canEdit={canEdit}
          canDelete={canDelete}
          isManager={currentUser.role === 'owner' || currentUser.role === 'admin'}
          materials={materials}
          stockMovements={stockMovements}
          stockMovementsTotal={stockMovementsTotal}
          procurement={procurement}
          onMaterialsUpdated={onMaterialsUpdated}
          onStockMovementsUpdated={onStockMovementsUpdated}
          onProcurementUpdated={onProcurementUpdated}
          onActivitiesUpdated={onActivitiesUpdated}
          onOpenShippingTab={onOpenShippingTab}
        />
      ) : (
        <>
      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
              <Gem className="w-5 h-5 text-[#A34257]" />
              <span>Master Produk & Resep Manik-Manik ({products.length})</span>
            </h2>
            <p className="text-xs text-[#6D5854]">
              Template produk mencakup nama produk, jasa buat, harga asli jual, harga coret, dan harga final Shopee.
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void downloadProductTemplateExcel()}
              title="Unduh Template Excel"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#A34257] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#A34257]/40 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Unduh Template</span>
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
                  title="Impor Produk dari Excel/CSV"
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>{importing ? 'Mengimpor...' : 'Impor Excel'}</span>
                </button>

                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Tambah Produk</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari nama produk atau SKU..."
            className="w-full pl-9 pr-3 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
          />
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

      {/* Selection & Bulk Action Bar */}
      {canEdit && paginated.length > 0 && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-2xl border transition-colors ${
            selectedIds.length > 0
              ? 'bg-[#A34257]/10 border-[#A34257]/40'
              : 'bg-[#FAF7F5] border-[#D7CEC9]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={toggleSelectAllPage}
              className="inline-flex items-center gap-1.5 font-semibold text-[#4D2F2D] hover:text-[#A34257] cursor-pointer"
            >
              {allPageSelected ? (
                <CheckSquare className="w-4 h-4 text-[#A34257] shrink-0" />
              ) : (
                <Square className="w-4 h-4 text-[#6D5854] shrink-0" />
              )}
              <span>
                {allPageSelected
                  ? `Lepas semua (${paginated.length})`
                  : `Pilih semua halaman ini (${paginated.length})`}
              </span>
            </button>
            {selectedIds.length > 0 && (
              <span className="font-bold text-[#A34257] tabular-nums">
                {selectedIds.length} produk dipilih
              </span>
            )}
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openBulkEditModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#F1ECE9] border border-[#A34257]/40 text-[#A34257] text-xs font-bold cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{selectedIds.length === 1 ? 'Edit' : `Edit Massal (${selectedIds.length})`}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkError(null);
                  setConfirmBulkDelete(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#B83B44] hover:bg-[#9E2F37] text-white text-xs font-bold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus ({selectedIds.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer"
              >
                Batal Pilih
              </button>
            </div>
          )}
        </div>
      )}

      {/* Product Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {paginated.map((prod) => {
          const isChecked = selectedIdSet.has(prod.id);
          return (
            <article
              key={prod.id}
              className={`relative rounded-2xl border transition-all ${
                isChecked
                  ? 'bg-[#A34257]/8 border-[#A34257]'
                  : 'bg-[#FAF7F5] border-[#D7CEC9] hover:border-[#A34257]/60'
              }`}
            >
              {canEdit && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelectProduct(prod.id);
                  }}
                  aria-label={isChecked ? `Batal pilih ${prod.name}` : `Pilih ${prod.name}`}
                  className={`absolute top-2.5 left-2.5 z-10 w-7 h-7 rounded-lg flex items-center justify-center border transition-colors cursor-pointer ${
                    isChecked
                      ? 'bg-[#A34257] border-[#A34257] text-white'
                      : 'bg-white/95 border-[#D7CEC9] text-[#6D5854] hover:border-[#A34257]'
                  }`}
                >
                  {isChecked ? (
                    <CheckSquare className="w-4 h-4" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDetailError(null);
                  setSelectedProductId(prod.id);
                }}
                className={`w-full h-full text-left p-4 sm:p-5 flex flex-col justify-between gap-3 cursor-pointer rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A34257] ${
                  canEdit ? 'pl-11 sm:pl-12' : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  {prod.photoUrl ? (
                    <img
                      src={prod.photoUrl}
                      alt={prod.name}
                      className="w-16 h-16 rounded-xl object-cover border border-[#D7CEC9] bg-[#F1ECE9] shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-[#F1ECE9] border border-dashed border-[#D7CEC9] flex items-center justify-center text-[#9A8783] shrink-0">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-2 flex-1 min-w-0">
                    <h3 className="text-sm sm:text-base font-bold text-[#4D2F2D] leading-snug line-clamp-2">
                      {prod.name}
                    </h3>
                    <ChevronRight className="w-4 h-4 text-[#6D5854] shrink-0 mt-0.5" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs">
                  <div>
                    <p className="text-[10px] text-[#6D5854]">Jasa Buat</p>
                    <p className="font-bold text-[#A34257] tabular-nums">
                      {formatRupiah(prod.jasaPerPcs)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#6D5854]">Harga Final Shopee</p>
                    <p className="font-bold text-[#4D2F2D] tabular-nums">
                      {formatRupiah(prod.hargaFinalShopee ?? 0)}
                    </p>
                  </div>
                </div>
              </button>
            </article>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl px-4 py-3 text-xs text-[#6D5854]">
          <span>
            Halaman {page} dari {totalPages} ({filtered.length} produk)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page === totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Product Detail Modal */}
      {selectedProduct && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-detail-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingProduct) {
              setSelectedProductId(null);
              setDetailError(null);
            }
          }}
        >
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 my-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold text-[#A34257]">
                  {selectedProduct.sku} · {selectedProduct.category}
                </span>
                <h3
                  id="product-detail-modal-title"
                  className="text-base sm:text-lg font-bold text-[#4D2F2D] mt-0.5 break-words"
                >
                  {selectedProduct.name}
                </h3>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {canEdit && (
                  <>
                    <button
                      type="button"
                      disabled={deletingProduct}
                      onClick={() => {
                        const prodToEdit = selectedProduct;
                        setSelectedProductId(null);
                        setDetailError(null);
                        openEditModal(prodToEdit);
                      }}
                      className="p-2 rounded-lg text-[#6D5854] hover:text-[#A34257] hover:bg-[#F1ECE9] cursor-pointer disabled:opacity-50"
                      title="Ubah produk"
                      aria-label="Ubah produk"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={deletingProduct}
                      onClick={() => void handleDeleteProduct(selectedProduct)}
                      className="p-2 rounded-lg text-[#6D5854] hover:text-[#B83B44] hover:bg-[#F1ECE9] cursor-pointer disabled:opacity-50"
                      title="Hapus produk"
                      aria-label="Hapus produk"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={deletingProduct}
                  onClick={() => {
                    setSelectedProductId(null);
                    setDetailError(null);
                  }}
                  className="p-2 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer disabled:opacity-50"
                  aria-label="Tutup detail produk"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {detailError && (
              <div className="p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                {detailError}
              </div>
            )}

            {selectedProduct.photoUrl && (
              <div className="rounded-xl overflow-hidden border border-[#D7CEC9] bg-[#F1ECE9]">
                <img
                  src={selectedProduct.photoUrl}
                  alt={selectedProduct.name}
                  className="w-full max-h-64 object-cover"
                />
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs">
              <div>
                <p className="text-[10px] text-[#6D5854]">Jasa Buat</p>
                <p className="font-bold text-[#A34257] tabular-nums">
                  {formatRupiah(selectedProduct.jasaPerPcs)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#6D5854]">Harga Asli Jual</p>
                <p className="font-bold text-[#24724B] tabular-nums">
                  {formatRupiah(selectedProduct.nilaiJualPerPcs)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#6D5854]">Harga Coret</p>
                <p className="font-semibold text-[#6D5854] line-through tabular-nums">
                  {formatRupiah(selectedProduct.hargaCoret ?? 0)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#6D5854]">Harga Final Shopee</p>
                <p className="font-bold text-[#4D2F2D] tabular-nums">
                  {formatRupiah(selectedProduct.hargaFinalShopee ?? 0)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#6D5854]">Bahan/pcs</p>
                <p className="font-bold text-[#9E630B] tabular-nums">
                  {formatRupiah(selectedProduct.biayaBahanPerPcs)}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-[#6D5854]">
                Komposisi Manik ({selectedProduct.beads.length} item):
              </p>
              {selectedProduct.beads.length === 0 ? (
                <p className="text-xs text-[#6D5854] italic">Belum ada rincian manik.</p>
              ) : (
                <ul className="space-y-1 max-h-60 overflow-y-auto pr-1">
                  {selectedProduct.beads.map((b) => (
                    <li
                      key={b.id}
                      className="flex items-center justify-between gap-2 text-xs text-[#4D2F2D] bg-[#F1ECE9]/70 px-2.5 py-1.5 rounded-lg"
                    >
                      <span className="truncate">{b.beadName}</span>
                      <span className="text-[11px] text-[#6D5854] shrink-0">
                        {b.qtyPerPcs} {b.unit} × {formatRupiah(b.pricePerBead)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSaveProduct(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-2xl p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#4D2F2D]">
                {editingProduct ? 'Ubah Produk Master' : 'Tambah Produk Master Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                {formError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              {photoPreview ? (
                <img
                  src={photoPreview}
                  alt={name || 'Foto Produk'}
                  className="w-16 h-16 rounded-xl object-cover border border-[#A34257]/50 bg-[#FAF7F5] shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-xl bg-[#FAF7F5] border border-dashed border-[#D7CEC9] flex items-center justify-center text-[#9A8783] shrink-0">
                  <ImageIcon className="w-5 h-5" />
                </div>
              )}
              <div className="flex-1 space-y-1.5 min-w-0">
                <p className="text-xs font-semibold text-[#4D2F2D]">Foto Produk (opsional)</p>
                <p className="text-[11px] text-[#6D5854]">
                  Pilih dari galeri atau kamera (dikompres otomatis sebelum disimpan).
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FAF7F5] hover:bg-[#D7CEC9] text-[#A34257] border border-[#A34257]/50 rounded-xl cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{photoPreview ? 'Ganti Foto' : 'Pilih / Ambil Foto'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handlePhotoSelect(e)}
                      className="hidden"
                    />
                  </label>
                  {photoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoDataUrl('');
                        setPhotoPreview('');
                        setRemovePhoto(Boolean(editingProduct?.photoUrl));
                      }}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-[#B83B44] hover:bg-[#B83B44]/10 rounded-lg cursor-pointer"
                    >
                      Hapus Foto
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#6D5854] mb-1">SKU</label>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#6D5854] mb-1">Nama Produk</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Bros Varian Juntai"
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs text-[#6D5854] mb-1">Kategori</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ProductCategory)}
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#6D5854] mb-1">Jasa Buat (Rp)</label>
                <FormattedNumberInput
                  value={jasaPerPcs}
                  onValueChange={(val) => setJasaPerPcs(val)}
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] tabular-nums"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#6D5854] mb-1">Harga Asli Jual (Rp)</label>
                <FormattedNumberInput
                  value={nilaiJualPerPcs}
                  onValueChange={(val) => setNilaiJualPerPcs(val)}
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] tabular-nums"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#6D5854] mb-1">Harga Coret (Rp)</label>
                <FormattedNumberInput
                  value={hargaCoret}
                  onValueChange={(val) => setHargaCoret(val)}
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] tabular-nums"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#6D5854] mb-1">Harga Final Shopee (Rp)</label>
                <FormattedNumberInput
                  value={hargaFinalShopee}
                  onValueChange={(val) => setHargaFinalShopee(val)}
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] tabular-nums"
                  required
                />
              </div>
            </div>

            {/* Bead ingredients editor */}
            <div className="space-y-2.5 pt-2 border-t border-[#D7CEC9]">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-[#4D2F2D]">Rincian Manik-Manik per Pcs</p>
                  <p className="text-[11px] text-[#9E630B]">
                    Estimasi biaya bahan otomatis: {formatRupiah(liveBeadCost)} / pcs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addBeadRow}
                  className="px-3 py-1.5 text-xs font-semibold text-[#A34257] bg-[#F1ECE9] border border-[#A34257]/40 rounded-lg cursor-pointer"
                >
                  + Tambah Manik
                </button>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {beads.map((b, idx) => (
                  <div
                    key={b.id}
                    className="grid grid-cols-12 gap-2 items-center bg-[#F1ECE9] p-2 rounded-xl border border-[#D7CEC9]"
                  >
                    <input
                      type="text"
                      value={b.beadName}
                      onChange={(e) => updateBead(idx, { beadName: e.target.value })}
                      placeholder="Nama Manik"
                      className="col-span-4 px-2.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                    />
                    <FormattedNumberInput
                      allowDecimal
                      value={b.qtyPerPcs}
                      onValueChange={(val) =>
                        updateBead(idx, { qtyPerPcs: Math.max(0.1, Number(val) || 1) })
                      }
                      placeholder="Jml"
                      className="col-span-2 px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] tabular-nums"
                    />
                    <select
                      value={b.unit}
                      onChange={(e) =>
                        updateBead(idx, { unit: e.target.value as BeadIngredient['unit'] })
                      }
                      className="col-span-2 px-1.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                    >
                      <option value="butir">butir</option>
                      <option value="pcs">pcs</option>
                      <option value="gram">gram</option>
                      <option value="cm">cm</option>
                    </select>
                    <FormattedNumberInput
                      value={b.pricePerBead}
                      onValueChange={(val) =>
                        updateBead(idx, { pricePerBead: Math.max(0, Number(val) || 0) })
                      }
                      placeholder="Rp/unit"
                      className="col-span-3 px-2 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => removeBead(idx)}
                      className="col-span-1 p-1.5 text-[#6D5854] hover:text-[#B83B44] cursor-pointer flex justify-center"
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
                className="px-4 py-2 text-xs text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Produk'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Edit Products Modal */}
      {isBulkEditOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !bulkBusy) setIsBulkEditOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleBulkEditSubmit(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#4D2F2D]">
                Edit Massal ({selectedIds.length} Produk)
              </h3>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setIsBulkEditOpen(false)}
                className="p-1.5 rounded-lg text-[#6D5854] hover:bg-[#F1ECE9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#6D5854]">
              Centang hanya kolom yang ingin diubah. Kolom lain pada produk tetap aman tidak berubah.
            </p>
            {bulkError && (
              <div className="p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
                {bulkError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={bulkFields.category}
                  onChange={(e) =>
                    setBulkFields((prev) => ({ ...prev, category: e.target.checked }))
                  }
                  className="accent-[#A34257]"
                />
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                    Kategori
                  </label>
                  <select
                    disabled={!bulkFields.category}
                    value={bulkValues.category}
                    onChange={(e) =>
                      setBulkValues((prev) => ({
                        ...prev,
                        category: e.target.value as ProductCategory,
                      }))
                    }
                    className="w-full px-3 py-1.5 bg-white border border-[#D7CEC9] rounded-lg disabled:opacity-45"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {(
                [
                  ['jasaPerPcs', 'Jasa Buat (Rp)'],
                  ['nilaiJualPerPcs', 'Harga Asli Jual (Rp)'],
                  ['hargaCoret', 'Harga Coret (Rp)'],
                  ['hargaFinalShopee', 'Harga Final Shopee (Rp)'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={bulkFields[key]}
                    onChange={(e) =>
                      setBulkFields((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      {label}
                    </label>
                    <FormattedNumberInput
                      disabled={!bulkFields[key]}
                      value={bulkValues[key]}
                      onValueChange={(val) =>
                        setBulkValues((prev) => ({ ...prev, [key]: val }))
                      }
                      placeholder="Contoh: 45.000"
                      className="w-full px-3 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setIsBulkEditOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] text-[#4D2F2D] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] cursor-pointer disabled:opacity-50"
              >
                {bulkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Terapkan Perubahan</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Bulk Delete Products Modal */}
      {confirmBulkDelete && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !bulkBusy) setConfirmBulkDelete(false);
          }}
        >
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-[#B83B44]">
              Hapus {selectedIds.length} Produk?
            </h3>
            <p className="text-xs text-[#6D5854]">
              Seluruh produk yang dipilih akan dihapus dari katalog master. Tindakan ini tidak dapat dibatalkan.
            </p>
            {bulkError && (
              <div className="p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
                {bulkError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmBulkDelete(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] text-[#4D2F2D] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkDeleteConfirm()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#B83B44] hover:bg-[#9E2F37] text-white cursor-pointer disabled:opacity-50"
              >
                {bulkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Ya, Hapus ({selectedIds.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
