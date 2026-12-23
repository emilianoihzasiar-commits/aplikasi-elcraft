import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { sendNotification, setVapidDetails } from 'web-push';
import { getApp, getApps, initializeApp as initializeFirebaseAdmin } from 'firebase-admin/app';
import { getAuth as getFirebaseAdminAuth } from 'firebase-admin/auth';
import firebaseAppletConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  calculateDistanceMeters,
  checkAiRateLimit,
  computeBeadCostPerPcs,
  computeWorkspaceCounts,
  constantTimeCompareStrings,
  createDefaultDriveSyncMeta,
  createDefaultReminderSettings,
  createSessionToken,
  DEFAULT_DRIVE_FILE_NAME,
  DEFAULT_DRIVE_FOLDER_NAME,
  DEFAULT_DRIVE_TARGET_EMAIL,
  getEnvAdminSetupCode,
  getOrCreateVapidKeys,
  hashPassword,
  isValidMediaCategory,
  listStoredMediaFiles,
  loadStore,
  normalizeIndoPhone,
  readCachedRingtoneWav,
  resignStoreMediaUrls,
  resolveMediaFilePath,
  saveCachedRingtoneWav,
  savePhotoToObjectStorage,
  saveStore,
  stripLegacySampleRecords,
  toPublicEmployee,
  validateAndSanitizeWorkspaceSnapshot,
  verifyMediaSignature,
  verifyPassword,
  verifySessionToken,
  writeRestoredMediaFile,
} from './server/store.ts';
import type {
  MediaCategory,
  PushSubscriptionRecord,
  StoredEmployee,
  TokenPayload,
  WorkspaceStoreData,
} from './server/store.ts';
import type {
  AttendanceRecord,
  AttendanceType,
  AuthUser,
  BeadIngredient,
  GoogleCalendarEvent,
  MaterialStockItem,
  ProcurementChannel,
  ProcurementRecord,
  ProcurementStatus,
  ProductCategory,
  ProductMaster,
  ProductionRecord,
  ProductionTaskItem,
  ReminderTarget,
  StockMovementRecord,
  StockMovementType,
  Task,
  TaskAccStatus,
  TaskAlertKind,
  TaskPriority,
  TaskReminderAlert,
  TaskStatus,
  UserRole,
  ViolationRecord,
  WhatsappGatewayStatus,
} from './src/types/index.ts';
import { VIOLATION_PENALTY_PER_POINT } from './src/types/index.ts';

interface AuthenticatedRequest extends Request {
  authUser?: TokenPayload;
}

const VALID_ROLES: UserRole[] = ['owner', 'admin', 'produksi', 'konten', 'gudang'];
const VALID_CATEGORIES: ProductCategory[] = ['Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya'];
const VALID_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High'];
const VALID_STATUSES: TaskStatus[] = ['selesai', 'proses', 'terlambat'];
const VALID_REMINDER_TARGETS: ReminderTarget[] = ['owner', 'assignee', 'both'];

// Connected SSE clients for real-time updates across Owner/Admin/Staff dashboards
const sseClients = new Set<{ res: Response; userId: string; role: UserRole }>();

function broadcastRealtimeUpdate(event: string) {
  const payload = JSON.stringify({ event, timestamp: new Date().toISOString() });
  for (const client of sseClients) {
    try {
      client.res.write(`event: workspace\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastTaskReminderAlert(alert: TaskReminderAlert, targetUserIds?: string[]) {
  const payload = JSON.stringify(alert);
  const targetSet = targetUserIds !== undefined ? new Set(targetUserIds) : null;
  if (targetSet && targetSet.size === 0) return;
  for (const client of sseClients) {
    if (targetSet && !targetSet.has(client.userId)) continue;
    try {
      client.res.write(`event: task-reminder\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function isProductionTaskRecord(task: Task, employees: StoredEmployee[]): boolean {
  if (task.taskType === 'produksi' || task.assigneeRole === 'produksi') return true;
  const assignee = employees.find((e) => e.id === task.assigneeId);
  return assignee?.userRole === 'produksi';
}

function formatProductionItemsSummary(items?: ProductionTaskItem[], maxLen = 110): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  const joined = items.map((it) => `${it.productName} ${it.qty}`).join(', ');
  if (joined.length <= maxLen) return joined;
  return `${joined.slice(0, maxLen - 1).trimEnd()}…`;
}

function getEffectiveItemAccStatus(item: ProductionTaskItem, task: Task): TaskAccStatus {
  if (item.accStatus) return item.accStatus;
  if (task.status === 'selesai' && item.completed) return 'approved';
  return item.completed ? 'pending' : 'none';
}

function recomputeProductionTaskSummary(
  task: Task,
  items: ProductionTaskItem[],
  nowIso: string
): {
  status: TaskStatus;
  accStatus: TaskAccStatus;
  progressPercent: number;
  completedAt?: string;
} {
  if (items.length === 0) {
    const status = task.status;
    return {
      status,
      accStatus: task.accStatus || (status === 'selesai' ? 'approved' : 'none'),
      progressPercent: status === 'selesai' ? 100 : status === 'terlambat' ? 40 : 50,
      completedAt: status === 'selesai' ? task.completedAt || nowIso : undefined,
    };
  }
  const statuses = items.map((it) => getEffectiveItemAccStatus(it, task));
  const approvedCount = statuses.filter((s) => s === 'approved').length;
  const completedCount = items.filter((it) => it.completed).length;
  const hasPending = items.some((it, idx) => it.completed && statuses[idx] === 'pending');
  const hasRejected = statuses.some((s) => s === 'rejected');

  if (approvedCount === items.length) {
    return {
      status: 'selesai',
      accStatus: 'approved',
      progressPercent: 100,
      completedAt: task.completedAt || nowIso,
    };
  }
  const baseStatus: TaskStatus = task.status === 'terlambat' ? 'terlambat' : 'proses';
  const progressPercent = Math.round((completedCount / items.length) * 100);
  if (hasPending) {
    return { status: baseStatus, accStatus: 'pending', progressPercent, completedAt: undefined };
  }
  if (hasRejected) {
    return { status: baseStatus, accStatus: 'rejected', progressPercent, completedAt: undefined };
  }
  return { status: baseStatus, accStatus: 'none', progressPercent, completedAt: undefined };
}

function createProductionRecordForAccItem(
  store: WorkspaceStoreData,
  task: Task,
  item: ProductionTaskItem,
  reviewerName: string,
  nowIso: string
): ProductionRecord | null {
  if (item.productionRecordId) {
    const existing = store.production.find((p) => p.id === item.productionRecordId);
    if (existing) return null;
  }
  const existingByLink = store.production.find(
    (p) => p.taskId === task.id && p.taskItemId === item.id
  );
  if (existingByLink) {
    item.productionRecordId = existingByLink.id;
    return null;
  }

  const qty = Math.max(1, Math.min(100000, Math.round(Number(item.qty) || 0)));
  const workDate = nowIso.slice(0, 10);
  const employee = store.employees.find((e) => e.id === task.assigneeId);
  const employeeName = employee?.name || task.assigneeName;
  const normalizedName = item.productName.trim().toLowerCase();
  const product =
    (item.productId ? store.products.find((p) => p.id === item.productId) : undefined) ||
    store.products.find((p) => p.name.trim().toLowerCase() === normalizedName);

  const jasaPerPcs = product ? Math.max(0, Math.round(product.jasaPerPcs || 0)) : 0;
  const nilaiJualPerPcs = product ? Math.max(0, Math.round(product.nilaiJualPerPcs || 0)) : 0;
  const biayaBahanPerPcs = product ? Math.max(0, Math.round(product.biayaBahanPerPcs || 0)) : 0;
  const totalJasa = jasaPerPcs * qty;
  const totalNilai = nilaiJualPerPcs * qty;
  const totalBiayaBahan = biayaBahanPerPcs * qty;

  const todayAttendance = store.attendance.find(
    (a) => a.employeeId === task.assigneeId && a.date === workDate
  );

  const record: ProductionRecord = {
    id: `prod-acc-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    date: workDate,
    timestamp: nowIso,
    employeeId: task.assigneeId,
    employeeName,
    productId: product?.id || `custom-${item.id}`,
    productName: product?.name || item.productName.trim(),
    category: product ? product.category : normalizeCategory(item.productName),
    qty,
    jasaPerPcs,
    nilaiJualPerPcs,
    totalJasa,
    totalNilai,
    totalBiayaBahan,
    attendanceId: todayAttendance?.id,
    notes: product
      ? `Otomatis dari ACC tugas (${reviewerName})`
      : `Otomatis dari ACC tugas (${reviewerName}) · Produk belum terdaftar di master`,
    source: 'task-acc',
    taskId: task.id,
    taskItemId: item.id,
  };

  store.production.unshift(record);
  item.productionRecordId = record.id;
  return record;
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function validateUsername(username: string): boolean {
  return /^[a-zA-Z0-9._-]{3,32}$/.test(username);
}

function normalizeCategory(val: unknown): ProductCategory {
  const s = String(val ?? '').trim().toLowerCase();
  if (s.includes('bros')) return 'Bros';
  if (s.includes('cincin') || s.includes('ring')) return 'Cincin';
  if (s.includes('gelang') || s.includes('bracelet')) return 'Gelang';
  if (s.includes('kalung') || s.includes('necklace') || s.includes('strap')) return 'Kalung';
  return 'Lainnya';
}

function getRoleDepartment(role: UserRole): string {
  switch (role) {
    case 'owner':
      return 'Pemilik Brand';
    case 'admin':
      return 'Admin';
    case 'produksi':
      return 'Tim Produksi';
    case 'konten':
      return 'Tim Konten';
    case 'gudang':
      return 'Tim Gudang';
  }
}

function getDefaultJobTitle(role: UserRole): string {
  switch (role) {
    case 'owner':
      return 'Owner elcraft aksesoris';
    case 'admin':
      return 'Admin Operasional';
    case 'produksi':
      return 'Tim Produksi Manik';
    case 'konten':
      return 'Tim Konten & Katalog';
    case 'gudang':
      return 'Tim Gudang Bahan';
  }
}

function toAuthUser(emp: StoredEmployee): AuthUser {
  return {
    id: emp.id,
    username: emp.username || emp.id,
    name: emp.name,
    role: emp.userRole,
    accountStatus: emp.accountStatus,
    jobTitle: emp.role,
    department: emp.department,
    avatarUrl: emp.avatarUrl,
  };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Audio transcription and TTS require v1beta (SDK 3.0+ defaults to v1).
const rawGeminiTtsKey = process.env.GEMINI_API_KEY?.trim() ?? '';
const audioAi =
  rawGeminiTtsKey && rawGeminiTtsKey !== 'MY_GEMINI_API_KEY'
    ? new GoogleGenAI({
        apiKey: rawGeminiTtsKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      })
    : null;

const inFlightVoiceRingtones = new Map<string, Promise<Buffer | null>>();

async function generateVoiceRingtoneWav(spokenPhrase: string): Promise<Buffer | null> {
  const cacheKey = `v2-humanis:${spokenPhrase}`;
  const cached = readCachedRingtoneWav(cacheKey);
  if (cached && cached.length > 44) return cached;

  if (!audioAi) return null;

  const existing = inFlightVoiceRingtones.get(cacheKey);
  if (existing) return existing;

  const humanStyle =
    'Warm, gentle, natural human Indonesian voice speaking softly and clearly like a friendly coworker, natural breathing and conversational cadence, soft smile, never robotic';

  const taskPromise = (async () => {
    try {
      let interaction;
      try {
        interaction = await audioAi.interactions.create({
          model: 'gemini-3.8-flash-tts',
          input: [
            {
              type: 'text',
              text: spokenPhrase,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: humanStyle,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'id-ID',
                voice: 'Zephyr',
              },
            ],
          },
          store: false,
        });
      } catch {
        try {
          interaction = await audioAi.interactions.create({
            model: 'gemini-3.8-flash-tts',
            input: [
              {
                type: 'text',
                text: spokenPhrase,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: humanStyle,
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [{ voice: 'Zephyr' }],
            },
            store: false,
          });
        } catch {
          interaction = await audioAi.interactions.create({
            model: 'gemini-3.8-flash-lite-tts',
            input: [
              {
                type: 'text',
                text: spokenPhrase,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: humanStyle,
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [{ voice: 'Kore' }],
            },
            store: false,
          });
        }
      }

      const audio = interaction.output_audio;
      if (!audio?.data) return null;
      const wavBuffer = Buffer.from(audio.data, 'base64');
      if (wavBuffer.length > 44) {
        saveCachedRingtoneWav(cacheKey, wavBuffer);
        return wavBuffer;
      }
      return null;
    } catch (err) {
      console.error('Voice ringtone TTS error:', err instanceof Error ? err.message : err);
      return null;
    } finally {
      inFlightVoiceRingtones.delete(cacheKey);
    }
  })();

  inFlightVoiceRingtones.set(cacheKey, taskPromise);
  return taskPromise;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesi otentikasi tidak ditemukan. Silakan masuk terlebih dahulu.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi kedaluwarsa atau tidak valid. Silakan masuk kembali.' });
    return;
  }

  const store = loadStore();
  const currentEmp = store.employees.find((e) => e.id === payload.userId && e.hasAccount);
  if (!currentEmp) {
    res.status(401).json({ error: 'Akun karyawan tidak ditemukan.' });
    return;
  }
  if (currentEmp.accountStatus !== 'active') {
    res.status(403).json({
      error:
        currentEmp.accountStatus === 'pending'
          ? 'Akun Anda menunggu persetujuan & penetapan peran oleh Owner/Admin.'
          : 'Akun Anda dinonaktifkan.',
    });
    return;
  }

  req.authUser = {
    ...payload,
    role: currentEmp.userRole,
  };
  next();
}

function requireRoles(allowed: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser || !allowed.includes(req.authUser.role)) {
      res.status(403).json({
        error: 'Akses ditolak di sisi server. Peran akun Anda tidak memiliki izin untuk aksi ini.',
      });
      return;
    }
    next();
  };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '6mb' }));
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    next();
  });

  // In-memory brute-force protection for login attempts (10 failures / 15 min per IP + username)
  const LOGIN_MAX_FAILS = 10;
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const loginFailBuckets = new Map<string, number[]>();

  function getLoginBucketKey(req: Request, username: string): string {
    const fwd = req.headers['x-forwarded-for'];
    const ip =
      (typeof fwd === 'string' ? fwd.split(',')[0].trim() : req.ip || 'unknown').slice(0, 64);
    return `${ip}:${username.toLowerCase()}`;
  }

  function isLoginBlocked(key: string): boolean {
    const now = Date.now();
    const recent = (loginFailBuckets.get(key) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
    if (recent.length === 0) {
      loginFailBuckets.delete(key);
      return false;
    }
    loginFailBuckets.set(key, recent);
    return recent.length >= LOGIN_MAX_FAILS;
  }

  function recordLoginFailure(key: string): void {
    const now = Date.now();
    const recent = (loginFailBuckets.get(key) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
    recent.push(now);
    loginFailBuckets.set(key, recent);
  }

  function computeIsEmptyStore(store: WorkspaceStoreData): boolean {
    return (
      store.employees.length <= 1 &&
      store.attendance.length === 0 &&
      store.products.length === 0 &&
      store.production.length === 0 &&
      (store.materials?.length || 0) === 0 &&
      (store.procurement?.length || 0) === 0 &&
      store.tasks.length === 0 &&
      (store.violations?.length || 0) === 0
    );
  }

  // Public auth status (no PII)
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const store = loadStore();
    const hasOwner = store.employees.some((e) => e.hasAccount && e.userRole === 'owner');
    const registeredCount = store.employees.filter((e) => e.hasAccount && e.accountStatus === 'active').length;
    const pendingCount = store.employees.filter((e) => e.hasAccount && e.accountStatus === 'pending').length;

    res.json({
      hasOwner,
      isFreshSeed: Boolean(store.storeMeta?.isFreshSeed),
      isEmptyStore: computeIsEmptyStore(store),
      requiresEnvAdminCode: false,
      registeredCount,
      pendingCount,
    });
  });

  // First-run Single Owner Setup (Username + Password only, strictly max 1 Owner account)
  app.post('/api/auth/setup-owner', (req: Request, res: Response) => {
    const store = loadStore();
    const hasOwner = store.employees.some((e) => e.hasAccount && e.userRole === 'owner');

    if (hasOwner) {
      res.status(403).json({
        error: 'Akun Owner sudah terdaftar. Sistem hanya mengizinkan satu akun Owner.',
      });
      return;
    }

    const username = sanitizeText(req.body?.username, 32);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = sanitizeText(req.body?.name, 64) || username;

    if (!validateUsername(username)) {
      res.status(400).json({ error: 'Username wajib 3-32 karakter (huruf, angka, titik, _ atau -).' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password minimal 6 karakter.' });
      return;
    }

    const usernameTaken = store.employees.some(
      (e) => e.username && e.username.toLowerCase() === username.toLowerCase()
    );
    if (usernameTaken) {
      res.status(409).json({ error: 'Username sudah digunakan.' });
      return;
    }

    const ownerAccount: StoredEmployee = {
      id: `emp-owner-${Date.now()}`,
      username,
      userRole: 'owner',
      accountStatus: 'active',
      hasAccount: true,
      name,
      role: 'Owner elcraft aksesoris',
      department: 'Pemilik Brand',
      email: `${username.toLowerCase()}@brosaccessories.id`,
      phone: '-',
      location: store.workLocation.locationName,
      avatarUrl: '/src/assets/images/avatar_female_lead_1792315360062.jpg',
      bio: 'Pemilik tunggal brand elcraft aksesoris — akses penuh pemantauan real-time, penetapan peran, dan persetujuan kinerja.',
      status: 'Aktif',
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    store.employees.unshift(ownerAccount);
    store.activities.unshift({
      id: `act-${Date.now()}`,
      user: ownerAccount.name,
      avatarUrl: ownerAccount.avatarUrl,
      action: 'Mengaktifkan akun tunggal Owner elcraft karyawan',
      target: `@${ownerAccount.username}`,
      timestamp: 'Baru saja',
      statusType: 'selesai',
    });
    saveStore(store);

    const token = createSessionToken({
      userId: ownerAccount.id,
      username: ownerAccount.username!,
      role: 'owner',
    });

    res.status(201).json({
      token,
      user: toAuthUser(ownerAccount),
    });
  });

  // Public self-registration disabled: Only employees registered by Owner/Admin can access
  app.post('/api/auth/register', (_req: Request, res: Response) => {
    res.status(403).json({
      error:
        'Pendaftaran mandiri dinonaktifkan. Hubungi Owner atau Admin Sistem untuk mendaftarkan akun karyawan Anda.',
    });
  });

  // Login (Username + Password for registered active Owner, Admin & Employees)
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const store = loadStore();
    const username = sanitizeText(req.body?.username, 32);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }

    const bucketKey = getLoginBucketKey(req, username);
    if (isLoginBlocked(bucketKey)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan login gagal. Silakan tunggu 15 menit lalu coba lagi.',
      });
      return;
    }

    const employee = store.employees.find(
      (e) => e.hasAccount && e.username && e.username.toLowerCase() === username.toLowerCase()
    );

    if (!employee || !employee.passwordHash || !verifyPassword(password, employee.passwordHash)) {
      recordLoginFailure(bucketKey);
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    loginFailBuckets.delete(bucketKey);

    if (employee.accountStatus === 'pending') {
      res.status(403).json({
        error: 'Akun Anda masih menunggu persetujuan oleh Owner / Admin Sistem.',
      });
      return;
    }
    if (employee.accountStatus === 'rejected') {
      res.status(403).json({ error: 'Akses akun Anda dinonaktifkan oleh Owner / Admin.' });
      return;
    }

    const token = createSessionToken({
      userId: employee.id,
      username: employee.username!,
      role: employee.userRole,
    });

    res.json({
      token,
      user: toAuthUser(employee),
    });
  });

  // Real-Time Server-Sent Events Stream
  app.get('/api/events/stream', (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).end();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const client = { res, userId: payload.userId, role: payload.role };
    sseClients.add(client);

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const pingInterval = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(pingInterval);
        sseClients.delete(client);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(pingInterval);
      sseClients.delete(client);
    });
  });

  // Protected Object Storage Media Delivery (Signed URL prevents unauthorized access)
  app.get('/api/media/:category/:filename', (req: Request, res: Response) => {
    const category = sanitizeText(req.params.category, 24);
    const filename = sanitizeText(req.params.filename, 128);
    const sig = typeof req.query.sig === 'string' ? req.query.sig.trim() : '';

    if (!isValidMediaCategory(category) || !sig || !verifyMediaSignature(category, filename, sig)) {
      res.status(403).json({ error: 'Tautan media tidak valid atau tidak berizin.' });
      return;
    }

    const filePath = resolveMediaFilePath(category, filename);
    if (!filePath) {
      res.status(404).json({ error: 'Berkas foto tidak ditemukan.' });
      return;
    }

    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(filePath);
  });

  // Role-Filtered Workspace State (Enforces RLS-equivalent projections at API layer)
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const role = req.authUser!.role;
    const userId = req.authUser!.userId;
    const isManager = role === 'owner' || role === 'admin';
    const isWarehouse = role === 'gudang';

    const visibleEmployees = store.employees.map((emp) => {
      const pub = toPublicEmployee(emp);
      if (isManager || emp.id === userId) return pub;
      // Non-managers see directory names/roles without pending/phone exposure
      return {
        ...pub,
        phone: '-',
      };
    });

    const visibleAttendance = isManager
      ? store.attendance
      : store.attendance.filter((a) => a.employeeId === userId);

    const visibleProduction =
      isManager || isWarehouse
        ? store.production
        : store.production.filter((p) => p.employeeId === userId);

    const isProductionStaff = role === 'produksi';
    const visibleTasks = isManager
      ? store.tasks
      : isProductionStaff
      ? store.tasks
          .filter((t) => t.assigneeId === userId || isProductionTaskRecord(t, store.employees))
          .map((t) => {
            if (t.assigneeId === userId) return t;
            // Peer production tasks are strictly read-only without private proof links/photos
            return {
              ...t,
              taskType: 'produksi' as const,
              assigneeRole: t.assigneeRole || ('produksi' as const),
              proofPhotoUrl: undefined,
              proofLink: undefined,
            };
          })
      : store.tasks.filter((t) => t.assigneeId === userId);

    const pushActiveEmployeeIds = Array.from(
      new Set((store.pushSubscriptions || []).map((s) => s.userId))
    );
    const currentEmp = store.employees.find((e) => e.id === userId);
    const selfNotificationsEnabled = currentEmp ? currentEmp.notificationsEnabled !== false : true;

    res.json({
      employees: visibleEmployees,
      workLocation: store.workLocation,
      attendance: visibleAttendance,
      products: store.products,
      production: visibleProduction,
      procurement: isManager || isWarehouse ? store.procurement || [] : [],
      materials: store.materials || [],
      stockMovements: isManager || isWarehouse ? (store.stockMovements || []).slice(0, 500) : [],
      stockMovementsTotal: isManager || isWarehouse ? (store.stockMovements || []).length : 0,
      violations: isManager
        ? store.violations || []
        : (store.violations || []).filter((v) => v.employeeId === userId),
      tasks: visibleTasks,
      activities: store.activities.slice(0, 60),
      driveSyncMeta: createDefaultDriveSyncMeta(store.driveSyncMeta),
      ...(isManager ? { storeMeta: store.storeMeta || { revision: 0, isFreshSeed: false } } : {}),
      reminderSettings: createDefaultReminderSettings(store.reminderSettings),
      pushActiveEmployeeIds,
      selfNotificationsEnabled,
    });
  });

  // Approve pending employee and assign fixed role (OWNER / ADMIN ONLY)
  app.post(
    '/api/employees/approve',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const employeeId = sanitizeText(req.body?.employeeId, 64);
      const decision = req.body?.decision === 'reject' ? 'rejected' : 'active';
      const assignedRole = req.body?.role as UserRole;

      const emp = store.employees.find((e) => e.id === employeeId);
      if (!emp) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }
      if (emp.userRole === 'owner') {
        res.status(403).json({ error: 'Akun Owner tidak dapat diubah melalui persetujuan.' });
        return;
      }

      if (decision === 'active') {
        if (!VALID_ROLES.includes(assignedRole) || assignedRole === 'owner') {
          res.status(400).json({
            error: 'Pilih peran valid: Tim Produksi, Tim Konten, Admin, atau Tim Gudang.',
          });
          return;
        }
        emp.userRole = assignedRole;
        emp.accountStatus = 'active';
        emp.role = getDefaultJobTitle(assignedRole);
        emp.department = getRoleDepartment(assignedRole);
        emp.status = 'Aktif';
      } else {
        emp.accountStatus = 'rejected';
        emp.status = 'Cuti';
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Admin',
        avatarUrl: actor?.avatarUrl || emp.avatarUrl,
        action:
          decision === 'active'
            ? `Menyetujui akun & menetapkan peran ${getRoleDepartment(emp.userRole)}`
            : 'Menolak pengajuan akun karyawan',
        target: emp.name,
        timestamp: 'Baru saja',
        statusType: decision === 'active' ? 'selesai' : 'terlambat',
      });

      saveStore(store);
      broadcastRealtimeUpdate('employee-approved');

      res.json({
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Update active employee role (OWNER / ADMIN ONLY)
  app.patch(
    '/api/employees/:id/role',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const targetId = sanitizeText(req.params.id, 64);
      const nextRole = req.body?.role as UserRole;

      if (!VALID_ROLES.includes(nextRole) || nextRole === 'owner') {
        res.status(400).json({
          error: 'Peran tidak valid. Akun Owner hanya boleh satu dan tidak dapat diduplikasi.',
        });
        return;
      }

      const target = store.employees.find((e) => e.id === targetId);
      if (!target) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }
      if (target.userRole === 'owner') {
        res.status(403).json({ error: 'Peran Owner tunggal tidak dapat diturunkan.' });
        return;
      }

      target.userRole = nextRole;
      target.department = getRoleDepartment(nextRole);
      if (target.role.startsWith('Menunggu') || target.role.includes('Admin') || target.role.includes('Tim')) {
        target.role = getDefaultJobTitle(nextRole);
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || target.avatarUrl,
        action: `Mengubah peran ke ${getRoleDepartment(nextRole)}`,
        target: target.name,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });

      saveStore(store);
      broadcastRealtimeUpdate('role-updated');

      res.json({
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Create/Input a Single Employee Manually (OWNER / ADMIN ONLY)
  app.post(
    '/api/employees',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const name = sanitizeText(req.body?.name, 64);
      const role = req.body?.userRole as UserRole;
      const jobTitle = sanitizeText(req.body?.jobTitle, 64);
      const department = sanitizeText(req.body?.department, 64) || getRoleDepartment(role);
      const phone = sanitizeText(req.body?.phone, 24) || '-';
      const email = sanitizeText(req.body?.email, 80);
      const location = sanitizeText(req.body?.location, 80) || store.workLocation.locationName;
      const address = sanitizeText(req.body?.address, 180);
      const tenure = sanitizeText(req.body?.tenure, 64);
      const performanceNote = sanitizeText(req.body?.performanceNote, 180);
      const bio = sanitizeText(req.body?.bio, 240);
      const status = req.body?.status === 'Cuti' ? 'Cuti' : 'Aktif';
      const notificationsEnabled =
        req.body?.notificationsEnabled !== undefined ? Boolean(req.body.notificationsEnabled) : true;
      const username = sanitizeText(req.body?.username, 32);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const savedAvatarUrl = req.body?.photoDataUrl
        ? savePhotoToObjectStorage(req.body.photoDataUrl, 'avatars')
        : null;

      if (!name) {
        res.status(400).json({ error: 'Nama lengkap karyawan wajib diisi.' });
        return;
      }
      if (!VALID_ROLES.includes(role) || role === 'owner') {
        res.status(400).json({
          error: 'Pilih peran valid: Tim Produksi, Tim Konten, Admin, atau Tim Gudang.',
        });
        return;
      }

      let hasAccount = false;
      let passwordHash: string | undefined;
      if (username || password) {
        if (!validateUsername(username)) {
          res.status(400).json({ error: 'Username wajib 3-32 karakter (huruf, angka, titik, _ atau -).' });
          return;
        }
        if (password.length < 6 || password.length > 128) {
          res.status(400).json({ error: 'Password login minimal 6 karakter.' });
          return;
        }
        const usernameTaken = store.employees.some(
          (e) => e.username && e.username.toLowerCase() === username.toLowerCase()
        );
        if (usernameTaken) {
          res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' });
          return;
        }
        hasAccount = true;
        passwordHash = hashPassword(password);
      }

      const newEmployee: StoredEmployee = {
        id: `emp-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        ...(hasAccount && username ? { username } : {}),
        userRole: role,
        accountStatus: 'active',
        hasAccount,
        name,
        role: jobTitle || getDefaultJobTitle(role),
        department,
        email: email || `${(username || name).toLowerCase().replace(/\s+/g, '.')}@brosaccessories.id`,
        phone,
        location,
        ...(address ? { address } : {}),
        ...(tenure ? { tenure } : {}),
        ...(performanceNote ? { performanceNote } : {}),
        avatarUrl: savedAvatarUrl || '/src/assets/images/avatar_female_designer_1792315377800.jpg',
        bio: bio || `Karyawan elcraft aksesoris (${department})`,
        status,
        notificationsEnabled,
        createdAt: new Date().toISOString(),
        ...(passwordHash ? { passwordHash } : {}),
      };

      store.employees.push(newEmployee);
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || newEmployee.avatarUrl,
        action: `Menambahkan data karyawan (${getRoleDepartment(role)})`,
        target: newEmployee.name,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });

      saveStore(store);
      broadcastRealtimeUpdate('employee-created');

      res.status(201).json({
        employee: toPublicEmployee(newEmployee),
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Edit Existing Employee Data (OWNER / ADMIN ONLY)
  app.put(
    '/api/employees/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const targetId = sanitizeText(req.params.id, 64);
      const target = store.employees.find((e) => e.id === targetId);
      if (!target) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }

      const name = sanitizeText(req.body?.name, 64);
      if (!name) {
        res.status(400).json({ error: 'Nama lengkap karyawan wajib diisi.' });
        return;
      }

      const requestedRole = req.body?.userRole as UserRole | undefined;
      if (requestedRole && target.userRole !== 'owner') {
        if (!VALID_ROLES.includes(requestedRole) || requestedRole === 'owner') {
          res.status(400).json({ error: 'Peran tidak valid dan tidak boleh menduplikasi Owner.' });
          return;
        }
        target.userRole = requestedRole;
        target.department = getRoleDepartment(requestedRole);
      }

      const username = sanitizeText(req.body?.username, 32);
      const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

      if (username && username.toLowerCase() !== (target.username || '').toLowerCase()) {
        if (!validateUsername(username)) {
          res.status(400).json({ error: 'Username wajib 3-32 karakter (huruf, angka, titik, _ atau -).' });
          return;
        }
        const conflict = store.employees.some(
          (e) => e.id !== target.id && e.username && e.username.toLowerCase() === username.toLowerCase()
        );
        if (conflict) {
          res.status(409).json({ error: 'Username sudah dipakai oleh akun lain.' });
          return;
        }
        target.username = username;
      }

      if (newPassword.length > 0) {
        if (newPassword.length < 6 || newPassword.length > 128) {
          res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
          return;
        }
        if (!target.username) {
          res.status(400).json({ error: 'Isi username terlebih dahulu sebelum mengatur password login.' });
          return;
        }
        target.passwordHash = hashPassword(newPassword);
        target.hasAccount = true;
      } else if (username && !target.passwordHash) {
        res.status(400).json({ error: 'Masukkan password minimal 6 karakter untuk mengaktifkan login.' });
        return;
      } else if (!username && target.userRole !== 'owner' && req.body?.username === '') {
        target.hasAccount = false;
        delete target.passwordHash;
        delete target.username;
      }

      const jobTitle = sanitizeText(req.body?.jobTitle, 64);
      const department = sanitizeText(req.body?.department, 64);
      const phone = sanitizeText(req.body?.phone, 24);
      const email = sanitizeText(req.body?.email, 80);
      const location = sanitizeText(req.body?.location, 80);
      const address = sanitizeText(req.body?.address, 180);
      const tenure = sanitizeText(req.body?.tenure, 64);
      const performanceNote = sanitizeText(req.body?.performanceNote, 180);
      const bio = sanitizeText(req.body?.bio, 240);
      const status = req.body?.status === 'Cuti' ? 'Cuti' : 'Aktif';
      const savedAvatarUrl = req.body?.photoDataUrl
        ? savePhotoToObjectStorage(req.body.photoDataUrl, 'avatars')
        : null;

      target.name = name;
      if (jobTitle) target.role = jobTitle;
      if (department) target.department = department;
      if (phone) target.phone = phone;
      if (email) target.email = email;
      if (location) target.location = location;
      if (req.body?.address !== undefined) target.address = address;
      if (req.body?.tenure !== undefined) target.tenure = tenure;
      if (req.body?.performanceNote !== undefined) target.performanceNote = performanceNote;
      if (savedAvatarUrl) target.avatarUrl = savedAvatarUrl;
      if (bio) target.bio = bio;
      target.status = status;
      if (req.body?.notificationsEnabled !== undefined) {
        target.notificationsEnabled = Boolean(req.body.notificationsEnabled);
      }
      if (target.accountStatus === 'pending') {
        target.accountStatus = 'active';
      }

      // Sync assignee name and avatar on tasks if employee updated
      for (const t of store.tasks) {
        if (t.assigneeId === target.id) {
          t.assigneeName = target.name;
          t.assigneeAvatar = target.avatarUrl;
        }
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || target.avatarUrl,
        action: 'Memperbarui data profil karyawan',
        target: target.name,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });

      saveStore(store);
      broadcastRealtimeUpdate('employee-updated');

      res.json({
        employee: toPublicEmployee(target),
        employees: store.employees.map(toPublicEmployee),
        tasks: store.tasks,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Toggle Per-Employee Notification Opt-In / Opt-Out (OWNER / ADMIN ONLY)
  app.patch(
    '/api/employees/notifications/bulk',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const enabled = Boolean(req.body?.enabled);
      const scope = req.body?.scope === 'staff' ? 'staff' : 'all';

      let updatedCount = 0;
      for (const emp of store.employees) {
        if (emp.accountStatus !== 'active') continue;
        if (scope === 'staff' && (emp.userRole === 'owner' || emp.userRole === 'admin')) {
          continue;
        }
        emp.notificationsEnabled = enabled;
        updatedCount += 1;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
        action: enabled
          ? `Mengaktifkan notifikasi HP untuk ${updatedCount} karyawan`
          : `Menonaktifkan notifikasi HP untuk ${updatedCount} staf`,
        target: 'Pengaturan Penerima Notifikasi',
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });

      saveStore(store);
      broadcastRealtimeUpdate('employee-notifications-updated');

      res.json({
        ok: true,
        updatedCount,
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  app.patch(
    '/api/employees/:id/notifications',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const targetId = sanitizeText(req.params.id, 64);
      const target = store.employees.find((e) => e.id === targetId);
      if (!target) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }

      const enabled = Boolean(req.body?.notificationsEnabled);
      target.notificationsEnabled = enabled;

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || target.avatarUrl,
        action: enabled
          ? 'Mengaktifkan notifikasi HP karyawan'
          : 'Menonaktifkan notifikasi HP karyawan',
        target: target.name,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });

      saveStore(store);
      broadcastRealtimeUpdate('employee-notifications-updated');

      res.json({
        ok: true,
        employee: toPublicEmployee(target),
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Delete Employee (OWNER / ADMIN ONLY)
  app.delete(
    '/api/employees/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const targetId = sanitizeText(req.params.id, 64);
      const idx = store.employees.findIndex((e) => e.id === targetId);
      if (idx === -1) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }
      const target = store.employees[idx];
      if (target.userRole === 'owner') {
        res.status(403).json({ error: 'Akun Owner tidak dapat dihapus.' });
        return;
      }
      if (target.id === req.authUser!.userId) {
        res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' });
        return;
      }

      store.employees.splice(idx, 1);
      store.violations = (store.violations || []).filter((v) => v.employeeId !== targetId);
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || target.avatarUrl,
        action: 'Menghapus data karyawan',
        target: target.name,
        timestamp: 'Baru saja',
        statusType: 'terlambat',
      });

      saveStore(store);
      broadcastRealtimeUpdate('employee-deleted');

      res.json({
        removedId: targetId,
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Import employees from Excel (OWNER / ADMIN ONLY)
  app.post(
    '/api/employees/import',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rows = Array.isArray(req.body?.employees) ? req.body.employees.slice(0, 500) : [];
      if (rows.length === 0) {
        res.status(400).json({ error: 'Daftar karyawan yang diimpor kosong.' });
        return;
      }

      let importedCount = 0;
      let rowIdx = 0;
      for (const raw of rows) {
        rowIdx += 1;
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const name = sanitizeText(r.name, 64);
        if (!name) continue;

        const roleRaw = String(r.userRole ?? '').toLowerCase();
        const role: UserRole =
          roleRaw.includes('admin')
            ? 'admin'
            : roleRaw.includes('konten')
            ? 'konten'
            : roleRaw.includes('gudang')
            ? 'gudang'
            : 'produksi';

        const customDept = sanitizeText(r.department, 64);
        const department = customDept || getRoleDepartment(role);

        const existing = store.employees.find(
          (e) => e.name.toLowerCase() === name.toLowerCase()
        );
        if (existing) {
          existing.phone = sanitizeText(r.phone, 24) || existing.phone;
          existing.location = sanitizeText(r.location, 48) || existing.location;
          if (sanitizeText(r.jobTitle, 64)) existing.role = sanitizeText(r.jobTitle, 64);
          if (customDept) existing.department = customDept;
          if (existing.userRole !== 'owner') {
            existing.userRole = role;
            if (!customDept) existing.department = getRoleDepartment(role);
          }
          importedCount += 1;
          continue;
        }

        store.employees.push({
          id: `emp-imp-${Date.now()}-${rowIdx}-${Math.floor(Math.random() * 10000)}`,
          userRole: role,
          accountStatus: 'active',
          hasAccount: false,
          name,
          role: sanitizeText(r.jobTitle, 64) || getDefaultJobTitle(role),
          department,
          email: sanitizeText(r.email, 80) || `${name.toLowerCase().replace(/\s+/g, '.')}@brosaccessories.id`,
          phone: sanitizeText(r.phone, 24) || '-',
          location: sanitizeText(r.location, 48) || store.workLocation.locationName,
          avatarUrl: '/src/assets/images/avatar_female_designer_1792315377800.jpg',
          bio: `Karyawan elcraft aksesoris (${department})`,
          status: 'Aktif',
          createdAt: new Date().toISOString(),
        });
        importedCount += 1;
      }

      if (importedCount === 0) {
        res.status(400).json({ error: 'Tidak ada baris karyawan yang valid untuk diimpor.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Admin',
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
        action: `Mengimpor ${importedCount} data karyawan dari Excel`,
        target: 'Master Karyawan',
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('employees-imported');

      res.json({
        importedCount,
        employees: store.employees.map(toPublicEmployee),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Update GPS Work Location & Geofence (OWNER / ADMIN ONLY)
  app.put(
    '/api/settings/work-location',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const locationName = sanitizeText(req.body?.locationName, 80) || store.workLocation.locationName;
      const latitude = Number(req.body?.latitude);
      const longitude = Number(req.body?.longitude);
      const radiusMeters = Math.max(20, Math.min(10000, Math.round(Number(req.body?.radiusMeters) || 150)));
      const enforceRadius = Boolean(req.body?.enforceRadius);

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        res.status(400).json({ error: 'Koordinat lokasi kerja (latitude & longitude) tidak valid.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.workLocation = {
        locationName,
        latitude,
        longitude,
        radiusMeters,
        enforceRadius,
        updatedBy: actor?.name || 'Admin',
        updatedAt: new Date().toISOString(),
      };

      saveStore(store);
      broadcastRealtimeUpdate('geofence-updated');

      res.json({ workLocation: store.workLocation });
    }
  );

  // Record Attendance (Live Real-Time Camera Only — No GPS & No Gallery Upload)
  app.post('/api/attendance', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const requestedEmpId = sanitizeText(req.body?.employeeId, 64);
    const targetEmpId =
      (req.authUser!.role === 'owner' || req.authUser!.role === 'admin') && requestedEmpId
        ? requestedEmpId
        : req.authUser!.userId;
    const emp = store.employees.find((e) => e.id === targetEmpId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }

    const type: AttendanceType = req.body?.type === 'pulang' ? 'pulang' : 'masuk';
    const source = req.body?.source === 'offline-sync' ? 'offline-sync' : 'live';
    const captureMethod = req.body?.captureMethod;
    const capturedAtRaw = typeof req.body?.capturedAt === 'string' ? req.body.capturedAt : '';

    if (captureMethod !== 'live-camera') {
      res.status(400).json({
        error: 'Absensi hanya menerima foto langsung dari kamera real-time (bukan dari galeri HP).',
      });
      return;
    }

    const parsedDate =
      capturedAtRaw && !Number.isNaN(Date.parse(capturedAtRaw)) ? new Date(capturedAtRaw) : null;
    if (!parsedDate) {
      res.status(400).json({
        error: 'Waktu pengambilan foto kamera real-time tidak valid.',
      });
      return;
    }

    if (source === 'live' && Math.abs(Date.now() - parsedDate.getTime()) > 5 * 60 * 1000) {
      res.status(400).json({
        error: 'Foto absensi kedaluwarsa. Ambil foto baru secara langsung dari kamera.',
      });
      return;
    }

    const savedPhotoUrl = savePhotoToObjectStorage(req.body?.photoDataUrl, 'attendance');
    if (!savedPhotoUrl) {
      res.status(400).json({
        error: 'Foto selfie langsung dari kamera wajib diambil (format JPEG/PNG maksimal 1.2 MB).',
      });
      return;
    }

    const yyyy = parsedDate.getFullYear();
    const mm = String(parsedDate.getMonth() + 1).padStart(2, '0');
    const dd = String(parsedDate.getDate()).padStart(2, '0');

    const record: AttendanceRecord = {
      id: `att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      employeeRole: emp.userRole,
      type,
      timestamp: parsedDate.toISOString(),
      date: `${yyyy}-${mm}-${dd}`,
      withinRadius: true,
      photoUrl: savedPhotoUrl,
      captureMethod: 'live-camera',
      source,
    };

    store.attendance.unshift(record);
    // Keep latest selfie as employee avatar preview if default placeholder
    if (emp.avatarUrl.startsWith('/src/assets/')) {
      emp.avatarUrl = savedPhotoUrl;
    }

    store.activities.unshift({
      id: `act-${Date.now()}`,
      user: emp.name,
      avatarUrl: savedPhotoUrl,
      action: `Absen ${type === 'masuk' ? 'Masuk' : 'Pulang'} (${
        source === 'offline-sync' ? 'Kamera Real-Time · Sinkron Offline' : 'Kamera Real-Time'
      })`,
      target: 'Terverifikasi Kamera Langsung',
      timestamp: 'Baru saja',
      statusType: 'selesai',
    });

    saveStore(store);
    broadcastRealtimeUpdate('attendance-recorded');

    res.status(201).json({
      record,
      activities: store.activities.slice(0, 60),
    });
  });

  // Master Products CRUD & Excel Import (OWNER / ADMIN / KEPALA GUDANG ONLY)
  app.post(
    '/api/products',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const name = sanitizeText(req.body?.name, 100);
      const sku = sanitizeText(req.body?.sku, 32) || `PRD-${100 + store.products.length + 1}`;
      const category = VALID_CATEGORIES.includes(req.body?.category)
        ? (req.body.category as ProductCategory)
        : normalizeCategory(req.body?.category);
      const jasaPerPcs = Math.max(0, Math.round(Number(req.body?.jasaPerPcs) || 0));
      const nilaiJualPerPcs = Math.max(0, Math.round(Number(req.body?.nilaiJualPerPcs) || 0));
      const hargaCoret = Math.max(0, Math.round(Number(req.body?.hargaCoret) || 0));
      const hargaFinalShopee = Math.max(0, Math.round(Number(req.body?.hargaFinalShopee) || 0));

      if (!name) {
        res.status(400).json({ error: 'Nama produk wajib diisi.' });
        return;
      }

      const rawBeads = Array.isArray(req.body?.beads) ? req.body.beads.slice(0, 40) : [];
      const beads: BeadIngredient[] = rawBeads
        .map((b: unknown, idx: number) => {
          const item = b as Record<string, unknown>;
          const beadName = sanitizeText(item?.beadName, 80);
          if (!beadName) return null;
          const unitRaw = String(item?.unit ?? 'butir').toLowerCase();
          const unit: BeadIngredient['unit'] =
            unitRaw === 'gram' || unitRaw === 'pcs' || unitRaw === 'cm' ? unitRaw : 'butir';
          return {
            id: `bead-${Date.now()}-${idx}`,
            beadName,
            unit,
            qtyPerPcs: Math.max(0.1, Number(item?.qtyPerPcs) || 1),
            pricePerBead: Math.max(0, Math.round(Number(item?.pricePerBead) || 0)),
          };
        })
        .filter((b: BeadIngredient | null): b is BeadIngredient => b !== null);

      const savedPhotoUrl = req.body?.photoDataUrl
        ? savePhotoToObjectStorage(req.body.photoDataUrl, 'products')
        : null;
      if (req.body?.photoDataUrl && !savedPhotoUrl) {
        res.status(400).json({ error: 'Format atau ukuran foto produk tidak valid (maks 1,2 MB).' });
        return;
      }

      const newProduct: ProductMaster = {
        id: `prd-${Date.now()}`,
        sku,
        name,
        category,
        jasaPerPcs,
        nilaiJualPerPcs,
        hargaCoret,
        hargaFinalShopee,
        biayaBahanPerPcs: computeBeadCostPerPcs(beads),
        ...(savedPhotoUrl ? { photoUrl: savedPhotoUrl } : {}),
        beads,
        updatedAt: new Date().toISOString(),
      };

      store.products.unshift(newProduct);
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Gudang/Admin',
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: 'Menambahkan produk master baru',
        target: `${newProduct.name} (${newProduct.category})`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('product-updated');

      res.status(201).json({ product: newProduct, products: store.products });
    }
  );

  app.put(
    '/api/products/:id',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const productId = sanitizeText(req.params.id, 64);
      const idx = store.products.findIndex((p) => p.id === productId);
      if (idx === -1) {
        res.status(404).json({ error: 'Produk tidak ditemukan.' });
        return;
      }

      const existing = store.products[idx];
      const name = sanitizeText(req.body?.name, 100) || existing.name;
      const sku = sanitizeText(req.body?.sku, 32) || existing.sku;
      const category = VALID_CATEGORIES.includes(req.body?.category)
        ? (req.body.category as ProductCategory)
        : existing.category;
      const jasaPerPcs =
        req.body?.jasaPerPcs !== undefined
          ? Math.max(0, Math.round(Number(req.body.jasaPerPcs) || 0))
          : existing.jasaPerPcs;
      const nilaiJualPerPcs =
        req.body?.nilaiJualPerPcs !== undefined
          ? Math.max(0, Math.round(Number(req.body.nilaiJualPerPcs) || 0))
          : existing.nilaiJualPerPcs;
      const hargaCoret =
        req.body?.hargaCoret !== undefined
          ? Math.max(0, Math.round(Number(req.body.hargaCoret) || 0))
          : existing.hargaCoret ?? 0;
      const hargaFinalShopee =
        req.body?.hargaFinalShopee !== undefined
          ? Math.max(0, Math.round(Number(req.body.hargaFinalShopee) || 0))
          : existing.hargaFinalShopee ?? 0;

      const beads: BeadIngredient[] = Array.isArray(req.body?.beads)
        ? req.body.beads
            .slice(0, 40)
            .map((b: unknown, i: number) => {
              const item = b as Record<string, unknown>;
              const beadName = sanitizeText(item?.beadName, 80);
              if (!beadName) return null;
              const unitRaw = String(item?.unit ?? 'butir').toLowerCase();
              const unit: BeadIngredient['unit'] =
                unitRaw === 'gram' || unitRaw === 'pcs' || unitRaw === 'cm' ? unitRaw : 'butir';
              return {
                id: sanitizeText(item?.id, 48) || `bead-${Date.now()}-${i}`,
                beadName,
                unit,
                qtyPerPcs: Math.max(0.1, Number(item?.qtyPerPcs) || 1),
                pricePerBead: Math.max(0, Math.round(Number(item?.pricePerBead) || 0)),
              };
            })
            .filter((b: BeadIngredient | null): b is BeadIngredient => b !== null)
        : existing.beads;

      const savedPhotoUrl = req.body?.photoDataUrl
        ? savePhotoToObjectStorage(req.body.photoDataUrl, 'products')
        : null;
      if (req.body?.photoDataUrl && !savedPhotoUrl) {
        res.status(400).json({ error: 'Format atau ukuran foto produk tidak valid (maks 1,2 MB).' });
        return;
      }
      const nextPhotoUrl = savedPhotoUrl
        ? savedPhotoUrl
        : req.body?.removePhoto === true
        ? undefined
        : existing.photoUrl;

      const updated: ProductMaster = {
        ...existing,
        sku,
        name,
        category,
        jasaPerPcs,
        nilaiJualPerPcs,
        hargaCoret,
        hargaFinalShopee,
        beads,
        biayaBahanPerPcs: computeBeadCostPerPcs(beads),
        photoUrl: nextPhotoUrl,
        updatedAt: new Date().toISOString(),
      };
      if (!nextPhotoUrl) {
        delete updated.photoUrl;
      }

      store.products[idx] = updated;
      saveStore(store);
      broadcastRealtimeUpdate('product-updated');

      res.json({ product: updated, products: store.products });
    }
  );

  app.delete(
    '/api/products/:id',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const productId = sanitizeText(req.params.id, 64);
      const idx = store.products.findIndex((p) => p.id === productId);
      if (idx === -1) {
        res.status(404).json({ error: 'Produk tidak ditemukan.' });
        return;
      }

      const [removed] = store.products.splice(idx, 1);
      saveStore(store);
      broadcastRealtimeUpdate('product-deleted');

      res.json({ removed, products: store.products });
    }
  );

  // Bulk update master products (OWNER / ADMIN / GUDANG)
  app.post(
    '/api/products/bulk-update',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 500) : [];
      const idSet = new Set<string>(
        rawIds.map((x: unknown) => sanitizeText(String(x ?? ''), 64)).filter(Boolean)
      );
      if (idSet.size === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 produk untuk diedit.' });
        return;
      }
      const patch = (req.body?.patch && typeof req.body.patch === 'object'
        ? req.body.patch
        : {}) as Record<string, unknown>;
      const hasCategory = patch.category !== undefined && VALID_CATEGORIES.includes(patch.category as ProductCategory);
      const hasJasa = patch.jasaPerPcs !== undefined && Number.isFinite(Number(patch.jasaPerPcs));
      const hasNilai = patch.nilaiJualPerPcs !== undefined && Number.isFinite(Number(patch.nilaiJualPerPcs));
      const hasCoret = patch.hargaCoret !== undefined && Number.isFinite(Number(patch.hargaCoret));
      const hasShopee = patch.hargaFinalShopee !== undefined && Number.isFinite(Number(patch.hargaFinalShopee));

      if (!hasCategory && !hasJasa && !hasNilai && !hasCoret && !hasShopee) {
        res.status(400).json({ error: 'Pilih minimal 1 kolom perubahan.' });
        return;
      }

      const nowIso = new Date().toISOString();
      let updatedCount = 0;
      store.products = store.products.map((p) => {
        if (!idSet.has(p.id)) return p;
        updatedCount += 1;
        return {
          ...p,
          ...(hasCategory ? { category: patch.category as ProductCategory } : {}),
          ...(hasJasa ? { jasaPerPcs: Math.max(0, Math.round(Number(patch.jasaPerPcs))) } : {}),
          ...(hasNilai ? { nilaiJualPerPcs: Math.max(0, Math.round(Number(patch.nilaiJualPerPcs))) } : {}),
          ...(hasCoret ? { hargaCoret: Math.max(0, Math.round(Number(patch.hargaCoret))) } : {}),
          ...(hasShopee ? { hargaFinalShopee: Math.max(0, Math.round(Number(patch.hargaFinalShopee))) } : {}),
          updatedAt: nowIso,
        };
      });

      if (updatedCount === 0) {
        res.status(404).json({ error: 'Produk yang dipilih tidak ditemukan.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || req.authUser!.username,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: `Edit massal ${updatedCount} produk`,
        target: `${updatedCount} produk diperbarui`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('product-updated');

      res.json({
        updatedCount,
        products: store.products,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Bulk delete master products (OWNER / ADMIN / GUDANG)
  app.post(
    '/api/products/bulk-delete',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 500) : [];
      const idSet = new Set<string>(
        rawIds.map((x: unknown) => sanitizeText(String(x ?? ''), 64)).filter(Boolean)
      );
      if (idSet.size === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 produk untuk dihapus.' });
        return;
      }

      const beforeLen = store.products.length;
      store.products = store.products.filter((p) => !idSet.has(p.id));
      const deletedCount = beforeLen - store.products.length;
      if (deletedCount === 0) {
        res.status(404).json({ error: 'Produk yang dipilih tidak ditemukan.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || req.authUser!.username,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: `Menghapus massal ${deletedCount} produk`,
        target: `${deletedCount} produk master dihapus`,
        timestamp: 'Baru saja',
        statusType: 'terlambat',
      });
      saveStore(store);
      broadcastRealtimeUpdate('product-deleted');

      res.json({
        deletedCount,
        products: store.products,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Import Master Products from Excel (OWNER / ADMIN / GUDANG ONLY)
  app.post(
    '/api/products/import',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rows = Array.isArray(req.body?.products) ? req.body.products.slice(0, 300) : [];
      if (rows.length === 0) {
        res.status(400).json({ error: 'Tidak ada data produk untuk diimpor.' });
        return;
      }

      let upserted = 0;
      for (const raw of rows) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const name = sanitizeText(r.name, 100);
        if (!name) continue;

        const providedSku = sanitizeText(r.sku, 32);
        const sku = providedSku || `PRD-${100 + store.products.length + upserted + 1}`;
        const category = r.category ? normalizeCategory(r.category) : normalizeCategory(name);
        const jasaPerPcs = Math.max(0, Math.round(Number(r.jasaPerPcs) || 0));
        const nilaiJualPerPcs = Math.max(0, Math.round(Number(r.nilaiJualPerPcs) || 0));
        const hargaCoret = Math.max(0, Math.round(Number(r.hargaCoret) || 0));
        const hargaFinalShopee = Math.max(0, Math.round(Number(r.hargaFinalShopee) || 0));

        const rawBeads = Array.isArray(r.beads) ? r.beads.slice(0, 30) : [];
        const beads: BeadIngredient[] = rawBeads
          .map((b: unknown, idx: number) => {
            const item = b as Record<string, unknown>;
            const beadName = sanitizeText(item?.beadName, 80);
            if (!beadName) return null;
            const unitRaw = String(item?.unit ?? 'butir').toLowerCase();
            const unit: BeadIngredient['unit'] =
              unitRaw === 'gram' || unitRaw === 'pcs' || unitRaw === 'cm' ? unitRaw : 'butir';
            return {
              id: `bead-imp-${Date.now()}-${idx}`,
              beadName,
              unit,
              qtyPerPcs: Math.max(0.1, Number(item?.qtyPerPcs) || 1),
              pricePerBead: Math.max(0, Math.round(Number(item?.pricePerBead) || 0)),
            };
          })
          .filter((b: BeadIngredient | null): b is BeadIngredient => b !== null);

        const existing = store.products.find(
          (p) =>
            (providedSku && p.sku.toLowerCase() === providedSku.toLowerCase()) ||
            p.name.toLowerCase() === name.toLowerCase()
        );

        if (existing) {
          existing.name = name;
          if (r.category) existing.category = category;
          existing.jasaPerPcs = jasaPerPcs;
          existing.nilaiJualPerPcs = nilaiJualPerPcs;
          existing.hargaCoret = hargaCoret;
          existing.hargaFinalShopee = hargaFinalShopee;
          if (beads.length > 0) {
            existing.beads = beads;
            existing.biayaBahanPerPcs = computeBeadCostPerPcs(beads);
          }
          existing.updatedAt = new Date().toISOString();
        } else {
          store.products.unshift({
            id: `prd-${Date.now()}-${upserted}`,
            sku,
            name,
            category,
            jasaPerPcs,
            nilaiJualPerPcs,
            hargaCoret,
            hargaFinalShopee,
            beads,
            biayaBahanPerPcs: computeBeadCostPerPcs(beads),
            updatedAt: new Date().toISOString(),
          });
        }
        upserted += 1;
      }

      saveStore(store);
      broadcastRealtimeUpdate('products-imported');

      res.json({ importedCount: upserted, products: store.products });
    }
  );

  const MANUAL_PRODUCTION_DISABLED_MSG =
    'Input hasil produksi harian secara manual telah dinonaktifkan untuk semua akun. Buat tugas produksi di tab Tugas, tunggu karyawan mencentang selesai, lalu klik ACC agar hasil produksi tercatat otomatis.';

  app.post('/api/production', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.status(403).json({ error: MANUAL_PRODUCTION_DISABLED_MSG });
  });

  app.post('/api/production/bulk', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.status(403).json({ error: MANUAL_PRODUCTION_DISABLED_MSG });
  });

  app.post(
    '/api/ai/classify-production',
    requireAuth,
    (_req: AuthenticatedRequest, res: Response) => {
      res.status(403).json({ error: MANUAL_PRODUCTION_DISABLED_MSG });
    }
  );

  const sortMaterialItems = (items: MaterialStockItem[]) =>
    [...items].sort((a, b) => {
      const byName = (a.name || '').localeCompare(b.name || '', 'id', { sensitivity: 'base' });
      if (byName !== 0) return byName;
      return (a.variant || '').localeCompare(b.variant || '', 'id', { sensitivity: 'base' });
    });

  const generateServerMaterialBarcode = (usedLower: Set<string>): string => {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    for (let i = 0; i < 40; i += 1) {
      const rand = String(Math.floor(100000 + Math.random() * 900000));
      const candidate = `MNK-${yy}${mm}${dd}-${rand}`;
      if (!usedLower.has(candidate.toLowerCase())) {
        usedLower.add(candidate.toLowerCase());
        return candidate;
      }
    }
    const fallback = `MNK-${Date.now().toString(36).toUpperCase()}-${usedLower.size}`;
    usedLower.add(fallback.toLowerCase());
    return fallback;
  };

  // Manual Procurement & Approval Workflow (KEPALA GUDANG mengajukan -> OWNER/ADMIN ACC -> Pengiriman Barang -> Pengingat Tiba -> ACC Kedatangan -> Stok Gudang)
  const VALID_PROCUREMENT_CHANNELS: ProcurementChannel[] = ['toko_offline', 'whatsapp', 'online'];
  const sortProcurementRecords = (records: ProcurementRecord[]) =>
    [...records].sort((a, b) => {
      const dateDiff = (b.date || '').localeCompare(a.date || '');
      if (dateDiff !== 0) return dateDiff;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  const parseOptionalIsoDate = (raw: unknown): string | undefined => {
    const s = sanitizeText(raw, 20);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
  };

  const getJakartaDateStr = (now: Date = new Date()): string => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // fallback to UTC date
    }
    return now.toISOString().slice(0, 10);
  };

  const resolveServerDeliveryStatus = (
    rec: ProcurementRecord
  ): 'in_transit' | 'received' | null => {
    const st = rec.status || 'approved';
    if (st !== 'approved') return null;
    if (rec.deliveryStatus === 'in_transit' || rec.deliveryStatus === 'received') {
      return rec.deliveryStatus;
    }
    return rec.recordedToStock ? 'received' : 'in_transit';
  };

  const recordStockMovement = (
    store: WorkspaceStoreData,
    entry: Omit<StockMovementRecord, 'id' | 'createdAt' | 'delta'> & {
      createdAt?: string;
      delta?: number;
    }
  ): StockMovementRecord => {
    const qtyBefore = Math.round((Number(entry.qtyBefore) || 0) * 100) / 100;
    const qtyAfter = Math.round((Number(entry.qtyAfter) || 0) * 100) / 100;
    const delta =
      entry.delta !== undefined
        ? Math.round(Number(entry.delta) * 100) / 100
        : Math.round((qtyAfter - qtyBefore) * 100) / 100;
    const createdAt = entry.createdAt || new Date().toISOString();
    const record: StockMovementRecord = {
      id: `sm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      materialId: sanitizeText(entry.materialId, 128) || 'unknown',
      materialName: sanitizeText(entry.materialName, 240) || 'Bahan',
      barcode: sanitizeText(entry.barcode, 120) || '',
      type: entry.type,
      qtyBefore,
      delta,
      qtyAfter,
      unit: sanitizeText(entry.unit, 60) || 'pcs',
      reason: sanitizeText(entry.reason, 400) || '-',
      ...(entry.referenceId ? { referenceId: sanitizeText(entry.referenceId, 128) } : {}),
      actorId: sanitizeText(entry.actorId, 128) || 'system',
      actorName: sanitizeText(entry.actorName, 160) || 'Sistem',
      actorRole: entry.actorRole,
      createdAt,
    };
    const prev = Array.isArray(store.stockMovements) ? store.stockMovements : [];
    // Append-only ledger kept newest-first (capped at 5000 local entries)
    store.stockMovements = [record, ...prev].slice(0, 5000);
    return record;
  };

  const parseOptionalConversionFactor = (raw: unknown): number | undefined => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    const clamped = Math.min(1_000_000, num);
    return Math.round(clamped * 10000) / 10000;
  };

  const resolveServerUnitConversion = (
    orderQty: number,
    orderUnit: string,
    targetMat: MaterialStockItem | undefined,
    explicitFactor?: number
  ): { addedQty: number; usedFactor: number; targetUnit: string } => {
    const targetUnit = (targetMat?.unit || orderUnit || 'pcs').trim();
    const ordNorm = (orderUnit || '').trim().toLowerCase();
    const tgtNorm = targetUnit.toLowerCase();
    const sameUnit = !ordNorm || ordNorm === tgtNorm;

    let factor = 1;
    if (explicitFactor && explicitFactor > 0) {
      factor = sameUnit && explicitFactor === 1 ? 1 : explicitFactor;
    } else if (!sameUnit && targetMat) {
      const matFactor = parseOptionalConversionFactor(targetMat.conversionFactor);
      const matPurchaseNorm = (targetMat.purchaseUnit || '').trim().toLowerCase();
      if (matFactor && matFactor > 0 && (!matPurchaseNorm || matPurchaseNorm === ordNorm)) {
        factor = matFactor;
      } else {
        const pair = `${ordNorm}->${tgtNorm}`;
        const presetMap: Record<string, number> = {
          'gross->pcs': 144,
          'gros->pcs': 144,
          'gross->butir': 144,
          'lusin->pcs': 12,
          'lusin->butir': 12,
          'kodi->pcs': 20,
          'rim->lembar': 500,
          'kg->gram': 1000,
          'kg->g': 1000,
          'kg->gr': 1000,
          'ons->gram': 100,
          'meter->cm': 100,
          'm->cm': 100,
          'liter->ml': 1000,
          'l->ml': 1000,
        };
        factor = presetMap[pair] || 1;
      }
    }

    const addedQty = Math.round(orderQty * factor * 10000) / 10000;
    return { addedQty, usedFactor: factor, targetUnit };
  };

  const applyProcurementToWarehouseStock = (
    store: WorkspaceStoreData,
    record: ProcurementRecord,
    qtyToAdd: number,
    actor: { id: string; name: string; role: UserRole },
    nowIso: string,
    reason?: string,
    overrideConversionFactor?: number
  ): {
    stockAction: 'updated' | 'created';
    linkedMaterialId: string;
    addedStockQty: number;
    usedConversionFactor: number;
    targetStockUnit: string;
  } => {
    const materialsList = store.materials || [];
    const normalizedItem = record.itemName.trim().toLowerCase();
    let targetMat = record.materialId
      ? materialsList.find((m) => m.id === record.materialId)
      : undefined;
    if (!targetMat) {
      targetMat = materialsList.find((m) => {
        const base = (m.name || '').trim().toLowerCase();
        if (base === normalizedItem) return true;
        const v = (m.variant || '').trim().toLowerCase();
        if (
          v &&
          (`${base} (${v})` === normalizedItem ||
            `${base} - ${v}` === normalizedItem ||
            `${base} ${v}` === normalizedItem)
        ) {
          return true;
        }
        return false;
      });
    }

    const explicitFactor = parseOptionalConversionFactor(
      overrideConversionFactor ?? record.conversionFactor
    );
    const {
      addedQty: convertedQty,
      usedFactor,
      targetUnit,
    } = resolveServerUnitConversion(qtyToAdd, record.unit || 'pcs', targetMat, explicitFactor);

    let stockAction: 'updated' | 'created';
    let linkedMaterialId: string;
    const baseReason =
      reason?.trim() ||
      `Kulakan diterima${record.storeName ? ` dari ${record.storeName}` : ''}`;
    const conversionNote =
      usedFactor !== 1
        ? ` [Konversi: ${qtyToAdd} ${record.unit} × ${usedFactor} = +${convertedQty} ${targetUnit}]`
        : '';
    const ledgerReason = `${baseReason}${conversionNote}`;

    if (targetMat) {
      const qtyBefore = targetMat.quantity;
      targetMat.quantity = Math.round((targetMat.quantity + convertedQty) * 10000) / 10000;
      if (!targetMat.supplierName.trim() && record.storeName) {
        targetMat.supplierName = record.storeName;
        targetMat.supplierChannel = record.channel;
      }
      if (!targetMat.supplierWhatsapp && record.storeWhatsapp) {
        targetMat.supplierWhatsapp = record.storeWhatsapp;
      }
      if (record.unitPrice > 0 && targetMat.unitPrice === undefined) {
        targetMat.unitPrice = record.unitPrice;
      }
      if (usedFactor > 1 && !targetMat.conversionFactor) {
        targetMat.conversionFactor = usedFactor;
        if (!targetMat.purchaseUnit && record.unit && record.unit.toLowerCase() !== targetMat.unit.toLowerCase()) {
          targetMat.purchaseUnit = record.unit;
        }
      }
      targetMat.updatedAt = nowIso;
      targetMat.updatedBy = actor.name;
      linkedMaterialId = targetMat.id;
      stockAction = 'updated';
      recordStockMovement(store, {
        materialId: targetMat.id,
        materialName: targetMat.variant ? `${targetMat.name} (${targetMat.variant})` : targetMat.name,
        barcode: targetMat.barcode,
        type: 'in_procurement',
        qtyBefore,
        delta: convertedQty,
        qtyAfter: targetMat.quantity,
        unit: targetMat.unit,
        reason: ledgerReason,
        referenceId: record.id,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        createdAt: nowIso,
      });
    } else {
      const newUnit = (record.targetStockUnit || record.unit || 'pcs').trim();
      const usedBarcodes = new Set(materialsList.map((m) => m.barcode.trim().toLowerCase()));
      const newMaterial: MaterialStockItem = {
        id: `mat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        barcode: generateServerMaterialBarcode(usedBarcodes),
        name: record.itemName,
        quantity: convertedQty,
        unit: newUnit,
        ...(usedFactor > 1 && record.unit && record.unit.toLowerCase() !== newUnit.toLowerCase()
          ? { purchaseUnit: record.unit, conversionFactor: usedFactor }
          : {}),
        ...(record.unitPrice > 0 ? { unitPrice: record.unitPrice } : {}),
        supplierName: record.storeName,
        supplierChannel: record.channel,
        ...(record.storeWhatsapp ? { supplierWhatsapp: record.storeWhatsapp } : {}),
        ...(record.notes ? { notes: record.notes } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedBy: actor.name,
      };
      materialsList.push(newMaterial);
      linkedMaterialId = newMaterial.id;
      stockAction = 'created';
      recordStockMovement(store, {
        materialId: newMaterial.id,
        materialName: newMaterial.name,
        barcode: newMaterial.barcode,
        type: 'in_procurement',
        qtyBefore: 0,
        delta: convertedQty,
        qtyAfter: newMaterial.quantity,
        unit: newMaterial.unit,
        reason: `${ledgerReason} (item baru)`,
        referenceId: record.id,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        createdAt: nowIso,
      });
    }
    store.materials = sortMaterialItems(materialsList);
    return {
      stockAction,
      linkedMaterialId,
      addedStockQty: convertedQty,
      usedConversionFactor: usedFactor,
      targetStockUnit: targetMat ? targetMat.unit : (record.targetStockUnit || record.unit || 'pcs'),
    };
  };

  const notifyManagersProcurementRequest = async (
    store: WorkspaceStoreData,
    record: ProcurementRecord,
    requesterId: string,
    requesterName: string,
    nowIso: string,
    isResubmit = false
  ) => {
    const managerIds = store.employees
      .filter(
        (e) =>
          (e.userRole === 'owner' || e.userRole === 'admin') &&
          e.accountStatus === 'active' &&
          e.notificationsEnabled !== false &&
          e.id !== requesterId
      )
      .map((e) => e.id);
    if (managerIds.length === 0) return;

    const estText = record.estimatedArrival ? ` (Est. tiba ${record.estimatedArrival})` : '';
    const alert: TaskReminderAlert = {
      taskId: record.id,
      title: isResubmit ? `Pengajuan Ulang Kulakan: ${requesterName}` : `Pengajuan Kulakan: ${requesterName}`,
      body: `${requesterName} mengajukan ${record.itemName} (${record.qty} ${record.unit}) — ${record.storeName}${estText}.`,
      assigneeName: requesterName,
      requesterName,
      deadline: record.estimatedArrival || record.date,
      priority: 'High',
      triggeredAt: nowIso,
      kind: 'procurement-request',
    };
    await dispatchWebPushNotifications(
      {
        title: alert.title,
        body: alert.body,
        tag: `elcraft-proc-req-${record.id}-${Date.now()}`,
        url: `/?tab=kulakan&sub=pengajuan&kind=procurement-request`,
        taskId: record.id,
        kind: 'procurement-request',
      },
      managerIds
    );
    broadcastTaskReminderAlert(alert, managerIds);
  };

  const notifyWarehouseProcurementReviewed = async (
    store: WorkspaceStoreData,
    record: ProcurementRecord,
    reviewerId: string,
    reviewerName: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
    nowIso: string
  ) => {
    const targetIds = new Set<string>();
    const requesterId = record.requestedById || record.recordedById;
    for (const e of store.employees) {
      if (e.accountStatus !== 'active' || e.notificationsEnabled === false) continue;
      if (e.id === reviewerId) continue;
      if (e.userRole === 'gudang' || (requesterId && e.id === requesterId)) {
        targetIds.add(e.id);
      }
    }
    const recipients = Array.from(targetIds);
    if (recipients.length === 0) return;

    const kind: TaskAlertKind =
      decision === 'approve' ? 'procurement-approved' : 'procurement-rejected';
    const estText = record.estimatedArrival ? ` Estimasi tiba: ${record.estimatedArrival}.` : '';
    const alert: TaskReminderAlert = {
      taskId: record.id,
      title: decision === 'approve' ? 'Pengajuan Kulakan Di-ACC' : 'Pengajuan Kulakan Ditolak',
      body:
        decision === 'approve'
          ? `${reviewerName} menyetujui (ACC) ${record.itemName} (${record.qty} ${record.unit}). Masuk menu Pengiriman Barang — ACC kedatangan saat barang tiba.${estText}`
          : `${reviewerName} menolak pengajuan ${record.itemName} (${record.qty} ${record.unit})${note ? `: ${note}` : '.'}`,
      assigneeName: record.requestedBy || record.recordedBy,
      requesterName: reviewerName,
      deadline: record.estimatedArrival || record.date,
      priority: 'Medium',
      triggeredAt: nowIso,
      kind,
    };
    const sub = decision === 'approve' ? 'pengiriman' : 'pengajuan';
    await dispatchWebPushNotifications(
      {
        title: alert.title,
        body: alert.body,
        tag: `elcraft-proc-${decision}-${record.id}-${Date.now()}`,
        url: `/?tab=kulakan&sub=${sub}&kind=${kind}`,
        taskId: record.id,
        kind,
      },
      recipients
    );
    broadcastTaskReminderAlert(alert, recipients);
  };

  const notifyProcurementArrivalReminder = async (
    store: WorkspaceStoreData,
    record: ProcurementRecord,
    todayStr: string,
    nowIso: string
  ) => {
    const recipients = store.employees
      .filter(
        (e) =>
          e.accountStatus === 'active' &&
          e.notificationsEnabled !== false &&
          (e.userRole === 'gudang' || e.userRole === 'owner' || e.userRole === 'admin')
      )
      .map((e) => e.id);
    if (recipients.length === 0) return;

    const isOverdue = Boolean(record.estimatedArrival && record.estimatedArrival < todayStr);
    const alert: TaskReminderAlert = {
      taskId: record.id,
      title: isOverdue
        ? `Pengingat Barang Tiba (Lewat Estimasi)`
        : `Pengingat Barang Diperkirakan Tiba Hari Ini`,
      body: `${record.itemName} (${record.qty} ${record.unit}) dari ${record.storeName} (Est. tiba ${record.estimatedArrival}). Segera ACC kedatangan saat barang diterima.`,
      assigneeName: 'Tim Gudang',
      requesterName: 'Pengingat Kulakan',
      deadline: record.estimatedArrival || record.date,
      priority: 'High',
      triggeredAt: nowIso,
      kind: 'procurement-arrival-reminder',
    };
    await dispatchWebPushNotifications(
      {
        title: alert.title,
        body: alert.body,
        tag: `elcraft-proc-arrival-${record.id}-${todayStr}`,
        url: `/?tab=kulakan&sub=pengiriman&kind=procurement-arrival-reminder`,
        taskId: record.id,
        kind: 'procurement-arrival-reminder',
      },
      recipients
    );
    broadcastTaskReminderAlert(alert, recipients);
  };

  const notifyProcurementReceived = async (
    store: WorkspaceStoreData,
    record: ProcurementRecord,
    receiverId: string,
    receiverName: string,
    receivedQty: number,
    nowIso: string
  ) => {
    const targetIds = new Set<string>();
    const requesterId = record.requestedById || record.recordedById;
    for (const e of store.employees) {
      if (e.accountStatus !== 'active' || e.notificationsEnabled === false) continue;
      if (e.id === receiverId) continue;
      if (
        e.userRole === 'owner' ||
        e.userRole === 'admin' ||
        (requesterId && e.id === requesterId)
      ) {
        targetIds.add(e.id);
      }
    }
    const recipients = Array.from(targetIds);
    if (recipients.length === 0) return;

    const alert: TaskReminderAlert = {
      taskId: record.id,
      title: 'Barang Tiba & Masuk Stok Gudang',
      body: `${receiverName} meng-ACC kedatangan ${record.itemName} (${receivedQty} ${record.unit}) dari ${record.storeName}. Stok gudang asli sudah diperbarui.`,
      assigneeName: receiverName,
      requesterName: receiverName,
      deadline: record.estimatedArrival || record.date,
      priority: 'Medium',
      triggeredAt: nowIso,
      kind: 'procurement-received',
    };
    await dispatchWebPushNotifications(
      {
        title: alert.title,
        body: alert.body,
        tag: `elcraft-proc-recv-${record.id}-${Date.now()}`,
        url: `/?tab=kulakan&sub=catatan&kind=procurement-received`,
        taskId: record.id,
        kind: 'procurement-received',
      },
      recipients
    );
    broadcastTaskReminderAlert(alert, recipients);
  };

  app.get(
    '/api/procurement',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (_req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      res.json({ procurement: sortProcurementRecords(store.procurement || []) });
    }
  );

  app.post(
    '/api/procurement',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawDate = sanitizeText(req.body?.date, 20);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : new Date().toISOString().slice(0, 10);
      const defaultEstimatedArrival = parseOptionalIsoDate(req.body?.estimatedArrival);
      const itemName = sanitizeText(req.body?.itemName, 140);
      const requestedMaterialId = sanitizeText(req.body?.materialId, 80) || undefined;
      const unit = sanitizeText(req.body?.unit, 32) || 'pcs';
      const defaultNotes = sanitizeText(req.body?.notes, 300) || undefined;

      // Kepala Gudang ALWAYS submits a pending request; only Owner/Admin can create direct approved entries
      const isWarehouseRole = req.authUser!.role === 'gudang';
      const status: ProcurementStatus =
        isWarehouseRole || req.body?.asRequest === true ? 'pending' : 'approved';

      if (!itemName) {
        res.status(400).json({ error: 'Nama produk / bahan wajib diisi.' });
        return;
      }

      const matchedMaterial = requestedMaterialId
        ? (store.materials || []).find((m) => m.id === requestedMaterialId)
        : undefined;
      const conversionFactor = parseOptionalConversionFactor(req.body?.conversionFactor);
      const targetStockUnit =
        sanitizeText(req.body?.targetStockUnit, 32) || matchedMaterial?.unit || undefined;

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const markAsReceived = status === 'approved' && req.body?.markAsReceived === true;
      const deliveryStatus = status === 'approved' ? (markAsReceived ? 'received' : 'in_transit') : undefined;

      // Normalize entries: multi-store array if provided, otherwise single-store payload
      const rawStores =
        Array.isArray(req.body?.stores) && req.body.stores.length > 0
          ? req.body.stores.slice(0, 20)
          : [
              {
                qty: req.body?.qty,
                unitPrice: req.body?.unitPrice,
                totalPrice: req.body?.totalPrice,
                channel: req.body?.channel,
                storeName: req.body?.storeName,
                storeWhatsapp: req.body?.storeWhatsapp,
                estimatedArrival: req.body?.estimatedArrival,
                notes: req.body?.notes,
              },
            ];

      const isMultiStore = Array.isArray(req.body?.stores) && req.body.stores.length > 0;

      interface NormalizedStoreEntry {
        storeName: string;
        channel: ProcurementChannel;
        storeWhatsapp?: string;
        qty: number;
        unitPrice: number;
        totalPrice: number;
        estimatedArrival?: string;
        notes?: string;
      }

      const entries: NormalizedStoreEntry[] = [];
      for (let i = 0; i < rawStores.length; i += 1) {
        const s = rawStores[i] as Record<string, unknown> | null;
        if (!s || typeof s !== 'object') continue;
        const storeName = sanitizeText(s.storeName, 120);
        if (!storeName) {
          res.status(400).json({
            error: isMultiStore
              ? `Nama toko / supplier pada Toko ${i + 1} wajib diisi.`
              : 'Nama toko / supplier wajib diisi.',
          });
          return;
        }
        const qtyRaw = Number(s.qty);
        if (isMultiStore && (!Number.isFinite(qtyRaw) || qtyRaw <= 0)) {
          res.status(400).json({
            error: `Jumlah pada Toko ${i + 1} (${storeName}) harus lebih dari 0.`,
          });
          return;
        }
        const qty =
          Number.isFinite(qtyRaw) && qtyRaw > 0
            ? Math.min(1_000_000, Math.round(qtyRaw * 100) / 100)
            : 1;
        const unitPriceRaw = Number(s.unitPrice);
        const unitPrice =
          Number.isFinite(unitPriceRaw) && unitPriceRaw >= 0
            ? Math.min(1_000_000_000, Math.round(unitPriceRaw))
            : 0;
        const hasTotalInput =
          s.totalPrice !== undefined && s.totalPrice !== '' && s.totalPrice !== null;
        const totalPriceRaw = Number(s.totalPrice);
        const totalPrice =
          hasTotalInput && Number.isFinite(totalPriceRaw) && totalPriceRaw >= 0
            ? Math.min(10_000_000_000, Math.round(totalPriceRaw))
            : Math.round(qty * unitPrice);

        if (status === 'approved' && unitPrice <= 0 && totalPrice <= 0) {
          res.status(400).json({
            error: isMultiStore
              ? `Harga satuan atau total harga pada Toko ${i + 1} (${storeName}) harus lebih dari 0.`
              : 'Harga satuan atau total harga harus lebih dari 0.',
          });
          return;
        }

        const channel: ProcurementChannel = VALID_PROCUREMENT_CHANNELS.includes(
          s.channel as ProcurementChannel
        )
          ? (s.channel as ProcurementChannel)
          : 'toko_offline';
        const rawWa = sanitizeText(s.storeWhatsapp, 32);
        const storeWhatsapp =
          channel === 'whatsapp' && rawWa ? normalizeIndoPhone(rawWa) || rawWa : undefined;
        const entryEta = parseOptionalIsoDate(s.estimatedArrival) || defaultEstimatedArrival;
        const entryNoteRaw = sanitizeText(s.notes, 300);
        const notes = entryNoteRaw || defaultNotes;

        entries.push({
          storeName,
          channel,
          storeWhatsapp,
          qty,
          unitPrice,
          totalPrice,
          estimatedArrival: entryEta,
          notes,
        });
      }

      if (entries.length === 0) {
        res.status(400).json({ error: 'Minimal 1 toko / supplier wajib diisi.' });
        return;
      }

      const created: ProcurementRecord[] = [];
      // Track shared material ID across multi-store direct-received entries so a brand-new item is only created once
      let sharedMaterialId = matchedMaterial?.id;
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const record: ProcurementRecord = {
          id: `kul-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          date,
          ...(entry.estimatedArrival ? { estimatedArrival: entry.estimatedArrival } : {}),
          itemName,
          ...(sharedMaterialId ? { materialId: sharedMaterialId } : {}),
          qty: entry.qty,
          unit,
          ...(conversionFactor ? { conversionFactor } : {}),
          ...(targetStockUnit ? { targetStockUnit } : {}),
          unitPrice: entry.unitPrice,
          totalPrice: entry.totalPrice,
          channel: entry.channel,
          storeName: entry.storeName,
          ...(entry.storeWhatsapp ? { storeWhatsapp: entry.storeWhatsapp } : {}),
          ...(entry.notes ? { notes: entry.notes } : {}),
          status,
          ...(deliveryStatus ? { deliveryStatus } : {}),
          ...(status === 'pending'
            ? {
                requestedBy: actorName,
                requestedById: req.authUser!.userId,
                requestedAt: nowIso,
              }
            : {
                reviewedBy: actorName,
                reviewedById: req.authUser!.userId,
                reviewedAt: nowIso,
              }),
          ...(markAsReceived
            ? {
                recordedToStock: true,
                receivedBy: actorName,
                receivedById: req.authUser!.userId,
                receivedAt: nowIso,
                receivedQty: entry.qty,
              }
            : {
                ...(status === 'approved' ? { recordedToStock: false } : {}),
              }),
          recordedBy: actorName,
          recordedById: req.authUser!.userId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        if (markAsReceived) {
          const { linkedMaterialId } = applyProcurementToWarehouseStock(
            store,
            record,
            entry.qty,
            { id: req.authUser!.userId, name: actorName, role: req.authUser!.role },
            nowIso
          );
          sharedMaterialId = linkedMaterialId;
          record.materialId = linkedMaterialId;
        }

        created.push(record);
      }

      store.procurement = sortProcurementRecords([...created, ...(store.procurement || [])]);
      const totalQtyAll = Math.round(created.reduce((s, r) => s + r.qty, 0) * 100) / 100;
      const firstRecord = created[0];
      const channelLabel =
        firstRecord.channel === 'whatsapp'
          ? 'via WA'
          : firstRecord.channel === 'online'
          ? 'Online'
          : 'Toko';
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action:
          status === 'pending'
            ? created.length > 1
              ? `Mengajukan kulakan (${created.length} toko)`
              : 'Mengajukan kulakan stok'
            : markAsReceived
            ? created.length > 1
              ? `Mencatat kulakan (${created.length} toko) & masuk stok gudang`
              : 'Mencatat kulakan & masuk stok gudang'
            : created.length > 1
            ? `Mencatat kulakan (${created.length} toko, dalam pengiriman)`
            : 'Mencatat kulakan (dalam pengiriman)',
        target:
          created.length > 1
            ? `${itemName} (${totalQtyAll} ${unit}) — ${created
                .slice(0, 3)
                .map((c) => `${c.storeName} ${c.qty}`)
                .join(', ')}${created.length > 3 ? ` +${created.length - 3} toko` : ''}`
            : `${firstRecord.itemName} (${firstRecord.qty} ${firstRecord.unit}) — ${firstRecord.storeName} (${channelLabel})`,
        timestamp: 'Baru saja',
        statusType: status === 'pending' ? 'proses' : markAsReceived ? 'selesai' : 'proses',
      });
      saveStore(store);
      broadcastRealtimeUpdate('procurement-updated');
      if (markAsReceived) {
        broadcastRealtimeUpdate('materials-updated');
      }

      if (status === 'pending') {
        const notifyPayload: ProcurementRecord =
          created.length > 1
            ? {
                ...firstRecord,
                qty: totalQtyAll,
                storeName: `${created.length} toko (${created
                  .slice(0, 3)
                  .map((c) => c.storeName)
                  .join(', ')}${created.length > 3 ? ', dll' : ''})`,
              }
            : firstRecord;
        await notifyManagersProcurementRequest(
          store,
          notifyPayload,
          req.authUser!.userId,
          actorName,
          nowIso,
          false
        );
      }

      res.status(201).json({
        record: firstRecord,
        records: created,
        createdCount: created.length,
        procurement: store.procurement,
        materials: store.materials || [],
        stockMovements: (store.stockMovements || []).slice(0, 500),
        stockMovementsTotal: (store.stockMovements || []).length,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Batch procurement submission (e.g. from low-stock alert banner)
  app.post(
    '/api/procurement/batch-request',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 100) : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 bahan untuk diajukan kulakan.' });
        return;
      }

      const rawDate = sanitizeText(req.body?.date, 20);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : new Date().toISOString().slice(0, 10);
      const estimatedArrival = parseOptionalIsoDate(req.body?.estimatedArrival);
      const globalNotes = sanitizeText(req.body?.notes, 240) || undefined;

      const isWarehouseRole = req.authUser!.role === 'gudang';
      const status: ProcurementStatus =
        isWarehouseRole || req.body?.asRequest !== false ? 'pending' : 'approved';
      const deliveryStatus = status === 'approved' ? ('in_transit' as const) : undefined;

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();

      const created: ProcurementRecord[] = [];
      for (let i = 0; i < rawItems.length; i += 1) {
        const raw = rawItems[i];
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const itemName = sanitizeText(r.itemName, 140);
        if (!itemName) continue;
        const requestedMaterialId = sanitizeText(r.materialId, 80) || undefined;
        const matchedMaterial = requestedMaterialId
          ? (store.materials || []).find((m) => m.id === requestedMaterialId)
          : undefined;
        const unit = sanitizeText(r.unit, 32) || matchedMaterial?.purchaseUnit || matchedMaterial?.unit || 'pcs';
        const targetStockUnit =
          sanitizeText(r.targetStockUnit, 32) || matchedMaterial?.unit || undefined;
        const conversionFactor = parseOptionalConversionFactor(
          r.conversionFactor ?? matchedMaterial?.conversionFactor
        );
        const qtyRaw = Number(r.qty);
        const qty =
          Number.isFinite(qtyRaw) && qtyRaw > 0
            ? Math.min(1_000_000, Math.round(qtyRaw * 100) / 100)
            : 1;
        const unitPriceRaw = Number(r.unitPrice);
        const unitPrice =
          Number.isFinite(unitPriceRaw) && unitPriceRaw >= 0
            ? Math.min(1_000_000_000, Math.round(unitPriceRaw))
            : 0;
        const totalPrice = Math.round(qty * unitPrice);
        const channel: ProcurementChannel = VALID_PROCUREMENT_CHANNELS.includes(
          r.channel as ProcurementChannel
        )
          ? (r.channel as ProcurementChannel)
          : matchedMaterial?.supplierChannel || 'toko_offline';
        const storeName =
          sanitizeText(r.storeName, 120) ||
          matchedMaterial?.supplierName ||
          'Supplier belum ditentukan';
        const rawWa = sanitizeText(r.storeWhatsapp, 32) || matchedMaterial?.supplierWhatsapp || '';
        const storeWhatsapp = rawWa ? normalizeIndoPhone(rawWa) || rawWa : undefined;
        const itemNotes = sanitizeText(r.notes, 200) || globalNotes;

        const record: ProcurementRecord = {
          id: `kul-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          date,
          ...(estimatedArrival ? { estimatedArrival } : {}),
          itemName,
          ...(matchedMaterial ? { materialId: matchedMaterial.id } : {}),
          qty,
          unit,
          ...(conversionFactor ? { conversionFactor } : {}),
          ...(targetStockUnit ? { targetStockUnit } : {}),
          unitPrice,
          totalPrice,
          channel,
          storeName,
          ...(storeWhatsapp ? { storeWhatsapp } : {}),
          ...(itemNotes ? { notes: itemNotes } : {}),
          status,
          ...(deliveryStatus ? { deliveryStatus } : {}),
          ...(status === 'pending'
            ? {
                requestedBy: actorName,
                requestedById: req.authUser!.userId,
                requestedAt: nowIso,
              }
            : {
                reviewedBy: actorName,
                reviewedById: req.authUser!.userId,
                reviewedAt: nowIso,
                recordedToStock: false,
              }),
          recordedBy: actorName,
          recordedById: req.authUser!.userId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        created.push(record);
      }

      if (created.length === 0) {
        res.status(400).json({ error: 'Tidak ada item pengajuan yang valid.' });
        return;
      }

      store.procurement = sortProcurementRecords([...created, ...(store.procurement || [])]);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action:
          status === 'pending'
            ? `Mengajukan kulakan massal (${created.length} bahan kritis)`
            : `Mencatat & ACC kulakan massal (${created.length} bahan dalam pengiriman)`,
        target: created
          .slice(0, 4)
          .map((c) => `${c.itemName} (${c.qty} ${c.unit})`)
          .join(', ') + (created.length > 4 ? ` +${created.length - 4} lainnya` : ''),
        timestamp: 'Baru saja',
        statusType: 'proses',
      });

      saveStore(store);
      broadcastRealtimeUpdate('procurement-updated');

      if (status === 'pending' && created[0]) {
        await notifyManagersProcurementRequest(
          store,
          {
            ...created[0],
            itemName: `${created.length} bahan stok kritis (${created[0].itemName}${created.length > 1 ? ', dll' : ''})`,
          },
          req.authUser!.userId,
          actorName,
          nowIso,
          false
        );
      }

      res.status(201).json({
        createdCount: created.length,
        records: created,
        procurement: store.procurement,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  app.post(
    '/api/procurement/:id/review',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const recordId = sanitizeText(req.params.id, 64);
      const decision = req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'reject' ? 'reject' : null;
      if (!decision) {
        res.status(400).json({ error: 'Keputusan tidak valid. Pilih ACC atau Tolak.' });
        return;
      }

      const list = store.procurement || [];
      const idx = list.findIndex((r) => r.id === recordId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data pengajuan kulakan tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      const currentStatus: ProcurementStatus = existing.status || 'approved';
      if (currentStatus !== 'pending') {
        res.status(400).json({ error: 'Pengajuan kulakan ini sudah diproses sebelumnya.' });
        return;
      }

      const reviewer = store.employees.find((e) => e.id === req.authUser!.userId);
      const reviewerName = reviewer?.name || req.authUser!.username;
      const reviewNote = sanitizeText(req.body?.note, 300) || undefined;
      const nowIso = new Date().toISOString();

      let nextEstimatedArrival = existing.estimatedArrival;
      if (decision === 'approve' && req.body?.estimatedArrival !== undefined) {
        nextEstimatedArrival = parseOptionalIsoDate(req.body?.estimatedArrival);
      }

      // When Owner/Admin approves, item moves to Pengiriman Barang (in_transit) first.
      // Real warehouse stock (store.materials) is ONLY incremented when Kepala Gudang/Owner/Admin ACCs arrival!
      const nextDeliveryStatus =
        decision === 'approve'
          ? existing.recordedToStock
            ? 'received'
            : 'in_transit'
          : undefined;

      const updated: ProcurementRecord = {
        ...existing,
        ...(nextEstimatedArrival ? { estimatedArrival: nextEstimatedArrival } : {}),
        status: decision === 'approve' ? 'approved' : 'rejected',
        ...(nextDeliveryStatus ? { deliveryStatus: nextDeliveryStatus } : {}),
        reviewedBy: reviewerName,
        reviewedById: req.authUser!.userId,
        reviewedAt: nowIso,
        ...(reviewNote ? { reviewNote } : {}),
        ...(decision === 'approve' ? { recordedToStock: Boolean(existing.recordedToStock) } : {}),
        updatedAt: nowIso,
      };
      if (!nextEstimatedArrival) delete updated.estimatedArrival;
      if (!reviewNote) delete updated.reviewNote;

      list[idx] = updated;
      store.procurement = sortProcurementRecords(list);

      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: reviewerName,
        avatarUrl: reviewer?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action:
          decision === 'approve' ? 'Menyetujui (ACC) kulakan' : 'Menolak pengajuan kulakan',
        target: `${updated.itemName} (${updated.qty} ${updated.unit}) — ${updated.storeName}${
          decision === 'approve'
            ? ' · Masuk menu Pengiriman Barang'
            : reviewNote
            ? ` · ${reviewNote}`
            : ''
        }`,
        timestamp: 'Baru saja',
        statusType: decision === 'approve' ? 'proses' : 'terlambat',
      });

      saveStore(store);
      broadcastRealtimeUpdate('procurement-updated');

      await notifyWarehouseProcurementReviewed(
        store,
        updated,
        req.authUser!.userId,
        reviewerName,
        decision,
        reviewNote,
        nowIso
      );

      res.json({
        record: updated,
        procurement: store.procurement,
        materials: store.materials || [],
        activities: store.activities.slice(0, 60),
        deliveryStatus: nextDeliveryStatus || null,
      });
    }
  );

  // Step 4 & 5: Kepala Gudang (or Owner/Admin) ACCs arrival of an in-transit procurement item
  // Moves item from Pengiriman Barang -> Catatan Kulakan (Di-ACC) AND adds receivedQty to real warehouse stock!
  app.post(
    '/api/procurement/:id/receive',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const recordId = sanitizeText(req.params.id, 64);
      const list = store.procurement || [];
      const idx = list.findIndex((r) => r.id === recordId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data pengiriman kulakan tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      const currentStatus: ProcurementStatus = existing.status || 'approved';
      if (currentStatus !== 'approved') {
        res.status(400).json({ error: 'Hanya kulakan yang sudah di-ACC Owner/Admin yang dapat diterima.' });
        return;
      }
      if (resolveServerDeliveryStatus(existing) === 'received' || existing.recordedToStock) {
        res.status(400).json({ error: 'Barang kulakan ini sudah diterima dan masuk ke stok gudang.' });
        return;
      }

      const rawReceivedQty = req.body?.receivedQty !== undefined ? Number(req.body.receivedQty) : existing.qty;
      const receivedQty =
        Number.isFinite(rawReceivedQty) && rawReceivedQty > 0
          ? Math.min(1_000_000, Math.round(rawReceivedQty * 100) / 100)
          : 0;
      if (receivedQty <= 0) {
        res.status(400).json({ error: 'Jumlah barang yang diterima harus lebih dari 0.' });
        return;
      }

      const receiveNote = sanitizeText(req.body?.note, 300) || undefined;
      const overrideFactor = parseOptionalConversionFactor(req.body?.conversionFactor);
      const receiver = store.employees.find((e) => e.id === req.authUser!.userId);
      const receiverName = receiver?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();

      const {
        stockAction,
        linkedMaterialId,
        addedStockQty,
        usedConversionFactor,
        targetStockUnit,
      } = applyProcurementToWarehouseStock(
        store,
        existing,
        receivedQty,
        { id: req.authUser!.userId, name: receiverName, role: req.authUser!.role },
        nowIso,
        receiveNote,
        overrideFactor
      );

      const updated: ProcurementRecord = {
        ...existing,
        materialId: linkedMaterialId,
        ...(usedConversionFactor > 1 ? { conversionFactor: usedConversionFactor } : {}),
        targetStockUnit,
        deliveryStatus: 'received',
        recordedToStock: true,
        receivedBy: receiverName,
        receivedById: req.authUser!.userId,
        receivedAt: nowIso,
        receivedQty,
        ...(receiveNote ? { receiveNote } : {}),
        updatedAt: nowIso,
      };
      if (!receiveNote) delete updated.receiveNote;

      list[idx] = updated;
      store.procurement = sortProcurementRecords(list);

      const conversionSummary =
        usedConversionFactor !== 1
          ? ` → +${addedStockQty} ${targetStockUnit} (×${usedConversionFactor})`
          : '';

      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: receiverName,
        avatarUrl: receiver?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: 'Meng-ACC kedatangan barang kulakan',
        target: `${updated.itemName} (${receivedQty} ${updated.unit}${conversionSummary}) — ${updated.storeName} · Masuk ke stok gudang asli`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });

      saveStore(store);
      broadcastRealtimeUpdate('procurement-updated');
      broadcastRealtimeUpdate('materials-updated');

      await notifyProcurementReceived(
        store,
        updated,
        req.authUser!.userId,
        receiverName,
        receivedQty,
        nowIso
      );

      res.json({
        record: updated,
        procurement: store.procurement,
        materials: store.materials || [],
        stockMovements: (store.stockMovements || []).slice(0, 500),
        stockMovementsTotal: (store.stockMovements || []).length,
        activities: store.activities.slice(0, 60),
        stockAction,
        addedStockQty,
        usedConversionFactor,
        targetStockUnit,
      });
    }
  );

  app.put(
    '/api/procurement/:id',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const recordId = sanitizeText(req.params.id, 64);
      const list = store.procurement || [];
      const idx = list.findIndex((r) => r.id === recordId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data kulakan tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      const existingStatus: ProcurementStatus = existing.status || 'approved';
      const isWarehouseRole = req.authUser!.role === 'gudang';
      if (isWarehouseRole) {
        const ownerId = existing.requestedById || existing.recordedById;
        if (existingStatus === 'approved' || (ownerId && ownerId !== req.authUser!.userId)) {
          res.status(403).json({
            error: 'Tim Gudang hanya dapat mengubah pengajuan sendiri yang belum di-ACC.',
          });
          return;
        }
      }

      const rawDate = sanitizeText(req.body?.date, 20);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : existing.date;
      const estimatedArrival =
        req.body?.estimatedArrival !== undefined
          ? parseOptionalIsoDate(req.body?.estimatedArrival)
          : existing.estimatedArrival;
      const itemName = sanitizeText(req.body?.itemName, 140) || existing.itemName;
      const requestedMaterialId =
        req.body?.materialId !== undefined
          ? sanitizeText(req.body?.materialId, 80) || undefined
          : existing.materialId;
      const unit = sanitizeText(req.body?.unit, 32) || existing.unit || 'pcs';
      const qtyRaw = Number(req.body?.qty);
      const qty =
        req.body?.qty !== undefined && Number.isFinite(qtyRaw) && qtyRaw > 0
          ? Math.min(1_000_000, Math.round(qtyRaw * 100) / 100)
          : existing.qty;
      const unitPriceRaw = Number(req.body?.unitPrice);
      const unitPrice =
        req.body?.unitPrice !== undefined && Number.isFinite(unitPriceRaw) && unitPriceRaw >= 0
          ? Math.min(1_000_000_000, Math.round(unitPriceRaw))
          : existing.unitPrice;
      const hasTotalInput =
        req.body?.totalPrice !== undefined &&
        req.body?.totalPrice !== '' &&
        req.body?.totalPrice !== null;
      const totalPriceRaw = Number(req.body?.totalPrice);
      const totalPrice =
        hasTotalInput && Number.isFinite(totalPriceRaw) && totalPriceRaw >= 0
          ? Math.min(10_000_000_000, Math.round(totalPriceRaw))
          : Math.round(qty * unitPrice);
      const channel: ProcurementChannel = VALID_PROCUREMENT_CHANNELS.includes(req.body?.channel)
        ? (req.body.channel as ProcurementChannel)
        : existing.channel;
      const storeName = sanitizeText(req.body?.storeName, 120) || existing.storeName;
      const rawWa = sanitizeText(req.body?.storeWhatsapp, 32);
      const storeWhatsapp =
        channel === 'whatsapp'
          ? rawWa
            ? normalizeIndoPhone(rawWa) || rawWa
            : undefined
          : undefined;
      const notes =
        req.body?.notes !== undefined
          ? sanitizeText(req.body?.notes, 300) || undefined
          : existing.notes;

      const isResubmit = existingStatus === 'rejected';
      const nextStatus: ProcurementStatus = isResubmit ? 'pending' : existingStatus;

      if (nextStatus === 'approved' && unitPrice <= 0 && totalPrice <= 0) {
        res.status(400).json({ error: 'Harga satuan atau total harga harus lebih dari 0.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;

      const conversionFactor =
        req.body?.conversionFactor !== undefined
          ? req.body?.conversionFactor === '' || req.body?.conversionFactor === null
            ? undefined
            : parseOptionalConversionFactor(req.body?.conversionFactor) ?? existing.conversionFactor
          : existing.conversionFactor;
      const targetStockUnit =
        req.body?.targetStockUnit !== undefined
          ? sanitizeText(req.body?.targetStockUnit, 32) || undefined
          : existing.targetStockUnit;

      const updated: ProcurementRecord = {
        ...existing,
        date,
        estimatedArrival,
        itemName,
        materialId: requestedMaterialId,
        qty,
        unit,
        conversionFactor,
        targetStockUnit,
        unitPrice,
        totalPrice,
        channel,
        storeName,
        storeWhatsapp,
        notes,
        status: nextStatus,
        ...(isResubmit
          ? {
              requestedBy: actorName,
              requestedById: req.authUser!.userId,
              requestedAt: nowIso,
            }
          : {}),
        updatedAt: nowIso,
      };
      if (!estimatedArrival) delete updated.estimatedArrival;
      if (!requestedMaterialId) delete updated.materialId;
      if (!conversionFactor) delete updated.conversionFactor;
      if (!targetStockUnit) delete updated.targetStockUnit;
      if (!storeWhatsapp) delete updated.storeWhatsapp;
      if (!notes) delete updated.notes;
      if (isResubmit) {
        delete updated.reviewedBy;
        delete updated.reviewedById;
        delete updated.reviewedAt;
        delete updated.reviewNote;
      }

      list[idx] = updated;
      store.procurement = sortProcurementRecords(list);
      const isManagerRevision = !isWarehouseRole && !isResubmit && existingStatus === 'pending';
      if (isManagerRevision || !isResubmit) {
        store.activities.unshift({
          id: `act-${Date.now()}`,
          user: actorName,
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
          action: isManagerRevision
            ? 'Merevisi pengajuan kulakan'
            : 'Memperbarui catatan kulakan',
          target: `${updated.itemName} (${updated.qty} ${updated.unit} · ${updated.storeName})`,
          timestamp: 'Baru saja',
          statusType: isManagerRevision ? 'proses' : 'selesai',
        });
      }
      saveStore(store);
      broadcastRealtimeUpdate('procurement-updated');

      if (isResubmit) {
        await notifyManagersProcurementRequest(
          store,
          updated,
          req.authUser!.userId,
          actorName,
          nowIso,
          true
        );
      }

      res.json({
        record: updated,
        procurement: store.procurement,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  app.delete(
    '/api/procurement/:id',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const recordId = sanitizeText(req.params.id, 64);
      const list = store.procurement || [];
      const idx = list.findIndex((r) => r.id === recordId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data kulakan tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      if (req.authUser!.role === 'gudang') {
        const existingStatus: ProcurementStatus = existing.status || 'approved';
        const ownerId = existing.requestedById || existing.recordedById;
        if (existingStatus === 'approved' || (ownerId && ownerId !== req.authUser!.userId)) {
          res.status(403).json({
            error: 'Tim Gudang hanya dapat menghapus pengajuan sendiri yang belum di-ACC.',
          });
          return;
        }
      }

      const [removed] = list.splice(idx, 1);
      store.procurement = sortProcurementRecords(list);
      saveStore(store);
      broadcastRealtimeUpdate('procurement-deleted');

      res.json({ removed, procurement: store.procurement });
    }
  );

  // Warehouse Material & Bead Stock CRUD (read: all auth; write: KEPALA GUDANG / OWNER / ADMIN)
  const parseOptionalMaterialPrice = (raw: unknown): number | undefined => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return undefined;
    return Math.min(1_000_000_000, Math.round(num * 100) / 100);
  };

  const sanitizeMaterialPhotoUrl = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 500) return undefined;
    if (/^\/api\/media\/materials\/[a-zA-Z0-9._-]+\.(jpg|png|webp)\?sig=[a-fA-F0-9]+$/.test(trimmed)) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {
      return undefined;
    }
    return undefined;
  };

  app.get('/api/materials', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    res.json({ materials: sortMaterialItems(store.materials || []) });
  });

  app.get(
    '/api/stock-movements',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const materialIdFilter = sanitizeText(req.query?.materialId, 128);
      const typeFilter = sanitizeText(req.query?.type, 40);
      const qFilter = sanitizeText(req.query?.q, 120).toLowerCase();
      const rawLimit = Number(req.query?.limit);
      const maxItems =
        Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(2000, Math.floor(rawLimit)) : 500;
      const rawOffset = Number(req.query?.offset);
      const offset =
        Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

      let movements = store.stockMovements || [];
      if (materialIdFilter) {
        movements = movements.filter((m) => m.materialId === materialIdFilter);
      }
      if (typeFilter && typeFilter !== 'all') {
        movements = movements.filter((m) => m.type === typeFilter);
      }
      if (qFilter) {
        movements = movements.filter(
          (m) =>
            m.materialName.toLowerCase().includes(qFilter) ||
            m.barcode.toLowerCase().includes(qFilter) ||
            m.actorName.toLowerCase().includes(qFilter) ||
            m.reason.toLowerCase().includes(qFilter) ||
            (m.referenceId || '').toLowerCase().includes(qFilter)
        );
      }
      const total = movements.length;
      const sliced = movements.slice(offset, offset + maxItems);
      res.json({
        stockMovements: sliced,
        total,
        offset,
        limit: maxItems,
        hasMore: offset + sliced.length < total,
      });
    }
  );

  app.post(
    '/api/materials/import',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawRows = Array.isArray(req.body?.materials) ? req.body.materials.slice(0, 300) : [];
      if (rawRows.length === 0) {
        res.status(400).json({ error: 'Tidak ada data stok bahan untuk diimpor.' });
        return;
      }

      const list: MaterialStockItem[] = [...(store.materials || [])];
      const usedBarcodes = new Set(
        list.map((m) => (m.barcode || '').trim().toLowerCase()).filter(Boolean)
      );
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();

      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let photoSavedCount = 0;

      for (let i = 0; i < rawRows.length; i += 1) {
        const raw = rawRows[i];
        if (!raw || typeof raw !== 'object') {
          skippedCount += 1;
          continue;
        }
        const r = raw as Record<string, unknown>;
        const name = sanitizeText(r.name, 140);
        if (!name || name.toUpperCase() === 'TOTAL') {
          skippedCount += 1;
          continue;
        }

        const variant = sanitizeText(r.variant, 100) || undefined;
        const purchaseUnit = sanitizeText(r.purchaseUnit, 64) || undefined;
        const conversionFactor = parseOptionalConversionFactor(r.conversionFactor);
        const purchasePrice = parseOptionalMaterialPrice(r.purchasePrice);
        const unitPrice = parseOptionalMaterialPrice(r.unitPrice);
        const pricePerPcs = parseOptionalMaterialPrice(r.pricePerPcs);
        const rawUnit = sanitizeText(r.unit, 32);
        const providedBarcode = sanitizeText(r.barcode, 64);
        const hasQty = r.quantity !== undefined && r.quantity !== null && r.quantity !== '';
        const qtyRaw = Number(r.quantity);
        const parsedQty =
          hasQty && Number.isFinite(qtyRaw) && qtyRaw >= 0
            ? Math.min(10_000_000, Math.round(qtyRaw * 100) / 100)
            : undefined;
        const minStock = parseOptionalMaterialPrice(r.minStock);
        const providedSupplier = sanitizeText(r.supplierName, 120);
        const supplierChannel: ProcurementChannel = VALID_PROCUREMENT_CHANNELS.includes(
          r.supplierChannel as ProcurementChannel
        )
          ? (r.supplierChannel as ProcurementChannel)
          : 'toko_offline';
        const rawWa = sanitizeText(r.supplierWhatsapp, 32);
        const supplierWhatsapp = rawWa ? normalizeIndoPhone(rawWa) || rawWa : undefined;
        const supplierAddress = sanitizeText(r.supplierAddress, 240) || undefined;
        const supplierNotes = sanitizeText(r.supplierNotes, 300) || undefined;
        const notes = sanitizeText(r.notes, 300) || undefined;

        let nextPhotoUrl: string | undefined;
        if (typeof r.photoDataUrl === 'string' && r.photoDataUrl.trim()) {
          const saved = savePhotoToObjectStorage(r.photoDataUrl, 'materials');
          if (saved) {
            nextPhotoUrl = saved;
            photoSavedCount += 1;
          }
        } else if (r.photoUrl !== undefined) {
          nextPhotoUrl = sanitizeMaterialPhotoUrl(r.photoUrl);
          if (nextPhotoUrl) photoSavedCount += 1;
        }

        const existingIdx = list.findIndex((m) => {
          if (providedBarcode && m.barcode.trim().toLowerCase() === providedBarcode.toLowerCase()) {
            return true;
          }
          return (
            !providedBarcode &&
            m.name.trim().toLowerCase() === name.toLowerCase() &&
            (m.variant || '').trim().toLowerCase() === (variant || '').toLowerCase()
          );
        });

        if (existingIdx >= 0) {
          const prev = list[existingIdx];
          const updated: MaterialStockItem = {
            ...prev,
            name,
            variant: variant ?? prev.variant,
            unit: rawUnit || prev.unit || 'pcs',
            purchaseUnit: purchaseUnit ?? prev.purchaseUnit,
            conversionFactor: conversionFactor ?? prev.conversionFactor,
            purchasePrice: purchasePrice ?? prev.purchasePrice,
            unitPrice: unitPrice ?? prev.unitPrice,
            pricePerPcs: pricePerPcs ?? prev.pricePerPcs,
            quantity: parsedQty !== undefined ? parsedQty : prev.quantity,
            minStock: minStock !== undefined ? minStock : prev.minStock,
            supplierName: providedSupplier || prev.supplierName || '',
            supplierChannel: r.supplierChannel ? supplierChannel : prev.supplierChannel,
            supplierWhatsapp: supplierWhatsapp ?? prev.supplierWhatsapp,
            supplierAddress: supplierAddress ?? prev.supplierAddress,
            supplierNotes: supplierNotes ?? prev.supplierNotes,
            notes: notes ?? prev.notes,
            photoUrl: nextPhotoUrl ?? prev.photoUrl,
            updatedAt: nowIso,
            updatedBy: actorName,
          };
          list[existingIdx] = updated;
          updatedCount += 1;
          if (updated.quantity !== prev.quantity) {
            recordStockMovement(store, {
              materialId: updated.id,
              materialName: updated.variant ? `${updated.name} (${updated.variant})` : updated.name,
              barcode: updated.barcode,
              type: 'import',
              qtyBefore: prev.quantity,
              qtyAfter: updated.quantity,
              unit: updated.unit,
              reason: 'Pembaruan jumlah via impor Excel',
              actorId: req.authUser!.userId,
              actorName,
              actorRole: req.authUser!.role,
              createdAt: nowIso,
            });
          }
        } else {
          if (list.length >= 5000) {
            skippedCount += 1;
            continue;
          }
          let barcode = providedBarcode;
          if (!barcode || usedBarcodes.has(barcode.toLowerCase())) {
            barcode = generateServerMaterialBarcode(usedBarcodes);
          } else {
            usedBarcodes.add(barcode.toLowerCase());
          }
          const created: MaterialStockItem = {
            id: `mat-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            barcode,
            name,
            ...(variant ? { variant } : {}),
            ...(nextPhotoUrl ? { photoUrl: nextPhotoUrl } : {}),
            quantity: parsedQty !== undefined ? parsedQty : 0,
            unit: rawUnit || 'pcs',
            ...(purchaseUnit ? { purchaseUnit } : {}),
            ...(conversionFactor !== undefined ? { conversionFactor } : {}),
            ...(purchasePrice !== undefined ? { purchasePrice } : {}),
            ...(unitPrice !== undefined ? { unitPrice } : {}),
            ...(pricePerPcs !== undefined ? { pricePerPcs } : {}),
            ...(minStock !== undefined ? { minStock } : {}),
            supplierName: providedSupplier,
            supplierChannel,
            ...(supplierWhatsapp ? { supplierWhatsapp } : {}),
            ...(supplierAddress ? { supplierAddress } : {}),
            ...(supplierNotes ? { supplierNotes } : {}),
            ...(notes ? { notes } : {}),
            createdAt: nowIso,
            updatedAt: nowIso,
            updatedBy: actorName,
          };
          list.unshift(created);
          createdCount += 1;
          if (created.quantity > 0) {
            recordStockMovement(store, {
              materialId: created.id,
              materialName: created.variant ? `${created.name} (${created.variant})` : created.name,
              barcode: created.barcode,
              type: 'import',
              qtyBefore: 0,
              qtyAfter: created.quantity,
              unit: created.unit,
              reason: 'Stok awal dari impor Excel',
              actorId: req.authUser!.userId,
              actorName,
              actorRole: req.authUser!.role,
              createdAt: nowIso,
            });
          }
        }
      }

      const importedCount = createdCount + updatedCount;
      if (importedCount === 0) {
        res.status(400).json({ error: 'Tidak ada baris bahan yang valid untuk diimpor.' });
        return;
      }

      store.materials = sortMaterialItems(list);
      if (req.body?.skipActivity !== true) {
        const summaryTotal = Number(req.body?.totalBatchCount) || importedCount;
        store.activities.unshift({
          id: `act-${Date.now()}`,
          user: actorName,
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
          action: `Mengimpor ${summaryTotal} data stok bahan dari Excel`,
          target: 'Stok Manik & Bahan',
          timestamp: 'Baru saja',
          statusType: 'selesai',
        });
      }
      saveStore(store);
      broadcastRealtimeUpdate('materials-updated');

      res.json({
        importedCount,
        createdCount,
        updatedCount,
        skippedCount,
        photoSavedCount,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
      });
    }
  );

  app.post(
    '/api/materials',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const name = sanitizeText(req.body?.name, 140);
      const variant = sanitizeText(req.body?.variant, 100) || undefined;
      const barcode = sanitizeText(req.body?.barcode, 64);
      const unit = sanitizeText(req.body?.unit, 32);
      const purchaseUnit = sanitizeText(req.body?.purchaseUnit, 64) || undefined;
      const conversionFactor = parseOptionalConversionFactor(req.body?.conversionFactor);
      const purchasePrice = parseOptionalMaterialPrice(req.body?.purchasePrice);
      const unitPrice = parseOptionalMaterialPrice(req.body?.unitPrice);
      const pricePerPcs = parseOptionalMaterialPrice(req.body?.pricePerPcs);
      const qtyRaw = Number(req.body?.quantity);
      const quantity =
        Number.isFinite(qtyRaw) && qtyRaw >= 0
          ? Math.min(10_000_000, Math.round(qtyRaw * 100) / 100)
          : 0;
      const hasMinStock =
        req.body?.minStock !== undefined &&
        req.body?.minStock !== '' &&
        req.body?.minStock !== null;
      const minStockRaw = Number(req.body?.minStock);
      const minStock =
        hasMinStock && Number.isFinite(minStockRaw) && minStockRaw >= 0
          ? Math.min(10_000_000, Math.round(minStockRaw * 100) / 100)
          : undefined;
      const supplierName = sanitizeText(req.body?.supplierName, 120);
      const supplierChannel: ProcurementChannel = VALID_PROCUREMENT_CHANNELS.includes(
        req.body?.supplierChannel
      )
        ? (req.body.supplierChannel as ProcurementChannel)
        : 'toko_offline';
      const rawWa = sanitizeText(req.body?.supplierWhatsapp, 32);
      const supplierWhatsapp = rawWa ? normalizeIndoPhone(rawWa) || rawWa : undefined;
      const supplierAddress = sanitizeText(req.body?.supplierAddress, 240) || undefined;
      const supplierNotes = sanitizeText(req.body?.supplierNotes, 300) || undefined;
      const notes = sanitizeText(req.body?.notes, 300) || undefined;

      if (!name) {
        res.status(400).json({ error: 'Nama bahan / manik wajib diisi.' });
        return;
      }
      if (!barcode) {
        res.status(400).json({ error: 'Barcode produk wajib diisi.' });
        return;
      }
      if (!unit) {
        res.status(400).json({ error: 'Satuan stok wajib diisi.' });
        return;
      }

      const existingList = store.materials || [];
      const duplicate = existingList.find(
        (m) => m.barcode.trim().toLowerCase() === barcode.toLowerCase()
      );
      if (duplicate) {
        res
          .status(400)
          .json({ error: `Barcode "${barcode}" sudah dipakai oleh "${duplicate.name}".` });
        return;
      }

      const savedPhotoUrl = req.body?.photoDataUrl
        ? savePhotoToObjectStorage(req.body.photoDataUrl, 'materials')
        : null;
      if (req.body?.photoDataUrl && !savedPhotoUrl) {
        res.status(400).json({ error: 'Format atau ukuran foto tidak valid (maks 1,2 MB).' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const item: MaterialStockItem = {
        id: `mat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        barcode,
        name,
        ...(variant ? { variant } : {}),
        ...(savedPhotoUrl ? { photoUrl: savedPhotoUrl } : {}),
        quantity,
        unit,
        ...(purchaseUnit ? { purchaseUnit } : {}),
        ...(conversionFactor !== undefined ? { conversionFactor } : {}),
        ...(purchasePrice !== undefined ? { purchasePrice } : {}),
        ...(unitPrice !== undefined ? { unitPrice } : {}),
        ...(pricePerPcs !== undefined ? { pricePerPcs } : {}),
        ...(minStock !== undefined ? { minStock } : {}),
        supplierName,
        supplierChannel,
        ...(supplierWhatsapp ? { supplierWhatsapp } : {}),
        ...(supplierAddress ? { supplierAddress } : {}),
        ...(supplierNotes ? { supplierNotes } : {}),
        ...(notes ? { notes } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedBy: actorName,
      };

      store.materials = sortMaterialItems([item, ...existingList]);
      recordStockMovement(store, {
        materialId: item.id,
        materialName: item.variant ? `${item.name} (${item.variant})` : item.name,
        barcode: item.barcode,
        type: 'in_initial',
        qtyBefore: 0,
        qtyAfter: item.quantity,
        unit: item.unit,
        reason: 'Penambahan item stok baru',
        actorId: req.authUser!.userId,
        actorName,
        actorRole: req.authUser!.role,
        createdAt: nowIso,
      });
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: 'Menambahkan stok bahan',
        target: `${item.name}${item.variant ? ` (${item.variant})` : ''} (${item.quantity} ${item.unit})${item.supplierName ? ` — ${item.supplierName}` : ''}`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('materials-updated');

      res.status(201).json({
        item,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
      });
    }
  );

  app.put(
    '/api/materials/:id',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const itemId = sanitizeText(req.params.id, 64);
      const list = store.materials || [];
      const idx = list.findIndex((m) => m.id === itemId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data stok bahan tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      const name =
        req.body?.name !== undefined ? sanitizeText(req.body?.name, 140) : existing.name;
      const variant =
        req.body?.variant !== undefined
          ? sanitizeText(req.body?.variant, 100) || undefined
          : existing.variant;
      const barcode =
        req.body?.barcode !== undefined ? sanitizeText(req.body?.barcode, 64) : existing.barcode;
      const unit =
        req.body?.unit !== undefined ? sanitizeText(req.body?.unit, 32) : existing.unit;
      const purchaseUnit =
        req.body?.purchaseUnit !== undefined
          ? sanitizeText(req.body?.purchaseUnit, 64) || undefined
          : existing.purchaseUnit;
      const conversionFactor =
        req.body?.conversionFactor !== undefined
          ? req.body?.conversionFactor === '' || req.body?.conversionFactor === null
            ? undefined
            : parseOptionalConversionFactor(req.body?.conversionFactor) ?? existing.conversionFactor
          : existing.conversionFactor;
      const purchasePrice =
        req.body?.purchasePrice !== undefined
          ? req.body?.purchasePrice === '' || req.body?.purchasePrice === null
            ? undefined
            : parseOptionalMaterialPrice(req.body?.purchasePrice) ?? existing.purchasePrice
          : existing.purchasePrice;
      const unitPrice =
        req.body?.unitPrice !== undefined
          ? req.body?.unitPrice === '' || req.body?.unitPrice === null
            ? undefined
            : parseOptionalMaterialPrice(req.body?.unitPrice) ?? existing.unitPrice
          : existing.unitPrice;
      const pricePerPcs =
        req.body?.pricePerPcs !== undefined
          ? req.body?.pricePerPcs === '' || req.body?.pricePerPcs === null
            ? undefined
            : parseOptionalMaterialPrice(req.body?.pricePerPcs) ?? existing.pricePerPcs
          : existing.pricePerPcs;
      const qtyRaw = Number(req.body?.quantity);
      const quantity =
        req.body?.quantity !== undefined && Number.isFinite(qtyRaw) && qtyRaw >= 0
          ? Math.min(10_000_000, Math.round(qtyRaw * 100) / 100)
          : existing.quantity;
      const minStock =
        req.body?.minStock !== undefined
          ? req.body?.minStock === '' || req.body?.minStock === null
            ? undefined
            : Number.isFinite(Number(req.body?.minStock)) && Number(req.body?.minStock) >= 0
            ? Math.min(10_000_000, Math.round(Number(req.body?.minStock) * 100) / 100)
            : existing.minStock
          : existing.minStock;
      const supplierName =
        req.body?.supplierName !== undefined
          ? sanitizeText(req.body?.supplierName, 120)
          : existing.supplierName;
      const supplierChannel: ProcurementChannel = VALID_PROCUREMENT_CHANNELS.includes(
        req.body?.supplierChannel
      )
        ? (req.body.supplierChannel as ProcurementChannel)
        : existing.supplierChannel;
      const supplierWhatsapp =
        req.body?.supplierWhatsapp !== undefined
          ? (() => {
              const rawWa = sanitizeText(req.body?.supplierWhatsapp, 32);
              return rawWa ? normalizeIndoPhone(rawWa) || rawWa : undefined;
            })()
          : existing.supplierWhatsapp;
      const supplierAddress =
        req.body?.supplierAddress !== undefined
          ? sanitizeText(req.body?.supplierAddress, 240) || undefined
          : existing.supplierAddress;
      const supplierNotes =
        req.body?.supplierNotes !== undefined
          ? sanitizeText(req.body?.supplierNotes, 300) || undefined
          : existing.supplierNotes;
      const notes =
        req.body?.notes !== undefined
          ? sanitizeText(req.body?.notes, 300) || undefined
          : existing.notes;

      if (!name) {
        res.status(400).json({ error: 'Nama bahan / manik wajib diisi.' });
        return;
      }
      if (!barcode) {
        res.status(400).json({ error: 'Barcode produk wajib diisi.' });
        return;
      }
      if (!unit) {
        res.status(400).json({ error: 'Satuan stok wajib diisi.' });
        return;
      }

      const duplicate = list.find(
        (m) => m.id !== itemId && m.barcode.trim().toLowerCase() === barcode.toLowerCase()
      );
      if (duplicate) {
        res
          .status(400)
          .json({ error: `Barcode "${barcode}" sudah dipakai oleh "${duplicate.name}".` });
        return;
      }

      const savedPhotoUrl = req.body?.photoDataUrl
        ? savePhotoToObjectStorage(req.body.photoDataUrl, 'materials')
        : null;
      if (req.body?.photoDataUrl && !savedPhotoUrl) {
        res.status(400).json({ error: 'Format atau ukuran foto tidak valid (maks 1,2 MB).' });
        return;
      }
      const nextPhotoUrl = savedPhotoUrl
        ? savedPhotoUrl
        : req.body?.removePhoto === true
        ? undefined
        : existing.photoUrl;

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const updated: MaterialStockItem = {
        ...existing,
        barcode,
        name,
        variant,
        photoUrl: nextPhotoUrl,
        quantity,
        unit,
        purchaseUnit,
        conversionFactor,
        purchasePrice,
        unitPrice,
        pricePerPcs,
        minStock,
        supplierName,
        supplierChannel,
        supplierWhatsapp,
        supplierAddress,
        supplierNotes,
        notes,
        updatedAt: new Date().toISOString(),
        updatedBy: actor?.name || req.authUser!.username,
      };
      if (!variant) delete updated.variant;
      if (!nextPhotoUrl) delete updated.photoUrl;
      if (!purchaseUnit) delete updated.purchaseUnit;
      if (conversionFactor === undefined) delete updated.conversionFactor;
      if (purchasePrice === undefined) delete updated.purchasePrice;
      if (unitPrice === undefined) delete updated.unitPrice;
      if (pricePerPcs === undefined) delete updated.pricePerPcs;
      if (minStock === undefined) delete updated.minStock;
      if (!supplierWhatsapp) delete updated.supplierWhatsapp;
      if (!supplierAddress) delete updated.supplierAddress;
      if (!supplierNotes) delete updated.supplierNotes;
      if (!notes) delete updated.notes;

      list[idx] = updated;
      store.materials = sortMaterialItems(list);
      if (updated.quantity !== existing.quantity) {
        recordStockMovement(store, {
          materialId: updated.id,
          materialName: updated.variant ? `${updated.name} (${updated.variant})` : updated.name,
          barcode: updated.barcode,
          type: 'edit',
          qtyBefore: existing.quantity,
          qtyAfter: updated.quantity,
          unit: updated.unit,
          reason: sanitizeText(req.body?.reason, 300) || 'Perubahan jumlah melalui form edit stok',
          actorId: req.authUser!.userId,
          actorName: actor?.name || req.authUser!.username,
          actorRole: req.authUser!.role,
          createdAt: updated.updatedAt,
        });
      }
      saveStore(store);
      broadcastRealtimeUpdate('materials-updated');

      res.json({
        item: updated,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
      });
    }
  );

  app.patch(
    '/api/materials/:id/adjust',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const itemId = sanitizeText(req.params.id, 64);
      const list = store.materials || [];
      const idx = list.findIndex((m) => m.id === itemId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data stok bahan tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      let nextQty = existing.quantity;
      if (req.body?.delta !== undefined && Number.isFinite(Number(req.body.delta))) {
        nextQty = existing.quantity + Number(req.body.delta);
      } else if (req.body?.quantity !== undefined && Number.isFinite(Number(req.body.quantity))) {
        nextQty = Number(req.body.quantity);
      } else {
        res.status(400).json({ error: 'Nilai perubahan stok tidak valid.' });
        return;
      }

      nextQty = Math.max(0, Math.min(10_000_000, Math.round(nextQty * 100) / 100));
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const rawReason = sanitizeText(req.body?.reason, 300);
      const isOpnameMode = req.body?.mode === 'opname';
      const updated: MaterialStockItem = {
        ...existing,
        quantity: nextQty,
        updatedAt: nowIso,
        updatedBy: actorName,
      };

      list[idx] = updated;
      store.materials = sortMaterialItems(list);
      if (nextQty !== existing.quantity) {
        const delta = Math.round((nextQty - existing.quantity) * 100) / 100;
        const moveType: StockMovementType = isOpnameMode
          ? 'opname'
          : delta >= 0
          ? 'adjust_in'
          : 'adjust_out';
        const finalReason =
          rawReason || (isOpnameMode ? 'Stock opname fisik' : 'Penyesuaian stok manual');
        recordStockMovement(store, {
          materialId: updated.id,
          materialName: updated.variant ? `${updated.name} (${updated.variant})` : updated.name,
          barcode: updated.barcode,
          type: moveType,
          qtyBefore: existing.quantity,
          delta,
          qtyAfter: updated.quantity,
          unit: updated.unit,
          reason: finalReason,
          actorId: req.authUser!.userId,
          actorName,
          actorRole: req.authUser!.role,
          createdAt: nowIso,
        });
        store.activities.unshift({
          id: `act-${Date.now()}`,
          user: actorName,
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
          action: isOpnameMode ? 'Melakukan stock opname bahan' : 'Menyesuaikan stok bahan',
          target: `${updated.name}: ${existing.quantity} → ${updated.quantity} ${updated.unit} (${finalReason})`,
          timestamp: 'Baru saja',
          statusType: 'selesai',
        });
      }
      saveStore(store);
      broadcastRealtimeUpdate('materials-updated');

      res.json({
        item: updated,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
      });
    }
  );

  app.post(
    '/api/materials/opname',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 500) : [];
      const globalNote = sanitizeText(req.body?.note, 300);
      if (rawEntries.length === 0) {
        res.status(400).json({ error: 'Tidak ada item untuk disimpan pada stock opname.' });
        return;
      }

      const list = [...(store.materials || [])];
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const batchRef = `OPN-${nowIso.slice(0, 10).replace(/-/g, '')}-${Math.random()
        .toString(36)
        .slice(2, 6)
        .toUpperCase()}`;

      let changedCount = 0;
      let checkedCount = 0;
      const recordedMovements: StockMovementRecord[] = [];

      for (const raw of rawEntries) {
        if (!raw || typeof raw !== 'object') continue;
        const entry = raw as Record<string, unknown>;
        const matId = sanitizeText(entry.materialId, 128);
        const physicalRaw = Number(entry.physicalQty);
        if (!matId || !Number.isFinite(physicalRaw) || physicalRaw < 0) continue;

        const idx = list.findIndex((m) => m.id === matId);
        if (idx === -1) continue;

        checkedCount += 1;
        const existing = list[idx];
        const nextQty = Math.max(0, Math.min(10_000_000, Math.round(physicalRaw * 100) / 100));
        const rowReason = sanitizeText(entry.reason, 300);
        const finalReason =
          rowReason || globalNote || 'Stock opname fisik gudang';

        if (nextQty === existing.quantity) {
          continue;
        }

        const updated: MaterialStockItem = {
          ...existing,
          quantity: nextQty,
          updatedAt: nowIso,
          updatedBy: actorName,
        };
        list[idx] = updated;
        changedCount += 1;

        recordedMovements.push(
          recordStockMovement(store, {
            materialId: updated.id,
            materialName: updated.variant ? `${updated.name} (${updated.variant})` : updated.name,
            barcode: updated.barcode,
            type: 'opname',
            qtyBefore: existing.quantity,
            qtyAfter: nextQty,
            unit: updated.unit,
            reason: finalReason,
            referenceId: batchRef,
            actorId: req.authUser!.userId,
            actorName,
            actorRole: req.authUser!.role,
            createdAt: nowIso,
          })
        );
      }

      if (checkedCount === 0) {
        res.status(400).json({ error: 'Tidak ada data hitung fisik yang valid.' });
        return;
      }

      store.materials = sortMaterialItems(list);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: `Menyelesaikan stock opname (${changedCount} berubah dari ${checkedCount} item)`,
        target: globalNote ? `${batchRef} — ${globalNote}` : batchRef,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('materials-updated');

      res.json({
        batchRef,
        checkedCount,
        changedCount,
        recordedMovements,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
      });
    }
  );

  // Restrict SKU deletion strictly to Owner / Admin to protect warehouse audit integrity
  app.delete(
    '/api/materials/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const itemId = sanitizeText(req.params.id, 64);
      const list = store.materials || [];
      const idx = list.findIndex((m) => m.id === itemId);
      if (idx === -1) {
        res.status(404).json({ error: 'Data stok bahan tidak ditemukan.' });
        return;
      }

      const [removed] = list.splice(idx, 1);
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const deleteReason =
        sanitizeText(req.body?.reason, 300) ||
        sanitizeText(req.query?.reason, 300) ||
        'Item stok dihapus oleh manajemen';

      recordStockMovement(store, {
        materialId: removed.id,
        materialName: removed.variant ? `${removed.name} (${removed.variant})` : removed.name,
        barcode: removed.barcode,
        type: 'delete',
        qtyBefore: removed.quantity,
        delta: -removed.quantity,
        qtyAfter: 0,
        unit: removed.unit,
        reason: deleteReason,
        actorId: req.authUser!.userId,
        actorName,
        actorRole: req.authUser!.role,
        createdAt: nowIso,
      });
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: 'Menghapus item stok bahan',
        target: `${removed.name} (sisa ${removed.quantity} ${removed.unit}) — ${deleteReason}`,
        timestamp: 'Baru saja',
        statusType: 'terlambat',
      });
      store.materials = sortMaterialItems(list);
      saveStore(store);
      broadcastRealtimeUpdate('materials-deleted');

      res.json({
        removed,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
      });
    }
  );

  // Bulk update warehouse materials metadata (OWNER / ADMIN / GUDANG)
  app.post(
    '/api/materials/bulk-update',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 500) : [];
      const idSet = new Set<string>(
        rawIds.map((x: unknown) => sanitizeText(String(x ?? ''), 64)).filter(Boolean)
      );
      if (idSet.size === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 bahan untuk diedit.' });
        return;
      }

      const patch = (req.body?.patch && typeof req.body.patch === 'object'
        ? req.body.patch
        : {}) as Record<string, unknown>;

      const hasUnit = patch.unit !== undefined && sanitizeText(String(patch.unit ?? ''), 32).length > 0;
      const hasMinStock = patch.minStock !== undefined;
      const hasPurchaseUnit = patch.purchaseUnit !== undefined;
      const hasConversionFactor = patch.conversionFactor !== undefined;
      const hasPurchasePrice = patch.purchasePrice !== undefined;
      const hasUnitPrice = patch.unitPrice !== undefined;
      const hasPricePerPcs = patch.pricePerPcs !== undefined;
      const hasSupplierName = patch.supplierName !== undefined;
      const hasSupplierChannel =
        patch.supplierChannel !== undefined &&
        VALID_PROCUREMENT_CHANNELS.includes(patch.supplierChannel as ProcurementChannel);
      const hasSupplierWhatsapp = patch.supplierWhatsapp !== undefined;

      if (
        !hasUnit &&
        !hasMinStock &&
        !hasPurchaseUnit &&
        !hasConversionFactor &&
        !hasPurchasePrice &&
        !hasUnitPrice &&
        !hasPricePerPcs &&
        !hasSupplierName &&
        !hasSupplierChannel &&
        !hasSupplierWhatsapp
      ) {
        res.status(400).json({ error: 'Pilih minimal 1 kolom perubahan.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const list = store.materials || [];
      let updatedCount = 0;

      const parseOptNum = (val: unknown): number | undefined => {
        if (val === '' || val === null || val === undefined) return undefined;
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0) return undefined;
        return Math.round(n * 10000) / 10000;
      };

      const updatedList = list.map((m) => {
        if (!idSet.has(m.id)) return m;
        updatedCount += 1;
        const next: MaterialStockItem = { ...m, updatedAt: nowIso, updatedBy: actorName };
        if (hasUnit) next.unit = sanitizeText(String(patch.unit), 32);
        if (hasMinStock) {
          const v = parseOptNum(patch.minStock);
          if (v !== undefined) next.minStock = v;
          else delete next.minStock;
        }
        if (hasPurchaseUnit) {
          const v = sanitizeText(String(patch.purchaseUnit ?? ''), 40);
          if (v) next.purchaseUnit = v;
          else delete next.purchaseUnit;
        }
        if (hasConversionFactor) {
          const v = parseOptionalConversionFactor(patch.conversionFactor);
          if (v !== undefined) next.conversionFactor = v;
          else delete next.conversionFactor;
        }
        if (hasPurchasePrice) {
          const v = parseOptNum(patch.purchasePrice);
          if (v !== undefined) next.purchasePrice = v;
          else delete next.purchasePrice;
        }
        if (hasUnitPrice) {
          const v = parseOptNum(patch.unitPrice);
          if (v !== undefined) next.unitPrice = v;
          else delete next.unitPrice;
        }
        if (hasPricePerPcs) {
          const v = parseOptNum(patch.pricePerPcs);
          if (v !== undefined) next.pricePerPcs = v;
          else delete next.pricePerPcs;
        }
        if (hasSupplierName) {
          next.supplierName = sanitizeText(String(patch.supplierName ?? ''), 120);
        }
        if (hasSupplierChannel) {
          next.supplierChannel = patch.supplierChannel as ProcurementChannel;
        }
        if (hasSupplierWhatsapp) {
          const rawWa = sanitizeText(String(patch.supplierWhatsapp ?? ''), 32);
          const normWa = rawWa ? normalizeIndoPhone(rawWa) || rawWa : '';
          if (normWa) next.supplierWhatsapp = normWa;
          else delete next.supplierWhatsapp;
        }
        return next;
      });

      if (updatedCount === 0) {
        res.status(404).json({ error: 'Bahan yang dipilih tidak ditemukan.' });
        return;
      }

      store.materials = sortMaterialItems(updatedList);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: `Edit massal ${updatedCount} bahan stok`,
        target: `${updatedCount} bahan gudang diperbarui`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('materials-updated');

      res.json({
        updatedCount,
        materials: store.materials,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Bulk delete warehouse materials (strictly Owner / Admin for audit integrity)
  app.post(
    '/api/materials/bulk-delete',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 500) : [];
      const idSet = new Set<string>(
        rawIds.map((x: unknown) => sanitizeText(String(x ?? ''), 64)).filter(Boolean)
      );
      if (idSet.size === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 bahan untuk dihapus.' });
        return;
      }

      const list = store.materials || [];
      const toRemove = list.filter((m) => idSet.has(m.id));
      if (toRemove.length === 0) {
        res.status(404).json({ error: 'Bahan yang dipilih tidak ditemukan.' });
        return;
      }

      const remaining = list.filter((m) => !idSet.has(m.id));
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const actorName = actor?.name || req.authUser!.username;
      const nowIso = new Date().toISOString();
      const deleteReason =
        sanitizeText(req.body?.reason, 300) ||
        `Hapus massal ${toRemove.length} item stok oleh manajemen`;

      for (const removed of toRemove) {
        recordStockMovement(store, {
          materialId: removed.id,
          materialName: removed.variant ? `${removed.name} (${removed.variant})` : removed.name,
          barcode: removed.barcode,
          type: 'delete',
          qtyBefore: removed.quantity,
          delta: -removed.quantity,
          qtyAfter: 0,
          unit: removed.unit,
          reason: deleteReason,
          actorId: req.authUser!.userId,
          actorName,
          actorRole: req.authUser!.role,
          createdAt: nowIso,
        });
      }

      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actorName,
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_male_manager_1792315377081.jpg',
        action: `Menghapus massal ${toRemove.length} item stok`,
        target: `${toRemove
          .slice(0, 3)
          .map((r) => r.name)
          .join(', ')}${toRemove.length > 3 ? ` +${toRemove.length - 3} lainnya` : ''} — ${deleteReason}`,
        timestamp: 'Baru saja',
        statusType: 'terlambat',
      });

      store.materials = sortMaterialItems(remaining);
      saveStore(store);
      broadcastRealtimeUpdate('materials-deleted');

      res.json({
        deletedCount: toRemove.length,
        materials: store.materials,
        stockMovements: (store.stockMovements || []).slice(0, 500),
        stockMovementsTotal: (store.stockMovements || []).length,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Employee Violation Points (read: owner/admin all, others self-only; write: owner/admin only)
  // -1 poin = Rp 10.000 (VIOLATION_PENALTY_PER_POINT)
  const sortViolations = (records: ViolationRecord[]) =>
    [...records].sort((a, b) => {
      const dateDiff = (b.date || '').localeCompare(a.date || '');
      if (dateDiff !== 0) return dateDiff;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  const checkCanManageViolationTarget = (
    actorRole: UserRole,
    actorId: string,
    target: { id: string; userRole: UserRole } | undefined
  ): string | null => {
    if (!target) {
      return actorRole === 'owner' ? null : 'Hanya Owner yang dapat mengelola data ini.';
    }
    if (target.userRole === 'owner') {
      return 'Akun Owner tidak dapat diberi poin pelanggaran.';
    }
    if (actorRole !== 'owner' && target.id === actorId) {
      return 'Admin tidak dapat mengubah poin pelanggaran miliknya sendiri.';
    }
    if (actorRole !== 'owner' && target.userRole === 'admin') {
      return 'Hanya Owner yang dapat mengelola poin pelanggaran Admin.';
    }
    return null;
  };

  app.get('/api/violations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const isManager = req.authUser!.role === 'owner' || req.authUser!.role === 'admin';
    const list = store.violations || [];
    const visible = isManager
      ? list
      : list.filter((v) => v.employeeId === req.authUser!.userId);
    res.json({ violations: sortViolations(visible) });
  });

  app.post(
    '/api/violations',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const employeeId = sanitizeText(req.body?.employeeId, 64);
      const target = store.employees.find((e) => e.id === employeeId);
      if (!target) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }
      const permErr = checkCanManageViolationTarget(
        req.authUser!.role,
        req.authUser!.userId,
        target
      );
      if (permErr) {
        res.status(403).json({ error: permErr });
        return;
      }

      const rawDate = sanitizeText(req.body?.date, 20);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : new Date().toISOString().slice(0, 10);
      const pointsRaw = Number(req.body?.points);
      if (!Number.isInteger(pointsRaw) || pointsRaw < 1 || pointsRaw > 100) {
        res.status(400).json({ error: 'Jumlah poin pelanggaran harus bilangan bulat 1 sampai 100.' });
        return;
      }
      const reason = sanitizeText(req.body?.reason, 300);
      if (!reason) {
        res.status(400).json({ error: 'Keterangan pelanggaran wajib diisi.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const nowIso = new Date().toISOString();
      const record: ViolationRecord = {
        id: `vio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        employeeId: target.id,
        employeeName: target.name,
        date,
        points: pointsRaw,
        penaltyAmount: pointsRaw * VIOLATION_PENALTY_PER_POINT,
        reason,
        recordedBy: actor?.name || req.authUser!.username,
        recordedById: req.authUser!.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Note: intentionally not pushed to global public activities feed so other employees
      // cannot see another employee's violation points.
      store.violations = sortViolations([record, ...(store.violations || [])]);
      saveStore(store);
      broadcastRealtimeUpdate('violations-updated');

      res.status(201).json({ record, violations: store.violations });
    }
  );

  app.put(
    '/api/violations/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const recordId = sanitizeText(req.params.id, 64);
      const list = store.violations || [];
      const idx = list.findIndex((v) => v.id === recordId);
      if (idx === -1) {
        res.status(404).json({ error: 'Catatan pelanggaran tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      const target = store.employees.find((e) => e.id === existing.employeeId);
      const permErr = checkCanManageViolationTarget(
        req.authUser!.role,
        req.authUser!.userId,
        target
      );
      if (permErr) {
        res.status(403).json({ error: permErr });
        return;
      }

      const rawDate = sanitizeText(req.body?.date, 20);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : existing.date;
      let points = existing.points;
      if (req.body?.points !== undefined) {
        const pointsRaw = Number(req.body?.points);
        if (!Number.isInteger(pointsRaw) || pointsRaw < 1 || pointsRaw > 100) {
          res
            .status(400)
            .json({ error: 'Jumlah poin pelanggaran harus bilangan bulat 1 sampai 100.' });
          return;
        }
        points = pointsRaw;
      }
      const reason =
        req.body?.reason !== undefined ? sanitizeText(req.body?.reason, 300) : existing.reason;
      if (!reason) {
        res.status(400).json({ error: 'Keterangan pelanggaran wajib diisi.' });
        return;
      }

      const updated: ViolationRecord = {
        ...existing,
        employeeName: target?.name || existing.employeeName,
        date,
        points,
        penaltyAmount: points * VIOLATION_PENALTY_PER_POINT,
        reason,
        updatedAt: new Date().toISOString(),
      };

      list[idx] = updated;
      store.violations = sortViolations(list);
      saveStore(store);
      broadcastRealtimeUpdate('violations-updated');

      res.json({ record: updated, violations: store.violations });
    }
  );

  app.delete(
    '/api/violations/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const recordId = sanitizeText(req.params.id, 64);
      const list = store.violations || [];
      const idx = list.findIndex((v) => v.id === recordId);
      if (idx === -1) {
        res.status(404).json({ error: 'Catatan pelanggaran tidak ditemukan.' });
        return;
      }

      const existing = list[idx];
      const target = store.employees.find((e) => e.id === existing.employeeId);
      const permErr = checkCanManageViolationTarget(
        req.authUser!.role,
        req.authUser!.userId,
        target
      );
      if (permErr) {
        res.status(403).json({ error: permErr });
        return;
      }

      const [removed] = list.splice(idx, 1);
      store.violations = sortViolations(list);
      saveStore(store);
      broadcastRealtimeUpdate('violations-deleted');

      res.json({ removed, violations: store.violations });
    }
  );

  // AI Bead Procurement Analysis (KEPALA GUDANG / OWNER / ADMIN)
  app.post(
    '/api/ai/procurement',
    requireAuth,
    requireRoles(['owner', 'admin', 'gudang']),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!checkAiRateLimit(req.authUser!.userId, 20)) {
        res.status(429).json({ error: 'Batas pemanggilan analisis AI tercapai. Coba lagi nanti.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Layanan AI server belum dikonfigurasi. Pastikan GEMINI_API_KEY aktif di Secrets.',
        });
        return;
      }

      const periodLabel = sanitizeText(req.body?.periodLabel, 64) || 'Periode Terpilih';
      const beadUsage = Array.isArray(req.body?.beadUsage) ? req.body.beadUsage.slice(0, 60) : [];
      if (beadUsage.length === 0) {
        res.status(400).json({ error: 'Tidak ada data pemakaian manik pada periode ini.' });
        return;
      }

      const usageSummaryText = beadUsage
        .map((b: Record<string, unknown>) => {
          const used = Number(b.totalQtyUsed) || 0;
          const rec = Math.ceil(used * 1.2);
          return `- ${b.beadName}: terpakai ${used} ${b.unit}, biaya Rp${Number(b.totalCost) || 0}, saran +20% = ${rec} ${b.unit} (Rp${Number(b.estimatedPurchaseCost) || 0}), dipakai pada: ${Array.isArray(b.relatedProducts) ? b.relatedProducts.join(', ') : '-'}`;
        })
        .join('\n');

      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Anda adalah asisten Tim Gudang brand aksesoris manik-manik "elcraft aksesoris".
Berdasarkan data pemakaian manik-manik pada periode "${periodLabel}" berikut ini, buat rekomendasi belanja kulakan:
1. Tentukan prioritas tiap manik ("Tinggi", "Sedang", atau "Normal").
2. Berikan jumlah saran belanja yang mencakup cadangan sekitar 20% (gunakan nilai minimal terpakai * 1.2 yang dibulatkan ke atas).
3. Berikan catatan praktis singkat dalam Bahasa Indonesia per item dan ringkasan eksekutif keseluruhan.

DATA PEMAKAIAN MANIK:
${usageSummaryText}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                executiveSummary: { type: Type.STRING },
                recommendations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      beadName: { type: Type.STRING },
                      priority: { type: Type.STRING },
                      usedQty: { type: Type.NUMBER },
                      recommendedQty: { type: Type.NUMBER },
                      unit: { type: Type.STRING },
                      estimatedCost: { type: Type.NUMBER },
                      note: { type: Type.STRING },
                    },
                    required: ['beadName', 'priority', 'recommendedQty', 'note'],
                  },
                },
              },
              required: ['executiveSummary', 'recommendations'],
            },
          },
        });

        const parsed = JSON.parse(response.text || '{}') as {
          executiveSummary?: string;
          recommendations?: Array<Record<string, unknown>>;
        };

        const recommendations = (Array.isArray(parsed.recommendations) ? parsed.recommendations : []).map(
          (rec, idx) => {
            const matched = beadUsage[idx] as Record<string, unknown> | undefined;
            const pRaw = String(rec.priority ?? '').toLowerCase();
            const priority: 'Tinggi' | 'Sedang' | 'Normal' = pRaw.includes('tinggi')
              ? 'Tinggi'
              : pRaw.includes('sedang')
              ? 'Sedang'
              : 'Normal';
            const usedQty = Number(rec.usedQty) || Number(matched?.totalQtyUsed) || 0;
            const recommendedQty =
              Math.max(Math.ceil(usedQty * 1.2), Math.round(Number(rec.recommendedQty) || 0));
            const unitPrice = Number(matched?.avgPricePerUnit) || 0;
            const estimatedCost =
              unitPrice > 0 ? Math.round(recommendedQty * unitPrice) : Math.round(Number(rec.estimatedCost) || 0);

            return {
              beadName: sanitizeText(rec.beadName, 100) || String(matched?.beadName || 'Manik'),
              priority,
              usedQty,
              recommendedQty,
              unit: sanitizeText(rec.unit, 16) || String(matched?.unit || 'butir'),
              estimatedCost,
              note: sanitizeText(rec.note, 200) || 'Siapkan stok aman +20% untuk kelancaran produksi.',
            };
          }
        );

        const totalEstimatedBudget = recommendations.reduce((sum, r) => sum + r.estimatedCost, 0);

        res.json({
          generatedAt: new Date().toISOString(),
          periodLabel,
          executiveSummary:
            sanitizeText(parsed.executiveSummary, 600) ||
            'Prioritaskan manik dengan volume pemakaian tertinggi dan pastikan cadangan 20% tersedia.',
          recommendations,
          totalEstimatedBudget,
        });
      } catch (err) {
        console.error('AI procurement error:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Gagal menjalankan analisis kulakan AI.' });
      }
    }
  );

  // Tasks CRUD (OWNER / ADMIN assign; Production tasks: only Owner/Admin tick, assignee requests ACC)
  app.post(
    '/api/tasks',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawTitle = sanitizeText(req.body?.title, 140);
      const description = sanitizeText(req.body?.description, 400);
      const assigneeId = sanitizeText(req.body?.assigneeId, 64);
      const deadline = sanitizeText(req.body?.deadline, 32) || new Date().toISOString().slice(0, 10);
      const priority = VALID_PRIORITIES.includes(req.body?.priority)
        ? (req.body.priority as TaskPriority)
        : 'Medium';

      const reminderEnabled = Boolean(req.body?.reminderEnabled);
      const reminderAtRaw = sanitizeText(req.body?.reminderAt, 48);
      const reminderAtParsed =
        reminderAtRaw && !Number.isNaN(Date.parse(reminderAtRaw))
          ? new Date(reminderAtRaw).toISOString()
          : undefined;
      const reminderChannelPush =
        req.body?.reminderChannelPush !== undefined ? Boolean(req.body.reminderChannelPush) : true;
      const reminderChannelWhatsapp =
        req.body?.reminderChannelWhatsapp !== undefined ? Boolean(req.body.reminderChannelWhatsapp) : true;
      const reminderTarget = VALID_REMINDER_TARGETS.includes(req.body?.reminderTarget)
        ? (req.body.reminderTarget as ReminderTarget)
        : 'assignee';

      if (reminderEnabled && !reminderAtParsed) {
        res.status(400).json({ error: 'Waktu pengingat wajib diisi dengan format tanggal & jam yang valid.' });
        return;
      }

      const assignee = store.employees.find((e) => e.id === assigneeId);
      if (!assignee) {
        res.status(404).json({ error: 'Karyawan penerima tugas tidak ditemukan.' });
        return;
      }

      const isProductionAssignee = assignee.userRole === 'produksi';
      let productionItems: ProductionTaskItem[] | undefined;

      if (isProductionAssignee) {
        const rawItems = Array.isArray(req.body?.productionItems) ? req.body.productionItems : [];
        if (rawItems.length === 0) {
          res.status(400).json({
            error: 'Untuk karyawan produksi, tambahkan minimal 1 produk beserta jumlah yang harus dibuat.',
          });
          return;
        }
        if (rawItems.length > 50) {
          res.status(400).json({ error: 'Maksimal 50 baris produk dalam satu tugas produksi.' });
          return;
        }

        const parsedItems: ProductionTaskItem[] = [];
        for (let i = 0; i < rawItems.length; i += 1) {
          const entry = rawItems[i] as { productId?: unknown; productName?: unknown; qty?: unknown } | null;
          if (!entry || typeof entry !== 'object') continue;
          const reqProductId = sanitizeText(entry.productId, 64);
          const reqProductName = sanitizeText(entry.productName, 100);
          const qtyNum = Number(entry.qty);
          if ((!reqProductId && !reqProductName) || !Number.isFinite(qtyNum) || qtyNum <= 0) {
            res.status(400).json({
              error: `Baris produk ke-${i + 1} harus memilih produk dan memiliki jumlah lebih dari 0.`,
            });
            return;
          }
          const matchedProduct =
            (reqProductId ? store.products.find((p) => p.id === reqProductId) : undefined) ||
            (reqProductName
              ? store.products.find(
                  (p) => p.name.trim().toLowerCase() === reqProductName.toLowerCase()
                )
              : undefined);
          if (!matchedProduct) {
            res.status(400).json({
              error: `Produk pada baris ke-${i + 1} harus dipilih dari data Master Produk yang sudah diinput.`,
            });
            return;
          }
          parsedItems.push({
            id: `pti-${Date.now()}-${i}-${Math.floor(Math.random() * 1000)}`,
            productId: matchedProduct.id,
            productName: matchedProduct.name,
            qty: Math.min(100000, Math.round(qtyNum)),
            completed: false,
            accStatus: 'none',
          });
        }

        if (parsedItems.length === 0) {
          res.status(400).json({
            error: 'Daftar produk tidak valid. Pastikan nama produk dan jumlah sudah diisi.',
          });
          return;
        }
        productionItems = parsedItems;
      }

      const itemsSummary = formatProductionItemsSummary(productionItems, 115);
      const title = rawTitle || (itemsSummary ? `Produksi: ${itemsSummary}` : '');

      if (!title) {
        res.status(400).json({ error: 'Judul tugas wajib diisi.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const newTask: Task = {
        id: `TSK-${100 + store.tasks.length + Math.floor(Math.random() * 90 + 1)}`,
        title,
        description: description || undefined,
        taskType: isProductionAssignee ? 'produksi' : 'umum',
        assigneeId: assignee.id,
        assigneeName: assignee.name,
        assigneeAvatar: assignee.avatarUrl,
        assigneeRole: assignee.userRole,
        productionItems,
        priority,
        deadline,
        status: 'proses',
        progressPercent: 0,
        accStatus: isProductionAssignee ? 'none' : undefined,
        createdBy: actor?.name || (req.authUser!.role === 'owner' ? 'Owner' : 'Admin'),
        createdAt: new Date().toISOString(),
        reminderEnabled,
        reminderAt: reminderEnabled ? reminderAtParsed : undefined,
        reminderChannelPush,
        reminderChannelWhatsapp,
        reminderTarget,
      };

      store.tasks.unshift(newTask);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || (req.authUser!.role === 'owner' ? 'Owner' : 'Admin'),
        avatarUrl: actor?.avatarUrl || assignee.avatarUrl,
        action: isProductionAssignee
          ? `Memberi tugas produksi ke ${assignee.name}`
          : reminderEnabled
          ? `Memberi tugas + pengingat ke ${assignee.name}`
          : `Memberi tugas kepada ${assignee.name}`,
        target: newTask.title,
        timestamp: 'Baru saja',
        statusType: 'proses',
      });
      saveStore(store);
      broadcastRealtimeUpdate('task-created');

      // Notify assigned employee immediately via Web Push + SSE Pop-up if enabled
      let pushResult = { sentCount: 0, totalTargets: 0 };
      const shouldNotifyAssignee =
        reminderChannelPush &&
        (isProductionAssignee || reminderTarget === 'assignee' || reminderTarget === 'both') &&
        assignee.accountStatus === 'active' &&
        assignee.notificationsEnabled !== false;

      if (shouldNotifyAssignee) {
        const assignAlert: TaskReminderAlert = {
          taskId: newTask.id,
          title: isProductionAssignee
            ? `Tugas Produksi Baru: ${itemsSummary || newTask.title}`
            : `Tugas Baru untuk Anda: ${newTask.title}`,
          body: `Dari ${newTask.createdBy} · Tenggat ${newTask.deadline}${newTask.description ? ` — ${newTask.description}` : ''}`,
          assigneeName: newTask.assigneeName,
          deadline: newTask.deadline,
          priority: newTask.priority,
          triggeredAt: new Date().toISOString(),
          kind: 'task-assigned',
        };
        pushResult = await dispatchWebPushNotifications(
          {
            title: assignAlert.title,
            body: assignAlert.body,
            tag: `elcraft-task-assigned-${newTask.id}`,
            url: `/?tab=tugas&speakTaskId=${encodeURIComponent(newTask.id)}&assignee=${encodeURIComponent(newTask.assigneeName)}`,
            taskId: newTask.id,
            kind: 'task-assigned',
          },
          [assignee.id]
        );
        broadcastTaskReminderAlert(assignAlert, [assignee.id]);
      }

      // Notify peer production employees (read-only informational notice, chime only)
      let peerPushSentCount = 0;
      if (isProductionAssignee && reminderChannelPush) {
        const peerIds = store.employees
          .filter(
            (e) =>
              e.id !== assignee.id &&
              e.userRole === 'produksi' &&
              e.accountStatus === 'active' &&
              e.notificationsEnabled !== false
          )
          .map((e) => e.id);

        if (peerIds.length > 0) {
          const peerAlert: TaskReminderAlert = {
            taskId: newTask.id,
            title: `Info Tugas Produksi Tim`,
            body: `${assignee.name} mendapat tugas dari ${newTask.createdBy}: ${itemsSummary || newTask.title} (Hanya Lihat)`,
            assigneeName: assignee.name,
            deadline: newTask.deadline,
            priority: newTask.priority,
            triggeredAt: new Date().toISOString(),
            kind: 'production-peer-info',
          };
          const peerRes = await dispatchWebPushNotifications(
            {
              title: peerAlert.title,
              body: peerAlert.body,
              tag: `elcraft-task-peer-${newTask.id}`,
              url: '/?tab=tugas',
              taskId: newTask.id,
              kind: 'production-peer-info',
            },
            peerIds
          );
          peerPushSentCount = peerRes.sentCount;
          broadcastTaskReminderAlert(peerAlert, peerIds);
        }
      }

      res.status(201).json({
        task: newTask,
        activities: store.activities.slice(0, 60),
        pushSentCount: pushResult.sentCount,
        totalPushTargets: pushResult.totalTargets,
        peerPushSentCount,
      });
    }
  );

  // Employee self-submitted production stock proposal (assigned strictly to self, starts unchecked until employee ticks for ACC)
  app.post(
    '/api/tasks/self-production',
    requireAuth,
    requireRoles(['produksi', 'konten', 'gudang']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      if (!actor) {
        res.status(404).json({ error: 'Data karyawan tidak ditemukan.' });
        return;
      }

      const rawItems = Array.isArray(req.body?.productionItems) ? req.body.productionItems : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 produk beserta jumlah pcs.' });
        return;
      }
      if (rawItems.length > 50) {
        res.status(400).json({ error: 'Maksimal 50 baris produk dalam satu pengajuan.' });
        return;
      }

      const seenIds = new Set<string>();
      const parsedItems: ProductionTaskItem[] = [];
      for (let i = 0; i < rawItems.length; i += 1) {
        const entry = rawItems[i] as { productId?: unknown; productName?: unknown; qty?: unknown } | null;
        if (!entry || typeof entry !== 'object') continue;
        const reqProductId = sanitizeText(entry.productId, 64);
        const reqProductName = sanitizeText(entry.productName, 100);
        const qtyNum = Number(entry.qty);
        if ((!reqProductId && !reqProductName) || !Number.isFinite(qtyNum) || qtyNum <= 0) {
          res.status(400).json({
            error: `Baris produk ke-${i + 1} harus memilih produk dan memiliki jumlah lebih dari 0.`,
          });
          return;
        }
        const matchedProduct =
          (reqProductId ? store.products.find((p) => p.id === reqProductId) : undefined) ||
          (reqProductName
            ? store.products.find(
                (p) => p.name.trim().toLowerCase() === reqProductName.toLowerCase()
              )
            : undefined);
        if (!matchedProduct) {
          res.status(400).json({
            error: `Produk pada baris ke-${i + 1} harus dipilih dari data Master Produk.`,
          });
          return;
        }
        if (seenIds.has(matchedProduct.id)) {
          res.status(400).json({
            error: `Produk "${matchedProduct.name}" dipilih lebih dari sekali. Gabungkan jumlah pcs-nya.`,
          });
          return;
        }
        seenIds.add(matchedProduct.id);
        parsedItems.push({
          id: `pti-${Date.now()}-${i}-${Math.floor(Math.random() * 1000)}`,
          productId: matchedProduct.id,
          productName: matchedProduct.name,
          qty: Math.min(100000, Math.round(qtyNum)),
          completed: false,
          accStatus: 'none',
        });
      }

      if (parsedItems.length === 0) {
        res.status(400).json({ error: 'Daftar produk tidak valid.' });
        return;
      }

      const rawDeadline = sanitizeText(req.body?.deadline, 20);
      const deadline = /^\d{4}-\d{2}-\d{2}$/.test(rawDeadline)
        ? rawDeadline
        : new Date().toISOString().slice(0, 10);
      const description = sanitizeText(req.body?.description, 400);
      const itemsSummary = formatProductionItemsSummary(parsedItems, 110);
      const title = `Pengajuan Stok: ${itemsSummary}`.slice(0, 140);

      const newTask: Task = {
        id: `TSK-${100 + store.tasks.length + Math.floor(Math.random() * 90 + 1)}`,
        title,
        description: description || undefined,
        taskType: 'produksi',
        assigneeId: actor.id,
        assigneeName: actor.name,
        assigneeAvatar: actor.avatarUrl,
        assigneeRole: actor.userRole,
        productionItems: parsedItems,
        priority: 'Medium',
        deadline,
        status: 'proses',
        progressPercent: 0,
        accStatus: 'none',
        createdBy: actor.name,
        selfSubmitted: true,
        createdAt: new Date().toISOString(),
        reminderEnabled: false,
      };

      store.tasks.unshift(newTask);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor.name,
        avatarUrl: actor.avatarUrl,
        action: 'Mengajukan pembuatan stok',
        target: newTask.title,
        timestamp: 'Baru saja',
        statusType: 'proses',
      });
      saveStore(store);
      broadcastRealtimeUpdate('task-created');

      res.status(201).json({
        task: newTask,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  app.patch('/api/tasks/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const taskId = sanitizeText(req.params.id, 64);
    const taskIdx = store.tasks.findIndex((t) => t.id === taskId);
    if (taskIdx === -1) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }

    const task = store.tasks[taskIdx];
    const isManager = req.authUser!.role === 'owner' || req.authUser!.role === 'admin';
    const isProdTask = isProductionTaskRecord(task, store.employees);

    if (!isManager && isProdTask) {
      res.status(403).json({
        error:
          'Tugas produksi tidak dapat diubah melalui rute ini. Karyawan penerima cukup mencentang item produk selesai tanpa mengunggah foto.',
      });
      return;
    }

    if (!isManager && task.assigneeId !== req.authUser!.userId) {
      res.status(403).json({ error: 'Anda hanya dapat memperbarui tugas milik Anda sendiri.' });
      return;
    }

    const actor = store.employees.find((e) => e.id === req.authUser!.userId);
    const nowIso = new Date().toISOString();

    let nextStatus = VALID_STATUSES.includes(req.body?.status)
      ? (req.body.status as TaskStatus)
      : task.status;
    const nextProductionItems = Array.isArray(task.productionItems)
      ? task.productionItems.map((it) => ({ ...it }))
      : undefined;
    const nextAccStatus = task.accStatus;
    const nextAccReviewedAt = task.accReviewedAt;
    const nextAccReviewedBy = task.accReviewedBy;

    const toggleItemId = sanitizeText(req.body?.toggleItemId, 64);
    if (isProdTask && toggleItemId) {
      res.status(400).json({
        error:
          'Item tugas produksi dicentang oleh karyawan produksi, lalu disetujui menggunakan tombol ACC oleh Owner/Admin.',
      });
      return;
    }

    if (isManager && isProdTask && req.body?.status !== undefined && nextStatus !== task.status) {
      if (nextStatus === 'selesai') {
        res.status(400).json({
          error:
            'Gunakan tombol ACC pada item yang sudah dicentang karyawan agar hasil produksi otomatis tercatat.',
        });
        return;
      }
      if (task.status === 'selesai') {
        res.status(400).json({
          error: 'Tugas produksi yang sudah di-ACC selesai tidak dapat dibuka kembali secara langsung.',
        });
        return;
      }
    }

    let proofPhotoUrl = task.proofPhotoUrl;
    if (req.body?.proofPhotoDataUrl) {
      const saved = savePhotoToObjectStorage(req.body.proofPhotoDataUrl, 'tasks');
      if (!saved) {
        res.status(400).json({ error: 'Foto bukti tugas harus JPEG/PNG maksimal 1.2 MB.' });
        return;
      }
      proofPhotoUrl = saved;
    }

    let proofLink = task.proofLink;
    if (typeof req.body?.proofLink === 'string') {
      const linkTrim = req.body.proofLink.trim().slice(0, 300);
      if (linkTrim && !/^https?:\/\//i.test(linkTrim)) {
        res.status(400).json({ error: 'Tautan dokumen bukti harus dimulai dengan http:// atau https://.' });
        return;
      }
      proofLink = linkTrim || undefined;
    }

    // Reminder schedule updates (Owner / Admin only)
    let reminderEnabled = task.reminderEnabled;
    let reminderAt = task.reminderAt;
    let reminderChannelPush = task.reminderChannelPush;
    let reminderChannelWhatsapp = task.reminderChannelWhatsapp;
    let reminderTarget = task.reminderTarget;
    let reminderSentAt = task.reminderSentAt;

    if (isManager && req.body?.reminderEnabled !== undefined) {
      reminderEnabled = Boolean(req.body.reminderEnabled);
      if (reminderEnabled) {
        const rawAt = sanitizeText(req.body?.reminderAt, 48);
        const parsedAt = rawAt && !Number.isNaN(Date.parse(rawAt)) ? new Date(rawAt).toISOString() : '';
        if (!parsedAt) {
          res.status(400).json({ error: 'Waktu pengingat tidak valid.' });
          return;
        }
        if (parsedAt !== task.reminderAt || req.body?.resetReminderSent) {
          reminderSentAt = undefined;
        }
        reminderAt = parsedAt;
        reminderChannelPush =
          req.body?.reminderChannelPush !== undefined ? Boolean(req.body.reminderChannelPush) : true;
        reminderChannelWhatsapp =
          req.body?.reminderChannelWhatsapp !== undefined ? Boolean(req.body.reminderChannelWhatsapp) : true;
        reminderTarget = VALID_REMINDER_TARGETS.includes(req.body?.reminderTarget)
          ? (req.body.reminderTarget as ReminderTarget)
          : task.reminderTarget || 'assignee';
      } else {
        reminderAt = undefined;
        reminderSentAt = undefined;
      }
    }

    const computedProgress =
      nextProductionItems && nextProductionItems.length > 0
        ? Math.round(
            (nextProductionItems.filter((it) => it.completed).length / nextProductionItems.length) * 100
          )
        : nextStatus === 'selesai'
        ? 100
        : nextStatus === 'terlambat'
        ? 40
        : 50;

    const updatedTask: Task = {
      ...task,
      taskType: isProdTask ? 'produksi' : task.taskType || 'umum',
      status: nextStatus,
      progressPercent: computedProgress,
      productionItems: nextProductionItems,
      accStatus: nextAccStatus,
      accReviewedAt: nextAccReviewedAt,
      accReviewedBy: nextAccReviewedBy,
      proofPhotoUrl,
      proofLink,
      completedAt: nextStatus === 'selesai' ? task.completedAt || nowIso : undefined,
      reminderEnabled,
      reminderAt,
      reminderChannelPush,
      reminderChannelWhatsapp,
      reminderTarget,
      reminderSentAt,
    };
    store.tasks[taskIdx] = updatedTask;

    const isReminderOnlyUpdate =
      req.body?.reminderEnabled !== undefined && req.body?.status === undefined;
    store.activities.unshift({
      id: `act-${Date.now()}`,
      user: actor?.name || task.assigneeName,
      avatarUrl: actor?.avatarUrl || task.assigneeAvatar,
      action: isReminderOnlyUpdate
        ? reminderEnabled
          ? 'Menjadwalkan pengingat tugas'
          : 'Menonaktifkan pengingat tugas'
        : nextStatus === 'selesai'
        ? 'Menyelesaikan tugas'
        : nextStatus === 'terlambat'
        ? 'Menandai tugas terlambat'
        : 'Memperbarui status tugas',
      target: task.title,
      timestamp: 'Baru saja',
      statusType: nextStatus,
    });
    saveStore(store);
    broadcastRealtimeUpdate('task-updated');

    res.json({ task: updatedTask, activities: store.activities.slice(0, 60) });
  });

  // Assigned production employee ticks/unticks each product item (or legacy whole task)
  app.post('/api/tasks/:id/toggle-item', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const taskId = sanitizeText(req.params.id, 64);
    const taskIdx = store.tasks.findIndex((t) => t.id === taskId);
    if (taskIdx === -1) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }

    const task = store.tasks[taskIdx];
    if (!isProductionTaskRecord(task, store.employees)) {
      res.status(400).json({ error: 'Fitur centang per produk khusus untuk tugas produksi.' });
      return;
    }

    if (task.assigneeId !== req.authUser!.userId) {
      res.status(403).json({
        error: 'Hanya karyawan penerima tugas yang dapat mencentang item produk selesai.',
      });
      return;
    }

    const actor = store.employees.find((e) => e.id === req.authUser!.userId);
    const actorName = actor?.name || task.assigneeName;
    const nowIso = new Date().toISOString();
    const hasItems = Array.isArray(task.productionItems) && task.productionItems.length > 0;
    const itemId = sanitizeText(req.body?.itemId, 64);
    const requestedCompleted =
      typeof req.body?.completed === 'boolean' ? req.body.completed : undefined;

    let updatedTask: Task;
    let shouldNotifyManagers = false;
    let notifyLabel = task.title;
    let notifyTagSuffix = 'legacy';
    let activityAction = '';

    if (hasItems) {
      if (!itemId) {
        res.status(400).json({ error: 'Pilih item produk yang ingin dicentang.' });
        return;
      }
      const nextItems = task.productionItems!.map((it) => ({ ...it }));
      const targetIdx = nextItems.findIndex((it) => it.id === itemId);
      if (targetIdx === -1) {
        res.status(404).json({ error: 'Item produk tidak ditemukan pada tugas ini.' });
        return;
      }

      const targetItem = nextItems[targetIdx];
      const effAcc = getEffectiveItemAccStatus(targetItem, task);
      if (effAcc === 'approved') {
        res.status(403).json({
          error: 'Item produk ini sudah di-ACC oleh Owner/Admin dan tidak dapat diubah lagi.',
        });
        return;
      }

      const nextCompleted =
        requestedCompleted !== undefined ? requestedCompleted : !targetItem.completed;
      if (nextCompleted === targetItem.completed && (!nextCompleted || effAcc === 'pending')) {
        res.json({
          task,
          activities: store.activities.slice(0, 60),
          notifiedManagers: 0,
          pushSentCount: 0,
        });
        return;
      }

      nextItems[targetIdx] = {
        ...targetItem,
        completed: nextCompleted,
        completedAt: nextCompleted ? nowIso : undefined,
        completedBy: nextCompleted ? actorName : undefined,
        accStatus: nextCompleted ? 'pending' : 'none',
        accReviewNote: nextCompleted ? undefined : targetItem.accReviewNote,
      };

      const summary = recomputeProductionTaskSummary(task, nextItems, nowIso);
      updatedTask = {
        ...task,
        taskType: 'produksi',
        assigneeRole: task.assigneeRole || 'produksi',
        productionItems: nextItems,
        status: summary.status,
        accStatus: summary.accStatus,
        progressPercent: summary.progressPercent,
        completedAt: summary.completedAt,
        accRequestedAt: nextCompleted ? nowIso : task.accRequestedAt,
        accRequestedBy: nextCompleted ? actorName : task.accRequestedBy,
      };

      notifyLabel = `${targetItem.productName} (${targetItem.qty} pcs)`;
      notifyTagSuffix = targetItem.id;
      shouldNotifyManagers = nextCompleted;
      activityAction = nextCompleted
        ? `Mencentang selesai ${notifyLabel}`
        : `Membatalkan centang ${notifyLabel}`;
    } else {
      if (task.status === 'selesai' || task.accStatus === 'approved') {
        res.status(403).json({
          error: 'Tugas ini sudah di-ACC selesai oleh Owner/Admin dan tidak dapat diubah lagi.',
        });
        return;
      }
      const nextCompleted =
        requestedCompleted !== undefined ? requestedCompleted : task.accStatus !== 'pending';
      if (
        (nextCompleted && task.accStatus === 'pending') ||
        (!nextCompleted && task.accStatus !== 'pending')
      ) {
        res.json({
          task,
          activities: store.activities.slice(0, 60),
          notifiedManagers: 0,
          pushSentCount: 0,
        });
        return;
      }
      updatedTask = {
        ...task,
        taskType: 'produksi',
        assigneeRole: 'produksi',
        accStatus: nextCompleted ? 'pending' : 'none',
        accRequestedAt: nextCompleted ? nowIso : undefined,
        accRequestedBy: nextCompleted ? actorName : undefined,
        accReviewNote: nextCompleted ? undefined : task.accReviewNote,
      };
      shouldNotifyManagers = nextCompleted;
      activityAction = nextCompleted
        ? 'Mencentang selesai tugas produksi'
        : 'Membatalkan centang tugas produksi';
    }

    store.tasks[taskIdx] = updatedTask;
    store.activities.unshift({
      id: `act-${Date.now()}`,
      user: actorName,
      avatarUrl: actor?.avatarUrl || task.assigneeAvatar,
      action: activityAction,
      target: task.title,
      timestamp: 'Baru saja',
      statusType: updatedTask.status,
    });
    saveStore(store);
    broadcastRealtimeUpdate('task-item-toggled');

    let notifiedManagers = 0;
    let pushSentCount = 0;

    if (shouldNotifyManagers) {
      const managerIds = store.employees
        .filter(
          (e) =>
            (e.userRole === 'owner' || e.userRole === 'admin') &&
            e.accountStatus === 'active' &&
            e.notificationsEnabled !== false
        )
        .map((e) => e.id);
      notifiedManagers = managerIds.length;

      const accAlert: TaskReminderAlert = {
        taskId: updatedTask.id,
        title: `Selesai Dikerjakan: ${actorName}`,
        body: `${actorName} mencentang selesai ${notifyLabel}. Silakan cek dan klik ACC.`,
        assigneeName: actorName,
        requesterName: actorName,
        deadline: updatedTask.deadline,
        priority: updatedTask.priority,
        triggeredAt: nowIso,
        kind: 'acc-request',
      };

      if (managerIds.length > 0) {
        const pushRes = await dispatchWebPushNotifications(
          {
            title: accAlert.title,
            body: accAlert.body,
            tag: `elcraft-task-acc-${updatedTask.id}-${notifyTagSuffix}-${Date.now()}`,
            url: `/?tab=tugas&speakTaskId=${encodeURIComponent(updatedTask.id)}&assignee=${encodeURIComponent(actorName)}&kind=acc-request`,
            taskId: updatedTask.id,
            kind: 'acc-request',
          },
          managerIds
        );
        pushSentCount = pushRes.sentCount;
        broadcastTaskReminderAlert(accAlert, managerIds);
      }

      const settings = createDefaultReminderSettings(store.reminderSettings);
      const gateway = getWhatsappGatewayStatus();
      if (gateway.configured && settings.autoWhatsappEnabled && settings.ownerWhatsapp) {
        const waMsg = [
          '*[Item Tugas Produksi Selesai — elcraft karyawan]*',
          `Karyawan: ${actorName}`,
          `Tugas: ${updatedTask.title}`,
          hasItems ? `Item Dicentang: ${notifyLabel}` : '',
          'Silakan periksa hasil produksi dan klik ACC di aplikasi.',
        ]
          .filter(Boolean)
          .join('\n');
        await sendWhatsappViaServerGateway(settings.ownerWhatsapp, waMsg);
      }
    }

    res.json({
      task: updatedTask,
      activities: store.activities.slice(0, 60),
      notifiedManagers,
      pushSentCount,
    });
  });

  // Legacy ACC completion request endpoint (retained strictly for old production tasks without items)
  app.post('/api/tasks/:id/request-acc', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const taskId = sanitizeText(req.params.id, 64);
    const taskIdx = store.tasks.findIndex((t) => t.id === taskId);
    if (taskIdx === -1) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }

    const task = store.tasks[taskIdx];
    if (!isProductionTaskRecord(task, store.employees)) {
      res.status(400).json({ error: 'Pengajuan ACC khusus untuk tugas karyawan produksi.' });
      return;
    }

    if (task.assigneeId !== req.authUser!.userId) {
      res.status(403).json({
        error: 'Anda hanya dapat memperbarui tugas produksi milik Anda sendiri.',
      });
      return;
    }

    if (Array.isArray(task.productionItems) && task.productionItems.length > 0) {
      res.status(400).json({
        error:
          'Silakan centang langsung setiap item produk pada daftar tugas ketika selesai. Owner/Admin akan otomatis menerima notifikasi.',
      });
      return;
    }

    if (task.status === 'selesai') {
      res.status(400).json({ error: 'Tugas ini sudah di-ACC selesai oleh Owner/Admin.' });
      return;
    }

    if (task.accStatus === 'pending') {
      res.status(409).json({ error: 'Tugas ini sudah ditandai selesai dan menunggu ACC.' });
      return;
    }

    const note = sanitizeText(req.body?.note, 300);
    const actor = store.employees.find((e) => e.id === req.authUser!.userId);
    const requesterName = actor?.name || task.assigneeName;
    const nowIso = new Date().toISOString();

    const updatedTask: Task = {
      ...task,
      taskType: 'produksi',
      assigneeRole: 'produksi',
      accStatus: 'pending',
      accRequestedAt: nowIso,
      accRequestedBy: requesterName,
      accRequestNote: note || undefined,
      accReviewNote: undefined,
    };
    store.tasks[taskIdx] = updatedTask;

    store.activities.unshift({
      id: `act-${Date.now()}`,
      user: requesterName,
      avatarUrl: actor?.avatarUrl || task.assigneeAvatar,
      action: 'Mencentang selesai tugas produksi',
      target: note ? `${task.title} — ${note}` : task.title,
      timestamp: 'Baru saja',
      statusType: task.status,
    });
    saveStore(store);
    broadcastRealtimeUpdate('task-acc-requested');

    const managerIds = store.employees
      .filter(
        (e) =>
          (e.userRole === 'owner' || e.userRole === 'admin') &&
          e.accountStatus === 'active' &&
          e.notificationsEnabled !== false
      )
      .map((e) => e.id);

    const accAlert: TaskReminderAlert = {
      taskId: updatedTask.id,
      title: `Selesai Dikerjakan: ${requesterName}`,
      body: `${requesterName} menandai tugas "${task.title}" sudah selesai.${note ? ` Catatan: ${note}` : ''}`,
      assigneeName: requesterName,
      requesterName,
      deadline: updatedTask.deadline,
      priority: updatedTask.priority,
      triggeredAt: nowIso,
      kind: 'acc-request',
    };

    let pushSentCount = 0;
    if (managerIds.length > 0) {
      const pushRes = await dispatchWebPushNotifications(
        {
          title: accAlert.title,
          body: accAlert.body,
          tag: `elcraft-task-acc-${updatedTask.id}-${Date.now()}`,
          url: `/?tab=tugas&speakTaskId=${encodeURIComponent(updatedTask.id)}&assignee=${encodeURIComponent(requesterName)}&kind=acc-request`,
          taskId: updatedTask.id,
          kind: 'acc-request',
        },
        managerIds
      );
      pushSentCount = pushRes.sentCount;
      broadcastTaskReminderAlert(accAlert, managerIds);
    }

    res.json({
      task: updatedTask,
      activities: store.activities.slice(0, 60),
      notifiedManagers: managerIds.length,
      pushSentCount,
    });
  });

  // Owner / Admin approves (ACC) or requests revision per checked item or batch (all pending items)
  app.post(
    '/api/tasks/:id/review-acc',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const taskId = sanitizeText(req.params.id, 64);
      const taskIdx = store.tasks.findIndex((t) => t.id === taskId);
      if (taskIdx === -1) {
        res.status(404).json({ error: 'Tugas tidak ditemukan.' });
        return;
      }

      const task = store.tasks[taskIdx];
      if (!isProductionTaskRecord(task, store.employees)) {
        res.status(400).json({ error: 'Tinjauan ACC khusus untuk tugas karyawan produksi.' });
        return;
      }

      const decision =
        req.body?.decision === 'approve'
          ? 'approve'
          : req.body?.decision === 'reject'
          ? 'reject'
          : '';
      if (!decision) {
        res.status(400).json({ error: 'Keputusan ACC harus berupa approve atau reject.' });
        return;
      }

      const itemId = sanitizeText(req.body?.itemId, 64);
      const note = sanitizeText(req.body?.note, 300);
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const reviewerName = actor?.name || 'Admin';
      const nowIso = new Date().toISOString();
      const hasItems = Array.isArray(task.productionItems) && task.productionItems.length > 0;
      const createdProductionRecords: ProductionRecord[] = [];
      let updatedTask: Task;
      let reviewedLabel = task.title;

      if (hasItems) {
        const nextItems = task.productionItems!.map((it) => ({ ...it }));
        let targetIndices: number[] = [];

        if (itemId) {
          const idx = nextItems.findIndex((it) => it.id === itemId);
          if (idx === -1) {
            res.status(404).json({ error: 'Item produk tidak ditemukan pada tugas ini.' });
            return;
          }
          const targetItem = nextItems[idx];
          const effAcc = getEffectiveItemAccStatus(targetItem, task);
          if (decision === 'approve' && effAcc === 'approved') {
            res.status(409).json({ error: 'Item produk ini sudah di-ACC sebelumnya.' });
            return;
          }
          if (decision === 'reject' && effAcc === 'approved') {
            res.status(400).json({ error: 'Item produk yang sudah di-ACC tidak dapat diminta revisi.' });
            return;
          }
          if (!targetItem.completed) {
            res.status(400).json({ error: 'Item produk ini belum dicentang selesai oleh karyawan.' });
            return;
          }
          targetIndices = [idx];
          reviewedLabel = `${targetItem.productName} (${targetItem.qty} pcs)`;
        } else {
          targetIndices = nextItems
            .map((it, idx) =>
              it.completed && getEffectiveItemAccStatus(it, task) === 'pending' ? idx : -1
            )
            .filter((idx) => idx !== -1);
          if (targetIndices.length === 0) {
            res.status(400).json({ error: 'Tidak ada item yang sedang menunggu ACC pada tugas ini.' });
            return;
          }
          reviewedLabel = formatProductionItemsSummary(
            targetIndices.map((idx) => nextItems[idx]),
            110
          );
        }

        for (const idx of targetIndices) {
          const it = nextItems[idx];
          if (decision === 'approve') {
            it.accStatus = 'approved';
            it.accReviewedAt = nowIso;
            it.accReviewedBy = reviewerName;
            it.accReviewNote = note || undefined;
            const created = createProductionRecordForAccItem(store, task, it, reviewerName, nowIso);
            if (created) createdProductionRecords.push(created);
          } else {
            it.completed = false;
            it.completedAt = undefined;
            it.completedBy = undefined;
            it.accStatus = 'rejected';
            it.accReviewedAt = nowIso;
            it.accReviewedBy = reviewerName;
            it.accReviewNote = note || undefined;
          }
        }

        const summary = recomputeProductionTaskSummary(task, nextItems, nowIso);
        updatedTask = {
          ...task,
          taskType: 'produksi',
          assigneeRole: task.assigneeRole || 'produksi',
          productionItems: nextItems,
          status: summary.status,
          accStatus: summary.accStatus,
          progressPercent: summary.progressPercent,
          completedAt: summary.completedAt,
          accReviewedAt: nowIso,
          accReviewedBy: reviewerName,
          accReviewNote:
            decision === 'reject'
              ? note || task.accReviewNote
              : summary.accStatus === 'approved'
              ? note || undefined
              : task.accReviewNote,
        };
      } else {
        if (decision === 'approve') {
          if (task.status === 'selesai') {
            res.status(409).json({ error: 'Tugas ini sudah di-ACC selesai.' });
            return;
          }
          updatedTask = {
            ...task,
            taskType: 'produksi',
            status: 'selesai',
            progressPercent: 100,
            completedAt: nowIso,
            accStatus: 'approved',
            accReviewedAt: nowIso,
            accReviewedBy: reviewerName,
            accReviewNote: note || undefined,
          };
        } else {
          if (task.status === 'selesai') {
            res.status(400).json({ error: 'Tugas yang sudah di-ACC selesai tidak dapat diminta revisi.' });
            return;
          }
          updatedTask = {
            ...task,
            taskType: 'produksi',
            status: task.status === 'terlambat' ? 'terlambat' : 'proses',
            progressPercent: 50,
            completedAt: undefined,
            accStatus: 'rejected',
            accReviewedAt: nowIso,
            accReviewedBy: reviewerName,
            accReviewNote: note || undefined,
          };
        }
      }

      store.tasks[taskIdx] = updatedTask;
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: reviewerName,
        avatarUrl: actor?.avatarUrl || task.assigneeAvatar,
        action:
          decision === 'approve'
            ? `ACC hasil produksi ${task.assigneeName}: ${reviewedLabel}`
            : `Meminta revisi ${task.assigneeName}: ${reviewedLabel}`,
        target: note ? `${task.title} — ${note}` : task.title,
        timestamp: 'Baru saja',
        statusType: updatedTask.status,
      });
      saveStore(store);
      broadcastRealtimeUpdate(
        createdProductionRecords.length > 0 ? 'task-acc-reviewed-production' : 'task-acc-reviewed'
      );

      const assigneeEmp = store.employees.find((e) => e.id === task.assigneeId);
      if (
        assigneeEmp &&
        assigneeEmp.accountStatus === 'active' &&
        assigneeEmp.notificationsEnabled !== false
      ) {
        const kind: TaskAlertKind = decision === 'approve' ? 'acc-approved' : 'acc-rejected';
        const resultAlert: TaskReminderAlert = {
          taskId: updatedTask.id,
          title: decision === 'approve' ? 'Hasil Produksi Di-ACC' : 'Perlu Revisi Produksi',
          body:
            decision === 'approve'
              ? `${reviewerName} menyetujui (ACC): ${reviewedLabel}.${
                  createdProductionRecords.length > 0 ? ' Tercatat di Daftar Hasil Produksi.' : ''
                }`
              : `${reviewerName} meminta revisi untuk ${reviewedLabel}${note ? `: ${note}` : '.'}`,
          assigneeName: updatedTask.assigneeName,
          deadline: updatedTask.deadline,
          priority: updatedTask.priority,
          triggeredAt: nowIso,
          kind,
        };
        await dispatchWebPushNotifications(
          {
            title: resultAlert.title,
            body: resultAlert.body,
            tag: `elcraft-task-${kind}-${updatedTask.id}-${Date.now()}`,
            url: '/?tab=tugas',
            taskId: updatedTask.id,
            kind,
          },
          [assigneeEmp.id]
        );
        broadcastTaskReminderAlert(resultAlert, [assigneeEmp.id]);
      }

      res.json({
        task: updatedTask,
        activities: store.activities.slice(0, 60),
        createdProductionRecords,
      });
    }
  );

  app.delete('/api/tasks/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const taskId = sanitizeText(req.params.id, 64);
    const idx = store.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }
    const target = store.tasks[idx];
    const isManager = req.authUser!.role === 'owner' || req.authUser!.role === 'admin';
    if (!isManager) {
      const isOwnProposal =
        target.selfSubmitted === true && target.assigneeId === req.authUser!.userId;
      const hasApprovedItem =
        target.status === 'selesai' ||
        target.accStatus === 'approved' ||
        (Array.isArray(target.productionItems) &&
          target.productionItems.some((it) => getEffectiveItemAccStatus(it, target) === 'approved'));
      if (!isOwnProposal) {
        res.status(403).json({ error: 'Hanya Owner atau Admin yang dapat menghapus tugas ini.' });
        return;
      }
      if (hasApprovedItem) {
        res.status(403).json({
          error: 'Pengajuan yang sudah di-ACC tidak dapat dibatalkan.',
        });
        return;
      }
    }
    const [removed] = store.tasks.splice(idx, 1);
    saveStore(store);
    broadcastRealtimeUpdate('task-deleted');

    res.json({ removed, activities: store.activities.slice(0, 60) });
  });

  // =========================================================================
  // Google Drive Central Server Sync (leoiainjember15@gmail.com)
  // =========================================================================
  const extractDriveAccessToken = (req: Request): string => {
    const rawGoogle = req.headers['x-google-access-token'];
    if (typeof rawGoogle === 'string' && rawGoogle.trim()) {
      return rawGoogle.trim();
    }
    const raw = req.headers['x-drive-access-token'];
    return typeof raw === 'string' ? raw.trim() : '';
  };

  interface DriveUserInfo {
    displayName?: string;
    emailAddress?: string;
    photoLink?: string;
  }

  interface DriveFileSummary {
    id: string;
    name: string;
    modifiedTime?: string;
    webViewLink?: string;
    parents?: string[];
  }

  function classifyGoogleApiError(
    status: number,
    reason: string | undefined,
    rawMessage: string | undefined,
    serviceName: 'Google Drive' | 'Google Calendar'
  ): {
    needsAuth: boolean;
    scopeMissing: boolean;
    apiDisabled: boolean;
    message: string;
  } {
    const r = (reason || '').toLowerCase();
    const m = (rawMessage || '').toLowerCase();

    if (
      r === 'insufficientpermissions' ||
      r === 'access_token_scope_insufficient' ||
      m.includes('insufficient authentication scopes') ||
      m.includes('insufficient permission')
    ) {
      return {
        needsAuth: true,
        scopeMissing: true,
        apiDisabled: false,
        message: `Izin ${serviceName} belum dicentang saat masuk Google. Klik "Minta Ulang Izin Google" lalu centang kotak izin ${serviceName}.`,
      };
    }

    if (
      r === 'accessnotconfigured' ||
      r === 'service_disabled' ||
      m.includes('has not been used in project') ||
      m.includes('it is disabled')
    ) {
      return {
        needsAuth: false,
        scopeMissing: false,
        apiDisabled: true,
        message: `Layanan ${serviceName} API belum aktif pada proyek Google Cloud aplikasi ini.`,
      };
    }

    if (status === 401 || r === 'autherror' || r === 'unauthenticated') {
      return {
        needsAuth: true,
        scopeMissing: false,
        apiDisabled: false,
        message: `Sesi ${serviceName} sudah kedaluwarsa (token Google berlaku sekitar 1 jam). Silakan klik "Sign in with Google" ulang.`,
      };
    }

    if (status === 403) {
      return {
        needsAuth: true,
        scopeMissing: true,
        apiDisabled: false,
        message: `Akses ${serviceName} ditolak Google${rawMessage ? ` (${rawMessage})` : ''}. Klik "Minta Ulang Izin Google", pastikan akun Google benar, dan centang izin ${serviceName}.`,
      };
    }

    return {
      needsAuth: false,
      scopeMissing: false,
      apiDisabled: false,
      message: rawMessage || `Gagal menghubungi ${serviceName}. Silakan coba lagi.`,
    };
  }

  async function driveFetchJson<T>(
    url: string,
    driveToken: string,
    init?: RequestInit
  ): Promise<{
    ok: boolean;
    status: number;
    data?: T;
    errorMessage?: string;
    errorReason?: string;
  }> {
    let res: globalThis.Response;
    try {
      res = await fetch(url, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(25000),
        headers: {
          Authorization: `Bearer ${driveToken}`,
          ...(init?.headers || {}),
        },
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      return {
        ok: false,
        status: isTimeout ? 504 : 502,
        errorReason: isTimeout ? 'timeout' : 'network_error',
        errorMessage: isTimeout
          ? 'Permintaan ke Google terlalu lama (timeout). Periksa koneksi lalu coba lagi.'
          : 'Gagal terhubung ke server Google. Periksa koneksi internet lalu coba lagi.',
      };
    }

    if (!res.ok) {
      let errorMessage = `Google API HTTP ${res.status}`;
      let errorReason: string | undefined;
      try {
        const errJson = (await res.json()) as {
          error?: {
            message?: string;
            status?: string;
            errors?: Array<{ reason?: string; message?: string }>;
            details?: Array<{ reason?: string }>;
          };
        };
        if (errJson?.error?.message) {
          errorMessage = errJson.error.message;
        }
        errorReason =
          errJson?.error?.details?.find((d) => typeof d?.reason === 'string')?.reason ||
          errJson?.error?.errors?.find((e) => typeof e?.reason === 'string')?.reason ||
          errJson?.error?.status;
      } catch {
        // ignore parse error
      }
      return { ok: false, status: res.status, errorMessage, errorReason };
    }

    try {
      const data = (await res.json()) as T;
      return { ok: true, status: res.status, data };
    } catch {
      return {
        ok: false,
        status: 502,
        errorReason: 'invalid_json',
        errorMessage: 'Respons dari server Google tidak dapat dibaca.',
      };
    }
  }

  async function verifyGoogleUserInfo(googleToken: string): Promise<{
    ok: boolean;
    status: number;
    user?: DriveUserInfo;
    errorMessage?: string;
    errorReason?: string;
  }> {
    const res = await driveFetchJson<{
      name?: string;
      email?: string;
      picture?: string;
    }>('https://www.googleapis.com/oauth2/v3/userinfo', googleToken);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        errorMessage: res.errorMessage,
        errorReason: res.errorReason,
      };
    }
    return {
      ok: true,
      status: 200,
      user: {
        displayName: res.data?.name,
        emailAddress: res.data?.email,
        photoLink: res.data?.picture,
      },
    };
  }

  async function verifyDriveTokenAndUser(driveToken: string): Promise<{
    ok: boolean;
    status: number;
    user?: DriveUserInfo;
    needsAuth?: boolean;
    scopeMissing?: boolean;
    apiDisabled?: boolean;
    errorMessage?: string;
  }> {
    const res = await driveFetchJson<{ user?: DriveUserInfo }>(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)',
      driveToken
    );
    if (!res.ok) {
      const classified = classifyGoogleApiError(
        res.status,
        res.errorReason,
        res.errorMessage,
        'Google Drive'
      );
      if (res.status === 403 && !classified.apiDisabled) {
        const filesProbe = await driveFetchJson<{ files?: Array<{ id?: string }> }>(
          'https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)',
          driveToken
        );
        if (filesProbe.ok) {
          const userInfo = await verifyGoogleUserInfo(driveToken);
          return { ok: true, status: 200, user: userInfo.user };
        }
      }
      return {
        ok: false,
        status: res.status,
        needsAuth: classified.needsAuth,
        scopeMissing: classified.scopeMissing,
        apiDisabled: classified.apiDisabled,
        errorMessage: classified.message,
      };
    }
    return { ok: true, status: 200, user: res.data?.user };
  }

  async function findCentralFolder(
    driveToken: string,
    preferredFolderId?: string
  ): Promise<DriveFileSummary | null> {
    if (preferredFolderId) {
      const check = await driveFetchJson<DriveFileSummary & { trashed?: boolean }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(preferredFolderId)}?fields=id,name,trashed`,
        driveToken
      );
      if (check.ok && check.data && !check.data.trashed) {
        return check.data;
      }
    }

    const q = encodeURIComponent(
      `name = '${DEFAULT_DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const listRes = await driveFetchJson<{ files?: DriveFileSummary[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`,
      driveToken
    );
    if (listRes.ok && listRes.data?.files && listRes.data.files.length > 0) {
      return listRes.data.files[0];
    }
    return null;
  }

  async function findOrCreateCentralFolder(
    driveToken: string,
    preferredFolderId?: string
  ): Promise<DriveFileSummary> {
    const existing = await findCentralFolder(driveToken, preferredFolderId);
    if (existing) return existing;

    const created = await driveFetchJson<DriveFileSummary>(
      'https://www.googleapis.com/drive/v3/files?fields=id,name,modifiedTime',
      driveToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: DEFAULT_DRIVE_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      }
    );
    if (!created.ok || !created.data) {
      throw new Error(created.errorMessage || 'Gagal membuat folder server di Google Drive.');
    }
    return created.data;
  }

  async function findCentralDbFile(
    driveToken: string,
    preferredFileId?: string,
    folderId?: string
  ): Promise<DriveFileSummary | null> {
    if (preferredFileId) {
      const check = await driveFetchJson<DriveFileSummary & { trashed?: boolean }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(preferredFileId)}?fields=id,name,modifiedTime,webViewLink,parents,trashed`,
        driveToken
      );
      if (check.ok && check.data && !check.data.trashed) {
        return check.data;
      }
    }

    const safeFolderId = folderId && /^[a-zA-Z0-9_-]+$/.test(folderId) ? folderId : '';
    const parentClause = safeFolderId ? `'${safeFolderId}' in parents and ` : '';
    const q = encodeURIComponent(
      `${parentClause}name = '${DEFAULT_DRIVE_FILE_NAME}' and trashed = false`
    );
    const listRes = await driveFetchJson<{ files?: DriveFileSummary[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,webViewLink,parents)&orderBy=modifiedTime desc&pageSize=5`,
      driveToken
    );
    if (listRes.ok && listRes.data?.files && listRes.data.files.length > 0) {
      return listRes.data.files[0];
    }
    return null;
  }

  const DEFAULT_DRIVE_MEDIA_FOLDER_NAME = 'Foto';
  let drivePushInFlight = false;

  function escapeDriveQueryValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  function buildDriveFolderLink(folderId?: string): string | undefined {
    return folderId ? `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}` : undefined;
  }

  async function findDriveChildFolder(
    driveToken: string,
    parentId: string,
    folderName: string,
    preferredFolderId?: string
  ): Promise<DriveFileSummary | null> {
    if (preferredFolderId) {
      const check = await driveFetchJson<DriveFileSummary & { trashed?: boolean }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(preferredFolderId)}?fields=id,name,trashed`,
        driveToken
      );
      if (check.ok && check.data && !check.data.trashed) {
        return check.data;
      }
    }
    const q = encodeURIComponent(
      `'${escapeDriveQueryValue(parentId)}' in parents and name = '${escapeDriveQueryValue(folderName)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const listRes = await driveFetchJson<{ files?: DriveFileSummary[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`,
      driveToken
    );
    if (listRes.ok && listRes.data?.files && listRes.data.files.length > 0) {
      return listRes.data.files[0];
    }
    return null;
  }

  async function findOrCreateDriveChildFolder(
    driveToken: string,
    parentId: string,
    folderName: string,
    preferredFolderId?: string
  ): Promise<DriveFileSummary> {
    const existing = await findDriveChildFolder(driveToken, parentId, folderName, preferredFolderId);
    if (existing) return existing;
    const created = await driveFetchJson<DriveFileSummary>(
      'https://www.googleapis.com/drive/v3/files?fields=id,name',
      driveToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId],
        }),
      }
    );
    if (!created.ok || !created.data) {
      throw new Error(created.errorMessage || `Gagal membuat folder "${folderName}" di Google Drive.`);
    }
    return created.data;
  }

  async function listDriveFolderFiles(
    driveToken: string,
    folderId: string
  ): Promise<Array<{ id: string; name: string; mimeType?: string }>> {
    const collected: Array<{ id: string; name: string; mimeType?: string }> = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 4; page += 1) {
      const q = encodeURIComponent(`'${escapeDriveQueryValue(folderId)}' in parents and trashed = false`);
      const tokenClause = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const res = await driveFetchJson<{
        files?: Array<{ id: string; name: string; mimeType?: string }>;
        nextPageToken?: string;
      }>(
        `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType)&pageSize=500${tokenClause}`,
        driveToken
      );
      if (!res.ok || !res.data?.files) break;
      collected.push(...res.data.files);
      if (!res.data.nextPageToken) break;
      pageToken = res.data.nextPageToken;
    }
    return collected;
  }

  async function uploadDriveBinaryFile(
    driveToken: string,
    options: {
      name: string;
      mimeType: string;
      content: Buffer;
      parentId?: string;
      existingFileId?: string;
    }
  ): Promise<{
    ok: boolean;
    status: number;
    data?: DriveFileSummary;
    errorMessage?: string;
    errorReason?: string;
  }> {
    const metadata: Record<string, unknown> = options.existingFileId
      ? { name: options.name, mimeType: options.mimeType }
      : {
          name: options.name,
          mimeType: options.mimeType,
          ...(options.parentId ? { parents: [options.parentId] } : {}),
        };

    if (options.content.byteLength <= 4 * 1024 * 1024) {
      const boundary = `elcraft_drive_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const head = Buffer.from(
        `--${boundary}\r\n` +
          'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
          `${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\n` +
          `Content-Type: ${options.mimeType}\r\n\r\n`,
        'utf-8'
      );
      const tail = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
      const multipartBuf = Buffer.concat([head, options.content, tail]);
      const uploadUrl = options.existingFileId
        ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(options.existingFileId)}?uploadType=multipart&fields=id,name,modifiedTime,webViewLink`
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,webViewLink';
      return driveFetchJson<DriveFileSummary>(uploadUrl, driveToken, {
        method: options.existingFileId ? 'PATCH' : 'POST',
        signal: AbortSignal.timeout(45000),
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: new Uint8Array(multipartBuf),
      });
    }

    // Resumable upload for payloads larger than 4 MB (bypasses Google Drive's 5 MB multipart cap)
    const initUrl = options.existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(options.existingFileId)}?uploadType=resumable&fields=id,name,modifiedTime,webViewLink`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,modifiedTime,webViewLink';
    let initRes: globalThis.Response;
    try {
      initRes = await fetch(initUrl, {
        method: options.existingFileId ? 'PATCH' : 'POST',
        signal: AbortSignal.timeout(25000),
        headers: {
          Authorization: `Bearer ${driveToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': options.mimeType,
          'X-Upload-Content-Length': String(options.content.byteLength),
        },
        body: JSON.stringify(metadata),
      });
    } catch {
      return {
        ok: false,
        status: 502,
        errorReason: 'network_error',
        errorMessage: 'Gagal memulai unggahan berkas besar ke Google Drive.',
      };
    }

    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      return {
        ok: false,
        status: initRes.status,
        errorMessage: errText || `Google API HTTP ${initRes.status}`,
      };
    }

    const sessionUri = initRes.headers.get('location');
    if (!sessionUri) {
      return {
        ok: false,
        status: 502,
        errorMessage: 'Google Drive tidak mengembalikan tautan unggahan.',
      };
    }

    return driveFetchJson<DriveFileSummary>(sessionUri, driveToken, {
      method: 'PUT',
      signal: AbortSignal.timeout(90000),
      headers: {
        'Content-Type': options.mimeType,
        'Content-Length': String(options.content.byteLength),
      },
      body: new Uint8Array(options.content),
    });
  }

  async function runWithConcurrency<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>
  ): Promise<void> {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        await worker(items[idx]);
      }
    });
    await Promise.all(runners);
  }

  async function syncPhotosToDrive(
    driveToken: string,
    rootFolderId: string,
    preferredMediaFolderId?: string
  ): Promise<{ mediaFolderId?: string; uploaded: number; total: number; failed: number }> {
    const mediaFiles = listStoredMediaFiles();
    if (mediaFiles.length === 0) {
      return { mediaFolderId: preferredMediaFolderId, uploaded: 0, total: 0, failed: 0 };
    }

    const mediaRoot = await findOrCreateDriveChildFolder(
      driveToken,
      rootFolderId,
      DEFAULT_DRIVE_MEDIA_FOLDER_NAME,
      preferredMediaFolderId
    );

    const byCategory = new Map<MediaCategory, typeof mediaFiles>();
    for (const file of mediaFiles) {
      const list = byCategory.get(file.category) || [];
      list.push(file);
      byCategory.set(file.category, list);
    }

    let uploaded = 0;
    let failed = 0;

    for (const [category, files] of byCategory.entries()) {
      const catFolder = await findOrCreateDriveChildFolder(driveToken, mediaRoot.id, category);
      const remoteFiles = await listDriveFolderFiles(driveToken, catFolder.id);
      const existingNames = new Set(remoteFiles.map((f) => f.name));
      const missing = files.filter((f) => !existingNames.has(f.filename));

      await runWithConcurrency(missing, 4, async (entry) => {
        try {
          const buf = fs.readFileSync(entry.fullPath);
          const up = await uploadDriveBinaryFile(driveToken, {
            name: entry.filename,
            mimeType: entry.mimeType,
            content: buf,
            parentId: catFolder.id,
          });
          if (up.ok) {
            uploaded += 1;
          } else {
            failed += 1;
          }
        } catch {
          failed += 1;
        }
      });
    }

    return { mediaFolderId: mediaRoot.id, uploaded, total: mediaFiles.length, failed };
  }

  async function restorePhotosFromDrive(
    driveToken: string,
    rootFolderId?: string,
    preferredMediaFolderId?: string
  ): Promise<{ mediaFolderId?: string; restored: number; skipped: number; failed: number }> {
    if (!rootFolderId && !preferredMediaFolderId) {
      return { restored: 0, skipped: 0, failed: 0 };
    }

    let mediaRoot: DriveFileSummary | null = null;
    if (rootFolderId) {
      mediaRoot = await findDriveChildFolder(
        driveToken,
        rootFolderId,
        DEFAULT_DRIVE_MEDIA_FOLDER_NAME,
        preferredMediaFolderId
      );
    } else if (preferredMediaFolderId) {
      const check = await driveFetchJson<DriveFileSummary & { trashed?: boolean }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(preferredMediaFolderId)}?fields=id,name,trashed`,
        driveToken
      );
      if (check.ok && check.data && !check.data.trashed) {
        mediaRoot = check.data;
      }
    }

    if (!mediaRoot) {
      return { restored: 0, skipped: 0, failed: 0 };
    }

    const catFolders = (await listDriveFolderFiles(driveToken, mediaRoot.id)).filter(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && isValidMediaCategory(f.name)
    );

    let restored = 0;
    let skipped = 0;
    let failed = 0;

    for (const catFolder of catFolders) {
      const category = catFolder.name as MediaCategory;
      const remoteFiles = await listDriveFolderFiles(driveToken, catFolder.id);
      await runWithConcurrency(remoteFiles, 4, async (rf) => {
        if (!/^[a-zA-Z0-9._-]+\.(jpg|png|webp)$/.test(rf.name)) return;
        if (resolveMediaFilePath(category, rf.name)) {
          skipped += 1;
          return;
        }
        try {
          const dl = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(rf.id)}?alt=media`,
            {
              signal: AbortSignal.timeout(30000),
              headers: { Authorization: `Bearer ${driveToken}` },
            }
          );
          if (!dl.ok) {
            failed += 1;
            return;
          }
          const arrBuf = await dl.arrayBuffer();
          const saved = writeRestoredMediaFile(category, rf.name, Buffer.from(arrBuf));
          if (saved) {
            restored += 1;
          } else {
            failed += 1;
          }
        } catch {
          failed += 1;
        }
      });
    }

    return { mediaFolderId: mediaRoot.id, restored, skipped, failed };
  }

  app.get(
    '/api/drive/status',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const meta = createDefaultDriveSyncMeta(store.driveSyncMeta);
      const counts = computeWorkspaceCounts(store);
      const driveToken = extractDriveAccessToken(req);

      if (!driveToken) {
        res.json({
          driveSyncMeta: meta,
          counts,
          folderLink: buildDriveFolderLink(meta.folderId),
          needsAuth: true,
          connectedUser: null,
          isTargetEmailMatch: false,
          remoteFile: null,
        });
        return;
      }

      try {
        const authCheck = await verifyDriveTokenAndUser(driveToken);
        if (!authCheck.ok) {
          res.json({
            driveSyncMeta: meta,
            counts,
            folderLink: buildDriveFolderLink(meta.folderId),
            needsAuth: Boolean(authCheck.needsAuth),
            scopeMissing: Boolean(authCheck.scopeMissing),
            apiDisabled: Boolean(authCheck.apiDisabled),
            connectedUser: null,
            isTargetEmailMatch: false,
            remoteFile: null,
            error: authCheck.errorMessage,
          });
          return;
        }

        const email = authCheck.user?.emailAddress?.toLowerCase() || '';
        const isTargetEmailMatch = email === DEFAULT_DRIVE_TARGET_EMAIL.toLowerCase();
        const folder = await findCentralFolder(driveToken, meta.folderId);
        const remoteFile = await findCentralDbFile(driveToken, meta.fileId, folder?.id);

        res.json({
          driveSyncMeta: meta,
          counts,
          folderLink: buildDriveFolderLink(folder?.id || meta.folderId),
          needsAuth: false,
          scopeMissing: false,
          apiDisabled: false,
          connectedUser: authCheck.user || null,
          isTargetEmailMatch,
          remoteFile,
        });
      } catch (err) {
        res.status(502).json({
          driveSyncMeta: meta,
          counts,
          folderLink: buildDriveFolderLink(meta.folderId),
          needsAuth: false,
          error:
            err instanceof Error
              ? err.message
              : 'Gagal memeriksa status Google Drive. Silakan coba lagi.',
        });
      }
    }
  );

  app.post(
    '/api/drive/push',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const driveToken = extractDriveAccessToken(req);
      if (!driveToken) {
        res.status(401).json({
          error: 'Sesi Google Drive belum aktif. Silakan masuk dengan akun Google terlebih dahulu.',
          needsAuth: true,
        });
        return;
      }

      const mode: 'manual' | 'auto' = req.body?.mode === 'auto' ? 'auto' : 'manual';
      if (mode === 'auto' && drivePushInFlight) {
        res.status(202).json({ ok: true, skipped: true });
        return;
      }

      const authCheck = await verifyDriveTokenAndUser(driveToken);
      if (!authCheck.ok) {
        res.status(authCheck.needsAuth ? 401 : 502).json({
          error: authCheck.errorMessage || 'Gagal memeriksa akun Google Drive.',
          needsAuth: Boolean(authCheck.needsAuth),
          scopeMissing: Boolean(authCheck.scopeMissing),
          apiDisabled: Boolean(authCheck.apiDisabled),
        });
        return;
      }

      const connectedEmail = authCheck.user?.emailAddress || '';
      const store = loadStore();
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const prevMeta = createDefaultDriveSyncMeta(store.driveSyncMeta);

      drivePushInFlight = true;
      try {
        const folder = await findOrCreateCentralFolder(driveToken, prevMeta.folderId);
        const existingFile = await findCentralDbFile(driveToken, prevMeta.fileId, folder.id);
        const photoSync = await syncPhotosToDrive(driveToken, folder.id, prevMeta.mediaFolderId);
        const counts = computeWorkspaceCounts(store, photoSync.total);
        const syncedAt = new Date().toISOString();

        const nextMeta = createDefaultDriveSyncMeta({
          ...prevMeta,
          connectedEmail,
          folderId: folder.id,
          folderName: folder.name,
          mediaFolderId: photoSync.mediaFolderId || prevMeta.mediaFolderId,
          fileId: existingFile?.id,
          fileName: DEFAULT_DRIVE_FILE_NAME,
          lastSyncedAt: syncedAt,
          lastDirection: 'push',
          lastMode: mode,
          lastSyncedBy: actor?.name || req.authUser!.username,
          photosSyncedCount: Math.max(0, photoSync.total - photoSync.failed),
          lastCounts: counts,
        });

        const mediaIndex = listStoredMediaFiles().map((m) => ({
          category: m.category,
          filename: m.filename,
          size: m.size,
          mimeType: m.mimeType,
        }));

        const payloadToSave: WorkspaceStoreData & {
          exportedAt: string;
          appName: string;
          summary: typeof counts;
          mediaIndex: typeof mediaIndex;
        } = {
          appName: 'elcraft karyawan',
          exportedAt: syncedAt,
          summary: counts,
          mediaIndex,
          employees: store.employees,
          workLocation: store.workLocation,
          attendance: store.attendance,
          products: store.products,
          production: store.production,
          procurement: store.procurement || [],
          materials: store.materials || [],
          stockMovements: store.stockMovements || [],
          violations: store.violations || [],
          tasks: store.tasks,
          activities: store.activities,
          driveSyncMeta: nextMeta,
          reminderSettings: createDefaultReminderSettings(store.reminderSettings),
        };

        const jsonBuffer = Buffer.from(JSON.stringify(payloadToSave, null, 2), 'utf-8');
        const uploadRes = await uploadDriveBinaryFile(driveToken, {
          name: DEFAULT_DRIVE_FILE_NAME,
          mimeType: 'application/json',
          content: jsonBuffer,
          parentId: folder.id,
          existingFileId: existingFile?.id,
        });

        if (!uploadRes.ok || !uploadRes.data) {
          const classified = classifyGoogleApiError(
            uploadRes.status,
            uploadRes.errorReason,
            uploadRes.errorMessage,
            'Google Drive'
          );
          res.status(classified.needsAuth ? 401 : 502).json({
            error: classified.message || 'Gagal mengunggah database ke Google Drive.',
            needsAuth: classified.needsAuth,
            scopeMissing: classified.scopeMissing,
            apiDisabled: classified.apiDisabled,
          });
          return;
        }

        nextMeta.fileId = uploadRes.data.id;
        store.driveSyncMeta = nextMeta;
        if (mode !== 'auto') {
          store.activities.unshift({
            id: `act-${Date.now()}`,
            user: actor?.name || 'Owner',
            avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
            action: 'Menyinkronkan seluruh data & foto ke Google Drive',
            target: connectedEmail || DEFAULT_DRIVE_TARGET_EMAIL,
            timestamp: 'Baru saja',
            statusType: 'selesai',
          });
        }
        saveStore(store);
        broadcastRealtimeUpdate('drive-pushed');

        res.json({
          ok: true,
          mode,
          driveSyncMeta: nextMeta,
          remoteFile: uploadRes.data,
          folderLink: buildDriveFolderLink(folder.id),
          counts,
          photosUploaded: photoSync.uploaded,
          photosTotal: photoSync.total,
          photosFailed: photoSync.failed,
          connectedEmail,
          isTargetEmailMatch: connectedEmail.toLowerCase() === DEFAULT_DRIVE_TARGET_EMAIL.toLowerCase(),
          activities: store.activities.slice(0, 60),
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Gagal menyinkronkan data ke Google Drive.',
        });
      } finally {
        drivePushInFlight = false;
      }
    }
  );

  app.post(
    '/api/drive/pull',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const driveToken = extractDriveAccessToken(req);
      if (!driveToken) {
        res.status(401).json({
          error: 'Sesi Google Drive belum aktif. Silakan masuk dengan akun Google terlebih dahulu.',
          needsAuth: true,
        });
        return;
      }

      const authCheck = await verifyDriveTokenAndUser(driveToken);
      if (!authCheck.ok) {
        res.status(authCheck.needsAuth ? 401 : 502).json({
          error: authCheck.errorMessage || 'Gagal memeriksa akun Google Drive.',
          needsAuth: Boolean(authCheck.needsAuth),
          scopeMissing: Boolean(authCheck.scopeMissing),
          apiDisabled: Boolean(authCheck.apiDisabled),
        });
        return;
      }

      const connectedEmail = authCheck.user?.emailAddress || '';
      const currentStore = loadStore();
      const prevMeta = createDefaultDriveSyncMeta(currentStore.driveSyncMeta);
      const requestedFileId = sanitizeText(req.body?.fileId, 128) || prevMeta.fileId;

      try {
        const folder = await findCentralFolder(driveToken, prevMeta.folderId);
        const targetFile = await findCentralDbFile(driveToken, requestedFileId, folder?.id);
        if (!targetFile) {
          res.status(404).json({
            error: `Berkas server "${DEFAULT_DRIVE_FILE_NAME}" belum ditemukan di Google Drive akun ${connectedEmail || DEFAULT_DRIVE_TARGET_EMAIL}. Simpan data ke Drive terlebih dahulu.`,
          });
          return;
        }

        const downloadRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetFile.id)}?alt=media`,
          {
            signal: AbortSignal.timeout(60000),
            headers: { Authorization: `Bearer ${driveToken}` },
          }
        );

        if (!downloadRes.ok) {
          res.status(downloadRes.status === 401 ? 401 : 502).json({
            error: `Gagal mengunduh berkas database dari Google Drive (HTTP ${downloadRes.status}).`,
            needsAuth: downloadRes.status === 401 || downloadRes.status === 403,
            scopeMissing: downloadRes.status === 403,
          });
          return;
        }

        const rawJson = (await downloadRes.json()) as unknown;
        const validatedStoreRaw = validateAndSanitizeWorkspaceSnapshot(rawJson, currentStore);
        if (!validatedStoreRaw) {
          res.status(422).json({
            error: 'Format berkas Google Drive tidak valid sebagai database elcraft karyawan.',
          });
          return;
        }

        const resolvedFolderId = folder?.id || targetFile.parents?.[0] || prevMeta.folderId;
        const photoRestore = await restorePhotosFromDrive(
          driveToken,
          resolvedFolderId,
          validatedStoreRaw.driveSyncMeta?.mediaFolderId || prevMeta.mediaFolderId
        );
        const validatedStore = resignStoreMediaUrls(validatedStoreRaw);
        const counts = computeWorkspaceCounts(validatedStore);

        const actor = currentStore.employees.find((e) => e.id === req.authUser!.userId);
        const syncedAt = new Date().toISOString();
        const nextMeta = createDefaultDriveSyncMeta({
          ...validatedStore.driveSyncMeta,
          connectedEmail,
          folderId: resolvedFolderId,
          folderName: folder?.name || DEFAULT_DRIVE_FOLDER_NAME,
          mediaFolderId:
            photoRestore.mediaFolderId ||
            validatedStore.driveSyncMeta?.mediaFolderId ||
            prevMeta.mediaFolderId,
          fileId: targetFile.id,
          fileName: targetFile.name,
          lastSyncedAt: syncedAt,
          lastDirection: 'pull',
          lastMode: 'manual',
          lastSyncedBy: actor?.name || req.authUser!.username,
          photosSyncedCount: counts.photos,
          lastCounts: counts,
        });

        validatedStore.driveSyncMeta = nextMeta;
        validatedStore.activities.unshift({
          id: `act-${Date.now()}`,
          user: actor?.name || 'Owner',
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
          action: 'Memulihkan seluruh data & foto dari Google Drive',
          target: connectedEmail || DEFAULT_DRIVE_TARGET_EMAIL,
          timestamp: 'Baru saja',
          statusType: 'selesai',
        });

        saveStore(validatedStore);
        broadcastRealtimeUpdate('drive-pulled');

        res.json({
          ok: true,
          employees: validatedStore.employees.map(toPublicEmployee),
          workLocation: validatedStore.workLocation,
          attendance: validatedStore.attendance,
          products: validatedStore.products,
          production: validatedStore.production,
          procurement: validatedStore.procurement || [],
          materials: validatedStore.materials || [],
          violations: validatedStore.violations || [],
          tasks: validatedStore.tasks,
          activities: validatedStore.activities.slice(0, 60),
          reminderSettings: validatedStore.reminderSettings,
          driveSyncMeta: nextMeta,
          remoteFile: targetFile,
          folderLink: buildDriveFolderLink(resolvedFolderId),
          counts,
          photosRestored: photoRestore.restored,
          photosSkipped: photoRestore.skipped,
          photosFailed: photoRestore.failed,
          connectedEmail,
          isTargetEmailMatch: connectedEmail.toLowerCase() === DEFAULT_DRIVE_TARGET_EMAIL.toLowerCase(),
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Gagal memuat data dari Google Drive.',
        });
      }
    }
  );

  // =========================================================================
  // Google Calendar Integration (Agenda & Sinkronisasi Tenggat Tugas)
  // =========================================================================
  interface RawGoogleCalendarEvent {
    id?: string;
    summary?: string;
    description?: string;
    location?: string;
    htmlLink?: string;
    status?: string;
    start?: { date?: string; dateTime?: string };
    end?: { date?: string; dateTime?: string };
  }

  function mapGoogleCalendarEvent(item: RawGoogleCalendarEvent): GoogleCalendarEvent {
    const allDay = Boolean(item.start?.date && !item.start?.dateTime);
    return {
      id: item.id || `evt-${Date.now()}`,
      summary: item.summary || '(Tanpa Judul)',
      description: item.description,
      location: item.location,
      htmlLink: item.htmlLink,
      status: item.status,
      allDay,
      start: item.start?.dateTime || item.start?.date || '',
      end: item.end?.dateTime || item.end?.date || '',
    };
  }

  function addDaysToIsoDate(dateStr: string, days: number): string {
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return dateStr;
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function buildCalendarEventPayload(body: Record<string, unknown>): {
    error?: string;
    payload?: Record<string, unknown>;
    summary?: string;
  } {
    const summary = sanitizeText(body?.summary, 160);
    const description = sanitizeText(body?.description, 1000);
    const location = sanitizeText(body?.location, 180);
    const date = sanitizeText(body?.date, 20);
    const allDay = Boolean(body?.allDay);
    const startTime = sanitizeText(body?.startTime, 10) || '09:00';
    const endTime = sanitizeText(body?.endTime, 10) || '10:00';

    if (!summary) {
      return { error: 'Judul agenda wajib diisi.' };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { error: 'Tanggal agenda wajib berformat YYYY-MM-DD.' };
    }

    let startObj: Record<string, string>;
    let endObj: Record<string, string>;

    if (allDay) {
      startObj = { date };
      endObj = { date: addDaysToIsoDate(date, 1) };
    } else {
      if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
        return { error: 'Format jam mulai dan selesai harus HH:mm.' };
      }
      if (endTime <= startTime) {
        return { error: 'Jam selesai harus lebih lambat dari jam mulai.' };
      }
      startObj = { dateTime: `${date}T${startTime}:00+07:00`, timeZone: 'Asia/Jakarta' };
      endObj = { dateTime: `${date}T${endTime}:00+07:00`, timeZone: 'Asia/Jakarta' };
    }

    return {
      summary,
      payload: {
        summary,
        ...(description ? { description } : {}),
        ...(location ? { location } : {}),
        start: startObj,
        end: endObj,
      },
    };
  }

  // Permanent Cloud Firestore sync bridge endpoints (OWNER / ADMIN ONLY)
  app.get(
    '/api/firestore/snapshot',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (_req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const counts = computeWorkspaceCounts(store);
      const { photos: _photos, ...cloudCounts } = counts;
      res.json({
        workspaceId: 'elcraft',
        schemaVersion: 1,
        storeMeta: store.storeMeta || { revision: 0, isFreshSeed: false },
        counts: cloudCounts,
        data: {
          employees: store.employees,
          workLocation: store.workLocation,
          attendance: store.attendance,
          products: store.products,
          production: store.production,
          materials: store.materials || [],
          stockMovements: (store.stockMovements || []).slice(0, 1000),
          procurement: store.procurement || [],
          violations: store.violations || [],
          tasks: store.tasks,
          activities: (store.activities || []).slice(0, 100),
          reminderSettings: createDefaultReminderSettings(store.reminderSettings),
          driveSyncMeta: createDefaultDriveSyncMeta(store.driveSyncMeta),
        },
      });
    }
  );

  const OWNER_GOOGLE_EMAIL = 'leoiainjember15@gmail.com';
  const firebaseProjectId =
    firebaseAppletConfig &&
    typeof firebaseAppletConfig.projectId === 'string' &&
    firebaseAppletConfig.projectId.trim() &&
    firebaseAppletConfig.projectId !== 'remixed-project-id'
      ? firebaseAppletConfig.projectId.trim()
      : '';
  const firebaseAdminApp = firebaseProjectId
    ? getApps().length
      ? getApp()
      : initializeFirebaseAdmin({ projectId: firebaseProjectId })
    : null;

  function applyFirestoreRestorePayload(
    currentStore: WorkspaceStoreData,
    incoming: unknown,
    incomingRevisionRaw: unknown
  ): { ok: true; storeMeta: WorkspaceStoreData['storeMeta']; counts: Omit<ReturnType<typeof computeWorkspaceCounts>, 'photos'> } | { ok: false; error: string } {
    const incomingRevision =
      typeof incomingRevisionRaw === 'number' && Number.isFinite(incomingRevisionRaw)
        ? Math.max(0, Math.floor(incomingRevisionRaw))
        : 0;

    const sanitized = validateAndSanitizeWorkspaceSnapshot(incoming, currentStore);
    if (!sanitized) {
      return {
        ok: false,
        error: 'Data cadangan Firestore tidak lengkap atau tidak valid sehingga pemulihan dibatalkan.',
      };
    }

    const nowIso = new Date().toISOString();
    const cleaned = stripLegacySampleRecords(sanitized);
    const restored = resignStoreMediaUrls({
      ...cleaned.store,
      pushSubscriptions: currentStore.pushSubscriptions || [],
      vapidKeys: currentStore.vapidKeys,
      storeMeta: {
        revision: cleaned.removedCount > 0 ? incomingRevision + 1 : incomingRevision,
        isFreshSeed: false,
        lastMutatedAt: nowIso,
        lastCloudSyncAt: nowIso,
        lastCloudRestoreAt: nowIso,
      },
    });

    saveStore(restored, { skipRevisionBump: true });
    broadcastRealtimeUpdate(
      cleaned.removedCount > 0 ? 'sample-data-cleaned' : 'firestore-restored'
    );

    const counts = computeWorkspaceCounts(restored);
    const { photos: _photos, ...cloudCounts } = counts;
    return {
      ok: true,
      storeMeta: restored.storeMeta,
      counts: cloudCounts,
    };
  }

  // Locked empty-server bootstrap restore using cryptographically verified Firebase ID token (zero IAM needed)
  app.post('/api/firestore/bootstrap-restore', async (req: Request, res: Response) => {
    try {
      const currentStore = loadStore();
      const hasOwner = currentStore.employees.some((e) => e.hasAccount && e.userRole === 'owner');
      const isFreshSeed = Boolean(currentStore.storeMeta?.isFreshSeed);
      const isEmptyStore = computeIsEmptyStore(currentStore);

      if (hasOwner && !isFreshSeed && !isEmptyStore) {
        res.status(409).json({
          error: 'Server sudah memiliki akun Owner dan data aktif. Silakan masuk seperti biasa.',
        });
        return;
      }

      if (!firebaseAdminApp) {
        res.status(503).json({
          error: 'Verifikasi Firebase belum dikonfigurasi pada server ini.',
        });
        return;
      }

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          error: 'Token login Google Owner diperlukan untuk memulihkan data server.',
        });
        return;
      }

      const idToken = authHeader.slice(7).trim();
      let decoded: { email?: string; email_verified?: boolean };
      try {
        decoded = await getFirebaseAdminAuth(firebaseAdminApp).verifyIdToken(idToken);
      } catch {
        res.status(401).json({
          error: 'Token login Google Owner tidak valid atau sudah kedaluwarsa. Silakan masuk ulang.',
        });
        return;
      }

      if (
        !decoded.email_verified ||
        !decoded.email ||
        decoded.email.toLowerCase() !== OWNER_GOOGLE_EMAIL
      ) {
        res.status(403).json({
          error: 'Hanya akun Google Owner yang terverifikasi yang dapat memulihkan data awal server.',
        });
        return;
      }

      const result = applyFirestoreRestorePayload(
        currentStore,
        req.body?.data,
        req.body?.serverRevision
      );
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json(result);
    } catch (err) {
      console.error('Error in /api/firestore/bootstrap-restore:', err);
      res.status(500).json({ error: 'Gagal memulihkan data dari Cloud Firestore.' });
    }
  });

  app.post(
    '/api/firestore/restore',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const currentStore = loadStore();
      const result = applyFirestoreRestorePayload(
        currentStore,
        req.body?.data,
        req.body?.serverRevision
      );
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json(result);
    }
  );

  app.post(
    '/api/firestore/ack-sync',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const nowIso = new Date().toISOString();
      const syncedRevision =
        typeof req.body?.serverRevision === 'number' && Number.isFinite(req.body.serverRevision)
          ? Math.max(0, Math.floor(req.body.serverRevision))
          : store.storeMeta?.revision ?? 0;

      store.storeMeta = {
        revision: Math.max(store.storeMeta?.revision ?? 0, syncedRevision),
        isFreshSeed: false,
        ...(store.storeMeta?.lastMutatedAt ? { lastMutatedAt: store.storeMeta.lastMutatedAt } : {}),
        lastCloudSyncAt: nowIso,
        ...(store.storeMeta?.lastCloudRestoreAt
          ? { lastCloudRestoreAt: store.storeMeta.lastCloudRestoreAt }
          : {}),
      };

      saveStore(store, { skipRevisionBump: true });
      res.json({ ok: true, storeMeta: store.storeMeta });
    }
  );

  app.get(
    '/api/calendar/events',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const googleToken = extractDriveAccessToken(req);
      if (!googleToken) {
        res.json({
          needsAuth: true,
          events: [],
          connectedUser: null,
          isTargetEmailMatch: false,
        });
        return;
      }

      const userInfo = await verifyGoogleUserInfo(googleToken);
      if (!userInfo.ok && userInfo.status === 401) {
        res.json({
          needsAuth: true,
          events: [],
          connectedUser: null,
          isTargetEmailMatch: false,
          error:
            'Sesi Google sudah kedaluwarsa (token berlaku sekitar 1 jam). Silakan klik "Sign in with Google" ulang.',
        });
        return;
      }

      const now = new Date();
      const defaultMin = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const defaultMax = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString();

      const timeMinRaw = typeof req.query.timeMin === 'string' ? req.query.timeMin.trim() : '';
      const timeMaxRaw = typeof req.query.timeMax === 'string' ? req.query.timeMax.trim() : '';
      const timeMin = timeMinRaw && !Number.isNaN(Date.parse(timeMinRaw)) ? timeMinRaw : defaultMin;
      const timeMax = timeMaxRaw && !Number.isNaN(Date.parse(timeMaxRaw)) ? timeMaxRaw : defaultMax;

      const params = new URLSearchParams({
        timeMin,
        timeMax,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '60',
      });

      const calRes = await driveFetchJson<{ items?: RawGoogleCalendarEvent[] }>(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
        googleToken
      );

      if (!calRes.ok) {
        const classified = classifyGoogleApiError(
          calRes.status,
          calRes.errorReason,
          calRes.errorMessage,
          'Google Calendar'
        );
        res.status(classified.needsAuth ? 401 : 502).json({
          needsAuth: classified.needsAuth,
          scopeMissing: classified.scopeMissing,
          apiDisabled: classified.apiDisabled,
          events: [],
          connectedUser: userInfo.user || null,
          error: classified.message,
        });
        return;
      }

      const email = userInfo.user?.emailAddress?.toLowerCase() || '';
      res.json({
        needsAuth: false,
        connectedUser: userInfo.user || null,
        isTargetEmailMatch: email === DEFAULT_DRIVE_TARGET_EMAIL.toLowerCase(),
        events: (calRes.data?.items || []).map(mapGoogleCalendarEvent),
      });
    }
  );

  app.post(
    '/api/calendar/events',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const googleToken = extractDriveAccessToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Sesi Google belum aktif. Silakan Sign in with Google terlebih dahulu.',
          needsAuth: true,
        });
        return;
      }

      const built = buildCalendarEventPayload((req.body || {}) as Record<string, unknown>);
      if (built.error || !built.payload) {
        res.status(400).json({ error: built.error || 'Data agenda tidak valid.' });
        return;
      }

      const createRes = await driveFetchJson<RawGoogleCalendarEvent>(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        googleToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(built.payload),
        }
      );

      if (!createRes.ok || !createRes.data) {
        const isAuthErr = createRes.status === 401 || createRes.status === 403;
        res.status(isAuthErr ? 401 : 502).json({
          needsAuth: isAuthErr,
          scopeMissing: createRes.status === 403,
          error: isAuthErr
            ? 'Izin Google Calendar belum aktif atau kedaluwarsa. Silakan masuk ulang dengan Google.'
            : createRes.errorMessage || 'Gagal membuat agenda di Google Calendar.',
        });
        return;
      }

      const store = loadStore();
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
        action: 'Menambahkan agenda ke Google Calendar',
        target: built.summary || 'Agenda Baru',
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('calendar-event-created');

      res.status(201).json({
        event: mapGoogleCalendarEvent(createRes.data),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  app.patch(
    '/api/calendar/events/:eventId',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const googleToken = extractDriveAccessToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Sesi Google belum aktif. Silakan Sign in with Google terlebih dahulu.',
          needsAuth: true,
        });
        return;
      }

      const eventId = sanitizeText(req.params.eventId, 160);
      if (!eventId) {
        res.status(400).json({ error: 'ID agenda tidak valid.' });
        return;
      }

      const built = buildCalendarEventPayload((req.body || {}) as Record<string, unknown>);
      if (built.error || !built.payload) {
        res.status(400).json({ error: built.error || 'Data agenda tidak valid.' });
        return;
      }

      const updateRes = await driveFetchJson<RawGoogleCalendarEvent>(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
        googleToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(built.payload),
        }
      );

      if (!updateRes.ok || !updateRes.data) {
        const isAuthErr = updateRes.status === 401 || updateRes.status === 403;
        res.status(isAuthErr ? 401 : 502).json({
          needsAuth: isAuthErr,
          scopeMissing: updateRes.status === 403,
          error: isAuthErr
            ? 'Izin Google Calendar belum aktif atau kedaluwarsa. Silakan masuk ulang dengan Google.'
            : updateRes.errorMessage || 'Gagal memperbarui agenda di Google Calendar.',
        });
        return;
      }

      res.json({ event: mapGoogleCalendarEvent(updateRes.data) });
    }
  );

  app.delete(
    '/api/calendar/events/:eventId',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const googleToken = extractDriveAccessToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Sesi Google belum aktif. Silakan Sign in with Google terlebih dahulu.',
          needsAuth: true,
        });
        return;
      }

      const eventId = sanitizeText(req.params.eventId, 160);
      if (!eventId) {
        res.status(400).json({ error: 'ID agenda tidak valid.' });
        return;
      }

      const delRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${googleToken}` },
        }
      );

      if (!delRes.ok) {
        const isAuthErr = delRes.status === 401 || delRes.status === 403;
        res.status(isAuthErr ? 401 : 502).json({
          needsAuth: isAuthErr,
          scopeMissing: delRes.status === 403,
          error: isAuthErr
            ? 'Izin Google Calendar belum aktif atau kedaluwarsa. Silakan masuk ulang dengan Google.'
            : `Gagal menghapus agenda Google Calendar (HTTP ${delRes.status}).`,
        });
        return;
      }

      res.json({ ok: true, deletedId: eventId });
    }
  );

  app.post(
    '/api/calendar/sync-tasks',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const googleToken = extractDriveAccessToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Sesi Google belum aktif. Silakan Sign in with Google terlebih dahulu.',
          needsAuth: true,
        });
        return;
      }

      const rawIds = Array.isArray(req.body?.taskIds) ? req.body.taskIds.slice(0, 25) : [];
      const taskIds = rawIds.map((id: unknown) => sanitizeText(id, 64)).filter(Boolean);
      if (taskIds.length === 0) {
        res.status(400).json({ error: 'Pilih minimal satu tugas untuk disinkronkan ke Google Calendar.' });
        return;
      }

      const store = loadStore();
      const selectedTasks = store.tasks.filter((t) => taskIds.includes(t.id));
      if (selectedTasks.length === 0) {
        res.status(404).json({ error: 'Tugas yang dipilih tidak ditemukan.' });
        return;
      }

      const createdEvents: GoogleCalendarEvent[] = [];
      for (const t of selectedTasks) {
        const deadlineDate = /^\d{4}-\d{2}-\d{2}$/.test(t.deadline)
          ? t.deadline
          : new Date().toISOString().slice(0, 10);

        const eventBody = {
          summary: `[elcraft] ${t.title} — ${t.assigneeName}`,
          description: [
            `Penanggung jawab: ${t.assigneeName}`,
            `Prioritas: ${t.priority}`,
            `Status: ${t.status}`,
            t.description ? `Catatan: ${t.description}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          location: store.workLocation.locationName,
          start: { date: deadlineDate },
          end: { date: addDaysToIsoDate(deadlineDate, 1) },
        };

        const createRes = await driveFetchJson<RawGoogleCalendarEvent>(
          'https://www.googleapis.com/calendar/v3/calendars/primary/events',
          googleToken,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(eventBody),
          }
        );

        if (!createRes.ok || !createRes.data) {
          const isAuthErr = createRes.status === 401 || createRes.status === 403;
          res.status(isAuthErr ? 401 : 502).json({
            needsAuth: isAuthErr,
            scopeMissing: createRes.status === 403,
            error: isAuthErr
              ? 'Izin Google Calendar belum aktif atau kedaluwarsa. Silakan masuk ulang dengan Google.'
              : createRes.errorMessage || 'Gagal menyinkronkan tugas ke Google Calendar.',
          });
          return;
        }
        createdEvents.push(mapGoogleCalendarEvent(createRes.data));
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
        action: `Menyinkronkan ${createdEvents.length} tenggat tugas ke Google Calendar`,
        target: DEFAULT_DRIVE_TARGET_EMAIL,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('calendar-tasks-synced');

      res.status(201).json({
        syncedCount: createdEvents.length,
        events: createdEvents,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // =========================================================================
  // Pengingat Tugas (Web Push HP + WhatsApp Integration)
  // =========================================================================
  function getWhatsappGatewayStatus(): WhatsappGatewayStatus {
    const cloudToken = process.env.WHATSAPP_CLOUD_TOKEN?.trim() ?? '';
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
    if (cloudToken && phoneId) {
      return {
        mode: 'meta-cloud',
        configured: true,
        label: 'Meta WhatsApp Business Cloud API (Otomatis)',
      };
    }
    const webhookUrl = process.env.WHATSAPP_WEBHOOK_URL?.trim() ?? '';
    if (webhookUrl && webhookUrl.startsWith('https://')) {
      return {
        mode: 'webhook',
        configured: true,
        label: 'WhatsApp Gateway Webhook (Otomatis)',
      };
    }
    return {
      mode: 'wa-link',
      configured: false,
      label: 'Tautan Langsung WhatsApp (1-Klik via wa.me)',
    };
  }

  function buildTaskWhatsappMessage(task: Task): string {
    const priorityLabel =
      task.priority === 'High' ? 'Tinggi' : task.priority === 'Medium' ? 'Sedang' : 'Rendah';
    const statusLabel =
      task.status === 'selesai'
        ? 'Selesai'
        : task.accStatus === 'pending'
        ? 'Menunggu ACC'
        : task.status === 'terlambat'
        ? 'Terlambat'
        : 'Proses';
    const itemsText =
      Array.isArray(task.productionItems) && task.productionItems.length > 0
        ? `Daftar Produk: ${task.productionItems.map((it) => `${it.productName} ${it.qty} pcs`).join(', ')}`
        : '';
    return [
      '*[Pengingat Tugas elcraft karyawan]*',
      `Tugas: ${task.title}`,
      itemsText,
      `Karyawan: ${task.assigneeName}`,
      `Tenggat: ${task.deadline}`,
      `Prioritas: ${priorityLabel} | Status: ${statusLabel}`,
      task.description ? `Catatan: ${task.description}` : '',
      'Mohon dicek dan diperbarui di aplikasi elcraft karyawan.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  function isSafeExternalHttpsUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host === '169.254.169.254'
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function sendWhatsappViaServerGateway(
    toPhone: string,
    message: string
  ): Promise<{ sent: boolean; mode: WhatsappGatewayStatus['mode']; error?: string }> {
    const normalizedPhone = normalizeIndoPhone(toPhone);
    if (!normalizedPhone) {
      return { sent: false, mode: 'wa-link', error: 'Nomor WhatsApp tujuan tidak valid.' };
    }

    const cloudToken = process.env.WHATSAPP_CLOUD_TOKEN?.trim() ?? '';
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
    if (cloudToken && phoneId) {
      try {
        const res = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cloudToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              recipient_type: 'individual',
              to: normalizedPhone,
              type: 'text',
              text: { preview_url: false, body: message },
            }),
          }
        );
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return {
            sent: false,
            mode: 'meta-cloud',
            error: `Meta WhatsApp API HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`,
          };
        }
        return { sent: true, mode: 'meta-cloud' };
      } catch (err) {
        return {
          sent: false,
          mode: 'meta-cloud',
          error: err instanceof Error ? err.message : 'Gagal menghubungi Meta WhatsApp API.',
        };
      }
    }

    const webhookUrl = process.env.WHATSAPP_WEBHOOK_URL?.trim() ?? '';
    const webhookToken = process.env.WHATSAPP_WEBHOOK_TOKEN?.trim() ?? '';
    if (webhookUrl && isSafeExternalHttpsUrl(webhookUrl)) {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (webhookToken) {
          headers.Authorization = `Bearer ${webhookToken}`;
        }
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            target: normalizedPhone,
            phone: normalizedPhone,
            message,
            source: 'elcraft-karyawan',
          }),
        });
        if (!res.ok) {
          return {
            sent: false,
            mode: 'webhook',
            error: `Webhook WhatsApp Gateway HTTP ${res.status}`,
          };
        }
        return { sent: true, mode: 'webhook' };
      } catch (err) {
        return {
          sent: false,
          mode: 'webhook',
          error: err instanceof Error ? err.message : 'Gagal menghubungi Webhook WhatsApp.',
        };
      }
    }

    return { sent: false, mode: 'wa-link' };
  }

  function resolveReminderTargetUserIds(store: WorkspaceStoreData, task: Task): string[] {
    const mode = task.reminderTarget || 'assignee';
    const ids = new Set<string>();
    if (mode === 'assignee' || mode === 'both') {
      const assigneeEmp = store.employees.find((e) => e.id === task.assigneeId);
      if (
        assigneeEmp &&
        assigneeEmp.accountStatus === 'active' &&
        assigneeEmp.notificationsEnabled !== false
      ) {
        ids.add(assigneeEmp.id);
      }
    }
    if (mode === 'owner' || mode === 'both') {
      for (const emp of store.employees) {
        if (
          emp.accountStatus === 'active' &&
          emp.notificationsEnabled !== false &&
          (emp.userRole === 'owner' || emp.userRole === 'admin')
        ) {
          ids.add(emp.id);
        }
      }
    }
    return Array.from(ids);
  }

  async function dispatchWebPushNotifications(
    payload: {
      title: string;
      body: string;
      tag: string;
      url?: string;
      taskId?: string;
      kind?: TaskAlertKind;
    },
    targetUserIds?: string[]
  ): Promise<{ sentCount: number; totalTargets: number }> {
    const store = loadStore();
    const subs = Array.isArray(store.pushSubscriptions) ? store.pushSubscriptions : [];
    const targetSet = targetUserIds !== undefined ? new Set(targetUserIds) : null;
    if (targetSet && targetSet.size === 0) {
      return { sentCount: 0, totalTargets: 0 };
    }
    const targets = targetSet ? subs.filter((s) => targetSet.has(s.userId)) : subs;
    if (targets.length === 0) {
      return { sentCount: 0, totalTargets: 0 };
    }

    const vapid = getOrCreateVapidKeys();
    setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

    const expiredIds = new Set<string>();
    let sentCount = 0;

    await Promise.all(
      targets.map(async (sub) => {
        try {
          await sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            JSON.stringify(payload),
            { TTL: 3600 }
          );
          sentCount += 1;
        } catch (err: unknown) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            expiredIds.add(sub.id);
          }
        }
      })
    );

    if (expiredIds.size > 0) {
      const freshStore = loadStore();
      freshStore.pushSubscriptions = (freshStore.pushSubscriptions || []).filter(
        (s) => !expiredIds.has(s.id)
      );
      saveStore(freshStore);
    }

    return { sentCount, totalTargets: targets.length };
  }

  app.get('/api/reminders/config', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const vapid = getOrCreateVapidKeys();
    const subs = Array.isArray(store.pushSubscriptions) ? store.pushSubscriptions : [];
    const userDevices = subs.filter((s) => s.userId === req.authUser!.userId).length;
    const pushActiveEmployeeIds = Array.from(new Set(subs.map((s) => s.userId)));
    const currentEmp = store.employees.find((e) => e.id === req.authUser!.userId);
    const selfNotificationsEnabled = currentEmp ? currentEmp.notificationsEnabled !== false : true;

    res.json({
      vapidPublicKey: vapid.publicKey,
      reminderSettings: createDefaultReminderSettings(store.reminderSettings),
      activeDeviceCount: subs.length,
      userDeviceCount: userDevices,
      pushActiveEmployeeIds,
      selfNotificationsEnabled,
      whatsappGateway: getWhatsappGatewayStatus(),
    });
  });

  app.put(
    '/api/reminders/settings',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rawPhone = typeof req.body?.ownerWhatsapp === 'string' ? req.body.ownerWhatsapp.trim() : '';
      const normalized = rawPhone ? normalizeIndoPhone(rawPhone) : '';
      if (rawPhone && !normalized) {
        res.status(400).json({
          error: 'Nomor WhatsApp tidak valid. Masukkan nomor HP aktif (contoh: 081234567890).',
        });
        return;
      }

      const prev = createDefaultReminderSettings(store.reminderSettings);
      const next = createDefaultReminderSettings({
        ...prev,
        ownerWhatsapp: normalized,
        ownerName: sanitizeText(req.body?.ownerName, 64) || prev.ownerName,
        autoPushEnabled:
          req.body?.autoPushEnabled !== undefined
            ? Boolean(req.body.autoPushEnabled)
            : prev.autoPushEnabled,
        autoWhatsappEnabled:
          req.body?.autoWhatsappEnabled !== undefined
            ? Boolean(req.body.autoWhatsappEnabled)
            : prev.autoWhatsappEnabled,
        updatedAt: new Date().toISOString(),
      });

      store.reminderSettings = next;
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Owner',
        avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
        action: 'Memperbarui pengaturan pengingat HP & WhatsApp',
        target: normalized ? `WA +${normalized}` : 'Pengingat HP Aktif',
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('reminder-settings-updated');

      res.json({
        ok: true,
        reminderSettings: next,
        whatsappGateway: getWhatsappGatewayStatus(),
        activities: store.activities.slice(0, 60),
      });
    }
  );

  app.post('/api/reminders/push-subscribe', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const sub = req.body?.subscription as
      | { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
      | undefined;
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

    if (!endpoint.startsWith('https://') || !p256dh || !auth) {
      res.status(400).json({ error: 'Data langganan notifikasi browser tidak valid.' });
      return;
    }

    const deviceLabel = sanitizeText(req.body?.deviceLabel, 80) || 'Perangkat HP / Browser';
    const store = loadStore();
    const subs = Array.isArray(store.pushSubscriptions) ? store.pushSubscriptions : [];
    const existingIdx = subs.findIndex((s) => s.endpoint === endpoint);

    const record: PushSubscriptionRecord = {
      id: existingIdx >= 0 ? subs[existingIdx].id : `push-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      userId: req.authUser!.userId,
      deviceLabel,
      endpoint,
      keys: { p256dh, auth },
      createdAt: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      subs[existingIdx] = record;
    } else {
      subs.push(record);
    }
    store.pushSubscriptions = subs;
    saveStore(store);

    res.status(201).json({
      ok: true,
      activeDeviceCount: subs.length,
      userDeviceCount: subs.filter((s) => s.userId === req.authUser!.userId).length,
    });
  });

  app.delete('/api/reminders/push-subscribe', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    const store = loadStore();
    const subs = Array.isArray(store.pushSubscriptions) ? store.pushSubscriptions : [];
    store.pushSubscriptions = endpoint
      ? subs.filter((s) => !(s.endpoint === endpoint && s.userId === req.authUser!.userId))
      : subs.filter((s) => s.userId !== req.authUser!.userId);
    saveStore(store);

    res.json({
      ok: true,
      activeDeviceCount: store.pushSubscriptions.length,
    });
  });

  app.get('/api/reminders/voice-ringtone', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const currentEmp = store.employees.find((e) => e.id === req.authUser!.userId);
    const requestedName = sanitizeText(req.query?.name, 64);
    const kind = sanitizeText(req.query?.kind, 16).toLowerCase();
    const targetName = requestedName || currentEmp?.name || req.authUser!.username || 'Karyawan';
    const spokenPhrase =
      kind === 'acc'
        ? `Tugas selesai, pengajuan ACC dari ${targetName}.`
        : `Tugas baru, ${targetName}.`;

    const wavBuffer = await generateVoiceRingtoneWav(spokenPhrase);
    if (!wavBuffer) {
      res.status(503).json({
        error: 'Suara nada dering AI sedang tidak tersedia. Menggunakan suara lokal perangkat.',
      });
      return;
    }

    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.send(wavBuffer);
  });

  app.post('/api/reminders/test-push', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const currentEmp = store.employees.find((e) => e.id === req.authUser!.userId);
    const displayName = currentEmp?.name || req.authUser!.username;

    const alert: TaskReminderAlert = {
      taskId: 'test',
      title: 'Tes Notifikasi elcraft karyawan',
      body: `Notifikasi push, pop-up & nada dering suara "Tugas baru ${displayName}" sudah aktif di HP Anda!`,
      assigneeName: displayName,
      deadline: new Date().toISOString().slice(0, 10),
      priority: 'High',
      triggeredAt: new Date().toISOString(),
    };

    const selfTarget = [req.authUser!.userId];
    const pushResult = await dispatchWebPushNotifications(
      {
        title: alert.title,
        body: alert.body,
        tag: 'elcraft-test-push',
        url: `/?tab=tugas&speakTaskId=test&assignee=${encodeURIComponent(displayName)}`,
        taskId: 'test',
      },
      selfTarget
    );

    broadcastTaskReminderAlert(alert, selfTarget);

    res.json({
      ok: true,
      sentCount: pushResult.sentCount,
      totalTargets: pushResult.totalTargets,
      alert,
    });
  });

  app.post(
    '/api/reminders/send-whatsapp',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const settings = createDefaultReminderSettings(store.reminderSettings);
      const taskId = sanitizeText(req.body?.taskId, 64);
      const target: ReminderTarget = VALID_REMINDER_TARGETS.includes(req.body?.target)
        ? (req.body.target as ReminderTarget)
        : 'owner';
      const customMessage = sanitizeText(req.body?.customMessage, 1000);

      let task: Task | undefined;
      let message = customMessage;
      if (taskId) {
        task = store.tasks.find((t) => t.id === taskId);
        if (!task) {
          res.status(404).json({ error: 'Tugas tidak ditemukan.' });
          return;
        }
        if (!message) {
          message = buildTaskWhatsappMessage(task);
        }
      }

      if (!message) {
        const pendingTasks = store.tasks.filter((t) => t.status !== 'selesai').slice(0, 5);
        message =
          pendingTasks.length > 0
            ? [
                '*[Rekap Pengingat To-Do elcraft karyawan]*',
                ...pendingTasks.map(
                  (t, i) => `${i + 1}. ${t.title} — ${t.assigneeName} (Tenggat: ${t.deadline})`
                ),
                'Cek detail lengkap di aplikasi elcraft karyawan.',
              ].join('\n')
            : '*[elcraft karyawan]* Koneksi WhatsApp aktif. Semua tugas to-do saat ini sudah selesai.';
      }

      const recipients: Array<{ label: string; phone: string }> = [];
      if (target === 'owner' || target === 'both') {
        if (settings.ownerWhatsapp) {
          recipients.push({ label: 'WA Saya (Owner)', phone: settings.ownerWhatsapp });
        }
      }
      if ((target === 'assignee' || target === 'both') && task) {
        const emp = store.employees.find((e) => e.id === task!.assigneeId);
        const empPhone = normalizeIndoPhone(emp?.phone || '');
        if (empPhone) {
          recipients.push({ label: `WA ${task.assigneeName}`, phone: empPhone });
        }
      }

      if (recipients.length === 0) {
        res.status(400).json({
          error:
            target === 'assignee'
              ? 'Nomor HP/WA karyawan penerima tugas belum diisi pada data karyawan.'
              : 'Nomor WhatsApp Owner belum disimpan. Isi nomor WA Anda di panel Koneksi WhatsApp terlebih dahulu.',
        });
        return;
      }

      const gateway = getWhatsappGatewayStatus();
      const results: Array<{
        label: string;
        phone: string;
        sent: boolean;
        waUrl: string;
        error?: string;
      }> = [];

      for (const rcpt of recipients) {
        const waUrl = `https://wa.me/${rcpt.phone}?text=${encodeURIComponent(message)}`;
        if (gateway.configured) {
          const sendRes = await sendWhatsappViaServerGateway(rcpt.phone, message);
          results.push({
            label: rcpt.label,
            phone: rcpt.phone,
            sent: sendRes.sent,
            waUrl,
            error: sendRes.error,
          });
        } else {
          results.push({
            label: rcpt.label,
            phone: rcpt.phone,
            sent: false,
            waUrl,
          });
        }
      }

      const anyAutoSent = results.some((r) => r.sent);
      if (anyAutoSent) {
        const actor = store.employees.find((e) => e.id === req.authUser!.userId);
        store.activities.unshift({
          id: `act-${Date.now()}`,
          user: actor?.name || 'Owner',
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
          action: 'Mengirim pengingat tugas otomatis ke WhatsApp',
          target: task ? task.title : recipients.map((r) => `+${r.phone}`).join(', '),
          timestamp: 'Baru saja',
          statusType: 'selesai',
        });
        saveStore(store);
        broadcastRealtimeUpdate('whatsapp-reminder-sent');
      }

      res.json({
        ok: true,
        mode: gateway.mode,
        autoSent: anyAutoSent,
        message,
        results,
      });
    }
  );

  app.post(
    '/api/reminders/trigger-task/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const taskId = sanitizeText(req.params.id, 64);
      const task = store.tasks.find((t) => t.id === taskId);
      if (!task) {
        res.status(404).json({ error: 'Tugas tidak ditemukan.' });
        return;
      }

      const alert: TaskReminderAlert = {
        taskId: task.id,
        title: `Pengingat Tugas: ${task.title}`,
        body: `${task.assigneeName} · Tenggat ${task.deadline}`,
        assigneeName: task.assigneeName,
        deadline: task.deadline,
        priority: task.priority,
        triggeredAt: new Date().toISOString(),
      };

      const targetUserIds = resolveReminderTargetUserIds(store, task);
      const pushRes =
        targetUserIds.length > 0
          ? await dispatchWebPushNotifications(
              {
                title: alert.title,
                body: alert.body,
                tag: `elcraft-task-reminder-${task.id}`,
                url: `/?tab=tugas&speakTaskId=${encodeURIComponent(task.id)}&assignee=${encodeURIComponent(task.assigneeName)}`,
                taskId: task.id,
              },
              targetUserIds
            )
          : { sentCount: 0, totalTargets: 0 };
      if (targetUserIds.length > 0) {
        broadcastTaskReminderAlert(alert, targetUserIds);
      }

      const settings = createDefaultReminderSettings(store.reminderSettings);
      const gateway = getWhatsappGatewayStatus();
      let whatsappSent = false;
      if (gateway.configured) {
        const targetMode = task.reminderTarget || 'assignee';
        const message = buildTaskWhatsappMessage(task);
        if ((targetMode === 'owner' || targetMode === 'both') && settings.ownerWhatsapp) {
          const waRes = await sendWhatsappViaServerGateway(settings.ownerWhatsapp, message);
          if (waRes.sent) whatsappSent = true;
        }
        if (targetMode === 'assignee' || targetMode === 'both') {
          const emp = store.employees.find((e) => e.id === task.assigneeId);
          const empPhone = normalizeIndoPhone(emp?.phone || '');
          if (empPhone) {
            const waRes = await sendWhatsappViaServerGateway(empPhone, message);
            if (waRes.sent) whatsappSent = true;
          }
        }
      }

      res.json({
        ok: true,
        pushSentCount: pushRes.sentCount,
        totalPushTargets: pushRes.totalTargets,
        skippedDisabled: targetUserIds.length === 0,
        whatsappSent,
        alert: targetUserIds.length > 0 ? alert : null,
      });
    }
  );

  // Automatic Background Reminder Scheduler (checks every 25 seconds)
  let reminderTickRunning = false;
  const runDueRemindersTick = async () => {
    if (reminderTickRunning) return;
    reminderTickRunning = true;
    try {
      const store = loadStore();
      const nowMs = Date.now();
      const dueTasks = store.tasks.filter((t) => {
        if (t.status === 'selesai') return false;
        const prodItems = Array.isArray(t.productionItems) ? t.productionItems : [];
        if (prodItems.length > 0 ? prodItems.every((it) => it.completed) : t.accStatus === 'pending') {
          return false;
        }
        if (!t.reminderEnabled || !t.reminderAt || t.reminderSentAt) return false;
        const ts = Date.parse(t.reminderAt);
        return !Number.isNaN(ts) && ts <= nowMs;
      });

      const todayStr = getJakartaDateStr();
      const dueArrivals = (store.procurement || []).filter((p) => {
        if (resolveServerDeliveryStatus(p) !== 'in_transit') return false;
        if (!p.estimatedArrival || p.estimatedArrival > todayStr) return false;
        return p.arrivalReminderSentAt !== todayStr;
      });

      if (dueTasks.length === 0 && dueArrivals.length === 0) return;

      const settings = createDefaultReminderSettings(store.reminderSettings);
      const gateway = getWhatsappGatewayStatus();

      for (const task of dueTasks) {
        task.reminderSentAt = new Date().toISOString();
        const alert: TaskReminderAlert = {
          taskId: task.id,
          title: `Pengingat Tugas: ${task.title}`,
          body: `${task.assigneeName} · Tenggat ${task.deadline}${task.description ? ` — ${task.description}` : ''}`,
          assigneeName: task.assigneeName,
          deadline: task.deadline,
          priority: task.priority,
          triggeredAt: task.reminderSentAt,
        };

        if (task.reminderChannelPush !== false && settings.autoPushEnabled) {
          const targetUserIds = resolveReminderTargetUserIds(store, task);
          if (targetUserIds.length > 0) {
            await dispatchWebPushNotifications(
              {
                title: alert.title,
                body: alert.body,
                tag: `elcraft-task-reminder-${task.id}`,
                url: `/?tab=tugas&speakTaskId=${encodeURIComponent(task.id)}&assignee=${encodeURIComponent(task.assigneeName)}`,
                taskId: task.id,
              },
              targetUserIds
            );
            broadcastTaskReminderAlert(alert, targetUserIds);
          }
        }

        if (task.reminderChannelWhatsapp && settings.autoWhatsappEnabled && gateway.configured) {
          const targetMode = task.reminderTarget || 'assignee';
          const message = buildTaskWhatsappMessage(task);
          if ((targetMode === 'owner' || targetMode === 'both') && settings.ownerWhatsapp) {
            await sendWhatsappViaServerGateway(settings.ownerWhatsapp, message);
          }
          if (targetMode === 'assignee' || targetMode === 'both') {
            const emp = store.employees.find((e) => e.id === task.assigneeId);
            const empPhone = normalizeIndoPhone(emp?.phone || '');
            if (empPhone) {
              await sendWhatsappViaServerGateway(empPhone, message);
            }
          }
        }

        store.activities.unshift({
          id: `act-rem-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user: 'Pengingat Otomatis',
          avatarUrl: task.assigneeAvatar,
          action: `Mengirim pengingat tugas untuk ${task.assigneeName}`,
          target: task.title,
          timestamp: 'Baru saja',
          statusType: task.status,
        });
      }

      for (const proc of dueArrivals) {
        const nowIso = new Date().toISOString();
        proc.arrivalReminderSentAt = todayStr;
        proc.updatedAt = nowIso;
        await notifyProcurementArrivalReminder(store, proc, todayStr, nowIso);
      }

      saveStore(store);
      if (dueTasks.length > 0) broadcastRealtimeUpdate('reminders-dispatched');
      if (dueArrivals.length > 0) broadcastRealtimeUpdate('procurement-updated');
    } catch (err) {
      console.error('Reminder scheduler error:', err instanceof Error ? err.message : err);
    } finally {
      reminderTickRunning = false;
    }
  };

  setInterval(() => {
    void runDueRemindersTick();
  }, 25000);

  const httpServer = http.createServer(app);

  // Static / Vite middleware
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      const setNoCacheHeaders = (res: http.ServerResponse) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      };
      const assetsDir = path.join(distDir, 'assets');
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            const base = path.basename(filePath);
            if (filePath.endsWith('.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
              setNoCacheHeaders(res);
            } else if (base === 'sw.js') {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              setNoCacheHeaders(res);
              res.setHeader('Service-Worker-Allowed', '/');
            } else if (
              base === 'index.html' ||
              base === 'version.json' ||
              base === 'registerSW.js' ||
              base === 'sw-push.js' ||
              /^workbox-.*\.js$/.test(base)
            ) {
              setNoCacheHeaders(res);
            } else if (filePath.startsWith(assetsDir + path.sep)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
      app.get('*', (_req: Request, res: Response) => {
        setNoCacheHeaders(res);
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`elcraft karyawan server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
