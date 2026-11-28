import { useEffect, useState } from 'react';
import {
  Clock,
  Coins,
  Eye,
  Gift,
  Heart,
  MessageSquare,
  Share2,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  LiveGiftItem,
  LiveParticipant,
  LiveRoomMeta,
  LiveStats,
  LiveUserProfile,
} from '../types/live';
import {
  formatClockTime,
  formatExactNumber,
  formatLiveDuration,
} from '../utils/format';
import { Avatar } from './Avatar';

interface LiveDetailsPanelProps {
  open: boolean;
  user?: LiveUserProfile;
  room?: LiveRoomMeta;
  stats: LiveStats;
  moderators: LiveParticipant[];
  gifts: LiveGiftItem[];
  cohostDetected?: boolean;
  onClose: () => void;
}

export function LiveDetailsPanel({
  open,
  user,
  room,
  stats,
  moderators,
  gifts,
  cohostDetected = false,
  onClose,
}: LiveDetailsPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  const statItems = [
    {
      label: 'Presentes',
      value: formatExactNumber(stats.giftCount),
      icon: Gift,
    },
    {
      label: 'Moedas / Diamantes',
      value: formatExactNumber(stats.diamondCount),
      icon: Coins,
    },
    {
      label: 'Curtidas totais',
      value: formatExactNumber(stats.likeCount),
      icon: Heart,
    },
    {
      label: 'Compartilhamentos',
      value: formatExactNumber(stats.shareCount),
      icon: Share2,
    },
    {
      label: 'Novos seguidores',
      value: formatExactNumber(stats.followCount),
      icon: UserPlus,
    },
    {
      label: 'Duração da LIVE',
      value: formatLiveDuration(room?.startedAt, nowMs),
      icon: Clock,
    },
    {
      label: 'Espectadores agora',
      value: formatExactNumber(stats.viewerCount),
      icon: Users,
    },
    {
      label: 'Visualizações',
      value: formatExactNumber(stats.totalViewers),
      icon: Eye,
    },
    {
      label: 'Comentários',
      value: formatExactNumber(stats.commentCount),
      icon: MessageSquare,
    },
  ];

  return (
    <div
      aria-hidden={!open}
      className={`fixed inset-0 z-40 transition-opacity duration-200 ${
        open ? 'pointer-events-auto opacity-100 visible' : 'pointer-events-none opacity-0 invisible'
      }`}
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
      />

      {/* Painel lateral direito (acessado com deslize da direita para a esquerda) */}
      <aside
        role="dialog"
        aria-modal={open}
        aria-label="Informações adicionais da LIVE"
        className={`absolute top-0 right-0 bottom-0 w-full max-w-[420px] bg-[#0c0c0f]/95 backdrop-blur-xl border-l border-white/10 shadow-2xl flex flex-col transition-transform duration-250 ease-out ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Cabeçalho do criador */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              src={user?.avatarUrl}
              name={user?.nickname || user?.uniqueId || 'Criador'}
              sizeClass="w-10 h-10"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-semibold text-zinc-100 truncate">
                  {user?.nickname || `@${user?.uniqueId || ''}`}
                </p>
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
              </div>
              {user?.uniqueId ? (
                <p className="text-xs font-mono text-zinc-400 truncate">
                  @{user.uniqueId}
                </p>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel de informações"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Conteúdo rolável */}
        <div className="subtle-scroll flex-1 overflow-y-auto overscroll-contain p-4 space-y-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {room?.title ? (
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3.5 py-2.5">
              <p className="text-[11px] uppercase tracking-wider text-zinc-500 mb-0.5">
                Título da transmissão
              </p>
              <p className="text-xs sm:text-sm text-zinc-200">{room.title}</p>
            </div>
          ) : null}

          {/* Estatísticas disponíveis */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Estatísticas da LIVE
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {statItems.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className="rounded-xl bg-[#111114] border border-white/[0.07] px-3 py-2.5 flex items-start gap-2.5"
                  >
                    <Icon className="w-4 h-4 text-zinc-400 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[11px] text-zinc-400 truncate">
                        {item.label}
                      </p>
                      <p className="text-sm font-mono font-medium tabular-nums text-zinc-100 mt-0.5">
                        {item.value}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-zinc-500">
              Valores exibidos conforme disponibilizados pela conexão em tempo real do TikTok.
            </p>
            {cohostDetected ? (
              <p className="text-[11px] text-zinc-500">
                Multi-convidados detectados: o TikTok entrega os vídeos dos convidados combinados no vídeo principal e restringe faixas individuais e telemetria de fala a sessões autenticadas.
              </p>
            ) : null}
          </section>

          {/* Moderadores identificados */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Moderadores identificados
              </h3>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {moderators.length}
              </span>
            </div>

            {moderators.length === 0 ? (
              <p className="text-xs text-zinc-500 rounded-xl bg-[#111114] border border-white/[0.06] px-3.5 py-3">
                Nenhum moderador identificado nos eventos desta conexão até agora.
              </p>
            ) : (
              <div className="rounded-xl bg-[#111114] border border-white/[0.07] divide-y divide-white/[0.05]">
                {moderators.map((mod) => (
                  <div
                    key={mod.userId}
                    className="px-3 py-2 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={mod.avatarUrl}
                        name={mod.nickname || mod.uniqueId || 'Moderador'}
                        sizeClass="w-8 h-8"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-zinc-100 truncate">
                          {mod.nickname || `@${mod.uniqueId}`}
                        </p>
                        {mod.uniqueId ? (
                          <p className="text-[11px] font-mono text-zinc-400 truncate">
                            @{mod.uniqueId}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-semibold uppercase text-emerald-300 shrink-0">
                      <ShieldCheck className="w-3 h-3" />
                      <span>{mod.isSuperMod ? 'SUPER MOD' : 'MOD'}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Histórico de presentes */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Histórico de presentes
              </h3>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {gifts.length}
              </span>
            </div>

            {gifts.length === 0 ? (
              <p className="text-xs text-zinc-500 rounded-xl bg-[#111114] border border-white/[0.06] px-3.5 py-3">
                Nenhum presente recebido durante esta conexão.
              </p>
            ) : (
              <div className="rounded-xl bg-[#111114] border border-white/[0.07] divide-y divide-white/[0.05]">
                {gifts.map((gift) => (
                  <div
                    key={gift.id}
                    className="px-3 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={gift.avatarUrl}
                        name={gift.nickname || gift.uniqueId || 'Espectador'}
                        sizeClass="w-8 h-8"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-zinc-100 truncate">
                          {gift.nickname || `@${gift.uniqueId}`}
                          {gift.uniqueId ? (
                            <span className="ml-1.5 font-mono font-normal text-zinc-400">
                              @{gift.uniqueId}
                            </span>
                          ) : null}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          {gift.giftImageUrl ? (
                            <img
                              src={gift.giftImageUrl}
                              alt={gift.giftName}
                              referrerPolicy="no-referrer"
                              className="w-4 h-4 object-contain shrink-0"
                            />
                          ) : (
                            <Gift className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          )}
                          <span className="text-xs text-zinc-300 truncate">
                            {gift.giftName}
                          </span>
                          <span className="text-xs font-mono text-zinc-400 shrink-0">
                            ×{gift.repeatCount}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xs font-mono tabular-nums text-amber-300 font-medium">
                        {formatExactNumber(gift.diamondCount)} moedas
                      </p>
                      <p className="text-[10px] font-mono text-zinc-500 mt-0.5">
                        {formatClockTime(gift.timestamp)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
