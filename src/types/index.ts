export type UserRole = 'owner' | 'admin' | 'produksi' | 'konten' | 'gudang';
export type AccountStatus = 'active' | 'pending' | 'rejected';

export type ProductCategory = 'Bros' | 'Cincin' | 'Gelang' | 'Kalung' | 'Lainnya';

export const EMPLOYEE_GROUPS = [
  'Tim Produksi',
  'Tim Konten',
  'Admin',
  'Tim Gudang',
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
  notificationsEnabled?: boolean;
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
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  distanceMeters?: number;
  withinRadius?: boolean;
  photoUrl: string;
  captureMethod?: 'live-camera';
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
  photoUrl?: string;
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
  source?: 'manual' | 'excel-import' | 'ai-import' | 'task-acc';
  taskId?: string;
  taskItemId?: string;
}

export type ReminderTarget = 'owner' | 'assignee' | 'both';
export type TaskType = 'umum' | 'produksi';
export type TaskAccStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface ProductionTaskItem {
  id: string;
  productId?: string;
  productName: string;
  qty: number;
  completed: boolean;
  completedAt?: string;
  completedBy?: string;
  accStatus?: TaskAccStatus;
  accReviewedAt?: string;
  accReviewedBy?: string;
  accReviewNote?: string;
  productionRecordId?: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  taskType?: TaskType;
  assigneeId: string;
  assigneeName: string;
  assigneeAvatar: string;
  assigneeRole?: UserRole;
  productionItems?: ProductionTaskItem[];
  priority: TaskPriority;
  deadline: string; // YYYY-MM-DD or readable date
  status: TaskStatus;
  progressPercent: number;
  accStatus?: TaskAccStatus;
  accRequestedAt?: string;
  accRequestedBy?: string;
  accRequestNote?: string;
  accReviewedAt?: string;
  accReviewedBy?: string;
  accReviewNote?: string;
  proofPhotoUrl?: string;
  proofLink?: string;
  completedAt?: string;
  createdBy?: string;
  selfSubmitted?: boolean;
  createdAt: string;
  reminderEnabled?: boolean;
  reminderAt?: string; // ISO datetime string
  reminderChannelPush?: boolean;
  reminderChannelWhatsapp?: boolean;
  reminderTarget?: ReminderTarget;
  reminderSentAt?: string;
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

export type ProcurementChannel = 'toko_offline' | 'whatsapp' | 'online';
export type ProcurementStatus = 'pending' | 'approved' | 'rejected';
export type ProcurementDeliveryStatus = 'in_transit' | 'received';

export interface ProcurementRecord {
  id: string;
  date: string; // YYYY-MM-DD
  estimatedArrival?: string; // YYYY-MM-DD
  itemName: string;
  materialId?: string;
  qty: number;
  unit: string;
  conversionFactor?: number; // 1 unit beli = conversionFactor targetStockUnit
  targetStockUnit?: string;
  unitPrice: number;
  totalPrice: number;
  channel: ProcurementChannel;
  storeName: string;
  storeWhatsapp?: string;
  notes?: string;
  status?: ProcurementStatus; // undefined treated as 'approved' for legacy records
  deliveryStatus?: ProcurementDeliveryStatus; // 'in_transit' after ACC until arrival is ACC'd
  requestedBy?: string;
  requestedById?: string;
  requestedAt?: string;
  reviewedBy?: string;
  reviewedById?: string;
  reviewedAt?: string;
  reviewNote?: string;
  recordedToStock?: boolean;
  receivedBy?: string;
  receivedById?: string;
  receivedAt?: string;
  receivedQty?: number;
  receiveNote?: string;
  arrivalReminderSentAt?: string; // YYYY-MM-DD of last daily arrival reminder sent
  recordedBy: string;
  recordedById: string;
  createdAt: string;
  updatedAt: string;
}

export function getProcurementDeliveryStatus(
  rec: Pick<ProcurementRecord, 'status' | 'deliveryStatus' | 'recordedToStock'>
): ProcurementDeliveryStatus | null {
  const st = rec.status || 'approved';
  if (st !== 'approved') return null;
  if (rec.deliveryStatus === 'in_transit' || rec.deliveryStatus === 'received') {
    return rec.deliveryStatus;
  }
  return rec.recordedToStock ? 'received' : 'in_transit';
}

export interface MaterialStockItem {
  id: string;
  barcode: string;
  name: string;
  variant?: string;
  photoUrl?: string;
  quantity: number;
  unit: string;
  purchaseUnit?: string;
  conversionFactor?: number; // 1 purchaseUnit = conversionFactor unit
  purchasePrice?: number;
  unitPrice?: number;
  pricePerPcs?: number;
  minStock?: number;
  supplierName: string;
  supplierChannel: ProcurementChannel;
  supplierWhatsapp?: string;
  supplierAddress?: string;
  supplierNotes?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

export type StockMovementType =
  | 'in_procurement'
  | 'in_initial'
  | 'adjust_in'
  | 'adjust_out'
  | 'opname'
  | 'edit'
  | 'import'
  | 'delete';

export interface StockMovementRecord {
  id: string;
  materialId: string;
  materialName: string;
  barcode: string;
  type: StockMovementType;
  qtyBefore: number;
  delta: number;
  qtyAfter: number;
  unit: string;
  reason: string;
  referenceId?: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  createdAt: string;
}

export const VIOLATION_PENALTY_PER_POINT = 10000;

export interface ViolationRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string; // YYYY-MM-DD
  points: number; // positive integer; 1 represents -1 poin (= Rp 10.000)
  penaltyAmount: number; // points * VIOLATION_PENALTY_PER_POINT
  reason: string;
  recordedBy: string;
  recordedById: string;
  createdAt: string;
  updatedAt: string;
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

export interface DriveBackupCounts {
  employees: number;
  attendance: number;
  products: number;
  production: number;
  materials: number;
  stockMovements?: number;
  procurement: number;
  tasks: number;
  violations: number;
  activities: number;
  photos: number;
}

export interface DriveSyncMeta {
  targetEmail: string;
  connectedEmail?: string;
  folderId?: string;
  folderName?: string;
  mediaFolderId?: string;
  fileId?: string;
  fileName?: string;
  lastSyncedAt?: string;
  lastDirection?: 'push' | 'pull';
  lastMode?: 'manual' | 'auto';
  lastSyncedBy?: string;
  photosSyncedCount?: number;
  lastCounts?: DriveBackupCounts;
}

export interface FirestoreSyncState {
  status: 'idle' | 'signed_out' | 'connecting' | 'syncing' | 'restoring' | 'synced' | 'error';
  email?: string | null;
  lastSyncedAt?: string;
  lastRestoredAt?: string;
  serverRevision?: number;
  cloudRevision?: number;
  message?: string;
  counts?: Omit<DriveBackupCounts, 'photos'>;
  needsLogin?: boolean;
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

export interface ReminderSettings {
  ownerWhatsapp: string;
  ownerName?: string;
  autoPushEnabled: boolean;
  autoWhatsappEnabled: boolean;
  updatedAt?: string;
}

export interface WhatsappGatewayStatus {
  mode: 'meta-cloud' | 'webhook' | 'wa-link';
  configured: boolean;
  label: string;
}

export type TaskAlertKind =
  | 'task-assigned'
  | 'task-reminder'
  | 'production-peer-info'
  | 'acc-request'
  | 'acc-approved'
  | 'acc-rejected'
  | 'procurement-request'
  | 'procurement-approved'
  | 'procurement-rejected'
  | 'procurement-arrival-reminder'
  | 'procurement-received';

export interface TaskReminderAlert {
  taskId: string;
  title: string;
  body: string;
  assigneeName: string;
  deadline: string;
  priority: TaskPriority;
  triggeredAt: string;
  kind?: TaskAlertKind;
  requesterName?: string;
}

