import React, { useState } from 'react';
import { BookOpen, CheckSquare, Database, ShieldCheck, Smartphone, X } from 'lucide-react';

interface GuideAndSchemaModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const QA_CHECKLIST = [
  'Aktivasi akun Owner tunggal berhasil dan pendaftaran Owner kedua ditolak oleh server.',
  'Karyawan mendaftar dengan username + password, berstatus Menunggu Persetujuan hingga disetujui & diberi peran oleh Owner/Admin.',
  'Absen Masuk & Pulang hanya menerima foto kamera langsung (tanpa unggah galeri) dan merekam koordinat + akurasi GPS + tautan Google Maps.',
  'Saat jaringan dimatikan (offline), absen tersimpan ke antrean lokal dan otomatis terkirim saat online kembali.',
  'Input hasil produksi menghitung otomatis: contoh 5 pcs Bros Varian Juntai -> Jasa Rp10.000, Nilai Produksi Rp200.000.',
  'Unduh Template Excel Produk, ubah/tambah produk & manik, lalu impor kembali berhasil memperbarui Master Produk.',
  'Unggah file Excel, CSV, atau PDF (termasuk PDF hasil scan) di menu Produksi -> pratinjau AI per kategori -> simpan setelah dikonfirmasi.',
  'Tugas karyawan bisa dicentang selesai dan dilampiri foto bukti terkompresi atau tautan dokumen.',
  'Kepala Gudang menjalankan Analisis Kulakan AI sesuai filter periode dan melihat prioritas belanja +20%.',
  'Ekspor Laporan PDF, Excel Lengkap, dan Excel Bulanan (1 sheet per bulan) sesuai filter periode.',
  'Aplikasi dapat diinstal sebagai PWA di Android Chrome dan iPhone Safari (Tambahkan ke Layar Utama) via HTTPS.',
];

export const GuideAndSchemaModal: React.FC<GuideAndSchemaModalProps> = ({ isOpen, onClose }) => {
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [tab, setTab] = useState<'install' | 'checklist' | 'rls'>('install');

  if (!isOpen) return null;

  const toggleCheck = (idx: number) => {
    setChecked((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9]">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-[#A34257]" />
            <div>
              <h3 className="text-base font-bold text-[#4D2F2D]">
                Panduan Pemasangan, Skema RLS &amp; Daftar Uji Karyawan
              </h3>
              <p className="text-xs text-[#6D5854]">
                Dokumentasi resmi implementasi elcraft karyawan — elcraft aksesoris
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2 px-6 pt-4 border-b border-[#D7CEC9] pb-3">
          <button
            type="button"
            onClick={() => setTab('install')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
              tab === 'install' ? 'bg-[#F2B6C0] text-[#3B2321]' : 'bg-[#F1ECE9] text-[#6D5854]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Panduan Deploy &amp; PWA</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('rls')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
              tab === 'rls' ? 'bg-[#F2B6C0] text-[#3B2321]' : 'bg-[#F1ECE9] text-[#6D5854]'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Skema DB &amp; Keamanan RLS</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('checklist')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
              tab === 'checklist' ? 'bg-[#F2B6C0] text-[#3B2321]' : 'bg-[#F1ECE9] text-[#6D5854]'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>Daftar Uji Pra-Rilis ({Object.values(checked).filter(Boolean).length}/{QA_CHECKLIST.length})</span>
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4 text-xs text-[#4D2F2D] leading-relaxed">
          {tab === 'install' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2">
                <h4 className="font-bold text-[#A34257]">1. Persiapan Server &amp; HTTPS Wajib</h4>
                <ol className="list-decimal pl-4 space-y-1.5 text-[#6D5854]">
                  <li>
                    Pastikan variabel lingkungan di server terisi: <code className="text-[#4D2F2D]">GEMINI_API_KEY</code>,{' '}
                    <code className="text-[#4D2F2D]">AUTH_SECRET</code> (acak minimal 32 karakter), dan opsional{' '}
                    <code className="text-[#4D2F2D]">ADMIN_SETUP_CODE</code>.
                  </li>
                  <li>
                    Jalankan <code className="text-[#4D2F2D]">npm install &amp;&amp; npm run build</code> lalu jalankan produksi dengan{' '}
                    <code className="text-[#4D2F2D]">npm start</code> (HTTPS wajib di domain produksi agar kamera &amp; GPS ponsel aktif).
                  </li>
                </ol>
              </div>

              <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2">
                <h4 className="font-bold text-[#A34257]">2. Pemasangan di Android (Chrome)</h4>
                <p className="text-[#6D5854]">
                  Buka alamat HTTPS aplikasi di Chrome -&gt; ketuk tombol <strong>Instal Aplikasi</strong> di pojok kanan atas atau menu titik tiga -&gt; pilih <strong>Tambahkan ke Layar Utama / Instal Aplikasi</strong>.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2">
                <h4 className="font-bold text-[#A34257]">3. Pemasangan di iPhone / iPad (Safari)</h4>
                <p className="text-[#6D5854]">
                  Buka di browser <strong>Safari</strong> -&gt; ketuk ikon <strong>Bagikan (Share)</strong> -&gt; pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong> -&gt; ketuk <strong>Tambah</strong>.
                </p>
              </div>
            </div>
          )}

          {tab === 'rls' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2">
                <h4 className="font-bold text-[#24724B] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Skema PostgreSQL + Row Level Security Siap Pakai</span>
                </h4>
                <p className="text-[#6D5854]">
                  File SQL lengkap tersedia di <code className="text-[#4D2F2D]">database/supabase_rls_schema.sql</code> mencakup 8 tabel (
                  <code className="text-[#4D2F2D]">profiles</code>, <code className="text-[#4D2F2D]">work_locations</code>,{' '}
                  <code className="text-[#4D2F2D]">attendance_logs</code>, <code className="text-[#4D2F2D]">products</code>,{' '}
                  <code className="text-[#4D2F2D]">product_beads</code>, <code className="text-[#4D2F2D]">production_logs</code>,{' '}
                  <code className="text-[#4D2F2D]">tasks</code>, <code className="text-[#4D2F2D]">ai_usage_logs</code>) beserta:
                </p>
                <ul className="list-disc pl-4 space-y-1 text-[#6D5854]">
                  <li>Unique partial index menjamin hanya ada <strong>1 akun Owner</strong> di database.</li>
                  <li>Password di-hash aman dengan <code>scrypt</code> (bukan teks biasa).</li>
                  <li>Karyawan hanya dapat melihat &amp; menginput absensi, produksi, dan tugas miliknya sendiri.</li>
                  <li>Foto disimpan di Object Storage terkompresi dan diakses lewat URL bertanda tangan HMAC.</li>
                  <li>Seluruh pemanggilan Gemini AI dilakukan eksklusif di server dengan rate limit per pengguna.</li>
                </ul>
              </div>
            </div>
          )}

          {tab === 'checklist' && (
            <div className="space-y-2.5">
              <p className="text-[#6D5854]">
                Centang setiap skenario pengujian berikut sebelum aplikasi dibagikan ke seluruh karyawan elcraft aksesoris:
              </p>
              {QA_CHECKLIST.map((item, idx) => (
                <label
                  key={idx}
                  className="flex items-start gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] cursor-pointer hover:border-[#A34257]/50"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(checked[idx])}
                    onChange={() => toggleCheck(idx)}
                    className="w-4 h-4 mt-0.5 accent-[#24724B]"
                  />
                  <span className={checked[idx] ? 'line-through text-[#6D5854]' : 'text-[#4D2F2D]'}>
                    {idx + 1}. {item}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
