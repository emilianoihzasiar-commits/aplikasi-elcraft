import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  RefreshCw,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import type {
  ActivityItem,
  AuthUser,
  MaterialStockItem,
  PeriodFilter,
  ProcurementAnalysisResult,
  ProcurementRecord,
  ProductMaster,
  ProductionRecord,
  StockMovementRecord,
} from '../types';
import { computeBeadUsageSummary } from '../utils/brosExportImport';
import { formatRupiah, getDateRangeForFilter } from '../utils/periodFilter';
import { ProcurementLogSection, type ProcurementSubTab } from './ProcurementLogSection';

interface ProcurementAiPanelProps {
  currentUser: AuthUser;
  authToken: string;
  period: PeriodFilter;
  production: ProductionRecord[];
  products: ProductMaster[];
  materials: MaterialStockItem[];
  records: ProcurementRecord[];
  allRecords: ProcurementRecord[];
  onRecordsUpdated: (records: ProcurementRecord[]) => void;
  onMaterialsUpdated?: (materials: MaterialStockItem[]) => void;
  onActivitiesUpdated?: (activities: ActivityItem[]) => void;
  onStockMovementsUpdated?: (movements: StockMovementRecord[], total?: number) => void;
  onOpenStockTab: () => void;
  activeSubTab?: ProcurementSubTab;
  onSubTabChange?: (tab: ProcurementSubTab) => void;
}

export const ProcurementAiPanel: React.FC<ProcurementAiPanelProps> = ({
  currentUser,
  authToken,
  period,
  production,
  products,
  materials,
  records,
  allRecords,
  onRecordsUpdated,
  onMaterialsUpdated,
  onActivitiesUpdated,
  onStockMovementsUpdated,
  onOpenStockTab,
  activeSubTab,
  onSubTabChange,
}) => {
  const { label: periodLabel } = getDateRangeForFilter(period);
  const beadSummary = useMemo(
    () => computeBeadUsageSummary(production, products),
    [production, products]
  );

  const totalUsedCost = useMemo(
    () => beadSummary.reduce((s, b) => s + b.totalCost, 0),
    [beadSummary]
  );
  const totalBufferCost = useMemo(
    () => beadSummary.reduce((s, b) => s + b.estimatedPurchaseCost, 0),
    [beadSummary]
  );

  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<ProcurementAnalysisResult | null>(null);

  const handleRunProcurementAi = async () => {
    setLoadingAi(true);
    setAiError('');
    try {
      const res = await fetch('/api/ai/procurement', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          periodLabel,
          beadUsage: beadSummary,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiError(data?.error || 'Gagal menjalankan analisis kulakan AI.');
        return;
      }
      setAiResult(data as ProcurementAnalysisResult);
    } catch {
      setAiError('Gagal menghubungi layanan AI server.');
    } finally {
      setLoadingAi(false);
    }
  };

  const maxCost = Math.max(1, ...beadSummary.map((b) => b.totalCost));

  return (
    <div className="space-y-6">
      <ProcurementLogSection
        currentUser={currentUser}
        authToken={authToken}
        periodLabel={periodLabel}
        products={products}
        materials={materials}
        records={records}
        allRecords={allRecords}
        onRecordsUpdated={onRecordsUpdated}
        onMaterialsUpdated={onMaterialsUpdated}
        onActivitiesUpdated={onActivitiesUpdated}
        onStockMovementsUpdated={onStockMovementsUpdated}
        onOpenStockTab={onOpenStockTab}
        activeSubTab={activeSubTab}
        onSubTabChange={onSubTabChange}
      />

      <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
              <Boxes className="w-5 h-5 text-[#A34257]" />
              <span>Kebutuhan Manik &amp; Analisis Kulakan AI (Tim Gudang)</span>
            </h2>
            <p className="text-xs text-[#6D5854]">
              Menghitung pemakaian tiap manik dari produksi periode <strong>{periodLabel}</strong>{' '}
              ditambah saran cadangan belanja +20%.
            </p>
          </div>

          <button
            type="button"
            disabled={loadingAi || beadSummary.length === 0}
            onClick={() => void handleRunProcurementAi()}
            className="flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer disabled:opacity-50 shrink-0"
          >
            {loadingAi ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{loadingAi ? 'Menganalisis Kebutuhan...' : 'Analisis Kulakan AI (+20%)'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
            <p className="text-xs text-[#6D5854]">Total Jenis Manik Terpakai</p>
            <p className="text-xl font-bold text-[#4D2F2D] mt-1">{beadSummary.length} jenis</p>
          </div>
          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
            <p className="text-xs text-[#6D5854]">Biaya Manik Terpakai</p>
            <p className="text-xl font-bold text-[#A34257] mt-1">{formatRupiah(totalUsedCost)}</p>
          </div>
          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
            <p className="text-xs text-[#6D5854]">Estimasi Belanja (+20% Cadangan)</p>
            <p className="text-xl font-bold text-[#24724B] mt-1">
              {formatRupiah(totalBufferCost)}
            </p>
          </div>
        </div>

        {aiError && (
          <div className="p-3 rounded-xl bg-[#B83B44]/10 border border-[#B83B44]/40 text-xs text-[#B83B44]">
            {aiError}
          </div>
        )}
      </section>

      {/* AI Recommendations Result */}
      {aiResult && (
        <section className="bg-[#FAF7F5] border border-[#A34257]/50 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[#D7CEC9]">
            <div>
              <h3 className="text-base font-bold text-[#A34257] flex items-center gap-2">
                <ShoppingBag className="w-4 h-4" />
                <span>Rekomendasi Belanja Kulakan AI — {aiResult.periodLabel}</span>
              </h3>
              <p className="text-xs text-[#4D2F2D] mt-1">{aiResult.executiveSummary}</p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-[11px] text-[#6D5854]">Total Estimasi Anggaran</p>
              <p className="text-lg font-bold text-[#24724B]">
                {formatRupiah(aiResult.totalEstimatedBudget)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {aiResult.recommendations.map((rec, idx) => {
              const prioColor =
                rec.priority === 'Tinggi'
                  ? 'bg-[#B83B44]/15 text-[#B83B44] border-[#B83B44]/40'
                  : rec.priority === 'Sedang'
                  ? 'bg-[#9E630B]/15 text-[#9E630B] border-[#9E630B]/40'
                  : 'bg-[#24724B]/15 text-[#24724B] border-[#24724B]/40';
              return (
                <div
                  key={`${rec.beadName}-${idx}`}
                  className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-bold text-[#4D2F2D]">{rec.beadName}</h4>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${prioColor}`}>
                      Prioritas {rec.priority}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#6D5854]">
                      Terpakai: {rec.usedQty} {rec.unit}
                    </span>
                    <span className="text-[#A34257] font-bold">
                      Beli: {rec.recommendedQty} {rec.unit}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#24724B]">
                    Estimasi: {formatRupiah(rec.estimatedCost)}
                  </p>
                  <p className="text-[11px] text-[#6D5854] leading-relaxed">{rec.note}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Visual Cost Bar Chart & Detailed Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#4D2F2D]">Grafik Biaya Pemakaian Manik</h3>
          {beadSummary.length === 0 ? (
            <p className="text-xs text-[#6D5854] py-8 text-center">
              Belum ada produksi dengan resep manik pada periode ini.
            </p>
          ) : (
            <div className="space-y-3">
              {beadSummary.slice(0, 8).map((b) => {
                const pct = Math.max(6, Math.round((b.totalCost / maxCost) * 100));
                return (
                  <div key={`${b.beadName}-${b.unit}`} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#4D2F2D] truncate pr-2">{b.beadName}</span>
                      <span className="text-[#A34257] font-semibold shrink-0">
                        {formatRupiah(b.totalCost)}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#F1ECE9] overflow-hidden">
                      <div className="h-full bg-[#F2B6C0]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#4D2F2D]">
            Tabel Rincian Pemakaian &amp; Cadangan +20%
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                  <th className="py-2.5 px-3">Jenis Manik</th>
                  <th className="py-2.5 px-3">Terpakai</th>
                  <th className="py-2.5 px-3">Biaya Terpakai</th>
                  <th className="py-2.5 px-3">Saran Beli (+20%)</th>
                  <th className="py-2.5 px-3">Estimasi Belanja</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D7CEC9]">
                {beadSummary.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#6D5854]">
                      Tidak ada pemakaian manik pada periode ini.
                    </td>
                  </tr>
                ) : (
                  beadSummary.map((b) => (
                    <tr key={`${b.beadName}-${b.unit}`} className="hover:bg-[#F1ECE9]/60">
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#4D2F2D]">{b.beadName}</p>
                        <p className="text-[10px] text-[#6D5854] truncate max-w-[200px]">
                          Dipakai di: {b.relatedProducts.join(', ')}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-[#4D2F2D]">
                        {b.totalQtyUsed.toLocaleString('id-ID')} {b.unit}
                      </td>
                      <td className="py-2.5 px-3 text-[#A34257] font-medium">
                        {formatRupiah(b.totalCost)}
                      </td>
                      <td className="py-2.5 px-3 text-[#9E630B] font-bold">
                        {b.recommendedPurchaseQty.toLocaleString('id-ID')} {b.unit}
                      </td>
                      <td className="py-2.5 px-3 text-[#24724B] font-semibold">
                        {formatRupiah(b.estimatedPurchaseCost)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {beadSummary.length > 0 && !aiResult && (
            <p className="text-[11px] text-[#6D5854] flex items-center gap-1.5 pt-1">
              <AlertTriangle className="w-3.5 h-3.5 text-[#9E630B]" />
              <span>
                Klik tombol &ldquo;Analisis Kulakan AI (+20%)&rdquo; di atas untuk mendapatkan urutan prioritas belanja dan catatan stok dari AI.
              </span>
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
