import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import type { MaterialStockItem } from '../types';

export type BarcodeLabelPresetId = 'a4_24' | 'a4_10' | 'thermal_50x30';

export interface BarcodeLabelPreset {
  id: BarcodeLabelPresetId;
  label: string;
  description: string;
  cols: number;
  rows: number;
  pageWidthMm: number;
  pageHeightMm: number;
  labelWidthMm: number;
  labelHeightMm: number;
  marginXMm: number;
  marginYMm: number;
  gapXMm: number;
  gapYMm: number;
}

export const BARCODE_LABEL_PRESETS: BarcodeLabelPreset[] = [
  {
    id: 'a4_24',
    label: 'A4 — 24 Label (3×8)',
    description: 'Cocok untuk stiker kemasan kecil / plastik zip (64×34 mm).',
    cols: 3,
    rows: 8,
    pageWidthMm: 210,
    pageHeightMm: 297,
    labelWidthMm: 64,
    labelHeightMm: 34,
    marginXMm: 7,
    marginYMm: 9.5,
    gapXMm: 2,
    gapYMm: 1,
  },
  {
    id: 'a4_10',
    label: 'A4 — 10 Label Rak (2×5)',
    description: 'Ukuran besar untuk label rak / laci gudang (96×54 mm).',
    cols: 2,
    rows: 5,
    pageWidthMm: 210,
    pageHeightMm: 297,
    labelWidthMm: 96,
    labelHeightMm: 54,
    marginXMm: 7,
    marginYMm: 9.5,
    gapXMm: 4,
    gapYMm: 2,
  },
  {
    id: 'thermal_50x30',
    label: 'Thermal 50×30 mm',
    description: 'Satu stiker per halaman untuk printer thermal barcode.',
    cols: 1,
    rows: 1,
    pageWidthMm: 50,
    pageHeightMm: 30,
    labelWidthMm: 46,
    labelHeightMm: 26,
    marginXMm: 2,
    marginYMm: 2,
    gapXMm: 0,
    gapYMm: 0,
  },
];

export interface BarcodeLabelPrintItem {
  material: MaterialStockItem;
  copies: number;
}

export interface BarcodeLabelPdfOptions {
  presetId: BarcodeLabelPresetId;
  showStoreName?: boolean;
  showUnit?: boolean;
  showNotes?: boolean;
  cutBorder?: boolean;
}

function renderBarcodeCanvasDataUrl(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const canvas = document.createElement('canvas');
  try {
    JsBarcode(canvas, trimmed, {
      format: 'CODE128',
      lineColor: '#2B1917',
      background: '#FFFFFF',
      width: 3,
      height: 76,
      displayValue: false,
      margin: 6,
    });
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function truncateText(pdf: jsPDF, text: string, maxWidthMm: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (pdf.getTextWidth(clean) <= maxWidthMm) return clean;
  let out = clean;
  while (out.length > 3 && pdf.getTextWidth(`${out}…`) > maxWidthMm) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export function generateBarcodeLabelsPdf(
  items: BarcodeLabelPrintItem[],
  options: BarcodeLabelPdfOptions
): { totalLabels: number; totalPages: number; fileName: string } {
  const preset =
    BARCODE_LABEL_PRESETS.find((p) => p.id === options.presetId) || BARCODE_LABEL_PRESETS[0];

  const expanded: MaterialStockItem[] = [];
  for (const entry of items) {
    const qty = Math.max(0, Math.min(200, Math.floor(Number(entry.copies) || 0)));
    if (qty <= 0 || !entry.material.barcode.trim()) continue;
    for (let i = 0; i < qty; i += 1) {
      expanded.push(entry.material);
    }
  }

  if (expanded.length === 0) {
    throw new Error('Tidak ada label barcode valid untuk dicetak.');
  }

  const isThermal = preset.id === 'thermal_50x30';
  const orientation = preset.pageWidthMm > preset.pageHeightMm ? 'landscape' : 'portrait';
  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: isThermal ? [preset.pageWidthMm, preset.pageHeightMm] : 'a4',
    compress: true,
  });

  const barcodeCache = new Map<string, string | null>();
  const labelsPerPage = preset.cols * preset.rows;

  const isLarge = preset.id === 'a4_10';
  const padX = isThermal ? 1.8 : isLarge ? 4.5 : 2.8;
  const padY = isThermal ? 1.5 : isLarge ? 4 : 2.4;

  const brandFontSize = isThermal ? 5.5 : isLarge ? 8 : 6.2;
  const titleFontSize = isThermal ? 6.5 : isLarge ? 11 : 7.8;
  const codeFontSize = isThermal ? 6.2 : isLarge ? 10 : 7.4;
  const metaFontSize = isThermal ? 5 : isLarge ? 8 : 6;

  expanded.forEach((mat, index) => {
    const pageIdx = Math.floor(index / labelsPerPage);
    const slotIdx = index % labelsPerPage;
    if (index > 0 && slotIdx === 0) {
      pdf.addPage(isThermal ? [preset.pageWidthMm, preset.pageHeightMm] : 'a4', orientation);
    }

    const col = slotIdx % preset.cols;
    const row = Math.floor(slotIdx / preset.cols);
    const x = preset.marginXMm + col * (preset.labelWidthMm + preset.gapXMm);
    const y = preset.marginYMm + row * (preset.labelHeightMm + preset.gapYMm);
    const w = preset.labelWidthMm;
    const h = preset.labelHeightMm;
    const innerW = w - padX * 2;
    const centerX = x + w / 2;

    if (options.cutBorder !== false) {
      pdf.setDrawColor(205, 194, 189);
      pdf.setLineWidth(0.2);
      pdf.setLineDashPattern([1, 1], 0);
      pdf.rect(x, y, w, h, 'S');
      pdf.setLineDashPattern([], 0);
    }

    let cursorY = y + padY;

    if (options.showStoreName) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(brandFontSize);
      pdf.setTextColor(163, 66, 87);
      pdf.text('elcraft aksesoris', centerX, cursorY + brandFontSize * 0.28, {
        align: 'center',
      });
      cursorY += brandFontSize * 0.48;
    }

    const fullTitle = mat.variant?.trim() ? `${mat.name} — ${mat.variant.trim()}` : mat.name;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(titleFontSize);
    pdf.setTextColor(59, 35, 33);
    pdf.text(truncateText(pdf, fullTitle, innerW), centerX, cursorY + titleFontSize * 0.34, {
      align: 'center',
    });
    cursorY += titleFontSize * 0.46 + (isThermal ? 0.6 : 1.1);

    // Reserve footer space
    const hasMetaLine = Boolean(options.showUnit || (options.showNotes && mat.notes?.trim()));
    const footerHeight = codeFontSize * 0.46 + (hasMetaLine ? metaFontSize * 0.5 + 0.8 : 0.4);
    const barcodeHeight = Math.max(7, y + h - padY - footerHeight - cursorY);

    let dataUrl = barcodeCache.get(mat.barcode);
    if (dataUrl === undefined) {
      dataUrl = renderBarcodeCanvasDataUrl(mat.barcode);
      barcodeCache.set(mat.barcode, dataUrl);
    }

    if (dataUrl) {
      pdf.addImage(dataUrl, 'PNG', x + padX, cursorY, innerW, barcodeHeight, undefined, 'FAST');
    } else {
      pdf.setDrawColor(180, 165, 160);
      pdf.rect(x + padX, cursorY, innerW, barcodeHeight, 'S');
    }

    const codeY = cursorY + barcodeHeight + codeFontSize * 0.36;
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(codeFontSize);
    pdf.setTextColor(59, 35, 33);
    pdf.text(truncateText(pdf, mat.barcode.trim(), innerW), centerX, codeY, {
      align: 'center',
    });

    if (hasMetaLine) {
      const parts: string[] = [];
      if (options.showUnit) {
        parts.push(`Satuan: ${mat.unit}`);
        if (mat.purchaseUnit && mat.conversionFactor && mat.conversionFactor > 1) {
          parts.push(`(1 ${mat.purchaseUnit}=${mat.conversionFactor} ${mat.unit})`);
        }
      }
      if (options.showNotes && mat.notes?.trim()) {
        parts.push(mat.notes.trim());
      }
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(metaFontSize);
      pdf.setTextColor(109, 88, 84);
      pdf.text(
        truncateText(pdf, parts.join(' · '), innerW),
        centerX,
        codeY + metaFontSize * 0.46 + 0.6,
        { align: 'center' }
      );
    }

    void pageIdx;
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `Label_Barcode_elcraft_${preset.id}_${stamp}.pdf`;
  pdf.save(fileName);

  return {
    totalLabels: expanded.length,
    totalPages: Math.ceil(expanded.length / labelsPerPage),
    fileName,
  };
}
