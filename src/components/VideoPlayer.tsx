import { useCallback, useEffect, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import Hls from 'hls.js';
import {
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LiveStreamInfo } from '../types/live';

interface VideoPlayerProps {
  username: string;
  stream: LiveStreamInfo;
  posterUrl?: string | null;
  immersive?: boolean;
  cleanMode?: boolean;
  onRequestRefresh: () => Promise<void>;
}

type PlayerState = 'connecting' | 'playing' | 'paused' | 'reconnecting' | 'error';

export function VideoPlayer({
  username,
  stream,
  posterUrl,
  immersive = false,
  cleanMode = false,
  onRequestRefresh,
}: VideoPlayerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mpegtsPlayerRef = useRef<mpegts.Player | null>(null);
  const hlsInstanceRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);

  const [selectedQuality, setSelectedQuality] = useState(stream.defaultQuality);
  const [playerState, setPlayerState] = useState<PlayerState>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [needsUnmutePrompt, setNeedsUnmutePrompt] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [videoDimensions, setVideoDimensions] = useState<{ w: number; h: number } | null>(null);

  const isPortraitStream =
    videoDimensions !== null && videoDimensions.h > videoDimensions.w;

  useEffect(() => {
    setSelectedQuality(stream.defaultQuality);
  }, [stream.streamId, stream.defaultQuality]);

  const scheduleControlsHide = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    setControlsVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      if (playerState === 'playing' && !qualityMenuOpen) {
        setControlsVisible(false);
      }
    }, 2800);
  }, [playerState, qualityMenuOpen]);

  useEffect(() => {
    if (playerState !== 'playing') {
      setControlsVisible(true);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
      }
    } else {
      scheduleControlsHide();
    }
  }, [playerState, scheduleControlsHide]);

  const destroyPlayers = useCallback(() => {
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (mpegtsPlayerRef.current) {
      try {
        mpegtsPlayerRef.current.pause();
        mpegtsPlayerRef.current.unload();
        mpegtsPlayerRef.current.detachMediaElement();
        mpegtsPlayerRef.current.destroy();
      } catch {
        // ignorar erro de limpeza
      }
      mpegtsPlayerRef.current = null;
    }
    if (hlsInstanceRef.current) {
      try {
        hlsInstanceRef.current.destroy();
      } catch {
        // ignorar erro de limpeza
      }
      hlsInstanceRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
  }, []);

  const attemptAutoplay = useCallback(
    async (video: HTMLVideoElement) => {
      video.volume = volume;
      video.muted = isMuted;
      try {
        await video.play();
        setNeedsUnmutePrompt(false);
        setPlayerState('playing');
        retryCountRef.current = 0;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          video.muted = true;
          setIsMuted(true);
          setNeedsUnmutePrompt(true);
          try {
            await video.play();
            setPlayerState('playing');
            retryCountRef.current = 0;
          } catch {
            setPlayerState('paused');
          }
        }
      }
    },
    [isMuted, volume]
  );

  useEffect(() => {
    if (refreshTimerRef.current) {
      window.clearTimeout(refreshTimerRef.current);
    }
    if (!stream.expiresAt) return;
    const msUntilRefresh = Math.max(15_000, stream.expiresAt - Date.now() - 45_000);
    refreshTimerRef.current = window.setTimeout(() => {
      onRequestRefresh();
    }, msUntilRefresh);

    return () => {
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, [stream.streamId, stream.expiresAt, onRequestRefresh]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    destroyPlayers();
    setPlayerState('connecting');
    setErrorMessage(null);

    const flvSrc = `/api/stream/${stream.streamId}/live.flv?q=${encodeURIComponent(selectedQuality)}`;
    const hlsSrc = `/api/stream/${stream.streamId}/index.m3u8?q=${encodeURIComponent(selectedQuality)}`;

    const handleFailure = (reason: string, forceHlsFallback = false) => {
      if (cancelled) return;
      if (forceHlsFallback && Hls.isSupported()) {
        startHlsPlayer();
        return;
      }

      if (retryCountRef.current < 3) {
        retryCountRef.current += 1;
        setPlayerState('reconnecting');
        const delayMs = retryCountRef.current * 1800;
        retryTimerRef.current = window.setTimeout(() => {
          if (!cancelled) {
            onRequestRefresh();
          }
        }, delayMs);
      } else {
        setPlayerState('error');
        setErrorMessage(reason);
      }
    };

    const startHlsPlayer = () => {
      if (cancelled || !video) return;
      destroyPlayers();

      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = hlsSrc;
        attemptAutoplay(video);
        return;
      }

      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          liveSyncDurationCount: 3,
        });
        hlsInstanceRef.current = hls;
        hls.loadSource(hlsSrc);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!cancelled) attemptAutoplay(video);
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            handleFailure('A conexão com a transmissão foi interrompida ou expirou.');
          }
        });
      } else {
        setPlayerState('error');
        setErrorMessage('Este navegador não oferece suporte à reprodução de vídeo FLV ou HLS ao vivo.');
      }
    };

    if (mpegts.isSupported()) {
      const player = mpegts.createPlayer(
        {
          type: 'flv',
          isLive: true,
          url: flvSrc,
        },
        {
          enableWorker: false,
          enableStashBuffer: false,
          stashInitialSize: 128,
          liveBufferLatencyChasing: true,
          liveBufferLatencyMaxLatency: 3.0,
          liveBufferLatencyMinRemain: 0.6,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 20,
          autoCleanupMinBackwardDuration: 10,
        }
      );
      mpegtsPlayerRef.current = player;
      player.attachMediaElement(video);
      player.load();
      attemptAutoplay(video);

      player.on(mpegts.Events.ERROR, (_errType, errDetail, errInfo) => {
        const code = (errInfo as { code?: number } | undefined)?.code;
        if (code === 410) {
          onRequestRefresh();
          return;
        }
        handleFailure(
          `Reprodução interrompida (${String(errDetail || 'erro no stream')}).`,
          retryCountRef.current >= 1
        );
      });
    } else {
      startHlsPlayer();
    }

    return () => {
      cancelled = true;
      destroyPlayers();
    };
  }, [stream.streamId, selectedQuality, attemptAutoplay, destroyPlayers, onRequestRefresh]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onLoadedMetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoDimensions({ w: video.videoWidth, h: video.videoHeight });
      }
    };

    const onPlaying = () => {
      setPlayerState('playing');
      retryCountRef.current = 0;
    };

    const onPause = () => {
      setPlayerState((prev) => (prev === 'error' || prev === 'reconnecting' ? prev : 'paused'));
    };

    const onWaiting = () => {
      setPlayerState((prev) => (prev === 'playing' ? 'connecting' : prev));
    };

    const onEnded = () => {
      onRequestRefresh();
    };

    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('resize', onLoadedMetadata);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('ended', onEnded);

    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('resize', onLoadedMetadata);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('ended', onEnded);
    };
  }, [onRequestRefresh]);

  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as unknown as { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement;
      const active = Boolean(fsEl);
      setIsFullscreen(active);
      if (!active) {
        try {
          (screen.orientation as unknown as { unlock?: () => void })?.unlock?.();
        } catch {
          // ignorar
        }
      }
    };

    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (video.buffered.length > 0) {
        const liveEdge = video.buffered.end(video.buffered.length - 1);
        if (liveEdge - video.currentTime > 3) {
          video.currentTime = Math.max(0, liveEdge - 0.5);
        }
      }
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    scheduleControlsHide();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
    setNeedsUnmutePrompt(false);
    if (!nextMuted && video.volume === 0) {
      video.volume = 0.7;
      setVolume(0.7);
    }
    scheduleControlsHide();
  };

  const handleVolumeChange = (nextVol: number) => {
    const video = videoRef.current;
    setVolume(nextVol);
    if (video) {
      video.volume = nextVol;
      const shouldMute = nextVol === 0;
      video.muted = shouldMute;
      setIsMuted(shouldMute);
      setNeedsUnmutePrompt(false);
    }
    scheduleControlsHide();
  };

  const toggleFullscreen = async () => {
    const stage = immersive ? document.documentElement : stageRef.current;
    const video = videoRef.current;
    if (!stage || !video) return;

    const fsDoc = document as unknown as {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };

    try {
      if (document.fullscreenElement || fsDoc.webkitFullscreenElement) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (fsDoc.webkitExitFullscreen) {
          await fsDoc.webkitExitFullscreen();
        }
      } else {
        const reqFs =
          stage.requestFullscreen ||
          (stage as unknown as { webkitRequestFullscreen?: () => Promise<void> | void })
            .webkitRequestFullscreen;

        if (reqFs) {
          await reqFs.call(stage);
          if (!isPortraitStream) {
            try {
              const orientation = screen.orientation as unknown as {
                lock?: (o: string) => Promise<void>;
              };
              await orientation?.lock?.('landscape');
            } catch {
              // navegadores desktop ou iOS ignoram lock
            }
          }
        } else {
          const webkitVideoFs = (video as unknown as { webkitEnterFullscreen?: () => void })
            .webkitEnterFullscreen;
          webkitVideoFs?.call(video);
        }
      }
    } catch {
      // ignorar erros de tela cheia
    }
    scheduleControlsHide();
  };

  const handleManualReconnect = () => {
    retryCountRef.current = 0;
    setErrorMessage(null);
    setPlayerState('connecting');
    onRequestRefresh();
  };

  const showControls =
    !cleanMode && (controlsVisible || playerState !== 'playing' || qualityMenuOpen);

  return (
    <div
      ref={stageRef}
      onMouseMove={scheduleControlsHide}
      onTouchStart={scheduleControlsHide}
      onMouseLeave={() => {
        if (playerState === 'playing' && !qualityMenuOpen) {
          setControlsVisible(false);
        }
      }}
      className={
        immersive
          ? 'player-stage relative w-full h-full bg-black select-none overflow-hidden'
          : `player-stage relative w-full overflow-hidden bg-black border border-white/[0.08] rounded-xl select-none transition-all duration-200 ${
              isPortraitStream
                ? 'max-w-[440px] mx-auto aspect-[9/16] max-h-[75dvh]'
                : 'aspect-video max-h-[75dvh]'
            }`
      }
    >
      <video
        ref={videoRef}
        playsInline
        poster={posterUrl || undefined}
        onClick={scheduleControlsHide}
        onDoubleClick={toggleFullscreen}
        className="w-full h-full object-contain bg-black"
      />

      {/* Botão discreto para ativar som quando o navegador bloquear autoplay com áudio */}
      {!cleanMode && needsUnmutePrompt && playerState === 'playing' ? (
        <button
          type="button"
          data-no-swipe="true"
          onClick={toggleMute}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 min-h-[44px] px-4 py-2.5 rounded-lg bg-zinc-950/85 hover:bg-zinc-900 border border-white/15 text-sm font-medium text-white flex items-center gap-2 backdrop-blur-md transition-colors cursor-pointer z-20"
        >
          <VolumeX className="w-4 h-4 text-rose-400" />
          <span>Toque para ativar o som</span>
        </button>
      ) : null}

      {/* Indicador de carregamento / reconexão */}
      {(playerState === 'connecting' || playerState === 'reconnecting') && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/50 backdrop-blur-[2px] gap-2.5 px-4 text-center z-10">
          <Loader2 className="w-7 h-7 text-zinc-200 animate-spin" />
          <p className="text-xs sm:text-sm font-medium text-zinc-200">
            {playerState === 'reconnecting'
              ? `Reconectando a @${username}…`
              : 'Conectando à transmissão…'}
          </p>
        </div>
      )}

      {/* Estado de erro de reprodução */}
      {playerState === 'error' && (
        <div
          data-no-swipe="true"
          className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/90 gap-4 px-6 text-center z-30"
        >
          <div className="space-y-1 max-w-sm">
            <p className="text-sm font-semibold text-zinc-100">Transmissão interrompida</p>
            <p className="text-xs text-zinc-400">
              {errorMessage || 'Não foi possível carregar o vídeo desta transmissão.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualReconnect}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reconectar</span>
          </button>
        </div>
      )}

      {/* Barra mínima de controles no rodapé */}
      <div
        data-no-swipe="true"
        className={`absolute inset-x-0 bottom-0 px-2 sm:px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-8 bg-gradient-to-t from-black/80 via-black/35 to-transparent transition-opacity duration-200 flex items-center justify-between gap-2 z-20 ${
          cleanMode
            ? 'opacity-0 invisible pointer-events-none'
            : showControls
              ? 'opacity-100 pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
              : 'opacity-0 pointer-events-none focus-within:opacity-100 focus-within:pointer-events-auto'
        }`}
      >
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={togglePlayPause}
            aria-label={
              playerState === 'paused' ? 'Reproduzir transmissão' : 'Pausar transmissão'
            }
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {playerState === 'paused' ? (
              <Play className="w-5 h-5 fill-current" />
            ) : (
              <Pause className="w-5 h-5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? 'Ativar som' : 'Silenciar áudio'}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {isMuted || volume === 0 ? (
              <VolumeX className="w-5 h-5" />
            ) : (
              <Volume2 className="w-5 h-5" />
            )}
          </button>

          <div className="hidden sm:flex items-center w-24">
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              aria-label="Volume"
              className="volume-slider w-full"
            />
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 relative">
          {stream.qualities.length > 1 ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setQualityMenuOpen((v) => !v);
                  scheduleControlsHide();
                }}
                aria-label="Qualidade do vídeo"
                className="min-h-[44px] px-3 rounded-lg text-xs font-mono text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                {stream.qualities.find((q) => q.key === selectedQuality)?.label ||
                  selectedQuality.toUpperCase()}
              </button>

              {qualityMenuOpen ? (
                <div className="absolute right-0 bottom-12 min-w-[132px] py-1 rounded-lg bg-zinc-950/95 border border-white/10 shadow-xl backdrop-blur-md z-30">
                  {stream.qualities.map((q) => (
                    <button
                      key={q.key}
                      type="button"
                      onClick={() => {
                        setSelectedQuality(q.key);
                        setQualityMenuOpen(false);
                        scheduleControlsHide();
                      }}
                      className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center justify-between hover:bg-white/10 transition-colors cursor-pointer ${
                        q.key === selectedQuality ? 'text-rose-400 font-medium' : 'text-zinc-200'
                      }`}
                    >
                      <span>{q.label}</span>
                      {q.resolution ? (
                        <span className="text-[10px] text-zinc-500 ml-2">{q.resolution}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize className="w-5 h-5" />
            ) : (
              <Maximize className="w-5 h-5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
