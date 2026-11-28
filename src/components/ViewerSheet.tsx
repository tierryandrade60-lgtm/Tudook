import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ShieldCheck, Users, X } from 'lucide-react';
import type { LiveParticipant } from '../types/live';
import { formatExactNumber } from '../utils/format';
import { Avatar } from './Avatar';

interface ViewerSheetProps {
  open: boolean;
  viewerCount: number;
  viewers: LiveParticipant[];
  onClose: () => void;
}

export function ViewerSheet({
  open,
  viewerCount,
  viewers,
  onClose,
}: ViewerSheetProps) {
  const dragStartY = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  if (!open) return null;

  const handleHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartY.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    const dy = e.clientY - dragStartY.current;
    if (dy > 0) {
      setDragOffsetY(dy);
    }
  };

  const handleHeaderPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    const dy = e.clientY - dragStartY.current;
    dragStartY.current = null;
    setDragOffsetY(0);

    // Fechar ao arrastar para baixo ou tocar na área superior do painel
    if (dy > 64 || Math.abs(dy) < 6) {
      onClose();
    }
  };

  const handleHeaderPointerCancel = () => {
    dragStartY.current = null;
    setDragOffsetY(0);
  };

  return (
    <div
      data-no-swipe="true"
      role="dialog"
      aria-modal="true"
      aria-label="Lista de espectadores"
      className="fixed inset-0 z-50 flex flex-col justify-end"
    >
      {/* Área superior clicável para fechar o painel */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="flex-1 bg-black/45 backdrop-blur-[1px] transition-opacity"
      />

      {/* Folha inferior (~50% da altura da tela) */}
      <div
        style={dragOffsetY > 0 ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
        className="w-full max-w-2xl mx-auto h-[52dvh] min-h-[300px] max-h-[560px] rounded-t-2xl bg-[#111114]/95 backdrop-blur-xl border-t border-x border-white/10 shadow-2xl flex flex-col overflow-hidden transition-transform duration-150 ease-out"
      >
        {/* Alça superior + Cabeçalho (toque ou arraste para baixo fecha) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerCancel}
          className="px-4 pt-2.5 pb-3 border-b border-white/[0.08] select-none touch-none cursor-grab active:cursor-grabbing shrink-0"
        >
          <div className="w-10 h-1 rounded-full bg-white/25 mx-auto mb-3" />

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-zinc-300 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Espectadores
              </h2>
              <span className="text-xs font-mono tabular-nums text-zinc-400">
                {formatExactNumber(viewerCount)}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar lista de espectadores"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="mt-1 text-[11px] text-zinc-500">
            Exibindo {formatExactNumber(viewers.length)} participantes identificados nesta conexão · O TikTok limita a lista completa sem login.
          </p>
        </div>

        {/* Lista de espectadores ordenada por pontuação real */}
        <div className="subtle-scroll flex-1 overflow-y-auto overscroll-contain divide-y divide-white/[0.05] px-2 pb-[env(safe-area-inset-bottom)]">
          {viewers.length === 0 ? (
            <div className="h-full flex items-center justify-center px-4 py-8 text-center">
              <p className="text-xs text-zinc-400">
                Nenhum espectador identificado pela conexão até o momento.
              </p>
            </div>
          ) : (
            viewers.map((viewer) => (
              <div
                key={viewer.userId}
                className="px-2.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={viewer.avatarUrl}
                    name={viewer.nickname || viewer.uniqueId || 'Espectador'}
                    sizeClass="w-9 h-9"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-medium text-zinc-100 truncate">
                        {viewer.nickname || `@${viewer.uniqueId}`}
                      </span>
                      {viewer.isModerator ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-semibold uppercase tracking-wide text-emerald-300 shrink-0">
                          <ShieldCheck className="w-3 h-3" />
                          <span>{viewer.isSuperMod ? 'SUPER MOD' : 'MOD'}</span>
                        </span>
                      ) : null}
                    </div>
                    {viewer.uniqueId ? (
                      <p className="text-xs font-mono text-zinc-400 truncate">
                        @{viewer.uniqueId}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      viewer.points > 0 ? 'text-amber-300 font-medium' : 'text-zinc-500'
                    }`}
                  >
                    {formatExactNumber(viewer.points)} pts
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
