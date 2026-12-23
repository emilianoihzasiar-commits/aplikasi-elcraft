import type {
  Employee,
  ProductMaster,
  ProductionRecord,
  AttendanceRecord,
  Task,
  ActivityItem,
  WorkLocationSetting,
} from '../types/index.ts';

export const defaultWorkLocation: WorkLocationSetting = {
  locationName: 'Workshop Pusat elcraft aksesoris',
  latitude: -6.917464,
  longitude: 107.619123,
  radiusMeters: 150,
  enforceRadius: false,
  updatedBy: 'Sistem Awal',
  updatedAt: new Date().toISOString(),
};

// Exact IDs of legacy bundled sample records so they can be purged cleanly without touching real data
export const LEGACY_SAMPLE_IDS = {
  employees: ['emp-anis', 'emp-dewi', 'emp-rudi', 'emp-budi'],
  attendance: ['att-1', 'att-2', 'att-3'],
  products: ['prd-juntai', 'prd-kupu', 'prd-dagu', 'prd-cincin', 'prd-gelang', 'prd-kalung'],
  production: ['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5'],
  tasks: ['TSK-101', 'TSK-102', 'TSK-103'],
  activities: ['act-1', 'act-2', 'act-3'],
} as const;

// Start completely clean with zero sample data
export const initialProducts: ProductMaster[] = [];
export const initialEmployees: Employee[] = [];
export const initialAttendance: AttendanceRecord[] = [];
export const initialProduction: ProductionRecord[] = [];
export const initialTasks: Task[] = [];
export const initialActivities: ActivityItem[] = [];
