import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  Globe,
  History,
  Image as ImageIcon,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Plus,
  Printer,
  RefreshCw,
  ScanBarcode,
  Search,
  ShoppingCart,
  Square,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  getProcurementDeliveryStatus,
  type ActivityItem,
  type MaterialStockItem,
  type ProcurementChannel,
  type ProcurementRecord,
  type StockMovementRecord,
} from '../types';
import {
  downloadMaterialTemplateExcel,
  exportMaterialStockExcel,
  parseMaterialsSpreadsheet,
} from '../utils/brosExportImport';
import { compressImageFileToDataUrl, getLocalDateStr } from '../utils/periodFilter';
import {
  formatConversionHint,
  sanitizeConversionFactor,
  suggestConversionFactor,
} from '../utils/unitConversion';
import { BarcodeSvg } from './BarcodeSvg';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { BarcodeLabelPrintModal } from './BarcodeLabelPrintModal';
import { BatchReorderModal } from './BatchReorderModal';
import { FormattedNumberInput } from './FormattedNumberInput';
import { StockOpnameModal } from './StockOpnameModal';
import { STOCK_MOVEMENT_META, StockLedgerModal } from './StockLedgerModal';

interface MaterialStockSectionProps {
  authToken: string;
  canEdit: boolean;
  canDelete: boolean;
  isManager?: boolean;
  materials: MaterialStockItem[];
  stockMovements: StockMovementRecord[];
  stockMovementsTotal?: number;
  procurement: ProcurementRecord[];
  onMaterialsUpdated: (materials: MaterialStockItem[]) => void;
  onStockMovementsUpdated: (movements: StockMovementRecord[], total?: number) => void;
  onProcurementUpdated?: (records: ProcurementRecord[]) => void;
  onActivitiesUpdated?: (activities: ActivityItem[]) => void;
  onOpenShippingTab?: () => void;
}

const PRESET_UNITS = [
  'pcs',
  'bungkus',
  'pack',
  'renteng',
  'butir',
  'gram',
  'kg',
  'lusin',
  'meter',
  'roll',
  'botol',
  'set',
  'box',
];

const MANUAL_UNIT_VALUE = '__manual__';

const CHANNEL_OPTIONS: Array<{
  id: ProcurementChannel;
  label: string;
  shortLabel: string;
  badgeClass: string;
}> = [
  {
    id: 'toko_offline',
    label: 'Toko Langsung',
    shortLabel: 'Toko',
    badgeClass: 'bg-[#F1ECE9] text-[#4D2F2D] border-[#D7CEC9]',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp (WA)',
    shortLabel: 'via WA',
    badgeClass: 'bg-[#24724B]/10 text-[#24724B] border-[#24724B]/30',
  },
  {
    id: 'online',
    label: 'Online / Marketplace',
    shortLabel: 'Online',
    badgeClass: 'bg-[#A34257]/10 text-[#A34257] border-[#A34257]/30',
  },
];

type StockStatus = 'habis' | 'menipis' | 'aman';

function getStockStatus(item: MaterialStockItem): StockStatus {
  if (item.quantity <= 0) return 'habis';
  if (typeof item.minStock === 'number' && item.minStock > 0 && item.quantity <= item.minStock) {
    return 'menipis';
  }
  return 'aman';
}

function getSafeWaHref(raw?: string): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 16) return null;
  const normalized = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('8')
    ? `62${digits}`
    : digits;
  if (normalized.length < 8 || normalized.length > 16) return null;
  return `https://wa.me/${normalized}`;
}

function formatUpdatedAt(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatMaterialPrice(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

function generateUniqueBarcode(existing: MaterialStockItem[]): string {
  const used = new Set(existing.map((m) => m.barcode.trim().toLowerCase()));
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  for (let i = 0; i < 20; i += 1) {
    const rand = String(Math.floor(1000 + Math.random() * 9000));
    const candidate = `MNK-${yy}${mm}${dd}-${rand}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `MNK-${Date.now().toString().slice(-8)}`;
}

export const MaterialStockSection: React.FC<MaterialStockSectionProps> = ({
  authToken,
  canEdit,
  canDelete,
  isManager = false,
  materials,
  stockMovements,
  stockMovementsTotal,
  procurement,
  onMaterialsUpdated,
  onStockMovementsUpdated,
  onProcurementUpdated,
  onActivitiesUpdated,
  onOpenShippingTab,
}) => {
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);

  // Filters & pagination
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 100;

  // Single & bulk selection state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkEditOpen, setIsBulkEditOpen] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleteReason, setBulkDeleteReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkFields, setBulkFields] = useState({
    unit: false,
    minStock: false,
    purchaseUnit: false,
    conversionFactor: false,
    purchasePrice: false,
    unitPrice: false,
    pricePerPcs: false,
    supplierName: false,
    supplierChannel: false,
    supplierWhatsapp: false,
  });
  const [bulkValues, setBulkValues] = useState({
    unit: 'pcs',
    minStock: '',
    purchaseUnit: '',
    conversionFactor: '',
    purchasePrice: '',
    unitPrice: '',
    pricePerPcs: '',
    supplierName: '',
    supplierChannel: 'toko_offline' as ProcurementChannel,
    supplierWhatsapp: '',
  });

  // Scanner, Opname, Ledger, Label Print & Batch Reorder modals
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isOpnameOpen, setIsOpnameOpen] = useState(false);
  const [isLedgerOpen, setIsLedgerOpen] = useState(false);
  const [ledgerMaterialId, setLedgerMaterialId] = useState<string | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printInitialMaterialId, setPrintInitialMaterialId] = useState<string | null>(null);
  const [isBatchReorderOpen, setIsBatchReorderOpen] = useState(false);
  const [unknownScannedBarcode, setUnknownScannedBarcode] = useState<string | null>(null);

  // Detail modal state
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [adjustReason, setAdjustReason] = useState('');
  const [customQtyInput, setCustomQtyInput] = useState('');
  const [copiedBarcode, setCopiedBarcode] = useState(false);

  // Add / Edit modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MaterialStockItem | null>(null);
  const [name, setName] = useState('');
  const [variant, setVariant] = useState('');
  const [barcode, setBarcode] = useState('');
  const [quantity, setQuantity] = useState('0');
  const [unitSelect, setUnitSelect] = useState('pcs');
  const [customUnit, setCustomUnit] = useState('');
  const [minStock, setMinStock] = useState('');
  const [purchaseUnit, setPurchaseUnit] = useState('');
  const [conversionFactor, setConversionFactor] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [pricePerPcs, setPricePerPcs] = useState('');
  const [supplierChannel, setSupplierChannel] = useState<ProcurementChannel>('toko_offline');
  const [supplierName, setSupplierName] = useState('');
  const [supplierWhatsapp, setSupplierWhatsapp] = useState('');
  const [supplierAddress, setSupplierAddress] = useState('');
  const [supplierNotes, setSupplierNotes] = useState('');
  const [notes, setNotes] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const [removePhoto, setRemovePhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Derived counts
  const { lowCount, outCount } = useMemo(() => {
    let low = 0;
    let out = 0;
    for (const m of materials) {
      const st = getStockStatus(m);
      if (st === 'habis') out += 1;
      else if (st === 'menipis') low += 1;
    }
    return { lowCount: low, outCount: out };
  }, [materials]);

  const { inTransitCount, dueArrivalCount } = useMemo(() => {
    const today = getLocalDateStr();
    let transit = 0;
    let due = 0;
    for (const p of procurement) {
      if (getProcurementDeliveryStatus(p) === 'in_transit') {
        transit += 1;
        if (p.estimatedArrival && p.estimatedArrival <= today) due += 1;
      }
    }
    return { inTransitCount: transit, dueArrivalCount: due };
  }, [procurement]);

  const supplierDirectory = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        channel: ProcurementChannel;
        whatsapp?: string;
        address?: string;
        notes?: string;
      }
    >();
    for (const r of procurement) {
      const key = r.storeName.trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, {
          name: r.storeName.trim(),
          channel: r.channel,
          whatsapp: r.storeWhatsapp,
        });
      }
    }
    for (const m of materials) {
      const key = m.supplierName.trim().toLowerCase();
      if (!key) continue;
      const prev = map.get(key);
      map.set(key, {
        name: m.supplierName.trim(),
        channel: m.supplierChannel,
        whatsapp: m.supplierWhatsapp || prev?.whatsapp,
        address: m.supplierAddress || prev?.address,
        notes: m.supplierNotes || prev?.notes,
      });
    }
    return map;
  }, [materials, procurement]);

  const supplierSuggestions = useMemo(
    () =>
      Array.from(supplierDirectory.values())
        .map((s) => s.name)
        .sort((a, b) => a.localeCompare(b, 'id')),
    [supplierDirectory]
  );

  // Filtered list
  const hasFilter = Boolean(search.trim());
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return materials;
    return materials.filter((item) => {
      const st = getStockStatus(item);
      const statusLabel = st === 'habis' ? 'stok habis' : st === 'menipis' ? 'stok menipis' : 'stok aman';
      return (
        item.name.toLowerCase().includes(q) ||
        (item.variant || '').toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q) ||
        item.supplierName.toLowerCase().includes(q) ||
        (item.supplierWhatsapp || '').toLowerCase().includes(q) ||
        (item.notes || '').toLowerCase().includes(q) ||
        statusLabel.includes(q)
      );
    });
  }, [materials, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allPageSelected =
    paginated.length > 0 && paginated.every((m) => selectedIdSet.has(m.id));

  useEffect(() => {
    const valid = new Set(materials.map((m) => m.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [materials]);

  const toggleSelectMaterial = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPage = () => {
    const pageIds = paginated.map((m) => m.id);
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
      const target = materials.find((m) => m.id === selectedIds[0]);
      if (target) {
        openEditModal(target);
        return;
      }
    }
    setBulkFields({
      unit: false,
      minStock: false,
      purchaseUnit: false,
      conversionFactor: false,
      purchasePrice: false,
      unitPrice: false,
      pricePerPcs: false,
      supplierName: false,
      supplierChannel: false,
      supplierWhatsapp: false,
    });
    setBulkValues({
      unit: 'pcs',
      minStock: '',
      purchaseUnit: '',
      conversionFactor: '',
      purchasePrice: '',
      unitPrice: '',
      pricePerPcs: '',
      supplierName: '',
      supplierChannel: 'toko_offline',
      supplierWhatsapp: '',
    });
    setIsBulkEditOpen(true);
  };

  const handleBulkEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkBusy || selectedIds.length === 0) return;
    const patch: Record<string, unknown> = {};
    if (bulkFields.unit) patch.unit = bulkValues.unit.trim();
    if (bulkFields.minStock) patch.minStock = bulkValues.minStock;
    if (bulkFields.purchaseUnit) patch.purchaseUnit = bulkValues.purchaseUnit.trim();
    if (bulkFields.conversionFactor) patch.conversionFactor = bulkValues.conversionFactor;
    if (bulkFields.purchasePrice) patch.purchasePrice = bulkValues.purchasePrice;
    if (bulkFields.unitPrice) patch.unitPrice = bulkValues.unitPrice;
    if (bulkFields.pricePerPcs) patch.pricePerPcs = bulkValues.pricePerPcs;
    if (bulkFields.supplierName) patch.supplierName = bulkValues.supplierName.trim();
    if (bulkFields.supplierChannel) patch.supplierChannel = bulkValues.supplierChannel;
    if (bulkFields.supplierWhatsapp) patch.supplierWhatsapp = bulkValues.supplierWhatsapp.trim();

    if (Object.keys(patch).length === 0) {
      setBulkError('Centang minimal 1 kolom yang ingin diubah.');
      return;
    }

    setBulkBusy(true);
    setBulkError(null);
    try {
      const res = await fetch('/api/materials/bulk-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ ids: selectedIds, patch }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBulkError(data?.error || 'Gagal mengedit bahan massal.');
        return;
      }
      onMaterialsUpdated(data.materials || []);
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);
      setIsBulkEditOpen(false);
      setSelectedIds([]);
      setFeedback({
        type: 'ok',
        text: `${data.updatedCount ?? selectedIds.length} item stok berhasil diperbarui.`,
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
      const res = await fetch('/api/materials/bulk-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          ids: selectedIds,
          reason: bulkDeleteReason.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBulkError(data?.error || 'Gagal menghapus item stok terpilih.');
        return;
      }
      onMaterialsUpdated(data.materials || []);
      if (Array.isArray(data.stockMovements)) {
        onStockMovementsUpdated(data.stockMovements, data.stockMovementsTotal);
      }
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);
      setConfirmBulkDelete(false);
      setBulkDeleteReason('');
      setSelectedIds([]);
      setFeedback({
        type: 'ok',
        text: `${data.deletedCount ?? selectedIds.length} item stok berhasil dihapus & dicatat di Riwayat Mutasi.`,
      });
    } catch {
      setBulkError('Gagal menghubungi server.');
    } finally {
      setBulkBusy(false);
    }
  };

  const selectedItem = useMemo(
    () => (selectedItemId ? materials.find((m) => m.id === selectedItemId) ?? null : null),
    [materials, selectedItemId]
  );

  useEffect(() => {
    if (selectedItem) {
      setCustomQtyInput(String(selectedItem.quantity));
    }
  }, [selectedItem]);

  // Escape key handlers
  useEffect(() => {
    if (!isFormOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        setIsFormOpen(false);
        setFormError(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFormOpen, saving]);

  useEffect(() => {
    if (!selectedItem || isFormOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting && !adjusting) {
        setSelectedItemId(null);
        setDetailError(null);
        setConfirmDelete(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedItem, isFormOpen, deleting, adjusting]);

  const selectedItemMovements = useMemo(() => {
    if (!selectedItemId) return [];
    return stockMovements.filter((m) => m.materialId === selectedItemId).slice(0, 8);
  }, [stockMovements, selectedItemId]);

  const ledgerMaterialName = useMemo(() => {
    if (!ledgerMaterialId) return null;
    const found = materials.find((m) => m.id === ledgerMaterialId);
    if (found) return found.variant ? `${found.name} (${found.variant})` : found.name;
    return stockMovements.find((m) => m.materialId === ledgerMaterialId)?.materialName || null;
  }, [ledgerMaterialId, materials, stockMovements]);

  const openDetailModal = (item: MaterialStockItem) => {
    setSelectedItemId(item.id);
    setDetailError(null);
    setConfirmDelete(false);
    setDeleteReason('');
    setAdjustReason('');
    setCopiedBarcode(false);
    setCustomQtyInput(String(item.quantity));
  };

  const closeDetailModal = () => {
    if (deleting || adjusting) return;
    setSelectedItemId(null);
    setDetailError(null);
    setConfirmDelete(false);
    setDeleteReason('');
    setAdjustReason('');
  };

  const openCreateModal = (prefillBarcode?: string) => {
    setEditingItem(null);
    setName('');
    setVariant('');
    setBarcode(prefillBarcode?.trim() || generateUniqueBarcode(materials));
    setUnknownScannedBarcode(null);
    setQuantity('0');
    setUnitSelect('pcs');
    setCustomUnit('');
    setMinStock('');
    setPurchaseUnit('');
    setConversionFactor('');
    setPurchasePrice('');
    setUnitPrice('');
    setPricePerPcs('');
    setSupplierChannel('toko_offline');
    setSupplierName('');
    setSupplierWhatsapp('');
    setSupplierAddress('');
    setSupplierNotes('');
    setNotes('');
    setPhotoDataUrl('');
    setPhotoPreview('');
    setRemovePhoto(false);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (item: MaterialStockItem) => {
    setEditingItem(item);
    setName(item.name);
    setVariant(item.variant || '');
    setBarcode(item.barcode);
    setQuantity(String(item.quantity));
    const lowerUnit = (item.unit || '').trim().toLowerCase();
    const matchedPreset = PRESET_UNITS.find((u) => u.toLowerCase() === lowerUnit);
    if (matchedPreset) {
      setUnitSelect(matchedPreset);
      setCustomUnit('');
    } else {
      setUnitSelect(MANUAL_UNIT_VALUE);
      setCustomUnit(item.unit || '');
    }
    setMinStock(typeof item.minStock === 'number' ? String(item.minStock) : '');
    setPurchaseUnit(item.purchaseUnit || '');
    setConversionFactor(
      typeof item.conversionFactor === 'number' && item.conversionFactor > 0
        ? String(item.conversionFactor)
        : ''
    );
    setPurchasePrice(typeof item.purchasePrice === 'number' ? String(item.purchasePrice) : '');
    setUnitPrice(typeof item.unitPrice === 'number' ? String(item.unitPrice) : '');
    setPricePerPcs(typeof item.pricePerPcs === 'number' ? String(item.pricePerPcs) : '');
    setSupplierChannel(item.supplierChannel || 'toko_offline');
    setSupplierName(item.supplierName);
    setSupplierWhatsapp(item.supplierWhatsapp || '');
    setSupplierAddress(item.supplierAddress || '');
    setSupplierNotes(item.supplierNotes || '');
    setNotes(item.notes || '');
    setPhotoDataUrl('');
    setPhotoPreview(item.photoUrl || '');
    setRemovePhoto(false);
    setFormError(null);
    setIsFormOpen(true);
  };

  const closeFormModal = () => {
    if (saving) return;
    setIsFormOpen(false);
    setFormError(null);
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
      setFormError('Gagal memproses foto. Pastikan file gambar valid.');
    }
  };

  const handleSupplierNameChange = (val: string) => {
    setSupplierName(val);
    const match = supplierDirectory.get(val.trim().toLowerCase());
    if (match) {
      if (!supplierWhatsapp.trim() && match.whatsapp) setSupplierWhatsapp(match.whatsapp);
      if (!supplierAddress.trim() && match.address) setSupplierAddress(match.address);
      if (!supplierNotes.trim() && match.notes) setSupplierNotes(match.notes);
    }
  };

  const handleDownloadTemplate = async () => {
    setFeedback(null);
    try {
      await downloadMaterialTemplateExcel();
    } catch {
      setFeedback({ type: 'err', text: 'Gagal mengunduh file template Excel.' });
    }
  };

  const handleImportSpreadsheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || importing || !canEdit) return;
    setFeedback(null);

    if (file.size > 25 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Ukuran file terlalu besar. Maksimal 25 MB.' });
      return;
    }

    setImporting(true);
    setImportProgress(null);
    let lastMaterials: MaterialStockItem[] | null = null;
    try {
      const parsed = await parseMaterialsSpreadsheet(file);
      if (parsed.length === 0) {
        setFeedback({
          type: 'err',
          text: 'Tidak ada baris data bahan yang valid ditemukan. Pastikan kolom Nama terisi sesuai template.',
        });
        return;
      }

      const hasPhotos = parsed.some((row) => Boolean(row.photoDataUrl));
      const batchSize = hasPhotos ? 25 : 150;
      setImportProgress({ done: 0, total: parsed.length });

      let createdCount = 0;
      let updatedCount = 0;
      let photoSavedCount = 0;
      let skippedCount = 0;

      for (let i = 0; i < parsed.length; i += batchSize) {
        const chunk = parsed.slice(i, i + batchSize);
        const isLastBatch = i + batchSize >= parsed.length;
        const res = await fetch('/api/materials/import', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            materials: chunk,
            skipActivity: !isLastBatch,
            totalBatchCount: parsed.length,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Gagal mengimpor data stok bahan.');
        }
        createdCount += Number(data.createdCount || 0);
        updatedCount += Number(data.updatedCount || 0);
        photoSavedCount += Number(data.photoSavedCount || 0);
        skippedCount += Number(data.skippedCount || 0);
        if (Array.isArray(data.materials)) {
          lastMaterials = data.materials;
        }
        if (Array.isArray(data.stockMovements)) {
          onStockMovementsUpdated(data.stockMovements);
        }
        setImportProgress({
          done: Math.min(i + chunk.length, parsed.length),
          total: parsed.length,
        });
      }

      if (lastMaterials) {
        onMaterialsUpdated(lastMaterials);
        setPage(1);
      }

      const summaryParts: string[] = [];
      if (createdCount > 0) summaryParts.push(`${createdCount} baru`);
      if (updatedCount > 0) summaryParts.push(`${updatedCount} diperbarui`);
      if (photoSavedCount > 0) summaryParts.push(`${photoSavedCount} foto tersimpan`);
      if (skippedCount > 0) summaryParts.push(`${skippedCount} dilewati`);

      setFeedback({
        type: 'ok',
        text:
          summaryParts.length > 0
            ? `Impor Excel selesai: ${summaryParts.join(', ')}.`
            : 'Impor Excel selesai, tidak ada perubahan data.',
      });
    } catch (err) {
      if (lastMaterials) {
        onMaterialsUpdated(lastMaterials);
      }
      const msg = err instanceof Error && err.message ? err.message : 'Gagal membaca file Excel.';
      setFeedback({ type: 'err', text: msg });
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const resolvedUnit = unitSelect === MANUAL_UNIT_VALUE ? customUnit.trim() : unitSelect.trim();
    if (!name.trim()) {
      setFormError('Nama bahan / manik wajib diisi.');
      return;
    }
    if (!barcode.trim()) {
      setFormError('Barcode wajib diisi atau klik tombol Buat Otomatis.');
      return;
    }
    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setFormError('Jumlah stok harus berupa angka 0 atau lebih.');
      return;
    }
    if (!resolvedUnit) {
      setFormError('Isi nama satuan terlebih dahulu.');
      return;
    }
    if (minStock.trim() !== '') {
      const parsedMin = Number(minStock);
      if (!Number.isFinite(parsedMin) || parsedMin < 0) {
        setFormError('Stok minimum harus berupa angka 0 atau lebih.');
        return;
      }
    }
    const priceChecks: Array<[string, string]> = [
      [purchasePrice, 'Harga kulaan'],
      [unitPrice, 'Harga satuan'],
      [pricePerPcs, 'Harga /pcs'],
    ];
    for (const [raw, label] of priceChecks) {
      if (raw.trim() !== '') {
        const parsedVal = Number(raw);
        if (!Number.isFinite(parsedVal) || parsedVal < 0) {
          setFormError(`${label} harus berupa angka 0 atau lebih.`);
          return;
        }
      }
    }

    setSaving(true);
    setFormError(null);
    setFeedback(null);
    try {
      const endpoint = editingItem ? `/api/materials/${editingItem.id}` : '/api/materials';
      const method = editingItem ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          variant: variant.trim(),
          barcode: barcode.trim(),
          quantity: parsedQty,
          unit: resolvedUnit,
          minStock: minStock.trim() === '' ? '' : Number(minStock),
          purchaseUnit: purchaseUnit.trim(),
          conversionFactor:
            conversionFactor.trim() === ''
              ? ''
              : sanitizeConversionFactor(conversionFactor) ?? '',
          purchasePrice: purchasePrice.trim() === '' ? '' : Number(purchasePrice),
          unitPrice: unitPrice.trim() === '' ? '' : Number(unitPrice),
          pricePerPcs: pricePerPcs.trim() === '' ? '' : Number(pricePerPcs),
          supplierName: supplierName.trim(),
          supplierChannel,
          supplierWhatsapp: supplierWhatsapp.trim(),
          supplierAddress: supplierAddress.trim(),
          supplierNotes: supplierNotes.trim(),
          notes: notes.trim(),
          ...(photoDataUrl ? { photoDataUrl } : {}),
          ...(removePhoto ? { removePhoto: true } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data?.error || 'Gagal menyimpan data stok bahan.');
        return;
      }
      onMaterialsUpdated(data.materials || []);
      if (Array.isArray(data.stockMovements)) {
        onStockMovementsUpdated(data.stockMovements);
      }
      setIsFormOpen(false);
      setFeedback({
        type: 'ok',
        text: editingItem
          ? `Stok "${name.trim()}" berhasil diperbarui.`
          : `Stok "${name.trim()}" berhasil ditambahkan ke gudang.`,
      });
    } catch {
      setFormError('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustStock = async (
    item: MaterialStockItem,
    payload: { delta: number } | { quantity: number }
  ) => {
    if (adjusting || !canEdit) return;
    setAdjusting(true);
    setDetailError(null);
    try {
      const res = await fetch(`/api/materials/${item.id}/adjust`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          ...payload,
          ...(adjustReason.trim() ? { reason: adjustReason.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDetailError(data?.error || 'Gagal memperbarui jumlah stok.');
        return;
      }
      onMaterialsUpdated(data.materials || []);
      if (Array.isArray(data.stockMovements)) {
        onStockMovementsUpdated(data.stockMovements);
      }
      setAdjustReason('');
    } catch {
      setDetailError('Gagal menghubungi server.');
    } finally {
      setAdjusting(false);
    }
  };

  const handleDelete = async (item: MaterialStockItem) => {
    if (deleting || !canDelete) return;
    setDeleting(true);
    setDetailError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/materials/${item.id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          ...(deleteReason.trim() ? { reason: deleteReason.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDetailError(data?.error || 'Gagal menghapus data stok.');
        return;
      }
      onMaterialsUpdated(data.materials || []);
      if (Array.isArray(data.stockMovements)) {
        onStockMovementsUpdated(data.stockMovements);
      }
      setSelectedItemId(null);
      setConfirmDelete(false);
      setDeleteReason('');
      setFeedback({ type: 'ok', text: `Stok "${item.name}" dihapus dan tercatat di riwayat mutasi.` });
    } catch {
      setDetailError('Gagal menghubungi server.');
    } finally {
      setDeleting(false);
    }
  };

  const handleBarcodeLookup = (code: string) => {
    const cleaned = code.trim();
    if (!cleaned) return;
    const found = materials.find(
      (m) => m.barcode.trim().toLowerCase() === cleaned.toLowerCase()
    );
    if (found) {
      setUnknownScannedBarcode(null);
      setFeedback(null);
      openDetailModal(found);
      return;
    }
    setUnknownScannedBarcode(cleaned);
    setFeedback({
      type: 'err',
      text: `Barcode "${cleaned}" belum terdaftar di stok gudang.`,
    });
  };

  const handleCopyBarcode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedBarcode(true);
      window.setTimeout(() => setCopiedBarcode(false), 1800);
    } catch {
      // Clipboard unavailable in restricted iframe
    }
  };

  const renderChannelBadge = (ch: ProcurementChannel, full = false) => {
    const meta = CHANNEL_OPTIONS.find((c) => c.id === ch) || CHANNEL_OPTIONS[0];
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${meta.badgeClass}`}
      >
        {ch === 'whatsapp' ? (
          <MessageCircle className="w-2.5 h-2.5" />
        ) : ch === 'online' ? (
          <Globe className="w-2.5 h-2.5" />
        ) : (
          <Store className="w-2.5 h-2.5" />
        )}
        <span>{full ? meta.label : meta.shortLabel}</span>
      </span>
    );
  };

  const renderStatusPill = (status: StockStatus) => {
    if (status === 'habis') {
      return (
        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-[#B83B44]/15 text-[#B83B44] border border-[#B83B44]/35">
          Habis
        </span>
      );
    }
    if (status === 'menipis') {
      return (
        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-[#9E630B]/15 text-[#9E630B] border border-[#9E630B]/35">
          Menipis
        </span>
      );
    }
    return (
      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-[#24724B]/12 text-[#24724B] border border-[#24724B]/30">
        Aman
      </span>
    );
  };

  return (
    <>
      <section className="relative bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={() => void exportMaterialStockExcel(filtered)}
          title="Ekspor stok manik & bahan ke Excel"
          aria-label="Ekspor stok manik & bahan ke Excel"
          className="absolute top-5 right-5 sm:top-6 sm:right-6 w-9 h-9 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl transition-colors cursor-pointer disabled:opacity-40"
        >
          <Download className="w-4 h-4" />
        </button>

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pr-12">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
              <Package className="w-5 h-5 text-[#A34257] shrink-0" />
              <span>Stok Manik &amp; Bahan ({filtered.length})</span>
            </h2>
            <p className="text-xs text-[#6D5854] mt-0.5">
              Cek jumlah stok gudang, barcode, satuan, dan info supplier.
              {outCount > 0 && (
                <>
                  {' '}
                  · <strong className="text-[#B83B44]">{outCount} habis</strong>
                </>
              )}
              {lowCount > 0 && (
                <>
                  {' '}
                  · <strong className="text-[#9E630B]">{lowCount} menipis</strong>
                </>
              )}
            </p>
            {inTransitCount > 0 && (
              <div className="mt-2 inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-[#9E630B]/10 border border-[#9E630B]/30 text-[11px] text-[#9E630B]">
                <span className="font-semibold tabular-nums">
                  {inTransitCount} barang dalam pengiriman (belum masuk stok asli)
                  {dueArrivalCount > 0 && ` · ${dueArrivalCount} siap ACC tiba`}
                </span>
                {onOpenShippingTab && (
                  <button
                    type="button"
                    onClick={onOpenShippingTab}
                    className="font-bold underline hover:text-[#7D4E08] cursor-pointer"
                  >
                    Buka Pengiriman Barang
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setUnknownScannedBarcode(null);
                setIsScannerOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] font-bold text-white bg-[#A34257] hover:bg-[#8B3548] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
              <span>Scan Barcode</span>
            </button>

            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => setIsOpnameOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#9E630B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#9E630B]/40 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Stock Opname</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLedgerMaterialId(null);
                    setIsLedgerOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#4D2F2D] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5 shrink-0" />
                  <span>Riwayat Mutasi</span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={materials.length === 0}
              onClick={() => {
                setPrintInitialMaterialId(null);
                setIsPrintModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#4D2F2D] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] rounded-xl transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>Cetak Label</span>
            </button>

            <button
              type="button"
              disabled={importing}
              onClick={() => void handleDownloadTemplate()}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#A34257] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#A34257]/40 rounded-xl transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>Unduh Template</span>
            </button>

            {canEdit && (
              <>
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleImportSpreadsheet(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => excelInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {importing ? (
                    <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {importing
                      ? importProgress && importProgress.total > 0
                        ? `Mengimpor ${importProgress.done}/${importProgress.total}...`
                        : 'Mengimpor...'
                      : 'Impor Excel'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => openCreateModal()}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-[11px] sm:text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Tambah Stok</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Single Unified Search Bar */}
        <div className="flex items-center gap-1.5 bg-[#F1ECE9] border border-[#D7CEC9] focus-within:border-[#A34257] focus-within:bg-[#FAF7F5] rounded-xl pl-3 pr-2 py-1.5 transition-colors">
          <Search className="w-4 h-4 text-[#6D5854] shrink-0 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari nama bahan, variasi, barcode, supplier, atau status..."
            aria-label="Cari nama bahan, variasi, barcode, supplier, atau status"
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
        </div>

        {feedback && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border text-xs ${
              feedback.type === 'ok'
                ? 'bg-[#24724B]/10 border-[#24724B]/35 text-[#24724B]'
                : 'bg-[#B83B44]/10 border-[#B83B44]/35 text-[#B83B44]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            {unknownScannedBarcode && canEdit && (
              <button
                type="button"
                onClick={() => openCreateModal(unknownScannedBarcode)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg bg-[#F2B6C0] text-[#3B2321] hover:bg-[#E89EA9] cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Tambah Stok Baru</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* Proactive Low/Out-of-Stock Alert Banner */}
      {(outCount > 0 || lowCount > 0) && (
        <div
          role="alert"
          className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            outCount > 0
              ? 'bg-[#B83B44]/10 border-[#B83B44]/35 text-[#4D2F2D]'
              : 'bg-[#9E630B]/10 border-[#9E630B]/35 text-[#4D2F2D]'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                outCount > 0 ? 'text-[#B83B44]' : 'text-[#9E630B]'
              }`}
            />
            <div className="text-xs min-w-0">
              <p className="font-bold">
                Pengingat Stok Gudang:{' '}
                {outCount > 0 && (
                  <span className="text-[#B83B44]">{outCount} bahan habis</span>
                )}
                {outCount > 0 && lowCount > 0 && ' · '}
                {lowCount > 0 && (
                  <span className="text-[#9E630B]">{lowCount} bahan menipis</span>
                )}
              </p>
              <p className="text-[11px] text-[#6D5854] mt-0.5">
                Segera ajukan kulakan ulang agar proses produksi tidak terhambat.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSearch(outCount > 0 ? 'habis' : 'menipis');
                setPage(1);
              }}
              className="px-3 py-1.5 text-[11px] font-semibold rounded-xl bg-white border border-[#D7CEC9] text-[#4D2F2D] hover:bg-[#FAF7F5] cursor-pointer whitespace-nowrap"
            >
              Lihat Daftar
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => setIsBatchReorderOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] font-bold rounded-xl bg-[#A34257] hover:bg-[#8B3548] text-white cursor-pointer whitespace-nowrap"
              >
                <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
                <span>Ajukan Kulakan Sekaligus</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stock Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D7CEC9] bg-[#FAF7F5] px-5 py-12 text-center space-y-2.5">
          <Package className="w-8 h-8 text-[#9A8783] mx-auto" />
          <p className="text-xs sm:text-sm text-[#6D5854]">
            {hasFilter
              ? 'Tidak ada stok bahan yang cocok dengan pencarian atau filter.'
              : 'Belum ada data stok manik & bahan di gudang.'}
          </p>
          {canEdit && !hasFilter && (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Stok Pertama</span>
            </button>
          )}
        </div>
      ) : (
        <>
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
                    {selectedIds.length} bahan dipilih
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
                    <span>
                      {selectedIds.length === 1 ? 'Edit' : `Edit Massal (${selectedIds.length})`}
                    </span>
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        setBulkError(null);
                        setBulkDeleteReason('');
                        setConfirmBulkDelete(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#B83B44] hover:bg-[#9E2F37] text-white text-xs font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus ({selectedIds.length})</span>
                    </button>
                  )}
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

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginated.map((item) => {
              const status = getStockStatus(item);
              const isChecked = selectedIdSet.has(item.id);
              const qtyColor =
                status === 'habis'
                  ? 'text-[#B83B44]'
                  : status === 'menipis'
                  ? 'text-[#9E630B]'
                  : 'text-[#24724B]';
              return (
                <article
                  key={item.id}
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
                        toggleSelectMaterial(item.id);
                      }}
                      aria-label={isChecked ? `Batal pilih ${item.name}` : `Pilih ${item.name}`}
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
                    onClick={() => openDetailModal(item)}
                    className={`w-full h-full text-left p-4 flex flex-col justify-between gap-3 cursor-pointer rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A34257] ${
                      canEdit ? 'pl-11' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {item.photoUrl ? (
                        <img
                          src={item.photoUrl}
                          alt={item.name}
                          className="w-16 h-16 rounded-xl object-cover border border-[#D7CEC9] bg-[#F1ECE9] shrink-0"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-xl border border-dashed border-[#D7CEC9] bg-[#F1ECE9] flex items-center justify-center text-[#9A8783] shrink-0">
                          <ImageIcon className="w-6 h-6" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="text-sm font-bold text-[#4D2F2D] leading-snug line-clamp-2 break-words">
                          {item.name}
                        </h3>
                        {item.variant && (
                          <p className="text-[11px] font-medium text-[#6D5854] truncate">
                            {item.variant}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="inline-flex items-center gap-1 text-[11px] font-mono text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9]/80 px-1.5 py-0.5 rounded-md max-w-full truncate">
                            <Barcode className="w-3 h-3 shrink-0" />
                            <span className="truncate">{item.barcode}</span>
                          </p>
                          {typeof item.pricePerPcs === 'number' ? (
                            <span className="text-[11px] font-semibold text-[#A34257] tabular-nums whitespace-nowrap">
                              {formatMaterialPrice(item.pricePerPcs)}/pcs
                            </span>
                          ) : typeof item.purchasePrice === 'number' ? (
                            <span className="text-[11px] font-semibold text-[#A34257] tabular-nums whitespace-nowrap">
                              {formatMaterialPrice(item.purchasePrice)}
                              {item.purchaseUnit ? `/${item.purchaseUnit}` : ''}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#D7CEC9]/80">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`text-sm font-bold tabular-nums ${qtyColor}`}>
                          {item.quantity.toLocaleString('id-ID')} {item.unit}
                        </span>
                        {status !== 'aman' && renderStatusPill(status)}
                      </div>
                      {item.supplierName.trim() && (
                        <div className="flex items-center gap-1.5 min-w-0 max-w-[52%]">
                          <span className="text-[11px] font-medium text-[#6D5854] truncate">
                            {item.supplierName}
                          </span>
                          {renderChannelBadge(item.supplierChannel)}
                        </div>
                      )}
                    </div>
                  </button>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-1 text-xs text-[#6D5854]">
              <span>
                Halaman {safePage} dari {totalPages} ({filtered.length} bahan)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage === 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Halaman sebelumnya"
                  className="p-1.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={safePage === totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Halaman berikutnya"
                  className="p-1.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Detail Modal */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="material-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
        >
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 my-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3
                  id="material-detail-title"
                  className="text-base sm:text-lg font-bold text-[#4D2F2D] break-words"
                >
                  {selectedItem.name}
                </h3>
                {selectedItem.variant && (
                  <p className="text-xs text-[#6D5854] mt-0.5 break-words">
                    Variasi: <span className="font-semibold text-[#4D2F2D]">{selectedItem.variant}</span>
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  {renderStatusPill(getStockStatus(selectedItem))}
                  {selectedItem.updatedAt && (
                    <span className="text-[11px] text-[#6D5854]">
                      Update {formatUpdatedAt(selectedItem.updatedAt)}
                      {selectedItem.updatedBy ? ` · ${selectedItem.updatedBy}` : ''}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {canEdit && !confirmDelete && (
                  <>
                    <button
                      type="button"
                      disabled={deleting || adjusting}
                      onClick={() => openEditModal(selectedItem)}
                      title="Ubah stok bahan"
                      aria-label="Ubah stok bahan"
                      className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#A34257] hover:bg-[#F1ECE9] cursor-pointer disabled:opacity-50"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deleting || adjusting}
                        onClick={() => setConfirmDelete(true)}
                        title="Hapus stok bahan (Owner / Admin)"
                        aria-label="Hapus stok bahan"
                        className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  disabled={deleting || adjusting}
                  onClick={closeDetailModal}
                  aria-label="Tutup detail stok"
                  className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {confirmDelete && canDelete && (
              <div className="space-y-2 p-3 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#B83B44] font-semibold">
                    Hapus data stok bahan ini? (Akan dicatat di Riwayat Mutasi)
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={240}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Alasan penghapusan (opsional)..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#B83B44]/35 rounded-lg text-[#4D2F2D] outline-none"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => {
                      setConfirmDelete(false);
                      setDeleteReason('');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDelete(selectedItem)}
                    className="px-3 py-1 rounded-lg bg-[#B83B44] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {deleting ? 'Menghapus...' : 'Ya, Hapus'}
                  </button>
                </div>
              </div>
            )}

            {detailError && (
              <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{detailError}</span>
              </div>
            )}

            {selectedItem.photoUrl && (
              <div className="rounded-xl border border-[#D7CEC9] bg-white overflow-hidden">
                <img
                  src={selectedItem.photoUrl}
                  alt={selectedItem.name}
                  className="w-full max-h-56 object-contain mx-auto"
                />
              </div>
            )}

            {/* Barcode Preview */}
            <div className="rounded-xl border border-[#D7CEC9] bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#6D5854] flex items-center gap-1">
                  <Barcode className="w-3.5 h-3.5" />
                  <span>Barcode Produk</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPrintInitialMaterialId(selectedItem.id);
                      setIsPrintModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#4D2F2D] bg-[#F1ECE9] hover:bg-[#E8E0DC] border border-[#D7CEC9] rounded-lg cursor-pointer"
                  >
                    <Printer className="w-3 h-3" />
                    <span>Cetak PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyBarcode(selectedItem.barcode)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#A34257] bg-[#F1ECE9] hover:bg-[#E8E0DC] border border-[#D7CEC9] rounded-lg cursor-pointer"
                  >
                    {copiedBarcode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedBarcode ? 'Tersalin' : 'Salin'}</span>
                  </button>
                </div>
              </div>
              <BarcodeSvg value={selectedItem.barcode} height={52} />
            </div>

            {/* Quantity & Quick Adjust */}
            <div className="rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] p-4 space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold text-[#6D5854]">Sisa Stok di Gudang</p>
                  <p className="text-2xl font-bold text-[#4D2F2D] tabular-nums mt-0.5">
                    {selectedItem.quantity.toLocaleString('id-ID')}{' '}
                    <span className="text-sm font-semibold text-[#6D5854]">
                      {selectedItem.unit}
                    </span>
                  </p>
                </div>
                {typeof selectedItem.minStock === 'number' && selectedItem.minStock > 0 && (
                  <div className="text-right">
                    <p className="text-[11px] text-[#6D5854]">Batas Minimum</p>
                    <p className="text-xs font-semibold text-[#4D2F2D] tabular-nums">
                      {selectedItem.minStock.toLocaleString('id-ID')} {selectedItem.unit}
                    </p>
                  </div>
                )}
              </div>

              {canEdit && (
                <div className="space-y-2 pt-2 border-t border-[#D7CEC9]">
                  <input
                    type="text"
                    maxLength={240}
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    placeholder="Alasan penyesuaian (opsional, misal: dipakai produksi / rusak)..."
                    className="w-full px-3 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={adjusting || selectedItem.quantity <= 0}
                      onClick={() => void handleAdjustStock(selectedItem, { delta: -1 })}
                      aria-label="Kurangi 1"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-white hover:bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] cursor-pointer disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" />
                      <span>1</span>
                    </button>
                    <button
                      type="button"
                      disabled={adjusting}
                      onClick={() => void handleAdjustStock(selectedItem, { delta: 1 })}
                      aria-label="Tambah 1"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-white hover:bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>1</span>
                    </button>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = Number(customQtyInput);
                        if (!Number.isFinite(val) || val < 0) {
                          setDetailError('Jumlah stok harus 0 atau lebih.');
                          return;
                        }
                        void handleAdjustStock(selectedItem, { quantity: val });
                      }}
                      className="flex items-center gap-1.5 flex-1 min-w-[150px] justify-end"
                    >
                      <FormattedNumberInput
                        allowDecimal
                        aria-label="Atur jumlah stok langsung"
                        value={customQtyInput}
                        onValueChange={(val) => setCustomQtyInput(val)}
                        className="w-24 px-2.5 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none tabular-nums"
                      />
                      <button
                        type="submit"
                        disabled={adjusting}
                        className="px-3 py-1.5 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {adjusting ? '...' : 'Atur'}
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {selectedItem.notes && (
                <p className="text-xs text-[#4D2F2D] pt-2 border-t border-[#D7CEC9] break-words">
                  <span className="text-[#6D5854] font-semibold">Catatan / Lokasi: </span>
                  {selectedItem.notes}
                </p>
              )}
            </div>

            {/* Pricing & Kulakan Info */}
            {(selectedItem.purchaseUnit ||
              typeof selectedItem.conversionFactor === 'number' ||
              typeof selectedItem.purchasePrice === 'number' ||
              typeof selectedItem.unitPrice === 'number' ||
              typeof selectedItem.pricePerPcs === 'number') && (
              <div className="rounded-xl border border-[#D7CEC9] bg-white p-4 space-y-2.5 text-xs">
                <p className="text-[11px] font-semibold text-[#6D5854] uppercase tracking-wide">
                  Harga, Kulakan &amp; Konversi
                </p>
                {selectedItem.purchaseUnit &&
                  typeof selectedItem.conversionFactor === 'number' &&
                  selectedItem.conversionFactor > 0 && (
                    <p className="text-[11px] font-semibold text-[#24724B] bg-[#24724B]/10 border border-[#24724B]/25 px-2.5 py-1.5 rounded-lg tabular-nums">
                      Konversi otomatis:{' '}
                      {formatConversionHint(
                        selectedItem.purchaseUnit,
                        selectedItem.unit,
                        selectedItem.conversionFactor
                      )}
                    </p>
                  )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] text-[#6D5854]">Satuan Kulaan</p>
                    <p className="font-semibold text-[#4D2F2D] mt-0.5">
                      {selectedItem.purchaseUnit || '-'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6D5854]">Harga Kulaan</p>
                    <p className="font-semibold text-[#4D2F2D] tabular-nums mt-0.5">
                      {typeof selectedItem.purchasePrice === 'number'
                        ? formatMaterialPrice(selectedItem.purchasePrice)
                        : '-'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6D5854]">Harga Satuan</p>
                    <p className="font-semibold text-[#4D2F2D] tabular-nums mt-0.5">
                      {typeof selectedItem.unitPrice === 'number'
                        ? formatMaterialPrice(selectedItem.unitPrice)
                        : '-'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6D5854]">Harga /pcs</p>
                    <p className="font-semibold text-[#A34257] tabular-nums mt-0.5">
                      {typeof selectedItem.pricePerPcs === 'number'
                        ? formatMaterialPrice(selectedItem.pricePerPcs)
                        : '-'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Supplier Info */}
            <div className="rounded-xl border border-[#D7CEC9] bg-white p-4 space-y-2 text-xs">
              <p className="text-[11px] font-semibold text-[#6D5854] uppercase tracking-wide">
                Toko Pemasok (Supplier)
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-[#4D2F2D] break-words">
                  {selectedItem.supplierName.trim() || 'Belum diisi'}
                </p>
                {selectedItem.supplierName.trim() &&
                  renderChannelBadge(selectedItem.supplierChannel, true)}
              </div>

              {selectedItem.supplierWhatsapp && (
                <div className="flex items-center gap-2 pt-1">
                  <MessageCircle className="w-3.5 h-3.5 text-[#24724B] shrink-0" />
                  {(() => {
                    const waHref = getSafeWaHref(selectedItem.supplierWhatsapp);
                    const displayNum = selectedItem.supplierWhatsapp.startsWith('62')
                      ? `+${selectedItem.supplierWhatsapp}`
                      : selectedItem.supplierWhatsapp;
                    return waHref ? (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#24724B] hover:underline tabular-nums"
                      >
                        {displayNum} (Chat WA)
                      </a>
                    ) : (
                      <span className="text-[#4D2F2D] tabular-nums">{displayNum}</span>
                    );
                  })()}
                </div>
              )}

              {selectedItem.supplierAddress && (
                <div className="flex items-start gap-2 text-[#4D2F2D]">
                  <MapPin className="w-3.5 h-3.5 text-[#6D5854] shrink-0 mt-0.5" />
                  <span className="break-words">{selectedItem.supplierAddress}</span>
                </div>
              )}

              {selectedItem.supplierNotes && (
                <p className="text-[#6D5854] pt-1 border-t border-[#D7CEC9]/70 break-words">
                  {selectedItem.supplierNotes}
                </p>
              )}

              {(() => {
                const primaryKey = selectedItem.supplierName.trim().toLowerCase();
                const baseName = selectedItem.name.trim().toLowerCase();
                const fullName = selectedItem.variant?.trim()
                  ? `${baseName} (${selectedItem.variant.trim().toLowerCase()})`
                  : baseName;
                const otherMap = new Map<
                  string,
                  {
                    storeName: string;
                    channel: ProcurementChannel;
                    storeWhatsapp?: string;
                    lastUnitPrice: number;
                    lastDate: string;
                    orderCount: number;
                  }
                >();
                for (const pr of procurement) {
                  const matchId = pr.materialId && pr.materialId === selectedItem.id;
                  const prName = pr.itemName.trim().toLowerCase();
                  const matchName = prName === baseName || prName === fullName;
                  if (!matchId && !matchName) continue;
                  const sKey = pr.storeName.trim().toLowerCase();
                  if (!sKey || sKey === primaryKey) continue;
                  const prev = otherMap.get(sKey);
                  const recDate = pr.date || pr.createdAt || '';
                  if (!prev) {
                    otherMap.set(sKey, {
                      storeName: pr.storeName.trim(),
                      channel: pr.channel || 'toko_offline',
                      storeWhatsapp: pr.storeWhatsapp,
                      lastUnitPrice: pr.unitPrice > 0 ? pr.unitPrice : 0,
                      lastDate: recDate,
                      orderCount: 1,
                    });
                  } else {
                    prev.orderCount += 1;
                    if (recDate >= prev.lastDate) {
                      prev.lastDate = recDate;
                      if (pr.unitPrice > 0) prev.lastUnitPrice = pr.unitPrice;
                      if (pr.channel) prev.channel = pr.channel;
                    }
                    if (!prev.storeWhatsapp && pr.storeWhatsapp) {
                      prev.storeWhatsapp = pr.storeWhatsapp;
                    }
                  }
                }
                const otherSuppliers = Array.from(otherMap.values()).sort((a, b) =>
                  b.lastDate.localeCompare(a.lastDate)
                );
                if (otherSuppliers.length === 0) return null;
                return (
                  <div className="pt-2.5 mt-1 border-t border-[#D7CEC9]/70 space-y-1.5">
                    <p className="text-[10px] font-semibold text-[#6D5854] uppercase tracking-wide">
                      Toko Kulakan Lainnya ({otherSuppliers.length})
                    </p>
                    <div className="space-y-1.5">
                      {otherSuppliers.map((sup) => {
                        const waHref = sup.storeWhatsapp ? getSafeWaHref(sup.storeWhatsapp) : null;
                        return (
                          <div
                            key={sup.storeName.toLowerCase()}
                            className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9]/70"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#4D2F2D] truncate">
                                {sup.storeName}
                              </p>
                              <p className="text-[10px] text-[#6D5854] tabular-nums">
                                {sup.lastUnitPrice > 0
                                  ? `Terakhir ${formatMaterialPrice(sup.lastUnitPrice)}`
                                  : 'Harga belum tercatat'}
                                {sup.orderCount > 1 ? ` · ${sup.orderCount}× beli` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {renderChannelBadge(sup.channel, true)}
                              {waHref && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Chat WA toko ini"
                                  className="text-[10px] font-semibold text-[#24724B] hover:underline"
                                >
                                  WA
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Per-Item Immutable Movement History */}
            {canEdit && (
              <div className="rounded-xl border border-[#D7CEC9] bg-white p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#6D5854] uppercase tracking-wide flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[#A34257]" />
                    <span>Riwayat Mutasi Item Ini</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLedgerMaterialId(selectedItem.id);
                      setIsLedgerOpen(true);
                    }}
                    className="text-[11px] font-semibold text-[#A34257] hover:underline cursor-pointer"
                  >
                    Lihat Semua
                  </button>
                </div>
                {selectedItemMovements.length === 0 ? (
                  <p className="text-[11px] text-[#9A8783]">
                    Belum ada riwayat mutasi tercatat untuk item ini.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedItemMovements.map((mv) => {
                      const meta = STOCK_MOVEMENT_META[mv.type] || STOCK_MOVEMENT_META.edit;
                      return (
                        <div
                          key={mv.id}
                          className="flex items-center justify-between gap-2 py-1.5 border-b last:border-b-0 border-[#F1ECE9]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex px-1.5 py-0.5 rounded border text-[9px] font-bold ${meta.colorClass}`}
                              >
                                {meta.label}
                              </span>
                              <span className="text-[11px] text-[#6D5854] truncate">
                                {mv.actorName}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#4D2F2D] truncate mt-0.5">
                              {mv.reason}
                            </p>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <p
                              className={`text-xs font-bold ${
                                mv.delta > 0
                                  ? 'text-[#24724B]'
                                  : mv.delta < 0
                                  ? 'text-[#B83B44]'
                                  : 'text-[#6D5854]'
                              }`}
                            >
                              {mv.delta > 0 ? `+${mv.delta}` : mv.delta} {mv.unit}
                            </p>
                            <p className="text-[10px] text-[#6D5854]">
                              {mv.qtyBefore} → {mv.qtyAfter}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="material-form-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeFormModal();
          }}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-xl p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 id="material-form-title" className="text-base font-bold text-[#4D2F2D]">
                {editingItem ? 'Ubah Stok Bahan' : 'Tambah Stok Manik & Bahan'}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={closeFormModal}
                aria-label="Tutup form stok"
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Photo Picker */}
            <div className="flex items-center gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              {photoPreview ? (
                <img
                  src={photoPreview}
                  alt="Preview foto bahan"
                  className="w-16 h-16 rounded-xl object-cover border border-[#D7CEC9] bg-white shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-xl border border-dashed border-[#D7CEC9] bg-white flex items-center justify-center text-[#9A8783] shrink-0">
                  <ImageIcon className="w-6 h-6" />
                </div>
              )}
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[#4D2F2D]">Foto Bahan / Manik</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handlePhotoSelect(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-white hover:bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{photoPreview ? 'Ganti Foto' : 'Pilih Foto'}</span>
                  </button>
                  {photoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoDataUrl('');
                        setPhotoPreview('');
                        setRemovePhoto(true);
                      }}
                      className="px-2.5 py-1.5 text-[11px] font-semibold text-[#B83B44] hover:bg-[#B83B44]/10 rounded-lg cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Name & Variant */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Nama Produk / Bahan / Manik *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={140}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Mutiara Sintetis 8mm"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Variasi (opsional)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={variant}
                  onChange={(e) => setVariant(e.target.value)}
                  placeholder="Contoh: Putih / Gold / 8mm"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>
            </div>

            {/* Barcode */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] font-semibold text-[#6D5854]">
                  Barcode Produk *
                </label>
                <button
                  type="button"
                  onClick={() => setBarcode(generateUniqueBarcode(materials))}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#A34257] hover:underline cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Buat Otomatis</span>
                </button>
              </div>
              <input
                type="text"
                required
                maxLength={64}
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                placeholder="Scan / ketik barcode atau klik Buat Otomatis"
                className="w-full px-3 py-2 text-xs sm:text-sm font-mono bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
              {barcode.trim() && (
                <div className="rounded-xl border border-[#D7CEC9] bg-white px-3 py-2">
                  <BarcodeSvg value={barcode} height={36} width={1.4} fontSize={11} />
                </div>
              )}
            </div>

            {/* Quantity, Unit & Min Stock */}
            <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Jumlah Stok *
                </label>
                <FormattedNumberInput
                  required
                  allowDecimal
                  value={quantity}
                  onValueChange={(val) => setQuantity(val)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Satuan *
                </label>
                <select
                  value={unitSelect}
                  onChange={(e) => setUnitSelect(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                >
                  {PRESET_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                  <option value={MANUAL_UNIT_VALUE}>Isi manual...</option>
                </select>
              </div>

              <div className="col-span-2 sm:col-span-4">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Stok Minimum (opsional)
                </label>
                <FormattedNumberInput
                  allowDecimal
                  value={minStock}
                  onValueChange={(val) => setMinStock(val)}
                  placeholder="Contoh: 5"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                />
              </div>
            </div>

            {unitSelect === MANUAL_UNIT_VALUE && (
              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Tulis Satuan Manual *
                </label>
                <input
                  type="text"
                  required
                  maxLength={32}
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value)}
                  placeholder="Contoh: ikat, kantong, toples, papan, lembar"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>
            )}

            {/* Pricing & Kulakan (Optional) */}
            <div className="space-y-2.5 p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              <p className="text-[11px] font-bold text-[#4D2F2D]">
                Harga, Kulakan &amp; Konversi Satuan (opsional)
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Satuan Kulaan (Beli)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={purchaseUnit}
                    onChange={(e) => {
                      const next = e.target.value;
                      setPurchaseUnit(next);
                      const resolvedStockUnit =
                        unitSelect === MANUAL_UNIT_VALUE ? customUnit.trim() : unitSelect.trim();
                      const suggested = suggestConversionFactor(next, resolvedStockUnit);
                      if (suggested && suggested > 1 && !conversionFactor.trim()) {
                        setConversionFactor(String(suggested));
                      }
                    }}
                    placeholder="Contoh: gross, pack, bungkus"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Isi per 1 {purchaseUnit.trim() || 'Satuan Beli'} (dalam{' '}
                    {unitSelect === MANUAL_UNIT_VALUE ? customUnit.trim() || 'stok' : unitSelect})
                  </label>
                  <FormattedNumberInput
                    allowDecimal
                    value={conversionFactor}
                    onValueChange={(val) => setConversionFactor(val)}
                    placeholder="Contoh: 144 (gross→pcs)"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Harga Kulaan (Rp)
                  </label>
                  <FormattedNumberInput
                    allowDecimal
                    value={purchasePrice}
                    onValueChange={(val) => setPurchasePrice(val)}
                    placeholder="Contoh: 25.000"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Harga Satuan (Rp)
                  </label>
                  <FormattedNumberInput
                    allowDecimal
                    value={unitPrice}
                    onValueChange={(val) => setUnitPrice(val)}
                    placeholder="Contoh: 5.000"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Harga /pcs (Rp)
                  </label>
                  <FormattedNumberInput
                    allowDecimal
                    value={pricePerPcs}
                    onValueChange={(val) => setPricePerPcs(val)}
                    placeholder="Contoh: 150"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                  />
                </div>
              </div>
              {(() => {
                const factorNum = sanitizeConversionFactor(conversionFactor);
                const stockUnit =
                  unitSelect === MANUAL_UNIT_VALUE ? customUnit.trim() || 'pcs' : unitSelect;
                const hint = formatConversionHint(
                  purchaseUnit.trim() || 'satuan beli',
                  stockUnit,
                  factorNum
                );
                if (!hint) return null;
                const pPrice = Number(purchasePrice);
                const estPerStock =
                  Number.isFinite(pPrice) && pPrice > 0 && factorNum && factorNum > 0
                    ? Math.round((pPrice / factorNum) * 100) / 100
                    : null;
                return (
                  <p className="text-[11px] text-[#24724B] bg-white/80 border border-[#24724B]/25 px-2.5 py-1.5 rounded-lg tabular-nums">
                    Saat kulakan diterima: <strong>{hint}</strong>
                    {estPerStock !== null
                      ? ` · Estimasi modal ${formatMaterialPrice(estPerStock)}/${stockUnit}`
                      : ''}
                  </p>
                );
              })()}
            </div>

            {/* Supplier Section */}
            <div className="space-y-3 p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
              <p className="text-[11px] font-bold text-[#4D2F2D]">Toko Pemasok (Supplier)</p>

              <div className="grid grid-cols-3 gap-1.5">
                {CHANNEL_OPTIONS.map((opt) => {
                  const active = supplierChannel === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSupplierChannel(opt.id)}
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-[11px] sm:text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? opt.id === 'whatsapp'
                            ? 'bg-[#24724B] text-white border-[#24724B]'
                            : 'bg-[#F2B6C0] text-[#3B2321] border-[#A34257]'
                          : 'bg-[#FAF7F5] text-[#6D5854] border-[#D7CEC9] hover:text-[#4D2F2D]'
                      }`}
                    >
                      {opt.id === 'whatsapp' ? (
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                      ) : opt.id === 'online' ? (
                        <Globe className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Store className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {opt.id === 'whatsapp'
                          ? 'WhatsApp'
                          : opt.id === 'online'
                          ? 'Online'
                          : 'Toko'}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    Nama Toko / Supplier (opsional)
                  </label>
                  <input
                    type="text"
                    list="material-supplier-suggestions"
                    maxLength={120}
                    value={supplierName}
                    onChange={(e) => handleSupplierNameChange(e.target.value)}
                    placeholder="Contoh: Toko Manik Jaya"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                  />
                  <datalist id="material-supplier-suggestions">
                    {supplierSuggestions.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    No. WhatsApp (opsional)
                  </label>
                  <input
                    type="tel"
                    maxLength={32}
                    value={supplierWhatsapp}
                    onChange={(e) => setSupplierWhatsapp(e.target.value)}
                    placeholder="Contoh: 081234567890"
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Alamat / Info Toko (opsional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={supplierAddress}
                  onChange={(e) => setSupplierAddress(e.target.value)}
                  placeholder="Contoh: Pasar Baru Lt. 2 Blok B / Shopee - Indah Craft"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Catatan Supplier (opsional)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={supplierNotes}
                  onChange={(e) => setSupplierNotes(e.target.value)}
                  placeholder="Contoh: Admin Bu Sari, min. order 5 bungkus"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>
            </div>

            {/* Item Notes / Shelf Location */}
            <div>
              <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                Catatan / Lokasi Rak (opsional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Rak A-2, wadah bening baris atas"
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={closeFormModal}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs sm:text-sm font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] cursor-pointer disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>
                  {saving ? 'Menyimpan...' : editingItem ? 'Simpan Perubahan' : 'Simpan Stok'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      <BarcodeScannerModal
        open={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeLookup}
        title="Scan Barcode Stok Gudang"
        subtitle="Arahkan kamera ke barcode barang untuk melihat detail, mutasi, atau menambah stok."
      />

      <StockOpnameModal
        open={isOpnameOpen}
        onClose={() => setIsOpnameOpen(false)}
        authToken={authToken}
        materials={materials}
        onSaved={(updatedMaterials, updatedMovements, summary) => {
          onMaterialsUpdated(updatedMaterials);
          onStockMovementsUpdated(updatedMovements);
          setFeedback({
            type: 'ok',
            text: `Stock opname ${summary.batchRef} tersimpan: ${summary.checkedCount} item dicek, ${summary.changedCount} berubah dan dicatat di Riwayat Mutasi.`,
          });
        }}
      />

      <StockLedgerModal
        open={isLedgerOpen}
        onClose={() => setIsLedgerOpen(false)}
        authToken={authToken}
        movements={stockMovements}
        totalCount={stockMovementsTotal}
        filterMaterialId={ledgerMaterialId}
        filterMaterialName={ledgerMaterialName}
        onClearMaterialFilter={() => setLedgerMaterialId(null)}
        onMovementsLoaded={(merged, total) => onStockMovementsUpdated(merged, total)}
      />

      <BarcodeLabelPrintModal
        open={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        materials={materials}
        initialMaterialId={printInitialMaterialId}
      />

      <BatchReorderModal
        open={isBatchReorderOpen}
        onClose={() => setIsBatchReorderOpen(false)}
        authToken={authToken}
        materials={materials}
        isManager={isManager}
        onSubmitted={({ procurement: nextProc, activities: nextActs, createdCount }) => {
          onProcurementUpdated?.(nextProc);
          if (Array.isArray(nextActs)) onActivitiesUpdated?.(nextActs);
          setFeedback({
            type: 'ok',
            text: `${createdCount} pengajuan kulakan stok kritis berhasil dikirim.`,
          });
        }}
      />

      {/* Bulk Edit Materials Modal */}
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
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden my-auto"
          >
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-[#D7CEC9]">
              <h3 className="text-base font-bold text-[#4D2F2D]">
                Edit Massal ({selectedIds.length} Bahan)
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
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <p className="text-[#6D5854]">
                Centang hanya kolom yang ingin diubah secara serentak. Kolom yang tidak dicentang tetap sama.
              </p>
              {bulkError && (
                <div className="p-2.5 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
                  {bulkError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.unit}
                    onChange={(e) => setBulkFields((p) => ({ ...p, unit: e.target.checked }))}
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Satuan Simpan
                    </label>
                    <input
                      type="text"
                      disabled={!bulkFields.unit}
                      value={bulkValues.unit}
                      onChange={(e) => setBulkValues((p) => ({ ...p, unit: e.target.value }))}
                      placeholder="pcs / butir / gram"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.minStock}
                    onChange={(e) => setBulkFields((p) => ({ ...p, minStock: e.target.checked }))}
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Stok Minimum
                    </label>
                    <FormattedNumberInput
                      allowDecimal
                      disabled={!bulkFields.minStock}
                      value={bulkValues.minStock}
                      onValueChange={(val) => setBulkValues((p) => ({ ...p, minStock: val }))}
                      placeholder="Misal: 100"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.purchaseUnit}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, purchaseUnit: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Satuan Beli
                    </label>
                    <input
                      type="text"
                      disabled={!bulkFields.purchaseUnit}
                      value={bulkValues.purchaseUnit}
                      onChange={(e) =>
                        setBulkValues((p) => ({ ...p, purchaseUnit: e.target.value }))
                      }
                      placeholder="gross / pack / bungkus"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.conversionFactor}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, conversionFactor: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Isi Konversi
                    </label>
                    <FormattedNumberInput
                      allowDecimal
                      disabled={!bulkFields.conversionFactor}
                      value={bulkValues.conversionFactor}
                      onValueChange={(val) =>
                        setBulkValues((p) => ({ ...p, conversionFactor: val }))
                      }
                      placeholder="Misal: 144"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.purchasePrice}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, purchasePrice: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Harga Kulaan (Rp)
                    </label>
                    <FormattedNumberInput
                      allowDecimal
                      disabled={!bulkFields.purchasePrice}
                      value={bulkValues.purchasePrice}
                      onValueChange={(val) =>
                        setBulkValues((p) => ({ ...p, purchasePrice: val }))
                      }
                      placeholder="Contoh: 25.000"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.unitPrice}
                    onChange={(e) => setBulkFields((p) => ({ ...p, unitPrice: e.target.checked }))}
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Harga Satuan (Rp)
                    </label>
                    <FormattedNumberInput
                      allowDecimal
                      disabled={!bulkFields.unitPrice}
                      value={bulkValues.unitPrice}
                      onValueChange={(val) => setBulkValues((p) => ({ ...p, unitPrice: val }))}
                      placeholder="Contoh: 5.000"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.pricePerPcs}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, pricePerPcs: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Harga /pcs (Rp)
                    </label>
                    <FormattedNumberInput
                      allowDecimal
                      disabled={!bulkFields.pricePerPcs}
                      value={bulkValues.pricePerPcs}
                      onValueChange={(val) => setBulkValues((p) => ({ ...p, pricePerPcs: val }))}
                      placeholder="Contoh: 150"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.supplierChannel}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, supplierChannel: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Jalur Beli
                    </label>
                    <select
                      disabled={!bulkFields.supplierChannel}
                      value={bulkValues.supplierChannel}
                      onChange={(e) =>
                        setBulkValues((p) => ({
                          ...p,
                          supplierChannel: e.target.value as ProcurementChannel,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg disabled:opacity-45"
                    >
                      <option value="toko_offline">Toko Langsung</option>
                      <option value="whatsapp">WhatsApp (WA)</option>
                      <option value="online">Online / Marketplace</option>
                    </select>
                  </div>
                </div>

                <div className="sm:col-span-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.supplierName}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, supplierName: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      Supplier / Toko Utama
                    </label>
                    <input
                      type="text"
                      disabled={!bulkFields.supplierName}
                      value={bulkValues.supplierName}
                      onChange={(e) =>
                        setBulkValues((p) => ({ ...p, supplierName: e.target.value }))
                      }
                      placeholder="Nama toko / supplier"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg disabled:opacity-45"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bulkFields.supplierWhatsapp}
                    onChange={(e) =>
                      setBulkFields((p) => ({ ...p, supplierWhatsapp: e.target.checked }))
                    }
                    className="accent-[#A34257]"
                  />
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-0.5">
                      No. WhatsApp Supplier
                    </label>
                    <input
                      type="tel"
                      disabled={!bulkFields.supplierWhatsapp}
                      value={bulkValues.supplierWhatsapp}
                      onChange={(e) =>
                        setBulkValues((p) => ({ ...p, supplierWhatsapp: e.target.value }))
                      }
                      placeholder="081234567890"
                      className="w-full px-2.5 py-1.5 bg-white border border-[#D7CEC9] rounded-lg tabular-nums disabled:opacity-45"
                    />
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-[#D7CEC9] bg-[#F1ECE9]/60">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setIsBulkEditOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#D7CEC9] bg-white text-[#4D2F2D] cursor-pointer"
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

      {/* Confirm Bulk Delete Materials Modal (Owner/Admin only) */}
      {confirmBulkDelete && canDelete && (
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
              Hapus {selectedIds.length} Item Stok?
            </h3>
            <p className="text-xs text-[#6D5854]">
              Seluruh bahan terpilih akan dihapus dari stok gudang. Riwayat penghapusan tetap tercatat permanen di <strong>Riwayat Mutasi</strong>.
            </p>
            <div>
              <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                Alasan Penghapusan (opsional)
              </label>
              <input
                type="text"
                maxLength={240}
                value={bulkDeleteReason}
                onChange={(e) => setBulkDeleteReason(e.target.value)}
                placeholder="Misal: Duplikat impor / item tidak dipakai"
                className="w-full px-3 py-2 text-xs bg-white border border-[#D7CEC9] rounded-xl outline-none"
              />
            </div>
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
  );
};
