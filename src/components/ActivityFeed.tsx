import React, { useState } from 'react';
import { ActivityItem, TaskStatus } from '../types';
import { Activity, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';

interface ActivityFeedProps {
  activities: ActivityItem[];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'EK';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

const ActivityAvatar: React.FC<{ user: string; avatarUrl: string }> = ({ user, avatarUrl }) => {
  const [broken, setBroken] = useState(false);

  if (!avatarUrl || broken) {
    return (
      <div className="w-9 h-9 rounded-full bg-[#F2B6C0]/45 text-[#A34257] ring-2 ring-[#A34257]/35 ring-offset-1 ring-offset-[#FAF7F5] shrink-0 mt-0.5 flex items-center justify-center text-xs font-bold">
        {getInitials(user)}
      </div>
    );
  }

  return (
    <img
      src={avatarUrl}
      alt={user}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="w-9 h-9 rounded-full object-cover ring-2 ring-[#A34257]/50 ring-offset-1 ring-offset-[#FAF7F5] shrink-0 mt-0.5"
    />
  );
};

export const ActivityFeed: React.FC<ActivityFeedProps> = ({ activities }) => {
  const getStatusIcon = (status?: TaskStatus) => {
    switch (status) {
      case 'selesai':
        return <CheckCircle2 className="w-3.5 h-3.5 text-[#24724B]" />;
      case 'proses':
        return <Clock className="w-3.5 h-3.5 text-[#9E630B]" />;
      case 'terlambat':
        return <AlertTriangle className="w-3.5 h-3.5 text-[#B83B44]" />;
      default:
        return <Activity className="w-3.5 h-3.5 text-[#A34257]" />;
    }
  };

  return (
    <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl p-5 md:p-7 shadow-sm">
      <div className="flex items-center justify-between gap-3 pb-5 border-b border-[#D7CEC9]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] flex items-center justify-center text-[#A34257] shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#4D2F2D]">
              Log Aktivitas & Audit Perubahan
            </h3>
            <p className="text-xs text-[#6D5854]">
              Riwayat perubahan data karyawan, absensi, produksi, kulakan, dan status tugas.
            </p>
          </div>
        </div>
        <span className="text-xs text-[#6D5854] font-mono tabular-nums whitespace-nowrap">
          {activities.length} Aktivitas
        </span>
      </div>

      {activities.length === 0 ? (
        <div className="py-12 text-center space-y-2">
          <div className="w-11 h-11 mx-auto rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] flex items-center justify-center text-[#6D5854]">
            <Activity className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-[#4D2F2D]">Belum ada aktivitas tercatat</p>
          <p className="text-xs text-[#6D5854] max-w-sm mx-auto">
            Setiap perubahan data karyawan, absensi, produksi, stok bahan, kulakan, maupun tugas
            akan muncul otomatis di sini.
          </p>
        </div>
      ) : (
        <div className="mt-4 divide-y divide-[#D7CEC9]/60">
          {activities.map((item) => (
            <div key={item.id} className="py-3.5 flex items-start gap-3.5">
              <ActivityAvatar user={item.user} avatarUrl={item.avatarUrl} />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#4D2F2D]">{item.user}</span>
                  <span className="text-xs text-[#6D5854]">{item.action}</span>
                  <div className="flex items-center gap-1">{getStatusIcon(item.statusType)}</div>
                </div>
                <p className="text-xs text-[#A34257] font-medium mt-0.5 truncate">{item.target}</p>
                <span className="text-[11px] text-[#6D5854] mt-1 block">{item.timestamp}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
