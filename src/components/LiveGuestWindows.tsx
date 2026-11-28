import type { LiveGuestWindow } from '../types/live';

interface LiveGuestWindowsProps {
  guests: LiveGuestWindow[];
}

export function LiveGuestWindows({ guests }: LiveGuestWindowsProps) {
  const realStreamGuests = guests.filter((g) => Boolean(g.streamUrl));
  if (realStreamGuests.length === 0) {
    return null;
  }

  // Garante que apenas um único participante falando fique destacado por vez
  const activeSpeakerId =
    realStreamGuests.find((g) => g.isSpeaking)?.userId ?? null;

  return (
    <div
      aria-label="Participantes ao vivo"
      className="pointer-events-none absolute right-3 sm:right-5 bottom-[max(3.6rem,calc(env(safe-area-inset-bottom)+3.25rem))] z-10 flex flex-col gap-2 items-end"
    >
      {realStreamGuests.map((guest) => {
        const isSpeaking =
          activeSpeakerId !== null && guest.userId === activeSpeakerId;

        return (
          <div
            key={guest.userId}
            className={`relative w-20 sm:w-24 aspect-[3/4] rounded-xl overflow-hidden bg-black/75 transition-[box-shadow] duration-200 ${
              isSpeaking
                ? 'ring-2 ring-white shadow-[0_0_8px_rgba(255,255,255,0.65)]'
                : 'ring-1 ring-white/15'
            }`}
          >
            <video
              src={guest.streamUrl!}
              autoPlay
              playsInline
              muted={guest.audioMuted}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/80 to-transparent">
              <p className="text-[11px] font-medium text-white truncate">
                {guest.nickname || `@${guest.uniqueId}`}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
