import React, { useEffect, useState } from 'react';

interface AvatarCircleProps {
  src?: string | null;
  name: string;
  className?: string;
}

function getInitials(name: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const AvatarCircle: React.FC<AvatarCircleProps> = ({
  src,
  name,
  className = 'w-9 h-9 border border-[#A34257]/70 text-xs',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={name}
        className={`rounded-full bg-[#F2B6C0]/45 text-[#4D2F2D] font-bold flex items-center justify-center shrink-0 select-none ${className}`}
      >
        {getInitials(name)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`rounded-full object-cover shrink-0 ${className}`}
    />
  );
};
