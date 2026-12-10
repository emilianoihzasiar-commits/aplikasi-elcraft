-- ============================================================================
-- BROS KINERJA (BROS ACCESSORIES) — SKEMA DATABASE POSTGRESQL / SUPABASE + RLS
-- ============================================================================
-- Aturan Utama:
-- 1. Peran dibatasi hanya: owner (maks 1 akun), admin, produksi, konten, gudang.
-- 2. Karyawan yang baru mendaftar berstatus 'pending' hingga disetujui Owner/Admin.
-- 3. Semua tabel mengaktifkan Row Level Security (RLS).
-- 4. Foto disimpan di Storage Bucket terpisah ('attendance-photos', 'work-proofs').
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. ENUM TYPES
do $$ begin
  create type app_role as enum ('owner', 'admin', 'produksi', 'konten', 'gudang');
exception when duplicate_object then null; end $$;

do $$ begin
  create type approval_status as enum ('pending', 'active', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type attendance_type as enum ('masuk', 'pulang');
exception when duplicate_object then null; end $$;

do $$ begin
  create type product_category as enum ('Bros', 'Cincin', 'Gelang', 'Kalung', 'Lainnya');
exception when duplicate_object then null; end $$;

do $$ begin
  create type task_status as enum ('proses', 'selesai', 'terlambat');
exception when duplicate_object then null; end $$;

-- 2. TABEL PROFIL PENGGUNA / KARYAWAN
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (char_length(username) between 3 and 32),
  full_name text not null,
  user_role app_role not null default 'produksi',
  account_status approval_status not null default 'pending',
  job_title text not null default 'Anggota Tim',
  department text not null default 'Tim Produksi',
  phone text default '-',
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Batasi maksimal HANYA SATU akun Owner
create unique index if not exists idx_single_owner_account
  on public.profiles (user_role)
  where user_role = 'owner';

-- 3. PENGATURAN LOKASI KERJA (GEOFENCE OPSIONAL)
create table if not exists public.work_locations (
  id serial primary key,
  location_name text not null default 'Workshop Bros Accessories',
  latitude double precision not null,
  longitude double precision not null,
  radius_meters integer not null default 150 check (radius_meters >= 20),
  enforce_radius boolean not null default false,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

-- 4. ABSENSI (GPS + SELFIE KAMERA LANGSUNG)
create table if not exists public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  attendance_type attendance_type not null,
  recorded_at timestamptz not null default now(),
  work_date date not null default current_date,
  latitude double precision not null,
  longitude double precision not null,
  accuracy_meters integer not null check (accuracy_meters >= 0),
  distance_meters integer,
  within_radius boolean not null default true,
  photo_storage_path text not null,
  source text not null default 'live' check (source in ('live', 'offline-sync'))
);

-- 5. MASTER PRODUK & RINCIAN MANIK-MANIK
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  name text not null,
  category product_category not null default 'Bros',
  jasa_per_pcs integer not null check (jasa_per_pcs >= 0),
  nilai_jual_per_pcs integer not null check (nilai_jual_per_pcs >= 0),
  biaya_bahan_per_pcs integer not null default 0 check (biaya_bahan_per_pcs >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_beads (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  bead_name text not null,
  unit text not null default 'butir',
  qty_per_pcs numeric(10, 2) not null check (qty_per_pcs > 0),
  price_per_bead integer not null check (price_per_bead >= 0)
);

-- 6. HASIL PRODUKSI HARIAN
create table if not exists public.production_logs (
  id uuid primary key default gen_random_uuid(),
  work_date date not null default current_date,
  recorded_at timestamptz not null default now(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  qty integer not null check (qty > 0),
  jasa_per_pcs integer not null,
  nilai_jual_per_pcs integer not null,
  total_jasa integer generated always as (qty * jasa_per_pcs) stored,
  total_nilai integer generated always as (qty * nilai_jual_per_pcs) stored,
  total_biaya_bahan integer not null default 0,
  attendance_id uuid references public.attendance_logs(id),
  proof_photo_path text,
  notes text,
  source text not null default 'manual' check (source in ('manual', 'ai-import'))
);

-- 7. TUGAS KARYAWAN (TO-DO)
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  assignee_id uuid not null references public.profiles(id) on delete cascade,
  priority text not null default 'Medium' check (priority in ('Low', 'Medium', 'High')),
  deadline date not null,
  status task_status not null default 'proses',
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  proof_photo_path text,
  proof_link text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- 8. LOG KULAKAN & AUDIT AI
create table if not exists public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- FUNGSI PEMBANTU & ROW LEVEL SECURITY (RLS)
-- ============================================================================

create or replace function public.is_active_staff()
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and account_status = 'active'
  );
$$;

create or replace function public.has_role(allowed_roles app_role[])
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and account_status = 'active'
      and user_role = any(allowed_roles)
  );
$$;

-- Aktifkan RLS di seluruh tabel
alter table public.profiles enable row level security;
alter table public.work_locations enable row level security;
alter table public.attendance_logs enable row level security;
alter table public.products enable row level security;
alter table public.product_beads enable row level security;
alter table public.production_logs enable row level security;
alter table public.tasks enable row level security;
alter table public.ai_usage_logs enable row level security;

-- Kebijakan PROFILES
create policy "profiles_read_own_or_managers" on public.profiles
  for select using (
    id = auth.uid() or public.has_role(array['owner','admin']::app_role[])
  );

create policy "profiles_insert_self_pending_only" on public.profiles
  for insert with check (
    id = auth.uid()
    and account_status = 'pending'
    and user_role <> 'owner'
  );

create policy "profiles_admin_owner_manage" on public.profiles
  for update using (public.has_role(array['owner','admin']::app_role[]));

-- Kebijakan WORK LOCATIONS
create policy "work_locations_read_active" on public.work_locations
  for select using (public.is_active_staff());

create policy "work_locations_manage_managers" on public.work_locations
  for all using (public.has_role(array['owner','admin']::app_role[]));

-- Kebijakan ATTENDANCE LOGS
create policy "attendance_read_own_or_managers" on public.attendance_logs
  for select using (
    employee_id = auth.uid() or public.has_role(array['owner','admin']::app_role[])
  );

create policy "attendance_insert_self_only" on public.attendance_logs
  for insert with check (
    employee_id = auth.uid() and public.is_active_staff()
  );

-- Kebijakan PRODUCTS & PRODUCT BEADS
create policy "products_read_active" on public.products
  for select using (public.is_active_staff());

create policy "products_write_owner_admin_gudang" on public.products
  for all using (public.has_role(array['owner','admin','gudang']::app_role[]));

create policy "beads_read_active" on public.product_beads
  for select using (public.is_active_staff());

create policy "beads_write_owner_admin_gudang" on public.product_beads
  for all using (public.has_role(array['owner','admin','gudang']::app_role[]));

-- Kebijakan PRODUCTION LOGS
create policy "production_read_own_or_managers_gudang" on public.production_logs
  for select using (
    employee_id = auth.uid()
    or public.has_role(array['owner','admin','gudang']::app_role[])
  );

create policy "production_insert_produksi_or_managers" on public.production_logs
  for insert with check (
    (employee_id = auth.uid() and public.has_role(array['produksi','owner','admin']::app_role[]))
    or public.has_role(array['owner','admin']::app_role[])
  );

-- Kebijakan TASKS
create policy "tasks_read_assigned_or_managers" on public.tasks
  for select using (
    assignee_id = auth.uid() or public.has_role(array['owner','admin']::app_role[])
  );

create policy "tasks_insert_delete_managers" on public.tasks
  for insert with check (public.has_role(array['owner','admin']::app_role[]));

create policy "tasks_delete_managers" on public.tasks
  for delete using (public.has_role(array['owner','admin']::app_role[]));

create policy "tasks_update_assignee_or_managers" on public.tasks
  for update using (
    assignee_id = auth.uid() or public.has_role(array['owner','admin']::app_role[])
  );

-- Kebijakan STORAGE BUCKET (Supabase Storage)
-- Bucket: 'attendance-photos' (private) dan 'work-proofs' (private)
-- Insert diizinkan untuk user terautentikasi ke folder miliknya (auth.uid() || '/%'),
-- Select foto absensi hanya untuk pemilik atau Owner/Admin.
