import type { MaterialStockItem } from '../types';

export interface UnitConversionPreset {
  from: string;
  to: string;
  factor: number;
  label: string;
}

export const COMMON_UNIT_CONVERSIONS: UnitConversionPreset[] = [
  { from: 'gross', to: 'pcs', factor: 144, label: '1 gross = 144 pcs' },
  { from: 'gros', to: 'pcs', factor: 144, label: '1 gros = 144 pcs' },
  { from: 'gross', to: 'butir', factor: 144, label: '1 gross = 144 butir' },
  { from: 'lusin', to: 'pcs', factor: 12, label: '1 lusin = 12 pcs' },
  { from: 'lusin', to: 'butir', factor: 12, label: '1 lusin = 12 butir' },
  { from: 'kodi', to: 'pcs', factor: 20, label: '1 kodi = 20 pcs' },
  { from: 'rim', to: 'lembar', factor: 500, label: '1 rim = 500 lembar' },
  { from: 'kg', to: 'gram', factor: 1000, label: '1 kg = 1.000 gram' },
  { from: 'kg', to: 'g', factor: 1000, label: '1 kg = 1.000 g' },
  { from: 'kg', to: 'gr', factor: 1000, label: '1 kg = 1.000 gr' },
  { from: 'ons', to: 'gram', factor: 100, label: '1 ons = 100 gram' },
  { from: 'meter', to: 'cm', factor: 100, label: '1 meter = 100 cm' },
  { from: 'm', to: 'cm', factor: 100, label: '1 m = 100 cm' },
  { from: 'liter', to: 'ml', factor: 1000, label: '1 liter = 1.000 ml' },
  { from: 'l', to: 'ml', factor: 1000, label: '1 l = 1.000 ml' },
];

export function normalizeUnit(raw: string | undefined | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function sanitizeConversionFactor(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const clamped = Math.min(1_000_000, num);
  return Math.round(clamped * 10000) / 10000;
}

export function suggestConversionFactor(
  purchaseUnit: string | undefined | null,
  stockUnit: string | undefined | null
): number | undefined {
  const from = normalizeUnit(purchaseUnit);
  const to = normalizeUnit(stockUnit);
  if (!from || !to) return undefined;
  if (from === to) return 1;
  const match = COMMON_UNIT_CONVERSIONS.find((p) => p.from === from && p.to === to);
  return match?.factor;
}

export function roundQty(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function resolveConvertedStockQty(
  orderQty: number,
  orderUnit: string | undefined | null,
  material?: Pick<MaterialStockItem, 'unit' | 'purchaseUnit' | 'conversionFactor'> | null,
  explicitFactor?: number | null
): {
  addedQty: number;
  targetUnit: string;
  usedFactor: number;
  didConvert: boolean;
} {
  const cleanQty = Number.isFinite(Number(orderQty)) ? Math.max(0, Number(orderQty)) : 0;
  const ordUnit = String(orderUnit || '').trim();
  const targetUnit = String(material?.unit || ordUnit || 'pcs').trim();

  const ordNorm = normalizeUnit(ordUnit);
  const targetNorm = normalizeUnit(targetUnit);
  const sameUnit = !ordNorm || ordNorm === targetNorm;

  const explicit = sanitizeConversionFactor(explicitFactor);
  let factor = 1;

  if (explicit && explicit > 0) {
    factor = sameUnit && explicit === 1 ? 1 : explicit;
  } else if (!sameUnit) {
    const matFactor = sanitizeConversionFactor(material?.conversionFactor);
    const matPurchaseNorm = normalizeUnit(material?.purchaseUnit);
    if (matFactor && matFactor > 0 && (!matPurchaseNorm || matPurchaseNorm === ordNorm)) {
      factor = matFactor;
    } else {
      factor = suggestConversionFactor(ordUnit, targetUnit) || 1;
    }
  }

  const addedQty = roundQty(cleanQty * factor);
  const didConvert = factor !== 1 || (!sameUnit && factor === 1 && false);
  return {
    addedQty,
    targetUnit,
    usedFactor: factor,
    didConvert: factor !== 1,
  };
}

export function formatConversionHint(
  purchaseUnit: string | undefined | null,
  stockUnit: string | undefined | null,
  factor: number | undefined | null
): string {
  const cleanFactor = sanitizeConversionFactor(factor);
  const from = String(purchaseUnit || '').trim();
  const to = String(stockUnit || '').trim();
  if (!from || !to || !cleanFactor) return '';
  return `1 ${from} = ${cleanFactor.toLocaleString('id-ID')} ${to}`;
}
