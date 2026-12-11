import writeXlsxFile, { type Row, type Sheet } from 'write-excel-file/browser';
import readXlsxFile from 'read-excel-file/browser';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  AttendanceRecord,
  BeadIngredient,
  BeadUsageSummary,
  Employee,
  PeriodFilter,
  ProductCategory,
  ProductMaster,
  ProductionRecord,
  Task,
  UserRole,
} from '../types';
import { formatRupiah, getDateRangeForFilter } from './periodFilter';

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
      { width: 10 },
      { width: 22 },
      { width: 14 },
      { width: 14 },
      { width: 42 },
    ],
    data: [
      headerRow(['Tanggal', 'Waktu', 'Karyawan', 'Jenis', 'Koordinat GPS', 'Akurasi (m)', 'Status Radius', 'Tautan Peta']),
      ...attendance.map((a) => [
        cell(a.date),
        cell(new Date(a.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })),
        cell(a.employeeName),
        cell(a.type === 'masuk' ? 'Masuk' : 'Pulang'),
        cell(`${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)}`),
        cell(a.accuracyMeters),
        cell(a.withinRadius ? 'Dalam Radius' : 'Luar Radius'),
        cell(`https://www.google.com/maps?q=${a.latitude},${a.longitude}`),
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
        cell(t.status === 'selesai' ? 'Selesai' : t.status === 'proses' ? 'Proses' : 'Terlambat'),
        cell(t.proofLink || (t.proofPhotoUrl ? 'Terlampir Foto Bukti' : '-')),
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
    `${a.latitude.toFixed(4)}, ${a.longitude.toFixed(4)}`,
    `±${a.accuracyMeters}m`,
    a.withinRadius ? 'Valid' : 'Luar Radius',
  ]);

  if (attBody.length > 0) {
    doc.addPage();
    doc.setTextColor(24, 27, 34);
    doc.setFontSize(12);
    doc.text('Rekap Absensi GPS (Maks. 40 Log Teratas)', 14, 16);
    autoTable(doc, {
      startY: 22,
      head: [['Tanggal', 'Jam', 'Karyawan', 'Jenis', 'Koordinat', 'Akurasi', 'Radius']],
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
      { width: 10 },
      { width: 22 },
      { width: 14 },
      { width: 15 },
      { width: 14 },
      { width: 42 },
    ],
    data: [
      headerRow([
        'Tanggal',
        'Waktu',
        'Karyawan',
        'Jenis',
        'Koordinat GPS',
        'Akurasi (m)',
        'Status Radius',
        'Jarak (m)',
        'Tautan Peta',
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
        cell(`${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)}`),
        cell(a.accuracyMeters),
        cell(a.withinRadius ? 'Dalam Radius' : 'Luar Radius'),
        cell(a.distanceMeters ?? 0),
        cell(`https://www.google.com/maps?q=${a.latitude},${a.longitude}`),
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
  const totalNilai = production.reduce((s, p) => s + p.totalNilai, 0);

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
        'Nilai Jual / Pcs (Rp)',
        'Total Nilai Produksi (Rp)',
        'Catatan',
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
        cell(p.notes || ''),
      ]),
      [
        cell('TOTAL', { fontWeight: 'bold' }),
        cell(''),
        cell(''),
        cell(''),
        cell(totalQty, { fontWeight: 'bold' }),
        cell(''),
        cell(totalJasa, { fontWeight: 'bold' }),
        cell(''),
        cell(totalNilai, { fontWeight: 'bold' }),
        cell(''),
      ],
    ],
  };

  await writeXlsxFile([sheet], { fontFamily: 'Calibri', fontSize: 10 }).toFile(
    `Hasil_Produksi_${toFileSlug(subjectName)}_${new Date().toISOString().slice(0, 10)}.xlsx`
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
  }>
): Promise<void> {
  const totalPcs = stats.reduce((s, x) => s + x.pcs, 0);
  const totalJasa = stats.reduce((s, x) => s + x.jasa, 0);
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
        'Total Jasa (Rp)',
        'Total Nilai Produksi (Rp)',
        'Tugas Selesai',
        'Progres Tugas (%)',
      ]),
      ...stats.map((s) => [
        cell(s.employee.name),
        cell(s.employee.department),
        cell(s.employee.role),
        cell(s.employee.tenure || '-'),
        cell(s.employee.performanceNote || '-'),
        cell(s.employee.address || '-'),
        cell(s.presentDays),
        cell(s.pcs),
        cell(s.jasa),
        cell(s.nilai),
        cell(`${s.doneTasks}/${s.totalTasks}`),
        cell(s.taskRate),
      ]),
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
}): Promise<void> {
  const { employee, attendance, production, tasks } = params;
  const presentDays = new Set(
    attendance.filter((a) => a.type === 'masuk').map((a) => a.date)
  ).size;
  const totalPcs = production.reduce((s, p) => s + p.qty, 0);
  const totalJasa = production.reduce((s, p) => s + p.totalJasa, 0);
  const totalNilai = production.reduce((s, p) => s + p.totalNilai, 0);
  const doneTasks = tasks.filter((t) => t.status === 'selesai').length;

  const summarySheet: Sheet<Blob> = {
    sheet: 'Ringkasan',
    columns: [{ width: 28 }, { width: 38 }],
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
      [cell('Total Jasa (Rp)'), cell(totalJasa)],
      [cell('Total Nilai Produksi (Rp)'), cell(totalNilai)],
      [cell('Tugas Selesai / Total'), cell(`${doneTasks}/${tasks.length}`)],
    ],
  };

  const attendanceSheet: Sheet<Blob> = {
    sheet: 'Riwayat Absensi',
    columns: [
      { width: 13 },
      { width: 10 },
      { width: 10 },
      { width: 22 },
      { width: 14 },
      { width: 15 },
      { width: 42 },
    ],
    data: [
      headerRow(['Tanggal', 'Waktu', 'Jenis', 'Koordinat GPS', 'Akurasi (m)', 'Status Radius', 'Tautan Peta']),
      ...attendance.map((a) => [
        cell(a.date),
        cell(
          new Date(a.timestamp).toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
          })
        ),
        cell(a.type === 'masuk' ? 'Masuk' : 'Pulang'),
        cell(`${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)}`),
        cell(a.accuracyMeters),
        cell(a.withinRadius ? 'Dalam Radius' : 'Luar Radius'),
        cell(`https://www.google.com/maps?q=${a.latitude},${a.longitude}`),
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
        cell(t.status === 'selesai' ? 'Selesai' : t.status === 'proses' ? 'Proses' : 'Terlambat'),
        cell(t.proofLink || (t.proofPhotoUrl ? 'Terlampir Foto Bukti' : '-')),
      ]),
    ],
  };

  await writeXlsxFile(
    [summarySheet, attendanceSheet, productionSheet, tasksSheet],
    { fontFamily: 'Calibri', fontSize: 10 }
  ).toFile(`Kinerja_${toFileSlug(employee.name)}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

