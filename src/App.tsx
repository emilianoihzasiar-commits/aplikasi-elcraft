import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getProcurementDeliveryStatus,
  type ActivityItem,
  type AttendanceRecord,
  type AuthUser,
  type DriveSyncMeta,
  type Employee,
  type FirestoreSyncState,
  type MaterialStockItem,
  type PeriodFilter,
  type ProcurementRecord,
  type ProductMaster,
  type ProductionRecord,
  type ReminderSettings,
  type ReminderTarget,
  type StockMovementRecord,
  type Task,
  type TaskAlertKind,
  type TaskPriority,
  type TaskReminderAlert,
  type TaskStatus,
  type ViolationRecord,
  type WorkLocationSetting,
} from './types';
import { getLocalDateStr, isDateInPeriod } from './utils/periodFilter';
import {
  playVoiceNotificationRingtone,
  registerDevicePushSubscription,
  showLocalDeviceNotification,
  syncExistingPushSubscription,
  unlockReminderAudio,
} from './utils/reminders';
import {
  exportFullReportExcel,
  exportFullReportPdf,
  exportMonthlyEmployeePerformanceExcel,
} from './utils/brosExportImport';
import {
  clearDriveAccessToken,
  formatGoogleAuthError,
  getDriveAccessToken,
  signInGoogleDrive,
  subscribeDriveToken,
} from './utils/googleDriveAuth';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './utils/firebase';
import {
  pushSnapshotToFirestore,
  reconcileWithFirestore,
  resetFirestoreSyncCache,
  restoreFromFirestore,
} from './utils/firestoreSync';
import { AuthGate } from './components/AuthGate';
import { Navbar } from './components/Navbar';
import { GlobalPeriodBar } from './components/GlobalPeriodBar';
import { OwnerDashboard } from './components/OwnerDashboard';
import { OwnerJobdeskPanel } from './components/OwnerJobdeskPanel';
import { CloudFirestoreStatusCard } from './components/CloudFirestoreStatusCard';
import { GoogleDriveServerPanel } from './components/GoogleDriveServerPanel';
import { AttendancePanel, type QueuedAttendancePayload } from './components/AttendancePanel';
import { ProductionPanel } from './components/ProductionPanel';
import { ProductsMasterPanel } from './components/ProductsMasterPanel';
import { ProcurementAiPanel } from './components/ProcurementAiPanel';
import { ReminderWhatsappPanel } from './components/ReminderWhatsappPanel';
import { TaskBoard } from './components/TaskBoard';
import { GoogleCalendarPanel } from './components/GoogleCalendarPanel';
import { ActivityFeed } from './components/ActivityFeed';
import { AddTaskModal } from './components/AddTaskModal';
import { ProposeProductionModal } from './components/ProposeProductionModal';
import { EmployeeDetailModal } from './components/EmployeeDetailModal';
import { EmployeeFormModal } from './components/EmployeeFormModal';
import { ViolationFormModal } from './components/ViolationFormModal';
import { MyViolationsPanel } from './components/MyViolationsPanel';
import { GuideAndSchemaModal } from './components/GuideAndSchemaModal';
import { OfflineIndicator, useOnlineStatus } from './components/OfflineIndicator';
import { PWAUpdatePrompt } from './components/PWAUpdatePrompt';
import { AlertTriangle, BellRing, CloudUpload, ShieldCheck, X } from 'lucide-react';

const OFFLINE_QUEUE_KEY = 'elcraft_karyawan_offline_attendance';
const AUTH_SESSION_KEY = 'elcraft_auth_session';
const DRIVE_AUTO_SYNC_PREF_KEY = 'elcraft_drive_auto_sync_pref';

function readDriveAutoSyncPref(): boolean {
  try {
    return localStorage.getItem(DRIVE_AUTO_SYNC_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDriveAutoSyncPref(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(DRIVE_AUTO_SYNC_PREF_KEY, '1');
    } else {
      localStorage.removeItem(DRIVE_AUTO_SYNC_PREF_KEY);
    }
  } catch {
    // ignore storage quota/privacy errors
  }
}

function readStoredAuthSession(): { token: string; user: AuthUser } | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; user?: AuthUser };
    if (parsed && typeof parsed.token === 'string' && parsed.user && parsed.user.id) {
      return { token: parsed.token, user: parsed.user };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredAuthSession(session: { token: string; user: AuthUser } | null): void {
  try {
    if (!session) {
      localStorage.removeItem(AUTH_SESSION_KEY);
    } else {
      localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

function readOfflineQueue(): QueuedAttendancePayload[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function App() {
  const isOnline = useOnlineStatus();
  const initialSession = useMemo(() => readStoredAuthSession(), []);

  const [authToken, setAuthToken] = useState<string | null>(initialSession?.token ?? null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(initialSession?.user ?? null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam) return tabParam;
    }
    if (initialSession?.user) {
      const r = initialSession.user.role;
      if (r === 'owner' || r === 'admin') return 'dashboard';
      if (r === 'gudang') return 'kulakan';
      return 'absensi';
    }
    return 'dashboard';
  });
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [workLocation, setWorkLocation] = useState<WorkLocationSetting>({
    locationName: 'Workshop Utama elcraft aksesoris',
    latitude: -6.917464,
    longitude: 107.619123,
    radiusMeters: 250,
    enforceRadius: false,
  });
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [products, setProducts] = useState<ProductMaster[]>([]);
  const [production, setProduction] = useState<ProductionRecord[]>([]);
  const [procurement, setProcurement] = useState<ProcurementRecord[]>([]);
  const [materials, setMaterials] = useState<MaterialStockItem[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [stockMovementsTotal, setStockMovementsTotal] = useState<number>(0);
  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [produkSubTab, setProdukSubTab] = useState<'produk' | 'stok'>('produk');
  const [kulakanSubTab, setKulakanSubTab] = useState<'pengajuan' | 'pengiriman' | 'catatan'>(() => {
    if (typeof window !== 'undefined') {
      const subParam = new URLSearchParams(window.location.search).get('sub');
      if (subParam === 'pengajuan' || subParam === 'pengiriman' || subParam === 'catatan') {
        return subParam;
      }
    }
    return 'catatan';
  });
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [driveSyncMeta, setDriveSyncMeta] = useState<DriveSyncMeta | null>(null);
  const [driveAutoSyncEnabled, setDriveAutoSyncEnabled] = useState(false);
  const [driveAutoSyncStatus, setDriveAutoSyncStatus] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [driveHasUnsyncedChanges, setDriveHasUnsyncedChanges] = useState(false);
  const driveAutoSyncEnabledRef = useRef(false);
  const driveSyncMetaRef = useRef<DriveSyncMeta | null>(null);
  const driveAutoSyncTimerRef = useRef<number | null>(null);
  const driveAutoSyncInFlightRef = useRef(false);
  const drivePendingPushRef = useRef(false);
  const [firestoreState, setFirestoreState] = useState<FirestoreSyncState>({
    status: 'signed_out',
    needsLogin: true,
    message: 'Masuk dengan akun Google Owner agar seluruh data otomatis tersimpan permanen.',
  });
  const firestoreSyncTimerRef = useRef<number | null>(null);
  const firestoreInFlightRef = useRef(false);
  const firestorePendingPushRef = useRef(false);
  const firestoreReconciledKeyRef = useRef<string | null>(null);
  const [cloudBannerDismissed, setCloudBannerDismissed] = useState(false);
  const [cloudBannerSigningIn, setCloudBannerSigningIn] = useState(false);
  const [cloudBannerError, setCloudBannerError] = useState<string | null>(null);
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings | null>(null);
  const [liveReminderAlert, setLiveReminderAlert] = useState<TaskReminderAlert | null>(null);
  const [pushActiveEmployeeIds, setPushActiveEmployeeIds] = useState<string[]>([]);
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [userPushDevices, setUserPushDevices] = useState<number>(0);
  const [selfNotificationsEnabled, setSelfNotificationsEnabled] = useState(true);
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);
  const [activatingPushBanner, setActivatingPushBanner] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<QueuedAttendancePayload[]>(readOfflineQueue);

  const [period, setPeriod] = useState<PeriodFilter>({
    preset: 'all',
    startDate: getLocalDateStr(),
    endDate: getLocalDateStr(),
  });

  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [isProposeProductionOpen, setIsProposeProductionOpen] = useState(false);
  const [isAddEmployeeOpen, setIsAddEmployeeOpen] = useState(false);
  const [preselectedTaskAssigneeId, setPreselectedTaskAssigneeId] = useState<string | null>(null);
  const [editingEmployeeExternal, setEditingEmployeeExternal] = useState<Employee | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [violationModal, setViolationModal] = useState<{
    employee: Employee;
    editing: ViolationRecord | null;
  } | null>(null);

  const openAddTaskModal = (assigneeId?: string) => {
    setPreselectedTaskAssigneeId(assigneeId || null);
    setIsAddTaskOpen(true);
  };

  const fetchWorkspace = useCallback(async (token: string) => {
    setIsLoadingWorkspace(true);
    try {
      const res = await fetch('/api/workspace', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        writeStoredAuthSession(null);
        setAuthToken(null);
        setCurrentUser(null);
        setSessionNotice(
          res.status === 403
            ? 'Akses akun Anda sedang tidak aktif atau menunggu persetujuan Owner.'
            : 'Sesi login Anda berakhir atau server baru dimulai ulang. Silakan masuk kembali.'
        );
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setEmployees(data.employees || []);
      if (data.workLocation) setWorkLocation(data.workLocation);
      setAttendance(data.attendance || []);
      setProducts(data.products || []);
      setProduction(data.production || []);
      setProcurement(data.procurement || []);
      setMaterials(data.materials || []);
      setStockMovements(data.stockMovements || []);
      setStockMovementsTotal(
        typeof data.stockMovementsTotal === 'number'
          ? data.stockMovementsTotal
          : (data.stockMovements || []).length
      );
      setViolations(data.violations || []);
      setTasks(data.tasks || []);
      setActivities(data.activities || []);
      if (data.driveSyncMeta) setDriveSyncMeta(data.driveSyncMeta);
      if (data.reminderSettings) setReminderSettings(data.reminderSettings);
      if (Array.isArray(data.pushActiveEmployeeIds)) {
        setPushActiveEmployeeIds(data.pushActiveEmployeeIds);
      }
      if (typeof data.selfNotificationsEnabled === 'boolean') {
        setSelfNotificationsEnabled(data.selfNotificationsEnabled);
      }
      if (data.storeMeta && typeof data.storeMeta === 'object') {
        const meta = data.storeMeta as {
          revision?: number;
          isFreshSeed?: boolean;
          lastMutatedAt?: string;
          lastCloudSyncAt?: string;
        };
        const lastMutatedMs = meta.lastMutatedAt ? Date.parse(meta.lastMutatedAt) : NaN;
        const lastCloudSyncMs = meta.lastCloudSyncAt ? Date.parse(meta.lastCloudSyncAt) : NaN;
        const hasUnsyncedServerMutations =
          !meta.isFreshSeed &&
          Number.isFinite(lastMutatedMs) &&
          (!Number.isFinite(lastCloudSyncMs) || lastMutatedMs > lastCloudSyncMs);
        if (hasUnsyncedServerMutations) {
          if (firestoreReconciledKeyRef.current !== null) {
            scheduleFirestoreAutoPushRef.current();
          }
          if (driveAutoSyncEnabledRef.current) {
            scheduleDriveAutoPushRef.current();
          }
        }
      }
    } finally {
      setIsLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    if (initialSession?.token) {
      void fetchWorkspace(initialSession.token);
    }
  }, [initialSession, fetchWorkspace]);

  const handleAuthenticated = (token: string, user: AuthUser) => {
    setSessionNotice(null);
    writeStoredAuthSession({ token, user });
    setAuthToken(token);
    setCurrentUser(user);
    const searchParams =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const tabParam = searchParams?.get('tab') ?? null;
    const subParam = searchParams?.get('sub') ?? null;
    if (subParam === 'pengajuan' || subParam === 'catatan') {
      setKulakanSubTab(subParam);
    }
    if (tabParam) {
      setActiveTab(tabParam);
    } else {
      const isManager = user.role === 'owner' || user.role === 'admin';
      if (isManager) {
        setActiveTab('dashboard');
      } else if (user.role === 'gudang') {
        setActiveTab('kulakan');
      } else {
        setActiveTab('absensi');
      }
    }
    void fetchWorkspace(token);
  };

  const handleLogout = () => {
    clearDriveAccessToken();
    writeStoredAuthSession(null);
    setAuthToken(null);
    setCurrentUser(null);
    setRealtimeConnected(false);
    setEmployees([]);
    setAttendance([]);
    setProducts([]);
    setProduction([]);
    setProcurement([]);
    setMaterials([]);
    setStockMovements([]);
    setViolations([]);
    setViolationModal(null);
    setIsProposeProductionOpen(false);
    setProdukSubTab('produk');
    setKulakanSubTab('catatan');
    setTasks([]);
    setActivities([]);
    setDriveSyncMeta(null);
    setDriveAutoSyncEnabled(false);
    setDriveAutoSyncStatus('idle');
    setDriveHasUnsyncedChanges(false);
    if (driveAutoSyncTimerRef.current !== null) {
      window.clearTimeout(driveAutoSyncTimerRef.current);
      driveAutoSyncTimerRef.current = null;
    }
    if (firestoreSyncTimerRef.current !== null) {
      window.clearTimeout(firestoreSyncTimerRef.current);
      firestoreSyncTimerRef.current = null;
    }
    firestorePendingPushRef.current = false;
    drivePendingPushRef.current = false;
    firestoreReconciledKeyRef.current = null;
    resetFirestoreSyncCache();
  };

  useEffect(() => {
    driveAutoSyncEnabledRef.current = driveAutoSyncEnabled;
    if (!driveAutoSyncEnabled && driveAutoSyncTimerRef.current !== null) {
      window.clearTimeout(driveAutoSyncTimerRef.current);
      driveAutoSyncTimerRef.current = null;
    }
  }, [driveAutoSyncEnabled]);

  useEffect(() => {
    driveSyncMetaRef.current = driveSyncMeta;
  }, [driveSyncMeta]);

  useEffect(() => {
    return subscribeDriveToken((hasToken) => {
      if (!hasToken) {
        setDriveAutoSyncEnabled(false);
        setDriveAutoSyncStatus('idle');
        drivePendingPushRef.current = false;
        if (driveAutoSyncTimerRef.current !== null) {
          window.clearTimeout(driveAutoSyncTimerRef.current);
          driveAutoSyncTimerRef.current = null;
        }
        return;
      }
      // Restore user's Drive Auto-Sync preference automatically when token becomes active
      if (readDriveAutoSyncPref()) {
        setDriveAutoSyncEnabled(true);
        driveAutoSyncEnabledRef.current = true;
      }
    });
  }, []);

  const triggerDriveAutoPush = useCallback(async () => {
    if (!authToken || !driveAutoSyncEnabledRef.current) return;
    if (currentUser?.role !== 'owner' && currentUser?.role !== 'admin') return;
    if (driveAutoSyncInFlightRef.current) {
      drivePendingPushRef.current = true;
      return;
    }
    const driveToken = getDriveAccessToken();
    if (!driveToken) {
      setDriveAutoSyncEnabled(false);
      setDriveAutoSyncStatus('idle');
      return;
    }

    driveAutoSyncInFlightRef.current = true;
    drivePendingPushRef.current = false;
    setDriveAutoSyncStatus('syncing');
    try {
      const res = await fetch('/api/drive/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
          'x-google-access-token': driveToken,
        },
        body: JSON.stringify({
          mode: 'auto',
          fileId: driveSyncMetaRef.current?.fileId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || data?.needsAuth) {
        clearDriveAccessToken();
        setDriveAutoSyncEnabled(false);
        setDriveAutoSyncStatus('error');
        return;
      }
      if (!res.ok) {
        setDriveAutoSyncStatus('error');
        return;
      }
      if (data?.driveSyncMeta) {
        setDriveSyncMeta(data.driveSyncMeta as DriveSyncMeta);
      }
      if (!data?.skipped) {
        setDriveHasUnsyncedChanges(false);
      }
      setDriveAutoSyncStatus('idle');
    } catch {
      setDriveAutoSyncStatus('error');
    } finally {
      driveAutoSyncInFlightRef.current = false;
      if (drivePendingPushRef.current && driveAutoSyncEnabledRef.current && getDriveAccessToken()) {
        drivePendingPushRef.current = false;
        if (driveAutoSyncTimerRef.current !== null) {
          window.clearTimeout(driveAutoSyncTimerRef.current);
        }
        driveAutoSyncTimerRef.current = window.setTimeout(() => {
          driveAutoSyncTimerRef.current = null;
          void triggerDriveAutoPush();
        }, 1200);
      }
    }
  }, [authToken, currentUser?.role]);

  const scheduleDriveAutoPush = useCallback(() => {
    if (!driveAutoSyncEnabledRef.current || !getDriveAccessToken()) return;
    if (driveAutoSyncTimerRef.current !== null) {
      window.clearTimeout(driveAutoSyncTimerRef.current);
    }
    driveAutoSyncTimerRef.current = window.setTimeout(() => {
      driveAutoSyncTimerRef.current = null;
      void triggerDriveAutoPush();
    }, 2000);
  }, [triggerDriveAutoPush]);

  const scheduleDriveAutoPushRef = useRef(scheduleDriveAutoPush);
  useEffect(() => {
    scheduleDriveAutoPushRef.current = scheduleDriveAutoPush;
  }, [scheduleDriveAutoPush]);

  const handleDriveAutoSyncChange = useCallback(
    (enabled: boolean) => {
      writeDriveAutoSyncPref(enabled);
      setDriveAutoSyncEnabled(enabled);
      setDriveAutoSyncStatus('idle');
      if (enabled) {
        driveAutoSyncEnabledRef.current = true;
        if (driveHasUnsyncedChanges || !driveSyncMetaRef.current?.lastSyncedAt) {
          void triggerDriveAutoPush();
        }
      }
    },
    [driveHasUnsyncedChanges, triggerDriveAutoPush]
  );

  const runFirestoreReconcile = useCallback(
    async (options?: { forcePush?: boolean }) => {
      if (!authToken || firestoreInFlightRef.current) return;
      if (currentUser?.role !== 'owner' && currentUser?.role !== 'admin') return;
      const fbUser = auth.currentUser;
      if (!fbUser || !fbUser.emailVerified) {
        setFirestoreState({
          status: 'signed_out',
          email: fbUser?.email ?? null,
          needsLogin: true,
          message: 'Masuk dengan akun Google Owner agar seluruh data otomatis tersimpan permanen.',
        });
        return;
      }

      firestoreInFlightRef.current = true;
      setFirestoreState((prev) => ({
        ...prev,
        status: options?.forcePush ? 'syncing' : 'connecting',
        email: fbUser.email,
        needsLogin: false,
      }));
      try {
        const { state, didRestore } = await reconcileWithFirestore(authToken, options);
        setFirestoreState(state);
        if (didRestore) {
          await fetchWorkspace(authToken);
        }
      } finally {
        firestoreInFlightRef.current = false;
        if (firestorePendingPushRef.current && auth.currentUser?.emailVerified) {
          firestorePendingPushRef.current = false;
          scheduleFirestoreAutoPushRef.current();
        }
      }
    },
    [authToken, currentUser?.role, fetchWorkspace]
  );

  const runFirestoreRestoreNow = useCallback(async () => {
    if (!authToken || firestoreInFlightRef.current) return;
    if (currentUser?.role !== 'owner' && currentUser?.role !== 'admin') return;
    firestoreInFlightRef.current = true;
    setFirestoreState((prev) => ({ ...prev, status: 'restoring', needsLogin: false }));
    try {
      const next = await restoreFromFirestore(authToken);
      setFirestoreState(next);
      if (next.status === 'synced') {
        await fetchWorkspace(authToken);
      }
    } finally {
      firestoreInFlightRef.current = false;
    }
  }, [authToken, currentUser?.role, fetchWorkspace]);

  const triggerFirestoreAutoPush = useCallback(async () => {
    if (!authToken) return;
    if (currentUser?.role !== 'owner' && currentUser?.role !== 'admin') return;
    if (!auth.currentUser?.emailVerified) return;
    if (!firestoreReconciledKeyRef.current) return;
    if (firestoreInFlightRef.current) {
      firestorePendingPushRef.current = true;
      return;
    }

    firestoreInFlightRef.current = true;
    firestorePendingPushRef.current = false;
    setFirestoreState((prev) => ({ ...prev, status: 'syncing', needsLogin: false }));
    try {
      const next = await pushSnapshotToFirestore(authToken);
      setFirestoreState(next);
      if (next.status === 'synced') {
        setCloudBannerDismissed(false);
        setCloudBannerError(null);
      }
    } finally {
      firestoreInFlightRef.current = false;
      if (firestorePendingPushRef.current && auth.currentUser?.emailVerified) {
        firestorePendingPushRef.current = false;
        if (firestoreSyncTimerRef.current !== null) {
          window.clearTimeout(firestoreSyncTimerRef.current);
        }
        firestoreSyncTimerRef.current = window.setTimeout(() => {
          firestoreSyncTimerRef.current = null;
          void triggerFirestoreAutoPush();
        }, 1000);
      }
    }
  }, [authToken, currentUser?.role]);

  const scheduleFirestoreAutoPush = useCallback(() => {
    if (!authToken || !auth.currentUser?.emailVerified) return;
    if (currentUser?.role !== 'owner' && currentUser?.role !== 'admin') return;
    if (!firestoreReconciledKeyRef.current) return;
    if (firestoreInFlightRef.current) {
      firestorePendingPushRef.current = true;
      return;
    }
    if (firestoreSyncTimerRef.current !== null) {
      window.clearTimeout(firestoreSyncTimerRef.current);
    }
    firestoreSyncTimerRef.current = window.setTimeout(() => {
      firestoreSyncTimerRef.current = null;
      void triggerFirestoreAutoPush();
    }, 1000);
  }, [authToken, currentUser?.role, triggerFirestoreAutoPush]);

  const scheduleFirestoreAutoPushRef = useRef(scheduleFirestoreAutoPush);
  useEffect(() => {
    scheduleFirestoreAutoPushRef.current = scheduleFirestoreAutoPush;
  }, [scheduleFirestoreAutoPush]);

  useEffect(() => {
    return onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser || !fbUser.emailVerified) {
        firestoreReconciledKeyRef.current = null;
        resetFirestoreSyncCache();
        setFirestoreState({
          status: 'signed_out',
          email: fbUser?.email ?? null,
          needsLogin: true,
          message: 'Masuk dengan akun Google Owner agar seluruh data otomatis tersimpan permanen.',
        });
        return;
      }

      if (!authToken || (currentUser?.role !== 'owner' && currentUser?.role !== 'admin')) {
        return;
      }

      const key = `${fbUser.uid}:${currentUser.id}`;
      if (firestoreReconciledKeyRef.current === key) return;
      firestoreReconciledKeyRef.current = key;
      void runFirestoreReconcile();
    });
  }, [authToken, currentUser?.id, currentUser?.role, runFirestoreReconcile]);

  // Real-time Server-Sent Events subscription
  useEffect(() => {
    if (!authToken) return;
    const evtSource = new EventSource(
      `/api/events/stream?token=${encodeURIComponent(authToken)}`
    );

    evtSource.addEventListener('connected', () => {
      setRealtimeConnected(true);
      // Refetch on initial connect and reconnect so missed changes trigger immediate auto-push
      void fetchWorkspace(authToken);
    });

    evtSource.addEventListener('workspace', (ev) => {
      void fetchWorkspace(authToken);
      try {
        const parsed = JSON.parse((ev as MessageEvent).data || '{}') as { event?: string };
        const evtName = parsed?.event || '';
        if (evtName === 'drive-pushed') {
          setDriveHasUnsyncedChanges(false);
        } else if (evtName === 'drive-pulled') {
          setDriveHasUnsyncedChanges(false);
          scheduleFirestoreAutoPushRef.current();
        } else if (
          evtName &&
          evtName !== 'reminders-dispatched' &&
          evtName !== 'firestore-restored'
        ) {
          setDriveHasUnsyncedChanges(true);
          if (driveAutoSyncEnabledRef.current) {
            scheduleDriveAutoPushRef.current();
          }
          scheduleFirestoreAutoPushRef.current();
        }
      } catch {
        // ignore parse errors
      }
    });

    evtSource.addEventListener('task-reminder', (ev) => {
      try {
        const alert = JSON.parse((ev as MessageEvent).data) as TaskReminderAlert;
        if (currentUser?.id) {
          try {
            if (alert.kind === 'acc-request') {
              localStorage.setItem(
                `elcraft_ack_acc_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
                '1'
              );
            } else if (alert.kind === 'procurement-request') {
              localStorage.setItem(
                `elcraft_ack_proc_req_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
                '1'
              );
            } else if (
              alert.kind === 'procurement-approved' ||
              alert.kind === 'procurement-rejected'
            ) {
              localStorage.setItem(
                `elcraft_ack_proc_rev_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
                '1'
              );
            } else if (alert.kind === 'procurement-arrival-reminder') {
              localStorage.setItem(
                `elcraft_ack_proc_arr_${currentUser.id}_${alert.taskId}_${getLocalDateStr()}`,
                '1'
              );
            } else if (alert.kind === 'procurement-received') {
              localStorage.setItem(
                `elcraft_ack_proc_recv_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
                '1'
              );
            }
          } catch {
            // ignore
          }
        }
        setLiveReminderAlert(alert);
        const kind: TaskAlertKind = alert.kind || 'task-reminder';
        const speakerName = alert.requesterName || alert.assigneeName || currentUser?.name || 'Karyawan';
        void playVoiceNotificationRingtone(speakerName, authToken, kind);
        const notifTag =
          alert.taskId === 'test'
            ? 'elcraft-test-push'
            : kind === 'acc-request'
            ? `elcraft-task-acc-${alert.taskId}-${alert.triggeredAt}`
            : kind === 'procurement-request'
            ? `elcraft-proc-req-${alert.taskId}-${alert.triggeredAt}`
            : kind === 'procurement-approved' || kind === 'procurement-rejected'
            ? `elcraft-proc-rev-${alert.taskId}-${alert.triggeredAt}`
            : kind === 'procurement-arrival-reminder'
            ? `elcraft-proc-arr-${alert.taskId}-${getLocalDateStr()}`
            : kind === 'procurement-received'
            ? `elcraft-proc-recv-${alert.taskId}-${alert.triggeredAt}`
            : kind === 'production-peer-info'
            ? `elcraft-task-peer-${alert.taskId}`
            : `elcraft-task-reminder-${alert.taskId}`;
        void showLocalDeviceNotification(alert.title, alert.body, notifTag);
      } catch {
        // ignore invalid payload
      }
    });

    evtSource.onerror = () => {
      setRealtimeConnected(false);
    };

    return () => {
      evtSource.close();
      setRealtimeConnected(false);
    };
  }, [authToken, currentUser?.id, currentUser?.name, fetchWorkspace]);

  // Unlock browser/mobile Web Audio on first user gesture so incoming voice ringtones never get blocked
  useEffect(() => {
    const handleUnlock = () => {
      unlockReminderAudio();
    };
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('keydown', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
    };
  }, []);

  // Listen to push messages forwarded from sw-push.js & deep-link taps (?speakTaskId=...&assignee=...)
  useEffect(() => {
    if (!authToken || !currentUser) return;

    const validAlertKinds: TaskAlertKind[] = [
      'task-assigned',
      'task-reminder',
      'production-peer-info',
      'acc-request',
      'acc-approved',
      'acc-rejected',
      'procurement-request',
      'procurement-approved',
      'procurement-rejected',
      'procurement-arrival-reminder',
      'procurement-received',
    ];
    const params = new URLSearchParams(window.location.search);
    const speakAssignee = params.get('assignee');
    const speakTaskId = params.get('speakTaskId');
    const speakKindRaw = params.get('kind');
    const speakKind: TaskAlertKind =
      speakKindRaw && validAlertKinds.includes(speakKindRaw as TaskAlertKind)
        ? (speakKindRaw as TaskAlertKind)
        : 'task-assigned';
    if (speakTaskId && speakAssignee) {
      void playVoiceNotificationRingtone(speakAssignee, authToken, speakKind);
      params.delete('speakTaskId');
      params.delete('assignee');
      params.delete('kind');
      const cleaned = params.toString();
      const nextUrl = `${window.location.pathname}${cleaned ? `?${cleaned}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }

    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        payload?: {
          title?: string;
          body?: string;
          taskId?: string;
          url?: string;
          kind?: TaskAlertKind;
        };
      };
      if (msg?.type !== 'PUSH_TASK_REMINDER' || !msg.payload) return;
      let assigneeName = currentUser.name;
      let kind: TaskAlertKind = msg.payload.kind || 'task-assigned';
      if (msg.payload.url) {
        try {
          const parsedUrl = new URL(msg.payload.url, window.location.origin);
          const urlAssignee = parsedUrl.searchParams.get('assignee');
          const urlKind = parsedUrl.searchParams.get('kind') as TaskAlertKind | null;
          if (urlAssignee) assigneeName = urlAssignee;
          if (urlKind && !msg.payload.kind) kind = urlKind;
        } catch {
          // ignore invalid url
        }
      }
      setLiveReminderAlert({
        taskId: msg.payload.taskId || `push-${Date.now()}`,
        title: msg.payload.title || 'Pengingat Tugas Baru',
        body: msg.payload.body || 'Ada tugas baru untuk Anda.',
        assigneeName,
        deadline: new Date().toISOString().slice(0, 10),
        priority: 'High',
        triggeredAt: new Date().toISOString(),
        kind,
      });
      void playVoiceNotificationRingtone(assigneeName, authToken, kind);
      void fetchWorkspace(authToken);
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [authToken, currentUser, fetchWorkspace]);

  // Fetch push config & silently sync existing browser push subscription for logged-in user
  useEffect(() => {
    if (!authToken) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/reminders/config', {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const key = String(data.vapidPublicKey || '');
        if (!cancelled) {
          setVapidPublicKey(key);
          setUserPushDevices(Number(data.userDeviceCount) || 0);
          if (typeof data.selfNotificationsEnabled === 'boolean') {
            setSelfNotificationsEnabled(data.selfNotificationsEnabled);
          }
          if (Array.isArray(data.pushActiveEmployeeIds)) {
            setPushActiveEmployeeIds(data.pushActiveEmployeeIds);
          }
        }
        if (key && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          const synced = await syncExistingPushSubscription(authToken, key);
          if (!cancelled && synced.subscribed) {
            setUserPushDevices((prev) => Math.max(1, prev));
            setPushActiveEmployeeIds((prev) =>
              currentUser?.id && !prev.includes(currentUser.id) ? [...prev, currentUser.id] : prev
            );
          }
        }
      } catch {
        // ignore config fetch errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken, currentUser?.id]);

  const effectiveNotificationsEnabled = useMemo(() => {
    if (!currentUser) return true;
    const me = employees.find((e) => e.id === currentUser.id);
    return me ? me.notificationsEnabled !== false : selfNotificationsEnabled;
  }, [currentUser, employees, selfNotificationsEnabled]);

  // Auto-subscribe Web Push as soon as the user finishes installing the PWA on their phone
  useEffect(() => {
    if (!authToken || !effectiveNotificationsEnabled || !vapidPublicKey) return;
    const onInstalled = async () => {
      const res = await registerDevicePushSubscription(authToken, vapidPublicKey);
      if (res.ok) {
        setUserPushDevices((prev) => Math.max(1, prev));
        setPushActiveEmployeeIds((prev) =>
          currentUser?.id && !prev.includes(currentUser.id) ? [...prev, currentUser.id] : prev
        );
        setPushBannerDismissed(true);
        await showLocalDeviceNotification(
          'elcraft karyawan Terpasang di HP',
          'Notifikasi pengingat tugas dari aplikasi kini aktif langsung di HP Anda.',
          'elcraft-push-installed'
        );
      }
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [authToken, currentUser?.id, effectiveNotificationsEnabled, vapidPublicKey]);

  // Foreground resume + online reconnect + periodic sync for installed PWAs when mobile OS pauses SSE
  useEffect(() => {
    if (!authToken) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchWorkspace(authToken);
      }
    };
    const handleOnline = () => {
      void fetchWorkspace(authToken);
      scheduleFirestoreAutoPushRef.current();
      if (driveAutoSyncEnabledRef.current) {
        scheduleDriveAutoPushRef.current();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchWorkspace(authToken);
      }
    }, 30000);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(timer);
    };
  }, [authToken, fetchWorkspace]);

  // Show an in-app pop-up & system notification for due/assigned tasks or pending ACC missed while closed
  useEffect(() => {
    if (!currentUser || !effectiveNotificationsEnabled || tasks.length === 0) return;

    const viewerIsManager = currentUser.role === 'owner' || currentUser.role === 'admin';
    if (viewerIsManager) {
      const pendingAccTask = tasks.find((t) => {
        if (t.status === 'selesai' || t.accStatus !== 'pending' || !t.accRequestedAt) return false;
        try {
          return !localStorage.getItem(`elcraft_ack_acc_${currentUser.id}_${t.id}_${t.accRequestedAt}`);
        } catch {
          return false;
        }
      });
      if (pendingAccTask && pendingAccTask.accRequestedAt) {
        try {
          localStorage.setItem(
            `elcraft_ack_acc_${currentUser.id}_${pendingAccTask.id}_${pendingAccTask.accRequestedAt}`,
            '1'
          );
        } catch {
          // ignore
        }
        const requester = pendingAccTask.accRequestedBy || pendingAccTask.assigneeName;
        const pendingItemLabels = Array.isArray(pendingAccTask.productionItems)
          ? pendingAccTask.productionItems
              .filter(
                (it) =>
                  it.completed &&
                  (it.accStatus ? it.accStatus === 'pending' : pendingAccTask.status !== 'selesai')
              )
              .map((it) => `${it.productName} (${it.qty} pcs)`)
          : [];
        const alertPayload: TaskReminderAlert = {
          taskId: pendingAccTask.id,
          title: `Menunggu ACC: ${requester}`,
          body:
            pendingItemLabels.length > 0
              ? `${requester} mencentang selesai: ${pendingItemLabels.join(', ')}. Silakan cek dan klik ACC.`
              : `${requester} menandai tugas "${pendingAccTask.title}" sudah selesai.${
                  pendingAccTask.accRequestNote ? ` Catatan: ${pendingAccTask.accRequestNote}` : ''
                }`,
          assigneeName: requester,
          requesterName: requester,
          deadline: pendingAccTask.deadline,
          priority: pendingAccTask.priority,
          triggeredAt: pendingAccTask.accRequestedAt,
          kind: 'acc-request',
        };
        setLiveReminderAlert(alertPayload);
        void playVoiceNotificationRingtone(requester, authToken, 'acc-request');
        void showLocalDeviceNotification(
          alertPayload.title,
          alertPayload.body,
          `elcraft-task-acc-${pendingAccTask.id}-${pendingAccTask.accRequestedAt}`
        );
        return;
      }
    }

    const dueAssigned = tasks.find(
      (t) =>
        t.assigneeId === currentUser.id &&
        t.status !== 'selesai' &&
        t.accStatus !== 'pending' &&
        t.reminderEnabled &&
        t.reminderSentAt
    );
    if (dueAssigned) {
      const ackKey = `elcraft_ack_rem_${currentUser.id}_${dueAssigned.id}_${dueAssigned.reminderSentAt}`;
      let alreadyAcked = false;
      try {
        alreadyAcked = Boolean(localStorage.getItem(ackKey));
      } catch {
        alreadyAcked = false;
      }
      if (!alreadyAcked) {
        const alertPayload: TaskReminderAlert = {
          taskId: dueAssigned.id,
          title: `Pengingat Tugas: ${dueAssigned.title}`,
          body: `Tenggat ${dueAssigned.deadline}${dueAssigned.description ? ` — ${dueAssigned.description}` : ''}`,
          assigneeName: dueAssigned.assigneeName,
          deadline: dueAssigned.deadline,
          priority: dueAssigned.priority,
          triggeredAt: dueAssigned.reminderSentAt!,
        };
        setLiveReminderAlert(alertPayload);
        void playVoiceNotificationRingtone(
          dueAssigned.assigneeName || currentUser.name,
          authToken
        );
        void showLocalDeviceNotification(
          alertPayload.title,
          alertPayload.body,
          `elcraft-task-reminder-${dueAssigned.id}`
        );
        return;
      }
    }

    const recentAssigned = tasks.find((t) => {
      if (t.assigneeId !== currentUser.id || t.status === 'selesai') return false;
      if (t.reminderChannelPush === false) return false;
      const createdMs = Date.parse(t.createdAt);
      if (Number.isNaN(createdMs) || Date.now() - createdMs > 60 * 60 * 1000) return false;
      try {
        return !localStorage.getItem(`elcraft_ack_assigned_${currentUser.id}_${t.id}`);
      } catch {
        return false;
      }
    });

    if (recentAssigned) {
      try {
        localStorage.setItem(`elcraft_ack_assigned_${currentUser.id}_${recentAssigned.id}`, '1');
      } catch {
        // ignore
      }
      const alertPayload: TaskReminderAlert = {
        taskId: recentAssigned.id,
        title: `Tugas Baru untuk Anda: ${recentAssigned.title}`,
        body: `Tenggat ${recentAssigned.deadline}${recentAssigned.description ? ` — ${recentAssigned.description}` : ''}`,
        assigneeName: recentAssigned.assigneeName,
        deadline: recentAssigned.deadline,
        priority: recentAssigned.priority,
        triggeredAt: recentAssigned.createdAt,
      };
      setLiveReminderAlert(alertPayload);
      void playVoiceNotificationRingtone(
        recentAssigned.assigneeName || currentUser.name,
        authToken
      );
      void showLocalDeviceNotification(
        alertPayload.title,
        alertPayload.body,
        `elcraft-task-assigned-${recentAssigned.id}`
      );
    }
  }, [authToken, currentUser, effectiveNotificationsEnabled, tasks]);

  // Show an in-app pop-up & system notification for procurement requests/reviews missed while closed
  useEffect(() => {
    if (!currentUser || !effectiveNotificationsEnabled || procurement.length === 0) return;

    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const viewerIsManager = currentUser.role === 'owner' || currentUser.role === 'admin';

    if (viewerIsManager) {
      const pendingReq = procurement.find((p) => {
        if (p.status !== 'pending' || !p.requestedAt) return false;
        if (p.requestedById && p.requestedById === currentUser.id) return false;
        const ts = Date.parse(p.requestedAt);
        if (Number.isNaN(ts) || nowMs - ts > sevenDaysMs) return false;
        try {
          return !localStorage.getItem(
            `elcraft_ack_proc_req_${currentUser.id}_${p.id}_${p.requestedAt}`
          );
        } catch {
          return false;
        }
      });
      if (pendingReq && pendingReq.requestedAt) {
        try {
          localStorage.setItem(
            `elcraft_ack_proc_req_${currentUser.id}_${pendingReq.id}_${pendingReq.requestedAt}`,
            '1'
          );
        } catch {
          // ignore
        }
        const requester = pendingReq.requestedBy || 'Tim Gudang';
        const alertPayload: TaskReminderAlert = {
          taskId: pendingReq.id,
          title: `Pengajuan Kulakan: ${pendingReq.itemName}`,
          body: `${requester} mengajukan ${pendingReq.qty} ${pendingReq.unit}${
            pendingReq.storeName ? ` di ${pendingReq.storeName}` : ''
          }.${pendingReq.estimatedArrival ? ` Estimasi tiba ${pendingReq.estimatedArrival}.` : ''}`,
          assigneeName: requester,
          requesterName: requester,
          deadline: pendingReq.estimatedArrival || pendingReq.date,
          priority: 'High',
          triggeredAt: pendingReq.requestedAt,
          kind: 'procurement-request',
        };
        setLiveReminderAlert(alertPayload);
        void playVoiceNotificationRingtone(requester, authToken, 'procurement-request');
        void showLocalDeviceNotification(
          alertPayload.title,
          alertPayload.body,
          `elcraft-proc-req-${pendingReq.id}-${pendingReq.requestedAt}`
        );
        return;
      }
    }

    const reviewedReq = procurement.find((p) => {
      if ((p.status !== 'approved' && p.status !== 'rejected') || !p.reviewedAt) return false;
      if (p.reviewedById && p.reviewedById === currentUser.id) return false;
      const isTarget =
        currentUser.role === 'gudang' ||
        (Boolean(p.requestedById) && p.requestedById === currentUser.id);
      if (!isTarget) return false;
      const ts = Date.parse(p.reviewedAt);
      if (Number.isNaN(ts) || nowMs - ts > sevenDaysMs) return false;
      try {
        return !localStorage.getItem(
          `elcraft_ack_proc_rev_${currentUser.id}_${p.id}_${p.reviewedAt}`
        );
      } catch {
        return false;
      }
    });

    if (reviewedReq && reviewedReq.reviewedAt) {
      try {
        localStorage.setItem(
          `elcraft_ack_proc_rev_${currentUser.id}_${reviewedReq.id}_${reviewedReq.reviewedAt}`,
          '1'
        );
      } catch {
        // ignore
      }
      const isApproved = reviewedReq.status === 'approved';
      const reviewer = reviewedReq.reviewedBy || 'Owner/Admin';
      const kind: TaskAlertKind = isApproved ? 'procurement-approved' : 'procurement-rejected';
      const alertPayload: TaskReminderAlert = {
        taskId: reviewedReq.id,
        title: isApproved
          ? `Kulakan Di-ACC: ${reviewedReq.itemName}`
          : `Pengajuan Ditolak: ${reviewedReq.itemName}`,
        body: isApproved
          ? `Disetujui oleh ${reviewer} (${reviewedReq.qty} ${reviewedReq.unit}). Masuk menu Pengiriman Barang — ACC kedatangan saat barang tiba.${
              reviewedReq.estimatedArrival ? ` Estimasi tiba ${reviewedReq.estimatedArrival}.` : ''
            }`
          : `Ditolak oleh ${reviewer}.${
              reviewedReq.reviewNote ? ` Catatan: ${reviewedReq.reviewNote}` : ''
            }`,
        assigneeName: reviewer,
        requesterName: reviewer,
        deadline: reviewedReq.estimatedArrival || reviewedReq.date,
        priority: isApproved ? 'Medium' : 'High',
        triggeredAt: reviewedReq.reviewedAt,
        kind,
      };
      setLiveReminderAlert(alertPayload);
      void playVoiceNotificationRingtone(reviewer, authToken, kind);
      void showLocalDeviceNotification(
        alertPayload.title,
        alertPayload.body,
        `elcraft-proc-rev-${reviewedReq.id}-${reviewedReq.reviewedAt}`
      );
      return;
    }

    // Daily reminder for in-transit procurement items whose estimatedArrival <= today
    const canHandleArrival = viewerIsManager || currentUser.role === 'gudang';
    if (canHandleArrival) {
      const todayLocal = getLocalDateStr();
      const dueArrival = procurement.find((p) => {
        if (getProcurementDeliveryStatus(p) !== 'in_transit') return false;
        if (!p.estimatedArrival || p.estimatedArrival > todayLocal) return false;
        try {
          return !localStorage.getItem(
            `elcraft_ack_proc_arr_${currentUser.id}_${p.id}_${todayLocal}`
          );
        } catch {
          return false;
        }
      });
      if (dueArrival && dueArrival.estimatedArrival) {
        try {
          localStorage.setItem(
            `elcraft_ack_proc_arr_${currentUser.id}_${dueArrival.id}_${todayLocal}`,
            '1'
          );
        } catch {
          // ignore
        }
        const isOverdue = dueArrival.estimatedArrival < todayLocal;
        const alertPayload: TaskReminderAlert = {
          taskId: dueArrival.id,
          title: isOverdue
            ? `Pengingat Barang Tiba (Lewat Est.): ${dueArrival.itemName}`
            : `Barang Kulakan Tiba Hari Ini: ${dueArrival.itemName}`,
          body: `${dueArrival.qty} ${dueArrival.unit} dari ${dueArrival.storeName} (Est. tiba ${dueArrival.estimatedArrival}). Segera ACC kedatangan saat barang sampai agar masuk Stok Gudang asli.`,
          assigneeName: 'Tim Gudang',
          requesterName: 'Pengingat Kulakan',
          deadline: dueArrival.estimatedArrival,
          priority: 'High',
          triggeredAt: todayLocal,
          kind: 'procurement-arrival-reminder',
        };
        setLiveReminderAlert(alertPayload);
        void playVoiceNotificationRingtone('Tim Gudang', authToken, 'procurement-arrival-reminder');
        void showLocalDeviceNotification(
          alertPayload.title,
          alertPayload.body,
          `elcraft-proc-arr-${dueArrival.id}-${todayLocal}`
        );
      }
    }
  }, [authToken, currentUser, effectiveNotificationsEnabled, procurement]);

  // Persist & sync offline attendance queue
  const persistQueue = (next: QueuedAttendancePayload[]) => {
    setOfflineQueue(next);
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const handleQueueOfflineAttendance = (payload: QueuedAttendancePayload) => {
    persistQueue([...offlineQueue, payload]);
  };

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!authToken || !isOnline || offlineQueue.length === 0) return;
    const remaining: QueuedAttendancePayload[] = [];
    for (const item of offlineQueue) {
      try {
        const res = await fetch('/api/attendance', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            employeeId: item.employeeId,
            type: item.type,
            photoDataUrl: item.photoDataUrl,
            captureMethod: item.captureMethod || 'live-camera',
            capturedAt: item.capturedAt,
            source: 'offline-sync',
          }),
        });
        if (!res.ok) {
          if (res.status >= 400 && res.status < 500) {
            // drop rejected entry rather than looping forever
            continue;
          }
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }
    persistQueue(remaining);
    void fetchWorkspace(authToken);
  }, [authToken, isOnline, offlineQueue, fetchWorkspace]);

  useEffect(() => {
    if (isOnline && authToken && offlineQueue.length > 0) {
      void handleSyncOfflineQueue();
    }
  }, [isOnline, authToken, offlineQueue.length, handleSyncOfflineQueue]);

  // Global Period Filtering across Attendance, Production, Dashboard, Procurement & Exports
  const filteredAttendance = useMemo(
    () => attendance.filter((a) => isDateInPeriod(a.date, period)),
    [attendance, period]
  );

  const filteredProduction = useMemo(
    () => production.filter((p) => isDateInPeriod(p.date, period)),
    [production, period]
  );

  const filteredProcurement = useMemo(
    () => procurement.filter((p) => isDateInPeriod(p.date, period)),
    [procurement, period]
  );

  const filteredViolations = useMemo(
    () => violations.filter((v) => isDateInPeriod(v.date, period)),
    [violations, period]
  );

  const myViolationPoints = useMemo(() => {
    if (!currentUser || currentUser.role === 'owner' || currentUser.role === 'admin') return 0;
    return filteredViolations
      .filter((v) => v.employeeId === currentUser.id)
      .reduce((s, v) => s + v.points, 0);
  }, [currentUser, filteredViolations]);

  const filteredTasks = useMemo(
    () =>
      tasks.filter((t) =>
        period.preset === 'all' ? true : isDateInPeriod(t.deadline || t.createdAt, period)
      ),
    [tasks, period]
  );

  // Task handlers
  const handleAddTask = async (payload: {
    title: string;
    description?: string;
    assigneeId: string;
    priority: TaskPriority;
    deadline: string;
    productionItems?: Array<{ productId?: string; productName: string; qty: number }>;
    reminderEnabled?: boolean;
    reminderAt?: string;
    reminderChannelPush?: boolean;
    reminderChannelWhatsapp?: boolean;
    reminderTarget?: ReminderTarget;
  }) => {
    if (!authToken) return;
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Gagal menyimpan tugas.');
    }
    setTasks((prev) => [data.task, ...prev]);
    if (data.activities) setActivities(data.activities);
  };

  const handleUpdateTask = async (
    taskId: string,
    payload: {
      status?: TaskStatus;
      proofPhotoDataUrl?: string;
      proofLink?: string;
      reminderEnabled?: boolean;
      reminderAt?: string;
      reminderChannelPush?: boolean;
      reminderChannelWhatsapp?: boolean;
      reminderTarget?: ReminderTarget;
      resetReminderSent?: boolean;
    }
  ) => {
    if (!authToken) return;
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Gagal memperbarui tugas.');
    }
    setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task : t)));
    if (data.activities) setActivities(data.activities);
  };

  const handleToggleProductionItem = async (
    taskId: string,
    itemId: string | undefined,
    completed: boolean
  ) => {
    if (!authToken) return;
    const res = await fetch(`/api/tasks/${taskId}/toggle-item`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ itemId, completed }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Gagal mencentang item produk.');
    }
    setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task : t)));
    if (data.activities) setActivities(data.activities);
  };

  const handleReviewTaskAcc = async (
    taskId: string,
    decision: 'approve' | 'reject',
    itemId?: string,
    note?: string
  ) => {
    if (!authToken) return;
    const res = await fetch(`/api/tasks/${taskId}/review-acc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ decision, itemId, note }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Gagal menyimpan tinjauan ACC.');
    }
    setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task : t)));
    if (Array.isArray(data.createdProductionRecords) && data.createdProductionRecords.length > 0) {
      const created = data.createdProductionRecords as ProductionRecord[];
      setProduction((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const fresh = created.filter((c) => !existingIds.has(c.id));
        return fresh.length > 0 ? [...fresh, ...prev] : prev;
      });
    }
    if (data.activities) setActivities(data.activities);
  };

  const handleTriggerTaskReminder = async (taskId: string) => {
    if (!authToken) return;
    const res = await fetch(`/api/reminders/trigger-task/${taskId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (data.alert && !data.skippedDisabled) {
        setLiveReminderAlert(data.alert);
        void playVoiceNotificationRingtone(data.alert.assigneeName || 'Karyawan', authToken);
        await showLocalDeviceNotification(
          data.alert.title,
          data.alert.body,
          `elcraft-task-reminder-${taskId}`
        );
      }
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!authToken) return;
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      if (data.activities) setActivities(data.activities);
    }
  };

  // Export Handlers
  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      await exportFullReportExcel({
        period,
        employees,
        attendance: filteredAttendance,
        production: filteredProduction,
        tasks: filteredTasks,
        products,
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPdf = async () => {
    setIsExporting(true);
    try {
      await exportFullReportPdf({
        period,
        employees,
        attendance: filteredAttendance,
        production: filteredProduction,
        tasks: filteredTasks,
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportMonthlyExcel = async () => {
    setIsExporting(true);
    try {
      await exportMonthlyEmployeePerformanceExcel(filteredProduction);
    } finally {
      setIsExporting(false);
    }
  };

  if (!authToken || !currentUser) {
    return (
      <>
        <AuthGate onAuthenticated={handleAuthenticated} sessionNotice={sessionNotice} />
        <OfflineIndicator />
        <PWAUpdatePrompt />
      </>
    );
  }

  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const canSeeProcurement = isManager || currentUser.role === 'gudang';
  const pendingAccCount = tasks.filter(
    (t) => t.status !== 'selesai' && t.accStatus === 'pending'
  ).length;
  const pendingProcurementCount = procurement.filter((p) => p.status === 'pending').length;
  const todayForBadge = getLocalDateStr();
  const dueArrivalProcurementCount = procurement.filter(
    (p) =>
      getProcurementDeliveryStatus(p) === 'in_transit' &&
      Boolean(p.estimatedArrival && p.estimatedArrival <= todayForBadge)
  ).length;
  const kulakanBadgeCount =
    (isManager ? pendingProcurementCount : 0) +
    (canSeeProcurement ? dueArrivalProcurementCount : 0);
  const lowStockCount = canSeeProcurement
    ? materials.filter(
        (m) =>
          m.quantity <= 0 ||
          (typeof m.minStock === 'number' && m.minStock > 0 && m.quantity <= m.minStock)
      ).length
    : 0;
  const ownTasksForReminder = isManager
    ? tasks
    : tasks.filter((t) => t.assigneeId === currentUser.id);
  const ownerEmployee =
    (currentUser.role === 'owner'
      ? employees.find((e) => e.id === currentUser.id)
      : undefined) ||
    employees.find((e) => e.userRole === 'owner') ||
    null;
  const ownerTargetId =
    ownerEmployee?.id ?? (currentUser.role === 'owner' ? currentUser.id : null);
  const isOwnerPersonalTask = (t: Task) =>
    ownerTargetId !== null &&
    t.assigneeId === ownerTargetId &&
    t.taskType !== 'produksi' &&
    t.assigneeRole !== 'produksi';
  const ownerJobdeskTasks = filteredTasks.filter(isOwnerPersonalTask);
  const totalOwnerJobdeskCount = tasks.filter(isOwnerPersonalTask).length;

  const acknowledgeLiveAlert = (alert: TaskReminderAlert) => {
    if (currentUser && alert.taskId !== 'test') {
      try {
        localStorage.setItem(
          `elcraft_ack_rem_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
          '1'
        );
        if (alert.kind === 'acc-request') {
          localStorage.setItem(
            `elcraft_ack_acc_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
            '1'
          );
        } else if (alert.kind === 'procurement-request') {
          localStorage.setItem(
            `elcraft_ack_proc_req_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
            '1'
          );
        } else if (
          alert.kind === 'procurement-approved' ||
          alert.kind === 'procurement-rejected'
        ) {
          localStorage.setItem(
            `elcraft_ack_proc_rev_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
            '1'
          );
        } else if (alert.kind === 'procurement-arrival-reminder') {
          localStorage.setItem(
            `elcraft_ack_proc_arr_${currentUser.id}_${alert.taskId}_${getLocalDateStr()}`,
            '1'
          );
        } else if (alert.kind === 'procurement-received') {
          localStorage.setItem(
            `elcraft_ack_proc_recv_${currentUser.id}_${alert.taskId}_${alert.triggeredAt}`,
            '1'
          );
        }
      } catch {
        // ignore
      }
    }
  };

  return (
    <div className="min-h-screen min-h-dvh bg-[#E3DEDB] text-[#4D2F2D] flex flex-col">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        currentUser={currentUser}
        realtimeConnected={realtimeConnected}
        offlineQueueCount={offlineQueue.length}
        pendingAccCount={isManager ? pendingAccCount : 0}
        pendingProcurementCount={kulakanBadgeCount}
        lowStockCount={lowStockCount}
        myViolationPoints={!isManager ? myViolationPoints : 0}
        onOpenAddTask={() => openAddTaskModal()}
        onOpenAddEmployee={() => setIsAddEmployeeOpen(true)}
        onOpenGuide={() => setIsGuideOpen(true)}
        onLogout={handleLogout}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto pl-[calc(1rem+var(--safe-left))] pr-[calc(1rem+var(--safe-right))] sm:pl-[calc(1.5rem+var(--safe-left))] sm:pr-[calc(1.5rem+var(--safe-right))] lg:pl-[calc(2rem+var(--safe-left))] lg:pr-[calc(2rem+var(--safe-right))] pt-6 space-y-6 pb-[calc(6rem+var(--safe-bottom))] sm:pb-[calc(3rem+var(--safe-bottom))]">
        {((activeTab === 'karyawan' && isManager) || activeTab === 'tugas') && (
          <GlobalPeriodBar
            period={period}
            onChange={setPeriod}
            onExportFullExcel={() => void handleExportExcel()}
            onExportFullPdf={() => void handleExportPdf()}
            onExportMonthlyExcel={() => void handleExportMonthlyExcel()}
            isExporting={isExporting}
          />
        )}

        {(() => {
          const serverLooksEmpty =
            employees.length <= 1 &&
            attendance.length === 0 &&
            products.length === 0 &&
            production.length === 0 &&
            materials.length === 0 &&
            procurement.length === 0 &&
            tasks.length === 0 &&
            violations.length === 0;
          const showCloudBanner =
            isManager &&
            (firestoreState.needsLogin || firestoreState.status === 'error') &&
            (!cloudBannerDismissed || serverLooksEmpty);
          if (!showCloudBanner) return null;
          return (
            <div
              className={`border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                firestoreState.status === 'error'
                  ? 'bg-[#FDF4F4] border-[#B83B44]/40'
                  : 'bg-[#FAF7F5] border-[#9E630B]/40'
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    firestoreState.status === 'error'
                      ? 'bg-[#B83B44]/12 text-[#B83B44]'
                      : 'bg-[#9E630B]/12 text-[#9E630B]'
                  }`}
                >
                  {firestoreState.status === 'error' ? (
                    <AlertTriangle className="w-4 h-4" />
                  ) : (
                    <CloudUpload className="w-4 h-4" />
                  )}
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs sm:text-sm font-bold text-[#4D2F2D]">
                    {firestoreState.status === 'error'
                      ? 'Gagal Menyimpan Otomatis ke Database Cloud'
                      : serverLooksEmpty
                      ? 'Data di Server Masih Kosong — Pulihkan dari Cloud'
                      : 'Simpan Otomatis ke Database Cloud Belum Aktif'}
                  </p>
                  <p className="text-[11px] text-[#6D5854]">
                    {cloudBannerError ||
                      (firestoreState.status === 'error'
                        ? firestoreState.message ||
                          'Data saat ini masih tersimpan di server sementara. Tekan tombol untuk mencoba ulang ke Cloud Firestore.'
                        : serverLooksEmpty
                        ? 'Data asli Anda tidak terhapus dan tetap aman di Cloud Firestore. Klik tombol di samping lalu masuk memakai akun Google Owner (leoiainjember15@gmail.com) untuk memulihkan seluruh akun karyawan dan data kerja.'
                        : 'Data yang diinput karyawan saat ini tersimpan di server. Masuk sekali dengan akun Google Owner agar semua perubahan langsung otomatis masuk permanen ke Cloud Firestore.')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {firestoreState.needsLogin ? (
                  <button
                    type="button"
                    disabled={cloudBannerSigningIn}
                    onClick={async () => {
                      setCloudBannerSigningIn(true);
                      setCloudBannerError(null);
                      try {
                        await signInGoogleDrive({ forceAccountSelect: true });
                        firestoreReconciledKeyRef.current = null;
                        await runFirestoreReconcile();
                      } catch (err) {
                        setCloudBannerError(formatGoogleAuthError(err).message);
                      } finally {
                        setCloudBannerSigningIn(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#24724B] hover:bg-[#1E5F3E] text-white rounded-xl cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {cloudBannerSigningIn
                        ? 'Membuka...'
                        : serverLooksEmpty
                        ? 'Pulihkan Data dari Cloud'
                        : 'Aktifkan Cloud'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCloudBannerError(null);
                      void runFirestoreReconcile({ forcePush: true });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#B83B44] hover:bg-[#9E3139] text-white rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>Coba Simpan Lagi</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCloudBannerDismissed(true)}
                  className="p-2 text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                  aria-label="Tutup pemberitahuan"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })()}

        {effectiveNotificationsEnabled &&
          !pushBannerDismissed &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission !== 'denied' &&
          (Notification.permission !== 'granted' || userPushDevices === 0) && (
            <div className="bg-[#FAF7F5] border border-[#A34257]/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#F2B6C0]/45 text-[#A34257] flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-bold text-[#4D2F2D]">
                    Aktifkan Push Notifikasi &amp; Pop-Up Tugas di HP Anda
                  </p>
                  <p className="text-[11px] text-[#6D5854]">
                    {isManager
                      ? 'Aktifkan agar perangkat ini menerima pengingat tugas dan pantauan langsung.'
                      : 'Agar tugas baru dan pengingat dari Owner langsung muncul sebagai notifikasi & pop-up di HP Anda.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={activatingPushBanner}
                  onClick={async () => {
                    if (!authToken) return;
                    setActivatingPushBanner(true);
                    try {
                      const res = await registerDevicePushSubscription(authToken, vapidPublicKey);
                      if (res.ok) {
                        setUserPushDevices(1);
                        setPushActiveEmployeeIds((prev) =>
                          currentUser?.id && !prev.includes(currentUser.id)
                            ? [...prev, currentUser.id]
                            : prev
                        );
                        setPushBannerDismissed(true);
                        await showLocalDeviceNotification(
                          'Notifikasi HP Aktif — elcraft karyawan',
                          'HP Anda sudah terhubung untuk menerima push notifikasi & pop-up tugas.',
                          'elcraft-push-ready'
                        );
                      }
                    } finally {
                      setActivatingPushBanner(false);
                    }
                  }}
                  className="px-3.5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {activatingPushBanner ? 'Mengaktifkan...' : 'Aktifkan Sekarang'}
                </button>
                <button
                  type="button"
                  onClick={() => setPushBannerDismissed(true)}
                  className="px-2.5 py-2 text-xs text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                >
                  Nanti
                </button>
              </div>
            </div>
          )}

        {isLoadingWorkspace && employees.length === 0 ? (
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-10 text-center text-sm text-[#6D5854]">
            Memuat data real-time elcraft karyawan...
          </div>
        ) : (
          <>
            {activeTab === 'dashboard' && isManager && (
              <div className="space-y-6">
                <OwnerJobdeskPanel
                  currentUser={currentUser}
                  ownerEmployee={ownerEmployee}
                  tasks={ownerJobdeskTasks}
                  totalUnfilteredCount={totalOwnerJobdeskCount}
                  onAddTask={handleAddTask}
                  onUpdateTask={handleUpdateTask}
                  onDeleteTask={handleDeleteTask}
                  onOpenAddTaskWithReminder={(ownerId) => openAddTaskModal(ownerId)}
                  onOpenKaryawanTab={() => setActiveTab('karyawan')}
                />
                <CloudFirestoreStatusCard
                  state={firestoreState}
                  onSyncNow={() => runFirestoreReconcile({ forcePush: true })}
                  onRestoreNow={runFirestoreRestoreNow}
                  onSignedIn={async () => {
                    firestoreReconciledKeyRef.current = null;
                    await runFirestoreReconcile();
                  }}
                />
                <GoogleDriveServerPanel
                  authToken={authToken}
                  driveSyncMeta={driveSyncMeta}
                  onDriveSyncMetaUpdated={setDriveSyncMeta}
                  autoSyncEnabled={driveAutoSyncEnabled}
                  autoSyncStatus={driveAutoSyncStatus}
                  hasUnsyncedChanges={driveHasUnsyncedChanges}
                  onAutoSyncChange={handleDriveAutoSyncChange}
                  onSynced={() => {
                    setDriveHasUnsyncedChanges(false);
                    setDriveAutoSyncStatus('idle');
                  }}
                  onWorkspaceRestored={async () => {
                    await fetchWorkspace(authToken);
                  }}
                  onOpenCalendar={() => setActiveTab('kalender')}
                />
              </div>
            )}

            {activeTab === 'karyawan' && isManager && (
              <OwnerDashboard
                currentUser={currentUser}
                authToken={authToken}
                employees={employees}
                attendance={filteredAttendance}
                production={filteredProduction}
                tasks={filteredTasks}
                violations={filteredViolations}
                procurement={filteredProcurement}
                materials={materials}
                onSelectEmployee={setSelectedEmployee}
                onEmployeesUpdated={(updated) => {
                  setEmployees(updated);
                  const me = updated.find((e) => e.id === currentUser.id);
                  if (me) {
                    setCurrentUser((prev) =>
                      prev
                        ? {
                            ...prev,
                            name: me.name,
                            avatarUrl: me.avatarUrl,
                            department: me.department,
                            jobTitle: me.role,
                          }
                        : prev
                    );
                  }
                }}
                onTasksUpdated={setTasks}
                onOpenAddTask={(empId) => openAddTaskModal(empId)}
                onOpenAddViolation={(emp) => setViolationModal({ employee: emp, editing: null })}
                editingEmployeeExternal={editingEmployeeExternal}
                onClearEditingEmployeeExternal={() => setEditingEmployeeExternal(null)}
              />
            )}

            {activeTab === 'absensi' && (
              <AttendancePanel
                currentUser={currentUser}
                authToken={authToken}
                employees={employees}
                attendance={filteredAttendance}
                offlineQueue={offlineQueue}
                isOnline={isOnline}
                onAttendanceSaved={(rec) => setAttendance((prev) => [rec, ...prev])}
                onQueueOfflineAttendance={handleQueueOfflineAttendance}
                onSyncOfflineQueue={handleSyncOfflineQueue}
              />
            )}

            {activeTab === 'produksi' && (
              <ProductionPanel
                currentUser={currentUser}
                production={filteredProduction}
                onOpenTasksTab={() => setActiveTab('tugas')}
                onOpenAddTask={isManager ? () => openAddTaskModal() : undefined}
                onOpenProposeProduction={
                  !isManager ? () => setIsProposeProductionOpen(true) : undefined
                }
              />
            )}

            {activeTab === 'produk' && (
              <ProductsMasterPanel
                currentUser={currentUser}
                authToken={authToken}
                products={products}
                onProductsUpdated={setProducts}
                materials={materials}
                stockMovements={stockMovements}
                stockMovementsTotal={stockMovementsTotal}
                procurement={procurement}
                onMaterialsUpdated={setMaterials}
                onStockMovementsUpdated={(next, total) => {
                  setStockMovements(next);
                  setStockMovementsTotal(
                    typeof total === 'number' ? total : (prev) => Math.max(prev, next.length)
                  );
                }}
                onProcurementUpdated={setProcurement}
                onActivitiesUpdated={setActivities}
                activeSubTab={produkSubTab}
                onSubTabChange={setProdukSubTab}
                onOpenShippingTab={
                  canSeeProcurement
                    ? () => {
                        setKulakanSubTab('pengiriman');
                        setActiveTab('kulakan');
                      }
                    : undefined
                }
              />
            )}

            {activeTab === 'kulakan' && canSeeProcurement && (
              <ProcurementAiPanel
                currentUser={currentUser}
                authToken={authToken}
                period={period}
                production={filteredProduction}
                products={products}
                materials={materials}
                records={filteredProcurement}
                allRecords={procurement}
                onRecordsUpdated={setProcurement}
                onMaterialsUpdated={setMaterials}
                onActivitiesUpdated={setActivities}
                onStockMovementsUpdated={(next, total) => {
                  setStockMovements(next);
                  setStockMovementsTotal(
                    typeof total === 'number' ? total : (prev) => Math.max(prev, next.length)
                  );
                }}
                activeSubTab={kulakanSubTab}
                onSubTabChange={setKulakanSubTab}
                onOpenStockTab={() => {
                  setProdukSubTab('stok');
                  setActiveTab('produk');
                }}
              />
            )}

            {activeTab === 'tugas' && (
              <div className="space-y-6">
                <ReminderWhatsappPanel
                  authToken={authToken}
                  canManage={isManager}
                  currentUserName={currentUser.name}
                  tasks={ownTasksForReminder}
                  employees={employees}
                  reminderSettings={reminderSettings}
                  onSettingsUpdated={setReminderSettings}
                  onEmployeesUpdated={setEmployees}
                  onPushStateChanged={(devices, activeIds) => {
                    setUserPushDevices(devices);
                    setPushActiveEmployeeIds(activeIds);
                  }}
                />
                <TaskBoard
                  currentUser={currentUser}
                  tasks={filteredTasks}
                  employees={employees}
                  pushActiveEmployeeIds={pushActiveEmployeeIds}
                  ownerWhatsapp={reminderSettings?.ownerWhatsapp || ''}
                  canManageTasks={isManager}
                  onAddTaskClick={() => openAddTaskModal()}
                  onProposeProductionClick={
                    !isManager ? () => setIsProposeProductionOpen(true) : undefined
                  }
                  onUpdateTask={handleUpdateTask}
                  onToggleProductionItem={handleToggleProductionItem}
                  onReviewAcc={isManager ? handleReviewTaskAcc : undefined}
                  onTriggerTaskReminder={isManager ? handleTriggerTaskReminder : undefined}
                  onDeleteTask={handleDeleteTask}
                />
              </div>
            )}

            {activeTab === 'poin' && !isManager && (
              <MyViolationsPanel
                period={period}
                records={filteredViolations}
                allRecords={violations}
              />
            )}

            {activeTab === 'kalender' && isManager && (
              <GoogleCalendarPanel
                authToken={authToken}
                tasks={tasks}
                onActivityLogged={async () => {
                  await fetchWorkspace(authToken);
                }}
              />
            )}

            {activeTab === 'aktivitas' && <ActivityFeed activities={activities} />}
          </>
        )}
      </main>

      <AddTaskModal
        isOpen={isAddTaskOpen}
        employees={employees}
        products={products}
        pushActiveEmployeeIds={pushActiveEmployeeIds}
        preselectedAssigneeId={preselectedTaskAssigneeId}
        onClose={() => {
          setIsAddTaskOpen(false);
          setPreselectedTaskAssigneeId(null);
        }}
        onAdd={handleAddTask}
      />

      {!isManager && (
        <ProposeProductionModal
          isOpen={isProposeProductionOpen}
          authToken={authToken}
          products={products}
          onClose={() => setIsProposeProductionOpen(false)}
          onCreated={(task, acts) => {
            setTasks((prev) => (prev.some((t) => t.id === task.id) ? prev : [task, ...prev]));
            if (acts) setActivities(acts);
            setActiveTab('tugas');
          }}
        />
      )}

      <EmployeeDetailModal
        employee={selectedEmployee}
        attendance={filteredAttendance}
        production={filteredProduction}
        tasks={filteredTasks}
        violations={filteredViolations}
        authToken={authToken}
        currentUserRole={currentUser.role}
        currentUserId={currentUser.id}
        canManage={isManager}
        onEditEmployee={(emp) => {
          setEditingEmployeeExternal(emp);
          setActiveTab('karyawan');
        }}
        onAssignTask={(emp) => openAddTaskModal(emp.id)}
        onAddViolation={(emp) => setViolationModal({ employee: emp, editing: null })}
        onEditViolation={(rec, emp) => setViolationModal({ employee: emp, editing: rec })}
        onViolationsUpdated={setViolations}
        onClose={() => setSelectedEmployee(null)}
      />

      {isManager && violationModal && (
        <ViolationFormModal
          authToken={authToken}
          employee={violationModal.employee}
          editingRecord={violationModal.editing}
          onClose={() => setViolationModal(null)}
          onSaved={(updatedViolations) => setViolations(updatedViolations)}
        />
      )}

      <GuideAndSchemaModal isOpen={isGuideOpen} onClose={() => setIsGuideOpen(false)} />

      {isManager && (
        <EmployeeFormModal
          isOpen={isAddEmployeeOpen}
          employeeToEdit={null}
          currentUserRole={currentUser.role}
          authToken={authToken}
          onClose={() => setIsAddEmployeeOpen(false)}
          onSaved={(updatedEmployees, updatedTasks) => {
            setEmployees(updatedEmployees);
            if (updatedTasks) setTasks(updatedTasks);
          }}
        />
      )}

      {liveReminderAlert && (() => {
        const isProcRed =
          liveReminderAlert.kind === 'procurement-request' ||
          liveReminderAlert.kind === 'procurement-rejected';
        const isProcAmber = liveReminderAlert.kind === 'procurement-arrival-reminder';
        const isProcGreen =
          liveReminderAlert.kind === 'procurement-approved' ||
          liveReminderAlert.kind === 'procurement-received';
        const borderClass = isProcRed
          ? 'border-[#B83B44]'
          : isProcAmber
          ? 'border-[#9E630B]'
          : isProcGreen
          ? 'border-[#24724B]'
          : 'border-[#A34257]';
        const iconClass = isProcRed
          ? 'bg-[#B83B44]/15 text-[#B83B44]'
          : isProcAmber
          ? 'bg-[#9E630B]/15 text-[#9E630B]'
          : isProcGreen
          ? 'bg-[#24724B]/15 text-[#24724B]'
          : 'bg-[#F2B6C0]/55 text-[#A34257]';
        const labelClass = isProcRed
          ? 'text-[#B83B44]'
          : isProcAmber
          ? 'text-[#9E630B]'
          : isProcGreen
          ? 'text-[#24724B]'
          : 'text-[#A34257]';
        const ctaClass = isProcRed
          ? 'bg-[#B83B44] hover:bg-[#9E3139] text-white'
          : isProcAmber
          ? 'bg-[#9E630B] hover:bg-[#7D4E08] text-white'
          : isProcGreen
          ? 'bg-[#24724B] hover:bg-[#1D5C3C] text-white'
          : 'bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321]';
        const headerLabel =
          liveReminderAlert.kind === 'procurement-request'
            ? 'Pengajuan Kulakan Baru'
            : liveReminderAlert.kind === 'procurement-approved'
            ? 'Kulakan Di-ACC · Dalam Pengiriman'
            : liveReminderAlert.kind === 'procurement-rejected'
            ? 'Pengajuan Kulakan Ditolak'
            : liveReminderAlert.kind === 'procurement-arrival-reminder'
            ? 'Pengingat Kedatangan Barang'
            : liveReminderAlert.kind === 'procurement-received'
            ? 'Barang Diterima & Masuk Stok'
            : liveReminderAlert.kind === 'acc-request'
            ? 'Menunggu ACC Produksi'
            : liveReminderAlert.kind === 'acc-approved'
            ? 'Tugas Di-ACC'
            : liveReminderAlert.kind === 'acc-rejected'
            ? 'Revisi Pengajuan ACC'
            : liveReminderAlert.kind === 'production-peer-info'
            ? 'Info Tim Produksi'
            : 'Pengingat Tugas HP';
        const ctaLabel =
          liveReminderAlert.kind === 'procurement-request' ||
          liveReminderAlert.kind === 'procurement-rejected'
            ? 'Lihat Pengajuan'
            : liveReminderAlert.kind === 'procurement-approved' ||
              liveReminderAlert.kind === 'procurement-arrival-reminder'
            ? 'Buka Pengiriman Barang'
            : liveReminderAlert.kind === 'procurement-received'
            ? 'Lihat Catatan Kulakan'
            : 'Lihat Daftar Tugas';

        return (
          <div
            role="alertdialog"
            aria-live="assertive"
            className={`fixed inset-x-4 top-[calc(5rem+var(--safe-top))] sm:inset-x-auto sm:right-6 z-50 sm:max-w-sm bg-[#FAF7F5] border-2 ${borderClass} rounded-2xl p-4 shadow-2xl space-y-3`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl ${iconClass} flex items-center justify-center shrink-0 animate-pulse`}
              >
                <BellRing className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[10px] font-bold uppercase tracking-wider ${labelClass}`}>
                    {headerLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      acknowledgeLiveAlert(liveReminderAlert);
                      setLiveReminderAlert(null);
                    }}
                    className="p-1 text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                    aria-label="Tutup pengingat"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-sm font-bold text-[#4D2F2D] mt-0.5">{liveReminderAlert.title}</p>
                <p className="text-xs text-[#6D5854] mt-0.5">{liveReminderAlert.body}</p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  acknowledgeLiveAlert(liveReminderAlert);
                  setLiveReminderAlert(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => {
                  acknowledgeLiveAlert(liveReminderAlert);
                  if (
                    liveReminderAlert.kind === 'procurement-request' ||
                    liveReminderAlert.kind === 'procurement-rejected'
                  ) {
                    setKulakanSubTab('pengajuan');
                    setActiveTab('kulakan');
                  } else if (
                    liveReminderAlert.kind === 'procurement-approved' ||
                    liveReminderAlert.kind === 'procurement-arrival-reminder'
                  ) {
                    setKulakanSubTab('pengiriman');
                    setActiveTab('kulakan');
                  } else if (liveReminderAlert.kind === 'procurement-received') {
                    setKulakanSubTab('catatan');
                    setActiveTab('kulakan');
                  } else {
                    setActiveTab('tugas');
                  }
                  setLiveReminderAlert(null);
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-xl cursor-pointer ${ctaClass}`}
              >
                {ctaLabel}
              </button>
            </div>
          </div>
        );
      })()}

      <OfflineIndicator />
      <PWAUpdatePrompt />
    </div>
  );
}
export default App;
