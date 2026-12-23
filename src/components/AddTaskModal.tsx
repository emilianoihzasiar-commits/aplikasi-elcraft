import React, { useEffect, useMemo, useState } from 'react';
import type { Employee, ProductMaster, ReminderTarget, TaskPriority } from '../types';
import {
  AlertCircle,
  BellRing,
  Flag,
  PackagePlus,
  Plus,
  PlusCircle,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { getLocalDateStr } from '../utils/periodFilter';
import { FormattedNumberInput } from './FormattedNumberInput';
import { toDatetimeLocalInputValue } from '../utils/reminders';

interface DraftProductionItem {
  rowKey: string;
  productId: string;
  qty: string;
}

const CATEGORY_ORDER: Record<string, number> = {
  Bros: 0,
  Cincin: 1,
  Gelang: 2,
  Kalung: 3,
  Lainnya: 4,
};

interface AddTaskModalProps {
  isOpen: boolean;
  employees: Employee[];
  products?: ProductMaster[];
  pushActiveEmployeeIds?: string[];
  preselectedAssigneeId?: string | null;
  onClose: () => void;
  onAdd: (newTask: {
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
  }) => Promise<void> | void;
}

function createEmptyItem(index: number): DraftProductionItem {
  return {
    rowKey: `draft-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    productId: '',
    qty: '1',
  };
}

export const AddTaskModal: React.FC<AddTaskModalProps> = ({
  isOpen,
  employees,
  products = [],
  pushActiveEmployeeIds = [],
  preselectedAssigneeId,
  onClose,
  onAdd,
}) => {
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [deadline, setDeadline] = useState(getLocalDateStr());
  const [productionItems, setProductionItems] = useState<DraftProductionItem[]>(() => [
    createEmptyItem(0),
  ]);
  const [productSearch, setProductSearch] = useState('');

  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderAt, setReminderAt] = useState(() => toDatetimeLocalInputValue());
  const [reminderChannelPush, setReminderChannelPush] = useState(true);
  const [reminderTarget, setReminderTarget] = useState<ReminderTarget>('assignee');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setProductSearch('');
    setReminderAt(toDatetimeLocalInputValue());
    const list = activeEmployees.length > 0 ? activeEmployees : employees;
    if (preselectedAssigneeId && list.some((e) => e.id === preselectedAssigneeId)) {
      setAssigneeId(preselectedAssigneeId);
    } else {
      setAssigneeId((prev) => (prev && list.some((e) => e.id === prev) ? prev : list[0]?.id || ''));
    }
  }, [isOpen, preselectedAssigneeId, activeEmployees, employees]);

  const selectableEmployees = activeEmployees.length > 0 ? activeEmployees : employees;
  const selectedEmployee = useMemo(
    () => selectableEmployees.find((e) => e.id === assigneeId) || null,
    [selectableEmployees, assigneeId]
  );
  const isProductionAssignee = selectedEmployee?.userRole === 'produksi';

  const productOptions = useMemo(
    () => [...products].sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [products]
  );

  const productMap = useMemo(() => {
    const map = new Map<string, ProductMaster>();
    for (const prod of products) map.set(prod.id, prod);
    return map;
  }, [products]);

  const filteredProductOptions = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return productOptions;
    return productOptions.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
    );
  }, [productOptions, productSearch]);

  const groupProductsByCategory = (list: ProductMaster[]): Array<[string, ProductMaster[]]> => {
    const groups = new Map<string, ProductMaster[]>();
    for (const prod of list) {
      const cat = prod.category || 'Lainnya';
      const arr = groups.get(cat) || [];
      arr.push(prod);
      groups.set(cat, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => {
      const oa = CATEGORY_ORDER[a[0]] ?? 99;
      const ob = CATEGORY_ORDER[b[0]] ?? 99;
      if (oa !== ob) return oa - ob;
      return a[0].localeCompare(b[0], 'id');
    });
  };

  const totalProductionQty = useMemo(
    () =>
      productionItems.reduce((sum, row) => {
        const n = Number(row.qty);
        return sum + (row.productId && productMap.has(row.productId) && Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
      }, 0),
    [productionItems, productMap]
  );

  const filledItemCount = useMemo(
    () =>
      productionItems.filter((row) => {
        const n = Number(row.qty);
        return Boolean(row.productId && productMap.has(row.productId) && Number.isFinite(n) && n > 0);
      }).length,
    [productionItems, productMap]
  );

  const maxProductionRows = Math.min(50, productOptions.length);

  if (!isOpen) return null;

  const handleItemProductChange = (rowKey: string, productId: string) => {
    setProductionItems((prev) =>
      prev.map((row) => (row.rowKey === rowKey ? { ...row, productId } : row))
    );
  };

  const handleItemQtyChange = (rowKey: string, value: string) => {
    setProductionItems((prev) =>
      prev.map((row) => (row.rowKey === rowKey ? { ...row, qty: value } : row))
    );
  };

  const handleAddItemRow = () => {
    if (productionItems.length >= maxProductionRows) return;
    setProductionItems((prev) => [...prev, createEmptyItem(prev.length)]);
  };

  const handleRemoveItemRow = (rowKey: string) => {
    setProductionItems((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.rowKey !== rowKey)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!assigneeId) {
      setErrorMsg('Pilih karyawan penerima tugas terlebih dahulu.');
      return;
    }

    let cleanedItems: Array<{ productId?: string; productName: string; qty: number }> | undefined;
    if (isProductionAssignee) {
      if (productOptions.length === 0) {
        setErrorMsg('Belum ada data produk. Tambahkan produk terlebih dahulu di menu Produk & Manik.');
        return;
      }
      const selectedRows = productionItems.filter((r) => r.productId !== '');
      if (selectedRows.length === 0) {
        setErrorMsg('Pilih minimal 1 produk dari daftar dan masukkan jumlah pcs.');
        return;
      }
      const seenIds = new Set<string>();
      const parsed: Array<{ productId?: string; productName: string; qty: number }> = [];
      for (let i = 0; i < selectedRows.length; i += 1) {
        const row = selectedRows[i];
        const product = productMap.get(row.productId);
        if (!product) {
          setErrorMsg('Produk yang dipilih tidak ditemukan di daftar Master Produk.');
          return;
        }
        if (seenIds.has(product.id)) {
          setErrorMsg(`Produk "${product.name}" dipilih lebih dari sekali. Gabungkan jumlah pcs-nya.`);
          return;
        }
        seenIds.add(product.id);
        const qtyNum = Number(row.qty);
        if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
          setErrorMsg(`Jumlah pcs untuk "${product.name}" harus lebih dari 0.`);
          return;
        }
        parsed.push({
          productId: product.id,
          productName: product.name,
          qty: Math.round(qtyNum),
        });
      }
      cleanedItems = parsed;
    } else if (!title.trim()) {
      setErrorMsg('Judul tugas wajib diisi.');
      return;
    }

    if (reminderEnabled && (!reminderAt || Number.isNaN(Date.parse(reminderAt)))) {
      setErrorMsg('Pilih tanggal dan jam pengingat yang valid.');
      return;
    }

    const finalTitle = isProductionAssignee
      ? cleanedItems
        ? `Produksi: ${cleanedItems.map((it) => `${it.productName} ${it.qty}`).join(', ')}`.slice(
            0,
            140
          )
        : ''
      : title.trim();

    setSubmitting(true);
    try {
      await onAdd({
        title: finalTitle,
        description: description.trim() || undefined,
        assigneeId,
        priority,
        deadline,
        productionItems: cleanedItems,
        reminderEnabled,
        reminderAt: reminderEnabled ? new Date(reminderAt).toISOString() : undefined,
        reminderChannelPush,
        reminderChannelWhatsapp: false,
        reminderTarget,
      });
      setTitle('');
      setDescription('');
      setPriority('Medium');
      setProductSearch('');
      setProductionItems([createEmptyItem(0)]);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan tugas. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs overflow-y-auto">
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9] shrink-0">
          <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
            <PlusCircle className="w-5 h-5 text-[#A34257]" />
            <span>{isProductionAssignee ? 'Tambah Tugas Produksi' : 'Tambah Tugas Karyawan'}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4 overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
                Ditugaskan Kepada
              </label>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none focus:border-[#A34257]"
                required
              >
                {selectableEmployees.length === 0 ? (
                  <option value="">Belum ada karyawan aktif</option>
                ) : (
                  selectableEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} — {emp.userRole === 'produksi' ? 'Produksi · ' : ''}
                      {emp.department}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
                Tenggat Waktu
              </label>
              <input
                type="date"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none focus:border-[#A34257]"
              />
            </div>
          </div>

          {isProductionAssignee && (
            <div className="p-3.5 rounded-xl bg-[#F2B6C0]/20 border border-[#A34257]/30 space-y-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#4D2F2D] flex items-center gap-1.5">
                    <PackagePlus className="w-3.5 h-3.5 text-[#A34257]" />
                    <span>Daftar Produk yang Harus Dibuat</span>
                  </label>
                  <span className="text-[11px] font-semibold text-[#A34257] tabular-nums">
                    {filledItemCount} produk · {totalProductionQty} pcs
                  </span>
                </div>

                {productOptions.length === 0 ? (
                  <div className="flex items-start gap-2 rounded-xl bg-[#FAF7F5] border border-[#9E630B]/35 px-3 py-2.5 text-[11px] text-[#9E630B]">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Belum ada data produk di menu <strong>Produk &amp; Manik</strong>. Tambahkan
                      produk terlebih dahulu agar dapat dipilih untuk tugas produksi.
                    </span>
                  </div>
                ) : (
                  <>
                    {productOptions.length > 10 && (
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                          placeholder="Cari pilihan produk..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      {productionItems.map((row, idx) => {
                        const selectedInOtherRows = new Set(
                          productionItems
                            .filter((other) => other.rowKey !== row.rowKey && other.productId)
                            .map((other) => other.productId)
                        );
                        const currentSelected = row.productId ? productMap.get(row.productId) : undefined;
                        const rowOptions =
                          currentSelected &&
                          !filteredProductOptions.some((p) => p.id === currentSelected.id)
                            ? [currentSelected, ...filteredProductOptions]
                            : filteredProductOptions;
                        const grouped = groupProductsByCategory(rowOptions);
                        const useGroups = grouped.length > 1;

                        return (
                          <div key={row.rowKey} className="flex items-center gap-2">
                            <select
                              value={row.productId}
                              onChange={(e) => handleItemProductChange(row.rowKey, e.target.value)}
                              aria-label={`Pilih produk baris ${idx + 1}`}
                              className="flex-1 min-w-0 px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                            >
                              <option value="">-- Pilih produk --</option>
                              {useGroups
                                ? grouped.map(([category, items]) => (
                                    <optgroup key={category} label={category}>
                                      {items.map((prod) => {
                                        const isTaken = selectedInOtherRows.has(prod.id);
                                        return (
                                          <option key={prod.id} value={prod.id} disabled={isTaken}>
                                            {prod.name}
                                            {isTaken ? ' (sudah dipilih)' : ''}
                                          </option>
                                        );
                                      })}
                                    </optgroup>
                                  ))
                                : rowOptions.map((prod) => {
                                    const isTaken = selectedInOtherRows.has(prod.id);
                                    return (
                                      <option key={prod.id} value={prod.id} disabled={isTaken}>
                                        {prod.name}
                                        {isTaken ? ' (sudah dipilih)' : ''}
                                      </option>
                                    );
                                  })}
                            </select>
                            <div className="flex items-center bg-[#FAF7F5] border border-[#D7CEC9] focus-within:border-[#A34257] rounded-xl px-2.5 py-2 w-24 shrink-0">
                              <FormattedNumberInput
                                value={row.qty}
                                onValueChange={(val) => handleItemQtyChange(row.rowKey, val)}
                                className="w-full text-xs text-right font-semibold text-[#4D2F2D] bg-transparent outline-none tabular-nums"
                                aria-label={`Jumlah produk baris ${idx + 1}`}
                              />
                              <span className="text-[10px] text-[#6D5854] ml-1 shrink-0">pcs</span>
                            </div>
                            {productionItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveItemRow(row.rowKey)}
                                className="p-2 text-[#6D5854] hover:text-[#B83B44] hover:bg-[#FAF7F5] rounded-lg cursor-pointer shrink-0"
                                title="Hapus baris produk"
                                aria-label="Hapus baris produk"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={handleAddItemRow}
                      disabled={productionItems.length >= maxProductionRows}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#A34257] bg-[#FAF7F5] border border-[#A34257]/35 hover:bg-[#F2B6C0]/25 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah Produk Lain</span>
                    </button>
                    <p className="text-[10px] text-[#6D5854]">
                      Pilihan produk diambil langsung dari menu <strong>Produk &amp; Manik</strong>{' '}
                      agar harga jasa &amp; nilai produksi otomatis terhitung saat ACC.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}

          {!isProductionAssignee && (
            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
                Judul Tugas
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Packing 25 pcs Bros Juntai order Reseller"
                className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
              Instruksi / Catatan (Opsional)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                isProductionAssignee
                  ? 'Contoh: Pakai warna pastel, taruh di rak QC setelah selesai...'
                  : 'Rincian pekerjaan atau target hasil...'
              }
              className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#6D5854] mb-1.5">
              Tingkat Prioritas
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['Low', 'Medium', 'High'] as TaskPriority[]).map((p) => {
                const isSelected = priority === p;
                const label = p === 'Low' ? 'Rendah' : p === 'Medium' ? 'Sedang' : 'Tinggi';
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl border text-xs font-medium cursor-pointer ${
                      isSelected
                        ? 'bg-[#F2B6C0]/30 border-[#A34257] text-[#A34257]'
                        : 'bg-[#F1ECE9] border-[#D7CEC9] text-[#6D5854]'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Reminder Schedule Section */}
          <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-bold text-[#4D2F2D]">
                <BellRing className="w-4 h-4 text-[#A34257]" />
                <span>Buat Pengingat (Notifikasi HP)</span>
              </span>
              <input
                type="checkbox"
                checked={reminderEnabled}
                onChange={(e) => setReminderEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#A34257]"
              />
            </label>

            {reminderEnabled && (
              <div className="space-y-2.5 pt-1 border-t border-[#D7CEC9]">
                <div>
                  <label className="block text-[11px] font-medium text-[#6D5854] mb-1">
                    Tanggal &amp; Jam Pengingat
                  </label>
                  <input
                    type="datetime-local"
                    value={reminderAt}
                    onChange={(e) => setReminderAt(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-3 text-[11px]">
                  <label className="inline-flex items-center gap-1.5 text-[#4D2F2D] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reminderChannelPush}
                      onChange={(e) => setReminderChannelPush(e.target.checked)}
                      className="accent-[#A34257]"
                    />
                    <Smartphone className="w-3.5 h-3.5 text-[#A34257]" />
                    <span>Push &amp; Pop-Up HP</span>
                  </label>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#6D5854] mb-1">
                    Penerima Pengingat (Notif HP)
                  </label>
                  <select
                    value={reminderTarget}
                    onChange={(e) => setReminderTarget(e.target.value as ReminderTarget)}
                    className="w-full px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
                  >
                    <option value="assignee">HP Karyawan Penerima (Push &amp; Pop-Up)</option>
                    <option value="both">Keduanya (HP Karyawan &amp; Owner)</option>
                    <option value="owner">HP Owner / Admin Saja</option>
                  </select>
                  {assigneeId &&
                    (isProductionAssignee ||
                      reminderTarget === 'assignee' ||
                      reminderTarget === 'both') &&
                    (() => {
                      const selectedEmp = selectableEmployees.find((e) => e.id === assigneeId);
                      if (selectedEmp?.notificationsEnabled === false) {
                        return (
                          <p className="text-[10px] mt-1 font-semibold text-[#B83B44]">
                            Notifikasi HP untuk karyawan ini sedang dimatikan — Push &amp; Pop-Up
                            tidak akan dikirim ke HP-nya kecuali diaktifkan kembali.
                          </p>
                        );
                      }
                      return (
                        <p
                          className={`text-[10px] mt-1 font-medium ${
                            pushActiveEmployeeIds.includes(assigneeId)
                              ? 'text-[#24724B]'
                              : 'text-[#9E630B]'
                          }`}
                        >
                          {pushActiveEmployeeIds.includes(assigneeId)
                            ? 'Perangkat HP karyawan ini sudah aktif menerima Push Notif.'
                            : 'Karyawan ini belum mengaktifkan Push HP (tetap akan menerima Pop-Up saat membuka aplikasi).'}
                          {isProductionAssignee && reminderChannelPush
                            ? ' Sesama karyawan produksi aktif juga akan menerima notifikasi info (hanya lihat).'
                            : ''}
                        </p>
                      );
                    })()}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#6D5854] bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                selectableEmployees.length === 0 ||
                (isProductionAssignee && productOptions.length === 0)
              }
              className="px-5 py-2 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-xl cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : 'Kirim Tugas'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
