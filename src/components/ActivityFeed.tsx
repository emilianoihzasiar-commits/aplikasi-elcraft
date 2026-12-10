import React from 'react';
import { ActivityItem, TaskStatus } from '../types';
import { Activity, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';

interface ActivityFeedProps {
  activities: ActivityItem[];
}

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
        return <Activity className="w-3.5 h-3.5 text-[#C73672]" />;
    }
  };

  return (
    <div className="bg-[#FFFFFF] border border-[#F2DCE4] rounded-xl p-5 md:p-7 shadow-sm">
      <div className="flex items-center justify-between pb-5 border-b border-[#F2DCE4]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#FFF6F9] border border-[#F2DCE4] flex items-center justify-center text-[#C73672]">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#4A352A]">
              Log Aktivitas & Audit Perubahan
            </h3>
            <p className="text-xs text-[#6E564B]">
              Riwayat pembaruan status sprint, penugasan tugas, dan kemajuan pekerjaan.
            </p>
          </div>
        </div>
        <span className="text-xs text-[#6E564B] font-mono tabular-nums">
          {activities.length} Aktivitas Baru
        </span>
      </div>

      <div className="mt-4 divide-y divide-[#F2DCE4]/60">
        {activities.map((item) => (
          <div key={item.id} className="py-3.5 flex items-start gap-3.5">
            <img
              src={item.avatarUrl}
              alt={item.user}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover ring-2 ring-[#C73672]/50 ring-offset-1 ring-offset-[#FFFFFF] shrink-0 mt-0.5"
            />
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#4A352A]">{item.user}</span>
                <span className="text-xs text-[#6E564B]">{item.action}</span>
                <div className="flex items-center gap-1">
                  {getStatusIcon(item.statusType)}
                </div>
              </div>
              <p className="text-xs text-[#C73672] font-medium mt-0.5 truncate">
                {item.target}
              </p>
              <span className="text-[11px] text-[#6E564B] mt-1 block">
                {item.timestamp}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
