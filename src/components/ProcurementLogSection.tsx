import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Globe,
  Loader2,
  MessageCircle,
  Package,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import {
  getProcurementDeliveryStatus,
  type ActivityItem,
  type AuthUser,
  type MaterialStockItem,
  type ProcurementChannel,
  type ProcurementRecord,
  type ProcurementStatus,
  type ProductMaster,
} from '../types';
import { exportProcurementExcel } from '../utils/brosExportImport';
import {
  formatDateTimeIndo,
  formatRupiah,
  formatTimeOnlyIndo,
  getLocalDateStr,
} from '../utils/periodFilter';
import {
  resolveConvertedStockQty,
  sanitizeConversionFactor,
  suggestConversionFactor,
} from '../utils/unitConversion';
import { BatchReorderModal } from './BatchReorderModal';
import { FormattedNumberInput } from './FormattedNumberInput';

export type ProcurementSubTab = 'pengajuan' | 'pengiriman' | 'catatan';

interface ProcurementLogSectionProps {
  currentUser: AuthUser;
  authToken: string;
  periodLabel: string;
  products: ProductMaster[];
  materials?: MaterialStockItem[];
  records: ProcurementRecord[];
  allRecords: ProcurementRecord[];
  onRecordsUpdated: (records: ProcurementRecord[]) => void;
  onMaterialsUpdated?: (materials: MaterialStockItem[]) => void;
  onActivitiesUpdated?: (activities: ActivityItem[]) => void;
  onStockMovementsUpdated?: (movements: any[], total?: number) => void;
  onOpenStockTab?: () => void;
  activeSubTab?: ProcurementSubTab;
  onSubTabChange?: (tab: ProcurementSubTab) => void;
}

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

const DEFAULT_UNITS = ['pcs', 'pack', 'renteng', 'butir', 'gram', 'kg', 'lusin', 'meter', 'roll', 'botol'];

function formatDateShort(dateStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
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

function getRecordStatus(rec: ProcurementRecord): ProcurementStatus {
  return rec.status || 'approved';
}

interface StoreAllocationDraft {
  id: string;
  storeName: string;
  channel: ProcurementChannel;
  storeWhatsapp: string;
  qty: string;
  unitPrice: string;
  totalPrice: string;
  isTotalManual: boolean;
  estimatedArrival: string;
  notes: string;
}

function makeStoreDraft(partial?: Partial<StoreAllocationDraft>): StoreAllocationDraft {
  return {
    id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    storeName: partial?.storeName ?? '',
    channel: partial?.channel ?? 'toko_offline',
    storeWhatsapp: partial?.storeWhatsapp ?? '',
    qty: partial?.qty ?? '1',
    unitPrice: partial?.unitPrice ?? '',
    totalPrice: partial?.totalPrice ?? '',
    isTotalManual: partial?.isTotalManual ?? false,
    estimatedArrival: partial?.estimatedArrival ?? '',
    notes: partial?.notes ?? '',
  };
}

function getSafeWaHref(raw?: string): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 16) return null;
  return `https://wa.me/${digits}`;
}

export const ProcurementLogSection: React.FC<ProcurementLogSectionProps> = ({
  currentUser,
  authToken,
  periodLabel,
  products,
  materials = [],
  records,
  allRecords,
  onRecordsUpdated,
  onMaterialsUpdated,
  onActivitiesUpdated,
  onStockMovementsUpdated,
  onOpenStockTab,
  activeSubTab: controlledSubTab,
  onSubTabChange,
}) => {
  const todayStr = getLocalDateStr();
  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const isWarehouse = currentUser.role === 'gudang';

  const [internalSubTab, setInternalSubTab] = useState<ProcurementSubTab>('catatan');
  const activeSubTab = controlledSubTab ?? internalSubTab;
  const setSubTab = (tab: ProcurementSubTab) => {
    setInternalSubTab(tab);
    onSubTabChange?.(tab);
    setPage(1);
  };

  // Filters & pagination
  const [search, setSearch] = useState('');
  const [dateFilterField, setDateFilterField] = useState<'date' | 'estimatedArrival' | 'receivedAt'>('date');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  // Modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isBatchReorderOpen, setIsBatchReorderOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<ProcurementRecord | null>(null);
  const [date, setDate] = useState(todayStr);
  const [estimatedArrival, setEstimatedArrival] = useState('');
  const [itemName, setItemName] = useState('');
  const [materialId, setMaterialId] = useState<string>('');
  const [qty, setQty] = useState('1');
  const [unit, setUnit] = useState('pcs');
  const [conversionFactor, setConversionFactor] = useState('');
  const [targetStockUnit, setTargetStockUnit] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [totalPrice, setTotalPrice] = useState('');
  const [isTotalManual, setIsTotalManual] = useState(false);
  const [channel, setChannel] = useState<ProcurementChannel>('toko_offline');
  const [storeName, setStoreName] = useState('');
  const [storeWhatsapp, setStoreWhatsapp] = useState('');
  const [extraStores, setExtraStores] = useState<StoreAllocationDraft[]>([]);
  const [notes, setNotes] = useState('');
  const [markAsReceived, setMarkAsReceived] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Review (ACC / Tolak) modal state
  const [reviewModal, setReviewModal] = useState<{
    record: ProcurementRecord;
    decision: 'approve' | 'reject';
    estimatedArrival: string;
    note: string;
  } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Arrival ACC (Pengiriman Barang -> Stok Gudang asli) modal state
  const [receiveModal, setReceiveModal] = useState<{
    record: ProcurementRecord;
    receivedQty: string;
    conversionFactor: string;
    note: string;
  } | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [receiveError, setReceiveError] = useState<string | null>(null);

  // List actions
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isFormRequestMode = useMemo(() => {
    if (editingRecord) {
      const st = getRecordStatus(editingRecord);
      return st === 'pending' || st === 'rejected';
    }
    return isWarehouse;
  }, [editingRecord, isWarehouse]);

  // Low-stock / out-of-stock materials for quick request pick
  const lowStockMaterials = useMemo(() => {
    return materials
      .filter(
        (m) =>
          m.quantity <= 0 ||
          (typeof m.minStock === 'number' && m.minStock > 0 && m.quantity <= m.minStock)
      )
      .sort((a, b) => a.quantity - b.quantity);
  }, [materials]);

  // Split counts (pengajuan & pengiriman always read from allRecords so nothing is hidden by stale period filter)
  const { pendingCount, rejectedCount, inTransitCount, dueArrivalCount, receivedCount } = useMemo(() => {
    let pending = 0;
    let rejected = 0;
    let inTransit = 0;
    let dueArrival = 0;
    let received = 0;
    for (const r of allRecords) {
      const st = getRecordStatus(r);
      if (st === 'pending') pending += 1;
      else if (st === 'rejected') rejected += 1;
      else {
        const ds = getProcurementDeliveryStatus(r);
        if (ds === 'in_transit') {
          inTransit += 1;
          if (r.estimatedArrival && r.estimatedArrival <= todayStr) {
            dueArrival += 1;
          }
        } else {
          received += 1;
        }
      }
    }
    return {
      pendingCount: pending,
      rejectedCount: rejected,
      inTransitCount: inTransit,
      dueArrivalCount: dueArrival,
      receivedCount: received,
    };
  }, [allRecords, todayStr]);

  // Autocomplete suggestions
  const itemSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const m of materials) {
      if (m.name.trim()) {
        set.add(m.variant?.trim() ? `${m.name.trim()} (${m.variant.trim()})` : m.name.trim());
      }
    }
    for (const r of allRecords) {
      if (r.itemName.trim()) set.add(r.itemName.trim());
    }
    for (const p of products) {
      for (const b of p.beads) {
        if (b.beadName.trim()) set.add(b.beadName.trim());
      }
      if (p.name.trim()) set.add(p.name.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [allRecords, products, materials]);

  const storeSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRecords) {
      if (r.storeName.trim()) set.add(r.storeName.trim());
    }
    for (const m of materials) {
      if (m.supplierName.trim()) set.add(m.supplierName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [allRecords, materials]);

  // Directory of known store contact metadata for auto-filling channel & WA
  const storeDirectoryMap = useMemo(() => {
    const map = new Map<
      string,
      { storeName: string; channel: ProcurementChannel; storeWhatsapp: string }
    >();
    for (const r of allRecords) {
      const key = r.storeName.trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, {
          storeName: r.storeName.trim(),
          channel: r.channel || 'toko_offline',
          storeWhatsapp: r.storeWhatsapp || '',
        });
      } else if (!map.get(key)!.storeWhatsapp && r.storeWhatsapp) {
        map.get(key)!.storeWhatsapp = r.storeWhatsapp;
      }
    }
    for (const m of materials) {
      const key = m.supplierName.trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, {
          storeName: m.supplierName.trim(),
          channel: m.supplierChannel || 'toko_offline',
          storeWhatsapp: m.supplierWhatsapp || '',
        });
      } else if (!map.get(key)!.storeWhatsapp && m.supplierWhatsapp) {
        map.get(key)!.storeWhatsapp = m.supplierWhatsapp;
      }
    }
    return map;
  }, [allRecords, materials]);

  // All previously known stores for the currently selected material / item
  const knownStoresForItem = useMemo(() => {
    const trimmedName = itemName.trim().toLowerCase();
    if (!materialId && !trimmedName) return [];
    const linkedMat = materialId ? materials.find((m) => m.id === materialId) : undefined;
    const byStore = new Map<
      string,
      {
        storeName: string;
        channel: ProcurementChannel;
        storeWhatsapp: string;
        lastUnitPrice: number;
        lastDate: string;
      }
    >();
    if (linkedMat?.supplierName?.trim()) {
      const key = linkedMat.supplierName.trim().toLowerCase();
      byStore.set(key, {
        storeName: linkedMat.supplierName.trim(),
        channel: linkedMat.supplierChannel || 'toko_offline',
        storeWhatsapp: linkedMat.supplierWhatsapp || '',
        lastUnitPrice: Math.round(linkedMat.purchasePrice || linkedMat.unitPrice || 0),
        lastDate: '',
      });
    }
    for (const r of allRecords) {
      const matchById = Boolean(materialId && r.materialId && r.materialId === materialId);
      const matchByName = Boolean(
        trimmedName && r.itemName.trim().toLowerCase() === trimmedName
      );
      if (!matchById && !matchByName) continue;
      const key = r.storeName.trim().toLowerCase();
      if (!key) continue;
      const existing = byStore.get(key);
      const recDate = r.date || r.createdAt || '';
      if (!existing || recDate > existing.lastDate) {
        byStore.set(key, {
          storeName: r.storeName.trim(),
          channel: r.channel || existing?.channel || 'toko_offline',
          storeWhatsapp: r.storeWhatsapp || existing?.storeWhatsapp || '',
          lastUnitPrice: r.unitPrice > 0 ? r.unitPrice : existing?.lastUnitPrice || 0,
          lastDate: recDate,
        });
      } else if (!existing.storeWhatsapp && r.storeWhatsapp) {
        existing.storeWhatsapp = r.storeWhatsapp;
      }
    }
    return Array.from(byStore.values());
  }, [allRecords, materials, materialId, itemName]);

  // Filtered records per sub-tab
  const hasLocalFilter = Boolean(search.trim() || dateFrom || dateTo);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    // Always pull from allRecords so Riwayat Kulakan is never hidden by a narrow global period filter
    const baseList =
      activeSubTab === 'pengajuan'
        ? allRecords.filter((r) => {
            const st = getRecordStatus(r);
            return st === 'pending' || st === 'rejected';
          })
        : activeSubTab === 'pengiriman'
        ? allRecords.filter((r) => getProcurementDeliveryStatus(r) === 'in_transit')
        : allRecords.filter((r) => getProcurementDeliveryStatus(r) === 'received');

    const matched = baseList.filter((r) => {
      if (dateFrom || dateTo) {
        const rawTargetDate =
          dateFilterField === 'estimatedArrival'
            ? r.estimatedArrival || ''
            : dateFilterField === 'receivedAt'
            ? (r.receivedAt || r.date || '').slice(0, 10)
            : (r.date || r.createdAt || '').slice(0, 10);
        if (!rawTargetDate) return false;
        if (dateFrom && rawTargetDate < dateFrom) return false;
        if (dateTo && rawTargetDate > dateTo) return false;
      }
      if (q) {
        const etaFormatted = r.estimatedArrival
          ? formatDateShort(r.estimatedArrival).toLowerCase()
          : '';
        const orderDateFormatted = r.date ? formatDateShort(r.date).toLowerCase() : '';
        const recvDateRaw = r.receivedAt ? r.receivedAt.slice(0, 10) : '';
        const recvDateFormatted = recvDateRaw ? formatDateShort(recvDateRaw).toLowerCase() : '';
        const haystack = [
          r.itemName,
          r.storeName,
          r.storeWhatsapp || '',
          r.date || '',
          orderDateFormatted,
          r.estimatedArrival || '',
          etaFormatted,
          recvDateRaw,
          recvDateFormatted,
          r.notes || '',
          r.receiveNote || '',
          r.receivedBy || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (activeSubTab === 'pengajuan') {
      return [...matched].sort((a, b) => {
        const aPending = getRecordStatus(a) === 'pending' ? 0 : 1;
        const bPending = getRecordStatus(b) === 'pending' ? 0 : 1;
        if (aPending !== bPending) return aPending - bPending;
        return (b.requestedAt || b.createdAt || '').localeCompare(
          a.requestedAt || a.createdAt || ''
        );
      });
    }
    if (activeSubTab === 'pengiriman') {
      return [...matched].sort((a, b) => {
        const aEta = a.estimatedArrival || '9999-12-31';
        const bEta = b.estimatedArrival || '9999-12-31';
        const cmp = aEta.localeCompare(bEta);
        if (cmp !== 0) return cmp;
        return (b.reviewedAt || b.createdAt || '').localeCompare(
          a.reviewedAt || a.createdAt || ''
        );
      });
    }
    return [...matched].sort((a, b) =>
      (b.date || b.receivedAt || b.createdAt || '').localeCompare(
        a.date || a.receivedAt || a.createdAt || ''
      )
    );
  }, [activeSubTab, allRecords, dateFilterField, dateFrom, dateTo, search]);

  const totalSpent = useMemo(
    () => filtered.reduce((sum, r) => sum + r.totalPrice, 0),
    [filtered]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const applyMaterialToForm = (mat: MaterialStockItem) => {
    const displayName = mat.variant?.trim()
      ? `${mat.name.trim()} (${mat.variant.trim()})`
      : mat.name.trim();
    const orderUnit = mat.purchaseUnit?.trim() || mat.unit?.trim() || 'pcs';
    const stockUnit = mat.unit?.trim() || orderUnit;
    const autoFactor =
      sanitizeConversionFactor(mat.conversionFactor) ||
      suggestConversionFactor(orderUnit, stockUnit);

    setMaterialId(mat.id);
    setItemName(displayName);
    setUnit(orderUnit);
    setTargetStockUnit(stockUnit);
    setConversionFactor(
      autoFactor && autoFactor > 1 && orderUnit.toLowerCase() !== stockUnit.toLowerCase()
        ? String(autoFactor)
        : ''
    );
    const suggestedPrice =
      typeof mat.purchasePrice === 'number' && mat.purchasePrice > 0
        ? mat.purchasePrice
        : typeof mat.unitPrice === 'number' && mat.unitPrice > 0
        ? mat.unitPrice
        : null;
    const targetNeeded =
      typeof mat.minStock === 'number' && mat.minStock > 0
        ? Math.max(1, Math.ceil(mat.minStock * 2 - mat.quantity))
        : 1;
    const suggestedQty =
      autoFactor && autoFactor > 1 && orderUnit.toLowerCase() !== stockUnit.toLowerCase()
        ? Math.max(1, Math.ceil(targetNeeded / autoFactor))
        : targetNeeded;
    setQty(String(suggestedQty));
    if (suggestedPrice !== null) {
      setUnitPrice(String(Math.round(suggestedPrice)));
      setTotalPrice(String(Math.round(suggestedQty * suggestedPrice)));
      setIsTotalManual(false);
    }
    if (mat.supplierName?.trim()) setStoreName(mat.supplierName.trim());
    if (mat.supplierChannel) setChannel(mat.supplierChannel);
    if (mat.supplierWhatsapp?.trim()) setStoreWhatsapp(mat.supplierWhatsapp.trim());
  };

  const handleItemNameInput = (val: string) => {
    setItemName(val);
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) {
      setMaterialId('');
      setTargetStockUnit('');
      return;
    }
    const found = materials.find((m) => {
      const base = m.name.trim().toLowerCase();
      if (base === trimmed) return true;
      const v = (m.variant || '').trim().toLowerCase();
      return Boolean(v && `${base} (${v})` === trimmed);
    });
    if (found) {
      setMaterialId(found.id);
      setTargetStockUnit(found.unit || '');
      const autoFactor =
        sanitizeConversionFactor(found.conversionFactor) ||
        suggestConversionFactor(unit, found.unit);
      if (
        !conversionFactor.trim() &&
        autoFactor &&
        autoFactor > 1 &&
        unit.trim().toLowerCase() !== (found.unit || '').trim().toLowerCase()
      ) {
        setConversionFactor(String(autoFactor));
      }
      if (!storeName.trim() && found.supplierName?.trim()) {
        setStoreName(found.supplierName.trim());
        setChannel(found.supplierChannel || 'toko_offline');
        if (found.supplierWhatsapp?.trim()) setStoreWhatsapp(found.supplierWhatsapp.trim());
      }
      if (!unitPrice && (found.purchasePrice || found.unitPrice)) {
        const p = Math.round(found.purchasePrice || found.unitPrice || 0);
        if (p > 0) {
          setUnitPrice(String(p));
          if (!isTotalManual) {
            setTotalPrice(String(Math.round((Number(qty) || 1) * p)));
          }
        }
      }
    } else {
      setMaterialId('');
      setTargetStockUnit('');
    }
  };

  const openCreateModal = () => {
    setEditingRecord(null);
    setDate(todayStr);
    setEstimatedArrival('');
    setItemName('');
    setMaterialId('');
    setQty('1');
    setUnit('pcs');
    setConversionFactor('');
    setTargetStockUnit('');
    setUnitPrice('');
    setTotalPrice('');
    setIsTotalManual(false);
    setChannel('toko_offline');
    setStoreName('');
    setStoreWhatsapp('');
    setExtraStores([]);
    setNotes('');
    setMarkAsReceived(false);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (rec: ProcurementRecord) => {
    setEditingRecord(rec);
    setDate(rec.date || todayStr);
    setEstimatedArrival(rec.estimatedArrival || '');
    setItemName(rec.itemName);
    setMaterialId(rec.materialId || '');
    setQty(String(rec.qty));
    setUnit(rec.unit || 'pcs');
    setConversionFactor(
      typeof rec.conversionFactor === 'number' && rec.conversionFactor > 0
        ? String(rec.conversionFactor)
        : ''
    );
    setTargetStockUnit(rec.targetStockUnit || '');
    setUnitPrice(rec.unitPrice > 0 ? String(rec.unitPrice) : '');
    setTotalPrice(rec.totalPrice > 0 ? String(rec.totalPrice) : '');
    const expected = Math.round(rec.qty * rec.unitPrice);
    setIsTotalManual(rec.totalPrice !== expected);
    setChannel(rec.channel || 'toko_offline');
    setStoreName(rec.storeName);
    setStoreWhatsapp(rec.storeWhatsapp || '');
    setExtraStores([]);
    setNotes(rec.notes || '');
    setMarkAsReceived(getProcurementDeliveryStatus(rec) === 'received');
    setFormError(null);
    setIsFormOpen(true);
  };

  const closeFormModal = () => {
    if (saving) return;
    setIsFormOpen(false);
    setFormError(null);
  };

  const openReviewModal = (record: ProcurementRecord, decision: 'approve' | 'reject') => {
    setReviewError(null);
    setReviewModal({
      record,
      decision,
      estimatedArrival: record.estimatedArrival || '',
      note: '',
    });
  };

  const openReceiveModal = (record: ProcurementRecord) => {
    setReceiveError(null);
    const linkedMat = record.materialId
      ? materials.find((m) => m.id === record.materialId)
      : undefined;
    const conv = resolveConvertedStockQty(
      record.qty,
      record.unit,
      linkedMat,
      record.conversionFactor
    );
    setReceiveModal({
      record,
      receivedQty: String(record.qty),
      conversionFactor:
        conv.usedFactor > 1
          ? String(conv.usedFactor)
          : record.conversionFactor
          ? String(record.conversionFactor)
          : '',
      note: '',
    });
  };

  useEffect(() => {
    if (!isFormOpen && !reviewModal && !receiveModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (receiveModal && !receiving) {
          setReceiveModal(null);
          setReceiveError(null);
        } else if (reviewModal && !reviewing) {
          setReviewModal(null);
          setReviewError(null);
        } else if (isFormOpen && !saving) {
          setIsFormOpen(false);
          setFormError(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFormOpen, saving, reviewModal, reviewing, receiveModal, receiving]);

  const syncAutoTotal = (nextQtyStr: string, nextUnitPriceStr: string) => {
    const q = Number(nextQtyStr);
    const up = Number(nextUnitPriceStr);
    if (Number.isFinite(q) && q > 0 && Number.isFinite(up) && up >= 0 && nextUnitPriceStr !== '') {
      setTotalPrice(String(Math.round(q * up)));
    } else if (nextUnitPriceStr === '') {
      setTotalPrice('');
    }
  };

  const handleQtyChange = (val: string) => {
    setQty(val);
    if (!isTotalManual) syncAutoTotal(val, unitPrice);
  };

  const handleUnitPriceChange = (val: string) => {
    setUnitPrice(val);
    if (!isTotalManual) syncAutoTotal(qty, val);
  };

  const handleTotalPriceChange = (val: string) => {
    setTotalPrice(val);
    if (val === '') {
      setIsTotalManual(false);
      return;
    }
    const expected = Math.round((Number(qty) || 0) * (Number(unitPrice) || 0));
    setIsTotalManual(Number(val) !== expected);
  };

  const updateExtraStore = (id: string, patch: Partial<StoreAllocationDraft>) => {
    setExtraStores((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, ...patch };
        if (
          (patch.qty !== undefined || patch.unitPrice !== undefined) &&
          !next.isTotalManual
        ) {
          const q = Number(next.qty);
          const up = Number(next.unitPrice);
          if (Number.isFinite(q) && q > 0 && Number.isFinite(up) && up >= 0 && next.unitPrice !== '') {
            next.totalPrice = String(Math.round(q * up));
          } else if (next.unitPrice === '') {
            next.totalPrice = '';
          }
        }
        return next;
      })
    );
  };

  const applyKnownStoreQuickPick = (known: {
    storeName: string;
    channel: ProcurementChannel;
    storeWhatsapp: string;
    lastUnitPrice: number;
  }) => {
    const targetKey = known.storeName.trim().toLowerCase();
    // Skip if already present
    if (storeName.trim().toLowerCase() === targetKey) return;
    if (extraStores.some((s) => s.storeName.trim().toLowerCase() === targetKey)) return;

    const priceStr = known.lastUnitPrice > 0 ? String(Math.round(known.lastUnitPrice)) : '';
    if (!storeName.trim()) {
      setStoreName(known.storeName);
      setChannel(known.channel);
      setStoreWhatsapp(known.storeWhatsapp);
      if (!unitPrice && priceStr) {
        setUnitPrice(priceStr);
        if (!isTotalManual) syncAutoTotal(qty, priceStr);
      }
      return;
    }
    if (editingRecord) {
      setStoreName(known.storeName);
      setChannel(known.channel);
      setStoreWhatsapp(known.storeWhatsapp);
      if (priceStr) {
        setUnitPrice(priceStr);
        if (!isTotalManual) syncAutoTotal(qty, priceStr);
      }
      return;
    }
    // Check for an empty extra row first
    const emptyIdx = extraStores.findIndex((s) => !s.storeName.trim());
    const draftQty = qty || '1';
    const draftTotal =
      priceStr && Number(draftQty) > 0
        ? String(Math.round(Number(draftQty) * Number(priceStr)))
        : '';
    if (emptyIdx >= 0) {
      const targetId = extraStores[emptyIdx].id;
      updateExtraStore(targetId, {
        storeName: known.storeName,
        channel: known.channel,
        storeWhatsapp: known.storeWhatsapp,
        ...(priceStr ? { unitPrice: priceStr, totalPrice: draftTotal, isTotalManual: false } : {}),
      });
      return;
    }
    setExtraStores((prev) => [
      ...prev,
      makeStoreDraft({
        storeName: known.storeName,
        channel: known.channel,
        storeWhatsapp: known.storeWhatsapp,
        qty: draftQty,
        unitPrice: priceStr || unitPrice,
        totalPrice:
          draftTotal ||
          (unitPrice && Number(draftQty) > 0
            ? String(Math.round(Number(draftQty) * Number(unitPrice)))
            : ''),
      }),
    ]);
  };

  const handlePrimaryStoreNameChange = (val: string) => {
    setStoreName(val);
    const known = storeDirectoryMap.get(val.trim().toLowerCase());
    if (known) {
      setChannel(known.channel);
      if (known.storeWhatsapp && !storeWhatsapp.trim()) {
        setStoreWhatsapp(known.storeWhatsapp);
      }
    }
  };

  const handleExtraStoreNameChange = (id: string, val: string) => {
    const known = storeDirectoryMap.get(val.trim().toLowerCase());
    setExtraStores((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        return {
          ...row,
          storeName: val,
          ...(known
            ? {
                channel: known.channel,
                storeWhatsapp: row.storeWhatsapp.trim() || known.storeWhatsapp,
              }
            : {}),
        };
      })
    );
  };

  const isMultiStoreForm = !editingRecord && extraStores.length > 0;

  const multiStoreSummary = useMemo(() => {
    if (!isMultiStoreForm) return null;
    const rows = [
      {
        qty: Number(qty) || 0,
        unitPrice: Number(unitPrice) || 0,
        totalPrice:
          totalPrice !== ''
            ? Number(totalPrice) || 0
            : Math.round((Number(qty) || 0) * (Number(unitPrice) || 0)),
      },
      ...extraStores.map((s) => ({
        qty: Number(s.qty) || 0,
        unitPrice: Number(s.unitPrice) || 0,
        totalPrice:
          s.totalPrice !== ''
            ? Number(s.totalPrice) || 0
            : Math.round((Number(s.qty) || 0) * (Number(s.unitPrice) || 0)),
      })),
    ];
    const totalQty = Math.round(rows.reduce((sum, r) => sum + Math.max(0, r.qty), 0) * 100) / 100;
    const grandTotal = rows.reduce((sum, r) => sum + Math.max(0, r.totalPrice), 0);
    return { count: rows.length, totalQty, grandTotal };
  }, [isMultiStoreForm, qty, unitPrice, totalPrice, extraStores]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!itemName.trim()) {
      setFormError('Nama produk / bahan wajib diisi.');
      return;
    }
    if (!storeName.trim()) {
      setFormError(
        isMultiStoreForm
          ? 'Nama toko / supplier pada Toko 1 wajib diisi.'
          : 'Nama toko / supplier wajib diisi.'
      );
      return;
    }
    const parsedQty = Number(qty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setFormError(isMultiStoreForm ? 'Jumlah pada Toko 1 harus lebih dari 0.' : 'Jumlah harus lebih dari 0.');
      return;
    }
    const parsedUnitPrice = Number(unitPrice) || 0;
    const parsedTotalPrice =
      totalPrice !== '' ? Number(totalPrice) || 0 : Math.round(parsedQty * parsedUnitPrice);
    if (!isFormRequestMode && parsedUnitPrice <= 0 && parsedTotalPrice <= 0) {
      setFormError(
        isMultiStoreForm
          ? 'Isi harga satuan atau total harga pada Toko 1 lebih dari 0.'
          : 'Isi harga satuan atau total harga lebih dari 0.'
      );
      return;
    }

    let storesPayload:
      | Array<{
          storeName: string;
          channel: ProcurementChannel;
          storeWhatsapp?: string;
          qty: number;
          unitPrice: number;
          totalPrice: number;
          estimatedArrival?: string;
          notes?: string;
        }>
      | undefined;

    if (isMultiStoreForm) {
      storesPayload = [
        {
          storeName: storeName.trim(),
          channel,
          ...(channel === 'whatsapp' && storeWhatsapp.trim()
            ? { storeWhatsapp: storeWhatsapp.trim() }
            : {}),
          qty: parsedQty,
          unitPrice: parsedUnitPrice,
          totalPrice: parsedTotalPrice,
          estimatedArrival: estimatedArrival || '',
          notes: notes.trim(),
        },
      ];
      for (let i = 0; i < extraStores.length; i += 1) {
        const s = extraStores[i];
        const idxLabel = `Toko ${i + 2}`;
        if (!s.storeName.trim()) {
          setFormError(`Nama toko / supplier pada ${idxLabel} wajib diisi.`);
          return;
        }
        const sQty = Number(s.qty);
        if (!Number.isFinite(sQty) || sQty <= 0) {
          setFormError(`Jumlah pada ${idxLabel} (${s.storeName.trim()}) harus lebih dari 0.`);
          return;
        }
        const sUnitPrice = Number(s.unitPrice) || 0;
        const sTotalPrice =
          s.totalPrice !== '' ? Number(s.totalPrice) || 0 : Math.round(sQty * sUnitPrice);
        if (!isFormRequestMode && sUnitPrice <= 0 && sTotalPrice <= 0) {
          setFormError(
            `Isi harga satuan atau total harga pada ${idxLabel} (${s.storeName.trim()}) lebih dari 0.`
          );
          return;
        }
        storesPayload.push({
          storeName: s.storeName.trim(),
          channel: s.channel,
          ...(s.channel === 'whatsapp' && s.storeWhatsapp.trim()
            ? { storeWhatsapp: s.storeWhatsapp.trim() }
            : {}),
          qty: sQty,
          unitPrice: sUnitPrice,
          totalPrice: sTotalPrice,
          estimatedArrival: s.estimatedArrival || estimatedArrival || '',
          notes: s.notes.trim() || notes.trim(),
        });
      }
    }

    setSaving(true);
    setFormError(null);
    setFeedback(null);
    try {
      const endpoint = editingRecord ? `/api/procurement/${editingRecord.id}` : '/api/procurement';
      const method = editingRecord ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          date: date || todayStr,
          estimatedArrival: estimatedArrival || '',
          itemName: itemName.trim(),
          materialId: materialId || '',
          qty: parsedQty,
          unit: unit.trim() || 'pcs',
          conversionFactor:
            conversionFactor.trim() === ''
              ? ''
              : sanitizeConversionFactor(conversionFactor) ?? '',
          targetStockUnit: targetStockUnit.trim() || '',
          unitPrice: parsedUnitPrice,
          totalPrice: parsedTotalPrice,
          channel,
          storeName: storeName.trim(),
          ...(channel === 'whatsapp' ? { storeWhatsapp: storeWhatsapp.trim() } : {}),
          notes: notes.trim(),
          ...(storesPayload ? { stores: storesPayload } : {}),
          ...(!editingRecord && isWarehouse ? { asRequest: true } : {}),
          ...(!editingRecord && isManager ? { markAsReceived } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data?.error || 'Gagal menyimpan data kulakan.');
        return;
      }
      onRecordsUpdated(data.procurement || []);
      if (Array.isArray(data.materials)) onMaterialsUpdated?.(data.materials);
      if (Array.isArray(data.stockMovements)) {
        onStockMovementsUpdated?.(data.stockMovements, data.stockMovementsTotal);
      }
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);
      const wasRejected = editingRecord && getRecordStatus(editingRecord) === 'rejected';
      const createdCount = Number(data.createdCount || (storesPayload ? storesPayload.length : 1));
      const totalQtyText =
        multiStoreSummary && createdCount > 1
          ? ` (total ${multiStoreSummary.totalQty.toLocaleString('id-ID')} ${unit.trim() || 'pcs'} di ${createdCount} toko)`
          : '';
      setIsFormOpen(false);
      setExtraStores([]);
      setPage(1);
      if (!editingRecord) {
        if (isWarehouse) setSubTab('pengajuan');
        else if (markAsReceived) setSubTab('catatan');
        else setSubTab('pengiriman');
      }
      setFeedback({
        type: 'ok',
        text: wasRejected
          ? `Pengajuan "${itemName.trim()}" dikirim ulang ke Owner/Admin untuk ACC.`
          : editingRecord
          ? isManager && getRecordStatus(editingRecord) === 'pending'
            ? `Revisi pengajuan "${itemName.trim()}" berhasil disimpan. Status tetap Menunggu ACC.`
            : `Data kulakan "${itemName.trim()}" berhasil diperbarui.`
          : isWarehouse
          ? `${createdCount > 1 ? `${createdCount} pengajuan` : 'Pengajuan'} kulakan "${itemName.trim()}"${totalQtyText} berhasil dikirim. Owner/Admin telah diberi notifikasi.`
          : markAsReceived
          ? `Kulakan "${itemName.trim()}"${totalQtyText} dicatat dan langsung masuk ke Stok Gudang asli.`
          : `Kulakan "${itemName.trim()}"${totalQtyText} dicatat ke Pengiriman Barang. ACC kedatangan saat barang tiba.`,
      });
    } catch {
      setFormError('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewModal || reviewing || !isManager) return;
    setReviewing(true);
    setReviewError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/procurement/${reviewModal.record.id}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          decision: reviewModal.decision,
          note: reviewModal.note.trim(),
          ...(reviewModal.decision === 'approve'
            ? { estimatedArrival: reviewModal.estimatedArrival || '' }
            : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReviewError(data?.error || 'Gagal memproses pengajuan kulakan.');
        return;
      }
      onRecordsUpdated(data.procurement || []);
      if (Array.isArray(data.materials)) onMaterialsUpdated?.(data.materials);
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);

      const label = reviewModal.record.itemName;
      const wasApprove = reviewModal.decision === 'approve';
      setReviewModal(null);
      if (wasApprove) setSubTab('pengiriman');
      setFeedback({
        type: 'ok',
        text: wasApprove
          ? `Pengajuan "${label}" di-ACC dan dipindahkan ke menu Pengiriman Barang. ACC kedatangan saat barang tiba agar masuk ke Stok Gudang asli.`
          : `Pengajuan "${label}" ditolak. Tim Gudang telah diberi notifikasi.`,
      });
    } catch {
      setReviewError('Gagal menghubungi server.');
    } finally {
      setReviewing(false);
    }
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveModal || receiving) return;
    const parsedQty = Number(receiveModal.receivedQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setReceiveError('Jumlah barang yang diterima harus lebih dari 0.');
      return;
    }

    setReceiving(true);
    setReceiveError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/procurement/${receiveModal.record.id}/receive`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          receivedQty: parsedQty,
          ...(receiveModal.conversionFactor.trim() !== ''
            ? { conversionFactor: sanitizeConversionFactor(receiveModal.conversionFactor) }
            : {}),
          note: receiveModal.note.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReceiveError(data?.error || 'Gagal meng-ACC kedatangan barang.');
        return;
      }
      onRecordsUpdated(data.procurement || []);
      if (Array.isArray(data.materials)) onMaterialsUpdated?.(data.materials);
      if (Array.isArray(data.stockMovements)) {
        onStockMovementsUpdated?.(data.stockMovements, data.stockMovementsTotal);
      }
      if (Array.isArray(data.activities)) onActivitiesUpdated?.(data.activities);

      const label = receiveModal.record.itemName;
      const unitLabel = receiveModal.record.unit;
      const addedQty = Number(data.addedStockQty);
      const targetUnit = String(data.targetStockUnit || unitLabel);
      const usedFactor = Number(data.usedConversionFactor || 1);
      const convNote =
        usedFactor !== 1 && Number.isFinite(addedQty)
          ? ` → +${addedQty.toLocaleString('id-ID')} ${targetUnit} (konversi ×${usedFactor})`
          : '';
      setReceiveModal(null);
      setSubTab('catatan');
      setFeedback({
        type: 'ok',
        text: `Kedatangan "${label}" (${parsedQty.toLocaleString('id-ID')} ${unitLabel}${convNote}) di-ACC! Dipindahkan ke Catatan Kulakan (Di-ACC) dan stok gudang asli sudah bertambah.`,
      });
    } catch {
      setReceiveError('Gagal menghubungi server.');
    } finally {
      setReceiving(false);
    }
  };

  const handleDelete = async (rec: ProcurementRecord) => {
    if (deletingId) return;
    setDeletingId(rec.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/procurement/${rec.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menghapus data kulakan.' });
        return;
      }
      onRecordsUpdated(data.procurement || []);
      setConfirmDeleteId(null);
      setFeedback({ type: 'ok', text: `Data kulakan "${rec.itemName}" dihapus.` });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setDeletingId(null);
    }
  };

  const renderChannelBadge = (ch: ProcurementChannel) => {
    const meta = CHANNEL_OPTIONS.find((c) => c.id === ch) || CHANNEL_OPTIONS[0];
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${meta.badgeClass}`}
      >
        {ch === 'whatsapp' ? (
          <MessageCircle className="w-2.5 h-2.5" />
        ) : ch === 'online' ? (
          <Globe className="w-2.5 h-2.5" />
        ) : (
          <Store className="w-2.5 h-2.5" />
        )}
        <span>{meta.shortLabel}</span>
      </span>
    );
  };

  const renderStatusBadge = (rec: ProcurementRecord) => {
    const st = getRecordStatus(rec);
    if (st === 'pending') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold bg-[#B83B44]/15 text-[#B83B44] border-[#B83B44]/35 whitespace-nowrap">
          <Clock className="w-2.5 h-2.5" />
          <span>Menunggu ACC</span>
        </span>
      );
    }
    if (st === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold bg-[#B83B44]/10 text-[#B83B44] border-[#B83B44]/30 whitespace-nowrap">
          <XCircle className="w-2.5 h-2.5" />
          <span>Ditolak</span>
        </span>
      );
    }
    const ds = getProcurementDeliveryStatus(rec);
    if (ds === 'in_transit') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold bg-[#9E630B]/15 text-[#9E630B] border-[#9E630B]/35 whitespace-nowrap">
          <Truck className="w-2.5 h-2.5" />
          <span>Dalam Pengiriman</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold bg-[#24724B]/15 text-[#24724B] border-[#24724B]/35 whitespace-nowrap">
        <CheckCircle2 className="w-2.5 h-2.5" />
        <span>Diterima</span>
      </span>
    );
  };

  const renderArrivalLabel = (eta?: string, isInTransit = false) => {
    if (!eta) return <span className="text-[#9A8783]">-</span>;
    const isToday = eta === todayStr;
    const isOverdue = isInTransit && eta < todayStr;
    let overdueDays = 0;
    if (isOverdue && /^\d{4}-\d{2}-\d{2}$/.test(eta) && /^\d{4}-\d{2}-\d{2}$/.test(todayStr)) {
      const a = new Date(`${eta}T00:00:00`).getTime();
      const b = new Date(`${todayStr}T00:00:00`).getTime();
      overdueDays = Math.max(1, Math.round((b - a) / 86400000));
    }
    return (
      <span
        className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${
          isOverdue
            ? 'text-[#B83B44] font-bold'
            : isToday && isInTransit
            ? 'text-[#9E630B] font-bold'
            : isToday
            ? 'text-[#24724B] font-bold'
            : 'text-[#4D2F2D]'
        }`}
      >
        <Truck className={`w-3 h-3 shrink-0 ${isOverdue ? 'text-[#B83B44]' : isToday && isInTransit ? 'text-[#9E630B]' : 'text-[#6D5854]'}`} />
        <span>{formatDateShort(eta)}</span>
        {isOverdue && (
          <span className="px-1 py-0.5 rounded bg-[#B83B44]/15 text-[#B83B44] text-[9px] font-bold tabular-nums">
            Lewat {overdueDays} hr
          </span>
        )}
        {!isOverdue && isToday && (
          <span
            className={`px-1 py-0.5 rounded text-[9px] font-bold ${
              isInTransit
                ? 'bg-[#9E630B]/15 text-[#9E630B]'
                : 'bg-[#24724B]/15 text-[#24724B]'
            }`}
          >
            Hari ini
          </span>
        )}
      </span>
    );
  };

  const canEditRecord = (rec: ProcurementRecord) => {
    if (isManager) return true;
    const st = getRecordStatus(rec);
    const ownerId = rec.requestedById || rec.recordedById;
    return isWarehouse && st !== 'approved' && (!ownerId || ownerId === currentUser.id);
  };

  const autoTotalPreview = Math.round((Number(qty) || 0) * (Number(unitPrice) || 0));

  return (
    <>
      <section className="relative bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={() => void exportProcurementExcel(filtered)}
          title="Ekspor riwayat kulakan ke Excel"
          aria-label="Ekspor riwayat kulakan ke Excel"
          className="absolute top-5 right-5 sm:top-6 sm:right-6 w-9 h-9 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl transition-colors cursor-pointer disabled:opacity-40"
        >
          <Download className="w-4 h-4" />
        </button>

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pr-12">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
              <ShoppingCart className="w-5 h-5 text-[#A34257] shrink-0" />
              <span>Catatan &amp; Riwayat Kulakan ({filtered.length})</span>
            </h2>
            <p className="text-xs text-[#6D5854] mt-0.5">
              {activeSubTab === 'pengajuan' ? (
                <>
                  Pengajuan stok dari Tim Gudang yang menunggu ACC Owner / Admin
                  {pendingCount > 0 && (
                    <>
                      {' '}
                      · <strong className="text-[#B83B44]">{pendingCount} menunggu ACC</strong>
                    </>
                  )}
                </>
              ) : activeSubTab === 'pengiriman' ? (
                <>
                  Barang kulakan sudah di-ACC &amp; sedang dikirim (terpisah dari stok gudang asli)
                  {dueArrivalCount > 0 && (
                    <>
                      {' '}
                      · <strong className="text-[#B83B44]">{dueArrivalCount} siap ACC tiba</strong>
                    </>
                  )}
                </>
              ) : (
                <>
                  {dateFrom || dateTo ? (
                    <>
                      Filter{' '}
                      <strong>
                        {dateFrom ? formatDateShort(dateFrom) : 'Awal'} –{' '}
                        {dateTo ? formatDateShort(dateTo) : 'Sekarang'}
                      </strong>
                    </>
                  ) : (
                    <>Semua riwayat kulakan yang sudah diterima ({receivedCount} transaksi)</>
                  )}
                  {filtered.length > 0 && (
                    <>
                      {' '}
                      · Total belanja{' '}
                      <strong className="text-[#24724B] tabular-nums">
                        {formatRupiah(totalSpent)}
                      </strong>
                    </>
                  )}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            {onOpenStockTab && (
              <button
                type="button"
                onClick={onOpenStockTab}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#A34257] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#A34257]/40 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Package className="w-3.5 h-3.5 shrink-0" />
                <span>Stok Gudang ({materials.length})</span>
                {lowStockMaterials.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#B83B44] text-white text-[10px] font-bold tabular-nums">
                    {lowStockMaterials.length}
                  </span>
                )}
              </button>
            )}
            {isWarehouse ? (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#B83B44] hover:bg-[#9E2F37] text-white rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Ajukan Kulakan</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Catat Kulakan</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-Menu Tabs: Pengajuan -> Pengiriman Barang -> Catatan Diterima (Stok Asli) */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('pengajuan')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              activeSubTab === 'pengajuan'
                ? 'bg-[#B83B44] text-white border-[#B83B44]'
                : pendingCount > 0
                ? 'bg-[#B83B44]/10 text-[#B83B44] border-[#B83B44]/40 hover:bg-[#B83B44]/15'
                : 'bg-[#F1ECE9] text-[#6D5854] border-[#D7CEC9] hover:text-[#4D2F2D]'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Pengajuan Kulakan</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                activeSubTab === 'pengajuan'
                  ? 'bg-white/20 text-white'
                  : pendingCount > 0
                  ? 'bg-[#B83B44] text-white'
                  : 'bg-[#FAF7F5] text-[#6D5854]'
              }`}
            >
              {pendingCount}
            </span>
            {rejectedCount > 0 && (
              <span
                className={`text-[10px] font-semibold ${
                  activeSubTab === 'pengajuan' ? 'text-white/85' : 'text-[#6D5854]'
                }`}
              >
                ({rejectedCount} ditolak)
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('pengiriman')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              activeSubTab === 'pengiriman'
                ? 'bg-[#9E630B] text-white border-[#9E630B]'
                : inTransitCount > 0
                ? 'bg-[#9E630B]/10 text-[#9E630B] border-[#9E630B]/40 hover:bg-[#9E630B]/15'
                : 'bg-[#F1ECE9] text-[#6D5854] border-[#D7CEC9] hover:text-[#4D2F2D]'
            }`}
          >
            <Truck className="w-3.5 h-3.5 shrink-0" />
            <span>Pengiriman Barang</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                activeSubTab === 'pengiriman'
                  ? 'bg-white/20 text-white'
                  : inTransitCount > 0
                  ? 'bg-[#9E630B] text-white'
                  : 'bg-[#FAF7F5] text-[#6D5854]'
              }`}
            >
              {inTransitCount}
            </span>
            {dueArrivalCount > 0 && (
              <span
                className={`text-[10px] font-bold tabular-nums ${
                  activeSubTab === 'pengiriman' ? 'text-white/90' : 'text-[#B83B44]'
                }`}
              >
                ({dueArrivalCount} tiba)
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('catatan')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              activeSubTab === 'catatan'
                ? 'bg-[#24724B] text-white border-[#24724B]'
                : 'bg-[#24724B]/10 text-[#24724B] border-[#24724B]/35 hover:bg-[#24724B]/15'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Riwayat Kulakan</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                activeSubTab === 'catatan'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#24724B] text-white'
              }`}
            >
              {receivedCount}
            </span>
          </button>
        </div>

        {activeSubTab === 'pengiriman' && dueArrivalCount > 0 && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl border border-[#9E630B]/40 bg-[#9E630B]/10 text-xs text-[#4D2F2D]">
            <CalendarClock className="w-4 h-4 text-[#9E630B] shrink-0 mt-0.5" />
            <p>
              <strong className="text-[#9E630B]">{dueArrivalCount} barang kulakan</strong> sudah mencapai atau melewati tanggal estimasi tiba. Bila barang fisik sudah diterima di gudang, klik <strong>ACC Kedatangan</strong> agar stok otomatis berpindah ke <strong>Stok Gudang asli</strong>.
            </p>
          </div>
        )}

        {/* Filter Pencarian Nama Produk & Rentang Tanggal */}
        <div className="rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] p-2.5 space-y-2">
          <div className="flex items-center gap-2 bg-white border border-[#D7CEC9] focus-within:border-[#A34257] rounded-xl px-3 py-1.5 transition-colors">
            <Search className="w-4 h-4 text-[#6D5854] shrink-0 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama produk, toko, atau catatan..."
              aria-label="Cari nama produk, toko, atau catatan"
              className="flex-1 min-w-0 bg-transparent py-0.5 text-xs sm:text-sm text-[#4D2F2D] placeholder:text-[#9A8783] outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPage(1);
                }}
                aria-label="Hapus pencarian"
                className="w-6 h-6 flex items-center justify-center rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
            <div className="sm:col-span-3">
              <label className="block text-[10px] font-semibold text-[#6D5854] mb-0.5 flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                <span>Filter Tanggal</span>
              </label>
              <select
                value={dateFilterField}
                onChange={(e) => {
                  setDateFilterField(
                    e.target.value as 'date' | 'estimatedArrival' | 'receivedAt'
                  );
                  setPage(1);
                }}
                aria-label="Pilih jenis tanggal filter"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
              >
                <option value="date">Tgl Kulakan / Pengajuan</option>
                <option value="estimatedArrival">Estimasi Tiba</option>
                <option value="receivedAt">Tgl Diterima</option>
              </select>
            </div>

            <div className="sm:col-span-4">
              <label className="block text-[10px] font-semibold text-[#6D5854] mb-0.5">
                Dari Tanggal
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                aria-label="Dari tanggal"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block text-[10px] font-semibold text-[#6D5854] mb-0.5">
                Sampai Tanggal
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                aria-label="Sampai tanggal"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
              />
            </div>

            <div className="sm:col-span-1 flex sm:justify-end">
              <button
                type="button"
                disabled={!hasLocalFilter}
                onClick={() => {
                  setSearch('');
                  setDateFrom('');
                  setDateTo('');
                  setPage(1);
                }}
                title="Reset filter pencarian & tanggal"
                className="w-full sm:w-auto px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#D7CEC9] bg-white hover:bg-[#FAF7F5] text-[#6D5854] hover:text-[#4D2F2D] disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        {feedback && (
          <div
            className={`flex items-center gap-2 p-3 rounded-xl border text-xs ${
              feedback.type === 'ok'
                ? 'bg-[#24724B]/10 border-[#24724B]/35 text-[#24724B]'
                : 'bg-[#B83B44]/10 border-[#B83B44]/35 text-[#B83B44]'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D7CEC9] bg-[#F1ECE9]/50 px-5 py-10 text-center space-y-2.5">
            <ShoppingCart className="w-8 h-8 text-[#9A8783] mx-auto" />
            {hasLocalFilter ? (
              <p className="text-xs sm:text-sm text-[#6D5854]">
                Tidak ada data kulakan yang cocok dengan filter saat ini.
              </p>
            ) : activeSubTab === 'pengajuan' ? (
              <>
                <p className="text-xs sm:text-sm text-[#6D5854]">
                  {isWarehouse
                    ? 'Belum ada pengajuan kulakan. Ajukan stok bahan yang menipis agar Owner / Admin bisa meng-ACC.'
                    : 'Tidak ada pengajuan kulakan yang menunggu ACC saat ini.'}
                </p>
                {isWarehouse && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#B83B44] hover:bg-[#9E2F37] text-white rounded-xl cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Ajukan Kulakan</span>
                  </button>
                )}
              </>
            ) : activeSubTab === 'pengiriman' ? (
              <p className="text-xs sm:text-sm text-[#6D5854]">
                Tidak ada barang kulakan yang sedang dalam pengiriman. Barang yang baru di-ACC Owner/Admin akan muncul di sini hingga kedatangannya di-ACC.
              </p>
            ) : receivedCount > 0 ? (
              <p className="text-xs sm:text-sm text-[#6D5854]">
                Belum ada catatan kulakan diterima pada periode ini. Ada{' '}
                <strong className="text-[#4D2F2D]">{receivedCount}</strong> catatan di periode lain.
              </p>
            ) : (
              <>
                <p className="text-xs sm:text-sm text-[#6D5854]">
                  Belum ada catatan kulakan yang sudah diterima di gudang.
                </p>
                {isManager && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Catat Kulakan</span>
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <ul className="space-y-2.5 md:hidden">
              {paginated.map((rec) => {
                const st = getRecordStatus(rec);
                const ds = getProcurementDeliveryStatus(rec);
                const isInTransit = ds === 'in_transit';
                const waHref = rec.channel === 'whatsapp' ? getSafeWaHref(rec.storeWhatsapp) : null;
                const isConfirming = confirmDeleteId === rec.id;
                const isDeleting = deletingId === rec.id;
                const editable = canEditRecord(rec);
                const cardAccent =
                  st === 'pending'
                    ? 'border-[#B83B44]/40 border-l-4 border-l-[#B83B44] bg-[#B83B44]/[0.03]'
                    : st === 'rejected'
                    ? 'border-[#D7CEC9] border-l-4 border-l-[#B83B44]/50 bg-white'
                    : isInTransit
                    ? 'border-[#9E630B]/40 border-l-4 border-l-[#9E630B] bg-[#9E630B]/[0.03]'
                    : 'border-[#24724B]/30 border-l-4 border-l-[#24724B] bg-white';
                return (
                  <li key={rec.id} className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${cardAccent}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {renderStatusBadge(rec)}
                          <span className="text-[11px] text-[#6D5854] tabular-nums">
                            {formatDateShort(rec.date)}
                            {formatTimeOnlyIndo(rec.requestedAt || rec.createdAt)
                              ? ` · ${formatTimeOnlyIndo(rec.requestedAt || rec.createdAt)}`
                              : ''}
                          </span>
                          {ds === 'received' && rec.recordedToStock && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#24724B]">
                              <Check className="w-2.5 h-2.5" />
                              Stok gudang asli
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-[#4D2F2D] break-words">
                          {rec.itemName}
                        </p>
                        {rec.estimatedArrival && (
                          <p className="text-[11px] flex items-center gap-1 text-[#6D5854]">
                            <span>Est. tiba:</span>
                            {renderArrivalLabel(rec.estimatedArrival, isInTransit)}
                          </p>
                        )}
                        {rec.notes && (
                          <p className="text-[11px] text-[#6D5854] break-words">{rec.notes}</p>
                        )}
                        {rec.receiveNote && (
                          <p className="text-[11px] text-[#24724B] bg-[#24724B]/8 px-2 py-1 rounded-md break-words">
                            Terima: {rec.receiveNote}
                          </p>
                        )}
                        {st === 'rejected' && rec.reviewNote && (
                          <p className="text-[11px] text-[#B83B44] bg-[#B83B44]/10 px-2 py-1 rounded-md break-words">
                            Alasan tolak: {rec.reviewNote}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDelete(rec)}
                              className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#B83B44] text-white cursor-pointer disabled:opacity-50"
                            >
                              Hapus
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[11px] rounded-lg border border-[#D7CEC9] bg-[#F1ECE9] text-[#4D2F2D] cursor-pointer"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          editable && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(rec)}
                                aria-label={`Ubah kulakan ${rec.itemName}`}
                                className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#A34257] hover:bg-[#F1ECE9] cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(rec.id)}
                                aria-label={`Hapus kulakan ${rec.itemName}`}
                                className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-[#F1ECE9]/80 border border-[#D7CEC9]/80">
                      <div>
                        <p className="text-[10px] text-[#6D5854]">
                          {rec.qty.toLocaleString('id-ID')} {rec.unit} × Satuan
                        </p>
                        <p className="font-semibold text-[#4D2F2D] tabular-nums">
                          {rec.unitPrice > 0 ? formatRupiah(rec.unitPrice) : 'Belum diisi'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6D5854]">Total</p>
                        <p
                          className={`font-bold tabular-nums ${
                            st === 'approved' ? 'text-[#24724B]' : 'text-[#B83B44]'
                          }`}
                        >
                          {rec.totalPrice > 0 ? formatRupiah(rec.totalPrice) : 'Belum diisi'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-[#4D2F2D] truncate">{rec.storeName}</span>
                        {renderChannelBadge(rec.channel)}
                      </div>
                      {rec.channel === 'whatsapp' &&
                        rec.storeWhatsapp &&
                        (waHref ? (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] font-semibold text-[#24724B] hover:underline tabular-nums"
                          >
                            +{rec.storeWhatsapp.replace(/^\+/, '')}
                          </a>
                        ) : (
                          <span className="text-[11px] text-[#6D5854] tabular-nums">
                            {rec.storeWhatsapp}
                          </span>
                        ))}
                    </div>

                    {(rec.requestedBy || rec.reviewedBy || rec.receivedBy) && (
                      <div className="text-[10px] text-[#6D5854] pt-1.5 border-t border-[#D7CEC9]/60 space-y-0.5 tabular-nums">
                        {rec.requestedBy && (
                          <p>
                            Diajukan: <strong className="text-[#4D2F2D]">{rec.requestedBy}</strong>
                            {rec.requestedAt || rec.createdAt
                              ? ` (${formatDateTimeIndo(rec.requestedAt || rec.createdAt, rec.date)})`
                              : ''}
                          </p>
                        )}
                        {rec.reviewedBy && (
                          <p>
                            {st === 'rejected' ? 'Ditolak' : 'Di-ACC'}:{' '}
                            <strong className="text-[#4D2F2D]">{rec.reviewedBy}</strong>
                            {rec.reviewedAt ? ` (${formatDateTimeIndo(rec.reviewedAt)})` : ''}
                          </p>
                        )}
                        {rec.receivedBy && (
                          <p>
                            Diterima: <strong className="text-[#4D2F2D]">{rec.receivedBy}</strong>
                            {rec.receivedAt ? ` (${formatDateTimeIndo(rec.receivedAt)})` : ''}
                          </p>
                        )}
                      </div>
                    )}

                    {isManager && st === 'pending' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openReviewModal(rec, 'approve')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg bg-[#24724B] hover:bg-[#1D5C3C] text-white cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>ACC &amp; Kirim</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-[#FAF7F5] hover:bg-[#F1ECE9] text-[#A34257] border border-[#A34257]/40 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Revisi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openReviewModal(rec, 'reject')}
                          className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-[#B83B44]/10 hover:bg-[#B83B44]/20 text-[#B83B44] border border-[#B83B44]/35 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Tolak</span>
                        </button>
                      </div>
                    )}

                    {isInTransit && (isWarehouse || isManager) && (
                      <button
                        type="button"
                        onClick={() => openReceiveModal(rec)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg bg-[#24724B] hover:bg-[#1D5C3C] text-white cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>ACC Kedatangan Barang</span>
                      </button>
                    )}

                    {isWarehouse && st === 'rejected' && editable && (
                      <button
                        type="button"
                        onClick={() => openEditModal(rec)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#B83B44] text-white cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>Perbaiki &amp; Ajukan Ulang</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[920px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                    <th className="py-2.5 px-3">Tanggal</th>
                    <th className="py-2.5 px-3">Estimasi Tiba</th>
                    <th className="py-2.5 px-3">Produk / Bahan</th>
                    <th className="py-2.5 px-3">Jumlah</th>
                    <th className="py-2.5 px-3">Harga Satuan</th>
                    <th className="py-2.5 px-3">Total</th>
                    <th className="py-2.5 px-3">Toko / Sumber</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D7CEC9]">
                  {paginated.map((rec) => {
                    const st = getRecordStatus(rec);
                    const ds = getProcurementDeliveryStatus(rec);
                    const isInTransit = ds === 'in_transit';
                    const waHref =
                      rec.channel === 'whatsapp' ? getSafeWaHref(rec.storeWhatsapp) : null;
                    const isConfirming = confirmDeleteId === rec.id;
                    const isDeleting = deletingId === rec.id;
                    const editable = canEditRecord(rec);
                    const rowAccent =
                      st === 'pending'
                        ? 'bg-[#B83B44]/[0.03] hover:bg-[#B83B44]/[0.07]'
                        : st === 'rejected'
                        ? 'hover:bg-[#F1ECE9]/60 opacity-85'
                        : isInTransit
                        ? 'bg-[#9E630B]/[0.03] hover:bg-[#9E630B]/[0.07]'
                        : 'hover:bg-[#24724B]/[0.04]';
                    return (
                      <tr key={rec.id} className={`align-top transition-colors ${rowAccent}`}>
                        <td
                          className={`py-3 px-3 text-[#6D5854] whitespace-nowrap border-l-4 ${
                            st === 'pending'
                              ? 'border-l-[#B83B44]'
                              : st === 'rejected'
                              ? 'border-l-[#B83B44]/50'
                              : isInTransit
                              ? 'border-l-[#9E630B]'
                              : 'border-l-[#24724B]'
                          }`}
                        >
                          <p className="tabular-nums">{formatDateShort(rec.date)}</p>
                          {formatTimeOnlyIndo(rec.requestedAt || rec.createdAt) && (
                            <p className="text-[10px] text-[#6D5854] tabular-nums inline-flex items-center gap-1 mt-0.5">
                              <Clock className="w-2.5 h-2.5" />
                              <span>{formatTimeOnlyIndo(rec.requestedAt || rec.createdAt)}</span>
                            </p>
                          )}
                          <div className="mt-1">{renderStatusBadge(rec)}</div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {renderArrivalLabel(rec.estimatedArrival, isInTransit)}
                        </td>
                        <td className="py-3 px-3 max-w-[240px]">
                          <p className="font-semibold text-[#4D2F2D] break-words">{rec.itemName}</p>
                          {ds === 'received' && rec.recordedToStock && (
                            <p className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#24724B] mt-0.5">
                              <Check className="w-2.5 h-2.5" />
                              <span>Masuk stok gudang asli</span>
                            </p>
                          )}
                          {isInTransit && (
                            <p className="text-[10px] font-medium text-[#9E630B] mt-0.5">
                              Belum masuk stok gudang asli
                            </p>
                          )}
                          {rec.notes && (
                            <p className="text-[11px] text-[#6D5854] mt-0.5 break-words">
                              {rec.notes}
                            </p>
                          )}
                          {rec.receiveNote && (
                            <p className="text-[10px] text-[#24724B] mt-0.5 break-words">
                              Terima: {rec.receiveNote}
                            </p>
                          )}
                          {st === 'rejected' && rec.reviewNote && (
                            <p className="text-[10px] text-[#B83B44] mt-0.5 break-words">
                              Ditolak: {rec.reviewNote}
                            </p>
                          )}
                          {(rec.requestedBy || rec.reviewedBy || rec.receivedBy) && (
                            <div className="text-[10px] text-[#6D5854] mt-1 space-y-0.5 tabular-nums">
                              {rec.requestedBy && (
                                <p>
                                  Diajukan: {rec.requestedBy}
                                  {rec.requestedAt || rec.createdAt
                                    ? ` · ${formatDateTimeIndo(rec.requestedAt || rec.createdAt, rec.date)}`
                                    : ''}
                                </p>
                              )}
                              {rec.reviewedBy && (
                                <p>
                                  {st === 'rejected' ? 'Ditolak' : 'Di-ACC'}: {rec.reviewedBy}
                                  {rec.reviewedAt ? ` · ${formatDateTimeIndo(rec.reviewedAt)}` : ''}
                                </p>
                              )}
                              {rec.receivedBy && (
                                <p>
                                  Diterima: {rec.receivedBy}
                                  {rec.receivedAt ? ` · ${formatDateTimeIndo(rec.receivedAt)}` : ''}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-[#4D2F2D] whitespace-nowrap tabular-nums">
                          <span>{rec.qty.toLocaleString('id-ID')} {rec.unit}</span>
                          {typeof rec.receivedQty === 'number' && rec.receivedQty !== rec.qty && (
                            <span className="block text-[10px] font-semibold text-[#24724B]">
                              Tiba: {rec.receivedQty.toLocaleString('id-ID')} {rec.unit}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-[#4D2F2D] whitespace-nowrap tabular-nums">
                          {rec.unitPrice > 0 ? formatRupiah(rec.unitPrice) : '-'}
                        </td>
                        <td
                          className={`py-3 px-3 font-bold whitespace-nowrap tabular-nums ${
                            st === 'approved'
                              ? isInTransit
                                ? 'text-[#9E630B]'
                                : 'text-[#24724B]'
                              : 'text-[#B83B44]'
                          }`}
                        >
                          {rec.totalPrice > 0 ? formatRupiah(rec.totalPrice) : '-'}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[#4D2F2D]">{rec.storeName}</span>
                            {renderChannelBadge(rec.channel)}
                          </div>
                          {rec.channel === 'whatsapp' && rec.storeWhatsapp && (
                            <div className="mt-0.5">
                              {waHref ? (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] font-medium text-[#24724B] hover:underline tabular-nums"
                                >
                                  +{rec.storeWhatsapp.replace(/^\+/, '')}
                                </a>
                              ) : (
                                <span className="text-[11px] text-[#6D5854] tabular-nums">
                                  {rec.storeWhatsapp}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDelete(rec)}
                                className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#B83B44] text-white cursor-pointer disabled:opacity-50"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 text-[11px] rounded-lg border border-[#D7CEC9] bg-white text-[#4D2F2D] cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center justify-end gap-1">
                              {isManager && st === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openReviewModal(rec, 'approve')}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-lg bg-[#24724B] hover:bg-[#1D5C3C] text-white cursor-pointer"
                                    title="ACC pengajuan dan pindahkan ke Pengiriman Barang"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>ACC</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(rec)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#FAF7F5] hover:bg-[#F1ECE9] text-[#A34257] border border-[#A34257]/40 cursor-pointer"
                                    title="Revisi jumlah, harga, toko, atau catatan pengajuan"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Revisi</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openReviewModal(rec, 'reject')}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#B83B44]/10 hover:bg-[#B83B44]/20 text-[#B83B44] border border-[#B83B44]/35 cursor-pointer"
                                    title="Tolak pengajuan"
                                  >
                                    <XCircle className="w-3 h-3" />
                                    <span>Tolak</span>
                                  </button>
                                </>
                              )}
                              {isInTransit && (isWarehouse || isManager) && (
                                <button
                                  type="button"
                                  onClick={() => openReceiveModal(rec)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg bg-[#24724B] hover:bg-[#1D5C3C] text-white cursor-pointer"
                                  title="Konfirmasi barang sudah tiba & masukkan ke stok gudang asli"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>ACC Kedatangan</span>
                                </button>
                              )}
                              {isWarehouse && st === 'rejected' && editable && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(rec)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#B83B44] text-white cursor-pointer"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>Ajukan Ulang</span>
                                </button>
                              )}
                              {editable && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(rec)}
                                    title="Ubah data kulakan"
                                    aria-label={`Ubah kulakan ${rec.itemName}`}
                                    className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#A34257] hover:bg-[#F1ECE9] cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(rec.id)}
                                    title="Hapus data kulakan"
                                    aria-label={`Hapus kulakan ${rec.itemName}`}
                                    className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 border-t border-[#D7CEC9] text-xs text-[#6D5854]">
                <span>
                  Halaman {safePage} dari {totalPages} ({filtered.length} transaksi)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage === 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Halaman sebelumnya"
                    className="p-1.5 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={safePage === totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Halaman berikutnya"
                    className="p-1.5 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Add / Edit Procurement Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="procurement-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeFormModal();
          }}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-xl p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 id="procurement-modal-title" className="text-base font-bold text-[#4D2F2D]">
                {editingRecord
                  ? getRecordStatus(editingRecord) === 'rejected'
                    ? 'Ajukan Ulang Kulakan'
                    : isManager && getRecordStatus(editingRecord) === 'pending'
                    ? 'Revisi Pengajuan Kulakan'
                    : isFormRequestMode
                    ? 'Ubah Pengajuan Kulakan'
                    : 'Ubah Catatan Kulakan'
                  : isFormRequestMode
                  ? 'Ajukan Kulakan Stok'
                  : 'Catat Kulakan Baru'}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={closeFormModal}
                aria-label="Tutup form kulakan"
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isFormRequestMode && !editingRecord && (
              <p className="text-[11px] text-[#B83B44] bg-[#B83B44]/10 border border-[#B83B44]/30 rounded-xl px-3 py-2">
                Pengajuan akan dikirim ke <strong>Owner / Admin</strong> untuk di-ACC. Setelah di-ACC, stok otomatis tercatat di gudang.
              </p>
            )}

            {editingRecord && isManager && getRecordStatus(editingRecord) === 'pending' && (
              <p className="text-[11px] text-[#A34257] bg-[#F2B6C0]/25 border border-[#A34257]/30 rounded-xl px-3 py-2">
                Anda sedang merevisi pengajuan dari <strong>{editingRecord.requestedBy || 'Tim Gudang'}</strong>. Setelah disimpan, pengajuan tetap berstatus <strong>Menunggu ACC</strong> hingga Anda ACC.
              </p>
            )}

            {isFormRequestMode && !editingRecord && lowStockMaterials.length > 0 && (
              <div className="space-y-1.5 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#4D2F2D]">
                    Stok Menipis / Habis (klik untuk isi otomatis):
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsFormOpen(false);
                      setIsBatchReorderOpen(true);
                    }}
                    className="text-[11px] font-bold text-[#A34257] hover:underline cursor-pointer"
                  >
                    Ajukan semua sekaligus ({lowStockMaterials.length})
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {lowStockMaterials.slice(0, 12).map((mat) => {
                    const isOut = mat.quantity <= 0;
                    return (
                      <button
                        key={mat.id}
                        type="button"
                        onClick={() => applyMaterialToForm(mat)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                          isOut
                            ? 'bg-[#B83B44]/10 border-[#B83B44]/35 text-[#B83B44] hover:bg-[#B83B44]/20'
                            : 'bg-[#9E630B]/10 border-[#9E630B]/35 text-[#9E630B] hover:bg-[#9E630B]/20'
                        }`}
                      >
                        {mat.name}
                        {mat.variant ? ` (${mat.variant})` : ''} · {mat.quantity} {mat.unit}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {formError && (
              <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  {isFormRequestMode ? 'Tanggal Pengajuan *' : 'Tanggal Kulakan *'}
                </label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Estimasi Tiba (opsional)
                </label>
                <input
                  type="date"
                  value={estimatedArrival}
                  onChange={(e) => setEstimatedArrival(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                Produk / Bahan *
              </label>
              <input
                type="text"
                required
                autoFocus
                list="kulakan-item-suggestions"
                maxLength={140}
                value={itemName}
                onChange={(e) => handleItemNameInput(e.target.value)}
                placeholder="Contoh: Mutiara Sintetis 8mm, Peniti Bros"
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
              <datalist id="kulakan-item-suggestions">
                {itemSuggestions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  {isMultiStoreForm ? 'Jumlah Toko 1 *' : 'Jumlah *'}
                </label>
                <FormattedNumberInput
                  required
                  allowDecimal
                  value={qty}
                  onValueChange={(val) => handleQtyChange(val)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">Satuan Beli</label>
                <input
                  type="text"
                  list="kulakan-unit-suggestions"
                  maxLength={32}
                  value={unit}
                  onChange={(e) => {
                    const nextUnit = e.target.value;
                    setUnit(nextUnit);
                    const linkedMat = materialId
                      ? materials.find((m) => m.id === materialId)
                      : undefined;
                    const stockUnit = targetStockUnit || linkedMat?.unit || '';
                    if (stockUnit) {
                      const suggested = suggestConversionFactor(nextUnit, stockUnit);
                      if (suggested && suggested > 1) {
                        setConversionFactor(String(suggested));
                      }
                    }
                  }}
                  placeholder="gross / pack"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
                <datalist id="kulakan-unit-suggestions">
                  {DEFAULT_UNITS.map((u) => (
                    <option key={u} value={u} />
                  ))}
                  <option value="gross" />
                  <option value="kodi" />
                  <option value="bungkus" />
                </datalist>
              </div>

              <div className="col-span-2 sm:col-span-6">
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  {isFormRequestMode
                    ? isMultiStoreForm
                      ? 'Est. Harga Satuan Toko 1 (Rp)'
                      : 'Estimasi Harga Satuan (Rp)'
                    : isMultiStoreForm
                    ? 'Harga Satuan Toko 1 (Rp) *'
                    : 'Harga Satuan (Rp) *'}
                </label>
                <FormattedNumberInput
                  value={unitPrice}
                  onValueChange={(val) => handleUnitPriceChange(val)}
                  placeholder="Contoh: 12.000"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                />
              </div>
            </div>

            {/* Optional Unit Conversion Row */}
            {(() => {
              const linkedMat = materialId
                ? materials.find((m) => m.id === materialId)
                : undefined;
              const resolvedStockUnit = targetStockUnit || linkedMat?.unit || '';
              const showConv =
                Boolean(conversionFactor.trim()) ||
                (resolvedStockUnit &&
                  resolvedStockUnit.toLowerCase() !== unit.trim().toLowerCase());
              if (!showConv) return null;
              const totalQtyForConv = multiStoreSummary
                ? multiStoreSummary.totalQty
                : Number(qty) || 0;
              const conv = resolveConvertedStockQty(
                totalQtyForConv,
                unit,
                linkedMat || { unit: resolvedStockUnit || 'pcs' },
                sanitizeConversionFactor(conversionFactor)
              );
              return (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3 rounded-xl bg-[#24724B]/5 border border-[#24724B]/25 items-end">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-semibold text-[#24724B] mb-1">
                      Konversi: 1 {unit || 'beli'} = ? {resolvedStockUnit || 'stok'}
                    </label>
                    <FormattedNumberInput
                      allowDecimal
                      value={conversionFactor}
                      onValueChange={(val) => setConversionFactor(val)}
                      placeholder="Misal: 144"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-[#24724B]/35 focus:border-[#24724B] rounded-lg text-[#4D2F2D] outline-none tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-7 text-xs text-[#24724B] tabular-nums pb-1">
                    Masuk stok saat semua diterima:{' '}
                    <strong>
                      +{conv.addedQty.toLocaleString('id-ID')} {conv.targetUnit}
                    </strong>
                    {conv.didConvert
                      ? ` (${totalQtyForConv.toLocaleString('id-ID')} ${unit} × ${conv.usedFactor.toLocaleString('id-ID')})`
                      : ''}
                  </div>
                </div>
              );
            })()}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-[11px] font-semibold text-[#6D5854]">
                  {isMultiStoreForm ? 'Total Harga Toko 1 (Rp)' : 'Total Harga (Rp)'}
                </label>
                {isTotalManual && autoTotalPreview > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsTotalManual(false);
                      setTotalPrice(String(autoTotalPreview));
                    }}
                    className="text-[11px] font-semibold text-[#A34257] hover:underline cursor-pointer"
                  >
                    Hitung otomatis ({formatRupiah(autoTotalPreview)})
                  </button>
                )}
              </div>
              <FormattedNumberInput
                value={totalPrice}
                onValueChange={(val) => handleTotalPriceChange(val)}
                placeholder="Otomatis dari jumlah × harga satuan (bisa diubah)"
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] font-semibold outline-none tabular-nums"
              />
            </div>

            {/* Store 1 (Primary) + Optional Multi-Store Additions */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-[#4D2F2D] uppercase tracking-wide flex items-center gap-1.5">
                  <Store className="w-3.5 h-3.5 text-[#A34257]" />
                  <span>
                    Toko / Supplier{isMultiStoreForm ? ` (${extraStores.length + 1} toko)` : ''}
                  </span>
                </p>
                {!editingRecord && (
                  <button
                    type="button"
                    onClick={() =>
                      setExtraStores((prev) => [
                        ...prev,
                        makeStoreDraft({
                          qty: '1',
                          unitPrice: unitPrice || '',
                          totalPrice: unitPrice ? String(Math.round(Number(unitPrice) || 0)) : '',
                        }),
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#A34257]/10 hover:bg-[#A34257]/20 border border-[#A34257]/35 text-[#A34257] text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Tambah Toko</span>
                  </button>
                )}
              </div>

              {knownStoresForItem.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] text-[#6D5854]">
                    Riwayat toko untuk barang ini (klik untuk pilih / tambah):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {knownStoresForItem.map((ks) => {
                      const key = ks.storeName.trim().toLowerCase();
                      const alreadySelected =
                        storeName.trim().toLowerCase() === key ||
                        extraStores.some((s) => s.storeName.trim().toLowerCase() === key);
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={alreadySelected}
                          onClick={() => applyKnownStoreQuickPick(ks)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] transition-colors ${
                            alreadySelected
                              ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B] font-semibold cursor-default'
                              : 'bg-white border-[#D7CEC9] text-[#4D2F2D] hover:border-[#A34257] hover:bg-[#FAF7F5] cursor-pointer'
                          }`}
                        >
                          {alreadySelected ? (
                            <Check className="w-3 h-3 shrink-0" />
                          ) : (
                            <Plus className="w-3 h-3 shrink-0 text-[#A34257]" />
                          )}
                          <span>{ks.storeName}</span>
                          {ks.lastUnitPrice > 0 && (
                            <span className="text-[10px] text-[#6D5854] tabular-nums">
                              · {formatRupiah(ks.lastUnitPrice)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Primary Store Card */}
              <div className="space-y-2.5 p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                {isMultiStoreForm && (
                  <p className="text-[11px] font-bold text-[#A34257]">
                    Toko 1 (menggunakan jumlah &amp; harga di atas)
                  </p>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1.5">
                    Beli Melalui *
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {CHANNEL_OPTIONS.map((opt) => {
                      const active = channel === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setChannel(opt.id)}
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
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className={channel === 'whatsapp' ? '' : 'sm:col-span-2'}>
                    <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                      {channel === 'whatsapp'
                        ? 'Nama Toko / Supplier (WA) *'
                        : channel === 'online'
                        ? 'Nama Toko / Marketplace *'
                        : 'Nama Toko *'}
                    </label>
                    <input
                      type="text"
                      required
                      list="kulakan-store-suggestions"
                      maxLength={120}
                      value={storeName}
                      onChange={(e) => handlePrimaryStoreNameChange(e.target.value)}
                      placeholder={
                        channel === 'whatsapp'
                          ? 'Contoh: Supplier Manik Bu Sari'
                          : channel === 'online'
                          ? 'Contoh: Shopee - Indah Craft'
                          : 'Contoh: Toko Manik Jaya'
                      }
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                    />
                    <datalist id="kulakan-store-suggestions">
                      {storeSuggestions.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </div>

                  {channel === 'whatsapp' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                        No. WhatsApp (opsional)
                      </label>
                      <input
                        type="tel"
                        maxLength={32}
                        value={storeWhatsapp}
                        onChange={(e) => setStoreWhatsapp(e.target.value)}
                        placeholder="Contoh: 081234567890"
                        className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Additional Store Cards */}
              {!editingRecord &&
                extraStores.map((row, idx) => (
                  <div
                    key={row.id}
                    className="space-y-2.5 p-3.5 rounded-xl bg-white border border-[#A34257]/35"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-bold text-[#A34257]">
                        Toko {idx + 2}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setExtraStores((prev) => prev.filter((item) => item.id !== row.id))
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold text-[#B83B44] hover:bg-[#B83B44]/10 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Hapus</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {CHANNEL_OPTIONS.map((opt) => {
                        const active = row.channel === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateExtraStore(row.id, { channel: opt.id })}
                            className={`flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer ${
                              active
                                ? opt.id === 'whatsapp'
                                  ? 'bg-[#24724B] text-white border-[#24724B]'
                                  : 'bg-[#F2B6C0] text-[#3B2321] border-[#A34257]'
                                : 'bg-[#FAF7F5] text-[#6D5854] border-[#D7CEC9] hover:text-[#4D2F2D]'
                            }`}
                          >
                            {opt.id === 'whatsapp' ? (
                              <MessageCircle className="w-3 h-3 shrink-0" />
                            ) : opt.id === 'online' ? (
                              <Globe className="w-3 h-3 shrink-0" />
                            ) : (
                              <Store className="w-3 h-3 shrink-0" />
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

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className={row.channel === 'whatsapp' ? '' : 'sm:col-span-2'}>
                        <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                          Nama Toko / Supplier *
                        </label>
                        <input
                          type="text"
                          required
                          list="kulakan-store-suggestions"
                          maxLength={120}
                          value={row.storeName}
                          onChange={(e) => handleExtraStoreNameChange(row.id, e.target.value)}
                          placeholder="Contoh: Shopee - Toko Grosir Manik"
                          className="w-full px-3 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                        />
                      </div>
                      {row.channel === 'whatsapp' && (
                        <div>
                          <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                            No. WhatsApp (opsional)
                          </label>
                          <input
                            type="tel"
                            maxLength={32}
                            value={row.storeWhatsapp}
                            onChange={(e) =>
                              updateExtraStore(row.id, { storeWhatsapp: e.target.value })
                            }
                            placeholder="081234567890"
                            className="w-full px-3 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                          Jumlah ({unit || 'pcs'}) *
                        </label>
                        <FormattedNumberInput
                          required
                          allowDecimal
                          value={row.qty}
                          onValueChange={(val) => updateExtraStore(row.id, { qty: val })}
                          className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                          {isFormRequestMode ? 'Est. Harga /unit' : 'Harga /unit (Rp) *'}
                        </label>
                        <FormattedNumberInput
                          value={row.unitPrice}
                          onValueChange={(val) => updateExtraStore(row.id, { unitPrice: val })}
                          placeholder="12.000"
                          className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none tabular-nums"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                          Total (Rp)
                        </label>
                        <FormattedNumberInput
                          value={row.totalPrice}
                          onValueChange={(val) =>
                            updateExtraStore(row.id, {
                              totalPrice: val,
                              isTotalManual: val !== '',
                            })
                          }
                          placeholder="Otomatis"
                          className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] font-semibold outline-none tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                          Estimasi Tiba Toko {idx + 2} (opsional)
                        </label>
                        <input
                          type="date"
                          value={row.estimatedArrival}
                          onChange={(e) =>
                            updateExtraStore(row.id, { estimatedArrival: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-[#6D5854] mb-1">
                          Catatan Toko {idx + 2} (opsional)
                        </label>
                        <input
                          type="text"
                          maxLength={300}
                          value={row.notes}
                          onChange={(e) => updateExtraStore(row.id, { notes: e.target.value })}
                          placeholder="Kosongkan jika sama"
                          className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
                        />
                      </div>
                    </div>
                  </div>
                ))}

              {multiStoreSummary && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#A34257]/10 border border-[#A34257]/30 text-xs text-[#4D2F2D] tabular-nums">
                  <span>
                    Ringkasan <strong>{multiStoreSummary.count} toko</strong> · Total qty{' '}
                    <strong>
                      {multiStoreSummary.totalQty.toLocaleString('id-ID')} {unit || 'pcs'}
                    </strong>
                  </span>
                  <strong className="text-[#A34257]">
                    {multiStoreSummary.grandTotal > 0
                      ? formatRupiah(multiStoreSummary.grandTotal)
                      : 'Rp 0'}
                  </strong>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                {isMultiStoreForm ? 'Catatan Umum (opsional)' : 'Catatan (opsional)'}
              </label>
              <input
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Sudah termasuk ongkir, warna putih gading..."
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            {!editingRecord && isManager && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] cursor-pointer text-xs text-[#4D2F2D]">
                <input
                  type="checkbox"
                  checked={markAsReceived}
                  onChange={(e) => setMarkAsReceived(e.target.checked)}
                  className="mt-0.5 rounded border-[#D7CEC9] text-[#24724B] focus:ring-[#24724B]"
                />
                <span>
                  <strong className="block">Barang sudah diterima di gudang</strong>
                  <span className="text-[11px] text-[#6D5854]">
                    Jika dicentang, stok gudang asli langsung bertambah. Jika tidak, masuk menu{' '}
                    <strong>Pengiriman Barang</strong> hingga kedatangan di-ACC.
                  </span>
                </span>
              </label>
            )}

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
                className={`inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs sm:text-sm font-bold rounded-xl cursor-pointer disabled:opacity-50 ${
                  isFormRequestMode
                    ? 'bg-[#B83B44] hover:bg-[#9E2F37] text-white'
                    : 'bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321]'
                }`}
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isFormRequestMode ? (
                  <Send className="w-4 h-4" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : editingRecord
                    ? getRecordStatus(editingRecord) === 'rejected'
                      ? 'Ajukan Ulang'
                      : isManager && getRecordStatus(editingRecord) === 'pending'
                      ? 'Simpan Revisi'
                      : 'Simpan Perubahan'
                    : isFormRequestMode
                    ? isMultiStoreForm
                      ? `Kirim ${extraStores.length + 1} Pengajuan (${extraStores.length + 1} Toko)`
                      : 'Kirim Pengajuan'
                    : isMultiStoreForm
                    ? `Simpan Kulakan (${extraStores.length + 1} Toko)`
                    : 'Simpan Kulakan'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ACC / Tolak Review Modal (Owner / Admin) */}
      {reviewModal && isManager && (
        <div
          className="fixed inset-0 z-[60] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="procurement-review-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !reviewing) {
              setReviewModal(null);
              setReviewError(null);
            }
          }}
        >
          <form
            onSubmit={(e) => void handleConfirmReview(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <h3
                id="procurement-review-title"
                className={`text-base font-bold flex items-center gap-2 ${
                  reviewModal.decision === 'approve' ? 'text-[#24724B]' : 'text-[#B83B44]'
                }`}
              >
                {reviewModal.decision === 'approve' ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <XCircle className="w-5 h-5" />
                )}
                <span>
                  {reviewModal.decision === 'approve'
                    ? 'ACC Pengajuan Kulakan'
                    : 'Tolak Pengajuan Kulakan'}
                </span>
              </h3>
              <button
                type="button"
                disabled={reviewing}
                onClick={() => {
                  setReviewModal(null);
                  setReviewError(null);
                }}
                aria-label="Tutup dialog konfirmasi"
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-1 text-xs">
              <p className="font-bold text-[#4D2F2D] text-sm break-words">
                {reviewModal.record.itemName}
              </p>
              <p className="text-[#6D5854]">
                Jumlah:{' '}
                <strong className="text-[#4D2F2D]">
                  {reviewModal.record.qty.toLocaleString('id-ID')} {reviewModal.record.unit}
                </strong>
                {reviewModal.record.totalPrice > 0 && (
                  <>
                    {' '}
                    · Total{' '}
                    <strong className="text-[#4D2F2D]">
                      {formatRupiah(reviewModal.record.totalPrice)}
                    </strong>
                  </>
                )}
              </p>
              <p className="text-[#6D5854]">
                Toko: <strong className="text-[#4D2F2D]">{reviewModal.record.storeName}</strong>
              </p>
              {(reviewModal.record.requestedBy ||
                reviewModal.record.requestedAt ||
                reviewModal.record.createdAt) && (
                <p className="text-[#6D5854] tabular-nums">
                  Diajukan
                  {reviewModal.record.requestedBy ? (
                    <>
                      {' '}
                      oleh <strong className="text-[#4D2F2D]">{reviewModal.record.requestedBy}</strong>
                    </>
                  ) : null}
                  {reviewModal.record.requestedAt || reviewModal.record.createdAt
                    ? ` · ${formatDateTimeIndo(
                        reviewModal.record.requestedAt || reviewModal.record.createdAt,
                        reviewModal.record.date
                      )}`
                    : ''}
                </p>
              )}
            </div>

            {reviewError && (
              <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{reviewError}</span>
              </div>
            )}

            {reviewModal.decision === 'approve' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="w-3.5 h-3.5" />
                      Estimasi Tiba (opsional)
                    </span>
                  </label>
                  <input
                    type="date"
                    value={reviewModal.estimatedArrival}
                    onChange={(e) =>
                      setReviewModal((prev) =>
                        prev ? { ...prev, estimatedArrival: e.target.value } : prev
                      )
                    }
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#24724B] rounded-xl text-[#4D2F2D] outline-none"
                  />
                </div>
                <p className="text-[11px] text-[#9E630B] bg-[#9E630B]/10 border border-[#9E630B]/30 rounded-xl px-3 py-2">
                  Setelah di-ACC, pengajuan pindah ke menu <strong>Pengiriman Barang</strong> (belum menambah stok gudang asli). Pengingat otomatis muncul pada tanggal estimasi tiba agar Tim Gudang meng-<strong>ACC Kedatangan</strong> saat barang datang.
                </p>
              </>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                {reviewModal.decision === 'approve'
                  ? 'Catatan ACC (opsional)'
                  : 'Alasan Penolakan (opsional)'}
              </label>
              <input
                type="text"
                maxLength={240}
                value={reviewModal.note}
                onChange={(e) =>
                  setReviewModal((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                }
                placeholder={
                  reviewModal.decision === 'approve'
                    ? 'Contoh: Sudah dipesan via WA, tunggu resi'
                    : 'Contoh: Stok masih cukup, tunda minggu depan'
                }
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={reviewing}
                onClick={() => {
                  const rec = reviewModal.record;
                  setReviewModal(null);
                  setReviewError(null);
                  openEditModal(rec);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-[#A34257]/40 bg-[#FAF7F5] hover:bg-[#F1ECE9] text-[#A34257] cursor-pointer disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Revisi Data</span>
              </button>
              <button
                type="button"
                disabled={reviewing}
                onClick={() => {
                  setReviewModal(null);
                  setReviewError(null);
                }}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={reviewing}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-bold rounded-xl text-white cursor-pointer disabled:opacity-50 ${
                  reviewModal.decision === 'approve'
                    ? 'bg-[#24724B] hover:bg-[#1D5C3C]'
                    : 'bg-[#B83B44] hover:bg-[#9E2F37]'
                }`}
              >
                {reviewing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : reviewModal.decision === 'approve' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <XCircle className="w-4 h-4" />
                )}
                <span>
                  {reviewing
                    ? 'Memproses...'
                    : reviewModal.decision === 'approve'
                    ? 'Ya, ACC & Kirim'
                    : 'Ya, Tolak'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ACC Kedatangan Barang Modal (Tim Gudang / Owner / Admin) */}
      {receiveModal && (isWarehouse || isManager) && (
        <div
          className="fixed inset-0 z-[60] bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="procurement-receive-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !receiving) {
              setReceiveModal(null);
              setReceiveError(null);
            }
          }}
        >
          <form
            onSubmit={(e) => void handleConfirmReceive(e)}
            className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <h3
                id="procurement-receive-title"
                className="text-base font-bold flex items-center gap-2 text-[#24724B]"
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>ACC Kedatangan Barang</span>
              </h3>
              <button
                type="button"
                disabled={receiving}
                onClick={() => {
                  setReceiveModal(null);
                  setReceiveError(null);
                }}
                aria-label="Tutup dialog kedatangan"
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-1 text-xs">
              <p className="font-bold text-[#4D2F2D] text-sm break-words">
                {receiveModal.record.itemName}
              </p>
              <p className="text-[#6D5854]">
                Dipesan:{' '}
                <strong className="text-[#4D2F2D] tabular-nums">
                  {receiveModal.record.qty.toLocaleString('id-ID')} {receiveModal.record.unit}
                </strong>{' '}
                · Toko: <strong className="text-[#4D2F2D]">{receiveModal.record.storeName}</strong>
              </p>
              {(receiveModal.record.requestedBy ||
                receiveModal.record.requestedAt ||
                receiveModal.record.createdAt) && (
                <p className="text-[#6D5854] tabular-nums">
                  Diajukan
                  {receiveModal.record.requestedBy ? ` oleh ${receiveModal.record.requestedBy}` : ''}
                  {receiveModal.record.requestedAt || receiveModal.record.createdAt
                    ? ` · ${formatDateTimeIndo(
                        receiveModal.record.requestedAt || receiveModal.record.createdAt,
                        receiveModal.record.date
                      )}`
                    : ''}
                </p>
              )}
              {(receiveModal.record.reviewedBy || receiveModal.record.reviewedAt) && (
                <p className="text-[#6D5854] tabular-nums">
                  Di-ACC
                  {receiveModal.record.reviewedBy ? ` oleh ${receiveModal.record.reviewedBy}` : ''}
                  {receiveModal.record.reviewedAt
                    ? ` · ${formatDateTimeIndo(receiveModal.record.reviewedAt)}`
                    : ''}
                </p>
              )}
              {receiveModal.record.estimatedArrival && (
                <p className="text-[#6D5854]">
                  Est. tiba:{' '}
                  <strong className="text-[#4D2F2D]">
                    {formatDateShort(receiveModal.record.estimatedArrival)}
                  </strong>
                </p>
              )}
            </div>

            {receiveError && (
              <div className="flex items-center gap-2 p-3 rounded-xl border text-xs bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{receiveError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Jumlah Fisik Diterima ({receiveModal.record.unit})
                </label>
                <FormattedNumberInput
                  allowDecimal
                  required
                  value={receiveModal.receivedQty}
                  onValueChange={(val) =>
                    setReceiveModal((prev) =>
                      prev ? { ...prev, receivedQty: val } : prev
                    )
                  }
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#24724B] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                  Konversi ke Stok (1 {receiveModal.record.unit} = ?{' '}
                  {(() => {
                    const m = receiveModal.record.materialId
                      ? materials.find((x) => x.id === receiveModal.record.materialId)
                      : undefined;
                    return m?.unit || receiveModal.record.targetStockUnit || receiveModal.record.unit;
                  })()}
                  )
                </label>
                <FormattedNumberInput
                  allowDecimal
                  placeholder="Opsional (misal: 144)"
                  value={receiveModal.conversionFactor}
                  onValueChange={(val) =>
                    setReceiveModal((prev) =>
                      prev ? { ...prev, conversionFactor: val } : prev
                    )
                  }
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#24724B] rounded-xl text-[#4D2F2D] outline-none tabular-nums"
                />
              </div>
            </div>

            {(() => {
              const linkedMat = receiveModal.record.materialId
                ? materials.find((x) => x.id === receiveModal.record.materialId)
                : undefined;
              const conv = resolveConvertedStockQty(
                Number(receiveModal.receivedQty) || 0,
                receiveModal.record.unit,
                linkedMat || {
                  unit: receiveModal.record.targetStockUnit || receiveModal.record.unit,
                },
                sanitizeConversionFactor(receiveModal.conversionFactor)
              );
              return (
                <p className="text-[11px] font-semibold text-[#24724B] bg-[#24724B]/10 border border-[#24724B]/25 rounded-lg px-3 py-1.5 tabular-nums">
                  Akan ditambahkan ke stok gudang:{' '}
                  <strong>
                    +{conv.addedQty.toLocaleString('id-ID')} {conv.targetUnit}
                  </strong>
                  {conv.didConvert
                    ? ` (${Number(receiveModal.receivedQty || 0).toLocaleString('id-ID')} ${receiveModal.record.unit} × ${conv.usedFactor.toLocaleString('id-ID')})`
                    : ''}
                </p>
              );
            })()}

            <div>
              <label className="block text-[11px] font-semibold text-[#6D5854] mb-1">
                Catatan Penerimaan (opsional)
              </label>
              <input
                type="text"
                maxLength={240}
                value={receiveModal.note}
                onChange={(e) =>
                  setReceiveModal((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                }
                placeholder="Contoh: Lengkap, kondisi aman, diterima pagi"
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#D7CEC9] focus:border-[#24724B] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <p className="text-[11px] text-[#24724B] bg-[#24724B]/10 border border-[#24724B]/30 rounded-xl px-3 py-2">
              Setelah di-ACC, barang berpindah dari <strong>Pengiriman Barang</strong> ke{' '}
              <strong>Catatan Kulakan (Diterima)</strong> dan otomatis masuk ke{' '}
              <strong>Stok Gudang asli</strong>.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={receiving}
                onClick={() => {
                  setReceiveModal(null);
                  setReceiveError(null);
                }}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-[#D7CEC9] bg-[#F1ECE9] hover:bg-[#E8E0DC] text-[#4D2F2D] cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={receiving}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-bold rounded-xl bg-[#24724B] hover:bg-[#1D5C3C] text-white cursor-pointer disabled:opacity-50"
              >
                {receiving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>{receiving ? 'Memproses...' : 'Ya, ACC & Masuk Stok Asli'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
      <BatchReorderModal
        open={isBatchReorderOpen}
        onClose={() => setIsBatchReorderOpen(false)}
        authToken={authToken}
        materials={materials}
        isManager={isManager}
        onSubmitted={({ procurement: nextProc, activities: nextActs, createdCount }) => {
          onRecordsUpdated(nextProc);
          if (Array.isArray(nextActs)) onActivitiesUpdated?.(nextActs);
          setSubTab(isManager ? 'pengiriman' : 'pengajuan');
          setFeedback({
            type: 'ok',
            text: `${createdCount} pengajuan kulakan stok kritis berhasil dikirim.`,
          });
        }}
      />
    </>
  );
};
