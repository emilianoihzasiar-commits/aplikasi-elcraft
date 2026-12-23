import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testConnection } from './firebase';
import type { DriveBackupCounts, FirestoreSyncState } from '../types';

export const FIRESTORE_WORKSPACE_ID = 'elcraft';
export const FIRESTORE_OWNER_EMAIL = 'leoiainjember15@gmail.com';

const COLLECTION_NAMES = [
  'employees',
  'attendance',
  'products',
  'production',
  'materials',
  'stockMovements',
  'procurement',
  'violations',
  'tasks',
  'activities',
] as const;

type SyncCollectionName = (typeof COLLECTION_NAMES)[number];
const APPEND_ONLY_COLLECTIONS = new Set<SyncCollectionName>(['stockMovements']);

interface ServerStoreMeta {
  revision: number;
  isFreshSeed: boolean;
  lastMutatedAt?: string;
  lastCloudSyncAt?: string;
  lastCloudRestoreAt?: string;
}

interface ServerSnapshotResponse {
  workspaceId: string;
  schemaVersion: number;
  storeMeta: ServerStoreMeta;
  counts: Omit<DriveBackupCounts, 'photos'>;
  data: {
    employees: Array<Record<string, unknown>>;
    workLocation: Record<string, unknown>;
    attendance: Array<Record<string, unknown>>;
    products: Array<Record<string, unknown>>;
    production: Array<Record<string, unknown>>;
    materials: Array<Record<string, unknown>>;
    stockMovements?: Array<Record<string, unknown>>;
    procurement: Array<Record<string, unknown>>;
    violations: Array<Record<string, unknown>>;
    tasks: Array<Record<string, unknown>>;
    activities: Array<Record<string, unknown>>;
    reminderSettings?: Record<string, unknown>;
    driveSyncMeta?: Record<string, unknown>;
  };
}

// Keep last-synced signatures per collection/doc to avoid redundant Firestore writes (quota efficient)
const syncedDocHashes = new Map<SyncCollectionName, Map<string, string>>();
let lastMetaHash: string | null = null;
let workspaceCreatedAtCache: Timestamp | null = null;

export function resetFirestoreSyncCache(): void {
  syncedDocHashes.clear();
  lastMetaHash = null;
  workspaceCreatedAtCache = null;
}

function isValidFirestoreId(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    raw.length > 0 &&
    raw.length <= 128 &&
    /^[a-zA-Z0-9_\-]+$/.test(raw)
  );
}

function clampString(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return raw.length > maxLen ? raw.slice(0, maxLen) : raw;
}

function safeUrl(raw: unknown, maxLen = 2048): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Never store large base64 images in Firestore documents (1 MB doc cap)
  if (trimmed.startsWith('data:') && trimmed.length > maxLen) return '';
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function asFiniteNumber(raw: unknown, fallback = 0): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function pickAllowed(
  source: Record<string, unknown>,
  spec: Record<string, 'str' | 'url' | 'num' | 'bool' | 'arr'> ,
  maxLengths: Record<string, number> = {}
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(spec)) {
    const val = source[key];
    if (val === undefined || val === null) continue;
    if (kind === 'str') {
      const s = clampString(String(val), maxLengths[key] ?? 240);
      if (s !== undefined) out[key] = s;
    } else if (kind === 'url') {
      const u = safeUrl(val, maxLengths[key] ?? 2048);
      if (u !== undefined) out[key] = u;
    } else if (kind === 'num') {
      const n = Number(val);
      if (Number.isFinite(n)) out[key] = n;
    } else if (kind === 'bool') {
      out[key] = Boolean(val);
    } else if (kind === 'arr') {
      if (Array.isArray(val)) {
        out[key] = val.slice(0, 100);
      }
    }
  }
  return out;
}

function sanitizeWorkLocation(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const src = raw || {};
  return {
    locationName: clampString(String(src.locationName || 'Workshop elcraft'), 200) || 'Workshop elcraft',
    latitude: asFiniteNumber(src.latitude, -6.917464),
    longitude: asFiniteNumber(src.longitude, 107.619123),
    radiusMeters: Math.min(100000, Math.max(0, asFiniteNumber(src.radiusMeters, 250))),
    enforceRadius: Boolean(src.enforceRadius),
    ...(src.updatedBy ? { updatedBy: clampString(String(src.updatedBy), 160) } : {}),
    ...(src.updatedAt ? { updatedAt: clampString(String(src.updatedAt), 64) } : {}),
  };
}

function sanitizeReminderSettings(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const src = raw || {};
  return {
    ownerWhatsapp: clampString(String(src.ownerWhatsapp || ''), 40) || '',
    ...(src.ownerName ? { ownerName: clampString(String(src.ownerName), 120) } : {}),
    autoPushEnabled: src.autoPushEnabled !== undefined ? Boolean(src.autoPushEnabled) : true,
    autoWhatsappEnabled: src.autoWhatsappEnabled !== undefined ? Boolean(src.autoWhatsappEnabled) : true,
    ...(src.updatedAt ? { updatedAt: clampString(String(src.updatedAt), 64) } : {}),
  };
}

function sanitizeDriveSyncMeta(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const src = raw || {};
  const allowedStr: Record<string, number> = {
    targetEmail: 200,
    connectedEmail: 200,
    folderId: 200,
    folderName: 200,
    mediaFolderId: 200,
    fileId: 200,
    fileName: 200,
    lastSyncedAt: 64,
    lastSyncedBy: 160,
  };
  const out: Record<string, unknown> = {};
  for (const [k, max] of Object.entries(allowedStr)) {
    if (typeof src[k] === 'string' && src[k]) {
      out[k] = clampString(src[k], max);
    }
  }
  if (src.lastDirection === 'push' || src.lastDirection === 'pull') {
    out.lastDirection = src.lastDirection;
  }
  if (src.lastMode === 'manual' || src.lastMode === 'auto') {
    out.lastMode = src.lastMode;
  }
  if (typeof src.photosSyncedCount === 'number' && Number.isFinite(src.photosSyncedCount)) {
    out.photosSyncedCount = src.photosSyncedCount;
  }
  if (src.lastCounts && typeof src.lastCounts === 'object') {
    const cleanCounts: Record<string, number> = {};
    for (const [ck, cv] of Object.entries(src.lastCounts as Record<string, unknown>)) {
      if (typeof cv === 'number' && Number.isFinite(cv) && Object.keys(cleanCounts).length < 15) {
        cleanCounts[ck] = cv;
      }
    }
    out.lastCounts = cleanCounts;
  }
  return out;
}

const VALID_ROLES = new Set(['owner', 'admin', 'produksi', 'konten', 'gudang']);
const VALID_ACCOUNT_STATUSES = new Set(['active', 'pending', 'rejected']);
const VALID_EMP_STATUSES = new Set(['Aktif', 'Cuti', 'Menunggu Persetujuan']);
const VALID_CATEGORIES = new Set(['Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya']);
const VALID_CHANNELS = new Set(['toko_offline', 'whatsapp', 'online']);
const VALID_PROC_STATUSES = new Set(['pending', 'approved', 'rejected']);
const VALID_DELIVERY_STATUSES = new Set(['in_transit', 'received']);
const VALID_PRIORITIES = new Set(['Low', 'Medium', 'High']);
const VALID_TASK_STATUSES = new Set(['selesai', 'proses', 'terlambat']);
const VALID_ACC_STATUSES = new Set(['none', 'pending', 'approved', 'rejected']);
const VALID_TASK_TYPES = new Set(['umum', 'produksi']);
const VALID_REMINDER_TARGETS = new Set(['owner', 'assignee', 'both']);
const VALID_MOVEMENT_TYPES = new Set([
  'in_procurement',
  'in_initial',
  'adjust_in',
  'adjust_out',
  'opname',
  'edit',
  'import',
  'delete',
]);

function sanitizeRecord(
  name: SyncCollectionName,
  raw: Record<string, unknown>
): { id: string; payload: Record<string, unknown>; hashSource: string } | null {
  const id = raw?.id;
  if (!isValidFirestoreId(id)) return null;

  let base: Record<string, unknown> | null = null;
  let tsField: 'updatedAt' | 'syncedAt' = 'syncedAt';

  switch (name) {
    case 'employees': {
      tsField = 'updatedAt';
      const userRole = VALID_ROLES.has(String(raw.userRole)) ? String(raw.userRole) : 'produksi';
      const accountStatus = VALID_ACCOUNT_STATUSES.has(String(raw.accountStatus))
        ? String(raw.accountStatus)
        : 'active';
      const status = VALID_EMP_STATUSES.has(String(raw.status)) ? String(raw.status) : 'Aktif';
      base = {
        ...pickAllowed(
          raw,
          {
            username: 'str',
            passwordHash: 'str',
            hasAccount: 'bool',
            name: 'str',
            role: 'str',
            department: 'str',
            email: 'str',
            phone: 'str',
            location: 'str',
            address: 'str',
            tenure: 'str',
            performanceNote: 'str',
            avatarUrl: 'url',
            bio: 'str',
            notificationsEnabled: 'bool',
            createdAt: 'str',
          },
          {
            username: 80,
            passwordHash: 300,
            name: 160,
            role: 160,
            department: 160,
            email: 200,
            phone: 60,
            location: 200,
            address: 500,
            tenure: 120,
            performanceNote: 1000,
            avatarUrl: 2048,
            bio: 1000,
            createdAt: 64,
          }
        ),
        id,
        userRole,
        accountStatus,
        name: clampString(String(raw.name || 'Karyawan'), 160) || 'Karyawan',
        role: clampString(String(raw.role || ''), 160) || '',
        department: clampString(String(raw.department || ''), 160) || '',
        status,
      };
      break;
    }
    case 'attendance': {
      tsField = 'updatedAt';
      if (!isValidFirestoreId(raw.employeeId)) return null;
      const type = raw.type === 'pulang' ? 'pulang' : 'masuk';
      base = {
        ...pickAllowed(
          raw,
          {
            employeeId: 'str',
            employeeName: 'str',
            type: 'str',
            timestamp: 'str',
            date: 'str',
            latitude: 'num',
            longitude: 'num',
            accuracyMeters: 'num',
            distanceMeters: 'num',
            withinRadius: 'bool',
            photoUrl: 'url',
            captureMethod: 'str',
            source: 'str',
          },
          {
            employeeId: 128,
            employeeName: 160,
            timestamp: 64,
            date: 20,
            photoUrl: 2048,
            captureMethod: 40,
            source: 40,
          }
        ),
        id,
        employeeId: raw.employeeId,
        employeeName: clampString(String(raw.employeeName || ''), 160) || '',
        type,
        timestamp: clampString(String(raw.timestamp || new Date().toISOString()), 64) || '',
        date: clampString(String(raw.date || ''), 20) || '',
      };
      if (VALID_ROLES.has(String(raw.employeeRole))) {
        base.employeeRole = String(raw.employeeRole);
      }
      break;
    }
    case 'products': {
      const category = VALID_CATEGORIES.has(String(raw.category)) ? String(raw.category) : 'Lainnya';
      const beads = Array.isArray(raw.beads)
        ? raw.beads
            .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object' && !Array.isArray(b)))
            .slice(0, 100)
        : [];
      base = {
        ...pickAllowed(
          raw,
          {
            sku: 'str',
            name: 'str',
            jasaPerPcs: 'num',
            nilaiJualPerPcs: 'num',
            hargaCoret: 'num',
            hargaFinalShopee: 'num',
            biayaBahanPerPcs: 'num',
            photoUrl: 'url',
            updatedAt: 'str',
          },
          { sku: 80, name: 200, photoUrl: 2048, updatedAt: 64 }
        ),
        id,
        sku: clampString(String(raw.sku || ''), 80) || '',
        name: clampString(String(raw.name || 'Produk'), 200) || 'Produk',
        category,
        jasaPerPcs: asFiniteNumber(raw.jasaPerPcs, 0),
        nilaiJualPerPcs: asFiniteNumber(raw.nilaiJualPerPcs, 0),
        biayaBahanPerPcs: asFiniteNumber(raw.biayaBahanPerPcs, 0),
        beads,
      };
      break;
    }
    case 'production': {
      tsField = 'updatedAt';
      if (!isValidFirestoreId(raw.employeeId)) return null;
      base = {
        ...pickAllowed(
          raw,
          {
            date: 'str',
            timestamp: 'str',
            employeeId: 'str',
            employeeName: 'str',
            productId: 'str',
            productName: 'str',
            qty: 'num',
            jasaPerPcs: 'num',
            nilaiJualPerPcs: 'num',
            totalJasa: 'num',
            totalNilai: 'num',
            totalBiayaBahan: 'num',
            attendanceId: 'str',
            photoUrl: 'url',
            notes: 'str',
            source: 'str',
            taskId: 'str',
            taskItemId: 'str',
          },
          {
            date: 20,
            timestamp: 64,
            employeeId: 128,
            employeeName: 160,
            productId: 128,
            productName: 200,
            attendanceId: 128,
            photoUrl: 2048,
            notes: 1000,
            source: 40,
            taskId: 128,
            taskItemId: 128,
          }
        ),
        id,
        date: clampString(String(raw.date || ''), 20) || '',
        employeeId: raw.employeeId,
        employeeName: clampString(String(raw.employeeName || ''), 160) || '',
        productName: clampString(String(raw.productName || ''), 200) || '',
        qty: asFiniteNumber(raw.qty, 0),
      };
      if (VALID_CATEGORIES.has(String(raw.category))) {
        base.category = String(raw.category);
      }
      break;
    }
    case 'materials': {
      const supplierChannel = VALID_CHANNELS.has(String(raw.supplierChannel))
        ? String(raw.supplierChannel)
        : 'toko_offline';
      base = {
        ...pickAllowed(
          raw,
          {
            barcode: 'str',
            name: 'str',
            variant: 'str',
            photoUrl: 'url',
            quantity: 'num',
            unit: 'str',
            purchaseUnit: 'str',
            conversionFactor: 'num',
            purchasePrice: 'num',
            unitPrice: 'num',
            pricePerPcs: 'num',
            minStock: 'num',
            supplierName: 'str',
            supplierWhatsapp: 'str',
            supplierAddress: 'str',
            supplierNotes: 'str',
            notes: 'str',
            createdAt: 'str',
            updatedAt: 'str',
            updatedBy: 'str',
          },
          {
            barcode: 120,
            name: 240,
            variant: 160,
            photoUrl: 2048,
            unit: 60,
            purchaseUnit: 60,
            supplierName: 200,
            supplierWhatsapp: 60,
            supplierAddress: 400,
            supplierNotes: 600,
            notes: 600,
            createdAt: 64,
            updatedAt: 64,
            updatedBy: 160,
          }
        ),
        id,
        barcode: clampString(String(raw.barcode || ''), 120) || '',
        name: clampString(String(raw.name || 'Bahan'), 240) || 'Bahan',
        quantity: asFiniteNumber(raw.quantity, 0),
        unit: clampString(String(raw.unit || 'pcs'), 60) || 'pcs',
        supplierName: clampString(String(raw.supplierName || ''), 200) || '',
        supplierChannel,
      };
      break;
    }
    case 'stockMovements': {
      const moveType = VALID_MOVEMENT_TYPES.has(String(raw.type))
        ? String(raw.type)
        : 'edit';
      const actorRole = VALID_ROLES.has(String(raw.actorRole))
        ? String(raw.actorRole)
        : 'gudang';
      base = {
        ...pickAllowed(
          raw,
          {
            materialId: 'str',
            materialName: 'str',
            barcode: 'str',
            qtyBefore: 'num',
            delta: 'num',
            qtyAfter: 'num',
            unit: 'str',
            reason: 'str',
            referenceId: 'str',
            actorId: 'str',
            actorName: 'str',
            createdAt: 'str',
          },
          {
            materialId: 128,
            materialName: 240,
            barcode: 120,
            unit: 60,
            reason: 400,
            referenceId: 128,
            actorId: 128,
            actorName: 160,
            createdAt: 64,
          }
        ),
        id,
        materialId: clampString(String(raw.materialId || 'unknown'), 128) || 'unknown',
        materialName: clampString(String(raw.materialName || 'Bahan'), 240) || 'Bahan',
        barcode: clampString(String(raw.barcode || ''), 120) || '',
        type: moveType,
        qtyBefore: asFiniteNumber(raw.qtyBefore, 0),
        delta: asFiniteNumber(raw.delta, 0),
        qtyAfter: asFiniteNumber(raw.qtyAfter, 0),
        unit: clampString(String(raw.unit || 'pcs'), 60) || 'pcs',
        reason: clampString(String(raw.reason || '-'), 400) || '-',
        actorId: clampString(String(raw.actorId || 'system'), 128) || 'system',
        actorName: clampString(String(raw.actorName || 'Sistem'), 160) || 'Sistem',
        actorRole,
        createdAt: clampString(String(raw.createdAt || new Date().toISOString()), 64) || '',
      };
      break;
    }
    case 'procurement': {
      const channel = VALID_CHANNELS.has(String(raw.channel)) ? String(raw.channel) : 'toko_offline';
      base = {
        ...pickAllowed(
          raw,
          {
            date: 'str',
            estimatedArrival: 'str',
            itemName: 'str',
            materialId: 'str',
            qty: 'num',
            unit: 'str',
            conversionFactor: 'num',
            targetStockUnit: 'str',
            unitPrice: 'num',
            totalPrice: 'num',
            storeName: 'str',
            storeWhatsapp: 'str',
            notes: 'str',
            requestedBy: 'str',
            requestedById: 'str',
            requestedAt: 'str',
            reviewedBy: 'str',
            reviewedById: 'str',
            reviewedAt: 'str',
            reviewNote: 'str',
            recordedToStock: 'bool',
            receivedBy: 'str',
            receivedById: 'str',
            receivedAt: 'str',
            receivedQty: 'num',
            receiveNote: 'str',
            arrivalReminderSentAt: 'str',
            recordedBy: 'str',
            recordedById: 'str',
            createdAt: 'str',
            updatedAt: 'str',
          },
          {
            date: 20,
            estimatedArrival: 20,
            itemName: 240,
            materialId: 128,
            unit: 60,
            targetStockUnit: 60,
            storeName: 200,
            storeWhatsapp: 60,
            notes: 1000,
            requestedBy: 160,
            requestedById: 128,
            requestedAt: 64,
            reviewedBy: 160,
            reviewedById: 128,
            reviewedAt: 64,
            reviewNote: 600,
            receivedBy: 160,
            receivedById: 128,
            receivedAt: 64,
            receiveNote: 600,
            arrivalReminderSentAt: 20,
            recordedBy: 160,
            recordedById: 128,
            createdAt: 64,
            updatedAt: 64,
          }
        ),
        id,
        date: clampString(String(raw.date || ''), 20) || '',
        itemName: clampString(String(raw.itemName || 'Barang'), 240) || 'Barang',
        qty: asFiniteNumber(raw.qty, 0),
        unit: clampString(String(raw.unit || 'pcs'), 60) || 'pcs',
        storeName: clampString(String(raw.storeName || ''), 200) || '',
        channel,
      };
      if (VALID_PROC_STATUSES.has(String(raw.status))) {
        base.status = String(raw.status);
      }
      if (VALID_DELIVERY_STATUSES.has(String(raw.deliveryStatus))) {
        base.deliveryStatus = String(raw.deliveryStatus);
      }
      break;
    }
    case 'violations': {
      if (!isValidFirestoreId(raw.employeeId)) return null;
      base = {
        ...pickAllowed(
          raw,
          {
            employeeId: 'str',
            employeeName: 'str',
            date: 'str',
            points: 'num',
            penaltyAmount: 'num',
            reason: 'str',
            recordedBy: 'str',
            recordedById: 'str',
            createdAt: 'str',
            updatedAt: 'str',
          },
          {
            employeeId: 128,
            employeeName: 160,
            date: 20,
            reason: 1000,
            recordedBy: 160,
            recordedById: 128,
            createdAt: 64,
            updatedAt: 64,
          }
        ),
        id,
        employeeId: raw.employeeId,
        employeeName: clampString(String(raw.employeeName || ''), 160) || '',
        date: clampString(String(raw.date || ''), 20) || '',
        points: Math.max(0, asFiniteNumber(raw.points, 0)),
        penaltyAmount: Math.max(0, asFiniteNumber(raw.penaltyAmount, 0)),
        reason: clampString(String(raw.reason || ''), 1000) || '',
      };
      break;
    }
    case 'tasks': {
      const priority = VALID_PRIORITIES.has(String(raw.priority)) ? String(raw.priority) : 'Medium';
      const status = VALID_TASK_STATUSES.has(String(raw.status)) ? String(raw.status) : 'proses';
      base = {
        ...pickAllowed(
          raw,
          {
            title: 'str',
            description: 'str',
            assigneeId: 'str',
            assigneeName: 'str',
            assigneeAvatar: 'url',
            productionItems: 'arr',
            deadline: 'str',
            progressPercent: 'num',
            accRequestedAt: 'str',
            accRequestedBy: 'str',
            accRequestNote: 'str',
            accReviewedAt: 'str',
            accReviewedBy: 'str',
            accReviewNote: 'str',
            proofPhotoUrl: 'url',
            proofLink: 'url',
            completedAt: 'str',
            createdBy: 'str',
            selfSubmitted: 'bool',
            createdAt: 'str',
            reminderEnabled: 'bool',
            reminderAt: 'str',
            reminderChannelPush: 'bool',
            reminderChannelWhatsapp: 'bool',
            reminderSentAt: 'str',
          },
          {
            title: 240,
            description: 2000,
            assigneeId: 128,
            assigneeName: 160,
            assigneeAvatar: 2048,
            deadline: 64,
            accRequestedAt: 64,
            accRequestedBy: 160,
            accRequestNote: 1000,
            accReviewedAt: 64,
            accReviewedBy: 160,
            accReviewNote: 1000,
            proofPhotoUrl: 2048,
            proofLink: 2048,
            completedAt: 64,
            createdBy: 160,
            createdAt: 64,
            reminderAt: 64,
            reminderSentAt: 64,
          }
        ),
        id,
        title: clampString(String(raw.title || 'Tugas'), 240) || 'Tugas',
        assigneeId: clampString(String(raw.assigneeId || ''), 128) || '',
        assigneeName: clampString(String(raw.assigneeName || ''), 160) || '',
        priority,
        deadline: clampString(String(raw.deadline || ''), 64) || '',
        status,
        progressPercent: Math.min(100, Math.max(0, asFiniteNumber(raw.progressPercent, 0))),
      };
      if (Array.isArray(base.productionItems)) {
        base.productionItems = base.productionItems.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item && typeof item === 'object' && !Array.isArray(item))
        );
      }
      if (VALID_TASK_TYPES.has(String(raw.taskType))) base.taskType = String(raw.taskType);
      if (VALID_ROLES.has(String(raw.assigneeRole))) base.assigneeRole = String(raw.assigneeRole);
      if (VALID_ACC_STATUSES.has(String(raw.accStatus))) base.accStatus = String(raw.accStatus);
      if (VALID_REMINDER_TARGETS.has(String(raw.reminderTarget))) {
        base.reminderTarget = String(raw.reminderTarget);
      }
      break;
    }
    case 'activities': {
      base = {
        ...pickAllowed(
          raw,
          {
            user: 'str',
            avatarUrl: 'url',
            action: 'str',
            target: 'str',
            timestamp: 'str',
          },
          { user: 160, avatarUrl: 2048, action: 500, target: 500, timestamp: 64 }
        ),
        id,
        user: clampString(String(raw.user || ''), 160) || '',
        action: clampString(String(raw.action || ''), 500) || '',
        target: clampString(String(raw.target || ''), 500) || '',
        timestamp: clampString(String(raw.timestamp || ''), 64) || '',
      };
      if (VALID_TASK_STATUSES.has(String(raw.statusType))) {
        base.statusType = String(raw.statusType);
      }
      break;
    }
  }

  if (!base) return null;
  const hashSource = JSON.stringify(base);
  const payload = {
    ...base,
    [tsField]: serverTimestamp(),
  };
  return { id, payload, hashSource };
}

function getAuthorizedEmail(): { ok: boolean; email: string | null; reason?: string } {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      email: null,
      reason: 'Masuk dengan akun Google Owner di panel Cloud untuk mengaktifkan penyimpanan permanen.',
    };
  }
  if (!user.emailVerified) {
    return {
      ok: false,
      email: user.email,
      reason: 'Email akun Google belum terverifikasi.',
    };
  }
  return { ok: true, email: user.email };
}

function formatSyncError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/permission|insufficient/i.test(msg)) {
    return `Akses Firestore ditolak. Pastikan login Google memakai akun Owner (${FIRESTORE_OWNER_EMAIL}).`;
  }
  if (/quota/i.test(msg)) {
    return 'Kuota harian gratis Firestore tercapai. Kuota akan direset besok.';
  }
  if (/offline|network|unavailable/i.test(msg)) {
    return 'Koneksi ke Cloud Firestore sedang terputus. Akan dicoba ulang otomatis saat online.';
  }
  return 'Gagal menyinkronkan ke Cloud Firestore. Coba tekan Sinkron Sekarang.';
}

async function fetchAllCollectionDocs(
  colPath: string,
  pageSize = 500,
  maxPages = 10
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const docs: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const colRef = collection(db, colPath);
    const q: Query<DocumentData> = cursor
      ? query(colRef, orderBy(documentId()), startAfter(cursor), limit(pageSize))
      : query(colRef, orderBy(documentId()), limit(pageSize));
    const snap = await getDocs(q).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, colPath);
    });
    docs.push(...snap.docs);
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return docs;
}

async function commitBatchedOps(
  ops: Array<{ type: 'set' | 'delete'; pathSegments: string[]; data?: Record<string, unknown> }>
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.pathSegments[0], ...op.pathSegments.slice(1));
      if (op.type === 'set' && op.data) {
        batch.set(ref, op.data);
      } else if (op.type === 'delete') {
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `workspaces/${FIRESTORE_WORKSPACE_ID}`);
    }
  }
}

export async function pushSnapshotToFirestore(
  authToken: string,
  snapshotInput?: ServerSnapshotResponse
): Promise<FirestoreSyncState> {
  const authCheck = getAuthorizedEmail();
  if (!authCheck.ok) {
    return { status: 'signed_out', email: authCheck.email, needsLogin: true, message: authCheck.reason };
  }

  await testConnection();

  let snapshot = snapshotInput;
  if (!snapshot) {
    const res = await fetch('/api/firestore/snapshot', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        status: 'error',
        email: authCheck.email,
        message: data?.error || 'Gagal membaca data aplikasi dari server.',
      };
    }
    snapshot = (await res.json()) as ServerSnapshotResponse;
  }

  try {
    const metaRef = doc(db, 'workspaces', FIRESTORE_WORKSPACE_ID);
    if (!workspaceCreatedAtCache) {
      const existingMeta = await getDoc(metaRef).catch((err) => {
        handleFirestoreError(err, OperationType.GET, `workspaces/${FIRESTORE_WORKSPACE_ID}`);
      });
      if (existingMeta.exists()) {
        const existingCreated = existingMeta.data()?.createdAt;
        if (existingCreated) {
          workspaceCreatedAtCache = existingCreated as Timestamp;
        }
      }
    }

    const metaBase: Record<string, unknown> = {
      workspaceId: FIRESTORE_WORKSPACE_ID,
      ownerEmail: FIRESTORE_OWNER_EMAIL,
      schemaVersion: 1,
      serverRevision: snapshot.storeMeta?.revision ?? 0,
      workLocation: sanitizeWorkLocation(snapshot.data.workLocation),
      reminderSettings: sanitizeReminderSettings(snapshot.data.reminderSettings),
      driveSyncMeta: sanitizeDriveSyncMeta(snapshot.data.driveSyncMeta),
      counts: snapshot.counts,
    };
    const nextMetaHash = JSON.stringify(metaBase);

    const ops: Array<{ type: 'set' | 'delete'; pathSegments: string[]; data?: Record<string, unknown> }> = [];
    const metaNeedsWrite = nextMetaHash !== lastMetaHash || !workspaceCreatedAtCache;

    if (metaNeedsWrite) {
      ops.push({
        type: 'set',
        pathSegments: ['workspaces', FIRESTORE_WORKSPACE_ID],
        data: {
          ...metaBase,
          createdAt: workspaceCreatedAtCache || serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // Track current IDs and push only changed docs per collection
    const pendingCacheUpdates: Array<{ name: SyncCollectionName; nextMap: Map<string, string> }> = [];

    for (const colName of COLLECTION_NAMES) {
      const list = Array.isArray(snapshot.data[colName]) ? snapshot.data[colName] : [];
      const prevMap = syncedDocHashes.get(colName);
      const nextMap = new Map<string, string>();
      const isFirstPushForCol = !prevMap;

      // On first push of session, fetch existing remote doc IDs (paginated) so deleted records stay deleted
      let remoteIds: Set<string> | null = null;
      if (isFirstPushForCol) {
        const colPath = `workspaces/${FIRESTORE_WORKSPACE_ID}/${colName}`;
        const existingDocs = await fetchAllCollectionDocs(colPath);
        remoteIds = new Set(existingDocs.map((d) => d.id));
      }

      const isAppendOnly = APPEND_ONLY_COLLECTIONS.has(colName);

      for (const rawItem of list) {
        const sanitized = sanitizeRecord(colName, rawItem);
        if (!sanitized) continue;
        nextMap.set(sanitized.id, sanitized.hashSource);
        if (isAppendOnly) {
          // Immutable ledger: only create documents that do not already exist remotely or in cache
          if (prevMap?.has(sanitized.id) || remoteIds?.has(sanitized.id)) {
            continue;
          }
          ops.push({
            type: 'set',
            pathSegments: ['workspaces', FIRESTORE_WORKSPACE_ID, colName, sanitized.id],
            data: sanitized.payload,
          });
          continue;
        }
        const prevHash = prevMap?.get(sanitized.id);
        if (prevHash !== sanitized.hashSource) {
          ops.push({
            type: 'set',
            pathSegments: ['workspaces', FIRESTORE_WORKSPACE_ID, colName, sanitized.id],
            data: sanitized.payload,
          });
        }
      }

      // Delete removed documents (never delete immutable append-only ledger records)
      if (!isAppendOnly) {
        if (prevMap) {
          for (const oldId of prevMap.keys()) {
            if (!nextMap.has(oldId)) {
              ops.push({
                type: 'delete',
                pathSegments: ['workspaces', FIRESTORE_WORKSPACE_ID, colName, oldId],
              });
            }
          }
        } else if (remoteIds) {
          for (const remoteId of remoteIds) {
            if (!nextMap.has(remoteId)) {
              ops.push({
                type: 'delete',
                pathSegments: ['workspaces', FIRESTORE_WORKSPACE_ID, colName, remoteId],
              });
            }
          }
        }
      }

      pendingCacheUpdates.push({ name: colName, nextMap });
    }

    if (ops.length > 0) {
      await commitBatchedOps(ops);
      lastMetaHash = nextMetaHash;
      for (const u of pendingCacheUpdates) {
        syncedDocHashes.set(u.name, u.nextMap);
      }
      if (!workspaceCreatedAtCache) {
        const refreshed = await getDoc(metaRef);
        const cAt = refreshed.data()?.createdAt;
        if (cAt) workspaceCreatedAtCache = cAt as Timestamp;
      }
    }

    await fetch('/api/firestore/ack-sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ serverRevision: snapshot.storeMeta?.revision ?? 0 }),
    }).catch(() => {});

    const nowIso = new Date().toISOString();
    return {
      status: 'synced',
      email: authCheck.email,
      lastSyncedAt: nowIso,
      serverRevision: snapshot.storeMeta?.revision ?? 0,
      cloudRevision: snapshot.storeMeta?.revision ?? 0,
      counts: snapshot.counts,
      needsLogin: false,
      message:
        ops.length > 0
          ? 'Seluruh data tersimpan permanen di Cloud Firestore.'
          : 'Data sudah sinkron dengan Cloud Firestore.',
    };
  } catch (err) {
    return {
      status: 'error',
      email: authCheck.email,
      needsLogin: false,
      message: formatSyncError(err),
    };
  }
}

async function pullFirestoreWorkspacePayload(): Promise<
  | { empty: true }
  | {
      empty: false;
      cloudRevision: number;
      restoredData: Record<string, unknown>;
      newCache: Array<{ name: SyncCollectionName; nextMap: Map<string, string> }>;
    }
> {
  const metaRef = doc(db, 'workspaces', FIRESTORE_WORKSPACE_ID);
  const metaSnap = await getDoc(metaRef).catch((err) => {
    handleFirestoreError(err, OperationType.GET, `workspaces/${FIRESTORE_WORKSPACE_ID}`);
  });

  if (!metaSnap.exists()) {
    return { empty: true };
  }

  const meta = metaSnap.data();
  if (meta.createdAt) {
    workspaceCreatedAtCache = meta.createdAt as Timestamp;
  }

  const restoredData: Record<string, unknown> = {
    workLocation: meta.workLocation,
    reminderSettings: meta.reminderSettings,
    driveSyncMeta: meta.driveSyncMeta,
  };

  const newCache: Array<{ name: SyncCollectionName; nextMap: Map<string, string> }> = [];

  for (const colName of COLLECTION_NAMES) {
    const colPath = `workspaces/${FIRESTORE_WORKSPACE_ID}/${colName}`;
    const colDocs = await fetchAllCollectionDocs(colPath);

    const items: Array<Record<string, unknown>> = [];
    const colMap = new Map<string, string>();
    for (const d of colDocs) {
      const raw = { ...d.data() } as Record<string, unknown>;
      // Strip Firestore-only Timestamp marker fields before sending back to server
      if (colName === 'employees' || colName === 'attendance' || colName === 'production') {
        delete raw.updatedAt;
      } else {
        delete raw.syncedAt;
      }
      items.push(raw);
      const resan = sanitizeRecord(colName, raw);
      if (resan) colMap.set(resan.id, resan.hashSource);
    }
    restoredData[colName] = items;
    newCache.push({ name: colName, nextMap: colMap });
  }

  const cloudRevision = typeof meta.serverRevision === 'number' ? meta.serverRevision : 0;
  return { empty: false, cloudRevision, restoredData, newCache };
}

export async function restoreFromFirestore(authToken: string): Promise<FirestoreSyncState> {
  const authCheck = getAuthorizedEmail();
  if (!authCheck.ok) {
    return { status: 'signed_out', email: authCheck.email, needsLogin: true, message: authCheck.reason };
  }

  await testConnection();

  try {
    const pulled = await pullFirestoreWorkspacePayload();
    if (pulled.empty) {
      return {
        status: 'idle',
        email: authCheck.email,
        needsLogin: false,
        message: 'Belum ada data di Cloud Firestore. Data saat ini siap disimpan.',
      };
    }

    const restoreRes = await fetch('/api/firestore/restore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        serverRevision: pulled.cloudRevision,
        data: pulled.restoredData,
      }),
    });

    const restoreJson = await restoreRes.json().catch(() => ({}));
    if (!restoreRes.ok) {
      return {
        status: 'error',
        email: authCheck.email,
        needsLogin: false,
        message: restoreJson?.error || 'Gagal memulihkan data dari Cloud Firestore ke server.',
      };
    }

    for (const entry of pulled.newCache) {
      syncedDocHashes.set(entry.name, entry.nextMap);
    }

    const nowIso = new Date().toISOString();
    return {
      status: 'synced',
      email: authCheck.email,
      lastSyncedAt: nowIso,
      lastRestoredAt: nowIso,
      serverRevision: pulled.cloudRevision,
      cloudRevision: pulled.cloudRevision,
      counts: restoreJson.counts,
      needsLogin: false,
      message: 'Data permanen berhasil dipulihkan otomatis dari Cloud Firestore.',
    };
  } catch (err) {
    return {
      status: 'error',
      email: authCheck.email,
      needsLogin: false,
      message: formatSyncError(err),
    };
  }
}

export async function bootstrapRestoreFromFirestore(): Promise<FirestoreSyncState> {
  const authCheck = getAuthorizedEmail();
  if (!authCheck.ok) {
    return { status: 'signed_out', email: authCheck.email, needsLogin: true, message: authCheck.reason };
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      status: 'signed_out',
      email: null,
      needsLogin: true,
      message: 'Silakan masuk menggunakan akun Google Owner terlebih dahulu.',
    };
  }

  await testConnection();

  try {
    const pulled = await pullFirestoreWorkspacePayload();
    if (pulled.empty) {
      return {
        status: 'idle',
        email: authCheck.email,
        needsLogin: false,
        message: 'Belum ada data cadangan di Cloud Firestore.',
      };
    }

    const idToken = await currentUser.getIdToken();
    const restoreRes = await fetch('/api/firestore/bootstrap-restore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        serverRevision: pulled.cloudRevision,
        data: pulled.restoredData,
      }),
    });

    const restoreJson = await restoreRes.json().catch(() => ({}));
    if (!restoreRes.ok) {
      return {
        status: 'error',
        email: authCheck.email,
        needsLogin: false,
        message: restoreJson?.error || 'Gagal memulihkan data awal server dari Cloud Firestore.',
      };
    }

    for (const entry of pulled.newCache) {
      syncedDocHashes.set(entry.name, entry.nextMap);
    }

    const nowIso = new Date().toISOString();
    return {
      status: 'synced',
      email: authCheck.email,
      lastSyncedAt: nowIso,
      lastRestoredAt: nowIso,
      serverRevision: pulled.cloudRevision,
      cloudRevision: pulled.cloudRevision,
      counts: restoreJson.counts,
      needsLogin: false,
      message: 'Data berhasil dipulihkan dari Cloud Firestore.',
    };
  } catch (err) {
    return {
      status: 'error',
      email: authCheck.email,
      needsLogin: false,
      message: formatSyncError(err),
    };
  }
}

export async function reconcileWithFirestore(
  authToken: string,
  options?: { forcePush?: boolean }
): Promise<{ state: FirestoreSyncState; didRestore: boolean }> {
  const authCheck = getAuthorizedEmail();
  if (!authCheck.ok) {
    return {
      didRestore: false,
      state: { status: 'signed_out', email: authCheck.email, needsLogin: true, message: authCheck.reason },
    };
  }

  await testConnection();

  let snapshot: ServerSnapshotResponse;
  try {
    const res = await fetch('/api/firestore/snapshot', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        didRestore: false,
        state: {
          status: 'error',
          email: authCheck.email,
          message: data?.error || 'Gagal membaca data dari server.',
        },
      };
    }
    snapshot = (await res.json()) as ServerSnapshotResponse;
  } catch {
    return {
      didRestore: false,
      state: { status: 'error', email: authCheck.email, message: 'Gagal terhubung ke server aplikasi.' },
    };
  }

  try {
    const metaRef = doc(db, 'workspaces', FIRESTORE_WORKSPACE_ID);
    const metaSnap = await getDoc(metaRef).catch((err) => {
      handleFirestoreError(err, OperationType.GET, `workspaces/${FIRESTORE_WORKSPACE_ID}`);
    });

    if (!metaSnap.exists()) {
      const pushed = await pushSnapshotToFirestore(authToken, snapshot);
      return { didRestore: false, state: pushed };
    }

    const meta = metaSnap.data();
    const cloudRevision = typeof meta.serverRevision === 'number' ? meta.serverRevision : 0;
    const serverRevision = snapshot.storeMeta?.revision ?? 0;
    const isFreshSeed = Boolean(snapshot.storeMeta?.isFreshSeed);

    const sumOperationalCounts = (c: Record<string, unknown> | undefined): number => {
      if (!c) return 0;
      return (
        Number(c.attendance || 0) +
        Number(c.products || 0) +
        Number(c.production || 0) +
        Number(c.materials || 0) +
        Number(c.procurement || 0) +
        Number(c.violations || 0) +
        Number(c.tasks || 0)
      );
    };

    const cloudCounts = (meta.counts || {}) as Record<string, unknown>;
    const serverCounts = snapshot.counts as unknown as Record<string, unknown>;
    const cloudOperational = sumOperationalCounts(cloudCounts);
    const serverOperational = sumOperationalCounts(serverCounts);
    const cloudEmployees = Number(cloudCounts.employees || 0);
    const serverEmployees = Number(serverCounts.employees || 0);

    const serverLooksEmpty = serverOperational === 0 && serverEmployees <= 1;
    const cloudHasRealData = cloudOperational > 0 || cloudEmployees > 1;
    const lastMutatedMs = snapshot.storeMeta?.lastMutatedAt
      ? Date.parse(snapshot.storeMeta.lastMutatedAt)
      : NaN;
    const lastCloudSyncMs = snapshot.storeMeta?.lastCloudSyncAt
      ? Date.parse(snapshot.storeMeta.lastCloudSyncAt)
      : NaN;
    const hasUnsyncedServerMutations =
      Number.isFinite(lastMutatedMs) &&
      (!Number.isFinite(lastCloudSyncMs) || lastMutatedMs > lastCloudSyncMs);

    // CRITICAL: Protect BOTH directions —
    // 1) A freshly wiped/empty server always restores real Firestore data.
    // 2) Live server mutations entered by employees after last sync are NEVER silently overwritten by an older cloud snapshot.
    if (
      (serverLooksEmpty && cloudHasRealData) ||
      (isFreshSeed && !options?.forcePush) ||
      (cloudRevision > serverRevision && !hasUnsyncedServerMutations)
    ) {
      const restored = await restoreFromFirestore(authToken);
      return { didRestore: restored.status === 'synced', state: restored };
    }

    if (serverRevision > cloudRevision || hasUnsyncedServerMutations || options?.forcePush) {
      const pushed = await pushSnapshotToFirestore(authToken, snapshot);
      return { didRestore: false, state: pushed };
    }

    return {
      didRestore: false,
      state: {
        status: 'synced',
        email: authCheck.email,
        lastSyncedAt: snapshot.storeMeta?.lastCloudSyncAt,
        lastRestoredAt: snapshot.storeMeta?.lastCloudRestoreAt,
        serverRevision,
        cloudRevision,
        counts: snapshot.counts,
        needsLogin: false,
        message: 'Data aktif sudah sinkron dengan Cloud Firestore.',
      },
    };
  } catch (err) {
    return {
      didRestore: false,
      state: {
        status: 'error',
        email: authCheck.email,
        needsLogin: false,
        message: formatSyncError(err),
      },
    };
  }
}
