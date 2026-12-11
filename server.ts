import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import {
  calculateDistanceMeters,
  checkAiRateLimit,
  computeBeadCostPerPcs,
  constantTimeCompareStrings,
  createDefaultDriveSyncMeta,
  createSessionToken,
  DEFAULT_DRIVE_FILE_NAME,
  DEFAULT_DRIVE_FOLDER_NAME,
  DEFAULT_DRIVE_TARGET_EMAIL,
  getEnvAdminSetupCode,
  hashPassword,
  isValidMediaCategory,
  loadStore,
  resolveMediaFilePath,
  savePhotoToObjectStorage,
  saveStore,
  toPublicEmployee,
  validateAndSanitizeWorkspaceSnapshot,
  verifyMediaSignature,
  verifyPassword,
  verifySessionToken,
} from './server/store.ts';
import type { StoredEmployee, TokenPayload, WorkspaceStoreData } from './server/store.ts';
import type {
  AiImportRow,
  AttendanceRecord,
  AttendanceType,
  AuthUser,
  BeadIngredient,
  GoogleCalendarEvent,
  ProductCategory,
  ProductMaster,
  ProductionRecord,
  Task,
  TaskPriority,
  TaskStatus,
  UserRole,
} from './src/types/index.ts';

interface AuthenticatedRequest extends Request {
  authUser?: TokenPayload;
}

const VALID_ROLES: UserRole[] = ['owner', 'admin', 'produksi', 'konten', 'gudang'];
const VALID_CATEGORIES: ProductCategory[] = ['Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya'];
const VALID_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High'];
const VALID_STATUSES: TaskStatus[] = ['selesai', 'proses', 'terlambat'];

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
      return 'Admin Sistem';
    case 'produksi':
      return 'Tim Produksi';
    case 'konten':
      return 'Tim Konten';
    case 'gudang':
      return 'Kepala Gudang';
  }
}

function getDefaultJobTitle(role: UserRole): string {
  switch (role) {
    case 'owner':
      return 'Owner elcraft aksesoris';
    case 'admin':
      return 'Admin Sistem & Operasional';
    case 'produksi':
      return 'Tim Produksi Manik';
    case 'konten':
      return 'Tim Konten & Katalog';
    case 'gudang':
      return 'Kepala Gudang Bahan';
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
  if (currentEmp.userRole !== 'owner' && currentEmp.userRole !== 'admin') {
    res.status(403).json({
      error: 'Akses ditolak: hanya akun Owner dan Admin Sistem yang diizinkan mengakses aplikasi ini.',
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

  // Public auth status (no PII)
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const store = loadStore();
    const hasOwner = store.employees.some((e) => e.hasAccount && e.userRole === 'owner');
    const registeredCount = store.employees.filter((e) => e.hasAccount && e.accountStatus === 'active').length;
    const pendingCount = store.employees.filter((e) => e.hasAccount && e.accountStatus === 'pending').length;

    res.json({
      hasOwner,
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

  // Public self-registration disabled: App is strictly for Owner and Admin Sistem
  app.post('/api/auth/register', (_req: Request, res: Response) => {
    res.status(403).json({
      error:
        'Pendaftaran mandiri dinonaktifkan. Aplikasi elcraft karyawan hanya dapat diakses oleh Owner dan Admin Sistem yang didaftarkan oleh Owner/Admin.',
    });
  });

  // Login (Username + Password, strictly Owner & Admin Sistem only)
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const store = loadStore();
    const username = sanitizeText(req.body?.username, 32);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }

    const employee = store.employees.find(
      (e) => e.hasAccount && e.username && e.username.toLowerCase() === username.toLowerCase()
    );

    if (!employee || !employee.passwordHash || !verifyPassword(password, employee.passwordHash)) {
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    if (employee.userRole !== 'owner' && employee.userRole !== 'admin') {
      res.status(403).json({
        error: 'Akses ditolak: hanya Owner dan Admin Sistem yang dapat masuk ke aplikasi ini.',
      });
      return;
    }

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

    const visibleTasks = isManager
      ? store.tasks
      : store.tasks.filter((t) => t.assigneeId === userId);

    res.json({
      employees: visibleEmployees,
      workLocation: store.workLocation,
      attendance: visibleAttendance,
      products: store.products,
      production: visibleProduction,
      tasks: visibleTasks,
      activities: store.activities.slice(0, 60),
      driveSyncMeta: createDefaultDriveSyncMeta(store.driveSyncMeta),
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
            error: 'Pilih peran valid: Admin Sistem, Tim Produksi, Tim Konten, atau Kepala Gudang.',
          });
          return;
        }
        emp.userRole = assignedRole;
        emp.accountStatus = 'active';
        emp.role = getDefaultJobTitle(assignedRole);
        emp.department = getRoleDepartment(assignedRole);
        emp.status = 'Aktif';
        if (assignedRole !== 'admin') {
          emp.hasAccount = false;
          delete emp.passwordHash;
        }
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
      if (nextRole !== 'admin') {
        target.hasAccount = false;
        delete target.passwordHash;
      }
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
          error: 'Pilih peran valid: Admin Sistem, Tim Produksi, Tim Konten, atau Kepala Gudang.',
        });
        return;
      }

      let hasAccount = false;
      let passwordHash: string | undefined;
      if (role === 'admin' && (username || password)) {
        if (!validateUsername(username)) {
          res.status(400).json({ error: 'Username wajib 3-32 karakter (huruf, angka, titik, _ atau -).' });
          return;
        }
        if (password.length < 6 || password.length > 128) {
          res.status(400).json({ error: 'Password login Admin minimal 6 karakter.' });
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
        ...(role === 'admin' && username ? { username } : {}),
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

      const canLogin = target.userRole === 'owner' || target.userRole === 'admin';
      const username = sanitizeText(req.body?.username, 32);
      const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

      if (canLogin) {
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
        } else if (target.username && !target.passwordHash) {
          res.status(400).json({ error: 'Masukkan password minimal 6 karakter untuk mengaktifkan login.' });
          return;
        }
      } else {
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

  // Record Attendance (Owner / Admin records GPS + Live Camera Selfie for selected employee)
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
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const accuracyMeters = Math.max(0, Math.round(Number(req.body?.accuracyMeters) || 0));
    const source = req.body?.source === 'offline-sync' ? 'offline-sync' : 'live';
    const capturedAtRaw = typeof req.body?.capturedAt === 'string' ? req.body.capturedAt : '';

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      res.status(400).json({ error: 'Koordinat GPS wajib tersedia untuk mencatat absensi.' });
      return;
    }

    const distanceMeters = calculateDistanceMeters(
      latitude,
      longitude,
      store.workLocation.latitude,
      store.workLocation.longitude
    );
    const withinRadius = distanceMeters <= store.workLocation.radiusMeters;

    if (store.workLocation.enforceRadius && !withinRadius) {
      res.status(403).json({
        error: `Anda berada di luar radius lokasi kerja (${distanceMeters}m dari ${store.workLocation.locationName}, maksimal ${store.workLocation.radiusMeters}m).`,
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

    const parsedDate = capturedAtRaw && !Number.isNaN(Date.parse(capturedAtRaw))
      ? new Date(capturedAtRaw)
      : new Date();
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
      latitude,
      longitude,
      accuracyMeters,
      distanceMeters,
      withinRadius,
      photoUrl: savedPhotoUrl,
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
      action: `Absen ${type === 'masuk' ? 'Masuk' : 'Pulang'} (${source === 'offline-sync' ? 'Sinkron Offline' : 'Live GPS'})`,
      target: `Akurasi ±${accuracyMeters}m · Jarak ${distanceMeters}m`,
      timestamp: 'Baru saja',
      statusType: withinRadius ? 'selesai' : 'terlambat',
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
        updatedAt: new Date().toISOString(),
      };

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

  // Record Daily Production (TIM PRODUKSI / OWNER / ADMIN)
  app.post(
    '/api/production',
    requireAuth,
    requireRoles(['owner', 'admin', 'produksi']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const productId = sanitizeText(req.body?.productId, 64);
      const qty = Math.round(Number(req.body?.qty) || 0);
      const dateInput = sanitizeText(req.body?.date, 16);
      const notes = sanitizeText(req.body?.notes, 200);

      // Managers can input on behalf of an employee; Produksi role inputs for themselves
      const requestedEmpId = sanitizeText(req.body?.employeeId, 64);
      const targetEmpId =
        (req.authUser!.role === 'owner' || req.authUser!.role === 'admin') && requestedEmpId
          ? requestedEmpId
          : req.authUser!.userId;

      const employee = store.employees.find((e) => e.id === targetEmpId);
      const product = store.products.find((p) => p.id === productId);

      if (!employee) {
        res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
        return;
      }
      if (!product) {
        res.status(404).json({ error: 'Produk master tidak ditemukan.' });
        return;
      }
      if (qty <= 0 || qty > 100000) {
        res.status(400).json({ error: 'Jumlah produksi (pcs) harus antara 1 dan 100.000.' });
        return;
      }

      const workDate = /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
        ? dateInput
        : new Date().toISOString().slice(0, 10);

      let photoUrl: string | undefined;
      if (req.body?.photoDataUrl) {
        const saved = savePhotoToObjectStorage(req.body.photoDataUrl, 'production');
        if (!saved) {
          res.status(400).json({ error: 'Format foto bukti kerja harus JPEG/PNG maksimal 1.2 MB.' });
          return;
        }
        photoUrl = saved;
      }

      const todayAttendance = store.attendance.find(
        (a) => a.employeeId === employee.id && a.date === workDate
      );

      // Owner / Admin may confirm/override totalJasa and totalNilai directly
      const isManager = req.authUser!.role === 'owner' || req.authUser!.role === 'admin';
      const customTotalJasa =
        isManager && req.body?.totalJasa !== undefined && Number.isFinite(Number(req.body.totalJasa))
          ? Math.max(0, Math.round(Number(req.body.totalJasa)))
          : null;
      const customTotalNilai =
        isManager && req.body?.totalNilai !== undefined && Number.isFinite(Number(req.body.totalNilai))
          ? Math.max(0, Math.round(Number(req.body.totalNilai)))
          : null;

      const totalJasa = customTotalJasa !== null ? customTotalJasa : product.jasaPerPcs * qty;
      const totalNilai = customTotalNilai !== null ? customTotalNilai : product.nilaiJualPerPcs * qty;
      const jasaPerPcs = qty > 0 ? Math.round(totalJasa / qty) : product.jasaPerPcs;
      const nilaiJualPerPcs = qty > 0 ? Math.round(totalNilai / qty) : product.nilaiJualPerPcs;
      const totalBiayaBahan = product.biayaBahanPerPcs * qty;

      const record: ProductionRecord = {
        id: `prod-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        date: workDate,
        timestamp: new Date().toISOString(),
        employeeId: employee.id,
        employeeName: employee.name,
        productId: product.id,
        productName: product.name,
        category: product.category,
        qty,
        jasaPerPcs,
        nilaiJualPerPcs,
        totalJasa,
        totalNilai,
        totalBiayaBahan,
        attendanceId: todayAttendance?.id,
        photoUrl,
        notes: notes || undefined,
        source: 'manual',
      };

      store.production.unshift(record);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: employee.name,
        avatarUrl: photoUrl || employee.avatarUrl,
        action: `Mencatat ${qty} pcs ${product.name}`,
        target: `Jasa Rp${totalJasa.toLocaleString('id-ID')} · Nilai Rp${totalNilai.toLocaleString('id-ID')}`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('production-recorded');

      res.status(201).json({
        record,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // Confirm & Save Bulk Production Rows (Direct Excel Import OR AI Import)
  app.post(
    '/api/production/bulk',
    requireAuth,
    requireRoles(['owner', 'admin', 'produksi']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : [];
      if (rows.length === 0) {
        res.status(400).json({ error: 'Tidak ada baris produksi untuk disimpan.' });
        return;
      }

      const isManager = req.authUser!.role === 'owner' || req.authUser!.role === 'admin';
      const selfEmp = store.employees.find((e) => e.id === req.authUser!.userId)!;
      const inserted: ProductionRecord[] = [];
      let createdEmployeesCount = 0;
      let createdProductsCount = 0;

      for (let i = 0; i < rows.length; i += 1) {
        const raw = rows[i];
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const qty = Math.round(Number(r.qty) || 0);
        if (qty <= 0 || qty > 100000) continue;

        const dateInput = sanitizeText(r.date, 16);
        const workDate = /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
          ? dateInput
          : new Date().toISOString().slice(0, 10);

        // 1. Resolve or auto-create Employee (Owner / Admin only for other employees)
        const targetEmpId = isManager ? sanitizeText(r.employeeId, 64) : selfEmp.id;
        const rawEmpName = sanitizeText(r.employeeName, 64);
        const customDept = sanitizeText(r.department, 64) || 'Bros (Sarangan & Lem)';

        let employee =
          store.employees.find((e) => e.id === targetEmpId) ||
          (isManager && rawEmpName
            ? store.employees.find((e) => e.name.toLowerCase() === rawEmpName.toLowerCase())
            : undefined);

        if (!employee && isManager && rawEmpName) {
          employee = {
            id: `emp-imp-${Date.now()}-${i}-${Math.floor(Math.random() * 10000)}`,
            userRole: 'produksi',
            accountStatus: 'active',
            hasAccount: false,
            name: rawEmpName,
            role: 'Perajin Bros & Aksesoris',
            department: customDept,
            email: `${rawEmpName.toLowerCase().replace(/\s+/g, '.')}@brosaccessories.id`,
            phone: '-',
            location: store.workLocation.locationName,
            avatarUrl: '/src/assets/images/avatar_female_designer_1792315377800.jpg',
            bio: `Karyawan elcraft aksesoris (${customDept})`,
            status: 'Aktif',
            createdAt: new Date().toISOString(),
          };
          store.employees.push(employee);
          createdEmployeesCount += 1;
        }
        if (!employee) employee = selfEmp;

        // 2. Resolve or auto-create Product / Variant
        const productId = sanitizeText(r.productId, 64);
        const rawProdName = sanitizeText(r.productName, 100);
        let product =
          store.products.find((p) => p.id === productId) ||
          (rawProdName
            ? store.products.find((p) => p.name.toLowerCase() === rawProdName.toLowerCase())
            : undefined);

        const explicitTotalJasa =
          r.totalJasa !== null && r.totalJasa !== undefined && Number.isFinite(Number(r.totalJasa))
            ? Math.max(0, Math.round(Number(r.totalJasa)))
            : null;
        const explicitJasaPerPcs =
          r.jasaPerPcs !== null && r.jasaPerPcs !== undefined && Number.isFinite(Number(r.jasaPerPcs))
            ? Math.max(0, Math.round(Number(r.jasaPerPcs)))
            : null;
        const explicitTotalNilai =
          r.totalNilai !== null && r.totalNilai !== undefined && Number.isFinite(Number(r.totalNilai))
            ? Math.max(0, Math.round(Number(r.totalNilai)))
            : null;
        const explicitNilaiPerPcs =
          r.nilaiJualPerPcs !== null &&
          r.nilaiJualPerPcs !== undefined &&
          Number.isFinite(Number(r.nilaiJualPerPcs))
            ? Math.max(0, Math.round(Number(r.nilaiJualPerPcs)))
            : null;

        if (!product && isManager && rawProdName) {
          const derivedJasaPerPcs =
            explicitJasaPerPcs ?? (explicitTotalJasa !== null ? Math.round(explicitTotalJasa / qty) : 0);
          const derivedNilaiPerPcs =
            explicitNilaiPerPcs ?? (explicitTotalNilai !== null ? Math.round(explicitTotalNilai / qty) : 0);

          product = {
            id: `prd-imp-${Date.now()}-${i}-${Math.floor(Math.random() * 10000)}`,
            sku: `PRD-${100 + store.products.length + 1}`,
            name: rawProdName,
            category: normalizeCategory(r.category || rawProdName),
            jasaPerPcs: derivedJasaPerPcs,
            nilaiJualPerPcs: derivedNilaiPerPcs,
            biayaBahanPerPcs: 0,
            beads: [],
            updatedAt: new Date().toISOString(),
          };
          store.products.unshift(product);
          createdProductsCount += 1;
        }

        if (!product) continue;

        const totalJasa =
          isManager && explicitTotalJasa !== null
            ? explicitTotalJasa
            : isManager && explicitJasaPerPcs !== null
            ? explicitJasaPerPcs * qty
            : product.jasaPerPcs * qty;

        const totalNilai =
          isManager && explicitTotalNilai !== null
            ? explicitTotalNilai
            : isManager && explicitNilaiPerPcs !== null
            ? explicitNilaiPerPcs * qty
            : product.nilaiJualPerPcs * qty;

        const jasaPerPcs = qty > 0 ? Math.round(totalJasa / qty) : product.jasaPerPcs;
        const nilaiJualPerPcs = qty > 0 ? Math.round(totalNilai / qty) : product.nilaiJualPerPcs;
        const source = r.source === 'excel-import' ? 'excel-import' : 'ai-import';

        const record: ProductionRecord = {
          id: `prod-imp-${Date.now()}-${i}-${Math.floor(Math.random() * 10000)}`,
          date: workDate,
          timestamp: new Date().toISOString(),
          employeeId: employee.id,
          employeeName: employee.name,
          productId: product.id,
          productName: product.name,
          category: product.category,
          qty,
          jasaPerPcs,
          nilaiJualPerPcs,
          totalJasa,
          totalNilai,
          totalBiayaBahan: product.biayaBahanPerPcs * qty,
          notes:
            sanitizeText(r.notes, 160) ||
            (source === 'excel-import' ? 'Diimpor via Excel Produksi' : 'Diimpor via AI Rekap Produksi'),
          source,
        };
        store.production.unshift(record);
        inserted.push(record);
      }

      if (inserted.length === 0) {
        res.status(400).json({
          error: 'Pastikan setiap baris memiliki nama produk/bros yang valid dan jumlah pcs > 0.',
        });
        return;
      }

      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: selfEmp.name,
        avatarUrl: selfEmp.avatarUrl,
        action: `Mengimpor ${inserted.length} baris hasil produksi`,
        target: `Total ${inserted.reduce((s, x) => s + x.qty, 0)} pcs`,
        timestamp: 'Baru saja',
        statusType: 'selesai',
      });
      saveStore(store);
      broadcastRealtimeUpdate('production-imported');

      res.status(201).json({
        insertedCount: inserted.length,
        createdEmployeesCount,
        createdProductsCount,
        records: inserted,
        employees: store.employees.map(toPublicEmployee),
        products: store.products,
        activities: store.activities.slice(0, 60),
      });
    }
  );

  // AI Production Import Classifier (Excel/CSV text chunks OR Scanned PDF/Image pages)
  app.post(
    '/api/ai/classify-production',
    requireAuth,
    requireRoles(['owner', 'admin', 'produksi']),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!checkAiRateLimit(req.authUser!.userId, 40)) {
        res.status(429).json({
          error: 'Batas pemanggilan AI per jam tercapai. Silakan coba beberapa saat lagi.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Layanan AI server belum dikonfigurasi. Pastikan GEMINI_API_KEY aktif di Secrets.',
        });
        return;
      }

      const store = loadStore();
      const textChunk = typeof req.body?.textChunk === 'string' ? req.body.textChunk.trim().slice(0, 25000) : '';
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';

      if (!textChunk && !imageBase64) {
        res.status(400).json({ error: 'Konten teks atau gambar dokumen tidak boleh kosong.' });
        return;
      }

      const productListPrompt = store.products
        .map((p) => `- ID:${p.id} | Nama:"${p.name}" | Kategori:${p.category}`)
        .join('\n');
      const employeeListPrompt = store.employees
        .map((e) => `- ID:${e.id} | Nama:"${e.name}"`)
        .join('\n');

      const instruction = `Anda adalah sistem klasifikasi rekap produksi aksesoris manik-manik "elcraft aksesoris".
Ekstrak setiap baris hasil produksi dari dokumen berikut.
Untuk setiap baris tentukan:
- date (format YYYY-MM-DD, gunakan hari ini ${new Date().toISOString().slice(0, 10)} jika tahun/tanggal tidak tercantum)
- employeeNameRaw (nama karyawan di dokumen)
- productNameRaw (nama produk/model di dokumen)
- category (pilih tepat satu: Bros, Cincin, Gelang, Kalung, atau Lainnya)
- qty (angka bulat jumlah pcs > 0)
- matchedProductId (ID produk master dari daftar berikut jika cocok secara makna/nama, atau kosong "" jika tidak ada yang cocok)
- matchedEmployeeId (ID karyawan dari daftar berikut jika namanya cocok, atau kosong "" jika tidak cocok)
- notes (catatan singkat jika ada)

DAFTAR PRODUK MASTER:
${productListPrompt}

DAFTAR KARYAWAN:
${employeeListPrompt}`;

      try {
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
          { text: instruction },
        ];

        if (textChunk) {
          parts.push({ text: `DATA DOKUMEN:\n${textChunk}` });
        }

        if (imageBase64) {
          const imgMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
            imageBase64.trim()
          );
          if (!imgMatch || imgMatch[2].length > 4_000_000) {
            res.status(400).json({ error: 'Gambar scan PDF/dokumen tidak valid atau terlalu besar.' });
            return;
          }
          parts.push({
            inlineData: {
              mimeType: imgMatch[1] === 'jpg' ? 'image/jpeg' : imgMatch[1],
              data: imgMatch[2],
            },
          });
        }

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                rows: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      date: { type: Type.STRING },
                      employeeNameRaw: { type: Type.STRING },
                      productNameRaw: { type: Type.STRING },
                      category: { type: Type.STRING },
                      qty: { type: Type.INTEGER },
                      matchedProductId: { type: Type.STRING },
                      matchedEmployeeId: { type: Type.STRING },
                      notes: { type: Type.STRING },
                    },
                    required: ['productNameRaw', 'category', 'qty'],
                  },
                },
              },
              required: ['rows'],
            },
          },
        });

        const parsed = JSON.parse(response.text || '{"rows":[]}') as {
          rows?: Array<Record<string, unknown>>;
        };
        const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];

        const classified: AiImportRow[] = rawRows
          .filter((r) => Number(r.qty) > 0 && sanitizeText(r.productNameRaw, 120))
          .map((r, idx) => {
            const rawProdId = sanitizeText(r.matchedProductId, 64);
            const rawProdName = sanitizeText(r.productNameRaw, 120);
            const matchedProduct =
              store.products.find((p) => p.id === rawProdId) ||
              store.products.find((p) => p.name.toLowerCase() === rawProdName.toLowerCase()) ||
              store.products.find((p) =>
                p.name.toLowerCase().includes(rawProdName.toLowerCase()) ||
                rawProdName.toLowerCase().includes(p.name.toLowerCase())
              );

            const rawEmpId = sanitizeText(r.matchedEmployeeId, 64);
            const rawEmpName = sanitizeText(r.employeeNameRaw, 80) || req.authUser!.username;
            const matchedEmployee =
              store.employees.find((e) => e.id === rawEmpId) ||
              store.employees.find((e) => e.name.toLowerCase() === rawEmpName.toLowerCase()) ||
              store.employees.find((e) => e.name.toLowerCase().includes(rawEmpName.toLowerCase()));

            const qty = Math.max(1, Math.round(Number(r.qty) || 1));
            const jasaPerPcs = matchedProduct ? matchedProduct.jasaPerPcs : 0;
            const nilaiJualPerPcs = matchedProduct ? matchedProduct.nilaiJualPerPcs : 0;

            return {
              rowId: `ai-row-${Date.now()}-${idx}`,
              date: /^\d{4}-\d{2}-\d{2}$/.test(String(r.date ?? ''))
                ? String(r.date)
                : new Date().toISOString().slice(0, 10),
              employeeNameRaw: rawEmpName,
              matchedEmployeeId: matchedEmployee?.id,
              matchedEmployeeName: matchedEmployee?.name,
              productNameRaw: rawProdName,
              category: matchedProduct ? matchedProduct.category : normalizeCategory(r.category),
              matchedProductId: matchedProduct?.id,
              matchedProductName: matchedProduct?.name,
              qty,
              matchStatus: matchedProduct ? 'cocok' : 'tidak_cocok',
              jasaPerPcs,
              nilaiJualPerPcs,
              totalJasa: jasaPerPcs * qty,
              totalNilai: nilaiJualPerPcs * qty,
              notes: sanitizeText(r.notes, 160),
            };
          });

        res.json({ rows: classified });
      } catch (err) {
        console.error('AI production classification error:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Gagal memproses dokumen produksi dengan AI.' });
      }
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
          contents: `Anda adalah asisten Kepala Gudang brand aksesoris manik-manik "elcraft aksesoris".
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

  // Tasks CRUD (OWNER / ADMIN assign; Employee updates own tasks with photo/link proof)
  app.post(
    '/api/tasks',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const title = sanitizeText(req.body?.title, 140);
      const description = sanitizeText(req.body?.description, 400);
      const assigneeId = sanitizeText(req.body?.assigneeId, 64);
      const deadline = sanitizeText(req.body?.deadline, 32) || new Date().toISOString().slice(0, 10);
      const priority = VALID_PRIORITIES.includes(req.body?.priority)
        ? (req.body.priority as TaskPriority)
        : 'Medium';

      if (!title) {
        res.status(400).json({ error: 'Judul tugas wajib diisi.' });
        return;
      }

      const assignee = store.employees.find((e) => e.id === assigneeId);
      if (!assignee) {
        res.status(404).json({ error: 'Karyawan penerima tugas tidak ditemukan.' });
        return;
      }

      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const newTask: Task = {
        id: `TSK-${100 + store.tasks.length + Math.floor(Math.random() * 90 + 1)}`,
        title,
        description: description || undefined,
        assigneeId: assignee.id,
        assigneeName: assignee.name,
        assigneeAvatar: assignee.avatarUrl,
        priority,
        deadline,
        status: 'proses',
        progressPercent: 0,
        createdBy: actor?.name || 'Admin',
        createdAt: new Date().toISOString(),
      };

      store.tasks.unshift(newTask);
      store.activities.unshift({
        id: `act-${Date.now()}`,
        user: actor?.name || 'Admin',
        avatarUrl: actor?.avatarUrl || assignee.avatarUrl,
        action: `Memberi tugas kepada ${assignee.name}`,
        target: newTask.title,
        timestamp: 'Baru saja',
        statusType: 'proses',
      });
      saveStore(store);
      broadcastRealtimeUpdate('task-created');

      res.status(201).json({ task: newTask, activities: store.activities.slice(0, 60) });
    }
  );

  app.patch('/api/tasks/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const store = loadStore();
    const taskId = sanitizeText(req.params.id, 64);
    const taskIdx = store.tasks.findIndex((t) => t.id === taskId);
    if (taskIdx === -1) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }

    const task = store.tasks[taskIdx];
    const isManager = req.authUser!.role === 'owner' || req.authUser!.role === 'admin';
    if (!isManager && task.assigneeId !== req.authUser!.userId) {
      res.status(403).json({ error: 'Anda hanya dapat memperbarui tugas milik Anda sendiri.' });
      return;
    }

    const nextStatus = VALID_STATUSES.includes(req.body?.status)
      ? (req.body.status as TaskStatus)
      : task.status;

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

    const updatedTask: Task = {
      ...task,
      status: nextStatus,
      progressPercent: nextStatus === 'selesai' ? 100 : nextStatus === 'terlambat' ? 40 : 50,
      proofPhotoUrl,
      proofLink,
      completedAt: nextStatus === 'selesai' ? new Date().toISOString() : undefined,
    };
    store.tasks[taskIdx] = updatedTask;

    const actor = store.employees.find((e) => e.id === req.authUser!.userId);
    store.activities.unshift({
      id: `act-${Date.now()}`,
      user: actor?.name || task.assigneeName,
      avatarUrl: actor?.avatarUrl || task.assigneeAvatar,
      action:
        nextStatus === 'selesai'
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

  app.delete(
    '/api/tasks/:id',
    requireAuth,
    requireRoles(['owner', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const taskId = sanitizeText(req.params.id, 64);
      const idx = store.tasks.findIndex((t) => t.id === taskId);
      if (idx === -1) {
        res.status(404).json({ error: 'Tugas tidak ditemukan.' });
        return;
      }
      const [removed] = store.tasks.splice(idx, 1);
      saveStore(store);
      broadcastRealtimeUpdate('task-deleted');

      res.json({ removed, activities: store.activities.slice(0, 60) });
    }
  );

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

  async function driveFetchJson<T>(
    url: string,
    driveToken: string,
    init?: RequestInit
  ): Promise<{ ok: boolean; status: number; data?: T; errorMessage?: string }> {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${driveToken}`,
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      let errorMessage = `Google Drive HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) {
          errorMessage = errJson.error.message;
        }
      } catch {
        // ignore parse error
      }
      return { ok: false, status: res.status, errorMessage };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  }

  async function verifyDriveTokenAndUser(driveToken: string): Promise<{
    ok: boolean;
    status: number;
    user?: DriveUserInfo;
    errorMessage?: string;
  }> {
    const res = await driveFetchJson<{ user?: DriveUserInfo }>(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)',
      driveToken
    );
    if (!res.ok) {
      return { ok: false, status: res.status, errorMessage: res.errorMessage };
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

  function buildDriveMultipartRelatedBody(
    metadata: Record<string, unknown>,
    jsonContent: string
  ): { boundary: string; body: string } {
    const boundary = `elcraft_drive_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const body =
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${jsonContent}\r\n` +
      `--${boundary}--`;
    return { boundary, body };
  }

  app.get(
    '/api/drive/status',
    requireAuth,
    requireRoles(['owner', 'admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const meta = createDefaultDriveSyncMeta(store.driveSyncMeta);
      const driveToken = extractDriveAccessToken(req);

      if (!driveToken) {
        res.json({
          driveSyncMeta: meta,
          needsAuth: true,
          connectedUser: null,
          isTargetEmailMatch: false,
          remoteFile: null,
        });
        return;
      }

      const authCheck = await verifyDriveTokenAndUser(driveToken);
      if (!authCheck.ok) {
        res.json({
          driveSyncMeta: meta,
          needsAuth: authCheck.status === 401 || authCheck.status === 403,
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
        needsAuth: false,
        connectedUser: authCheck.user || null,
        isTargetEmailMatch,
        remoteFile,
      });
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

      const authCheck = await verifyDriveTokenAndUser(driveToken);
      if (!authCheck.ok) {
        res.status(authCheck.status === 401 || authCheck.status === 403 ? 401 : 502).json({
          error:
            authCheck.status === 401 || authCheck.status === 403
              ? 'Token Google Drive kedaluwarsa atau ditolak. Silakan masuk ulang dengan Google.'
              : authCheck.errorMessage || 'Gagal memeriksa akun Google Drive.',
          needsAuth: authCheck.status === 401 || authCheck.status === 403,
        });
        return;
      }

      const connectedEmail = authCheck.user?.emailAddress || '';
      const store = loadStore();
      const actor = store.employees.find((e) => e.id === req.authUser!.userId);
      const prevMeta = createDefaultDriveSyncMeta(store.driveSyncMeta);

      try {
        const folder = await findOrCreateCentralFolder(driveToken, prevMeta.folderId);
        const existingFile = await findCentralDbFile(driveToken, prevMeta.fileId, folder.id);
        const syncedAt = new Date().toISOString();

        const nextMeta = createDefaultDriveSyncMeta({
          ...prevMeta,
          connectedEmail,
          folderId: folder.id,
          folderName: folder.name,
          fileId: existingFile?.id,
          fileName: DEFAULT_DRIVE_FILE_NAME,
          lastSyncedAt: syncedAt,
          lastDirection: 'push',
          lastSyncedBy: actor?.name || req.authUser!.username,
        });

        const payloadToSave: WorkspaceStoreData & { exportedAt: string; appName: string } = {
          appName: 'elcraft karyawan',
          exportedAt: syncedAt,
          employees: store.employees,
          workLocation: store.workLocation,
          attendance: store.attendance,
          products: store.products,
          production: store.production,
          tasks: store.tasks,
          activities: store.activities,
          driveSyncMeta: nextMeta,
        };

        const jsonContent = JSON.stringify(payloadToSave, null, 2);
        const metadata: Record<string, unknown> = existingFile
          ? { name: DEFAULT_DRIVE_FILE_NAME, mimeType: 'application/json' }
          : {
              name: DEFAULT_DRIVE_FILE_NAME,
              mimeType: 'application/json',
              parents: [folder.id],
            };

        const { boundary, body } = buildDriveMultipartRelatedBody(metadata, jsonContent);
        const uploadUrl = existingFile
          ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFile.id)}?uploadType=multipart&fields=id,name,modifiedTime,webViewLink`
          : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,webViewLink';

        const uploadRes = await driveFetchJson<DriveFileSummary>(uploadUrl, driveToken, {
          method: existingFile ? 'PATCH' : 'POST',
          headers: {
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body,
        });

        if (!uploadRes.ok || !uploadRes.data) {
          res.status(uploadRes.status === 401 ? 401 : 502).json({
            error: uploadRes.errorMessage || 'Gagal mengunggah database ke Google Drive.',
            needsAuth: uploadRes.status === 401 || uploadRes.status === 403,
          });
          return;
        }

        nextMeta.fileId = uploadRes.data.id;
        store.driveSyncMeta = nextMeta;
        store.activities.unshift({
          id: `act-${Date.now()}`,
          user: actor?.name || 'Owner',
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
          action: 'Menyinkronkan data server pusat ke Google Drive',
          target: connectedEmail || DEFAULT_DRIVE_TARGET_EMAIL,
          timestamp: 'Baru saja',
          statusType: 'selesai',
        });
        saveStore(store);
        broadcastRealtimeUpdate('drive-pushed');

        res.json({
          ok: true,
          driveSyncMeta: nextMeta,
          remoteFile: uploadRes.data,
          connectedEmail,
          isTargetEmailMatch: connectedEmail.toLowerCase() === DEFAULT_DRIVE_TARGET_EMAIL.toLowerCase(),
          activities: store.activities.slice(0, 60),
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Gagal menyinkronkan data ke Google Drive.',
        });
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
        res.status(authCheck.status === 401 || authCheck.status === 403 ? 401 : 502).json({
          error:
            authCheck.status === 401 || authCheck.status === 403
              ? 'Token Google Drive kedaluwarsa atau ditolak. Silakan masuk ulang dengan Google.'
              : authCheck.errorMessage || 'Gagal memeriksa akun Google Drive.',
          needsAuth: authCheck.status === 401 || authCheck.status === 403,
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
            headers: { Authorization: `Bearer ${driveToken}` },
          }
        );

        if (!downloadRes.ok) {
          res.status(downloadRes.status === 401 ? 401 : 502).json({
            error: `Gagal mengunduh berkas database dari Google Drive (HTTP ${downloadRes.status}).`,
            needsAuth: downloadRes.status === 401 || downloadRes.status === 403,
          });
          return;
        }

        const rawJson = (await downloadRes.json()) as unknown;
        const validatedStore = validateAndSanitizeWorkspaceSnapshot(rawJson, currentStore);
        if (!validatedStore) {
          res.status(422).json({
            error: 'Format berkas Google Drive tidak valid sebagai database elcraft karyawan.',
          });
          return;
        }

        const actor = currentStore.employees.find((e) => e.id === req.authUser!.userId);
        const syncedAt = new Date().toISOString();
        const nextMeta = createDefaultDriveSyncMeta({
          ...validatedStore.driveSyncMeta,
          connectedEmail,
          folderId: folder?.id || targetFile.parents?.[0] || prevMeta.folderId,
          folderName: folder?.name || DEFAULT_DRIVE_FOLDER_NAME,
          fileId: targetFile.id,
          fileName: targetFile.name,
          lastSyncedAt: syncedAt,
          lastDirection: 'pull',
          lastSyncedBy: actor?.name || req.authUser!.username,
        });

        validatedStore.driveSyncMeta = nextMeta;
        validatedStore.activities.unshift({
          id: `act-${Date.now()}`,
          user: actor?.name || 'Owner',
          avatarUrl: actor?.avatarUrl || '/src/assets/images/avatar_female_lead_1792315360062.jpg',
          action: 'Memulihkan data server pusat dari Google Drive',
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
          tasks: validatedStore.tasks,
          activities: validatedStore.activities.slice(0, 60),
          driveSyncMeta: nextMeta,
          remoteFile: targetFile,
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

      const authCheck = await verifyDriveTokenAndUser(googleToken);
      if (!authCheck.ok) {
        res.json({
          needsAuth: authCheck.status === 401 || authCheck.status === 403,
          events: [],
          connectedUser: null,
          isTargetEmailMatch: false,
          error: authCheck.errorMessage,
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
        const isAuthErr = calRes.status === 401 || calRes.status === 403;
        res.status(isAuthErr ? 401 : 502).json({
          needsAuth: isAuthErr,
          scopeMissing: calRes.status === 403,
          events: [],
          connectedUser: authCheck.user || null,
          error: isAuthErr
            ? 'Izin Google Calendar belum aktif atau token kedaluwarsa. Silakan klik "Sign in with Google" ulang.'
            : calRes.errorMessage || 'Gagal mengambil jadwal dari Google Calendar.',
        });
        return;
      }

      const email = authCheck.user?.emailAddress?.toLowerCase() || '';
      res.json({
        needsAuth: false,
        connectedUser: authCheck.user || null,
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
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            } else if (filePath.endsWith('sw.js')) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
              res.setHeader('Service-Worker-Allowed', '/');
            }
          },
        })
      );
      app.get('*', (_req: Request, res: Response) => {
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
