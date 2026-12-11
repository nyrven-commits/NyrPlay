import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { audioEngine } from '../audio/synthAudioEngine';
import { WaveformSeekbar, formatTime } from '../components/FloatingPlayer';
import { LyricsAuroraCanvas } from '../components/LyricsAuroraCanvas';
import { CollabSlot, useLyricsCollabStage } from '../components/LyricsCollabStage';
import { RobotEyesIcon } from '../components/RobotEyesIcon';
import { LiquidImage } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { api } from '../lib/api';
import logo from '../assets/images/nyrplay-logo.png';

type LyricLineData = { timeSec: number; text: string };

type LyricsState = {
  status: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  lines: LyricLineData[];
  source: string;
  hasTimestamps: boolean;
  error: string;
};

const IDLE_LYRICS: LyricsState = {
  status: 'idle',
  lines: [],
  source: '',
  hasTimestamps: false,
  error: '',
};

export const LyricsPage: React.FC = () => {
  const {
    tracks,
    currentTrack,
    isPlaying,
    progressSec,
    volume,
    shuffle,
    repeatMode,
    favoriteIds,
    queueIds,
    queueOpen,
    setQueueOpen,
    lyrics,
    updateLyrics,
    appearance,
    audio,
    playback,
    navigate,
    closeLyricsView,
    toggleFavorite,
    togglePlayPause,
    playNext,
    playPrev,
    seekTo,
    skipBy,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    toggleKaraokeMode,
    karaokeStatus,
    isTrackKaraokeReady,
    playTrack,
    removeFromQueue,
    activeModal,
    setActiveModal,
    commandPaletteOpen,
    notificationsOpen,
    pushToast,
  } = useNyrPlay();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const { auroraVisible, reduced } = useLyricsCollabStage();
  const volRef = useRef<HTMLDivElement | null>(null);
  const volDragRef = useRef(false);
  const lyricCache = useRef<Map<string, LyricsState>>(new Map());
  const requestRef = useRef(0);
  const lyricScrollRef = useRef<HTMLDivElement | null>(null);
  const lyricLineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [isScrolled, setIsScrolled] = useState(false);
  const [lyricState, setLyricState] = useState<LyricsState>(IDLE_LYRICS);

  const isFav = favoriteIds.includes(currentTrack.id);
  const videoId = currentTrack.videoId || currentTrack.id;
  const isKaraokeActive = Boolean(audio.karaokeMode);
  const isCurrentReady = isTrackKaraokeReady(currentTrack);

  useEffect(() => {
    const scrollContainer = rootRef.current?.closest('[data-lyrics-scroll-container]') as HTMLElement | null;
    const onScroll = () => {
      const top = scrollContainer ? scrollContainer.scrollTop : window.scrollY;
      setIsScrolled(top > 12);
    };
    onScroll();
    const target: EventTarget = scrollContainer || window;
    target.addEventListener('scroll', onScroll, { passive: true } as AddEventListenerOptions);
    return () => target.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (activeModal || commandPaletteOpen || notificationsOpen) return;
      if (queueOpen) {
        setQueueOpen(false);
        return;
      }
      closeLyricsView();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, commandPaletteOpen, notificationsOpen, queueOpen, setQueueOpen, closeLyricsView]);

  const loadLyrics = useCallback(
    async (targetVideoId: string, options?: { force?: boolean }) => {
      if (!targetVideoId) {
        setLyricState(IDLE_LYRICS);
        return;
      }
      const cached = lyricCache.current.get(targetVideoId);
      if (cached && !options?.force) {
        setLyricState(cached);
        return;
      }

      const requestId = requestRef.current + 1;
      requestRef.current = requestId;
      setLyricState({
        status: 'loading',
        lines: [],
        source: '',
        hasTimestamps: false,
        error: '',
      });

      try {
        const result = await api.lyrics(targetVideoId);
        if (requestRef.current !== requestId) return;
        const lines = (result.lines ?? [])
          .filter((line) => line.text.trim().length > 0)
          .map((line) => ({ timeSec: line.timeSec, text: line.text.trim() }));
        const next: LyricsState = lines.length
          ? {
              status: 'ready',
              lines,
              source: result.source || 'Music Library',
              hasTimestamps: Boolean(result.hasTimestamps),
              error: '',
            }
          : {
              status: 'empty',
              lines: [],
              source: result.source || '',
              hasTimestamps: false,
              error: result.error ?? '',
            };
        lyricCache.current.set(targetVideoId, next);
        setLyricState(next);
      } catch (error) {
        if (requestRef.current !== requestId) return;
        setLyricState({
          status: 'error',
          lines: [],
          source: '',
          hasTimestamps: false,
          error: error instanceof Error ? error.message : 'Lyrics request failed',
        });
      }
    },
    []
  );

  useEffect(() => {
    requestRef.current += 1;
    if (!videoId) {
      setLyricState(IDLE_LYRICS);
      return;
    }
    if (!lyrics.autoFetchLrc) {
      setLyricState(IDLE_LYRICS);
      return;
    }
    void loadLyrics(videoId);
  }, [videoId, lyrics.autoFetchLrc, loadLyrics]);

  const handleVolumePointer = (clientX: number) => {
    const el = volRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setVolume(Math.round(ratio * 100));
  };

  const [liveTimeSec, setLiveTimeSec] = useState(progressSec);

  useEffect(() => {
    setLiveTimeSec(progressSec);
  }, [progressSec, videoId]);

  const displayLines = lyricState.lines;
  const timingAvailable = lyricState.hasTimestamps;
  const effectiveSyncMode =
    !timingAvailable || lyrics.syncMode === 'static' ? 'static' : lyrics.syncMode;

  useEffect(() => {
    if (!isPlaying || effectiveSyncMode === 'static' || reduced) {
      return;
    }
    let rafId = 0;
    const tick = () => {
      const pos = audioEngine.getPositionSec();
      if (typeof pos === 'number' && Number.isFinite(pos)) {
        setLiveTimeSec(pos);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, effectiveSyncMode, reduced, videoId]);

  const adjustedTime = liveTimeSec + lyrics.offsetSec;

  const activeLineIndex = useMemo(() => {
    if (!displayLines.length || effectiveSyncMode === 'static') return -1;
    let found = 0;
    for (let i = 0; i < displayLines.length; i++) {
      if (adjustedTime >= displayLines[i].timeSec) {
        found = i;
      } else {
        break;
      }
    }
    return found;
  }, [displayLines, adjustedTime, effectiveSyncMode]);

  useEffect(() => {
    if (activeLineIndex < 0) return;
    const container = lyricScrollRef.current;
    const line = lyricLineRefs.current[activeLineIndex];
    if (!container || !line) return;
    const containerRect = container.getBoundingClientRect();
    const lineRect = line.getBoundingClientRect();
    const target =
      container.scrollTop + (lineRect.top - containerRect.top) - (container.clientHeight - lineRect.height) / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }, [activeLineIndex, videoId]);

  const queueTracks = queueIds
    .map((id) => tracks.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  const inactiveFontClass =
    lyrics.fontSize === 'compact'
      ? 'text-title-lg'
      : lyrics.fontSize === 'cinema'
        ? 'text-headline-lg'
        : 'text-headline-md';

  const activeFontClass =
    lyrics.fontSize === 'compact'
      ? 'text-headline-md'
      : lyrics.fontSize === 'cinema'
        ? 'text-[52px] leading-[56px] font-bold tracking-tight'
        : 'text-display-lg';

  const stepOffset = (delta: number) => {
    const next = Math.round((lyrics.offsetSec + delta) * 10) / 10;
    const clamped = Math.max(-5, Math.min(5, next));
    updateLyrics({ offsetSec: clamped });
  };

  const adjustFontSize = (dir: 'down' | 'up') => {
    const order: ('compact' | 'standard' | 'cinema')[] = ['compact', 'standard', 'cinema'];
    const idx = order.indexOf(lyrics.fontSize);
    const nextIdx = dir === 'up' ? Math.min(order.length - 1, idx + 1) : Math.max(0, idx - 1);
    updateLyrics({ fontSize: order[nextIdx] });
    pushToast('Lyrics Size', `Set to ${order[nextIdx]}`, 'info');
  };

  const requestLyrics = () => {
    if (!videoId) {
      pushToast('Nothing Playing', 'Play a track to fetch its lyrics.', 'warning');
      return;
    }
    if (!lyrics.autoFetchLrc) updateLyrics({ autoFetchLrc: true });
    void loadLyrics(videoId, { force: true });
  };

  const syncBadge = (() => {
    if (lyricState.status === 'loading') return 'Fetching lyrics…';
    if (lyricState.status === 'ready') {
      return timingAvailable ? `${lyricState.source || 'Music Library'} • Timed` : `${lyricState.source || 'Music Library'} • Untimed`;
    }
    if (lyricState.status === 'empty') return 'No lyrics found';
    if (lyricState.status === 'error') return 'Lyrics unavailable';
    return lyrics.autoFetchLrc ? 'Lyrics on demand' : 'Auto-fetch off';
  })();

  const renderLyricsBody = () => {
    if (!videoId) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
          <span className="material-symbols-outlined text-[48px] text-dark-outline">music_note</span>
          <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Nothing is playing yet
          </p>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-sm">
            Pick a track from your library or search for music, then its lyrics will load here.
          </p>
          <button
            type="button"
            onClick={() => navigate('search')}
            className="mt-2 px-4 py-2 rounded-full liquid-glass border border-white/15 font-label text-label-md text-light-primary dark:text-dark-primary hover:bg-white/10"
          >
            Search music
          </button>
        </div>
      );
    }

    if (lyricState.status === 'loading') {
      return (
        <div
          className={`flex flex-1 flex-col gap-6 py-4 pr-2 ${
            lyrics.alignment === 'center' ? 'items-center' : 'items-start'
          }`}
        >
          {['w-3/4', 'w-2/3', 'w-4/5', 'w-1/2', 'w-3/4', 'w-3/5'].map((w, i) => (
            <div key={i} className={`h-8 ${w} rounded-lg shimmer-surface`} />
          ))}
        </div>
      );
    }

    if (lyricState.status === 'empty' || lyricState.status === 'error') {
      const isError = lyricState.status === 'error';
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
          <span className="material-symbols-outlined text-[48px] text-dark-outline">
            {isError ? 'cloud_off' : 'lyrics'}
          </span>
          <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            {isError ? 'Could not reach the lyrics service' : 'No lyrics for this track'}
          </p>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-sm">
            {isError
              ? lyricState.error || 'The local bridge did not return lyrics.'
              : 'No lyrics found for this recording. Try another track or check again later.'}
          </p>
          <button
            type="button"
            onClick={requestLyrics}
            className="mt-2 px-4 py-2 rounded-full liquid-glass border border-dark-primary/40 font-label text-label-md text-dark-primary hover:bg-dark-primary-container/20"
          >
            {isError ? 'Retry lyrics' : 'Check again'}
          </button>
        </div>
      );
    }

    if (lyricState.status === 'idle') {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
          <span className="material-symbols-outlined text-[48px] text-dark-outline">lyrics</span>
          <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Lyrics are not loaded
          </p>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-sm">
            Auto-fetch is off. Load the lyrics for {currentTrack.title}.
          </p>
          <button
            type="button"
            onClick={requestLyrics}
            className="mt-2 px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
          >
            Fetch lyrics
          </button>
        </div>
      );
    }

    return (
      <motion.div
        key={`lrc-lines-${videoId}`}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.24 }}
        ref={lyricScrollRef}
        className={`flex flex-1 flex-col gap-5 py-14 overflow-y-auto pr-2 ${
          lyrics.alignment === 'center' ? 'text-center items-center' : 'text-left'
        }`}
      >
        {displayLines.map((line, idx) => {
          const isActive = idx === activeLineIndex && effectiveSyncMode !== 'static';
          const isPast = effectiveSyncMode !== 'static' && activeLineIndex >= 0 && idx < activeLineIndex;
          const distance = activeLineIndex >= 0 ? Math.abs(idx - activeLineIndex) : 0;

          const nextLineSec =
            displayLines[idx + 1]?.timeSec ?? Math.max(line.timeSec + 5.5, currentTrack.durationSec);
          const spanSec = Math.max(0.45, nextLineSec - line.timeSec);
          const lineProgress = Math.min(
            1,
            Math.max(0, (adjustedTime - line.timeSec) / spanSec)
          );
          const words = line.text.split(/\s+/).filter(Boolean);
          const wordWeights = words.map((w) => Math.max(2, w.length + 1));
          const totalWeight = Math.max(1, wordWeights.reduce((acc, w) => acc + w, 0));

          const targetScale =
            effectiveSyncMode === 'static' || reduced
              ? 1
              : isActive
                ? 1.02
                : distance === 1
                  ? 0.85
                  : 0.78;
          const targetOpacity =
            effectiveSyncMode === 'static'
              ? 0.92
              : isActive
                ? 1
                : distance === 1
                  ? 0.56
                  : distance === 2
                    ? 0.34
                    : 0.2;
          const targetY =
            effectiveSyncMode === 'static' || reduced
              ? 0
              : isActive
                ? 0
                : isPast
                  ? -4
                  : 5;
          const targetBlur =
            effectiveSyncMode === 'static' || reduced
              ? 'blur(0px)'
              : isActive
                ? 'blur(0px)'
                : distance === 1
                  ? 'blur(0.4px)'
                  : 'blur(1px)';

          const litColor = isKaraokeActive
            ? '#6EE7B7'
            : 'var(--nyr-accent-soft, #EDE0FF)';
          const dimColor = isPast
            ? 'rgba(232, 223, 238, 0.42)'
            : 'rgba(232, 223, 238, 0.34)';

          return (
            <motion.button
              key={`${line.timeSec}-${idx}`}
              ref={(element) => {
                lyricLineRefs.current[idx] = element;
              }}
              type="button"
              initial={false}
              animate={{
                scale: targetScale,
                opacity: targetOpacity,
                y: targetY,
                filter: targetBlur,
              }}
              transition={
                reduced
                  ? { duration: 0.14 }
                  : { type: 'spring', stiffness: 210, damping: 26, mass: 0.88 }
              }
              whileHover={lyrics.clickLineToSeek ? { x: lyrics.alignment === 'center' ? 0 : 4, opacity: Math.max(0.82, targetOpacity) } : undefined}
              whileTap={lyrics.clickLineToSeek ? { scale: Math.max(0.75, targetScale * 0.98) } : undefined}
              onClick={() => {
                if (lyrics.clickLineToSeek && timingAvailable) {
                  const targetSec = Math.max(0, line.timeSec - lyrics.offsetSec);
                  setLiveTimeSec(targetSec);
                  seekTo(targetSec);
                }
              }}
              style={{
                transformOrigin: lyrics.alignment === 'center' ? 'center center' : 'left center',
                willChange: 'transform, opacity',
              }}
              className={`group w-full flex flex-col gap-1.5 focus:outline-none ${
                lyrics.alignment === 'center' ? 'items-center text-center' : 'items-start text-left'
              } ${
                lyrics.clickLineToSeek && timingAvailable
                  ? 'cursor-pointer'
                  : 'cursor-default'
              }`}
            >
              {isActive ? (
                <span
                  className={`font-headline ${activeFontClass} w-full flex flex-wrap gap-x-2.5 gap-y-0.5 ${
                    lyrics.alignment === 'center' ? 'justify-center text-center' : 'justify-start text-left'
                  }`}
                >
                  {(() => {
                    let cursor = 0;
                    const effectiveProgress =
                      effectiveSyncMode === 'line'
                        ? Math.min(1, lineProgress / 0.42)
                        : lineProgress;
                    return words.map((word, wIdx) => {
                      const weight = wordWeights[wIdx];
                      const start = cursor / totalWeight;
                      cursor += weight;
                      const end = cursor / totalWeight;
                      const span = Math.max(0.06, end - start);
                      const wordFill = Math.min(1, Math.max(0, (effectiveProgress - start) / span));
                      const easedFill = 1 - Math.pow(1 - wordFill, 2);
                      const fillPct = Math.round(easedFill * 100);
                      const trailPct = Math.min(100, fillPct + 10);

                      return (
                        <span
                          key={`${word}-${wIdx}`}
                          className="inline-block transition-[filter] duration-150"
                          style={{
                            backgroundImage: `linear-gradient(90deg, ${litColor} 0%, ${litColor} ${fillPct}%, ${dimColor} ${trailPct}%, ${dimColor} 100%)`,
                            WebkitBackgroundClip: 'text',
                            backgroundClip: 'text',
                            WebkitTextFillColor: 'transparent',
                            color: 'transparent',
                            transform: reduced
                              ? undefined
                              : `translateY(${(-2.4 * easedFill).toFixed(2)}px) scale(${(1 + 0.025 * easedFill).toFixed(4)})`,
                            filter:
                              wordFill > 0.15
                                ? isKaraokeActive
                                  ? `drop-shadow(0 0 ${(14 * easedFill).toFixed(1)}px rgba(52, 211, 153, 0.48))`
                                  : `drop-shadow(0 0 ${(14 * easedFill).toFixed(1)}px rgba(var(--nyr-accent-rgb, 168, 85, 247), 0.42))`
                                : undefined,
                          }}
                        >
                          {word}
                        </span>
                      );
                    });
                  })()}
                </span>
              ) : (
                <span
                  className={`font-headline w-full ${
                    effectiveSyncMode === 'static' ? inactiveFontClass : activeFontClass
                  } ${
                    lyrics.alignment === 'center' ? 'text-center' : 'text-left'
                  } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
                >
                  {line.text}
                </span>
              )}
            </motion.button>
          );
        })}
      </motion.div>
    );
  };

  return (
    <div ref={rootRef} className="relative z-10 min-h-screen w-full flex flex-col justify-between overflow-x-clip text-dark-on-surface">
      <motion.div
        aria-hidden="true"
        initial={false}
        animate={{
          opacity: auroraVisible ? 1 : 0,
          y: auroraVisible ? 0 : 36,
        }}
        transition={{
          duration: reduced ? 0.16 : 0.42,
          ease: [0.22, 1, 0.36, 1],
        }}
        className="pointer-events-none fixed inset-0 z-0"
      >
        <LyricsAuroraCanvas
          isPlaying={isPlaying}
          accentColor={appearance.accentColor}
          reducedMotion={appearance.motionProfile === 'reduced'}
        />
      </motion.div>

      {/* Distinct Karaoke Concert Stage Backdrop (only rendered when Karaoke Mode is ON) */}
      <AnimatePresence>
        {isKaraokeActive && (
          <motion.div
            key="karaoke-stage-aura"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
          >
            <div
              className="absolute -top-32 left-1/4 w-[38rem] h-[38rem] rounded-full blur-[120px] opacity-35"
              style={{
                background: 'radial-gradient(circle, rgba(16,185,129,0.55) 0%, rgba(6,182,212,0.18) 55%, transparent 75%)',
              }}
            />
            <div
              className="absolute -bottom-32 right-1/5 w-[36rem] h-[36rem] rounded-full blur-[130px] opacity-30"
              style={{
                background: 'radial-gradient(circle, rgba(168,85,247,0.45) 0%, rgba(16,185,129,0.2) 55%, transparent 75%)',
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Minimalist Top Bar */}
      <header
        className={`sticky top-5 z-20 mx-5 mt-5 px-5 py-3 rounded-xl border transition-all duration-300 flex flex-wrap items-center justify-between gap-4 ${
          isScrolled ? 'liquid-glass border-white/15 shadow-lg' : 'bg-transparent border-transparent shadow-none'
        }`}
      >
        <CollabSlot id="topbar-left" variant="bar">
          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={closeLyricsView}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full liquid-glass border border-white/15 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/60 transition-colors"
            >
              <span className="material-symbols-outlined text-title-md">arrow_back</span>
              <span>Back</span>
            </button>

            {isKaraokeActive ? (
              <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-emerald-500/15 border border-emerald-400/45 shadow-[0_0_24px_rgba(16,185,129,0.22)]">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-label text-label-md text-emerald-200 tracking-wide">
                  KARAOKE STAGE • VOCAL OFF
                </span>
                <button
                  type="button"
                  onClick={toggleKaraokeMode}
                  className="ml-1 px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 font-mono text-[11px] text-white transition-colors"
                >
                  Matikan
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 px-4 py-2 rounded-full liquid-glass border border-white/15">
                <img src={logo} alt="NyrPlay logo" className="w-5 h-5 object-contain" />
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Now Playing
                </span>
                <span className="px-2 py-0.5 rounded-sm bg-dark-primary-container/25 border border-dark-primary/30 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                  {currentTrack.format} • {audio.sampleRate.split(' / ')[0]}
                </span>
              </div>
            )}
          </div>
        </CollabSlot>

        <CollabSlot id="topbar-right" variant="bar">
          <div className="flex flex-wrap items-center gap-2.5">
            <motion.button
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              type="button"
              disabled={lyricState.status === 'loading' || !videoId}
              onClick={requestLyrics}
              className={`px-3.5 py-1.5 rounded-full liquid-glass border font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-60 ${
                lyricState.status === 'ready'
                  ? 'border-white/15 text-light-primary dark:text-dark-primary'
                  : 'border-dark-primary/40 text-dark-primary'
              }`}
            >
              <span
                className={`material-symbols-outlined text-label-md ${
                  lyricState.status === 'loading' ? 'animate-spin' : ''
                }`}
              >
                {lyricState.status === 'loading'
                  ? 'sync'
                  : lyricState.status === 'ready'
                    ? 'verified'
                    : 'download'}
              </span>
              <span>{syncBadge}</span>
            </motion.button>

            {/* Offset Stepper */}
            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-full liquid-glass border border-white/15 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <button
                type="button"
                aria-label="Decrease lyric offset"
                onClick={() => stepOffset(-0.5)}
                className="w-5 h-5 rounded-full hover:bg-white/10 flex items-center justify-center text-dark-primary"
              >
                -
              </button>
              <span className="px-1 tabular-nums">
                Offset: {lyrics.offsetSec >= 0 ? `+${lyrics.offsetSec.toFixed(1)}s` : `${lyrics.offsetSec.toFixed(1)}s`}
              </span>
              <button
                type="button"
                aria-label="Increase lyric offset"
                onClick={() => stepOffset(0.5)}
                className="w-5 h-5 rounded-full hover:bg-white/10 flex items-center justify-center text-dark-primary"
              >
                +
              </button>
            </div>

            <button
              type="button"
              aria-label="Toggle alignment"
              title={`Alignment: ${lyrics.alignment}`}
              onClick={() => updateLyrics({ alignment: lyrics.alignment === 'left' ? 'center' : 'left' })}
              className="p-2 rounded-full liquid-glass border border-white/15 text-light-primary dark:text-dark-primary hover:bg-white/10"
            >
              <span className="material-symbols-outlined text-title-md">
                {lyrics.alignment === 'center' ? 'format_align_center' : 'format_align_left'}
              </span>
            </button>

            <button
              type="button"
              aria-label="Decrease font size"
              onClick={() => adjustFontSize('down')}
              className="px-3 py-1.5 rounded-full liquid-glass border border-white/15 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface"
            >
              Aa-
            </button>
            <button
              type="button"
              aria-label="Increase font size"
              onClick={() => adjustFontSize('up')}
              className="px-3 py-1.5 rounded-full liquid-glass border border-white/15 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface"
            >
              Aa+
            </button>

            <WindowHeaderControls />
          </div>
        </CollabSlot>
      </header>

      {/* Full-Screen Player Main Stage */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-8 lg:px-10 py-8">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left Column: Standard 5-Col Now Playing vs Compact 4-Col Karaoke Stage Deck */}
          <motion.section
            layout
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className={`${isKaraokeActive ? 'lg:col-span-4' : 'lg:col-span-5'} flex flex-col gap-gutter-lg`}
          >
            <CollabSlot id="artwork" variant="card" className="w-full">
              <div className={`relative ${isKaraokeActive ? 'max-w-[260px] mx-auto w-full' : 'w-full'}`}>
                <div
                  className={`absolute -inset-4 rounded-3xl blur-2xl pointer-events-none transition-colors duration-500 ${
                    isKaraokeActive
                      ? 'bg-gradient-to-tr from-emerald-500/45 via-cyan-400/25 to-violet-500/30'
                      : 'bg-gradient-to-tr from-electric-purple/35 via-lavender-glow/20 to-transparent'
                  }`}
                  aria-hidden="true"
                />
                {currentTrack.cover ? (
                  <motion.img
                    key={`${currentTrack.id}-${currentTrack.cover}`}
                    initial={{ opacity: 0.45, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.35 }}
                    src={currentTrack.cover}
                    alt={currentTrack.title}
                    referrerPolicy="no-referrer"
                    className={`relative w-full aspect-square rounded-2xl object-cover shadow-2xl border transition-colors duration-500 ${
                      isKaraokeActive ? 'border-emerald-400/55 ring-2 ring-emerald-400/25' : 'border-white/15'
                    }`}
                  />
                ) : (
                  <div className="relative w-full aspect-square rounded-2xl border border-white/15 bg-dark-surface-container-high flex items-center justify-center">
                    <span className="material-symbols-outlined text-[80px] text-dark-outline">album</span>
                  </div>
                )}
                {isKaraokeActive && (
                  <div className="absolute bottom-3 left-3 right-3 px-3 py-1.5 rounded-full bg-black/70 backdrop-blur-md border border-emerald-400/40 flex items-center justify-between">
                    <span className="font-mono text-[10px] tracking-wider text-emerald-300 uppercase">
                      Instrumental Stage
                    </span>
                    <span className="flex items-end gap-0.5 h-3">
                      <span className="w-1 bg-emerald-400 rounded-full animate-pulse h-2" />
                      <span className="w-1 bg-cyan-300 rounded-full animate-pulse h-3" />
                      <span className="w-1 bg-emerald-300 rounded-full animate-pulse h-1.5" />
                    </span>
                  </div>
                )}
              </div>
            </CollabSlot>

            <CollabSlot id="track-meta" variant="text">
              <div className="flex items-center justify-between gap-gutter-md">
                <div className="flex flex-col min-w-0">
                  <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface truncate">
                    {currentTrack.title}
                  </h1>
                  <button
                    type="button"
                    onClick={() => navigate('artist')}
                    className="font-body text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary truncate text-left"
                  >
                    {currentTrack.artist} • {currentTrack.album}
                  </button>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Favorite track"
                    onClick={() => toggleFavorite(currentTrack.id)}
                    className={`p-2.5 rounded-full liquid-glass border border-white/15 transition-colors ${
                      isFav ? 'text-dark-primary' : 'text-dark-on-surface-variant hover:text-dark-on-surface'
                    }`}
                  >
                    <span className={`material-symbols-outlined text-title-md ${isFav ? 'material-symbols-filled' : ''}`}>
                      favorite
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Track details"
                    onClick={() => setActiveModal({ type: 'track-details', trackId: currentTrack.id })}
                    className="p-2.5 rounded-full liquid-glass border border-white/15 text-dark-on-surface-variant hover:text-dark-on-surface transition-colors"
                  >
                    <span className="material-symbols-outlined text-title-md">more_horiz</span>
                  </button>
                </div>
              </div>
            </CollabSlot>

            {/* Integrated Waveform + Transport */}
            <CollabSlot id="player-deck" variant="card">
              <div className="p-5 rounded-2xl liquid-glass border border-white/15 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5 group">
                <WaveformSeekbar heightClass="h-7" barMaxPx={22} />
                <div className="flex items-center justify-between font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums px-1">
                  <span>{formatTime(progressSec)}</span>
                  <span>{currentTrack.durationLabel}</span>
                </div>
              </div>

              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  aria-label="Shuffle"
                  onClick={toggleShuffle}
                  className={`p-2 rounded-full hover:bg-white/10 transition-colors ${
                    shuffle ? 'text-dark-primary' : 'text-dark-on-surface-variant'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-md">shuffle</span>
                </button>
                <button
                  type="button"
                  aria-label={`Rewind ${playback.skipStepSec}s`}
                  onClick={() => skipBy(-playback.skipStepSec)}
                  className="px-2 py-1 rounded-full text-dark-on-surface-variant hover:text-dark-primary hover:bg-white/10 font-mono text-mono-sm"
                >
                  -{playback.skipStepSec}s
                </button>
                <button
                  type="button"
                  aria-label="Previous track"
                  onClick={playPrev}
                  className="p-2 rounded-full text-light-on-surface dark:text-dark-on-surface hover:bg-white/10"
                >
                  <span className="material-symbols-outlined text-headline-md material-symbols-filled">
                    skip_previous
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  onClick={togglePlayPause}
                  className="w-14 h-14 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center hover:brightness-110 active:scale-95 transition-transform shadow-xl"
                >
                  {appearance.robotEyesPlayer !== false ? (
                    <RobotEyesIcon
                      isPlaying={isPlaying}
                      bpm={currentTrack.bpm}
                      size={46}
                      trackId={currentTrack.id}
                      reducedMotion={appearance.motionProfile === 'reduced'}
                    />
                  ) : (
                    <span className="material-symbols-outlined text-headline-md material-symbols-filled">
                      {isPlaying ? 'pause' : 'play_arrow'}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Next track"
                  onClick={playNext}
                  className="p-2 rounded-full text-light-on-surface dark:text-dark-on-surface hover:bg-white/10"
                >
                  <span className="material-symbols-outlined text-headline-md material-symbols-filled">
                    skip_next
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Forward ${playback.skipStepSec}s`}
                  onClick={() => skipBy(playback.skipStepSec)}
                  className="px-2 py-1 rounded-full text-dark-on-surface-variant hover:text-dark-primary hover:bg-white/10 font-mono text-mono-sm"
                >
                  +{playback.skipStepSec}s
                </button>
                <button
                  type="button"
                  aria-label="Repeat"
                  onClick={cycleRepeat}
                  className={`p-2 rounded-full hover:bg-white/10 transition-colors ${
                    repeatMode !== 'off' ? 'text-dark-primary' : 'text-dark-on-surface-variant'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-md">
                    {repeatMode === 'one' ? 'repeat_one' : 'repeat'}
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-between pt-gutter-xs border-t border-white/10">
                <div className="flex items-center gap-gutter-xs">
                  <button
                    type="button"
                    aria-label="Toggle Mute"
                    onClick={() => setVolume(volume === 0 ? 78 : 0)}
                    className="text-dark-on-surface-variant hover:text-dark-primary"
                  >
                    <span className="material-symbols-outlined text-title-md">
                      {volume === 0 ? 'volume_off' : volume < 45 ? 'volume_down' : 'volume_up'}
                    </span>
                  </button>
                  <div
                    ref={volRef}
                    role="slider"
                    aria-label="Volume"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={volume}
                    tabIndex={0}
                    onPointerDown={(e) => {
                      volDragRef.current = true;
                      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                      handleVolumePointer(e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (volDragRef.current) handleVolumePointer(e.clientX);
                    }}
                    onPointerUp={() => {
                      volDragRef.current = false;
                    }}
                    className="relative w-24 h-3 flex items-center cursor-pointer select-none"
                  >
                    <div className="w-full h-1.5 rounded-full bg-dark-surface-container-highest/80 flex items-center">
                      <div className="h-full rounded-full bg-dark-primary-container" style={{ width: `${volume}%` }} />
                      <span className="w-2.5 h-2.5 -ml-1 rounded-full bg-light-on-surface dark:bg-dark-on-surface" />
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Karaoke Mode"
                    aria-pressed={isKaraokeActive}
                    title={
                      isKaraokeActive
                        ? 'Mode Karaoke Aktif — klik untuk mematikan (fade kembali 3 detik)'
                        : isCurrentReady
                          ? 'Lagu Siap Karaoke! Klik untuk aktifkan Mode Karaoke (fade 3 detik)'
                          : 'Lagu belum diproses Karaoke — klik untuk menuju Add Karaoke Music di Settings → Playback'
                    }
                    onClick={toggleKaraokeMode}
                    className={`relative p-2 rounded-full transition-colors ${
                      isKaraokeActive
                        ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/60 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                        : isCurrentReady
                          ? 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                          : 'text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/10'
                    }`}
                  >
                    <span className="material-symbols-outlined text-title-md">
                      {isKaraokeActive ? 'mic_off' : 'mic'}
                    </span>
                    {isCurrentReady && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="Equalizer"
                    title="Equalizer Settings"
                    onClick={() => navigate('settings', { settingsTab: 'equalizer' })}
                    className="p-2 rounded-full text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/10"
                  >
                    <span className="material-symbols-outlined text-title-md">equalizer</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Queue"
                    title="Toggle Up Next Queue"
                    onClick={() => setQueueOpen(!queueOpen)}
                    className={`p-2 rounded-full transition-colors ${
                      queueOpen ? 'bg-dark-primary-container/30 text-dark-primary' : 'text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/10'
                    }`}
                  >
                    <span className="material-symbols-outlined text-title-md">queue_music</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Exit full screen"
                    title="Exit Full Screen"
                    onClick={closeLyricsView}
                    className="p-2 rounded-full text-dark-on-surface-variant hover:text-dark-primary hover:bg-white/10"
                  >
                    <span className="material-symbols-outlined text-title-md">fullscreen_exit</span>
                  </button>
                </div>
              </div>
            </div>
            </CollabSlot>
          </motion.section>

          {/* Right Stage: Standard 7-Col Lyrics vs Expanded 8-Col Concert Karaoke Stage */}
          <CollabSlot
            id="lyrics-panel"
            variant="card"
            className={isKaraokeActive ? 'lg:col-span-8' : 'lg:col-span-7'}
          >
            <motion.section
              layout
              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              className={`${
                isKaraokeActive
                  ? 'border-emerald-400/35 shadow-[0_0_50px_rgba(16,185,129,0.14)]'
                  : 'border-white/15'
              } w-full p-7 lg:p-8 rounded-2xl liquid-glass border flex flex-col gap-6 max-h-[75vh] min-h-[420px] transition-colors duration-500`}
            >
              <CollabSlot id="lyrics-divider" variant="divider" className="pb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-label text-label-md uppercase tracking-wider ${
                        isKaraokeActive ? 'text-emerald-300' : 'text-light-primary dark:text-dark-primary'
                      }`}
                    >
                      {isKaraokeActive
                        ? 'Karaoke Sing-Along Stage'
                        : timingAvailable
                          ? 'Synchronized Lyrics'
                          : 'Lyrics'}
                    </span>
                    {isKaraokeActive && (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/45 font-mono text-[11px] text-emerald-200 inline-flex items-center gap-1">
                        <span className="material-symbols-outlined text-label-sm">mic_off</span>
                        <span>Vocal Muted • Instrumental AI</span>
                      </span>
                    )}
                    <span className="font-mono text-mono-sm text-dark-outline">
                      •{' '}
                      {lyricState.status !== 'ready'
                        ? 'Not loaded'
                        : effectiveSyncMode === 'word'
                          ? 'Word-by-Word'
                          : effectiveSyncMode === 'line'
                            ? 'Line Sync'
                            : 'Static Sheet'}
                    </span>
                  </div>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                    {formatTime(progressSec)} / {currentTrack.durationLabel}
                  </span>
                </div>
              </CollabSlot>

              <CollabSlot id="lyrics-body" variant="text" className="flex-1 min-h-0 flex flex-col">
                <AnimatePresence mode="wait">{renderLyricsBody()}</AnimatePresence>
              </CollabSlot>
            </motion.section>
          </CollabSlot>
        </div>
      </main>

      {/* Slide-out Up Next Queue Drawer on Full Screen Player */}
      <AnimatePresence>
        {queueOpen && (
          <motion.aside
            initial={{ x: '105%', opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '105%', opacity: 0.6 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="fixed top-4 right-4 bottom-4 w-80 z-40 rounded-2xl liquid-glass border border-white/15 p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">Up Next</h2>
                <p className="font-mono text-mono-sm text-dark-primary">{queueTracks.length} queued tracks</p>
              </div>
              <button
                type="button"
                aria-label="Close queue"
                onClick={() => setQueueOpen(false)}
                className="p-1.5 rounded-full text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/10"
              >
                <span className="material-symbols-outlined text-title-md">close</span>
              </button>
            </div>

            <div className="flex flex-col gap-gutter-sm overflow-y-auto flex-1 pr-1">
              {queueTracks.map((tr) => (
                <div
                  key={tr.id}
                  className="group p-gutter-sm rounded-lg hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 flex items-center gap-gutter-sm transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => playTrack(tr.id)}
                    className="flex-1 min-w-0 flex items-center gap-gutter-sm text-left"
                  >
                    <LiquidImage
                      src={tr.cover}
                      alt={tr.title}
                      wrapperClassName="w-10 h-10 rounded shrink-0"
                      className="w-full h-full object-cover"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {tr.title}
                      </p>
                      <p className="font-body text-label-md text-dark-on-surface-variant truncate">{tr.artist}</p>
                    </div>
                  </button>
                  <span className="font-mono text-mono-sm text-dark-outline tabular-nums">{tr.durationLabel}</span>
                  <button
                    type="button"
                    aria-label="Remove from queue"
                    onClick={() => removeFromQueue(tr.id)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-dark-outline hover:text-dark-error transition-opacity"
                  >
                    <span className="material-symbols-outlined text-title-md">close</span>
                  </button>
                </div>
              ))}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
};
