import React, { useEffect, useState } from 'react';
import { Camera, Eye, EyeOff, KeyRound, Save, UserPlus, X } from 'lucide-react';
import { type Employee, type Task, type UserRole } from '../types';
import { compressImageFileToDataUrl } from '../utils/periodFilter';

interface EmployeeFormModalProps {
  isOpen: boolean;
  employeeToEdit: Employee | null;
  currentUserRole: UserRole;
  authToken: string;
  onClose: () => void;
  onSaved: (employees: Employee[], tasks?: Task[]) => void;
}

const DEFAULT_AVATAR = '/src/assets/images/avatar_female_designer_1792315377800.jpg';

function roleToGroupLabel(role: UserRole): string {
  switch (role) {
    case 'produksi':
      return 'Tim Produksi';
    case 'konten':
      return 'Tim Konten';
    case 'admin':
      return 'Admin';
    case 'gudang':
      return 'Tim Gudang';
    case 'owner':
      return 'Pemilik Brand';
  }
}

export const EmployeeFormModal: React.FC<EmployeeFormModalProps> = ({
  isOpen,
  employeeToEdit,
  currentUserRole,
  authToken,
  onClose,
  onSaved,
}) => {
  const isManager = currentUserRole === 'owner' || currentUserRole === 'admin';
  const isEditingOwner = employeeToEdit?.userRole === 'owner';

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [tenure, setTenure] = useState('');
  const [userRole, setUserRole] = useState<UserRole>('produksi');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [avatarPreview, setAvatarPreview] = useState(DEFAULT_AVATAR);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setPassword('');
    setShowPassword(false);
    setPhotoDataUrl('');

    if (employeeToEdit) {
      setName(employeeToEdit.name || '');
      setAddress(employeeToEdit.address || '');
      setTenure(employeeToEdit.tenure || '');
      setUserRole(employeeToEdit.userRole || 'produksi');
      setPhone(employeeToEdit.phone === '-' ? '' : employeeToEdit.phone || '');
      setUsername(employeeToEdit.username || '');
      setAvatarPreview(employeeToEdit.avatarUrl || DEFAULT_AVATAR);
    } else {
      setName('');
      setAddress('');
      setTenure('');
      setUserRole('produksi');
      setPhone('');
      setUsername('');
      setAvatarPreview(DEFAULT_AVATAR);
    }
  }, [isOpen, employeeToEdit]);

  if (!isOpen) return null;

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const compressed = await compressImageFileToDataUrl(file, 640, 0.78);
      setPhotoDataUrl(compressed);
      setAvatarPreview(compressed);
    } catch {
      setErrorMsg('Gagal memproses foto karyawan. Pastikan file gambar valid.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!name.trim()) {
      setErrorMsg('Nama lengkap karyawan wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      const endpoint = employeeToEdit ? `/api/employees/${employeeToEdit.id}` : '/api/employees';
      const method = employeeToEdit ? 'PUT' : 'POST';

      const payload: Record<string, unknown> = {
        name: name.trim(),
        address: address.trim(),
        tenure: tenure.trim(),
        phone: phone.trim() || '-',
        status: employeeToEdit?.status === 'Cuti' ? 'Cuti' : 'Aktif',
        ...(photoDataUrl ? { photoDataUrl } : {}),
      };

      if (!isEditingOwner) {
        payload.userRole = userRole;
        payload.department = roleToGroupLabel(userRole);
      }
      payload.username = username.trim();
      if (password) {
        payload.password = password;
      }

      const res = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error || 'Gagal menyimpan data karyawan.');
        return;
      }

      onSaved(data.employees, data.tasks);
      onClose();
    } catch {
      setErrorMsg('Gagal menghubungi server. Periksa koneksi internet Anda.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#3B2321]/55 backdrop-blur-xs overflow-y-auto">
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9]">
          <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-[#A34257]" />
            <span>
              {employeeToEdit ? `Edit Data Karyawan — ${employeeToEdit.name}` : 'Tambah Karyawan Baru'}
            </span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
              {errorMsg}
            </div>
          )}

          {/* Foto Karyawan Picker */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
            <img
              src={avatarPreview}
              alt={name || 'Foto Karyawan'}
              className="w-16 h-16 rounded-full object-cover border-2 border-[#A34257] shrink-0"
            />
            <div className="flex-1 space-y-1.5">
              <p className="text-xs font-semibold text-[#4D2F2D]">Foto Karyawan</p>
              <p className="text-[11px] text-[#6D5854]">
                Unggah atau ambil foto profil karyawan (dikompres otomatis sebelum disimpan).
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#FAF7F5] hover:bg-[#D7CEC9] text-[#A34257] border border-[#A34257]/50 rounded-xl cursor-pointer">
                  <Camera className="w-3.5 h-3.5" />
                  <span>{photoDataUrl ? 'Ganti Foto Karyawan' : 'Pilih / Ambil Foto Karyawan'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handlePhotoSelect(e)}
                    className="hidden"
                  />
                </label>
                {photoDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoDataUrl('');
                      setAvatarPreview(employeeToEdit?.avatarUrl || DEFAULT_AVATAR);
                    }}
                    className="px-2.5 py-1.5 text-[11px] text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#4D2F2D] mb-1">
              Nama Karyawan <span className="text-[#B83B44]">*</span>
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Siti Aminah"
              className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Alamat</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Contoh: Jl. Melati No. 12, Jember"
              className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Masa Kerja</label>
              <input
                type="text"
                value={tenure}
                onChange={(e) => setTenure(e.target.value)}
                placeholder="Contoh: 2 Tahun 3 Bulan"
                className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Tim Karyawan</label>
              {isEditingOwner ? (
                <input
                  type="text"
                  disabled
                  value="Owner (Pemilik Tunggal)"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9]/60 border border-[#D7CEC9] rounded-xl text-[#A34257]"
                />
              ) : (
                <select
                  value={userRole}
                  onChange={(e) => setUserRole(e.target.value as UserRole)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                >
                  <option value="produksi">Tim Produksi</option>
                  <option value="konten">Tim Konten</option>
                  {isManager && <option value="admin">Admin</option>}
                  <option value="gudang">Tim Gudang</option>
                </select>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Nomor HP</label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Contoh: 081234567890"
              className="w-full px-3.5 py-2.5 text-sm bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
          </div>

          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#A34257]/35 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#A34257]">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>
                {employeeToEdit?.hasAccount
                  ? 'Akses Login (Kosongkan password jika tetap)'
                  : 'Akses Login Karyawan'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Username</label>
                <input
                  type="text"
                  autoComplete="off"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Contoh: siti.aminah"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4D2F2D] mb-1">
                  {employeeToEdit?.hasAccount ? 'Password Baru' : 'Password'}
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={employeeToEdit?.hasAccount ? 'Kosongkan jika tetap' : 'Min. 6 karakter'}
                    className="w-full pl-3 pr-9 py-2 text-xs sm:text-sm bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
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
              disabled={saving}
              className="px-5 py-2.5 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-xl cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : employeeToEdit ? 'Simpan Perubahan' : 'Simpan Karyawan'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
