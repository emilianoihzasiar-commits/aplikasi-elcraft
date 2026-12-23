import type { PeriodFilter, PeriodPreset } from '../types';

export function getLocalDateStr(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getDateRangeForFilter(filter: PeriodFilter): {
  startDate: string | null;
  endDate: string | null;
  label: string;
} {
  const now = new Date();
  const today = getLocalDateStr(now);

  switch (filter.preset) {
    case 'all':
      return { startDate: null, endDate: null, label: 'Semua Waktu' };
    case 'today':
      return { startDate: today, endDate: today, label: 'Hari Ini' };
    case 'last7': {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      return {
        startDate: getLocalDateStr(start),
        endDate: today,
        label: '7 Hari Terakhir',
      };
    }
    case 'thisMonth': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return {
        startDate: getLocalDateStr(start),
        endDate: getLocalDateStr(end),
        label: 'Bulan Ini',
      };
    }
    case 'lastMonth': {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      return {
        startDate: getLocalDateStr(start),
        endDate: getLocalDateStr(end),
        label: 'Bulan Lalu',
      };
    }
    case 'custom':
      return {
        startDate: filter.startDate || null,
        endDate: filter.endDate || null,
        label:
          filter.startDate && filter.endDate
            ? `${filter.startDate} s/d ${filter.endDate}`
            : 'Rentang Tanggal Bebas',
      };
  }
}

export function isDateInPeriod(dateStr: string, filter: PeriodFilter): boolean {
  const cleanDate = dateStr.slice(0, 10);
  const { startDate, endDate } = getDateRangeForFilter(filter);
  if (startDate && cleanDate < startDate) return false;
  if (endDate && cleanDate > endDate) return false;
  return true;
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount || 0));
}

export function getPeriodLabel(preset: PeriodPreset): string {
  switch (preset) {
    case 'all':
      return 'Semua Waktu';
    case 'today':
      return 'Hari Ini';
    case 'last7':
      return '7 Hari Terakhir';
    case 'thisMonth':
      return 'Bulan Ini';
    case 'lastMonth':
      return 'Bulan Lalu';
    case 'custom':
      return 'Rentang Bebas';
  }
}

export function compressImageFileToDataUrl(
  file: File | Blob,
  maxDimension = 960,
  quality = 0.72
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Gagal menyiapkan kompresi gambar.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Gambar tidak valid atau rusak.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}
export function formatDateTimeIndo(iso?: string, fallbackDate?: string): string {
  const formatDateOnly = (raw?: string): string => {
    const clean = (raw || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const [y, m, d] = clean.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
      }
    }
    return raw?.trim() || '-';
  };

  const candidate = (iso || '').trim();
  const hasTime =
    candidate.length > 10 && (candidate.includes('T') || /\d{1,2}:\d{2}/.test(candidate));
  if (hasTime) {
    const parsed = new Date(candidate);
    if (!Number.isNaN(parsed.getTime())) {
      const datePart = parsed.toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      const timePart = parsed
        .toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
        .replace(/\./g, ':');
      return `${datePart}, ${timePart}`;
    }
  }

  if (fallbackDate && fallbackDate.trim()) {
    return formatDateOnly(fallbackDate);
  }
  if (candidate) {
    return formatDateOnly(candidate);
  }
  return '-';
}

export function formatTimeOnlyIndo(iso?: string): string {
  const candidate = (iso || '').trim();
  const hasTime =
    candidate.length > 10 && (candidate.includes('T') || /\d{1,2}:\d{2}/.test(candidate));
  if (!hasTime) return '';
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed
    .toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    .replace(/\./g, ':');
}
