import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  RefreshCw,
} from 'lucide-react';
import type { PeriodFilter, PeriodPreset } from '../types';
import { getDateRangeForFilter } from '../utils/periodFilter';

interface GlobalPeriodBarProps {
  period: PeriodFilter;
  onChange: (next: PeriodFilter) => void;
  onExportFullExcel: () => void;
  onExportFullPdf: () => void;
  onExportMonthlyExcel: () => void;
  isExporting?: boolean;
}

const PRESETS: Array<{ id: PeriodPreset; label: string }> = [
  { id: 'all', label: 'Semua Waktu' },
  { id: 'today', label: 'Hari Ini' },
  { id: 'last7', label: '7 Hari Terakhir' },
  { id: 'thisMonth', label: 'Bulan Ini' },
  { id: 'lastMonth', label: 'Bulan Lalu' },
  { id: 'custom', label: 'Rentang Bebas' },
];

export const GlobalPeriodBar: React.FC<GlobalPeriodBarProps> = ({
  period,
  onChange,
  onExportFullExcel,
  onExportFullPdf,
  onExportMonthlyExcel,
  isExporting = false,
}) => {
  const { label } = getDateRangeForFilter(period);
  const activePresetLabel =
    PRESETS.find((p) => p.id === period.preset)?.label || 'Semua Waktu';

  const [isPeriodOpen, setIsPeriodOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);

  const periodRef = useRef<HTMLDivElement | null>(null);
  const exportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (periodRef.current && !periodRef.current.contains(target)) {
        setIsPeriodOpen(false);
      }
      if (exportRef.current && !exportRef.current.contains(target)) {
        setIsExportOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsPeriodOpen(false);
        setIsExportOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <section
      aria-label="Filter Periode Global dan Ekspor Laporan"
      className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-3 sm:p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-3">
        {/* Compact Period Filter Trigger + Dropdown */}
        <div ref={periodRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setIsPeriodOpen((prev) => !prev);
              setIsExportOpen(false);
            }}
            aria-expanded={isPeriodOpen}
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#D7CEC9] hover:border-[#A34257]/50 rounded-xl text-[#4D2F2D] transition-all cursor-pointer min-h-[38px]"
          >
            <Calendar className="w-4 h-4 text-[#A34257] shrink-0" />
            <span className="text-[#6D5854]">Filter Periode:</span>
            <span className="text-[#A34257]">
              {period.preset === 'custom' ? label : activePresetLabel}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#6D5854] transition-transform ${
                isPeriodOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isPeriodOpen && (
            <div className="absolute left-0 top-full mt-2 w-56 bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl shadow-2xl p-1.5 z-30 space-y-1">
              {PRESETS.map((preset) => {
                const active = period.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onChange({
                        ...period,
                        preset: preset.id,
                      });
                      setIsPeriodOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-lg transition-colors cursor-pointer text-left ${
                      active
                        ? 'bg-[#F2B6C0]/30 text-[#A34257] font-semibold'
                        : 'text-[#3B2321] hover:bg-[#F1ECE9]'
                    }`}
                  >
                    <span>{preset.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-[#A34257]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Single Export Icon Button + Dropdown */}
        <div ref={exportRef} className="relative">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => {
              setIsExportOpen((prev) => !prev);
              setIsPeriodOpen(false);
            }}
            aria-label="Ekspor Laporan"
            aria-expanded={isExportOpen}
            title="Ekspor Laporan (Excel Bulanan, Excel Lengkap, PDF)"
            className="w-10 h-10 flex items-center justify-center rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] transition-all cursor-pointer disabled:opacity-50"
          >
            {isExporting ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </button>

          {isExportOpen && (
            <div className="absolute right-0 top-full mt-2 w-60 bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl shadow-2xl p-1.5 z-30 space-y-1">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setIsExportOpen(false);
                  onExportMonthlyExcel();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg transition-colors cursor-pointer text-left disabled:opacity-50"
              >
                <Layers className="w-4 h-4 text-[#A34257] shrink-0" />
                <span>Excel Bulanan (1 Sheet/Bln)</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setIsExportOpen(false);
                  onExportFullExcel();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg transition-colors cursor-pointer text-left disabled:opacity-50"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#24724B] shrink-0" />
                <span>Ekspor Excel Lengkap</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setIsExportOpen(false);
                  onExportFullPdf();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg transition-colors cursor-pointer text-left disabled:opacity-50"
              >
                <FileText className="w-4 h-4 text-[#9E630B] shrink-0" />
                <span>Ekspor PDF</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {period.preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 pt-2.5 border-t border-[#D7CEC9]">
          <div className="flex items-center gap-2">
            <label className="text-xs text-[#6D5854]" htmlFor="filter-start-date">
              Dari Tanggal:
            </label>
            <input
              id="filter-start-date"
              type="date"
              value={period.startDate}
              onChange={(e) => onChange({ ...period, startDate: e.target.value })}
              className="px-3 py-1.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-[#6D5854]" htmlFor="filter-end-date">
              Sampai Tanggal:
            </label>
            <input
              id="filter-end-date"
              type="date"
              value={period.endDate}
              onChange={(e) => onChange({ ...period, endDate: e.target.value })}
              className="px-3 py-1.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-lg text-[#4D2F2D] outline-none"
            />
          </div>
          <span className="text-xs text-[#A34257] ml-auto">
            Aktif: <strong>{label}</strong>
          </span>
        </div>
      )}
    </section>
  );
};
