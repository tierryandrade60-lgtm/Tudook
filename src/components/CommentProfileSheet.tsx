import { useEffect, useState } from 'react';
import type { LiveCommentItem, UserProfileDetails } from '../types/live';
import { formatCompactNumber, formatExactNumber } from '../utils/format';
import { Avatar } from './Avatar';

interface CommentProfileSheetProps {
  comment: LiveCommentItem | null;
  onClose: () => void;
}

export function CommentProfileSheet({ comment, onClose }: CommentProfileSheetProps) {
  const [profile, setProfile] = useState<UserProfileDetails | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!comment) {
      setProfile(null);
      setLoading(false);
      return;
    }

    const username = comment.uniqueId?.trim();
    if (!username) {
      setProfile({
        uniqueId: '',
        nickname: comment.nickname || 'Espectador',
        avatarUrl: comment.avatarUrl,
        followerCount: null,
        followingCount: null,
        totalLikes: null,
        unavailable: true,
      });
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setProfile({
      uniqueId: username,
      nickname: comment.nickname || username,
      avatarUrl: comment.avatarUrl,
      followerCount: null,
      followingCount: null,
      totalLikes: null,
    });

    fetch(`/api/profiles/${encodeURIComponent(username)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as UserProfileDetails;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data) {
          setProfile({
            ...data,
            avatarUrl: data.avatarUrl || comment.avatarUrl,
            nickname: data.nickname || comment.nickname || username,
          });
        } else {
          setProfile((prev) =>
            prev ? { ...prev, unavailable: true } : null
          );
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setProfile((prev) =>
          prev ? { ...prev, unavailable: true } : null
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [comment]);

  if (!comment) return null;

  const displayName = profile?.nickname || comment.nickname || `@${comment.uniqueId}`;
  const displayHandle = profile?.uniqueId || comment.uniqueId;
  const avatarSrc = profile?.avatarUrl || comment.avatarUrl;

  const renderMetric = (value: number | null | undefined) => {
    if (loading && value == null) {
      return <span className="text-zinc-500">…</span>;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return <span className="text-xs font-sans font-normal text-zinc-500">Indisponível</span>;
    }
    return (
      <span title={formatExactNumber(value)}>
        {formatCompactNumber(value)}
      </span>
    );
  };

  return (
    <div
      data-no-swipe="true"
      className="fixed inset-0 z-30 flex items-end justify-center"
    >
      {/* Clicar na área do vídeo da LIVE fecha o painel e retorna à visualização normal */}
      <div
        onClick={onClose}
        aria-label="Fechar prévia do perfil"
        className="absolute inset-0 bg-black/25 cursor-pointer"
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-label="Perfil do espectador"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-t-2xl bg-[#111114]/95 border-t border-x border-white/10 shadow-2xl px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] animate-[fadeSlideUp_180ms_ease-out]"
      >
        <div className="flex items-center gap-3.5">
          <Avatar
            src={avatarSrc}
            name={displayName}
            sizeClass="w-14 h-14"
            textSizeClass="text-base"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm sm:text-base font-semibold text-zinc-100 truncate">
              {displayName}
            </p>
            {displayHandle ? (
              <p className="text-xs font-mono text-zinc-400 truncate mt-0.5">
                @{displayHandle}
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-4 pt-3.5 border-t border-white/[0.08] grid grid-cols-3 gap-2 text-center">
          <div>
            <p className="text-sm sm:text-base font-mono font-semibold tabular-nums text-zinc-100">
              {renderMetric(profile?.followerCount)}
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">Seguidores</p>
          </div>
          <div>
            <p className="text-sm sm:text-base font-mono font-semibold tabular-nums text-zinc-100">
              {renderMetric(profile?.followingCount)}
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">Seguindo</p>
          </div>
          <div>
            <p className="text-sm sm:text-base font-mono font-semibold tabular-nums text-zinc-100">
              {renderMetric(profile?.totalLikes)}
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">Curtidas</p>
          </div>
        </div>
      </section>
    </div>
  );
}
