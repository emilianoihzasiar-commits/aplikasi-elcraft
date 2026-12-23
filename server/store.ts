import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import type {
  ActivityItem,
  AttendanceRecord,
  BeadIngredient,
  DriveBackupCounts,
  DriveSyncMeta,
  Employee,
  MaterialStockItem,
  ProcurementRecord,
  ProductMaster,
  ProductionRecord,
  ReminderSettings,
  StockMovementRecord,
  Task,
  UserRole,
  ViolationRecord,
  WorkLocationSetting,
} from '../src/types/index.ts';
import {
  defaultWorkLocation,
  LEGACY_SAMPLE_IDS,
} from '../src/data/mockData.ts';

export const DEFAULT_DRIVE_TARGET_EMAIL = 'leoiainjember15@gmail.com';
export const DEFAULT_DRIVE_FOLDER_NAME = 'elcraft karyawan Server';
export const DEFAULT_DRIVE_FILE_NAME = 'elcraft-karyawan-central-db.json';

export interface StoredEmployee extends Employee {
  passwordHash?: string;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  deviceLabel: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: string;
}

export interface StoredVapidKeys {
  publicKey: string;
  privateKey: string;
}

export interface StoreMeta {
  revision: number;
  isFreshSeed: boolean;
  lastMutatedAt?: string;
  lastCloudSyncAt?: string;
  lastCloudRestoreAt?: string;
}

export interface WorkspaceStoreData {
  employees: StoredEmployee[];
  workLocation: WorkLocationSetting;
  attendance: AttendanceRecord[];
  products: ProductMaster[];
  production: ProductionRecord[];
  procurement: ProcurementRecord[];
  materials: MaterialStockItem[];
  stockMovements: StockMovementRecord[];
  violations: ViolationRecord[];
  tasks: Task[];
  activities: ActivityItem[];
  driveSyncMeta?: DriveSyncMeta;
  reminderSettings?: ReminderSettings;
  pushSubscriptions?: PushSubscriptionRecord[];
  vapidKeys?: StoredVapidKeys;
  storeMeta?: StoreMeta;
}

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const STORE_FILE = path.join(DATA_DIR, 'bros-kinerja-store.json');
const MEDIA_ROOT_DIR = path.join(DATA_DIR, 'photos');
const RINGTONE_CACHE_DIR = path.join(DATA_DIR, 'ringtones');

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const aiRateBuckets = new Map<string, number[]>();

export function checkAiRateLimit(userId: string, maxRequests = 30, windowMs = 60 * 60 * 1000): boolean {
  const now = Date.now();
  const timestamps = (aiRateBuckets.get(userId) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    aiRateBuckets.set(userId, timestamps);
    return false;
  }
  timestamps.push(now);
  aiRateBuckets.set(userId, timestamps);
  return true;
}

export function createDefaultDriveSyncMeta(partial?: Partial<DriveSyncMeta>): DriveSyncMeta {
  return {
    targetEmail: DEFAULT_DRIVE_TARGET_EMAIL,
    folderName: partial?.folderName || DEFAULT_DRIVE_FOLDER_NAME,
    fileName: partial?.fileName || DEFAULT_DRIVE_FILE_NAME,
    ...(partial?.connectedEmail ? { connectedEmail: partial.connectedEmail } : {}),
    ...(partial?.folderId ? { folderId: partial.folderId } : {}),
    ...(partial?.mediaFolderId ? { mediaFolderId: partial.mediaFolderId } : {}),
    ...(partial?.fileId ? { fileId: partial.fileId } : {}),
    ...(partial?.lastSyncedAt ? { lastSyncedAt: partial.lastSyncedAt } : {}),
    ...(partial?.lastDirection ? { lastDirection: partial.lastDirection } : {}),
    ...(partial?.lastMode ? { lastMode: partial.lastMode } : {}),
    ...(partial?.lastSyncedBy ? { lastSyncedBy: partial.lastSyncedBy } : {}),
    ...(typeof partial?.photosSyncedCount === 'number'
      ? { photosSyncedCount: partial.photosSyncedCount }
      : {}),
    ...(partial?.lastCounts ? { lastCounts: partial.lastCounts } : {}),
  };
}

export function normalizeIndoPhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length < 8 || digits.length > 16) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function createDefaultReminderSettings(partial?: Partial<ReminderSettings>): ReminderSettings {
  return {
    ownerWhatsapp: normalizeIndoPhone(partial?.ownerWhatsapp || ''),
    ownerName: partial?.ownerName ? String(partial.ownerName).trim().slice(0, 64) : 'Owner elcraft aksesoris',
    autoPushEnabled: partial?.autoPushEnabled !== undefined ? Boolean(partial.autoPushEnabled) : true,
    autoWhatsappEnabled:
      partial?.autoWhatsappEnabled !== undefined ? Boolean(partial.autoWhatsappEnabled) : true,
    updatedAt: partial?.updatedAt,
  };
}

const SAMPLE_EMPLOYEE_SET = new Set<string>(LEGACY_SAMPLE_IDS.employees);
const SAMPLE_ATTENDANCE_SET = new Set<string>(LEGACY_SAMPLE_IDS.attendance);
const SAMPLE_PRODUCT_SET = new Set<string>(LEGACY_SAMPLE_IDS.products);
const SAMPLE_PRODUCTION_SET = new Set<string>(LEGACY_SAMPLE_IDS.production);
const SAMPLE_TASK_SET = new Set<string>(LEGACY_SAMPLE_IDS.tasks);
const SAMPLE_ACTIVITY_SET = new Set<string>(LEGACY_SAMPLE_IDS.activities);

export function stripLegacySampleRecords(store: WorkspaceStoreData): {
  store: WorkspaceStoreData;
  removedCount: number;
} {
  const employees = store.employees.filter((e) => !SAMPLE_EMPLOYEE_SET.has(e.id));
  const attendance = store.attendance.filter(
    (a) => !SAMPLE_ATTENDANCE_SET.has(a.id) && !SAMPLE_EMPLOYEE_SET.has(a.employeeId)
  );
  const products = store.products.filter((p) => !SAMPLE_PRODUCT_SET.has(p.id));
  const production = store.production.filter(
    (pr) =>
      !SAMPLE_PRODUCTION_SET.has(pr.id) &&
      !SAMPLE_EMPLOYEE_SET.has(pr.employeeId) &&
      !SAMPLE_PRODUCT_SET.has(pr.productId)
  );
  const tasks = store.tasks.filter(
    (t) => !SAMPLE_TASK_SET.has(t.id) && !SAMPLE_EMPLOYEE_SET.has(t.assigneeId)
  );
  const activities = store.activities.filter((act) => !SAMPLE_ACTIVITY_SET.has(act.id));

  const removedCount =
    store.employees.length -
    employees.length +
    (store.attendance.length - attendance.length) +
    (store.products.length - products.length) +
    (store.production.length - production.length) +
    (store.tasks.length - tasks.length) +
    (store.activities.length - activities.length);

  return {
    removedCount,
    store: {
      ...store,
      employees,
      attendance,
      products,
      production,
      tasks,
      activities,
    },
  };
}

function createDefaultStore(): WorkspaceStoreData {
  return {
    employees: [],
    workLocation: { ...defaultWorkLocation },
    attendance: [],
    products: [],
    production: [],
    procurement: [],
    materials: [],
    stockMovements: [],
    violations: [],
    tasks: [],
    activities: [],
    driveSyncMeta: createDefaultDriveSyncMeta(),
    reminderSettings: createDefaultReminderSettings(),
    pushSubscriptions: [],
    storeMeta: {
      revision: 0,
      isFreshSeed: true,
    },
  };
}

function ensureStoreExists(): WorkspaceStoreData {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(MEDIA_ROOT_DIR)) {
    fs.mkdirSync(MEDIA_ROOT_DIR, { recursive: true });
  }

  if (!fs.existsSync(STORE_FILE)) {
    const seeded = createDefaultStore();
    saveStore(seeded, { skipRevisionBump: true });
    return seeded;
  }

  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceStoreData>;
    const products = Array.isArray(parsed.products)
      ? parsed.products.map((p) => ({
          ...p,
          hargaCoret: p.hargaCoret ?? 0,
          hargaFinalShopee: p.hargaFinalShopee ?? 0,
        }))
      : [];
    const employees = Array.isArray(parsed.employees) ? parsed.employees : [];
    const hydrated: WorkspaceStoreData = resignStoreMediaUrls({
      employees,
      workLocation: parsed.workLocation ? parsed.workLocation : { ...defaultWorkLocation },
      attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
      products,
      production: Array.isArray(parsed.production) ? parsed.production : [],
      procurement: Array.isArray(parsed.procurement) ? parsed.procurement : [],
      materials: Array.isArray(parsed.materials) ? parsed.materials : [],
      stockMovements: Array.isArray(parsed.stockMovements) ? parsed.stockMovements : [],
      violations: Array.isArray(parsed.violations) ? parsed.violations : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
      driveSyncMeta: createDefaultDriveSyncMeta(parsed.driveSyncMeta),
      reminderSettings: createDefaultReminderSettings(parsed.reminderSettings),
      pushSubscriptions: Array.isArray(parsed.pushSubscriptions) ? parsed.pushSubscriptions : [],
      vapidKeys:
        parsed.vapidKeys && parsed.vapidKeys.publicKey && parsed.vapidKeys.privateKey
          ? parsed.vapidKeys
          : undefined,
      storeMeta: {
        revision:
          typeof parsed.storeMeta?.revision === 'number' && Number.isFinite(parsed.storeMeta.revision)
            ? parsed.storeMeta.revision
            : 0,
        isFreshSeed: Boolean(parsed.storeMeta?.isFreshSeed),
        ...(parsed.storeMeta?.lastMutatedAt ? { lastMutatedAt: parsed.storeMeta.lastMutatedAt } : {}),
        ...(parsed.storeMeta?.lastCloudSyncAt ? { lastCloudSyncAt: parsed.storeMeta.lastCloudSyncAt } : {}),
        ...(parsed.storeMeta?.lastCloudRestoreAt
          ? { lastCloudRestoreAt: parsed.storeMeta.lastCloudRestoreAt }
          : {}),
      },
    });
    const cleaned = stripLegacySampleRecords(hydrated);
    if (cleaned.removedCount > 0) {
      saveStore(cleaned.store);
      return cleaned.store;
    }
    return cleaned.store;
  } catch {
    const fallback = createDefaultStore();
    saveStore(fallback, { skipRevisionBump: true });
    return fallback;
  }
}

export function validateAndSanitizeWorkspaceSnapshot(
  raw: unknown,
  currentStore: WorkspaceStoreData
): WorkspaceStoreData | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<WorkspaceStoreData>;
  if (
    !Array.isArray(parsed.employees) ||
    !Array.isArray(parsed.products) ||
    !Array.isArray(parsed.production) ||
    !Array.isArray(parsed.attendance) ||
    !Array.isArray(parsed.tasks)
  ) {
    return null;
  }

  const currentPasswordHashes = new Map<string, string>();
  for (const emp of currentStore.employees) {
    if (emp.passwordHash) {
      currentPasswordHashes.set(emp.id, emp.passwordHash);
    }
  }

  const sanitizedEmployees: StoredEmployee[] = parsed.employees
    .filter((e): e is StoredEmployee => Boolean(e && typeof e === 'object' && e.id && e.name))
    .map((e) => ({
      ...e,
      passwordHash: e.passwordHash || currentPasswordHashes.get(e.id),
    }));

  if (sanitizedEmployees.length === 0) {
    return null;
  }

  // Ensure active owner/admin credentials from current session are never accidentally dropped
  const hasOwnerOrAdminWithLogin = sanitizedEmployees.some(
    (e) =>
      e.hasAccount &&
      e.accountStatus === 'active' &&
      (e.userRole === 'owner' || e.userRole === 'admin') &&
      Boolean(e.passwordHash)
  );
  if (!hasOwnerOrAdminWithLogin) {
    for (const currEmp of currentStore.employees) {
      if (
        currEmp.hasAccount &&
        currEmp.accountStatus === 'active' &&
        (currEmp.userRole === 'owner' || currEmp.userRole === 'admin') &&
        currEmp.passwordHash &&
        !sanitizedEmployees.some((s) => s.id === currEmp.id)
      ) {
        sanitizedEmployees.unshift({ ...currEmp });
      }
    }
  }

  return {
    employees: sanitizedEmployees,
    workLocation:
      parsed.workLocation &&
      typeof parsed.workLocation.latitude === 'number' &&
      typeof parsed.workLocation.longitude === 'number'
        ? parsed.workLocation
        : currentStore.workLocation,
    attendance: parsed.attendance,
    products: parsed.products,
    production: parsed.production,
    procurement: Array.isArray(parsed.procurement) ? parsed.procurement : [],
    materials: Array.isArray(parsed.materials) ? parsed.materials : [],
    stockMovements: Array.isArray(parsed.stockMovements) ? parsed.stockMovements : [],
    violations: Array.isArray(parsed.violations) ? parsed.violations : [],
    tasks: parsed.tasks,
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    driveSyncMeta: createDefaultDriveSyncMeta({
      ...currentStore.driveSyncMeta,
      ...parsed.driveSyncMeta,
    }),
    reminderSettings: createDefaultReminderSettings(
      parsed.reminderSettings || currentStore.reminderSettings
    ),
    pushSubscriptions: currentStore.pushSubscriptions || [],
    vapidKeys: currentStore.vapidKeys,
    storeMeta: {
      revision: Math.max(
        typeof parsed.storeMeta?.revision === 'number' ? parsed.storeMeta.revision : 0,
        currentStore.storeMeta?.revision ?? 0
      ),
      isFreshSeed: false,
      lastMutatedAt: parsed.storeMeta?.lastMutatedAt || new Date().toISOString(),
      ...(currentStore.storeMeta?.lastCloudSyncAt
        ? { lastCloudSyncAt: currentStore.storeMeta.lastCloudSyncAt }
        : {}),
      ...(currentStore.storeMeta?.lastCloudRestoreAt
        ? { lastCloudRestoreAt: currentStore.storeMeta.lastCloudRestoreAt }
        : {}),
    },
  };
}

export function getOrCreateVapidKeys(): StoredVapidKeys & { subject: string } {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:leoiainjember15@gmail.com';

  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  const store = loadStore();
  if (store.vapidKeys?.publicKey && store.vapidKeys?.privateKey) {
    return { ...store.vapidKeys, subject };
  }

  const generated = generateVAPIDKeys();
  store.vapidKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
  };
  saveStore(store, { skipRevisionBump: true });
  return { ...store.vapidKeys, subject };
}

export function loadStore(): WorkspaceStoreData {
  return ensureStoreExists();
}

export interface SaveStoreOptions {
  skipRevisionBump?: boolean;
}

export function saveStore(data: WorkspaceStoreData, options?: SaveStoreOptions): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const prevMeta = data.storeMeta;
  if (!options?.skipRevisionBump) {
    data.storeMeta = {
      revision: (prevMeta?.revision ?? 0) + 1,
      isFreshSeed: false,
      lastMutatedAt: new Date().toISOString(),
      ...(prevMeta?.lastCloudSyncAt ? { lastCloudSyncAt: prevMeta.lastCloudSyncAt } : {}),
      ...(prevMeta?.lastCloudRestoreAt ? { lastCloudRestoreAt: prevMeta.lastCloudRestoreAt } : {}),
    };
  } else if (!prevMeta) {
    data.storeMeta = {
      revision: 0,
      isFreshSeed: false,
    };
  }
  const tmpFile = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, STORE_FILE);
}

export function toPublicEmployee(emp: StoredEmployee): Employee {
  const { passwordHash: _ph, ...publicData } = emp;
  return publicData;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;

  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function constantTimeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface TokenPayload {
  userId: string;
  username: string;
  role: UserRole;
  exp: number;
}

export function createSessionToken(payload: Omit<TokenPayload, 'exp'>): string {
  const fullPayload: TokenPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as TokenPayload;
    if (!parsed.userId || !parsed.username || !parsed.role || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export type MediaCategory =
  | 'attendance'
  | 'production'
  | 'tasks'
  | 'avatars'
  | 'products'
  | 'materials';

const VALID_MEDIA_CATEGORIES: MediaCategory[] = [
  'attendance',
  'production',
  'tasks',
  'avatars',
  'products',
  'materials',
];

export function isValidMediaCategory(cat: string): cat is MediaCategory {
  return VALID_MEDIA_CATEGORIES.includes(cat as MediaCategory);
}

export function signMediaSignature(category: MediaCategory, filename: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${category}/${filename}`)
    .digest('base64url');
}

export function verifyMediaSignature(category: MediaCategory, filename: string, sig: string): boolean {
  const expected = signMediaSignature(category, filename);
  return constantTimeCompareStrings(expected, sig);
}

export function savePhotoToObjectStorage(dataUrl: unknown, category: MediaCategory): string | null {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;

  const rawExt = match[1];
  const ext = rawExt === 'jpeg' || rawExt === 'jpg' ? 'jpg' : rawExt;
  const base64Body = match[2];

  // Max ~1.2 MB compressed image payload
  if (base64Body.length > 1_650_000) return null;

  const buffer = Buffer.from(base64Body, 'base64');
  const categoryDir = path.join(MEDIA_ROOT_DIR, category);
  if (!fs.existsSync(categoryDir)) {
    fs.mkdirSync(categoryDir, { recursive: true });
  }

  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const fullPath = path.join(categoryDir, filename);
  fs.writeFileSync(fullPath, buffer);

  const sig = signMediaSignature(category, filename);
  return `/api/media/${category}/${filename}?sig=${sig}`;
}

export function resolveMediaFilePath(category: MediaCategory, filename: string): string | null {
  if (!/^[a-zA-Z0-9._-]+\.(jpg|png|webp)$/.test(filename)) {
    return null;
  }
  const safeName = path.basename(filename);
  const fullPath = path.join(MEDIA_ROOT_DIR, category, safeName);
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export interface StoredMediaFileEntry {
  category: MediaCategory;
  filename: string;
  fullPath: string;
  size: number;
  mimeType: string;
}

export function listStoredMediaFiles(): StoredMediaFileEntry[] {
  const results: StoredMediaFileEntry[] = [];
  if (!fs.existsSync(MEDIA_ROOT_DIR)) return results;

  for (const category of VALID_MEDIA_CATEGORIES) {
    const categoryDir = path.join(MEDIA_ROOT_DIR, category);
    if (!fs.existsSync(categoryDir)) continue;
    let names: string[] = [];
    try {
      names = fs.readdirSync(categoryDir);
    } catch {
      continue;
    }
    for (const filename of names) {
      if (!/^[a-zA-Z0-9._-]+\.(jpg|png|webp)$/.test(filename)) continue;
      const safeName = path.basename(filename);
      const fullPath = path.join(categoryDir, safeName);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size === 0 || stat.size > 5 * 1024 * 1024) continue;
        const mimeType = safeName.endsWith('.png')
          ? 'image/png'
          : safeName.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';
        results.push({ category, filename: safeName, fullPath, size: stat.size, mimeType });
      } catch {
        // skip unreadable file
      }
    }
  }
  return results;
}

export function writeRestoredMediaFile(
  category: MediaCategory,
  filename: string,
  buffer: Buffer
): boolean {
  if (!isValidMediaCategory(category)) return false;
  if (!/^[a-zA-Z0-9._-]+\.(jpg|png|webp)$/.test(filename)) return false;
  if (!buffer || buffer.byteLength === 0 || buffer.byteLength > 5 * 1024 * 1024) return false;

  const safeName = path.basename(filename);
  const categoryDir = path.join(MEDIA_ROOT_DIR, category);
  if (!fs.existsSync(categoryDir)) {
    fs.mkdirSync(categoryDir, { recursive: true });
  }
  const fullPath = path.join(categoryDir, safeName);
  fs.writeFileSync(fullPath, buffer);
  return true;
}

export function resignMediaUrl(url: string): string {
  if (typeof url !== 'string' || !url.startsWith('/api/media/')) return url;
  const match = /^\/api\/media\/([a-z]+)\/([a-zA-Z0-9._-]+\.(?:jpg|png|webp))(?:\?.*)?$/.exec(url);
  if (!match) return url;
  const category = match[1];
  const filename = match[2];
  if (!isValidMediaCategory(category)) return url;
  const sig = signMediaSignature(category, filename);
  return `/api/media/${category}/${filename}?sig=${sig}`;
}

export function resignStoreMediaUrls(store: WorkspaceStoreData): WorkspaceStoreData {
  return {
    ...store,
    employees: store.employees.map((e) =>
      e.avatarUrl ? { ...e, avatarUrl: resignMediaUrl(e.avatarUrl) } : e
    ),
    attendance: store.attendance.map((a) =>
      a.photoUrl ? { ...a, photoUrl: resignMediaUrl(a.photoUrl) } : a
    ),
    products: store.products.map((p) =>
      p.photoUrl ? { ...p, photoUrl: resignMediaUrl(p.photoUrl) } : p
    ),
    production: store.production.map((pr) =>
      pr.photoUrl ? { ...pr, photoUrl: resignMediaUrl(pr.photoUrl) } : pr
    ),
    materials: (store.materials || []).map((m) =>
      m.photoUrl ? { ...m, photoUrl: resignMediaUrl(m.photoUrl) } : m
    ),
    tasks: store.tasks.map((t) => ({
      ...t,
      ...(t.assigneeAvatar ? { assigneeAvatar: resignMediaUrl(t.assigneeAvatar) } : {}),
      ...(t.proofPhotoUrl ? { proofPhotoUrl: resignMediaUrl(t.proofPhotoUrl) } : {}),
    })),
    activities: store.activities.map((act) =>
      act.avatarUrl ? { ...act, avatarUrl: resignMediaUrl(act.avatarUrl) } : act
    ),
  };
}

export function computeWorkspaceCounts(
  store: WorkspaceStoreData,
  photoCountOverride?: number
): DriveBackupCounts {
  return {
    employees: store.employees.length,
    attendance: store.attendance.length,
    products: store.products.length,
    production: store.production.length,
    materials: (store.materials || []).length,
    stockMovements: (store.stockMovements || []).length,
    procurement: (store.procurement || []).length,
    tasks: store.tasks.length,
    violations: (store.violations || []).length,
    activities: store.activities.length,
    photos: typeof photoCountOverride === 'number' ? photoCountOverride : listStoredMediaFiles().length,
  };
}

export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function computeBeadCostPerPcs(beads: BeadIngredient[]): number {
  return Math.round(
    beads.reduce((sum, b) => sum + (Number(b.qtyPerPcs) || 0) * (Number(b.pricePerBead) || 0), 0)
  );
}

export function getEnvAdminSetupCode(): string {
  return process.env.ADMIN_SETUP_CODE?.trim() ?? '';
}

function ringtoneCacheFilename(keyText: string): string {
  const hash = crypto.createHash('sha256').update(keyText.toLowerCase()).digest('hex').slice(0, 24);
  return `voice-${hash}.wav`;
}

export function readCachedRingtoneWav(keyText: string): Buffer | null {
  const filePath = path.join(RINGTONE_CACHE_DIR, ringtoneCacheFilename(keyText));
  if (!fs.existsSync(filePath)) return null;
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

export function saveCachedRingtoneWav(keyText: string, wavBuffer: Buffer): void {
  if (!fs.existsSync(RINGTONE_CACHE_DIR)) {
    fs.mkdirSync(RINGTONE_CACHE_DIR, { recursive: true });
  }
  const filePath = path.join(RINGTONE_CACHE_DIR, ringtoneCacheFilename(keyText));
  fs.writeFileSync(filePath, wavBuffer);
}

