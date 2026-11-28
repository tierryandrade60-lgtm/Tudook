import { useEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import type { LiveCommentItem } from '../types/live';
import { Avatar } from './Avatar';

interface LiveCommentsOverlayProps {
  comments: LiveCommentItem[];
  connected: boolean;
  error?: string;
  onSelectComment: (comment: LiveCommentItem) => void;
}

export function LiveCommentsOverlay({
  comments,
  connected,
  error,
  onSelectComment,
}: LiveCommentsOverlayProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isAtBottomRef = useRef(true);
  const prevLengthRef = useRef(0);
  const [pausedAutoScroll, setPausedAutoScroll] = useState(false);

  const checkAtBottom = () => {
    const el = scrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 28;
  };

  const handleScroll = () => {
    const atBottom = checkAtBottom();
    isAtBottomRef.current = atBottom;
    setPausedAutoScroll(!atBottom);
  };

  const scrollToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    isAtBottomRef.current = true;
    setPausedAutoScroll(false);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const isInitialFill = prevLengthRef.current === 0 && comments.length > 0;
    prevLengthRef.current = comments.length;

    if (isInitialFill || isAtBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      isAtBottomRef.current = true;
      setPausedAutoScroll(false);
    }
  }, [comments.length]);

  return (
    <div
      data-no-swipe="true"
      aria-label="Comentários ao vivo"
      className="relative w-[min(78vw,310px)] sm:w-[330px] flex flex-col justify-end pointer-events-auto"
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="subtle-scroll max-h-[30dvh] sm:max-h-[36dvh] overflow-y-auto overscroll-contain flex flex-col gap-1.5 pr-1"
      >
        {comments.length === 0 ? (
          <div className="self-start px-3 py-1.5 rounded-xl bg-black/45">
            <p className="text-xs text-zinc-200/90">
              {error
                ? error
                : connected
                  ? 'Aguardando comentários ao vivo…'
                  : 'Conectando ao chat ao vivo…'}
            </p>
          </div>
        ) : (
          comments.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelectComment(c)}
              aria-label={`Ver perfil de ${c.nickname || c.uniqueId}`}
              className="self-start max-w-full flex items-start gap-2 rounded-xl px-2.5 py-1.5 bg-black/45 hover:bg-black/60 text-left transition-colors cursor-pointer"
            >
              <Avatar
                src={c.avatarUrl}
                name={c.nickname || c.uniqueId || 'Espectador'}
                sizeClass="w-6 h-6 mt-0.5"
                textSizeClass="text-[10px]"
              />
              <div className="min-w-0 flex-1 leading-snug">
                <span className="inline-flex items-center gap-1 mr-1.5 align-baseline">
                  <span className="text-xs font-semibold text-zinc-200">
                    {c.nickname || `@${c.uniqueId}`}
                  </span>
                  {c.isHost ? (
                    <span className="text-[9px] font-semibold uppercase tracking-wide text-rose-300">
                      HOST
                    </span>
                  ) : null}
                  {c.isModerator ? (
                    <span className="text-[9px] font-semibold uppercase tracking-wide text-emerald-300">
                      MOD
                    </span>
                  ) : null}
                </span>
                <span className="text-[13px] text-white/95 break-words">
                  {c.comment}
                </span>
              </div>
            </button>
          ))
        )}
      </div>

      {pausedAutoScroll && comments.length > 0 ? (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="self-start mt-1.5 px-3 py-1.5 rounded-xl bg-black/70 hover:bg-black/85 border border-white/10 text-[11px] font-medium text-zinc-100 flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowDown className="w-3.5 h-3.5 text-rose-400" />
          <span>Novos comentários</span>
        </button>
      ) : null}
    </div>
  );
}
