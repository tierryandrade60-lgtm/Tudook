import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  Gem,
  Heart,
  Loader2,
  Radio,
  RefreshCw,
  Share2,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Avatar } from './components/Avatar';
import { CommentProfileSheet } from './components/CommentProfileSheet';
import { LiveCommentsOverlay } from './components/LiveCommentsOverlay';
import { LiveDetailsPanel } from './components/LiveDetailsPanel';
import { LiveGuestWindows } from './components/LiveGuestWindows';
import { ProfileSearch } from './components/ProfileSearch';
import { VideoPlayer } from './components/VideoPlayer';
import { ViewerSheet } from './components/ViewerSheet';
import { useLiveFeed } from './hooks/useLiveFeed';
import type { LiveCommentItem, LiveLookupResponse } from './types/live';
import { formatCompactNumber } from './utils/format';

type LiveUiMode = 'normal' | 'details' | 'clean';

function extractUsernameInput(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = trimmed.match(/tiktok\.com\/@([a-zA-Z0-9._]{1,24})/i);
  if (urlMatch) {
    return urlMatch[1];
  }
  return trimmed.replace(/^@+/, '');
}

export default function App() {
  const [inputValue, setInputValue] = useState('');
  const [activeUsername, setActiveUsername] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<LiveLookupResponse | null>(null);

  const [uiMode, setUiMode] = useState<LiveUiMode>('normal');
  const [viewerSheetOpen, setViewerSheetOpen] = useState(false);
  const [selectedComment, setSelectedComment] = useState<LiveCommentItem | null>(null);

  const swipeStartRef = useRef<{
    x: number;
    y: number;
    active: boolean;
  } | null>(null);

  const performLookup = useCallback(async (rawTarget: string, refresh = false) => {
    const cleaned = extractUsernameInput(rawTarget);
    if (!cleaned) return;

    setActiveUsername(cleaned);
    setInputValue(cleaned);

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('u', cleaned);
    window.history.replaceState({}, '', nextUrl.toString());

    if (!/^[a-zA-Z0-9._]{1,24}$/.test(cleaned)) {
      setLookupResult({
        status: 'invalid_username',
        username: cleaned,
        message:
          'Digite um nome de usuário válido do TikTok (letras, números, underlines ou pontos).',
        checkedAt: Date.now(),
      });
      return;
    }

    setIsLoading(true);

    try {
      const url = `/api/live/${encodeURIComponent(cleaned)}${refresh ? '?refresh=1' : ''}`;
      const res = await fetch(url);
      const data = (await res.json()) as LiveLookupResponse;
      setLookupResult(data);
    } catch {
      setLookupResult({
        status: 'error',
        username: cleaned,
        message: 'Não foi possível conectar ao servidor do Live Viewer. Verifique sua conexão.',
        checkedAt: Date.now(),
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialUser = params.get('u');
    if (initialUser) {
      performLookup(initialUser);
    }
  }, [performLookup]);

  const isStreamLive = Boolean(lookupResult?.status === 'live' && lookupResult.stream);
  const activeStreamId = lookupResult?.stream?.streamId ?? null;

  useEffect(() => {
    setUiMode('normal');
    setViewerSheetOpen(false);
    setSelectedComment(null);
  }, [activeUsername, activeStreamId]);

  useEffect(() => {
    if (!isStreamLive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedComment) {
          setSelectedComment(null);
        } else if (viewerSheetOpen) {
          setViewerSheetOpen(false);
        } else if (uiMode !== 'normal') {
          setUiMode('normal');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStreamLive, selectedComment, uiMode, viewerSheetOpen]);

  const handleResetToHome = () => {
    setActiveUsername(null);
    setLookupResult(null);
    setInputValue('');
    setUiMode('normal');
    setViewerSheetOpen(false);
    setSelectedComment(null);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete('u');
    window.history.replaceState({}, '', nextUrl.toString());
  };

  const handleRefreshActive = useCallback(async () => {
    if (!activeUsername) return;
    await performLookup(activeUsername, true);
  }, [activeUsername, performLookup]);

  const liveFeed = useLiveFeed(
    isStreamLive ? lookupResult?.username ?? null : null,
    isStreamLive,
    lookupResult?.room?.viewerCount,
    lookupResult?.room?.totalViewers,
    handleRefreshActive
  );

  // Gestos horizontais na tela da LIVE:
  // normal -> direita p/ esquerda -> details | normal -> esquerda p/ direita -> clean
  // clean -> esquerda p/ direita permanece clean | gestos reversos restauram normal
  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (viewerSheetOpen || selectedComment) return;
    const target = e.target as HTMLElement;
    if (target.closest('[data-no-swipe="true"], input, textarea, select, button, a')) {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      active: true,
    };
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start || !start.active) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) {
      start.active = false;
    }
  };

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || !start.active) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) <= Math.abs(dy) * 1.35) {
      return;
    }

    if (dx < 0) {
      // Deslize da direita para a esquerda
      setUiMode((prev) => (prev === 'clean' ? 'normal' : 'details'));
      setViewerSheetOpen(false);
      setSelectedComment(null);
    } else {
      // Deslize da esquerda para a direita
      setUiMode((prev) => (prev === 'details' ? 'normal' : 'clean'));
      setViewerSheetOpen(false);
      setSelectedComment(null);
    }
  };

  const handleStagePointerCancel = () => {
    swipeStartRef.current = null;
  };

  // Tela imersiva em tela cheia durante transmissão AO VIVO
  if (isStreamLive && lookupResult?.stream) {
    const isNormal = uiMode === 'normal';
    const isClean = uiMode === 'clean';
    const isDetails = uiMode === 'details';

    return (
      <div
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerCancel}
        className="relative w-full h-dvh bg-black overflow-hidden select-none touch-pan-y"
      >
        {/* Vídeo ocupando praticamente toda a tela */}
        <VideoPlayer
          username={lookupResult.username}
          stream={lookupResult.stream}
          posterUrl={lookupResult.room?.coverUrl}
          immersive={true}
          cleanMode={isClean}
          onRequestRefresh={handleRefreshActive}
        />

        {/* Camada superior discreta: Curtidas, Visualizações, Compartilhamentos e Diamantes à esquerda | Espectadores à direita */}
        <div
          aria-hidden={!isNormal}
          className={`pointer-events-none absolute inset-x-0 top-0 pt-[max(0.6rem,env(safe-area-inset-top))] px-2.5 sm:px-4 flex items-center justify-between gap-2 z-20 transition-opacity duration-200 ${
            isNormal ? 'opacity-100 visible' : 'opacity-0 invisible'
          }`}
        >
          <div
            className={`flex items-center flex-wrap gap-1 sm:gap-1.5 ${
              isNormal ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <button
              type="button"
              onClick={handleResetToHome}
              aria-label="Voltar para a busca"
              className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg bg-black/45 hover:bg-black/65 border border-white/10 text-zinc-100 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>

            <div
              aria-label="Curtidas"
              className="min-h-[28px] px-2 rounded-lg bg-black/45 border border-white/10 flex items-center gap-1 text-[11px] font-mono tabular-nums text-zinc-100"
            >
              <Heart className="w-3 h-3 text-rose-400 shrink-0" />
              <span>{formatCompactNumber(liveFeed.stats.likeCount)}</span>
            </div>

            <div
              aria-label="Visualizações"
              className="min-h-[28px] px-2 rounded-lg bg-black/45 border border-white/10 flex items-center gap-1 text-[11px] font-mono tabular-nums text-zinc-100"
            >
              <Eye className="w-3 h-3 text-zinc-200 shrink-0" />
              <span>{formatCompactNumber(liveFeed.stats.totalViewers)}</span>
            </div>

            <div
              aria-label="Compartilhamentos"
              className="min-h-[28px] px-2 rounded-lg bg-black/45 border border-white/10 flex items-center gap-1 text-[11px] font-mono tabular-nums text-zinc-100"
            >
              <Share2 className="w-3 h-3 text-sky-300 shrink-0" />
              <span>{formatCompactNumber(liveFeed.stats.shareCount)}</span>
            </div>

            <div
              aria-label="Diamantes"
              className="min-h-[28px] px-2 rounded-lg bg-black/45 border border-white/10 flex items-center gap-1 text-[11px] font-mono tabular-nums text-zinc-100"
            >
              <Gem className="w-3 h-3 text-amber-300 shrink-0" />
              <span>{formatCompactNumber(liveFeed.stats.diamondCount)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedComment(null);
              setViewerSheetOpen(true);
            }}
            aria-label="Abrir lista de espectadores"
            className={`min-h-[28px] px-2 rounded-lg bg-black/45 hover:bg-black/65 border border-white/10 flex items-center gap-1 text-[11px] font-mono tabular-nums text-zinc-100 transition-colors cursor-pointer shrink-0 ${
              isNormal ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <Users className="w-3 h-3 text-zinc-100 shrink-0" />
            <span>{formatCompactNumber(liveFeed.stats.viewerCount)}</span>
          </button>
        </div>

        {/* Comentários em tempo real diretamente no canto inferior esquerdo do vídeo */}
        <div
          aria-hidden={!isNormal}
          className={`pointer-events-none absolute left-2.5 sm:left-4 bottom-[max(3.6rem,calc(env(safe-area-inset-bottom)+3.25rem))] z-10 transition-opacity duration-200 ${
            isNormal ? 'opacity-100 visible' : 'opacity-0 invisible'
          }`}
        >
          {isNormal ? (
            <LiveCommentsOverlay
              comments={liveFeed.comments}
              connected={liveFeed.connected}
              error={liveFeed.error}
              onSelectComment={(c) => {
                setViewerSheetOpen(false);
                setSelectedComment(c);
              }}
            />
          ) : null}
        </div>

        {/* Janelas verticais de convidados (somente se fluxos reais individuais estiverem disponíveis) */}
        {isNormal ? <LiveGuestWindows guests={liveFeed.guests} /> : null}

        {/* Prévia compacta do perfil ao clicar em um comentário */}
        <CommentProfileSheet
          comment={isNormal ? selectedComment : null}
          onClose={() => setSelectedComment(null)}
        />

        {/* Painel inferior de espectadores */}
        <ViewerSheet
          open={viewerSheetOpen && isNormal}
          viewerCount={liveFeed.stats.viewerCount}
          viewers={liveFeed.viewers}
          onClose={() => setViewerSheetOpen(false)}
        />

        {/* Painel lateral de informações detalhadas (deslize da direita para a esquerda) */}
        <LiveDetailsPanel
          open={isDetails}
          user={lookupResult.user}
          room={lookupResult.room}
          stats={liveFeed.stats}
          moderators={liveFeed.moderators}
          gifts={liveFeed.gifts}
          cohostDetected={liveFeed.cohostDetected}
          onClose={() => setUiMode('normal')}
        />
      </div>
    );
  }

  const hasSearched = activeUsername !== null;

  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100 flex flex-col">
      {/* Cabeçalho minimalista */}
      <header className="w-full border-b border-white/[0.06]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleResetToHome}
            className="text-base font-semibold tracking-tight text-zinc-100 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Live Viewer
          </button>

          {hasSearched ? (
            <button
              type="button"
              onClick={handleResetToHome}
              className="text-xs font-medium text-zinc-400 hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px] flex items-center"
            >
              Limpar
            </button>
          ) : null}
        </div>
      </header>

      {/* Área principal de busca e estados */}
      <main
        className={`flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 flex flex-col ${
          hasSearched ? 'py-6 sm:py-8 gap-6' : 'justify-center py-12'
        }`}
      >
        <section
          aria-label="Busca de perfil do TikTok"
          className={`w-full ${hasSearched ? 'max-w-2xl mx-auto' : 'max-w-xl mx-auto space-y-5'}`}
        >
          {!hasSearched ? (
            <div className="text-center space-y-2">
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100 [text-wrap:balance]">
                Visualizador de LIVE do TikTok
              </h1>
              <p className="text-sm text-zinc-400">
                Digite um nome de usuário para verificar transmissões públicas ao vivo sem fazer login.
              </p>
            </div>
          ) : null}

          <ProfileSearch
            value={inputValue}
            isLoading={isLoading}
            onChange={setInputValue}
            onSubmitUsername={(target) => performLookup(target, false)}
          />
        </section>

        {hasSearched ? (
          <section aria-live="polite" className="w-full max-w-2xl mx-auto flex flex-col items-center">
            {isLoading &&
            (!lookupResult ||
              lookupResult.username.toLowerCase() !== activeUsername.toLowerCase()) ? (
              <div className="w-full aspect-video max-h-[60dvh] rounded-xl bg-[#111114] border border-white/[0.08] flex flex-col items-center justify-center gap-3 p-6 text-center">
                <Loader2 className="w-7 h-7 text-zinc-300 animate-spin" />
                <p className="text-sm text-zinc-300">
                  Verificando <span className="font-mono text-zinc-100">@{activeUsername}</span>…
                </p>
              </div>
            ) : lookupResult?.status === 'offline' ? (
              <div className="w-full space-y-3">
                <div className="w-full aspect-video max-h-[55dvh] rounded-xl bg-[#111114] border border-white/[0.08] flex flex-col items-center justify-center gap-4 p-6 text-center">
                  <div className="w-11 h-11 rounded-full bg-zinc-900 border border-white/[0.08] flex items-center justify-center text-zinc-400">
                    <Radio className="w-5 h-5" />
                  </div>
                  <div className="space-y-1.5 max-w-sm">
                    <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      Offline
                    </p>
                    <p className="text-sm sm:text-base font-medium text-zinc-100">
                      @{lookupResult.username} não está ao vivo no momento
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRefreshActive}
                    disabled={isLoading}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                    <span>Verificar novamente</span>
                  </button>
                </div>

                {lookupResult.user ? (
                  <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 flex items-center gap-3">
                    <Avatar
                      src={lookupResult.user.avatarUrl}
                      name={lookupResult.user.nickname}
                      sizeClass="w-10 h-10"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-100 truncate">
                        {lookupResult.user.nickname}
                      </p>
                      <p className="text-xs font-mono text-zinc-400 truncate">
                        @{lookupResult.user.uniqueId}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : lookupResult ? (
              <div className="w-full space-y-3">
                <div className="w-full aspect-video max-h-[55dvh] rounded-xl bg-[#111114] border border-white/[0.08] flex flex-col items-center justify-center gap-4 p-6 text-center">
                  <div className="w-11 h-11 rounded-full bg-zinc-900 border border-white/[0.08] flex items-center justify-center text-zinc-300">
                    {lookupResult.status === 'restricted' ? (
                      <ShieldAlert className="w-5 h-5 text-amber-400" />
                    ) : (
                      <AlertCircle className="w-5 h-5 text-rose-400" />
                    )}
                  </div>
                  <div className="space-y-1.5 max-w-md">
                    <p className="text-sm sm:text-base font-medium text-zinc-100">
                      {lookupResult.status === 'not_found'
                        ? 'Conta não encontrada'
                        : lookupResult.status === 'restricted'
                          ? 'Transmissão restrita'
                          : lookupResult.status === 'invalid_username'
                            ? 'Nome de usuário inválido'
                            : lookupResult.status === 'rate_limited'
                              ? 'Limite temporário de consultas'
                              : 'Não foi possível carregar a transmissão'}
                    </p>
                    <p className="text-xs sm:text-sm text-zinc-400">
                      {lookupResult.message}
                    </p>
                  </div>
                  {lookupResult.status !== 'invalid_username' &&
                  lookupResult.status !== 'not_found' &&
                  lookupResult.status !== 'restricted' ? (
                    <button
                      type="button"
                      onClick={handleRefreshActive}
                      disabled={isLoading}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                      <span>Tentar novamente</span>
                    </button>
                  ) : null}
                </div>

                {lookupResult.user ? (
                  <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 flex items-center gap-3">
                    <Avatar
                      src={lookupResult.user.avatarUrl}
                      name={lookupResult.user.nickname}
                      sizeClass="w-10 h-10"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-100 truncate">
                        {lookupResult.user.nickname}
                      </p>
                      <p className="text-xs font-mono text-zinc-400 truncate">
                        @{lookupResult.user.uniqueId}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
      </main>
    </div>
  );
}
