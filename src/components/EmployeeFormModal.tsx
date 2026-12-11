import React, { useEffect, useState } from 'react';
import { Camera, Eye, EyeOff, KeyRound, Save, UserPlus, X } from 'lucide-react';
import { EMPLOYEE_GROUPS, type Employee, type Task, type UserRole } from '../types';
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
  const [userRole, setUserRole] = useState<UserRole>('produksi');
  const [department, setDepartment] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [tenure, setTenure] = useState('');
  const [performanceNote, setPerformanceNote] = useState('');
  const [address, setAddress] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [avatarPreview, setAvatarPreview] = useState(DEFAULT_AVATAR);

  const [status, setStatus] = useState<'Aktif' | 'Cuti'>('Aktif');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('Workshop Pusat elcraft aksesoris');
  const [bio, setBio] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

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
      setUserRole(employeeToEdit.userRole || 'produksi');
      setDepartment(employeeToEdit.department || '');
      setJobTitle(employeeToEdit.role || '');
      setTenure(employeeToEdit.tenure || '');
      setPerformanceNote(employeeToEdit.performanceNote || '');
      setAddress(employeeToEdit.address || '');
      setAvatarPreview(employeeToEdit.avatarUrl || DEFAULT_AVATAR);
      setStatus(employeeToEdit.status === 'Cuti' ? 'Cuti' : 'Aktif');
      setPhone(employeeToEdit.phone === '-' ? '' : employeeToEdit.phone || '');
      setEmail(employeeToEdit.email || '');
      setLocation(employeeToEdit.location || 'Workshop Pusat elcraft aksesoris');
      setBio(employeeToEdit.bio || '');
      setUsername(employeeToEdit.username || '');
    } else {
      setName('');
      setUserRole('produksi');
      setDepartment('Bros (Sarangan & Lem)');
      setJobTitle('');
      setTenure('');
      setPerformanceNote('');
      setAddress('');
      setAvatarPreview(DEFAULT_AVATAR);
      setStatus('Aktif');
      setPhone('');
      setEmail('');
      setLocation('Workshop Pusat elcraft aksesoris');
      setBio('');
      setUsername('');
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
        department: department.trim(),
        jobTitle: jobTitle.trim(),
        tenure: tenure.trim(),
        performanceNote: performanceNote.trim(),
        address: address.trim(),
        status,
        phone: phone.trim() || '-',
        email: email.trim(),
        location: location.trim(),
        bio: bio.trim(),
        ...(photoDataUrl ? { photoDataUrl } : {}),
      };

      if (!isEditingOwner) {
        payload.userRole = userRole;
      }
      if (isEditingOwner || userRole === 'admin') {
        if (username.trim()) {
          payload.username = username.trim();
        }
        if (password) {
          payload.password = password;
        }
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
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden my-auto">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Peran &amp; Hak Akses</label>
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
                  <option value="gudang">Kepala Gudang</option>
                  {isManager && <option value="admin">Admin Sistem (Akses Penuh)</option>}
                </select>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Posisi Pekerjaan</label>
              <input
                type="text"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Contoh: Sarangan & Lem / Tukang WiFi / Kurir"
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Masa Bekerja</label>
              <input
                type="text"
                value={tenure}
                onChange={(e) => setTenure(e.target.value)}
                placeholder="Contoh: 2 Tahun 3 Bulan"
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1">Kelompok / Tim</label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              >
                {EMPLOYEE_GROUPS.map((group) => (
                  <option key={group} value={group}>
                    {group === 'Karyawan Lain-lain'
                      ? 'Karyawan Lain-lain (WiFi, Listrik, Perbaikan, Kurir, dll)'
                      : group}
                  </option>
                ))}
                {department && !EMPLOYEE_GROUPS.includes(department as (typeof EMPLOYEE_GROUPS)[number]) && (
                  <option value={department}>{department}</option>
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Kinerja</label>
              <input
                type="text"
                value={performanceNote}
                onChange={(e) => setPerformanceNote(e.target.value)}
                placeholder="Contoh: Sangat Baik · Teliti & tepat waktu"
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4D2F2D] mb-1">Alamat Karyawan</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Contoh: Jl. Melati No. 12, Bandung"
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1">Status Kerja</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'Aktif' | 'Cuti')}
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
              >
                <option value="Aktif">Aktif</option>
                <option value="Cuti">Cuti / Nonaktif Sementara</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1">No. HP / WhatsApp</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0812..."
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1">Lokasi Penempatan</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Workshop Pusat"
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1">Email (Opsional)</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@brosaccessories.id"
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6D5854] mb-1">Catatan / Keahlian</label>
              <input
                type="text"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Contoh: Spesialis bros juntai & payet kristal..."
                className="w-full px-3.5 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-xl text-[#4D2F2D] outline-none"
              />
            </div>
          </div>

          {/* Login Credentials Section — Only for Owner & Admin Sistem */}
          {isEditingOwner || userRole === 'admin' ? (
            <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#A34257]/35 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#A34257]">
                <KeyRound className="w-4 h-4" />
                <span>
                  {employeeToEdit?.hasAccount
                    ? 'Akun Login Owner / Admin (Kosongkan password jika tidak ingin diubah)'
                    : 'Akun Login Admin Sistem (Wajib diisi agar Admin bisa masuk aplikasi)'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#6D5854] mb-1">Username Login</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Contoh: admin.siti"
                    className="w-full px-3 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-[#6D5854] mb-1">
                    {employeeToEdit?.hasAccount ? 'Password Baru (Opsional)' : 'Password (Min. 6 karakter)'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={employeeToEdit?.hasAccount ? 'Biarkan kosong jika tetap' : 'Minimal 6 karakter'}
                      className="w-full pl-3 pr-9 py-2 text-xs bg-[#FAF7F5] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6D5854] hover:text-[#4D2F2D] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] text-xs text-[#6D5854]">
              Karyawan divisi <strong className="text-[#4D2F2D]">Tim Produksi / Konten / Gudang</strong> tidak memiliki akun login aplikasi. Data absensi, produksi, dan tugas karyawan dicatat dan dipantau oleh Owner maupun Admin Sistem.
            </div>
          )}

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
