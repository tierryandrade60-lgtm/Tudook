import { useState } from 'react';

interface AvatarProps {
  src: string | null | undefined;
  name: string;
  sizeClass?: string;
  textSizeClass?: string;
}

export function Avatar({
  src,
  name,
  sizeClass = 'w-8 h-8',
  textSizeClass = 'text-xs',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const initial = (name.trim() || '?').charAt(0).toUpperCase();

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={`Foto de ${name}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover bg-zinc-900 border border-white/10 shrink-0`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} ${textSizeClass} rounded-full bg-zinc-800 border border-white/10 flex items-center justify-center font-semibold text-zinc-200 shrink-0`}
    >
      {initial}
    </div>
  );
}
