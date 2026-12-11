import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ActivityItem,
  AttendanceRecord,
  AuthUser,
  DriveSyncMeta,
  Employee,
  PeriodFilter,
  ProductMaster,
  ProductionRecord,
  Task,
  TaskPriority,
  TaskStatus,
  WorkLocationSetting,
} from './types';
import { getLocalDateStr, isDateInPeriod } from './utils/periodFilter';
import {
  exportFullReportExcel,
  exportFullReportPdf,
  exportMonthlyEmployeePerformanceExcel,
} from './utils/brosExportImport';
import { AuthGate } from './components/AuthGate';
import { Navbar } from './components/Navbar';
import { GlobalPeriodBar } from './components/GlobalPeriodBar';
import { OwnerDashboard } from './components/OwnerDashboard';
import { AttendancePanel, type QueuedAttendancePayload } from './components/AttendancePanel';
import { ProductionPanel } from './components/ProductionPanel';
import { ProductsMasterPanel } from './components/ProductsMasterPanel';
import { ProcurementAiPanel } from './components/ProcurementAiPanel';
import { TaskBoard } from './components/TaskBoard';
import { GoogleCalendarPanel } from './components/GoogleCalendarPanel';
import { ActivityFeed } from './components/ActivityFeed';
import { AddTaskModal } from './components/AddTaskModal';
import { EmployeeDetailModal } from './components/EmployeeDetailModal';
import { GuideAndSchemaModal } from './components/GuideAndSchemaModal';
import { OfflineIndicator, useOnlineStatus } from './components/OfflineIndicator';

const OFFLINE_QUEUE_KEY = 'elcraft_karyawan_offline_attendance';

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

  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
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
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [driveSyncMeta, setDriveSyncMeta] = useState<DriveSyncMeta | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<QueuedAttendancePayload[]>(readOfflineQueue);

  const [period, setPeriod] = useState<PeriodFilter>({
    preset: 'all',
    startDate: getLocalDateStr(),
    endDate: getLocalDateStr(),
  });

  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [preselectedTaskAssigneeId, setPreselectedTaskAssigneeId] = useState<string | null>(null);
  const [editingEmployeeExternal, setEditingEmployeeExternal] = useState<Employee | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);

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
        setAuthToken(null);
        setCurrentUser(null);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setEmployees(data.employees || []);
      if (data.workLocation) setWorkLocation(data.workLocation);
      setAttendance(data.attendance || []);
      setProducts(data.products || []);
      setProduction(data.production || []);
      setTasks(data.tasks || []);
      setActivities(data.activities || []);
      if (data.driveSyncMeta) setDriveSyncMeta(data.driveSyncMeta);
    } finally {
      setIsLoadingWorkspace(false);
    }
  }, []);

  const handleAuthenticated = (token: string, user: AuthUser) => {
    setAuthToken(token);
    setCurrentUser(user);
    const isManager = user.role === 'owner' || user.role === 'admin';
    if (isManager) {
      setActiveTab('dashboard');
    } else if (user.role === 'gudang') {
      setActiveTab('kulakan');
    } else if (user.role === 'produksi') {
      setActiveTab('absensi');
    } else {
      setActiveTab('absensi');
    }
    void fetchWorkspace(token);
  };

  const handleLogout = () => {
    setAuthToken(null);
    setCurrentUser(null);
    setRealtimeConnected(false);
    setEmployees([]);
    setAttendance([]);
    setProducts([]);
    setProduction([]);
    setTasks([]);
    setActivities([]);
    setDriveSyncMeta(null);
  };

  // Real-time Server-Sent Events subscription
  useEffect(() => {
    if (!authToken) return;
    const evtSource = new EventSource(
      `/api/events/stream?token=${encodeURIComponent(authToken)}`
    );

    evtSource.addEventListener('connected', () => {
      setRealtimeConnected(true);
    });

    evtSource.addEventListener('workspace', () => {
      void fetchWorkspace(authToken);
    });

    evtSource.onerror = () => {
      setRealtimeConnected(false);
    };

    return () => {
      evtSource.close();
      setRealtimeConnected(false);
    };
  }, [authToken, fetchWorkspace]);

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
            latitude: item.latitude,
            longitude: item.longitude,
            accuracyMeters: item.accuracyMeters,
            photoDataUrl: item.photoDataUrl,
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
    if (res.ok) {
      const data = await res.json();
      setTasks((prev) => [data.task, ...prev]);
      if (data.activities) setActivities(data.activities);
    }
  };

  const handleUpdateTask = async (
    taskId: string,
    payload: {
      status?: TaskStatus;
      proofPhotoDataUrl?: string;
      proofLink?: string;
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
    if (res.ok) {
      const data = await res.json();
      setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task : t)));
      if (data.activities) setActivities(data.activities);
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
        <AuthGate onAuthenticated={handleAuthenticated} />
        <OfflineIndicator />
      </>
    );
  }

  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const canSeeProcurement = isManager || currentUser.role === 'gudang';

  return (
    <div className="min-h-screen bg-[#E3DEDB] text-[#4D2F2D] flex flex-col">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        currentUser={currentUser}
        realtimeConnected={realtimeConnected}
        offlineQueueCount={offlineQueue.length}
        onOpenAddTask={() => openAddTaskModal()}
        onOpenGuide={() => setIsGuideOpen(true)}
        onLogout={handleLogout}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 pb-24 sm:pb-12">
        <GlobalPeriodBar
          period={period}
          onChange={setPeriod}
          onExportFullExcel={() => void handleExportExcel()}
          onExportFullPdf={() => void handleExportPdf()}
          onExportMonthlyExcel={() => void handleExportMonthlyExcel()}
          isExporting={isExporting}
        />

        {isLoadingWorkspace && employees.length === 0 ? (
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-10 text-center text-sm text-[#6D5854]">
            Memuat data real-time elcraft karyawan...
          </div>
        ) : (
          <>
            {activeTab === 'dashboard' && isManager && (
              <OwnerDashboard
                currentUser={currentUser}
                authToken={authToken}
                employees={employees}
                attendance={filteredAttendance}
                production={filteredProduction}
                tasks={filteredTasks}
                driveSyncMeta={driveSyncMeta}
                onDriveSyncMetaUpdated={setDriveSyncMeta}
                onWorkspaceRestored={async () => {
                  await fetchWorkspace(authToken);
                }}
                onOpenCalendar={() => setActiveTab('kalender')}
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
                editingEmployeeExternal={editingEmployeeExternal}
                onClearEditingEmployeeExternal={() => setEditingEmployeeExternal(null)}
              />
            )}

            {activeTab === 'absensi' && (
              <AttendancePanel
                currentUser={currentUser}
                authToken={authToken}
                employees={employees}
                workLocation={workLocation}
                attendance={filteredAttendance}
                offlineQueue={offlineQueue}
                isOnline={isOnline}
                onAttendanceSaved={(rec) => setAttendance((prev) => [rec, ...prev])}
                onQueueOfflineAttendance={handleQueueOfflineAttendance}
                onSyncOfflineQueue={handleSyncOfflineQueue}
                onWorkLocationUpdated={setWorkLocation}
              />
            )}

            {activeTab === 'produksi' && (
              <ProductionPanel
                currentUser={currentUser}
                authToken={authToken}
                employees={employees}
                products={products}
                production={filteredProduction}
                onProductionAdded={(rec) => setProduction((prev) => [rec, ...prev])}
                onBulkProductionAdded={(recs) => setProduction((prev) => [...recs, ...prev])}
                onEmployeesUpdated={setEmployees}
                onProductsUpdated={setProducts}
              />
            )}

            {activeTab === 'produk' && (
              <ProductsMasterPanel
                currentUser={currentUser}
                authToken={authToken}
                products={products}
                onProductsUpdated={setProducts}
              />
            )}

            {activeTab === 'kulakan' && canSeeProcurement && (
              <ProcurementAiPanel
                authToken={authToken}
                period={period}
                production={filteredProduction}
                products={products}
              />
            )}

            {activeTab === 'tugas' && (
              <TaskBoard
                tasks={filteredTasks}
                canManageTasks={isManager}
                onAddTaskClick={() => openAddTaskModal()}
                onUpdateTask={handleUpdateTask}
                onDeleteTask={handleDeleteTask}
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
        preselectedAssigneeId={preselectedTaskAssigneeId}
        onClose={() => {
          setIsAddTaskOpen(false);
          setPreselectedTaskAssigneeId(null);
        }}
        onAdd={handleAddTask}
      />

      <EmployeeDetailModal
        employee={selectedEmployee}
        attendance={filteredAttendance}
        production={filteredProduction}
        tasks={filteredTasks}
        canManage={isManager}
        onEditEmployee={(emp) => setEditingEmployeeExternal(emp)}
        onAssignTask={(emp) => openAddTaskModal(emp.id)}
        onClose={() => setSelectedEmployee(null)}
      />

      <GuideAndSchemaModal isOpen={isGuideOpen} onClose={() => setIsGuideOpen(false)} />

      <OfflineIndicator />
    </div>
  );
}
export default App;
