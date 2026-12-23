import React, { useMemo } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, Lock } from 'lucide-react';
import {
  VIOLATION_PENALTY_PER_POINT,
  type PeriodFilter,
  type ViolationRecord,
} from '../types';
import { formatDateTimeIndo, formatRupiah, getDateRangeForFilter } from '../utils/periodFilter';

interface MyViolationsPanelProps {
  period: PeriodFilter;
  records: ViolationRecord[];
  allRecords: ViolationRecord[];
}

export const MyViolationsPanel: React.FC<MyViolationsPanelProps> = ({
  period,
  records,
  allRecords,
}) => {
  const { label: periodLabel } = getDateRangeForFilter(period);

  const totalPoints = useMemo(() => records.reduce((s, r) => s + r.points, 0), [records]);
  const totalPenalty = useMemo(() => records.reduce((s, r) => s + r.penaltyAmount, 0), [records]);

  const allTotalPoints = useMemo(() => allRecords.reduce((s, r) => s + r.points, 0), [allRecords]);
  const allTotalPenalty = useMemo(
    () => allRecords.reduce((s, r) => s + r.penaltyAmount, 0),
    [allRecords]
  );

  const hasPoints = totalPoints > 0;

  return (
    <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#4D2F2D] flex items-center gap-2">
            <AlertTriangle
              className={`w-5 h-5 shrink-0 ${hasPoints ? 'text-[#B83B44]' : 'text-[#A34257]'}`}
            />
            <span>Poin Pelanggaran Saya</span>
          </h2>
          <p className="text-xs text-[#6D5854] mt-0.5">
            Periode <strong>{periodLabel}</strong> · Setiap <strong>-1 poin</strong> setara potongan{' '}
            <strong>{formatRupiah(VIOLATION_PENALTY_PER_POINT)}</strong>.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] text-[11px] font-medium text-[#6D5854] self-start shrink-0">
          <Lock className="w-3 h-3" />
          <span>Hanya lihat</span>
        </span>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div
          className={`p-4 rounded-xl border ${
            hasPoints
              ? 'bg-[#B83B44]/8 border-[#B83B44]/30'
              : 'bg-[#24724B]/8 border-[#24724B]/25'
          }`}
        >
          <p className="text-xs text-[#6D5854]">Total Poin Pelanggaran</p>
          <p
            className={`text-2xl font-bold mt-1 tabular-nums ${
              hasPoints ? 'text-[#B83B44]' : 'text-[#24724B]'
            }`}
          >
            {hasPoints ? `-${totalPoints} poin` : '0 poin'}
          </p>
          <p className="text-[11px] text-[#6D5854] mt-0.5">
            {records.length === 0 ? 'Belum ada catatan' : `${records.length} catatan`}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
          <p className="text-xs text-[#6D5854]">Total Potongan</p>
          <p
            className={`text-2xl font-bold mt-1 tabular-nums ${
              hasPoints ? 'text-[#B83B44]' : 'text-[#4D2F2D]'
            }`}
          >
            {formatRupiah(totalPenalty)}
          </p>
          {period.preset !== 'all' && allTotalPoints !== totalPoints && (
            <p className="text-[11px] text-[#6D5854] mt-0.5 tabular-nums">
              Semua periode: -{allTotalPoints} poin ({formatRupiah(allTotalPenalty)})
            </p>
          )}
        </div>
      </div>

      {/* History List */}
      {records.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#D7CEC9] bg-[#F1ECE9]/50 px-5 py-10 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-[#24724B] mx-auto" />
          <p className="text-xs sm:text-sm font-medium text-[#4D2F2D]">
            Tidak ada catatan pelanggaran pada periode ini.
          </p>
          {allRecords.length > 0 && (
            <p className="text-xs text-[#6D5854]">
              Terdapat <strong>{allRecords.length}</strong> catatan di periode lain (total -
              {allTotalPoints} poin).
            </p>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {records.map((rec) => (
            <li
              key={rec.id}
              className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 p-4 rounded-xl bg-white border border-[#D7CEC9]"
            >
              <div className="min-w-0 space-y-1">
                <p className="text-xs sm:text-sm font-semibold text-[#4D2F2D] break-words">
                  {rec.reason}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6D5854]">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Calendar className="w-3 h-3" />
                    <span>{formatDateTimeIndo(rec.createdAt, rec.date)}</span>
                  </span>
                  <span>Dicatat oleh {rec.recordedBy}</span>
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-1 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#D7CEC9]/70">
                <span className="px-2 py-0.5 rounded-md bg-[#B83B44]/12 border border-[#B83B44]/30 text-xs font-bold text-[#B83B44] tabular-nums">
                  -{rec.points} poin
                </span>
                <span className="text-xs font-semibold text-[#B83B44] tabular-nums">
                  {formatRupiah(rec.penaltyAmount)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
