import React, { useState } from 'react';
import {
  BookOpen,
  LogOut,
  Menu,
  Plus,
  Radio,
  UserPlus,
  X,
} from 'lucide-react';
import type { AuthUser, UserRole } from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { ElcraftLogo } from './ElcraftLogo';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  currentUser: AuthUser;
  realtimeConnected: boolean;
  offlineQueueCount: number;
  pendingAccCount?: number;
  pendingProcurementCount?: number;
  lowStockCount?: number;
  myViolationPoints?: number;
  onOpenAddTask: () => void;
  onOpenAddEmployee?: () => void;
  onOpenGuide: () => void;
  onLogout: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  produksi: 'Tim Produksi',
  konten: 'Tim Konten',
  gudang: 'Tim Gudang',
};

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  currentUser,
  realtimeConnected,
  offlineQueueCount,
  pendingAccCount = 0,
  pendingProcurementCount = 0,
  lowStockCount = 0,
  myViolationPoints = 0,
  onOpenAddTask,
  onOpenAddEmployee,
  onOpenGuide,
  onLogout,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const canSeeProcurement = isManager || currentUser.role === 'gudang';

  const navItems = [
    ...(isManager
      ? [
          { id: 'dashboard', label: 'Beranda' },
          { id: 'karyawan', label: 'Karyawan' },
        ]
      : []),
    { id: 'absensi', label: 'Absensi' },
    { id: 'produksi', label: 'Produksi' },
    { id: 'produk', label: 'Produk & Manik' },
    ...(canSeeProcurement ? [{ id: 'kulakan', label: 'Kulakan AI' }] : []),
    { id: 'tugas', label: 'Tugas' },
    ...(!isManager ? [{ id: 'poin', label: 'Poin Saya' }] : []),
    ...(isManager ? [{ id: 'kalender', label: 'Kalender' }] : []),
    { id: 'aktivitas', label: 'Aktivitas' },
  ];

  return (
    <header className="sticky top-0 z-40 w-full bg-[#E3DEDB]/95 backdrop-blur-md border-b border-[#D7CEC9] pt-[var(--safe-top)] pl-[var(--safe-left)] pr-[var(--safe-right)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-4 h-16 sm:h-18">
          {/* Brand Logo */}
          <div className="flex items-center gap-2.5 shrink-0">
            <ElcraftLogo size="md" />
            <button
              type="button"
              onClick={() => setActiveTab(isManager ? 'dashboard' : 'absensi')}
              className="text-left cursor-pointer group"
            >
              <span className="block text-base sm:text-lg font-bold tracking-tight text-[#4D2F2D] group-hover:text-[#A34257] transition-colors whitespace-nowrap leading-tight">
                elcraft karyawan
              </span>
              <span className="block text-[10px] text-[#6D5854] leading-tight">
                elcraft aksesoris
              </span>
            </button>
          </div>

          {/* Desktop Nav */}
          <nav className="hidden lg:flex items-center gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'text-[#A34257] bg-[#FAF7F5] border border-[#D7CEC9] font-semibold'
                      : 'text-[#6D5854] hover:text-[#8C3448] hover:bg-[#FAF7F5]/50'
                  }`}
                >
                  {item.label}
                  {item.id === 'produk' && canSeeProcurement && lowStockCount > 0 && (
                    <span
                      title={`${lowStockCount} bahan stok habis / menipis`}
                      className="ml-1.5 px-1.5 py-0.5 rounded bg-[#9E630B] text-white text-[10px] font-bold tabular-nums"
                    >
                      {lowStockCount}
                    </span>
                  )}
                  {item.id === 'kulakan' && pendingProcurementCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#B83B44] text-white text-[10px] font-bold tabular-nums">
                      {pendingProcurementCount}
                    </span>
                  )}
                  {item.id === 'tugas' && pendingAccCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#A34257] text-white text-[10px] font-bold tabular-nums">
                      {pendingAccCount}
                    </span>
                  )}
                  {item.id === 'poin' && myViolationPoints > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#B83B44] text-white text-[10px] font-bold tabular-nums">
                      -{myViolationPoints}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Desktop Right Controls */}
          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium border ${
                realtimeConnected
                  ? 'bg-[#24724B]/10 border-[#24724B]/30 text-[#24724B]'
                  : 'bg-[#9E630B]/10 border-[#9E630B]/30 text-[#9E630B]'
              }`}
              title="Status koneksi sinkronisasi real-time"
            >
              <Radio className="w-3 h-3" />
              <span>{realtimeConnected ? 'Live' : 'Sync'}</span>
              {offlineQueueCount > 0 && <span>({offlineQueueCount})</span>}
            </span>

            <button
              type="button"
              onClick={onOpenGuide}
              className="p-2 text-[#6D5854] hover:text-[#A34257] bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg cursor-pointer"
              title="Panduan Pemasangan, Skema RLS & Daftar Uji"
            >
              <BookOpen className="w-4 h-4" />
            </button>

            <PWAInstallButton variant="navbar" />

            {isManager && (
              <button
                type="button"
                onClick={onOpenAddTask}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tugas Baru</span>
              </button>
            )}

            <div className="flex items-center gap-2 pl-2 border-l border-[#D7CEC9]">
              <img
                src={currentUser.avatarUrl}
                alt={currentUser.name}
                className="w-8 h-8 rounded-full object-cover ring-2 ring-[#A34257]/70 shrink-0"
              />
              <div className="text-left leading-tight max-w-[115px]">
                <p className="text-xs font-semibold text-[#4D2F2D] truncate">{currentUser.name}</p>
                <p className="text-[10px] text-[#A34257] font-medium truncate">
                  {ROLE_LABELS[currentUser.role]}
                </p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="p-2 text-[#6D5854] hover:text-[#B83B44] bg-[#FAF7F5] border border-[#D7CEC9] rounded-lg cursor-pointer"
                title="Keluar"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mobile Buttons */}
          <div className="flex items-center gap-2 lg:hidden">
            {!isManager && myViolationPoints > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('poin');
                  setMobileMenuOpen(false);
                }}
                className="px-2.5 py-2 text-xs font-bold text-white bg-[#B83B44] rounded-lg cursor-pointer tabular-nums"
                aria-label={`Poin pelanggaran saya: -${myViolationPoints}`}
              >
                -{myViolationPoints} poin
              </button>
            )}
            {isManager && (
              <button
                type="button"
                onClick={onOpenAddTask}
                className="p-2.5 text-[#4D2F2D] bg-[#F2B6C0] rounded-lg cursor-pointer"
                aria-label="Tambah Tugas"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2.5 rounded-lg bg-[#FAF7F5] border border-[#D7CEC9] text-[#4D2F2D] cursor-pointer"
              aria-label="Menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-b border-[#D7CEC9] bg-[#FAF7F5] px-4 pt-3 pb-[calc(1.25rem+var(--safe-bottom))] space-y-2 max-h-[calc(100dvh-4.5rem-var(--safe-top))] overflow-y-auto">
          <div className="flex items-center justify-between pb-3 mb-2 border-b border-[#D7CEC9]">
            <div className="flex items-center gap-2.5">
              <img
                src={currentUser.avatarUrl}
                alt={currentUser.name}
                className="w-9 h-9 rounded-full object-cover ring-2 ring-[#A34257]/70"
              />
              <div>
                <p className="text-sm font-semibold text-[#4D2F2D]">{currentUser.name}</p>
                <p className="text-xs text-[#A34257]">
                  {ROLE_LABELS[currentUser.role]} · @{currentUser.username}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B83B44] bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold text-left ${
                    isActive
                      ? 'text-[#4D2F2D] bg-[#F2B6C0]'
                      : 'text-[#3B2321] bg-[#F1ECE9] border border-[#D7CEC9]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.id === 'produk' && canSeeProcurement && lowStockCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#9E630B] text-white text-[10px] font-bold tabular-nums">
                      {lowStockCount}
                    </span>
                  )}
                  {item.id === 'kulakan' && pendingProcurementCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#B83B44] text-white text-[10px] font-bold tabular-nums">
                      {pendingProcurementCount}
                    </span>
                  )}
                  {item.id === 'tugas' && pendingAccCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#A34257] text-white text-[10px] font-bold tabular-nums">
                      {pendingAccCount}
                    </span>
                  )}
                  {item.id === 'poin' && myViolationPoints > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#B83B44] text-white text-[10px] font-bold tabular-nums">
                      -{myViolationPoints}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {isManager && onOpenAddEmployee && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAddEmployee();
              }}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] cursor-pointer transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>Tambah Karyawan</span>
            </button>
          )}

          <div className="pt-2 border-t border-[#D7CEC9]">
            <PWAInstallButton variant="mobile" />
          </div>
        </div>
      )}
    </header>
  );
};
