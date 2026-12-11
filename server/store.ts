import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  ActivityItem,
  AttendanceRecord,
  BeadIngredient,
  DriveSyncMeta,
  Employee,
  ProductMaster,
  ProductionRecord,
  Task,
  UserRole,
  WorkLocationSetting,
} from '../src/types/index.ts';
import {
  defaultWorkLocation,
  initialActivities,
  initialAttendance,
  initialEmployees,
  initialProduction,
  initialProducts,
  initialTasks,
} from '../src/data/mockData.ts';

export const DEFAULT_DRIVE_TARGET_EMAIL = 'leoiainjember15@gmail.com';
export const DEFAULT_DRIVE_FOLDER_NAME = 'elcraft karyawan Server';
export const DEFAULT_DRIVE_FILE_NAME = 'elcraft-karyawan-central-db.json';

export interface StoredEmployee extends Employee {
  passwordHash?: string;
}

export interface WorkspaceStoreData {
  employees: StoredEmployee[];
  workLocation: WorkLocationSetting;
  attendance: AttendanceRecord[];
  products: ProductMaster[];
  production: ProductionRecord[];
  tasks: Task[];
  activities: ActivityItem[];
  driveSyncMeta?: DriveSyncMeta;
}

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const STORE_FILE = path.join(DATA_DIR, 'bros-kinerja-store.json');
const MEDIA_ROOT_DIR = path.join(DATA_DIR, 'photos');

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
    ...(partial?.fileId ? { fileId: partial.fileId } : {}),
    ...(partial?.lastSyncedAt ? { lastSyncedAt: partial.lastSyncedAt } : {}),
    ...(partial?.lastDirection ? { lastDirection: partial.lastDirection } : {}),
    ...(partial?.lastSyncedBy ? { lastSyncedBy: partial.lastSyncedBy } : {}),
  };
}

function createDefaultStore(): WorkspaceStoreData {
  return {
    employees: initialEmployees.map((e) => ({ ...e })),
    workLocation: { ...defaultWorkLocation },
    attendance: initialAttendance.map((a) => ({ ...a })),
    products: initialProducts.map((p) => ({
      ...p,
      beads: p.beads.map((b) => ({ ...b })),
    })),
    production: initialProduction.map((pr) => ({ ...pr })),
    tasks: initialTasks.map((t) => ({ ...t })),
    activities: initialActivities.map((act) => ({ ...act })),
    driveSyncMeta: createDefaultDriveSyncMeta(),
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
    saveStore(seeded);
    return seeded;
  }

  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceStoreData>;
    const initialById = new Map(initialProducts.map((p) => [p.id, p]));
    const products = Array.isArray(parsed.products)
      ? parsed.products.map((p) => {
          const seed = initialById.get(p.id);
          return {
            ...p,
            hargaCoret: p.hargaCoret ?? seed?.hargaCoret ?? 0,
            hargaFinalShopee: p.hargaFinalShopee ?? seed?.hargaFinalShopee ?? 0,
          };
        })
      : [];
    const seedDeptById: Record<string, string> = {
      'emp-anis': 'Bros (Sarangan & Lem)',
      'emp-budi': 'Gelang',
      'emp-dewi': 'Kalung',
      'emp-rudi': 'Karyawan Lain-lain',
    };
    const legacyDefaultDepts = new Set([
      'Tim Produksi',
      'Tim Konten',
      'Kepala Gudang',
      'Kelompok 1',
      'Kelompok 2',
      'Kelompok 3',
    ]);
    const employees = Array.isArray(parsed.employees)
      ? parsed.employees.map((e) => {
          const mapped = seedDeptById[e.id];
          if (mapped && legacyDefaultDepts.has(e.department)) {
            return { ...e, department: mapped };
          }
          return e;
        })
      : [];
    return {
      employees,
      workLocation: parsed.workLocation ? parsed.workLocation : { ...defaultWorkLocation },
      attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
      products,
      production: Array.isArray(parsed.production) ? parsed.production : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
      driveSyncMeta: createDefaultDriveSyncMeta(parsed.driveSyncMeta),
    };
  } catch {
    const fallback = createDefaultStore();
    saveStore(fallback);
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
    tasks: parsed.tasks,
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    driveSyncMeta: createDefaultDriveSyncMeta({
      ...currentStore.driveSyncMeta,
      ...parsed.driveSyncMeta,
    }),
  };
}

export function loadStore(): WorkspaceStoreData {
  return ensureStoreExists();
}

export function saveStore(data: WorkspaceStoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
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

export type MediaCategory = 'attendance' | 'production' | 'tasks' | 'avatars';

const VALID_MEDIA_CATEGORIES: MediaCategory[] = ['attendance', 'production', 'tasks', 'avatars'];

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
