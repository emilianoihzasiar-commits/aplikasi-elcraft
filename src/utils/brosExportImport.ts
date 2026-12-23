import writeXlsxFile, { type Row, type Sheet } from 'write-excel-file/browser';
import readXlsxFile from 'read-excel-file/browser';
import { unzipSync, strFromU8 } from 'fflate';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  AttendanceRecord,
  BeadIngredient,
  BeadUsageSummary,
  Employee,
  MaterialStockItem,
  PeriodFilter,
  ProcurementChannel,
  ProcurementRecord,
  ProductCategory,
  ProductMaster,
  ProductionRecord,
  StockMovementRecord,
  StockMovementType,
  Task,
  UserRole,
} from '../types';
import { compressImageFileToDataUrl, formatRupiah, getDateRangeForFilter } from './periodFilter';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function cell(
  value: string | number | boolean | null | undefined,
  opts?: {
    fontWeight?: 'bold';
    backgroundColor?: string;
    color?: string;
    format?: string;
    align?: 'left' | 'center' | 'right';
  }
) {
  if (value === null || value === undefined) {
    return { value: '' as const };
  }
  if (typeof value === 'number') {
    return {
      type: Number,
      value: Number.isFinite(value) ? value : 0,
      ...(opts?.fontWeight ? { fontWeight: opts.fontWeight } : {}),
      ...(opts?.backgroundColor ? { backgroundColor: opts.backgroundColor } : {}),
      ...(opts?.color ? { color: opts.color } : {}),
      ...(opts?.format ? { format: opts.format } : {}),
      ...(opts?.align ? { align: opts.align } : {}),
    };
  }
  return {
    type: String,
    value: String(value),
    ...(opts?.fontWeight ? { fontWeight: opts.fontWeight } : {}),
    ...(opts?.backgroundColor ? { backgroundColor: opts.backgroundColor } : {}),
    ...(opts?.color ? { color: opts.color } : {}),
    ...(opts?.align ? { align: opts.align } : {}),
  };
}

function headerRow(labels: string[]): Row {
  return labels.map((label) =>
    cell(label, {
      fontWeight: 'bold',
      backgroundColor: '#4D2F2D',
      color: '#F7C6CE',
    })
  );
}

function safeSheetName(name: string): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, '-').trim();
  return (cleaned || 'Sheet').slice(0, 31);
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

async function readSpreadsheetRows(file: File): Promise<string[][]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return [];
    const first = lines[0];
    const delimiter =
      (first.match(/;/g)?.length || 0) > (first.match(/,/g)?.length || 0) ? ';' : ',';
    return lines.map((l) => parseCsvLine(l, delimiter));
  }

  const sheets = await readXlsxFile(file);
  const rows: string[][] = [];
  for (const s of sheets) {
    for (const r of s.data) {
      const cells = r.map((c) => {
        if (c === null || c === undefined) return '';
        if (c instanceof Date) return c.toISOString().slice(0, 10);
        return String(c).trim();
      });
      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    }
  }
  return rows;
}

// 1. PRODUCT EXCEL TEMPLATE & IMPORT
export async function downloadProductTemplateExcel(): Promise<void> {
  const data: Row[] = [
    headerRow([
      'Nama Produk',
      'Jasa Buat (Rp)',
      'Harga Asli Jual (Rp)',
      'Harga Coret (Rp)',
      'Harga Final Shopee (Rp)',
    ]),
    [
      cell('Bros Varian Juntai'),
      cell(2000),
      cell(40000),
      cell(52000),
      cell(43500),
    ],
    [
      cell('Cincin Manik Daisy Pastel'),
      cell(1500),
      cell(22000),
      cell(29000),
      cell(24000),
    ],
  ];

  const sheet: Sheet<Blob> = {
    sheet: 'Template Produk',
    data,
    columns: [
      { width: 32 },
      { width: 18 },
      { width: 22 },
      { width: 20 },
      { width: 24 },
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 11 }).toFile(
    'Template_Master_Produk_Elcraft.xlsx'
  );
}

function parseBeadString(raw: string): BeadIngredient[] {
  if (!raw.trim()) return [];
  const items = raw
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return items.map((entry, idx) => {
    const parts = entry.split('|').map((p) => p.trim());
    const beadName = parts[0] || `Manik ${idx + 1}`;
    const qtyPerPcs = Math.max(0.1, Number(parts[1]) || 1);
    const unitRaw = (parts[2] || 'butir').toLowerCase();
    const unit: BeadIngredient['unit'] =
      unitRaw === 'gram' || unitRaw === 'pcs' || unitRaw === 'cm' ? unitRaw : 'butir';
    const pricePerBead = Math.max(0, Number(parts[3]) || 0);
    return {
      id: `bead-tpl-${idx}-${Date.now()}`,
      beadName,
      unit,
      qtyPerPcs,
      pricePerBead,
    };
  });
}

function normalizeCategory(raw: string): ProductCategory {
  const s = raw.toLowerCase();
  if (s.includes('bros')) return 'Bros';
  if (s.includes('cincin')) return 'Cincin';
  if (s.includes('gelang')) return 'Gelang';
  if (s.includes('kalung') || s.includes('strap')) return 'Kalung';
  return 'Lainnya';
}

export async function parseProductsSpreadsheet(file: File): Promise<
  Array<{
    sku?: string;
    name: string;
    category?: ProductCategory;
    jasaPerPcs: number;
    nilaiJualPerPcs: number;
    hargaCoret: number;
    hargaFinalShopee: number;
    beads: BeadIngredient[];
  }>
> {
  const rows = await readSpreadsheetRows(file);
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => h.toLowerCase());
  const idxSku = header.findIndex((h) => h.includes('sku') || h.includes('kode'));
  const idxName = header.findIndex((h) => h.includes('nama') || h.includes('produk'));
  const idxCat = header.findIndex((h) => h.includes('kategori'));
  const idxJasa = header.findIndex((h) => h.includes('jasa'));
  const idxCoret = header.findIndex((h) => h.includes('coret'));
  const idxShopee = header.findIndex(
    (h) => h.includes('shopee') || h.includes('shope') || h.includes('final')
  );
  const idxNilai = header.findIndex(
    (h) =>
      (h.includes('asli') || h.includes('jual') || h.includes('nilai') || h.includes('harga')) &&
      !h.includes('coret') &&
      !h.includes('shopee') &&
      !h.includes('shope') &&
      !h.includes('final') &&
      !h.includes('jasa')
  );
  const idxBeads = header.findIndex((h) => h.includes('manik') || h.includes('bahan'));

  const result: Array<{
    sku?: string;
    name: string;
    category?: ProductCategory;
    jasaPerPcs: number;
    nilaiJualPerPcs: number;
    hargaCoret: number;
    hargaFinalShopee: number;
    beads: BeadIngredient[];
  }> = [];

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const name = (idxName >= 0 ? r[idxName] : r[0] || '').trim();
    if (!name) continue;
    const sku = idxSku >= 0 ? (r[idxSku] || '').trim() || undefined : undefined;
    const catRaw = idxCat >= 0 ? (r[idxCat] || '').trim() : '';
    const jasaRaw = (idxJasa >= 0 ? r[idxJasa] : r[1] || '0').replace(/[^\d]/g, '');
    const nilaiRaw = (idxNilai >= 0 ? r[idxNilai] : r[2] || '0').replace(/[^\d]/g, '');
    const coretRaw = (idxCoret >= 0 ? r[idxCoret] : r[3] || '0').replace(/[^\d]/g, '');
    const shopeeRaw = (idxShopee >= 0 ? r[idxShopee] : r[4] || '0').replace(/[^\d]/g, '');
    const beadsRaw = idxBeads >= 0 ? r[idxBeads] || '' : '';

    result.push({
      sku,
      name,
      category: catRaw ? normalizeCategory(catRaw) : normalizeCategory(name),
      jasaPerPcs: Number(jasaRaw) || 0,
      nilaiJualPerPcs: Number(nilaiRaw) || 0,
      hargaCoret: Number(coretRaw) || 0,
      hargaFinalShopee: Number(shopeeRaw) || 0,
      beads: parseBeadString(beadsRaw),
    });
  }

  return result;
}

// 2. EMPLOYEE EXCEL TEMPLATE & IMPORT
export async function downloadEmployeeTemplateExcel(): Promise<void> {
  const data: Row[] = [
    headerRow([
      'Nama Karyawan',
      'Peran (produksi/konten/gudang/admin)',
      'Kelompok / Tim (Bros (Sarangan & Lem) / Gelang / Kalung / Karyawan Lain-lain)',
      'Jabatan',
      'No HP',
      'Lokasi Kerja',
    ]),
    [
      cell('Siti Nurhaliza'),
      cell('produksi'),
      cell('Bros (Sarangan & Lem)'),
      cell('Perajin Sarangan & Lem Bros'),
      cell('081299887766'),
      cell('Workshop Utama elcraft aksesoris'),
    ],
    [
      cell('Budi Pratama'),
      cell('produksi'),
      cell('Gelang'),
      cell('Perajin Gelang Manik'),
      cell('081344556677'),
      cell('Workshop Utama elcraft aksesoris'),
    ],
    [
      cell('Nadia Putri'),
      cell('produksi'),
      cell('Kalung'),
      cell('Perajin Kalung Manik'),
      cell('081355667788'),
      cell('Workshop Utama elcraft aksesoris'),
    ],
    [
      cell('Hendra Wijaya'),
      cell('gudang'),
      cell('Karyawan Lain-lain'),
      cell('Teknisi WiFi, Listrik, Perbaikan & Kurir Paket'),
      cell('081366778899'),
      cell('Workshop Utama elcraft aksesoris'),
    ],
  ];

  const sheet: Sheet<Blob> = {
    sheet: 'Template Karyawan',
    data,
    columns: [
      { width: 26 },
      { width: 28 },
      { width: 28 },
      { width: 34 },
      { width: 18 },
      { width: 32 },
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 11 }).toFile(
    'Template_Karyawan_Bros_Accessories.xlsx'
  );
}

export async function parseEmployeesSpreadsheet(file: File): Promise<
  Array<{
    name: string;
    userRole: UserRole;
    department: string;
    jobTitle: string;
    phone: string;
    location: string;
  }>
> {
  const rows = await readSpreadsheetRows(file);
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => h.toLowerCase());
  const idxName = header.findIndex((h) => h.includes('nama'));
  const idxRole = header.findIndex((h) => h.includes('peran') || h.includes('role'));
  const idxDept = header.findIndex((h) => h.includes('kelompok') || h.includes('tim') || h.includes('grup') || h.includes('divisi'));
  const idxJob = header.findIndex((h) => h.includes('jabatan'));
  const idxPhone = header.findIndex((h) => h.includes('hp') || h.includes('telp'));
  const idxLoc = header.findIndex((h) => h.includes('lokasi'));

  const list: Array<{
    name: string;
    userRole: UserRole;
    department: string;
    jobTitle: string;
    phone: string;
    location: string;
  }> = [];

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const name = (idxName >= 0 ? r[idxName] : r[0] || '').trim();
    if (!name) continue;
    const roleRaw = (idxRole >= 0 ? r[idxRole] : r[1] || 'produksi').toLowerCase();
    const userRole: UserRole = roleRaw.includes('admin')
      ? 'admin'
      : roleRaw.includes('konten')
      ? 'konten'
      : roleRaw.includes('gudang')
      ? 'gudang'
      : 'produksi';

    const department = (idxDept >= 0 ? r[idxDept] : '').trim();
    const jobTitle = (idxJob >= 0 ? r[idxJob] : idxDept >= 0 ? r[3] || '' : r[2] || '').trim();
    const phone = (idxPhone >= 0 ? r[idxPhone] : idxDept >= 0 ? r[4] || '-' : r[3] || '-').trim();
    const location = (idxLoc >= 0 ? r[idxLoc] : idxDept >= 0 ? r[5] || '' : r[4] || '').trim();

    list.push({
      name,
      userRole,
      department,
      jobTitle,
      phone,
      location,
    });
  }

  return list;
}

// 3. COMPUTE BEAD CONSUMPTION SUMMARY
export function computeBeadUsageSummary(
  production: ProductionRecord[],
  products: ProductMaster[]
): BeadUsageSummary[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const beadAgg = new Map<
    string,
    {
      beadName: string;
      unit: string;
      totalQtyUsed: number;
      totalCost: number;
      products: Set<string>;
    }
  >();

  for (const prod of production) {
    const master = productMap.get(prod.productId);
    if (!master) continue;
    for (const bead of master.beads) {
      const key = `${bead.beadName.toLowerCase()}__${bead.unit}`;
      const usedQty = bead.qtyPerPcs * prod.qty;
      const usedCost = usedQty * bead.pricePerBead;
      const prev = beadAgg.get(key);
      if (prev) {
        prev.totalQtyUsed += usedQty;
        prev.totalCost += usedCost;
        prev.products.add(master.name);
      } else {
        beadAgg.set(key, {
          beadName: bead.beadName,
          unit: bead.unit,
          totalQtyUsed: usedQty,
          totalCost: usedCost,
          products: new Set([master.name]),
        });
      }
    }
  }

  return Array.from(beadAgg.values())
    .map((item) => {
      const avgPricePerUnit =
        item.totalQtyUsed > 0 ? Math.round(item.totalCost / item.totalQtyUsed) : 0;
      const recommendedPurchaseQty = Math.ceil(item.totalQtyUsed * 1.2);
      return {
        beadName: item.beadName,
        unit: item.unit,
        totalQtyUsed: Math.round(item.totalQtyUsed),
        avgPricePerUnit,
        totalCost: Math.round(item.totalCost),
        recommendedPurchaseQty,
        estimatedPurchaseCost: Math.round(recommendedPurchaseQty * avgPricePerUnit),
        relatedProducts: Array.from(item.products),
      };
    })
    .sort((a, b) => b.totalCost - a.totalCost);
}

// 4. FULL PERIOD-FILTERED EXCEL EXPORT
export async function exportFullReportExcel(params: {
  period: PeriodFilter;
  employees: Employee[];
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
  products: ProductMaster[];
}): Promise<void> {
  const { period, employees, attendance, production, tasks, products } = params;
  const { label } = getDateRangeForFilter(period);
  const beadSummary = computeBeadUsageSummary(production, products);

  const totalPcs = production.reduce((s, p) => s + p.qty, 0);
  const totalJasa = production.reduce((s, p) => s + p.totalJasa, 0);
  const totalNilai = production.reduce((s, p) => s + p.totalNilai, 0);

  const summarySheet: Sheet<Blob> = {
    sheet: 'Ringkasan',
    columns: [{ width: 32 }, { width: 28 }],
    data: [
      headerRow(['Laporan Kinerja elcraft aksesoris', label]),
      [cell('Periode Laporan'), cell(label)],
      [cell('Tanggal Ekspor'), cell(new Date().toLocaleString('id-ID'))],
      [cell('Karyawan Aktif'), cell(employees.filter((e) => e.accountStatus === 'active').length)],
      [cell('Total Catatan Absensi'), cell(attendance.length)],
      [cell('Total Hasil Produksi (Pcs)'), cell(totalPcs)],
      [cell('Total Biaya Jasa Karyawan (Rp)'), cell(totalJasa)],
      [cell('Total Nilai Produksi (Rp)'), cell(totalNilai)],
      [cell('Tugas Selesai / Total'), cell(`${tasks.filter((t) => t.status === 'selesai').length} / ${tasks.length}`)],
    ],
  };

  const employeeStatsRows: Row[] = employees
    .filter((e) => e.accountStatus === 'active')
    .map((emp) => {
      const empAtt = attendance.filter((a) => a.employeeId === emp.id);
      const presentDays = new Set(empAtt.filter((a) => a.type === 'masuk').map((a) => a.date)).size;
      const empProd = production.filter((p) => p.employeeId === emp.id);
      const pcs = empProd.reduce((s, p) => s + p.qty, 0);
      const jasa = empProd.reduce((s, p) => s + p.totalJasa, 0);
      const nilai = empProd.reduce((s, p) => s + p.totalNilai, 0);
      const empTasks = tasks.filter((t) => t.assigneeId === emp.id);
      const doneTasks = empTasks.filter((t) => t.status === 'selesai').length;
      return [
        cell(emp.name),
        cell(emp.department),
        cell(presentDays),
        cell(pcs),
        cell(jasa),
        cell(nilai),
        cell(`${doneTasks}/${empTasks.length}`),
      ];
    });

  const employeesSheet: Sheet<Blob> = {
    sheet: 'Kinerja Karyawan',
    columns: [
      { width: 24 },
      { width: 18 },
      { width: 14 },
      { width: 14 },
      { width: 18 },
      { width: 20 },
      { width: 16 },
    ],
    data: [
      headerRow(['Nama Karyawan', 'Peran/Divisi', 'Hari Hadir', 'Total Pcs', 'Total Jasa (Rp)', 'Nilai Produksi (Rp)', 'Tugas Selesai']),
      ...employeeStatsRows,
    ],
  };

  const attendanceSheet: Sheet<Blob> = {
    sheet: 'Absensi',
    columns: [
      { width: 14 },
      { width: 12 },
      { width: 24 },
      { width: 12 },
      { width: 28 },
      { width: 22 },
    ],
    data: [
      headerRow(['Tanggal', 'Waktu', 'Karyawan', 'Jenis', 'Metode Foto', 'Status']),
      ...attendance.map((a) => [
        cell(a.date),
        cell(new Date(a.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })),
        cell(a.employeeName),
        cell(a.type === 'masuk' ? 'Masuk' : 'Pulang'),
        cell('Kamera Langsung (Real-Time)'),
        cell(a.source === 'offline-sync' ? 'Sinkron Offline' : 'Terverifikasi Live'),
      ]),
    ],
  };

  const productionSheet: Sheet<Blob> = {
    sheet: 'Hasil Produksi',
    columns: [
      { width: 14 },
      { width: 22 },
      { width: 28 },
      { width: 14 },
      { width: 12 },
      { width: 15 },
      { width: 17 },
      { width: 17 },
      { width: 20 },
    ],
    data: [
      headerRow([
        'Tanggal',
        'Karyawan',
        'Produk',
        'Kategori',
        'Jumlah Pcs',
        'Jasa / Pcs',
        'Total Jasa (Rp)',
        'Nilai Jual / Pcs',
        'Total Nilai (Rp)',
      ]),
      ...production.map((p) => [
        cell(p.date),
        cell(p.employeeName),
        cell(p.productName),
        cell(p.category),
        cell(p.qty),
        cell(p.jasaPerPcs),
        cell(p.totalJasa),
        cell(p.nilaiJualPerPcs),
        cell(p.totalNilai),
      ]),
    ],
  };

  const tasksSheet: Sheet<Blob> = {
    sheet: 'Tugas Karyawan',
    columns: [{ width: 32 }, { width: 22 }, { width: 14 }, { width: 12 }, { width: 14 }, { width: 36 }],
    data: [
      headerRow(['Judul Tugas', 'Karyawan', 'Tenggat', 'Prioritas', 'Status', 'Tautan Bukti']),
      ...tasks.map((t) => [
        cell(t.title),
        cell(t.assigneeName),
        cell(t.deadline),
        cell(t.priority),
        cell(
          t.status === 'selesai'
            ? 'Selesai'
            : t.accStatus === 'pending'
            ? 'Menunggu ACC'
            : t.status === 'proses'
            ? 'Proses'
            : 'Terlambat'
        ),
        cell(
          t.proofLink ||
            (t.proofPhotoUrl
              ? 'Terlampir Foto Bukti'
              : t.accStatus === 'approved'
              ? `Di-ACC (${t.accReviewedBy || 'Admin'})`
              : '-')
        ),
      ]),
    ],
  };

  const beadsSheet: Sheet<Blob> = {
    sheet: 'Pemakaian Manik',
    columns: [{ width: 28 }, { width: 12 }, { width: 16 }, { width: 18 }, { width: 20 }, { width: 22 }],
    data: [
      headerRow(['Jenis Manik', 'Satuan', 'Terpakai', 'Biaya Terpakai (Rp)', 'Saran Kulakan (+20%)', 'Estimasi Biaya (Rp)']),
      ...beadSummary.map((b) => [
        cell(b.beadName),
        cell(b.unit),
        cell(b.totalQtyUsed),
        cell(b.totalCost),
        cell(b.recommendedPurchaseQty),
        cell(b.estimatedPurchaseCost),
      ]),
    ],
  };

  await writeXlsxFile(
    [summarySheet, employeesSheet, attendanceSheet, productionSheet, tasksSheet, beadsSheet],
    { fontFamily: 'Calibri', fontSize: 10 }
  ).toFile(`Laporan_Bros_Kinerja_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// 5. MONTHLY PER-EMPLOYEE EXCEL EXPORT (1 SHEET PER MONTH)
const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function formatMonthSheetTitle(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-');
  const monthIdx = Number(m) - 1;
  if (monthIdx >= 0 && monthIdx < 12) {
    return safeSheetName(`${MONTH_NAMES_ID[monthIdx]} ${y}`);
  }
  return safeSheetName(yyyyMm);
}

export async function exportMonthlyEmployeePerformanceExcel(
  production: ProductionRecord[]
): Promise<void> {
  const byMonth = new Map<string, ProductionRecord[]>();
  for (const rec of production) {
    const monthKey = rec.date.slice(0, 7) || new Date().toISOString().slice(0, 7);
    const arr = byMonth.get(monthKey);
    if (arr) {
      arr.push(rec);
    } else {
      byMonth.set(monthKey, [rec]);
    }
  }

  const sortedMonths = Array.from(byMonth.keys()).sort();
  if (sortedMonths.length === 0) {
    sortedMonths.push(new Date().toISOString().slice(0, 7));
  }

  const sheets: Sheet<Blob>[] = sortedMonths.map((monthKey) => {
    const records = [...(byMonth.get(monthKey) || [])].sort((a, b) => {
      const nameCmp = a.employeeName.localeCompare(b.employeeName, 'id');
      if (nameCmp !== 0) return nameCmp;
      return a.date.localeCompare(b.date);
    });

    const dataRows: Row[] = [
      headerRow([
        'Karyawan',
        'Tanggal',
        'Produk / Model',
        'Kategori',
        'Jumlah (Pcs)',
        'Harga per Pcs (Rp)',
        'Total Nilai (Rp)',
        'Jasa per Pcs (Rp)',
        'Total Jasa (Rp)',
      ]),
    ];

    for (const r of records) {
      dataRows.push([
        cell(r.employeeName),
        cell(r.date),
        cell(r.productName),
        cell(r.category),
        cell(r.qty),
        cell(r.nilaiJualPerPcs),
        cell(r.totalNilai),
        cell(r.jasaPerPcs),
        cell(r.totalJasa),
      ]);
    }

    const sumPcs = records.reduce((s, r) => s + r.qty, 0);
    const sumNilai = records.reduce((s, r) => s + r.totalNilai, 0);
    const sumJasa = records.reduce((s, r) => s + r.totalJasa, 0);

    dataRows.push([
      cell('TOTAL BULANAN', { fontWeight: 'bold' }),
      cell(''),
      cell(''),
      cell(''),
      cell(sumPcs, { fontWeight: 'bold' }),
      cell(''),
      cell(sumNilai, { fontWeight: 'bold' }),
      cell(''),
      cell(sumJasa, { fontWeight: 'bold' }),
    ]);

    return {
      sheet: formatMonthSheetTitle(monthKey),
      columns: [
        { width: 22 },
        { width: 13 },
        { width: 28 },
        { width: 13 },
        { width: 14 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
      ],
      data: dataRows,
    };
  });

  await writeXlsxFile(sheets, { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Rekap_Bulanan_Per_Karyawan_Bros_Kinerja_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

// 6. FULL PERIOD-FILTERED PDF REPORT
export async function exportFullReportPdf(params: {
  period: PeriodFilter;
  employees: Employee[];
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
}): Promise<void> {
  const { period, employees, attendance, production, tasks } = params;
  const { label } = getDateRangeForFilter(period);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(92, 68, 56);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(242, 207, 210);
  doc.setFontSize(17);
  doc.text('ELCRAFT KARYAWAN — ELCRAFT AKSESORIS', 14, 14);
  doc.setTextColor(251, 248, 245);
  doc.setFontSize(10);
  doc.text(`Laporan Kinerja, Absensi, Produksi & Tugas | Periode: ${label}`, 14, 21);
  doc.setTextColor(220, 208, 200);
  doc.setFontSize(8.5);
  doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')}`, 14, 27);

  const totalPcs = production.reduce((s, p) => s + p.qty, 0);
  const totalJasa = production.reduce((s, p) => s + p.totalJasa, 0);
  const totalNilai = production.reduce((s, p) => s + p.totalNilai, 0);

  autoTable(doc, {
    startY: 38,
    head: [['Ringkasan KPI Periode Ini', 'Nilai']],
    body: [
      ['Total Hasil Produksi', `${totalPcs.toLocaleString('id-ID')} pcs`],
      ['Total Biaya Jasa Karyawan', formatRupiah(totalJasa)],
      ['Total Nilai Produksi', formatRupiah(totalNilai)],
      ['Total Catatan Absensi', `${attendance.length} log`],
      ['Tugas Selesai / Total', `${tasks.filter((t) => t.status === 'selesai').length} / ${tasks.length}`],
    ],
    theme: 'grid',
    headStyles: { fillColor: [92, 68, 56], textColor: [245, 163, 196] },
    styles: { fontSize: 9 },
  });

  const empBody = employees
    .filter((e) => e.accountStatus === 'active')
    .map((emp) => {
      const days = new Set(
        attendance.filter((a) => a.employeeId === emp.id && a.type === 'masuk').map((a) => a.date)
      ).size;
      const empProd = production.filter((p) => p.employeeId === emp.id);
      const pcs = empProd.reduce((s, p) => s + p.qty, 0);
      const jasa = empProd.reduce((s, p) => s + p.totalJasa, 0);
      const nilai = empProd.reduce((s, p) => s + p.totalNilai, 0);
      const tDone = tasks.filter((t) => t.assigneeId === emp.id && t.status === 'selesai').length;
      const tTotal = tasks.filter((t) => t.assigneeId === emp.id).length;
      return [emp.name, emp.department, `${days} hr`, `${pcs} pcs`, formatRupiah(jasa), formatRupiah(nilai), `${tDone}/${tTotal}`];
    });

  autoTable(doc, {
    startY: (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY
      ? (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8
      : 90,
    head: [['Karyawan', 'Divisi', 'Hadir', 'Produksi', 'Total Jasa', 'Nilai Produksi', 'Tugas']],
    body: empBody,
    theme: 'striped',
    headStyles: { fillColor: [92, 68, 56], textColor: [245, 163, 196] },
    styles: { fontSize: 8.5 },
  });

  const prodBody = production.slice(0, 60).map((p) => [
    p.date,
    p.employeeName,
    p.productName,
    p.category,
    String(p.qty),
    formatRupiah(p.totalJasa),
    formatRupiah(p.totalNilai),
  ]);

  if (prodBody.length > 0) {
    doc.addPage();
    doc.setTextColor(24, 27, 34);
    doc.setFontSize(12);
    doc.text('Detail Hasil Produksi (Maks. 60 Baris Teratas)', 14, 16);
    autoTable(doc, {
      startY: 22,
      head: [['Tanggal', 'Karyawan', 'Produk', 'Kategori', 'Pcs', 'Total Jasa', 'Total Nilai']],
      body: prodBody,
      theme: 'striped',
      headStyles: { fillColor: [92, 68, 56], textColor: [245, 163, 196] },
      styles: { fontSize: 8 },
    });
  }

  const attBody = attendance.slice(0, 40).map((a) => [
    a.date,
    new Date(a.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    a.employeeName,
    a.type === 'masuk' ? 'Masuk' : 'Pulang',
    'Kamera Langsung (Real-Time)',
    a.source === 'offline-sync' ? 'Sinkron Offline' : 'Live',
  ]);

  if (attBody.length > 0) {
    doc.addPage();
    doc.setTextColor(24, 27, 34);
    doc.setFontSize(12);
    doc.text('Rekap Absensi Real-Time (Maks. 40 Log Teratas)', 14, 16);
    autoTable(doc, {
      startY: 22,
      head: [['Tanggal', 'Jam', 'Karyawan', 'Jenis', 'Metode Foto', 'Status']],
      body: attBody,
      theme: 'striped',
      headStyles: { fillColor: [92, 68, 56], textColor: [245, 163, 196] },
      styles: { fontSize: 8 },
    });
  }

  doc.save(`Laporan_Bros_Kinerja_${new Date().toISOString().slice(0, 10)}.pdf`);
}

// 7. EXTRACT & CHUNK DOCUMENT FOR AI PRODUCTION IMPORT (EXCEL, CSV, DIGITAL PDF, SCANNED PDF / IMAGE)
export interface ExtractedAiChunk {
  label: string;
  textChunk?: string;
  imageBase64?: string;
}

export async function extractDocumentChunksForAi(file: File): Promise<ExtractedAiChunk[]> {
  const lower = file.name.toLowerCase();

  // Image files (scanned photo of production sheet)
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp')) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1600;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Gagal memproses gambar.'));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => reject(new Error('File gambar tidak valid.'));
        img.src = String(reader.result);
      };
      reader.onerror = () => reject(new Error('Gagal membaca gambar.'));
      reader.readAsDataURL(file);
    });
    return [{ label: file.name, imageBase64: dataUrl }];
  }

  // PDF files (handles both selectable text PDFs and scanned PDFs by rasterizing pages!)
  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const chunks: ExtractedAiChunk[] = [];
    const maxPages = Math.min(pdfDoc.numPages, 12);

    for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const extractedText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (extractedText.length >= 60) {
        chunks.push({
          label: `Halaman ${pageNum} (Teks PDF)`,
          textChunk: extractedText.slice(0, 22000),
        });
      } else {
        // Scanned / image PDF fallback: render page to JPEG for AI Vision OCR
        const viewport = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          const pageImg = canvas.toDataURL('image/jpeg', 0.82);
          chunks.push({
            label: `Halaman ${pageNum} (Scan PDF / OCR AI)`,
            imageBase64: pageImg,
          });
        }
      }
    }
    return chunks;
  }

  // Excel / CSV files: chunk rows into batches of 45 rows so large files never hit token limits
  const rows = await readSpreadsheetRows(file);
  if (rows.length === 0) return [];

  const headerLine = rows[0].join(' | ');
  const bodyRows = rows.slice(1);
  const chunkSize = 45;
  const chunks: ExtractedAiChunk[] = [];

  for (let start = 0; start < bodyRows.length; start += chunkSize) {
    const slice = bodyRows.slice(start, start + chunkSize);
    const lines = slice.map((r, idx) => `${start + idx + 1}. ${r.join(' | ')}`);
    chunks.push({
      label: `Baris ${start + 1}–${start + slice.length}`,
      textChunk: `HEADER: ${headerLine}\n${lines.join('\n')}`,
    });
  }

  if (chunks.length === 0) {
    chunks.push({
      label: 'Dokumen Utama',
      textChunk: headerLine,
    });
  }

  return chunks;
}

// 8. DIRECT PRODUCTION SPREADSHEET TEMPLATE & IMPORT (Karyawan, Bros/Varian, Qty, Jasa, Nilai Produk)
export interface ParsedProductionImportRow {
  rowId: string;
  date: string;
  employeeName: string;
  department: string;
  productName: string;
  category: ProductCategory;
  qty: number;
  jasaPerPcs: number | null;
  totalJasa: number | null;
  nilaiJualPerPcs: number | null;
  totalNilai: number | null;
  notes: string;
}

function parseRupiahOrNumber(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const digits = cleaned.replace(/[^\d]/g, '');
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) ? num : null;
}

function normalizeImportDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

export async function downloadProductionTemplateExcel(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const data: Row[] = [
    headerRow([
      'Tanggal (YYYY-MM-DD)',
      'Nama Karyawan',
      'Kelompok / Tim (Opsional)',
      'Nama Bros / Produk & Varian',
      'Kategori (Bros/Cincin/Gelang/Kalung/Lainnya)',
      'Jumlah (Pcs)',
      'Harga Jasa Per Pcs (Rp)',
      'Total Harga Jasa (Rp)',
      'Nilai Jual Per Pcs (Rp)',
      'Total Nilai Produksi (Rp)',
      'Catatan (Opsional)',
    ]),
    [
      cell(today),
      cell('Anis Rahmawati'),
      cell('Bros (Sarangan & Lem)'),
      cell('Bros Juntai Varian Janggan'),
      cell('Bros'),
      cell(5),
      cell(2000),
      cell(10000),
      cell(40000),
      cell(200000),
      cell('Batch pagi siap kemas'),
    ],
    [
      cell(today),
      cell('Budi Pratama'),
      cell('Gelang'),
      cell('Gelang Kristal Ocean Blue'),
      cell('Gelang'),
      cell(8),
      cell(3000),
      cell(24000),
      cell(55000),
      cell(440000),
      cell(''),
    ],
  ];

  const sheet: Sheet<Blob> = {
    sheet: 'Impor Produksi',
    data,
    columns: [
      { width: 20 },
      { width: 24 },
      { width: 22 },
      { width: 30 },
      { width: 22 },
      { width: 14 },
      { width: 20 },
      { width: 20 },
      { width: 20 },
      { width: 22 },
      { width: 26 },
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 11 }).toFile(
    'Template_Impor_Produksi_Bros_Accessories.xlsx'
  );
}

export async function parseProductionSpreadsheet(
  file: File
): Promise<ParsedProductionImportRow[]> {
  const rows = await readSpreadsheetRows(file);
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => h.toLowerCase());
  const idxDate = header.findIndex((h) => h.includes('tanggal') || h.includes('tgl') || h.includes('date'));
  const idxEmp = header.findIndex((h) => h.includes('karyawan') || h.includes('pekerja') || h === 'nama');
  const idxDept = header.findIndex((h) => h.includes('kelompok') || h.includes('tim') || h.includes('grup'));
  const idxProd = header.findIndex(
    (h) => h.includes('bros') || h.includes('produk') || h.includes('varian') || h.includes('model') || h.includes('item')
  );
  const idxCat = header.findIndex((h) => h.includes('kategori') || h.includes('jenis'));
  const idxQty = header.findIndex((h) => h.includes('jumlah') || h.includes('qty') || h === 'pcs');
  const idxJasaPcs = header.findIndex((h) => h.includes('jasa') && (h.includes('pcs') || h.includes('satuan')));
  const idxTotalJasa = header.findIndex((h) => h.includes('total') && h.includes('jasa')) !== -1
    ? header.findIndex((h) => h.includes('total') && h.includes('jasa'))
    : header.findIndex((h) => h.includes('jasa') && !h.includes('pcs'));
  const idxNilaiPcs = header.findIndex(
    (h) => (h.includes('nilai') || h.includes('jual') || h.includes('harga produk')) && (h.includes('pcs') || h.includes('satuan'))
  );
  const idxTotalNilai = header.findIndex(
    (h) => h.includes('total') && (h.includes('nilai') || h.includes('produksi') || h.includes('jual'))
  ) !== -1
    ? header.findIndex((h) => h.includes('total') && (h.includes('nilai') || h.includes('produksi') || h.includes('jual')))
    : header.findIndex((h) => (h.includes('nilai') || h.includes('jual') || h.includes('harga')) && !h.includes('jasa') && !h.includes('pcs'));
  const idxNotes = header.findIndex((h) => h.includes('catatan') || h.includes('ket'));

  const result: ParsedProductionImportRow[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const employeeName = (idxEmp >= 0 ? r[idxEmp] : r[1] || '').trim();
    const productName = (idxProd >= 0 ? r[idxProd] : r[3] || r[2] || '').trim();
    const qtyRaw = parseRupiahOrNumber(idxQty >= 0 ? r[idxQty] || '' : r[5] || r[4] || '');
    const qty = qtyRaw && qtyRaw > 0 ? qtyRaw : 0;

    if (!employeeName || !productName || qty <= 0) continue;

    const jasaPerPcs = idxJasaPcs >= 0 ? parseRupiahOrNumber(r[idxJasaPcs] || '') : null;
    const totalJasa = idxTotalJasa >= 0 ? parseRupiahOrNumber(r[idxTotalJasa] || '') : null;
    const nilaiJualPerPcs = idxNilaiPcs >= 0 ? parseRupiahOrNumber(r[idxNilaiPcs] || '') : null;
    const totalNilai = idxTotalNilai >= 0 ? parseRupiahOrNumber(r[idxTotalNilai] || '') : null;

    const categorySource =
      (idxCat >= 0 ? r[idxCat] : '') || productName;

    result.push({
      rowId: `xl-row-${Date.now()}-${i}`,
      date: normalizeImportDate(idxDate >= 0 ? r[idxDate] || '' : r[0] || ''),
      employeeName,
      department: (idxDept >= 0 ? r[idxDept] || '' : '').trim(),
      productName,
      category: normalizeCategory(categorySource),
      qty,
      jasaPerPcs,
      totalJasa,
      nilaiJualPerPcs,
      totalNilai,
      notes: (idxNotes >= 0 ? r[idxNotes] || '' : '').trim(),
    });
  }

  return result;
}

// 9. FOCUSED EXCEL EXPORTS (Absensi, Hasil Produksi, Rekap Kinerja & Per Karyawan)
function toFileSlug(raw?: string): string {
  if (!raw?.trim()) return 'Bros_Kinerja';
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'Bros_Kinerja'
  );
}

export async function exportAttendanceExcel(
  attendance: AttendanceRecord[],
  subjectName?: string
): Promise<void> {
  const sheet: Sheet<Blob> = {
    sheet: 'Riwayat Absensi',
    columns: [
      { width: 13 },
      { width: 10 },
      { width: 24 },
      { width: 12 },
      { width: 28 },
      { width: 22 },
    ],
    data: [
      headerRow([
        'Tanggal',
        'Waktu',
        'Karyawan',
        'Jenis',
        'Metode Foto',
        'Status',
      ]),
      ...attendance.map((a) => [
        cell(a.date),
        cell(
          new Date(a.timestamp).toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
          })
        ),
        cell(a.employeeName),
        cell(a.type === 'masuk' ? 'Masuk' : 'Pulang'),
        cell('Kamera Langsung (Real-Time)'),
        cell(a.source === 'offline-sync' ? 'Sinkron Offline' : 'Terverifikasi Live'),
      ]),
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Absensi_${toFileSlug(subjectName)}_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportProductionExcel(
  production: ProductionRecord[],
  subjectName?: string
): Promise<void> {
  const totalQty = production.reduce((s, p) => s + p.qty, 0);
  const totalJasa = production.reduce((s, p) => s + p.totalJasa, 0);
  const totalHpp = production.reduce((s, p) => s + (p.totalBiayaBahan || 0), 0);
  const totalNilai = production.reduce((s, p) => s + p.totalNilai, 0);
  const totalLabaKotor = totalNilai - totalHpp - totalJasa;

  const sheet: Sheet<Blob> = {
    sheet: 'Hasil Produksi',
    columns: [
      { width: 13 },
      { width: 24 },
      { width: 30 },
      { width: 13 },
      { width: 12 },
      { width: 16 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
      { width: 20 },
      { width: 20 },
      { width: 28 },
    ],
    data: [
      headerRow([
        'Tanggal',
        'Karyawan',
        'Produk / Varian',
        'Kategori',
        'Jumlah (Pcs)',
        'Jasa / Pcs (Rp)',
        'Total Jasa (Rp)',
        'HPP Bahan (Rp)',
        'Nilai Jual / Pcs (Rp)',
        'Total Nilai Produksi (Rp)',
        'Est. Laba Kotor (Rp)',
        'Catatan',
      ]),
      ...production.map((p) => {
        const hpp = p.totalBiayaBahan || 0;
        const laba = p.totalNilai - hpp - p.totalJasa;
        return [
          cell(p.date),
          cell(p.employeeName),
          cell(p.productName),
          cell(p.category),
          cell(p.qty),
          cell(p.jasaPerPcs),
          cell(p.totalJasa),
          cell(hpp),
          cell(p.nilaiJualPerPcs),
          cell(p.totalNilai),
          cell(laba),
          cell(p.notes || ''),
        ];
      }),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(''),
        cell(totalQty, { fontWeight: 'bold' }),
        cell(''),
        cell(totalJasa, { fontWeight: 'bold' }),
        cell(totalHpp, { fontWeight: 'bold' }),
        cell(''),
        cell(totalNilai, { fontWeight: 'bold' }),
        cell(totalLabaKotor, { fontWeight: 'bold' }),
        cell(''),
      ],
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Hasil_Produksi_${toFileSlug(subjectName)}_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportProcurementExcel(records: ProcurementRecord[]): Promise<void> {
  const grandTotal = records.reduce((s, r) => s + r.totalPrice, 0);
  const channelLabel = (ch: ProcurementRecord['channel']) =>
    ch === 'whatsapp' ? 'WhatsApp' : ch === 'online' ? 'Online' : 'Toko Langsung';
  const statusLabel = (r: ProcurementRecord) => {
    const st = r.status || 'approved';
    if (st === 'pending') return 'Menunggu ACC';
    if (st === 'rejected') return 'Ditolak';
    const ds =
      r.deliveryStatus === 'in_transit' || r.deliveryStatus === 'received'
        ? r.deliveryStatus
        : r.recordedToStock
        ? 'received'
        : 'in_transit';
    return ds === 'in_transit' ? 'Dalam Pengiriman' : 'Diterima (Stok Gudang)';
  };

  const sheet: Sheet<Blob> = {
    sheet: 'Riwayat Kulakan',
    columns: [
      { width: 13 },
      { width: 14 },
      { width: 22 },
      { width: 28 },
      { width: 10 },
      { width: 12 },
      { width: 10 },
      { width: 16 },
      { width: 18 },
      { width: 14 },
      { width: 24 },
      { width: 16 },
      { width: 28 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
    ],
    data: [
      headerRow([
        'Tanggal',
        'Estimasi Tiba',
        'Status',
        'Produk / Bahan',
        'Jumlah',
        'Qty Diterima',
        'Satuan',
        'Harga Satuan (Rp)',
        'Total (Rp)',
        'Jalur',
        'Toko / Supplier',
        'No. WhatsApp',
        'Catatan',
        'Dicatat / Diajukan',
        'Di-ACC Oleh',
        'Diterima Oleh',
        'Tgl Diterima',
      ]),
      ...records.map((r) => [
        cell(r.date),
        cell(r.estimatedArrival || ''),
        cell(statusLabel(r)),
        cell(r.itemName),
        cell(r.qty),
        cell(typeof r.receivedQty === 'number' ? r.receivedQty : ''),
        cell(r.unit),
        cell(r.unitPrice),
        cell(r.totalPrice),
        cell(channelLabel(r.channel)),
        cell(r.storeName),
        cell(r.storeWhatsapp || ''),
        cell(r.receiveNote ? `${r.notes ? `${r.notes} | ` : ''}Terima: ${r.receiveNote}` : r.notes || ''),
        cell(r.requestedBy || r.recordedBy || ''),
        cell(r.reviewedBy || ''),
        cell(r.receivedBy || ''),
        cell(r.receivedAt ? r.receivedAt.slice(0, 10) : ''),
      ]),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(`${records.length} transaksi`, { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(grandTotal, { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
      ],
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Riwayat_Kulakan_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export interface ParsedMaterialImportRow {
  name: string;
  variant?: string;
  photoDataUrl?: string;
  photoUrl?: string;
  purchaseUnit?: string;
  purchasePrice?: number;
  unitPrice?: number;
  unit: string;
  pricePerPcs?: number;
  barcode?: string;
  quantity?: number;
  minStock?: number;
  supplierName?: string;
  supplierChannel?: ProcurementChannel;
  supplierWhatsapp?: string;
  supplierAddress?: string;
  supplierNotes?: string;
  notes?: string;
}

export async function downloadMaterialTemplateExcel(): Promise<void> {
  const data: Row[] = [
    headerRow([
      'Gambar',
      'Nama',
      'Variasi',
      'Satuan Kulaan',
      'Harga Kulaan',
      'Harga Satuan',
      'Satuan',
      'Harga /pcs',
      'Kuantitas',
      'Kuantitas Minimum',
    ]),
    [
      cell(''),
      cell('Mutiara Sintetis'),
      cell('8mm Putih'),
      cell('bungkus (100 pcs)'),
      cell(15000),
      cell(15000),
      cell('bungkus'),
      cell(150),
      cell(10),
      cell(3),
    ],
    [
      cell(''),
      cell('Peniti Bros'),
      cell('2.5cm Silver'),
      cell('gross (144 pcs)'),
      cell(18000),
      cell(18000),
      cell('gross'),
      cell(125),
      cell(5),
      cell(2),
    ],
  ];

  const sheet: Sheet<Blob> = {
    sheet: 'Template Stok Bahan',
    data,
    columns: [
      { width: 22 },
      { width: 28 },
      { width: 20 },
      { width: 22 },
      { width: 16 },
      { width: 16 },
      { width: 14 },
      { width: 15 },
      { width: 14 },
      { width: 19 },
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 11 }).toFile(
    'Template_Stok_Bahan_Elcraft.xlsx'
  );
}

function parseIndoNumeric(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : undefined;
  }
  const cleaned = String(raw)
    .trim()
    .replace(/rp\.?/gi, '')
    .replace(/\s+/g, '')
    .replace(/[^\d.,]/g, '');
  if (!cleaned) return undefined;

  let normalized = cleaned;
  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  if (hasDot && hasComma) {
    normalized =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else if (hasDot) {
    normalized = /^\d{1,3}(\.\d{3})+$/.test(cleaned) ? cleaned.replace(/\./g, '') : cleaned;
  } else if (hasComma) {
    normalized = /^\d{1,3}(,\d{3})+$/.test(cleaned)
      ? cleaned.replace(/,/g, '')
      : cleaned.replace(',', '.');
  }
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : undefined;
}

function resolveZipPath(baseDir: string, target: string): string {
  const clean = target.replace(/^\/+/, '');
  if (target.startsWith('/')) return clean;
  const parts = `${baseDir}/${clean}`.split('/').filter(Boolean);
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function guessImageMime(pathStr: string): string | null {
  const lower = pathStr.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return null;
}

function parseRelsMap(xml: string, baseDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const rels = doc.getElementsByTagName('Relationship');
  for (let i = 0; i < rels.length; i += 1) {
    const id = rels[i].getAttribute('Id');
    const target = rels[i].getAttribute('Target');
    if (id && target) {
      map.set(id, resolveZipPath(baseDir, target));
    }
  }
  return map;
}

async function extractXlsxImagesByRow(file: File): Promise<{
  byRow: Map<number, string>;
  byDispImgId: Map<string, string>;
}> {
  const byRow = new Map<number, string>();
  const byDispImgId = new Map<string, string>();
  if (file.size > 25 * 1024 * 1024 || typeof DOMParser === 'undefined') {
    return { byRow, byDispImgId };
  }

  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const entries = unzipSync(buf, {
      filter: (info) => info.originalSize <= 8 * 1024 * 1024,
    });

    const compressedCache = new Map<string, string>();
    const encodeMedia = async (mediaPath: string): Promise<string | null> => {
      if (compressedCache.has(mediaPath)) return compressedCache.get(mediaPath) || null;
      if (compressedCache.size >= 200) return null;
      const mime = guessImageMime(mediaPath);
      const bytes = entries[mediaPath];
      if (!mime || !bytes || bytes.byteLength === 0) return null;
      try {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: mime });
        const dataUrl = await compressImageFileToDataUrl(blob, 360, 0.72);
        compressedCache.set(mediaPath, dataUrl);
        return dataUrl;
      } catch {
        return null;
      }
    };

    // Determine first worksheet path
    let sheetPath = 'xl/worksheets/sheet1.xml';
    if (entries['xl/workbook.xml'] && entries['xl/_rels/workbook.xml.rels']) {
      const wbRels = parseRelsMap(strFromU8(entries['xl/_rels/workbook.xml.rels']), 'xl');
      const wbDoc = new DOMParser().parseFromString(
        strFromU8(entries['xl/workbook.xml']),
        'application/xml'
      );
      const firstSheet = wbDoc.getElementsByTagName('sheet')[0];
      const rid =
        firstSheet?.getAttribute('r:id') ||
        firstSheet?.getAttributeNS(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'id'
        );
      if (rid && wbRels.has(rid)) {
        sheetPath = wbRels.get(rid)!;
      }
    }

    const sheetDir = sheetPath.split('/').slice(0, -1).join('/');
    const sheetFile = sheetPath.split('/').pop() || 'sheet1.xml';
    const sheetRelsPath = `${sheetDir}/_rels/${sheetFile}.rels`;

    // 1) Classic floating images ("Place over Cells") via drawings
    if (entries[sheetRelsPath]) {
      const sheetRels = parseRelsMap(strFromU8(entries[sheetRelsPath]), sheetDir);
      for (const target of sheetRels.values()) {
        if (!/drawings\/drawing[^/]*\.xml$/i.test(target) || !entries[target]) continue;
        const drawDir = target.split('/').slice(0, -1).join('/');
        const drawFile = target.split('/').pop()!;
        const drawRelsPath = `${drawDir}/_rels/${drawFile}.rels`;
        if (!entries[drawRelsPath]) continue;
        const drawRels = parseRelsMap(strFromU8(entries[drawRelsPath]), drawDir);
        const drawDoc = new DOMParser().parseFromString(strFromU8(entries[target]), 'application/xml');
        const anchors = [
          ...Array.from(drawDoc.getElementsByTagName('xdr:twoCellAnchor')),
          ...Array.from(drawDoc.getElementsByTagName('xdr:oneCellAnchor')),
          ...Array.from(drawDoc.getElementsByTagName('twoCellAnchor')),
          ...Array.from(drawDoc.getElementsByTagName('oneCellAnchor')),
        ];
        const seenAnchors = new Set<Element>();
        for (const anchor of anchors) {
          if (seenAnchors.has(anchor)) continue;
          seenAnchors.add(anchor);
          const fromEl =
            anchor.getElementsByTagName('xdr:from')[0] || anchor.getElementsByTagName('from')[0];
          const rowEl =
            fromEl?.getElementsByTagName('xdr:row')[0] || fromEl?.getElementsByTagName('row')[0];
          const blipEl =
            anchor.getElementsByTagName('a:blip')[0] || anchor.getElementsByTagName('blip')[0];
          const rowIdx = rowEl ? Number(rowEl.textContent?.trim()) : NaN;
          const embedId =
            blipEl?.getAttribute('r:embed') ||
            blipEl?.getAttributeNS(
              'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
              'embed'
            );
          if (!Number.isInteger(rowIdx) || rowIdx < 0 || !embedId || byRow.has(rowIdx)) continue;
          const mediaPath = drawRels.get(embedId);
          if (!mediaPath) continue;
          const dataUrl = await encodeMedia(mediaPath);
          if (dataUrl) byRow.set(rowIdx, dataUrl);
        }
      }
    }

    // 2) Excel 365 / Google Sheets "Place in Cell" images via richData + metadata
    if (
      entries[sheetPath] &&
      entries['xl/metadata.xml'] &&
      entries['xl/richData/rdRichValue.xml'] &&
      entries['xl/richData/richValueRel.xml'] &&
      entries['xl/richData/_rels/richValueRel.xml.rels']
    ) {
      const rvRels = parseRelsMap(
        strFromU8(entries['xl/richData/_rels/richValueRel.xml.rels']),
        'xl/richData'
      );
      const rvRelDoc = new DOMParser().parseFromString(
        strFromU8(entries['xl/richData/richValueRel.xml']),
        'application/xml'
      );
      const relMediaByIdx: string[] = [];
      for (const rel of Array.from(rvRelDoc.getElementsByTagName('rel'))) {
        const rid =
          rel.getAttribute('r:id') ||
          rel.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'id'
          );
        relMediaByIdx.push(rid ? rvRels.get(rid) || '' : '');
      }

      const rvDoc = new DOMParser().parseFromString(
        strFromU8(entries['xl/richData/rdRichValue.xml']),
        'application/xml'
      );
      const rvToRelIdx: number[] = [];
      for (const rv of Array.from(rvDoc.getElementsByTagName('rv'))) {
        const firstV = rv.getElementsByTagName('v')[0]?.textContent?.trim();
        rvToRelIdx.push(firstV !== undefined ? Number(firstV) : -1);
      }

      const metaDoc = new DOMParser().parseFromString(
        strFromU8(entries['xl/metadata.xml']),
        'application/xml'
      );
      const vmToRvIdx: number[] = [];
      const valMeta = metaDoc.getElementsByTagName('valueMetadata')[0];
      if (valMeta) {
        for (const bk of Array.from(valMeta.getElementsByTagName('bk'))) {
          const rc = bk.getElementsByTagName('rc')[0];
          const v = rc?.getAttribute('v');
          vmToRvIdx.push(v !== null && v !== undefined ? Number(v) : -1);
        }
      }

      const sheetDoc = new DOMParser().parseFromString(
        strFromU8(entries[sheetPath]),
        'application/xml'
      );
      for (const c of Array.from(sheetDoc.getElementsByTagName('c'))) {
        const vmAttr = c.getAttribute('vm');
        const refAttr = c.getAttribute('r');
        if (!vmAttr || !refAttr) continue;
        const vmNum = Number(vmAttr);
        const rowMatch = /\d+$/.exec(refAttr);
        if (!Number.isInteger(vmNum) || vmNum < 1 || !rowMatch) continue;
        const rowIdx = Number(rowMatch[0]) - 1;
        if (byRow.has(rowIdx)) continue;
        const rvIdx = vmToRvIdx[vmNum - 1];
        const relIdx = rvIdx !== undefined && rvIdx >= 0 ? rvToRelIdx[rvIdx] : -1;
        const mediaPath = relIdx !== undefined && relIdx >= 0 ? relMediaByIdx[relIdx] : '';
        if (!mediaPath) continue;
        const dataUrl = await encodeMedia(mediaPath);
        if (dataUrl) byRow.set(rowIdx, dataUrl);
      }
    }

    // 3) WPS Office cellimages (DISPIMG)
    if (entries['xl/cellimages.xml'] && entries['xl/_rels/cellimages.xml.rels']) {
      const ciRels = parseRelsMap(strFromU8(entries['xl/_rels/cellimages.xml.rels']), 'xl');
      const ciDoc = new DOMParser().parseFromString(
        strFromU8(entries['xl/cellimages.xml']),
        'application/xml'
      );
      const cellImages = [
        ...Array.from(ciDoc.getElementsByTagName('etc:cellImage')),
        ...Array.from(ciDoc.getElementsByTagName('cellImage')),
      ];
      for (const ci of cellImages) {
        const cNvPr =
          ci.getElementsByTagName('xdr:cNvPr')[0] || ci.getElementsByTagName('cNvPr')[0];
        const blip = ci.getElementsByTagName('a:blip')[0] || ci.getElementsByTagName('blip')[0];
        const imgId = cNvPr?.getAttribute('name');
        const embedId =
          blip?.getAttribute('r:embed') ||
          blip?.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'embed'
          );
        if (!imgId || !embedId) continue;
        const mediaPath = ciRels.get(embedId);
        if (!mediaPath) continue;
        const dataUrl = await encodeMedia(mediaPath);
        if (dataUrl) byDispImgId.set(imgId, dataUrl);
      }
    }
  } catch {
    // Fallback gracefully to text-only import if archive XML is unsupported
  }

  return { byRow, byDispImgId };
}

function normalizeHttpImageUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  if (/^https?:\/\//i.test(trimmed) || /^\/api\/media\/materials\//.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export async function parseMaterialsSpreadsheet(file: File): Promise<ParsedMaterialImportRow[]> {
  const lower = file.name.toLowerCase();
  let rawMatrix: unknown[][] = [];
  let embeddedImages = {
    byRow: new Map<number, string>(),
    byDispImgId: new Map<string, string>(),
  };

  if (lower.endsWith('.xls')) {
    throw new Error(
      'Format .xls (Excel lama) belum didukung. Simpan ulang file sebagai .xlsx atau .csv lalu impor lagi.'
    );
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    rawMatrix = await readSpreadsheetRows(file);
  } else {
    const [sheets, extracted] = await Promise.all([
      readXlsxFile(file),
      extractXlsxImagesByRow(file),
    ]);
    embeddedImages = extracted;
    if (sheets.length > 0) {
      rawMatrix = sheets[0].data as unknown[][];
    }
  }

  if (rawMatrix.length < 2) return [];

  const toCellStr = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).trim();
  };

  // Find header row (first non-empty row within top 5 rows)
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(5, rawMatrix.length); i += 1) {
    if (rawMatrix[i].some((c) => toCellStr(c).length > 0)) {
      headerRowIdx = i;
      break;
    }
  }
  if (headerRowIdx < 0) return [];

  const header = rawMatrix[headerRowIdx].map((h) => toCellStr(h).toLowerCase().replace(/\s+/g, ' '));
  const idxImage = header.findIndex(
    (h) => h.includes('gambar') || h.includes('foto') || h.includes('image') || h.includes('photo')
  );
  const idxName = header.findIndex((h) => h.includes('nama') && !h.includes('toko') && !h.includes('supplier'));
  const idxVariant = header.findIndex((h) => h.includes('variasi') || h.includes('varian'));
  const idxPurchaseUnit = header.findIndex(
    (h) => h.includes('satuan') && (h.includes('kulaan') || h.includes('kulakan'))
  );
  const idxPurchasePrice = header.findIndex(
    (h) => h.includes('harga') && (h.includes('kulaan') || h.includes('kulakan'))
  );
  const idxUnitPrice = header.findIndex(
    (h) => h.includes('harga') && h.includes('satuan') && !h.includes('pcs')
  );
  const idxPricePerPcs = header.findIndex(
    (h) => (h.includes('harga') && (h.includes('pcs') || h.includes('/'))) || h === '/pcs' || h === 'harga pcs'
  );
  const idxUnit = header.findIndex(
    (h) =>
      h.includes('satuan') &&
      !h.includes('harga') &&
      !h.includes('kulaan') &&
      !h.includes('kulakan')
  );
  const idxBarcode = header.findIndex((h) => h.includes('barcode') || h.includes('kode'));
  const idxQty = header.findIndex(
    (h) =>
      ((h.includes('kuantitas') || h.includes('stok') || h.includes('qty')) &&
        !h.includes('minimum') &&
        !h.includes('min') &&
        !h.includes('status')) ||
      h.includes('jumlah')
  );
  const idxMinStock = header.findIndex(
    (h) =>
      h.includes('minimum') ||
      h.includes('min stok') ||
      h.includes('stok min') ||
      h.includes('min kuantitas') ||
      h.includes('kuantitas min') ||
      h.includes('min qty') ||
      h.includes('qty min')
  );
  const idxSupplier = header.findIndex(
    (h) => h.includes('supplier') || h.includes('pemasok') || (h.includes('toko') && !h.includes('alamat'))
  );
  const idxChannel = header.findIndex((h) => h.includes('jalur'));
  const idxWa = header.findIndex((h) => h.includes('whatsapp') || h.includes('wa'));
  const idxAddress = header.findIndex((h) => h.includes('alamat'));
  const idxSupplierNotes = header.findIndex(
    (h) => h.includes('catatan') && h.includes('supplier')
  );
  const idxNotes = header.findIndex(
    (h) => (h.includes('catatan') || h.includes('lokasi')) && !h.includes('supplier')
  );

  // Positional fallback matches the 10-column template (and stays compatible with legacy 8-column files):
  // [Gambar, Nama, Variasi, Satuan Kulaan, Harga Kulaan, Harga Satuan, Satuan, Harga /pcs, Kuantitas, Kuantitas Minimum]
  const hasExplicitHeaders = idxName >= 0 || idxVariant >= 0 || idxPurchasePrice >= 0;
  const colImage = idxImage >= 0 ? idxImage : hasExplicitHeaders ? -1 : 0;
  const colName = idxName >= 0 ? idxName : 1;
  const colVariant = idxVariant >= 0 ? idxVariant : hasExplicitHeaders ? -1 : 2;
  const colPurchaseUnit = idxPurchaseUnit >= 0 ? idxPurchaseUnit : hasExplicitHeaders ? -1 : 3;
  const colPurchasePrice = idxPurchasePrice >= 0 ? idxPurchasePrice : hasExplicitHeaders ? -1 : 4;
  const colUnitPrice = idxUnitPrice >= 0 ? idxUnitPrice : hasExplicitHeaders ? -1 : 5;
  const colUnit = idxUnit >= 0 ? idxUnit : hasExplicitHeaders ? -1 : 6;
  const colPricePerPcs = idxPricePerPcs >= 0 ? idxPricePerPcs : hasExplicitHeaders ? -1 : 7;
  const colQty = idxQty >= 0 ? idxQty : hasExplicitHeaders ? -1 : 8;
  const colMinStock = idxMinStock >= 0 ? idxMinStock : hasExplicitHeaders ? -1 : 9;

  const result: ParsedMaterialImportRow[] = [];
  for (let i = headerRowIdx + 1; i < rawMatrix.length; i += 1) {
    const r = rawMatrix[i];
    if (!r || !r.some((c) => toCellStr(c).length > 0)) continue;

    const name = toCellStr(colName >= 0 ? r[colName] : '').trim();
    if (!name || name.toUpperCase() === 'TOTAL') continue;
    const barcode = idxBarcode >= 0 ? toCellStr(r[idxBarcode]).trim() || undefined : undefined;
    if (barcode && barcode.toUpperCase() === 'TOTAL') continue;

    const rawImageCell = colImage >= 0 ? toCellStr(r[colImage]) : '';
    let photoDataUrl = embeddedImages.byRow.get(i);
    if (!photoDataUrl && rawImageCell) {
      const dispMatch = /DISPIMG\(\s*"([^"]+)"/i.exec(rawImageCell);
      if (dispMatch) {
        photoDataUrl = embeddedImages.byDispImgId.get(dispMatch[1]);
      }
    }
    const photoUrl = !photoDataUrl && rawImageCell ? normalizeHttpImageUrl(rawImageCell) : undefined;

    const variant = colVariant >= 0 ? toCellStr(r[colVariant]) || undefined : undefined;
    const purchaseUnit =
      colPurchaseUnit >= 0 ? toCellStr(r[colPurchaseUnit]) || undefined : undefined;
    const purchasePrice =
      colPurchasePrice >= 0 ? parseIndoNumeric(r[colPurchasePrice]) : undefined;
    const unitPrice = colUnitPrice >= 0 ? parseIndoNumeric(r[colUnitPrice]) : undefined;
    const unit = (colUnit >= 0 ? toCellStr(r[colUnit]) : '') || 'pcs';
    const pricePerPcs = colPricePerPcs >= 0 ? parseIndoNumeric(r[colPricePerPcs]) : undefined;
    const quantity = colQty >= 0 ? parseIndoNumeric(r[colQty]) : undefined;
    const minStock = colMinStock >= 0 ? parseIndoNumeric(r[colMinStock]) : undefined;
    const supplierName = idxSupplier >= 0 ? toCellStr(r[idxSupplier]) || undefined : undefined;
    const channelRaw = idxChannel >= 0 ? toCellStr(r[idxChannel]).toLowerCase() : '';
    const supplierChannel: ProcurementChannel | undefined = channelRaw
      ? channelRaw.includes('wa') || channelRaw.includes('whatsapp')
        ? 'whatsapp'
        : channelRaw.includes('online') || channelRaw.includes('shopee')
        ? 'online'
        : 'toko_offline'
      : undefined;

    result.push({
      name,
      ...(variant ? { variant } : {}),
      ...(photoDataUrl ? { photoDataUrl } : {}),
      ...(photoUrl ? { photoUrl } : {}),
      ...(purchaseUnit ? { purchaseUnit } : {}),
      ...(purchasePrice !== undefined ? { purchasePrice } : {}),
      ...(unitPrice !== undefined ? { unitPrice } : {}),
      unit,
      ...(pricePerPcs !== undefined ? { pricePerPcs } : {}),
      ...(barcode ? { barcode } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(minStock !== undefined ? { minStock } : {}),
      ...(supplierName ? { supplierName } : {}),
      ...(supplierChannel ? { supplierChannel } : {}),
      ...(idxWa >= 0 && toCellStr(r[idxWa]) ? { supplierWhatsapp: toCellStr(r[idxWa]) } : {}),
      ...(idxAddress >= 0 && toCellStr(r[idxAddress])
        ? { supplierAddress: toCellStr(r[idxAddress]) }
        : {}),
      ...(idxSupplierNotes >= 0 && toCellStr(r[idxSupplierNotes])
        ? { supplierNotes: toCellStr(r[idxSupplierNotes]) }
        : {}),
      ...(idxNotes >= 0 && toCellStr(r[idxNotes]) ? { notes: toCellStr(r[idxNotes]) } : {}),
    });
  }

  return result;
}

export async function exportMaterialStockExcel(items: MaterialStockItem[]): Promise<void> {
  const channelLabel = (ch: MaterialStockItem['supplierChannel']) =>
    ch === 'whatsapp' ? 'WhatsApp' : ch === 'online' ? 'Online' : 'Toko Langsung';

  const statusLabel = (item: MaterialStockItem) => {
    if (item.quantity <= 0) return 'Habis';
    if (typeof item.minStock === 'number' && item.minStock > 0 && item.quantity <= item.minStock) {
      return 'Menipis';
    }
    return 'Aman';
  };

  const formatUpdated = (iso: string) => {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso || '';
    return dt.toLocaleString('id-ID', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const sheet: Sheet<Blob> = {
    sheet: 'Stok Manik & Bahan',
    columns: [
      { width: 20 },
      { width: 28 },
      { width: 20 },
      { width: 20 },
      { width: 15 },
      { width: 15 },
      { width: 12 },
      { width: 14 },
      { width: 13 },
      { width: 13 },
      { width: 12 },
      { width: 24 },
      { width: 14 },
      { width: 16 },
      { width: 28 },
      { width: 24 },
      { width: 24 },
      { width: 18 },
    ],
    data: [
      headerRow([
        'Barcode',
        'Nama',
        'Variasi',
        'Satuan Kulaan',
        'Harga Kulaan',
        'Harga Satuan',
        'Satuan',
        'Harga /pcs',
        'Jumlah Stok',
        'Stok Minimum',
        'Status',
        'Toko Pemasok (Supplier)',
        'Jalur',
        'No. WhatsApp',
        'Alamat / Info Toko',
        'Catatan Supplier',
        'Catatan / Lokasi',
        'Terakhir Diperbarui',
      ]),
      ...items.map((item) => [
        cell(item.barcode),
        cell(item.name),
        cell(item.variant || ''),
        cell(item.purchaseUnit || ''),
        cell(typeof item.purchasePrice === 'number' ? item.purchasePrice : ''),
        cell(typeof item.unitPrice === 'number' ? item.unitPrice : ''),
        cell(item.unit),
        cell(typeof item.pricePerPcs === 'number' ? item.pricePerPcs : ''),
        cell(item.quantity),
        cell(typeof item.minStock === 'number' ? item.minStock : ''),
        cell(statusLabel(item)),
        cell(item.supplierName),
        cell(channelLabel(item.supplierChannel)),
        cell(item.supplierWhatsapp || ''),
        cell(item.supplierAddress || ''),
        cell(item.supplierNotes || ''),
        cell(item.notes || ''),
        cell(formatUpdated(item.updatedAt)),
      ]),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(`${items.length} item`, { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
      ],
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Stok_Manik_Bahan_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportEmployeeSummaryExcel(
  stats: Array<{
    employee: Employee;
    presentDays: number;
    pcs: number;
    jasa: number;
    nilai: number;
    doneTasks: number;
    totalTasks: number;
    taskRate: number;
    violationPoints?: number;
    violationPenalty?: number;
    netJasa?: number;
  }>
): Promise<void> {
  const totalPcs = stats.reduce((s, x) => s + x.pcs, 0);
  const totalJasa = stats.reduce((s, x) => s + x.jasa, 0);
  const totalViolationPoints = stats.reduce((s, x) => s + (x.violationPoints || 0), 0);
  const totalPenalty = stats.reduce((s, x) => s + (x.violationPenalty || 0), 0);
  const totalNetJasa = stats.reduce(
    (s, x) => s + (x.netJasa ?? Math.max(0, x.jasa - (x.violationPenalty || 0))),
    0
  );
  const totalNilai = stats.reduce((s, x) => s + x.nilai, 0);

  const sheet: Sheet<Blob> = {
    sheet: 'Kinerja Karyawan',
    columns: [
      { width: 24 },
      { width: 18 },
      { width: 22 },
      { width: 18 },
      { width: 26 },
      { width: 26 },
      { width: 12 },
      { width: 15 },
      { width: 18 },
      { width: 14 },
      { width: 18 },
      { width: 20 },
      { width: 22 },
      { width: 15 },
      { width: 15 },
    ],
    data: [
      headerRow([
        'Nama Karyawan',
        'Kelompok / Tim',
        'Posisi Pekerjaan',
        'Masa Bekerja',
        'Kinerja',
        'Alamat Karyawan',
        'Hari Hadir',
        'Produksi (Pcs)',
        'Jasa Kotor (Rp)',
        'Poin Pelanggaran',
        'Potongan Poin (Rp)',
        'Jasa Bersih Dibayar (Rp)',
        'Total Nilai Produksi (Rp)',
        'Tugas Selesai',
        'Progres Tugas (%)',
      ]),
      ...stats.map((s) => {
        const penalty = s.violationPenalty || 0;
        const net = s.netJasa ?? Math.max(0, s.jasa - penalty);
        return [
          cell(s.employee.name),
          cell(s.employee.department),
          cell(s.employee.role),
          cell(s.employee.tenure || '-'),
          cell(s.employee.performanceNote || '-'),
          cell(s.employee.address || '-'),
          cell(s.presentDays),
          cell(s.pcs),
          cell(s.jasa),
          cell(s.violationPoints || 0),
          cell(penalty),
          cell(net),
          cell(s.nilai),
          cell(`${s.doneTasks}/${s.totalTasks}`),
          cell(s.taskRate),
        ];
      }),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(totalPcs, { fontWeight: 'bold' }),
        cell(totalJasa, { fontWeight: 'bold' }),
        cell(totalViolationPoints, { fontWeight: 'bold' }),
        cell(totalPenalty, { fontWeight: 'bold' }),
        cell(totalNetJasa, { fontWeight: 'bold' }),
        cell(totalNilai, { fontWeight: 'bold' }),
        cell(''),
        cell(''),
      ],
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Kinerja_Karyawan_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportSingleEmployeeExcel(params: {
  employee: Employee;
  attendance: AttendanceRecord[];
  production: ProductionRecord[];
  tasks: Task[];
  violationPoints?: number;
  violationPenalty?: number;
}): Promise<void> {
  const {
    employee,
    attendance,
    production,
    tasks,
    violationPoints = 0,
    violationPenalty = 0,
  } = params;
  const presentDays = new Set(
    attendance.filter((a) => a.type === 'masuk').map((a) => a.date)
  ).size;
  const totalPcs = production.reduce((s, p) => s + p.qty, 0);
  const totalJasa = production.reduce((s, p) => s + p.totalJasa, 0);
  const totalHpp = production.reduce((s, p) => s + (p.totalBiayaBahan || 0), 0);
  const netJasa = Math.max(0, totalJasa - violationPenalty);
  const totalNilai = production.reduce((s, p) => s + p.totalNilai, 0);
  const doneTasks = tasks.filter((t) => t.status === 'selesai').length;

  const summarySheet: Sheet<Blob> = {
    sheet: 'Ringkasan',
    columns: [{ width: 30 }, { width: 38 }],
    data: [
      headerRow(['Profil & Ringkasan Kinerja', 'Keterangan']),
      [cell('Nama Karyawan'), cell(employee.name)],
      [cell('Kelompok / Tim'), cell(employee.department)],
      [cell('Posisi Pekerjaan'), cell(employee.role)],
      [cell('Masa Bekerja'), cell(employee.tenure || '-')],
      [cell('Kinerja'), cell(employee.performanceNote || '-')],
      [cell('Alamat Karyawan'), cell(employee.address || '-')],
      [cell('Hari Hadir'), cell(presentDays)],
      [cell('Total Produksi (Pcs)'), cell(totalPcs)],
      [cell('Jasa Kotor (Rp)'), cell(totalJasa)],
      [cell('Poin Pelanggaran'), cell(violationPoints)],
      [cell('Potongan Poin (Rp)'), cell(violationPenalty)],
      [cell('Jasa Bersih Dibayar (Rp)'), cell(netJasa)],
      [cell('Total HPP Bahan (Rp)'), cell(totalHpp)],
      [cell('Total Nilai Produksi (Rp)'), cell(totalNilai)],
      [cell('Tugas Selesai / Total'), cell(`${doneTasks}/${tasks.length}`)],
    ],
  };

  const attendanceSheet: Sheet<Blob> = {
    sheet: 'Riwayat Absensi',
    columns: [
      { width: 13 },
      { width: 10 },
      { width: 12 },
      { width: 28 },
      { width: 22 },
    ],
    data: [
      headerRow(['Tanggal', 'Waktu', 'Jenis', 'Metode Foto', 'Status']),
      ...attendance.map((a) => [
        cell(a.date),
        cell(
          new Date(a.timestamp).toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
          })
        ),
        cell(a.type === 'masuk' ? 'Masuk' : 'Pulang'),
        cell('Kamera Langsung (Real-Time)'),
        cell(a.source === 'offline-sync' ? 'Sinkron Offline' : 'Terverifikasi Live'),
      ]),
    ],
  };

  const productionSheet: Sheet<Blob> = {
    sheet: 'Hasil Produksi',
    columns: [
      { width: 13 },
      { width: 30 },
      { width: 13 },
      { width: 12 },
      { width: 16 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
      { width: 20 },
      { width: 26 },
    ],
    data: [
      headerRow([
        'Tanggal',
        'Produk / Varian',
        'Kategori',
        'Jumlah (Pcs)',
        'Jasa / Pcs (Rp)',
        'Total Jasa (Rp)',
        'HPP Bahan (Rp)',
        'Nilai Jual / Pcs (Rp)',
        'Total Nilai Produksi (Rp)',
        'Catatan',
      ]),
      ...production.map((p) => [
        cell(p.date),
        cell(p.productName),
        cell(p.category),
        cell(p.qty),
        cell(p.jasaPerPcs),
        cell(p.totalJasa),
        cell(p.totalBiayaBahan || 0),
        cell(p.nilaiJualPerPcs),
        cell(p.totalNilai),
        cell(p.notes || ''),
      ]),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(totalPcs, { fontWeight: 'bold' }),
        cell(''),
        cell(totalJasa, { fontWeight: 'bold' }),
        cell(totalHpp, { fontWeight: 'bold' }),
        cell(''),
        cell(totalNilai, { fontWeight: 'bold' }),
        cell(''),
      ],
    ],
  };

  const tasksSheet: Sheet<Blob> = {
    sheet: 'Tugas',
    columns: [{ width: 32 }, { width: 14 }, { width: 12 }, { width: 14 }, { width: 34 }],
    data: [
      headerRow(['Judul Tugas', 'Tenggat', 'Prioritas', 'Status', 'Bukti']),
      ...tasks.map((t) => [
        cell(t.title),
        cell(t.deadline),
        cell(t.priority),
        cell(
          t.status === 'selesai'
            ? 'Selesai'
            : t.accStatus === 'pending'
            ? 'Menunggu ACC'
            : t.status === 'proses'
            ? 'Proses'
            : 'Terlambat'
        ),
        cell(
          t.proofLink ||
            (t.proofPhotoUrl
              ? 'Terlampir Foto Bukti'
              : t.accStatus === 'approved'
              ? `Di-ACC (${t.accReviewedBy || 'Admin'})`
              : '-')
        ),
      ]),
    ],
  };

  await writeXlsxFile(
    [summarySheet, attendanceSheet, productionSheet, tasksSheet],
    { fontFamily: 'Calibri', fontSize: 10 }
  ).toFile(`Kinerja_${toFileSlug(employee.name)}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

const MOVEMENT_TYPE_LABEL_MAP: Record<StockMovementType, string> = {
  in_procurement: 'Masuk Kulakan',
  in_initial: 'Stok Awal',
  adjust_in: 'Penyesuaian Masuk',
  adjust_out: 'Penyesuaian Keluar',
  opname: 'Stock Opname',
  edit: 'Ubah Manual',
  import: 'Impor Excel',
  delete: 'Hapus Item',
};

export async function exportStockMovementsExcel(
  records: StockMovementRecord[],
  label = 'Semua_Bahan'
): Promise<void> {
  const totalIn = records.reduce((s, r) => (r.delta > 0 ? s + r.delta : s), 0);
  const totalOut = records.reduce((s, r) => (r.delta < 0 ? s + Math.abs(r.delta) : s), 0);

  const ledgerSheet: Sheet<Blob> = {
    sheet: 'Riwayat Mutasi Stok',
    columns: [
      { width: 20 },
      { width: 18 },
      { width: 28 },
      { width: 18 },
      { width: 12 },
      { width: 12 },
      { width: 12 },
      { width: 10 },
      { width: 32 },
      { width: 20 },
      { width: 12 },
      { width: 22 },
    ],
    data: [
      headerRow([
        'Waktu',
        'Barcode',
        'Nama Bahan',
        'Jenis Mutasi',
        'Stok Awal',
        'Perubahan',
        'Stok Akhir',
        'Satuan',
        'Alasan / Keterangan',
        'Pelaku',
        'Peran',
        'Referensi',
      ]),
      ...records.map((r) => [
        cell(r.createdAt ? new Date(r.createdAt).toLocaleString('id-ID') : '-'),
        cell(r.barcode || '-'),
        cell(r.materialName || '-'),
        cell(MOVEMENT_TYPE_LABEL_MAP[r.type] || r.type),
        cell(r.qtyBefore, { align: 'right' }),
        cell(r.delta, {
          fontWeight: 'bold',
          color: r.delta > 0 ? '#24724B' : r.delta < 0 ? '#B83B44' : '#6D5854',
          align: 'right',
        }),
        cell(r.qtyAfter, { align: 'right' }),
        cell(r.unit || 'pcs'),
        cell(r.reason || '-'),
        cell(r.actorName || '-'),
        cell(r.actorRole || '-'),
        cell(r.referenceId || '-'),
      ]),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(''),
        cell(`${records.length} mutasi`, { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(`+${Math.round(totalIn * 100) / 100} / -${Math.round(totalOut * 100) / 100}`, {
          fontWeight: 'bold',
          align: 'right',
        }),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
        cell(''),
      ],
    ],
  };

  await writeXlsxFile([ledgerSheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Riwayat_Mutasi_Stok_${toFileSlug(label)}_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}


