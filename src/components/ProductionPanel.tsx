import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileUp,
  Hammer,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  EMPLOYEE_GROUPS,
  type AiImportRow,
  type AuthUser,
  type Employee,
  type ProductCategory,
  type ProductMaster,
  type ProductionRecord,
} from '../types';
import { compressImageFileToDataUrl, formatRupiah, getLocalDateStr } from '../utils/periodFilter';
import {
  downloadProductionTemplateExcel,
  exportProductionExcel,
  extractDocumentChunksForAi,
  parseProductionSpreadsheet,
  type ParsedProductionImportRow,
} from '../utils/brosExportImport';

interface ProductionPanelProps {
  currentUser: AuthUser;
  authToken: string;
  employees: Employee[];
  products: ProductMaster[];
  production: ProductionRecord[];
  onProductionAdded: (record: ProductionRecord) => void;
  onBulkProductionAdded: (records: ProductionRecord[]) => void;
  onEmployeesUpdated?: (employees: Employee[]) => void;
  onProductsUpdated?: (products: ProductMaster[]) => void;
}

interface ExcelProductionPreviewRow extends ParsedProductionImportRow {
  matchedEmployeeId?: string;
  matchedProductId?: string;
  resolvedTotalJasa: number;
  resolvedTotalNilai: number;
}

const CATEGORIES: ProductCategory[] = ['Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya'];

export const ProductionPanel: React.FC<ProductionPanelProps> = ({
  currentUser,
  authToken,
  employees,
  products,
  production,
  onProductionAdded,
  onBulkProductionAdded,
  onEmployeesUpdated,
  onProductsUpdated,
}) => {
  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const canInput = isManager || currentUser.role === 'produksi';

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );

  const staffFirstEmployees = useMemo(() => {
    const score = (role: string) =>
      role === 'produksi' ? 0 : role === 'konten' ? 1 : role === 'gudang' ? 2 : role === 'admin' ? 3 : 4;
    return [...activeEmployees].sort((a, b) => score(a.userRole) - score(b.userRole) || a.name.localeCompare(b.name, 'id'));
  }, [activeEmployees]);

  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id || '');
  const [qty, setQty] = useState('5');
  const [totalJasaInput, setTotalJasaInput] = useState('');
  const [totalNilaiInput, setTotalNilaiInput] = useState('');
  const [isCustomRate, setIsCustomRate] = useState(false);
  const [workDate, setWorkDate] = useState(getLocalDateStr());
  const [notes, setNotes] = useState('');
  const [proofPhotoDataUrl, setProofPhotoDataUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Direct Excel/CSV Importer State
  const excelFileRef = useRef<HTMLInputElement | null>(null);
  const [excelProcessing, setExcelProcessing] = useState(false);
  const [excelRows, setExcelRows] = useState<ExcelProductionPreviewRow[]>([]);
  const [showExcelPreview, setShowExcelPreview] = useState(false);
  const [savingExcelRows, setSavingExcelRows] = useState(false);

  // AI Importer State
  const aiFileRef = useRef<HTMLInputElement | null>(null);
  const [aiProcessing, setAiProcessing] = useState(false);
  const [aiProgressText, setAiProgressText] = useState('');
  const [aiRows, setAiRows] = useState<AiImportRow[]>([]);
  const [showAiPreview, setShowAiPreview] = useState(false);
  const [savingAiRows, setSavingAiRows] = useState(false);

  // Photo lightbox & Pagination
  const [inspectRecord, setInspectRecord] = useState<ProductionRecord | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const filteredSelectableEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return staffFirstEmployees;
    return staffFirstEmployees.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q)
    );
  }, [staffFirstEmployees, empSearch]);

  useEffect(() => {
    if (staffFirstEmployees.length > 0 && !staffFirstEmployees.some((e) => e.id === selectedEmpId)) {
      setSelectedEmpId(staffFirstEmployees[0].id);
    }
  }, [staffFirstEmployees, selectedEmpId]);

  useEffect(() => {
    if (products.length > 0 && !products.some((p) => p.id === selectedProductId)) {
      setSelectedProductId(products[0].id);
    }
  }, [products, selectedProductId]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || products[0],
    [products, selectedProductId]
  );

  const parsedQty = Math.max(0, Math.round(Number(qty) || 0));
  const autoTotalJasa = selectedProduct ? selectedProduct.jasaPerPcs * parsedQty : 0;
  const autoTotalNilai = selectedProduct ? selectedProduct.nilaiJualPerPcs * parsedQty : 0;

  useEffect(() => {
    if (!isCustomRate) {
      setTotalJasaInput(String(autoTotalJasa));
      setTotalNilaiInput(String(autoTotalNilai));
    }
  }, [autoTotalJasa, autoTotalNilai, isCustomRate]);

  const effectiveTotalJasa = Math.max(0, Math.round(Number(totalJasaInput) || 0));
  const effectiveTotalNilai = Math.max(0, Math.round(Number(totalNilaiInput) || 0));

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 900, 0.72);
      setProofPhotoDataUrl(compressed);
    } catch {
      setFeedback({ type: 'err', text: 'Gagal mengompres foto bukti produksi.' });
    }
  };

  const handleRecordProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenEmpId = isManager ? selectedEmpId : currentUser.id;
    if (!chosenEmpId) {
      setFeedback({ type: 'err', text: 'Pilih nama karyawan terlebih dahulu.' });
      return;
    }
    if (!selectedProduct || parsedQty <= 0) {
      setFeedback({ type: 'err', text: 'Pilih produk bros dan isi jumlah pcs lebih dari 0.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/production', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          employeeId: chosenEmpId,
          productId: selectedProduct.id,
          qty: parsedQty,
          totalJasa: effectiveTotalJasa,
          totalNilai: effectiveTotalNilai,
          date: workDate,
          notes,
          photoDataUrl: proofPhotoDataUrl || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal mencatat produksi.' });
        return;
      }
      onProductionAdded(data.record);
      setProofPhotoDataUrl('');
      setNotes('');
      setIsCustomRate(false);
      setFeedback({
        type: 'ok',
        text: `Berhasil mencatat ${parsedQty} pcs ${selectedProduct.name} untuk ${
          data.record.employeeName
        } (Jasa ${formatRupiah(data.record.totalJasa)} · Nilai ${formatRupiah(
          data.record.totalNilai
        )}).`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAiFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAiProcessing(true);
    setFeedback(null);
    setAiProgressText(`Membaca dokumen "${file.name}"...`);
    try {
      const chunks = await extractDocumentChunksForAi(file);
      if (chunks.length === 0) {
        setFeedback({ type: 'err', text: 'Dokumen kosong atau tidak dapat dibaca.' });
        setAiProcessing(false);
        return;
      }

      const collected: AiImportRow[] = [];
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        setAiProgressText(`Memproses AI (${i + 1}/${chunks.length}): ${chunk.label}...`);
        const res = await fetch('/api/ai/classify-production', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            textChunk: chunk.textChunk,
            imageBase64: chunk.imageBase64,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Gagal mengklasifikasikan dokumen dengan AI.');
        }
        if (Array.isArray(data.rows)) {
          collected.push(...data.rows);
        }
      }

      if (collected.length === 0) {
        setFeedback({
          type: 'err',
          text: 'AI tidak menemukan baris hasil produksi yang valid pada file ini.',
        });
      } else {
        setAiRows(collected);
        setShowAiPreview(true);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses dokumen AI.',
      });
    } finally {
      setAiProcessing(false);
      setAiProgressText('');
    }
  };

  const handleUpdateAiRow = (rowId: string, patch: Partial<AiImportRow>) => {
    setAiRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const nextProduct = patch.matchedProductId
          ? products.find((p) => p.id === patch.matchedProductId)
          : row.matchedProductId
          ? products.find((p) => p.id === row.matchedProductId)
          : undefined;
        const nextQty = patch.qty !== undefined ? Math.max(1, patch.qty) : row.qty;
        const jasaPerPcs = nextProduct ? nextProduct.jasaPerPcs : 0;
        const nilaiJualPerPcs = nextProduct ? nextProduct.nilaiJualPerPcs : 0;
        return {
          ...row,
          ...patch,
          qty: nextQty,
          category: nextProduct ? nextProduct.category : row.category,
          matchedProductName: nextProduct?.name,
          matchStatus: nextProduct ? 'cocok' : 'tidak_cocok',
          jasaPerPcs,
          nilaiJualPerPcs,
          totalJasa: jasaPerPcs * nextQty,
          totalNilai: nilaiJualPerPcs * nextQty,
        };
      })
    );
  };

  const handleRemoveAiRow = (rowId: string) => {
    setAiRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const handleConfirmSaveAiRows = async () => {
    const matchedRows = aiRows.filter((r) => r.matchStatus === 'cocok' && r.matchedProductId);
    if (matchedRows.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Belum ada baris berstatus Cocok. Pilih produk master pada baris yang ingin disimpan.',
      });
      return;
    }

    setSavingAiRows(true);
    try {
      const res = await fetch('/api/production/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          rows: matchedRows.map((r) => ({
            productId: r.matchedProductId,
            employeeId: r.matchedEmployeeId || currentUser.id,
            qty: r.qty,
            date: r.date,
            notes: r.notes,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menyimpan hasil impor AI.' });
        return;
      }
      onBulkProductionAdded(data.records);
      if (Array.isArray(data.employees)) onEmployeesUpdated?.(data.employees);
      if (Array.isArray(data.products)) onProductsUpdated?.(data.products);
      setShowAiPreview(false);
      setAiRows([]);
      setFeedback({
        type: 'ok',
        text: `${data.insertedCount} baris hasil produksi terverifikasi AI berhasil disimpan!`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setSavingAiRows(false);
    }
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setExcelProcessing(true);
    setFeedback(null);
    try {
      const parsed = await parseProductionSpreadsheet(file);
      if (parsed.length === 0) {
        setFeedback({
          type: 'err',
          text: 'File Excel/CSV kosong atau tidak memiliki kolom Nama Karyawan, Nama Bros/Produk, dan Jumlah Pcs.',
        });
        return;
      }

      const previewRows: ExcelProductionPreviewRow[] = parsed.map((row) => {
        const matchedEmp = activeEmployees.find(
          (emp) => emp.name.trim().toLowerCase() === row.employeeName.trim().toLowerCase()
        );
        const matchedProd = products.find(
          (p) => p.name.trim().toLowerCase() === row.productName.trim().toLowerCase()
        );
        const resolvedTotalJasa =
          row.totalJasa !== null
            ? row.totalJasa
            : row.jasaPerPcs !== null
            ? row.jasaPerPcs * row.qty
            : matchedProd
            ? matchedProd.jasaPerPcs * row.qty
            : 0;
        const resolvedTotalNilai =
          row.totalNilai !== null
            ? row.totalNilai
            : row.nilaiJualPerPcs !== null
            ? row.nilaiJualPerPcs * row.qty
            : matchedProd
            ? matchedProd.nilaiJualPerPcs * row.qty
            : 0;

        return {
          ...row,
          matchedEmployeeId: matchedEmp?.id,
          matchedProductId: matchedProd?.id,
          department: row.department || matchedEmp?.department || 'Bros (Sarangan & Lem)',
          category: matchedProd ? matchedProd.category : row.category,
          resolvedTotalJasa,
          resolvedTotalNilai,
        };
      });

      setExcelRows(previewRows);
      setShowExcelPreview(true);
    } catch {
      setFeedback({
        type: 'err',
        text: 'Gagal membaca file Excel/CSV. Pastikan format sesuai template.',
      });
    } finally {
      setExcelProcessing(false);
    }
  };

  const handleUpdateExcelRow = (rowId: string, patch: Partial<ExcelProductionPreviewRow>) => {
    setExcelRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const nextRow: ExcelProductionPreviewRow = { ...row, ...patch };
        if (patch.qty !== undefined) {
          nextRow.qty = Math.max(1, Math.round(patch.qty) || 1);
        }
        if (patch.matchedEmployeeId !== undefined) {
          const emp = activeEmployees.find((e) => e.id === patch.matchedEmployeeId);
          if (emp) {
            nextRow.employeeName = emp.name;
            nextRow.department = emp.department;
          }
        }
        if (patch.matchedProductId !== undefined) {
          const prod = products.find((p) => p.id === patch.matchedProductId);
          if (prod) {
            nextRow.productName = prod.name;
            nextRow.category = prod.category;
            nextRow.resolvedTotalJasa = prod.jasaPerPcs * nextRow.qty;
            nextRow.resolvedTotalNilai = prod.nilaiJualPerPcs * nextRow.qty;
          }
        } else if (patch.qty !== undefined && nextRow.matchedProductId && patch.resolvedTotalJasa === undefined) {
          const prod = products.find((p) => p.id === nextRow.matchedProductId);
          if (prod) {
            nextRow.resolvedTotalJasa = prod.jasaPerPcs * nextRow.qty;
            nextRow.resolvedTotalNilai = prod.nilaiJualPerPcs * nextRow.qty;
          }
        }
        return nextRow;
      })
    );
  };

  const handleRemoveExcelRow = (rowId: string) => {
    setExcelRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const handleConfirmSaveExcelRows = async () => {
    if (excelRows.length === 0) {
      setFeedback({ type: 'err', text: 'Tidak ada baris produksi untuk disimpan.' });
      return;
    }

    setSavingExcelRows(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/production/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          rows: excelRows.map((r) => ({
            employeeId: r.matchedEmployeeId,
            employeeName: r.employeeName,
            department: r.department || 'Bros (Sarangan & Lem)',
            productId: r.matchedProductId,
            productName: r.productName,
            category: r.category,
            qty: r.qty,
            totalJasa: r.resolvedTotalJasa,
            totalNilai: r.resolvedTotalNilai,
            date: r.date,
            notes: r.notes,
            source: 'excel-import',
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menyimpan impor Excel produksi.' });
        return;
      }

      onBulkProductionAdded(data.records);
      if (Array.isArray(data.employees)) onEmployeesUpdated?.(data.employees);
      if (Array.isArray(data.products)) onProductsUpdated?.(data.products);
      setShowExcelPreview(false);
      setExcelRows([]);

      const extraNotes: string[] = [];
      if (data.createdEmployeesCount > 0) {
        extraNotes.push(`${data.createdEmployeesCount} karyawan baru ditambahkan`);
      }
      if (data.createdProductsCount > 0) {
        extraNotes.push(`${data.createdProductsCount} varian bros baru ditambahkan ke master`);
      }

      setFeedback({
        type: 'ok',
        text: `${data.insertedCount} baris hasil produksi berhasil diimpor!${
          extraNotes.length > 0 ? ` (${extraNotes.join(', ')})` : ''
        }`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server saat menyimpan impor Excel.' });
    } finally {
      setSavingExcelRows(false);
    }
  };

  const groupedAiRows = useMemo(() => {
    const groups = new Map<ProductCategory, AiImportRow[]>();
    for (const cat of CATEGORIES) groups.set(cat, []);
    for (const r of aiRows) {
      const list = groups.get(r.category) || groups.get('Lainnya')!;
      list.push(r);
    }
    return Array.from(groups.entries()).filter(([, list]) => list.length > 0);
  }, [aiRows]);

  const totalPages = Math.max(1, Math.ceil(production.length / pageSize));
  const paginatedProduction = production.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Manual Input + AI Document Importer */}
        {canInput && (
          <section className="lg:col-span-5 space-y-5">
            <form
              onSubmit={(e) => void handleRecordProduction(e)}
              className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div>
                <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
                  <Hammer className="w-5 h-5 text-[#A34257]" />
                  <span>Input Hasil Produksi Harian</span>
                </h2>
                <p className="text-xs text-[#6D5854]">
                  Biaya jasa dan nilai produksi dihitung otomatis dari master produk.
                </p>
              </div>

              {isManager && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#4D2F2D]">
                    1. Pilih Nama Karyawan
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={empSearch}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEmpSearch(val);
                        const match = staffFirstEmployees.find((emp) =>
                          emp.name.toLowerCase().includes(val.trim().toLowerCase())
                        );
                        if (match) setSelectedEmpId(match.id);
                      }}
                      placeholder="Cari nama atau kelompok karyawan..."
                      className="w-full pl-8 pr-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                    />
                  </div>
                  <select
                    value={selectedEmpId}
                    onChange={(e) => setSelectedEmpId(e.target.value)}
                    className="w-full px-3 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                    required
                  >
                    {filteredSelectableEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} — {emp.department}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#4D2F2D] mb-1">
                  2. Pilih Bros / Produk yang Dibuat
                </label>
                <select
                  value={selectedProductId}
                  onChange={(e) => {
                    setSelectedProductId(e.target.value);
                    setIsCustomRate(false);
                  }}
                  className="w-full px-3 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                >
                  {products.map((prod) => (
                    <option key={prod.id} value={prod.id}>
                      {prod.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4D2F2D] mb-1">
                    3. Jumlah Dibuat (Pcs)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={qty}
                    onChange={(e) => {
                      setQty(e.target.value);
                      setIsCustomRate(false);
                    }}
                    className="w-full px-3 py-2.5 text-sm font-bold bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4D2F2D] mb-1">
                    Tanggal Produksi
                  </label>
                  <input
                    type="date"
                    value={workDate}
                    onChange={(e) => setWorkDate(e.target.value)}
                    className="w-full px-3 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                    required
                  />
                </div>
              </div>

              {/* Auto-calculated & Editable Total Harga Jasa + Total Nilai Produksi */}
              <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#A34257]/35 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#A34257]">
                    4. Total Harga Jasa &amp; Nilai Produksi (Rp)
                  </span>
                  {isCustomRate && (
                    <button
                      type="button"
                      onClick={() => setIsCustomRate(false)}
                      className="text-[10px] font-semibold text-[#A34257] hover:underline cursor-pointer"
                    >
                      Hitung Otomatis dari Master
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#6D5854] mb-1">
                      Total Harga Jasa Membuatnya (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={totalJasaInput}
                      onChange={(e) => {
                        setIsCustomRate(true);
                        setTotalJasaInput(e.target.value);
                      }}
                      className="w-full px-3 py-2 text-sm font-bold bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#A34257] outline-none"
                      required
                    />
                    <p className="text-[10px] text-[#6D5854] mt-1">
                      Preview: {formatRupiah(effectiveTotalJasa)} ({parsedQty} pcs ×{' '}
                      {formatRupiah(
                        parsedQty > 0 ? Math.round(effectiveTotalJasa / parsedQty) : 0
                      )}
                      )
                    </p>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6D5854] mb-1">
                      Total Produksi Senilai (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={totalNilaiInput}
                      onChange={(e) => {
                        setIsCustomRate(true);
                        setTotalNilaiInput(e.target.value);
                      }}
                      className="w-full px-3 py-2 text-sm font-bold bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#24724B] rounded-lg text-[#24724B] outline-none"
                      required
                    />
                    <p className="text-[10px] text-[#6D5854] mt-1">
                      Preview: {formatRupiah(effectiveTotalNilai)} ({parsedQty} pcs ×{' '}
                      {formatRupiah(
                        parsedQty > 0 ? Math.round(effectiveTotalNilai / parsedQty) : 0
                      )}
                      )
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#6D5854] mb-1">
                  Foto Bukti Hasil Kerja (Opsional, Kompres Otomatis)
                </label>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium bg-[#F1ECE9] border border-[#D7CEC9] hover:border-[#A34257]/50 rounded-xl text-[#4D2F2D] cursor-pointer">
                    <Camera className="w-4 h-4 text-[#A34257]" />
                    <span>{proofPhotoDataUrl ? 'Ganti Foto Bukti' : 'Pilih / Ambil Foto'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handlePhotoUpload(e)}
                      className="hidden"
                    />
                  </label>
                  {proofPhotoDataUrl && (
                    <img
                      src={proofPhotoDataUrl}
                      alt="Bukti hasil kerja"
                      className="w-12 h-12 rounded-lg object-cover border border-[#A34257]"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#6D5854] mb-1">Catatan (Opsional)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Misal: Batch pagi siap kemas..."
                  className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D]"
                />
              </div>

              {feedback && (
                <div
                  className={`p-3 rounded-xl border text-xs ${
                    feedback.type === 'ok'
                      ? 'bg-[#24724B]/10 border-[#24724B]/40 text-[#24724B]'
                      : 'bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full py-3.5 px-4 text-sm font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{saving ? 'Menyimpan...' : 'Simpan Hasil Produksi'}</span>
              </button>
            </form>

            {/* Direct Excel / CSV Importer Card */}
            {isManager && (
              <div className="bg-[#FAF7F5] border border-[#24724B]/35 rounded-2xl p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#24724B]/10 border border-[#24724B]/30 flex items-center justify-center text-[#24724B] shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#4D2F2D]">
                      Impor Cepat Excel / CSV (Karyawan, Bros, Jasa &amp; Nilai)
                    </h3>
                    <p className="text-xs text-[#6D5854]">
                      Masukkan sekaligus nama karyawan, bros &amp; varian, jumlah pcs, harga jasa, dan nilai produk tanpa input satu per satu. Nama atau varian baru otomatis tersimpan.
                    </p>
                  </div>
                </div>

                <input
                  ref={excelFileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleExcelFileSelected(e)}
                  className="hidden"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => void downloadProductionTemplateExcel()}
                    className="py-2.5 px-3 text-xs font-semibold bg-[#F1ECE9] hover:bg-[#D7CEC9] text-[#4D2F2D] border border-[#D7CEC9] rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-[#A34257]" />
                    <span>Unduh Template Excel</span>
                  </button>
                  <button
                    type="button"
                    disabled={excelProcessing}
                    onClick={() => excelFileRef.current?.click()}
                    className="py-2.5 px-3 text-xs font-bold bg-[#C4D6CC] hover:bg-[#9DBBAE] text-[#4D2F2D] rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {excelProcessing ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileUp className="w-4 h-4" />
                    )}
                    <span>{excelProcessing ? 'Membaca...' : 'Impor Excel / CSV'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* AI Production Document Importer Card */}
            <div className="bg-[#FAF7F5] border border-[#A34257]/35 rounded-2xl p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#F2B6C0]/30 border border-[#A34257]/30 flex items-center justify-center text-[#A34257] shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#4D2F2D]">
                    Impor Rekap Excel / CSV / PDF / Scan dengan AI
                  </h3>
                  <p className="text-xs text-[#6D5854]">
                    AI membaca file rekap (termasuk PDF hasil scan & dokumen panjang per bagian), mengelompokkan kategori Bros/Cincin/Gelang/Kalung, dan mencocokkan produk master.
                  </p>
                </div>
              </div>

              <input
                ref={aiFileRef}
                type="file"
                accept=".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => void handleAiFileSelected(e)}
                className="hidden"
              />

              <button
                type="button"
                disabled={aiProcessing}
                onClick={() => aiFileRef.current?.click()}
                className="w-full py-3 px-4 text-xs font-bold bg-[#F1ECE9] hover:bg-[#D7CEC9] text-[#A34257] border border-[#A34257]/50 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {aiProcessing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <FileUp className="w-4 h-4" />
                )}
                <span>
                  {aiProcessing
                    ? aiProgressText || 'Memproses AI...'
                    : 'Unggah File Rekap (Excel / CSV / PDF / Foto Scan)'}
                </span>
              </button>
            </div>
          </section>
        )}

        {/* Production Log Table */}
        <section
          className={`${
            canInput ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#A34257]" />
                <span>Daftar Hasil Produksi ({production.length})</span>
              </h3>
              <p className="text-xs text-[#6D5854]">
                Terhubung dengan catatan absensi harian dan otomatis menghitung jasa & nilai.
              </p>
            </div>
            <button
              type="button"
              disabled={production.length === 0}
              onClick={() => void exportProductionExcel(production)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl cursor-pointer disabled:opacity-40 shrink-0"
              title="Ekspor daftar hasil produksi ke file Excel"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ekspor Excel</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                  <th className="py-2.5 px-3">Tanggal</th>
                  <th className="py-2.5 px-3">Karyawan</th>
                  <th className="py-2.5 px-3">Produk</th>
                  <th className="py-2.5 px-3">Kategori</th>
                  <th className="py-2.5 px-3">Qty</th>
                  <th className="py-2.5 px-3">Total Jasa</th>
                  <th className="py-2.5 px-3">Nilai Produksi</th>
                  <th className="py-2.5 px-3">Bukti</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D7CEC9]">
                {paginatedProduction.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#6D5854]">
                      Belum ada hasil produksi pada periode ini.
                    </td>
                  </tr>
                ) : (
                  paginatedProduction.map((rec) => (
                    <tr key={rec.id} className="hover:bg-[#F1ECE9]/60">
                      <td className="py-2.5 px-3 text-[#4D2F2D]">{rec.date}</td>
                      <td className="py-2.5 px-3 font-semibold text-[#4D2F2D]">
                        {rec.employeeName}
                      </td>
                      <td className="py-2.5 px-3 text-[#4D2F2D]">
                        <p>{rec.productName}</p>
                        {rec.notes && (
                          <p className="text-[10px] text-[#6D5854] truncate max-w-[180px]">
                            {rec.notes}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-md bg-[#F1ECE9] border border-[#D7CEC9] text-[11px] text-[#A34257]">
                          {rec.category}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-[#4D2F2D]">{rec.qty} pcs</td>
                      <td className="py-2.5 px-3 font-semibold text-[#A34257]">
                        {formatRupiah(rec.totalJasa)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#24724B]">
                        {formatRupiah(rec.totalNilai)}
                      </td>
                      <td className="py-2.5 px-3">
                        {rec.photoUrl ? (
                          <button
                            type="button"
                            onClick={() => setInspectRecord(rec)}
                            className="inline-flex items-center gap-1 text-[#A34257] hover:underline cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>Foto</span>
                          </button>
                        ) : (
                          <span className="text-[#6D5854]">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-[#6D5854]">
              <span>
                Halaman {page} dari {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={page === totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Direct Excel Import Preview & Confirmation Modal */}
      {showExcelPreview && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9]">
              <div>
                <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#24724B]" />
                  <span>Pratinjau Impor Excel Produksi ({excelRows.length} Baris)</span>
                </h3>
                <p className="text-xs text-[#6D5854]">
                  Periksa atau sesuaikan nama karyawan, bros &amp; varian, jumlah pcs, harga jasa, dan nilai produk sebelum disimpan. Baris berlabel Baru akan otomatis ditambahkan ke data karyawan/master produk.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowExcelPreview(false)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              <div className="overflow-x-auto border border-[#D7CEC9] rounded-xl">
                <table className="w-full min-w-[980px] text-left border-collapse text-xs">
                  <thead className="bg-[#F1ECE9] text-[#6D5854]">
                    <tr>
                      <th className="py-2.5 px-3">Tanggal</th>
                      <th className="py-2.5 px-3">Nama Karyawan &amp; Kelompok</th>
                      <th className="py-2.5 px-3">Bros / Produk &amp; Varian</th>
                      <th className="py-2.5 px-3">Kategori</th>
                      <th className="py-2.5 px-3">Pcs</th>
                      <th className="py-2.5 px-3">Total Harga Jasa (Rp)</th>
                      <th className="py-2.5 px-3">Total Nilai Produksi (Rp)</th>
                      <th className="py-2.5 px-3">Hapus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D7CEC9]">
                    {excelRows.map((r) => (
                      <tr key={r.rowId} className="hover:bg-[#F1ECE9]/40">
                        <td className="py-2 px-3">
                          <input
                            type="date"
                            value={r.date}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, { date: e.target.value })
                            }
                            className="px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                          />
                        </td>
                        <td className="py-2 px-3 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={r.employeeName}
                              onChange={(e) => {
                                const nameVal = e.target.value;
                                const match = activeEmployees.find(
                                  (emp) => emp.name.trim().toLowerCase() === nameVal.trim().toLowerCase()
                                );
                                handleUpdateExcelRow(r.rowId, {
                                  employeeName: nameVal,
                                  matchedEmployeeId: match?.id,
                                });
                              }}
                              className="w-36 px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                            />
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                r.matchedEmployeeId
                                  ? 'bg-[#24724B]/15 text-[#24724B]'
                                  : 'bg-[#F2B6C0]/30 text-[#A34257]'
                              }`}
                            >
                              {r.matchedEmployeeId ? 'Cocok' : 'Baru'}
                            </span>
                          </div>
                          <input
                            type="text"
                            list="bros-team-groups-preview"
                            value={r.department}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, { department: e.target.value })
                            }
                            placeholder="Kelompok..."
                            className="w-40 px-2 py-0.5 text-[11px] bg-[#F1ECE9] border border-[#D7CEC9] rounded text-[#6D5854]"
                          />
                          <datalist id="bros-team-groups-preview">
                            {EMPLOYEE_GROUPS.map((g) => (
                              <option key={g} value={g} />
                            ))}
                          </datalist>
                        </td>
                        <td className="py-2 px-3 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={r.productName}
                              onChange={(e) => {
                                const prodVal = e.target.value;
                                const match = products.find(
                                  (p) => p.name.trim().toLowerCase() === prodVal.trim().toLowerCase()
                                );
                                handleUpdateExcelRow(r.rowId, {
                                  productName: prodVal,
                                  matchedProductId: match?.id,
                                });
                              }}
                              className="w-44 px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                            />
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                r.matchedProductId
                                  ? 'bg-[#24724B]/15 text-[#24724B]'
                                  : 'bg-[#F2B6C0]/30 text-[#A34257]'
                              }`}
                            >
                              {r.matchedProductId ? 'Master' : 'Varian Baru'}
                            </span>
                          </div>
                          <select
                            value={r.matchedProductId || ''}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, {
                                matchedProductId: e.target.value || undefined,
                              })
                            }
                            className="w-44 px-2 py-0.5 text-[11px] bg-[#F1ECE9] border border-[#D7CEC9] rounded text-[#6D5854]"
                          >
                            <option value="">-- Simpan sbg Varian Baru --</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                Cocokkan: {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={r.category}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, {
                                category: e.target.value as ProductCategory,
                              })
                            }
                            className="px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                          >
                            {CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min={1}
                            value={r.qty}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, {
                                qty: Number(e.target.value) || 1,
                              })
                            }
                            className="w-16 px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] font-bold"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min={0}
                            value={r.resolvedTotalJasa}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, {
                                resolvedTotalJasa: Math.max(0, Math.round(Number(e.target.value) || 0)),
                              })
                            }
                            className="w-28 px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#A34257] font-semibold"
                          />
                          <p className="text-[10px] text-[#6D5854] mt-0.5">
                            {formatRupiah(r.resolvedTotalJasa)}
                          </p>
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min={0}
                            value={r.resolvedTotalNilai}
                            onChange={(e) =>
                              handleUpdateExcelRow(r.rowId, {
                                resolvedTotalNilai: Math.max(0, Math.round(Number(e.target.value) || 0)),
                              })
                            }
                            className="w-28 px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#24724B] font-semibold"
                          />
                          <p className="text-[10px] text-[#6D5854] mt-0.5">
                            {formatRupiah(r.resolvedTotalNilai)}
                          </p>
                        </td>
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => handleRemoveExcelRow(r.rowId)}
                            className="p-1.5 text-[#6D5854] hover:text-[#B83B44] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-[#D7CEC9] bg-[#F1ECE9]">
              <div className="text-xs text-[#6D5854] space-x-3">
                <span>
                  Total:{' '}
                  <strong className="text-[#4D2F2D]">
                    {excelRows.length} baris ({excelRows.reduce((s, r) => s + r.qty, 0)} pcs)
                  </strong>
                </span>
                <span>
                  Jasa:{' '}
                  <strong className="text-[#A34257]">
                    {formatRupiah(excelRows.reduce((s, r) => s + r.resolvedTotalJasa, 0))}
                  </strong>
                </span>
                <span>
                  Nilai:{' '}
                  <strong className="text-[#24724B]">
                    {formatRupiah(excelRows.reduce((s, r) => s + r.resolvedTotalNilai, 0))}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExcelPreview(false)}
                  className="px-4 py-2 text-xs text-[#6D5854] bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingExcelRows || excelRows.length === 0}
                  onClick={() => void handleConfirmSaveExcelRows()}
                  className="px-5 py-2 text-xs font-bold bg-[#C4D6CC] hover:bg-[#9DBBAE] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingExcelRows ? 'Menyimpan...' : 'Konfirmasi & Simpan Semua'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AI Classification Preview & Confirmation Modal */}
      {showAiPreview && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9]">
              <div>
                <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#A34257]" />
                  <span>Pratinjau Klasifikasi Produksi AI ({aiRows.length} Baris)</span>
                </h3>
                <p className="text-xs text-[#6D5854]">
                  Dikelompokkan per jenis aksesoris. Periksa status Cocok/Belum Cocok sebelum menyimpan ke database.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAiPreview(false)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {groupedAiRows.map(([cat, rows]) => (
                <div key={cat} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-[#A34257]">
                      Kategori: {cat} ({rows.length} baris)
                    </h4>
                  </div>
                  <div className="overflow-x-auto border border-[#D7CEC9] rounded-xl">
                    <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                      <thead className="bg-[#F1ECE9] text-[#6D5854]">
                        <tr>
                          <th className="py-2 px-3">Tanggal</th>
                          <th className="py-2 px-3">Karyawan</th>
                          <th className="py-2 px-3">Nama di Dokumen</th>
                          <th className="py-2 px-3">Produk Master</th>
                          <th className="py-2 px-3">Pcs</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3">Jasa / Nilai</th>
                          <th className="py-2 px-3">Hapus</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#D7CEC9]">
                        {rows.map((r) => (
                          <tr key={r.rowId}>
                            <td className="py-2 px-3">
                              <input
                                type="date"
                                value={r.date}
                                onChange={(e) =>
                                  handleUpdateAiRow(r.rowId, { date: e.target.value })
                                }
                                className="px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <select
                                value={r.matchedEmployeeId || ''}
                                onChange={(e) =>
                                  handleUpdateAiRow(r.rowId, {
                                    matchedEmployeeId: e.target.value || undefined,
                                  })
                                }
                                className="px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] max-w-[140px]"
                              >
                                <option value="">{r.employeeNameRaw} (Otomatis)</option>
                                {activeEmployees.map((emp) => (
                                  <option key={emp.id} value={emp.id}>
                                    {emp.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-3 text-[#6D5854]">{r.productNameRaw}</td>
                            <td className="py-2 px-3">
                              <select
                                value={r.matchedProductId || ''}
                                onChange={(e) =>
                                  handleUpdateAiRow(r.rowId, {
                                    matchedProductId: e.target.value || undefined,
                                  })
                                }
                                className="px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D] max-w-[190px]"
                              >
                                <option value="">-- Pilih Produk Master --</option>
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={1}
                                value={r.qty}
                                onChange={(e) =>
                                  handleUpdateAiRow(r.rowId, { qty: Number(e.target.value) || 1 })
                                }
                                className="w-16 px-2 py-1 bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <span
                                className={`px-2 py-0.5 rounded-md font-semibold ${
                                  r.matchStatus === 'cocok'
                                    ? 'bg-[#24724B]/15 text-[#24724B]'
                                    : 'bg-[#B83B44]/15 text-[#B83B44]'
                                }`}
                              >
                                {r.matchStatus === 'cocok' ? 'Cocok' : 'Tidak Cocok'}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <p className="text-[#A34257] font-semibold">
                                {formatRupiah(r.totalJasa)}
                              </p>
                              <p className="text-[10px] text-[#24724B]">
                                {formatRupiah(r.totalNilai)}
                              </p>
                            </td>
                            <td className="py-2 px-3">
                              <button
                                type="button"
                                onClick={() => handleRemoveAiRow(r.rowId)}
                                className="p-1.5 text-[#6D5854] hover:text-[#B83B44] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-[#D7CEC9] bg-[#F1ECE9]">
              <p className="text-xs text-[#6D5854]">
                Siap disimpan:{' '}
                <strong className="text-[#24724B]">
                  {aiRows.filter((r) => r.matchStatus === 'cocok').length} baris cocok
                </strong>{' '}
                (baris Tidak Cocok dilewati kecuali dipilih produk master-nya).
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAiPreview(false)}
                  className="px-4 py-2 text-xs text-[#6D5854] bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingAiRows}
                  onClick={() => void handleConfirmSaveAiRows()}
                  className="px-5 py-2 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingAiRows ? 'Menyimpan...' : 'Konfirmasi & Simpan Baris Cocok'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Production Proof Photo Lightbox */}
      {inspectRecord && inspectRecord.photoUrl && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#D7CEC9]">
              <div>
                <p className="text-sm font-bold text-[#4D2F2D]">{inspectRecord.productName}</p>
                <p className="text-xs text-[#6D5854]">
                  {inspectRecord.employeeName} · {inspectRecord.qty} pcs ({inspectRecord.date})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRecord(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <img
                src={inspectRecord.photoUrl}
                alt={inspectRecord.productName}
                className="w-full max-h-80 object-cover rounded-xl border border-[#D7CEC9]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
