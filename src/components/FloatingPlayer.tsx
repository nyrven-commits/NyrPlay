import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { audioEngine } from '../audio/synthAudioEngine';
import { BASE_WAVEFORM } from '../data/catalog';
import { useNyrPlay } from '../context/NyrPlayContext';
import { RobotEyesIcon } from './RobotEyesIcon';
import { LiquidImage } from './Shimmer';

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const WaveformSeekbar: React.FC<{
  heightClass?: string;
  barMaxPx?: number;
}> = ({ heightClass = 'h-6', barMaxPx = 20 }) => {
  const { currentTrack, progressSec, seekTo, isPlaying, appearance } = useNyrPlay();
  const barRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [spectrum, setSpectrum] = useState<number[]>([]);

  useEffect(() => {
    if (!isPlaying || !appearance.waveform60fps) {
      setSpectrum([]);
      return;
    }
    const id = window.setInterval(() => {
      setSpectrum(audioEngine.getSpectrumSample(16));
    }, 90);
    return () => window.clearInterval(id);
  }, [isPlaying, appearance.waveform60fps]);

  const progress = currentTrack.durationSec > 0 ? Math.min(1, progressSec / currentTrack.durationSec) : 0;
  // Cloud catalog tracks may not carry a waveform; fall back so the player
  // never crashes on `heights.length`.
  const heights =
    Array.isArray(currentTrack.waveform) && currentTrack.waveform.length > 0
      ? currentTrack.waveform
      : BASE_WAVEFORM;
  const activeCount = Math.round(progress * heights.length);

  const handlePointerSeek = (clientX: number) => {
    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    seekTo(ratio * currentTrack.durationSec);
  };

  return (
    <div
      ref={barRef}
      role="slider"
      aria-label="Seek track"
      aria-valuemin={0}
      aria-valuemax={currentTrack.durationSec}
      aria-valuenow={Math.round(progressSec)}
      tabIndex={0}
      onPointerDown={(e) => {
        draggingRef.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        handlePointerSeek(e.clientX);
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) handlePointerSeek(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') seekTo(progressSec + 5);
        if (e.key === 'ArrowLeft') seekTo(progressSec - 5);
      }}
      className={`relative flex-1 ${heightClass} flex items-center justify-between gap-[3px] px-1 cursor-pointer select-none group`}
    >
      {heights.map((pct, idx) => {
        const isPlayed = idx < activeCount;
        const isHead = idx === activeCount;
        const liveBoost =
          isPlaying && spectrum.length > 0 && idx <= activeCount
            ? Math.round((spectrum[idx % spectrum.length] / 100) * 5)
            : 0;
        const barH = isHead
          ? barMaxPx + 2
          : Math.max(4, Math.min(barMaxPx + 2, Math.round((pct / 100) * barMaxPx) + liveBoost));

        return (
          <span
            key={idx}
            className={`w-[3px] rounded-full transition-all duration-75 ${
              isHead
                ? 'bg-light-on-surface dark:bg-dark-on-surface'
                : isPlayed
                  ? 'bg-gradient-to-t from-electric-purple to-lavender-glow'
                  : 'bg-black/15 dark:bg-dark-on-surface/20 group-hover:bg-black/30 dark:group-hover:bg-dark-on-surface/35'
            }`}
            style={{
              height: `${barH}px`,
              boxShadow: isHead ? '0 0 10px rgba(232,223,238,0.9)' : undefined,
            }}
          />
        );
      })}
    </div>
  );
};

export const FloatingPlayer: React.FC = () => {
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
    togglePlayPause,
    playNext,
    playPrev,
    skipBy,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    toggleFavorite,
    playTrack,
    removeFromQueue,
    navigate,
    setActiveModal,
    appearance,
    audio,
    playback,
    updateAudio,
    applyFxMode,
    crossfadeAnimating,
    crossfadeDirection,
  } = useNyrPlay();

  const volRef = useRef<HTMLDivElement | null>(null);
  const volDragRef = useRef(false);
  const queueRef = useRef<HTMLElement | null>(null);
  const fxPopoverRef = useRef<HTMLDivElement | null>(null);
  const fxPopoverId = useId();
  const { activePopoverId, setActivePopoverId } = useNyrPlay();
  const fxPopoverOpen = activePopoverId === fxPopoverId;
  const isFav = favoriteIds.includes(currentTrack.id);

  useEffect(() => {
    if (!queueOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-queue-trigger="true"]')) return;
      if (queueRef.current && !queueRef.current.contains(target)) {
        setQueueOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [queueOpen, setQueueOpen]);

  const handleVolumePointer = (clientX: number) => {
    const el = volRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setVolume(Math.round(ratio * 100));
  };

  const queueTracks = queueIds
    .map((id) => tracks.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  return (
    <>
      <footer className="fixed bottom-5 left-5 right-5 z-30 min-h-[88px] py-3 px-7 rounded-2xl liquid-glass border border-white/15 flex items-center justify-between gap-6">
        {/* Left: Now Playing Info + Audio Quality Badge */}
        <div className="flex items-center gap-3.5 w-72 shrink-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentTrack.id}
              initial={crossfadeAnimating ? { opacity: 0, x: crossfadeDirection === 'forward' ? 20 : -20 } : false}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: crossfadeDirection === 'forward' ? -20 : 20 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="flex items-center gap-3.5"
            >
              <button
                type="button"
                onClick={() => navigate('lyrics')}
                className="relative shrink-0 group focus:outline-none"
                title="Open Full Screen Lyrics"
              >
                {currentTrack.cover ? (
                  <LiquidImage
                    key={`${currentTrack.id}-${currentTrack.cover}`}
                    src={currentTrack.cover}
                    alt={currentTrack.title}
                    wrapperClassName="w-12 h-12 rounded-md border border-dark-primary/40 shadow-md"
                    className="w-full h-full object-cover transition-transform"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md border border-dark-primary/40 bg-dark-surface-container-high flex items-center justify-center shadow-md">
                    <span className="material-symbols-outlined text-title-md text-dark-outline">album</span>
                  </div>
                )}
                <span
                  className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-obsidian-deep ${
                    isPlaying ? 'bg-success animate-pulse' : 'bg-dark-primary-container'
                  }`}
                  aria-hidden="true"
                />
              </button>
              <div className="flex flex-col min-w-0 gap-0.5">
                <button
                  type="button"
                  onClick={() => navigate('lyrics')}
                  className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate text-left hover:text-dark-primary transition-colors"
                >
                  {currentTrack.title}
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => navigate('artist', currentTrack.artistId ? { artistId: currentTrack.artistId } : undefined)}
                    className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary truncate"
                  >
                    {currentTrack.artist}
                  </button>
                  <span className="px-1.5 py-0.5 rounded-sm bg-dark-primary-container/25 border border-dark-primary/30 font-mono text-mono-sm text-light-primary dark:text-dark-primary shrink-0">
                    {currentTrack.format}
                  </span>
                  {audio.fxMode !== 'normal' && (
                    <span className="px-1.5 py-0.5 rounded-sm bg-lavender-glow/20 font-mono text-mono-sm text-lavender-glow shrink-0">
                      {audio.fxMode === 'slowed' ? 'SLOWED' : 'NIGHT'}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Favorite track"
                onClick={() => toggleFavorite(currentTrack.id)}
                className={`p-2 rounded-full hover:bg-black/5 dark:hover:bg-dark-surface-container-high/60 transition-colors ${
                  isFav ? 'text-dark-primary' : 'text-dark-outline hover:text-dark-primary'
                }`}
              >
                <span className={`material-symbols-outlined text-title-md ${isFav ? 'material-symbols-filled' : ''}`}>
                  favorite
                </span>
              </button>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Center: Transport & Interactive Waveform Scrubber */}
        <div className="flex-1 max-w-xl flex flex-col items-center gap-2">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              aria-label="Shuffle"
              onClick={toggleShuffle}
              className={`p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 transition-colors ${
                shuffle ? 'text-light-primary dark:text-dark-primary' : 'text-dark-on-surface-variant'
              }`}
            >
              <span className="material-symbols-outlined text-title-md">shuffle</span>
            </button>
            <button
              type="button"
              aria-label={`Skip back ${playback.skipStepSec}s`}
              title={`Rewind ${playback.skipStepSec}s`}
              onClick={() => skipBy(-playback.skipStepSec)}
              className="px-2 py-1 rounded-full text-dark-on-surface-variant hover:text-dark-primary hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 font-mono text-mono-sm"
            >
              -{playback.skipStepSec}s
            </button>
            <motion.button
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              type="button"
              aria-label="Previous track"
              onClick={playPrev}
              className="p-1.5 rounded-full text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50"
            >
              <span className="material-symbols-outlined text-title-lg material-symbols-filled">skip_previous</span>
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={togglePlayPause}
              className="w-11 h-11 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center hover:brightness-110 shadow-lg"
            >
              {appearance.robotEyesPlayer !== false ? (
                <RobotEyesIcon
                  isPlaying={isPlaying}
                  bpm={currentTrack.bpm}
                  size={36}
                  trackId={currentTrack.id}
                  reducedMotion={appearance.motionProfile === 'reduced'}
                />
              ) : (
                <span className="material-symbols-outlined text-title-lg material-symbols-filled">
                  {isPlaying ? 'pause' : 'play_arrow'}
                </span>
              )}
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              type="button"
              aria-label="Next track"
              onClick={playNext}
              className="p-1.5 rounded-full text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50"
            >
              <span className="material-symbols-outlined text-title-lg material-symbols-filled">skip_next</span>
            </motion.button>
            <button
              type="button"
              aria-label={`Skip forward ${playback.skipStepSec}s`}
              title={`Forward ${playback.skipStepSec}s`}
              onClick={() => skipBy(playback.skipStepSec)}
              className="px-2 py-1 rounded-full text-dark-on-surface-variant hover:text-dark-primary hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 font-mono text-mono-sm"
            >
              +{playback.skipStepSec}s
            </button>
            <button
              type="button"
              aria-label="Repeat"
              onClick={cycleRepeat}
              className={`relative p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 transition-colors ${
                repeatMode !== 'off' ? 'text-light-primary dark:text-dark-primary' : 'text-dark-on-surface-variant'
              }`}
            >
              <span className="material-symbols-outlined text-title-md">
                {repeatMode === 'one' ? 'repeat_one' : 'repeat'}
              </span>
            </button>
          </div>
          <div className="w-full flex items-center gap-3 group">
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums w-10 text-right">
              {formatTime(progressSec)}
            </span>
            <WaveformSeekbar />
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums w-10">
              {currentTrack.durationLabel}
            </span>
          </div>
        </div>

        {/* Right: Volume, Lyrics, Equalizer, Queue, Mini Player */}
        <div className="flex items-center justify-end gap-1.5 w-72 shrink-0">
          <div className="flex items-center gap-2 pr-2">
            <button
              type="button"
              aria-label={volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => setVolume(volume === 0 ? 75 : 0)}
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary"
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
              className="relative w-16 h-3 flex items-center cursor-pointer select-none"
            >
              <div className="w-full h-1.5 rounded-full bg-black/15 dark:bg-dark-surface-container-highest/80 flex items-center overflow-visible">
                <div
                  className="h-full rounded-full bg-dark-primary-container"
                  style={{ width: `${volume}%` }}
                />
                <span className="w-2.5 h-2.5 -ml-1 rounded-full bg-light-on-surface dark:bg-dark-on-surface shadow" />
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Lyrics"
            title="Lyrics Full Screen"
            onClick={() => navigate('lyrics')}
            className="p-2 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50"
          >
            <span className="material-symbols-outlined text-title-md">lyrics</span>
          </button>
          <button
            type="button"
            aria-label="Equalizer"
            title="Equalizer & Sound Effects"
            onClick={() => navigate('settings', { settingsTab: 'equalizer' })}
            className="p-2 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50"
          >
            <span className="material-symbols-outlined text-title-md">equalizer</span>
          </button>
          {/* Sound Effects Settings Link */}
          <button
            type="button"
            aria-label="Sound Effects Settings"
            title="Open Sound Effects Settings"
            onClick={() => navigate('settings', { settingsTab: 'sound-effects' })}
            className="p-2 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 transition-colors"
          >
            <span className="material-symbols-outlined text-title-md">graphic_eq</span>
          </button>
          {/* Sound Effects Popover Button */}
          <div className="relative">
            <motion.button
              whileTap={{ scale: 0.88 }}
              type="button"
              aria-label="Sound Effects Menu"
              aria-expanded={fxPopoverOpen}
              aria-haspopup="menu"
              title="Sound Effects (Slowed, Fast, Normal)"
              onClick={() => setActivePopoverId(fxPopoverOpen ? null : fxPopoverId)}
              className={`p-2 rounded-full transition-colors ${
                fxPopoverOpen
                  ? 'bg-dark-primary-container/30 text-dark-primary'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50'
              }`}
            >
              <span className="material-symbols-outlined text-title-md">tune</span>
            </motion.button>
          </div>
          <button
            type="button"
            data-queue-trigger="true"
            aria-label="Queue"
            title="Up Next Queue"
            onClick={() => setQueueOpen(!queueOpen)}
            className={`p-2 rounded-full transition-colors ${
              queueOpen
                ? 'bg-dark-primary-container/30 text-dark-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50'
            }`}
          >
            <span className="material-symbols-outlined text-title-md">queue_music</span>
          </button>
          <button
            type="button"
            aria-label="Mini Player"
            title="Mini Player Overlay"
            onClick={() => setActiveModal({ type: 'mini-player' })}
            className="p-2 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50"
          >
            <span className="material-symbols-outlined text-title-md">picture_in_picture_alt</span>
          </button>
        </div>
      </footer>

      {/* Slide-out Up Next Queue Drawer */}
      <AnimatePresence>
        {queueOpen && (
          <motion.aside
            ref={queueRef}
            initial={{ x: '105%', opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '105%', opacity: 0.6 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="fixed top-5 right-5 bottom-32 w-80 z-40 rounded-2xl liquid-glass border border-white/15 p-6 flex flex-col gap-4"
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

            <div className="p-3 rounded-lg bg-dark-primary-container/20 border border-dark-primary/40 flex items-center gap-3">
              <LiquidImage
                key={currentTrack.id}
                src={currentTrack.cover}
                alt={currentTrack.title}
                wrapperClassName="w-10 h-10 rounded shrink-0"
                className="w-full h-full object-cover"
              />
              <div className="flex-1 min-w-0">
                <p className="font-mono text-mono-sm text-dark-primary uppercase">Now Playing</p>
                <p className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {currentTrack.title}
                </p>
              </div>
              <span className="font-mono text-mono-sm text-dark-primary tabular-nums">{currentTrack.durationLabel}</span>
            </div>

            <div className="flex flex-col gap-2 overflow-y-auto flex-1 pr-1">
              <AnimatePresence initial={false} mode="popLayout">
                {queueTracks.length === 0 ? (
                  <motion.p
                    key="empty-queue"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="font-body text-body-md text-dark-on-surface-variant py-6 text-center"
                  >
                    Queue is empty. Add any track from Collection or Search.
                  </motion.p>
                ) : (
                  queueTracks.map((tr) => (
                    <motion.div
                      key={tr.id}
                      layout
                      initial={{ opacity: 0, x: 14 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -24, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      className="group p-2.5 rounded-lg hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 flex items-center gap-3 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => playTrack(tr.id)}
                        className="flex-1 min-w-0 flex items-center gap-3 text-left"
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
                      <motion.button
                        whileTap={{ scale: 0.85 }}
                        type="button"
                        aria-label="Remove from queue"
                        onClick={() => removeFromQueue(tr.id)}
                        className="opacity-0 group-hover:opacity-100 p-1 text-dark-outline hover:text-dark-error transition-opacity"
                      >
                        <span className="material-symbols-outlined text-title-md">close</span>
                      </motion.button>
                    </motion.div>
                  ))
                )}
              </AnimatePresence>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Sound Effects Popover */}
      <AnimatePresence>
        {fxPopoverOpen && (
          <motion.div
            ref={fxPopoverRef}
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="fixed right-8 bottom-28 z-50 w-56 p-2 rounded-xl liquid-glass border border-white/15 shadow-xl flex flex-col gap-1"
          >
            <div className="px-2 py-1 font-mono text-mono-xs text-dark-on-surface-variant uppercase tracking-wide">
              Sound Effects
            </div>
            {(
              [
                { id: 'slowed', label: 'Slowed + Reverb', icon: 'tune', desc: 'x0.75 • -5st • 100% Reverb' },
                { id: 'fast', label: 'Fast Pitch', icon: 'speed', desc: 'x1.25 • +3.5st • Bright' },
                { id: 'normal', label: 'Normal', icon: 'music_note', desc: 'Original speed & pitch' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => {
                  applyFxMode(mode.id);
                  setActivePopoverId(null);
                }}
                className={`w-full px-3 py-2.5 rounded-lg flex flex-col items-start gap-1 transition-colors ${
                  audio.fxMode === mode.id
                    ? 'bg-dark-primary-container/30 text-dark-on-primary-container'
                    : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <div className="flex items-center gap-2 w-full">
                  <span className={`material-symbols-outlined text-title-md ${
                    audio.fxMode === mode.id ? 'text-dark-primary' : 'text-dark-on-surface-variant'
                  }`}>
                    {mode.icon}
                  </span>
                  <span className="font-label text-label-md flex-1 truncate">{mode.label}</span>
                  {audio.fxMode === mode.id && (
                    <span className="material-symbols-outlined text-title-sm text-dark-primary">check_circle</span>
                  )}
                </div>
                <span className="font-mono text-mono-xs text-dark-on-surface-variant ml-7 w-full truncate">
                  {mode.desc}
                </span>
              </button>
            ))}
            <div className="border-t border-white/10 my-0.5" />
            <div className="px-2 py-1 font-mono text-mono-xs text-dark-on-surface-variant uppercase tracking-wide">
              Quick Controls
            </div>
            <div className="grid grid-cols-3 gap-1 px-1">
              {[0.8, 1.0, 1.25].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => {
                    updateAudio({
                      speed: sp,
                      pitch: audio.linkSpeedPitch ? Number(((sp - 1) * 12).toFixed(1)) : audio.pitch,
                    });
                    setActivePopoverId(null);
                  }}
                  className={`py-2 rounded-md font-mono text-label-sm transition-colors ${
                    Math.abs(audio.speed - sp) < 0.02
                      ? 'bg-dark-primary-container text-dark-on-primary-container'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  x{sp === 1 ? '1.0' : sp}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1 px-1">
              {[-5, 0, 3.5].map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => {
                    updateAudio({ pitch: pt });
                    setActivePopoverId(null);
                  }}
                  className={`py-2 rounded-md font-mono text-label-sm transition-colors ${
                    Math.abs(audio.pitch - pt) < 0.1
                      ? 'bg-dark-primary-container text-dark-on-primary-container'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {pt > 0 ? '+' : ''}{pt}st
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1 px-1">
              {[0, 50, 100].map((rv) => (
                <button
                  key={rv}
                  type="button"
                  onClick={() => {
                    updateAudio({ reverb: rv });
                    setActivePopoverId(null);
                  }}
                  className={`py-2 rounded-md font-mono text-label-sm transition-colors ${
                    Math.abs(audio.reverb - rv) < 1
                      ? 'bg-dark-primary-container text-dark-on-primary-container'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {rv}% Rev
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
