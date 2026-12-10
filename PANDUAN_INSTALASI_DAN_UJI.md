# Panduan Pemasangan, Skema Database RLS & Daftar Uji — **Bros Kinerja** (`Bros Accessories`)

Aplikasi PWA pemantauan kinerja, absensi GPS + kamera langsung, produksi manik-manik, tugas karyawan, dan analisis kulakan AI dalam Bahasa Indonesia.

---

## 1. Prasyarat & Variabel Lingkungan

1. Pastikan Node.js `>= 20` atau `22` terpasang.
2. Siapkan variabel lingkungan di server (atau Secrets / Environment Variables Vercel/Cloud Run):
   - `GEMINI_API_KEY`: Kunci API Gemini untuk fitur server-side Impor Produksi AI & Analisis Kulakan AI (tidak pernah dikirim ke browser).
   - `AUTH_SECRET`: String acak rahasia minimal 32 karakter untuk menandatangani token sesi & tautan foto object storage.
   - `ADMIN_SETUP_CODE` *(opsional)*: Kode otorisasi tambahan saat aktivasi pertama akun tunggal **Owner**.
3. **HTTPS Wajib**: Kamera langsung (`getUserMedia`) dan GPS akurat (`Geolocation`) di Android Chrome dan iPhone Safari hanya berjalan pada koneksi **HTTPS** (atau `localhost` saat pengembangan).

---

## 2. Penerapan Database & Row Level Security (Supabase PostgreSQL)

1. Buka SQL Editor di proyek Supabase Anda.
2. Salin dan jalankan seluruh isi berkas **`database/supabase_rls_schema.sql`**.
3. Berkas tersebut otomatis membuat:
   - 8 tabel inti: `profiles`, `work_locations`, `attendance_logs`, `products`, `product_beads`, `production_logs`, `tasks`, `ai_usage_logs`.
   - `CREATE UNIQUE INDEX idx_single_owner_only` yang mengunci database agar **hanya ada maksimal 1 akun Owner**.
   - **Row Level Security (RLS)** aktif di seluruh tabel: karyawan biasa hanya bisa membaca/menambah miliknya sendiri, sementara Owner/Admin/Kepala Gudang memiliki hak sesuai perannya di level database.
   - Storage bucket privat `bros-media` untuk foto selfie absensi, bukti produksi, dan bukti tugas.

---

## 3. Menjalankan & Deploy Aplikasi Web (PWA)

### Mode Pengembangan Lokal
```bash
npm install
npm run dev
```
Buka `http://localhost:3000`.

### Mode Produksi (Node / Cloud Run / VPS HTTPS)
```bash
npm install
npm run build
npm start
```
Server menyajikan API Express + bundel SPA + Service Worker PWA pada port `3000` (atau `process.env.PORT`).

---

## 4. Langkah Pemasangan di HP Karyawan (PWA)

### A. Android (Google Chrome)
1. Buka alamat HTTPS aplikasi **Bros Kinerja** di Chrome.
2. Ketuk tombol **"Instal Aplikasi"** di kanan atas aplikasi (atau menu titik tiga Chrome -> **"Instal Aplikasi" / "Tambahkan ke Layar Utama"**).
3. Konfirmasi pemasangan. Ikon **Bros Kinerja** muncul di layar utama HP dengan tampilan layar penuh.

### B. iPhone / iPad (Apple Safari)
1. Pastikan membuka tautan HTTPS menggunakan browser **Safari** (bukan Chrome iOS atau browser dalam WhatsApp).
2. Ketuk ikon **Bagikan (Share)** di bagian bawah layar.
3. Gulir ke bawah lalu pilih **"Tambahkan ke Layar Utama" (Add to Home Screen)**.
4. Ketuk **"Tambah"**.

---

## 5. Daftar Uji Sebelum Dipakai Karyawan (QA Checklist)

- [ ] **Aktivasi Owner Tunggal**: Aktifkan akun Owner pertama lewat tab *Aktivasi Owner*. Pastikan tab *Aktivasi Owner* hilang dan API menolak pendaftaran Owner kedua.
- [ ] **Pendaftaran & Persetujuan Karyawan**: Daftar karyawan baru lewat tab *Daftar Karyawan* (username + password saja). Pastikan tidak bisa login sebelum Owner/Admin menyetujui dan memilih perannya (`Tim Produksi`, `Tim Konten`, `Kepala Gudang`, atau `Admin Sistem`).
- [ ] **Absensi GPS + Kamera Langsung**: Uji Absen Masuk dan Pulang. Pastikan hanya kamera langsung yang bisa dipakai (tidak ada unggah galeri), koordinat + akurasi tampil, dan Owner/Admin melihat foto + tautan Google Maps.
- [ ] **Geofence Radius & Antrean Offline**: Aktifkan batas radius workshop, uji absen di luar radius (ditolak server). Lalu matikan internet di HP/DevTools, lakukan absen (masuk antrean lokal), nyalakan internet kembali dan pastikan terkirim otomatis.
- [ ] **Master Produk & Resep Manik**: Unduh *Template Excel Produk*, tambahkan/ubah baris di Excel, lalu impor kembali. Periksa biaya bahan per pcs terhitung otomatis.
- [ ] **Input Produksi Otomatis**: Pilih `Bros Varian Juntai` (Jasa Rp2.000, Jual Rp40.000), isi `5` pcs -> pastikan tampil Rp10.000 jasa dan Rp200.000 nilai produksi. Lampirkan foto bukti kerja.
- [ ] **Impor Rekap AI (Excel / CSV / PDF / Scan)**: Unggah rekap produksi Excel/CSV/PDF (atau foto/scan PDF), periksa pengelompokan kategori `Bros`, `Cincin`, `Gelang`, `Kalung`, status `Cocok/Tidak Cocok`, lalu konfirmasi simpan.
- [ ] **Tugas Karyawan**: Owner/Admin memberi tugas ke karyawan. Karyawan mencentang selesai dan melampirkan foto bukti atau tautan dokumen.
- [ ] **Kulakan AI Kepala Gudang**: Login sebagai Kepala Gudang/Owner, pilih filter periode, klik **Analisis Kulakan AI (+20%)**, dan periksa prioritas belanja serta catatan AI.
- [ ] **Filter Periode & Ekspor**: Ganti filter periode (*Hari Ini*, *7 Hari Terakhir*, *Bulan Ini*, *Rentang Bebas*), lalu uji **Ekspor PDF**, **Ekspor Excel**, dan **Excel Bulanan (1 Sheet/Bln)**.
