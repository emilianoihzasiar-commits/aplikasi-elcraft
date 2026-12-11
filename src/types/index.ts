export type UserRole = 'owner' | 'admin' | 'produksi' | 'konten' | 'gudang';
export type AccountStatus = 'active' | 'pending' | 'rejected';

export type ProductCategory = 'Bros' | 'Cincin' | 'Gelang' | 'Kalung' | 'Lainnya';

export const EMPLOYEE_GROUPS = [
  'Bros (Sarangan & Lem)',
  'Gelang',
  'Kalung',
  'Karyawan Lain-lain',
] as const;

export type EmployeeGroup = (typeof EMPLOYEE_GROUPS)[number];

export type TaskStatus = 'selesai' | 'proses' | 'terlambat';
export type TaskPriority = 'Low' | 'Medium' | 'High';

export type PeriodPreset =
  | 'all'
  | 'today'
  | 'last7'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom';

export interface PeriodFilter {
  preset: PeriodPreset;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

export interface Employee {
  id: string;
  username?: string;
  userRole: UserRole;
  accountStatus: AccountStatus;
  hasAccount?: boolean;
  name: string;
  role: string;
  department: string;
  email: string;
  phone: string;
  location: string;
  address?: string;
  tenure?: string;
  performanceNote?: string;
  avatarUrl: string;
  bio: string;
  status: 'Aktif' | 'Cuti' | 'Menunggu Persetujuan';
  createdAt: string;
}

export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  accountStatus: AccountStatus;
  jobTitle: string;
  department: string;
  avatarUrl: string;
}

export interface WorkLocationSetting {
  locationName: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  enforceRadius: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export type AttendanceType = 'masuk' | 'pulang';

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeRole: UserRole;
  type: AttendanceType;
  timestamp: string; // ISO string
  date: string; // YYYY-MM-DD
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  distanceMeters?: number;
  withinRadius: boolean;
  photoUrl: string;
  source?: 'live' | 'offline-sync';
}

export interface BeadIngredient {
  id: string;
  beadName: string;
  unit: 'butir' | 'gram' | 'pcs' | 'cm';
  qtyPerPcs: number;
  pricePerBead: number;
}

export interface ProductMaster {
  id: string;
  sku: string;
  name: string;
  category: ProductCategory;
  jasaPerPcs: number;
  nilaiJualPerPcs: number;
  hargaCoret?: number;
  hargaFinalShopee?: number;
  biayaBahanPerPcs: number;
  beads: BeadIngredient[];
  updatedAt: string;
}

export interface ProductionRecord {
  id: string;
  date: string; // YYYY-MM-DD
  timestamp: string; // ISO string
  employeeId: string;
  employeeName: string;
  productId: string;
  productName: string;
  category: ProductCategory;
  qty: number;
  jasaPerPcs: number;
  nilaiJualPerPcs: number;
  totalJasa: number;
  totalNilai: number;
  totalBiayaBahan: number;
  attendanceId?: string;
  photoUrl?: string;
  notes?: string;
  source?: 'manual' | 'excel-import' | 'ai-import';
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  assigneeId: string;
  assigneeName: string;
  assigneeAvatar: string;
  priority: TaskPriority;
  deadline: string; // YYYY-MM-DD or readable date
  status: TaskStatus;
  progressPercent: number;
  proofPhotoUrl?: string;
  proofLink?: string;
  completedAt?: string;
  createdBy?: string;
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  user: string;
  avatarUrl: string;
  action: string;
  target: string;
  timestamp: string;
  statusType?: TaskStatus;
}

export interface BeadUsageSummary {
  beadName: string;
  unit: string;
  totalQtyUsed: number;
  avgPricePerUnit: number;
  totalCost: number;
  recommendedPurchaseQty: number; // +20% buffer
  estimatedPurchaseCost: number;
  relatedProducts: string[];
}

export interface ProcurementAiRecommendation {
  beadName: string;
  priority: 'Tinggi' | 'Sedang' | 'Normal';
  usedQty: number;
  recommendedQty: number;
  unit: string;
  estimatedCost: number;
  note: string;
}

export interface ProcurementAnalysisResult {
  generatedAt: string;
  periodLabel: string;
  executiveSummary: string;
  recommendations: ProcurementAiRecommendation[];
  totalEstimatedBudget: number;
}

export interface AiImportRow {
  rowId: string;
  date: string;
  employeeNameRaw: string;
  matchedEmployeeId?: string;
  matchedEmployeeName?: string;
  productNameRaw: string;
  category: ProductCategory;
  matchedProductId?: string;
  matchedProductName?: string;
  qty: number;
  matchStatus: 'cocok' | 'tidak_cocok';
  jasaPerPcs: number;
  nilaiJualPerPcs: number;
  totalJasa: number;
  totalNilai: number;
  notes?: string;
}

export interface PerformancePeriod {
  label: string;
  completed: number;
  inProgress: number;
  delayed: number;
  rate: number;
}

export interface DriveSyncMeta {
  targetEmail: string;
  connectedEmail?: string;
  folderId?: string;
  folderName?: string;
  fileId?: string;
  fileName?: string;
  lastSyncedAt?: string;
  lastDirection?: 'push' | 'pull';
  lastSyncedBy?: string;
}

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  status?: string;
  allDay: boolean;
  start: string;
  end: string;
}


