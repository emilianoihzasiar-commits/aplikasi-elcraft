import React from 'react';

interface ElcraftLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export const ElcraftLogo: React.FC<ElcraftLogoProps> = ({ size = 'md' }) => {
  const dims =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-11 h-11 rounded-xl' : 'w-9 h-9 rounded-xl';

  return (
    <div
      className={`${dims} relative overflow-hidden bg-[#F7C6CE] border border-[#D98C98] flex items-center justify-center shrink-0 shadow-xs`}
      aria-hidden="true"
    >
      <div className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#EA9CA8]/80" />
      <svg viewBox="0 0 64 64" className="relative w-6 h-6" fill="none">
        <path
          d="M19 35 C30 32, 43 27, 43.5 20.5 C44 15.5, 38.5 12.5, 32.5 13.5 C23.5 15, 17 25, 18 36.5 C19 46.5, 26.5 52, 36.5 51 C42.5 50.5, 46.5 47, 49 42.5"
          stroke="#4D2F2D"
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
