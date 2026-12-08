import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';
import { api } from '../lib/api';
import type { Track } from '../types/nyrplay';
import { MIX_PRESETS, mixTransitionKey } from '../utils/mixEngine';
import { CustomColorPicker } from './CustomColorPicker';
import { DatePicker, DateTimePicker, TimePicker } from './DateTimePickers';
import { formatTime } from './FloatingPlayer';
import { MixTransitionModal } from './MixTransitionModal';
import { RobotEyesIcon } from './RobotEyesIcon';
import { PlaylistCoverArtwork } from './PlaylistCoverArtwork';
import { LiquidImage, ShimmerRow } from './Shimmer';
import { TierBadge } from './TierBadge';
import { LISTENING_TIERS, formatListeningDuration } from '../utils/listeningTiers';

async function compressPlaylistCoverFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('File gambar tidak valid.'));
    el.src = dataUrl;
  });

  const size = 320;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  const srcSide = Math.min(img.width, img.height);
  const sx = Math.max(0, (img.width - srcSide) / 2);
  const sy = Math.max(0, (img.height - srcSide) / 2);
  ctx.drawImage(img, sx, sy, srcSide, srcSide, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.8);
}

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bps?: number): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return 'Menghitung...';
  const mbps = bps / (1024 * 1024);
  if (mbps >= 1) return `${mbps.toFixed(2)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

function formatEta(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return 'Menghitung...';
  const s = Math.round(sec);
  if (s < 60) return `~${s} dtk`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `~${m}m ${rem}s`;
}

export const Overlays: React.FC = () => {
  const {
    toasts,
    dismissToast,
    alertConfig,
    showAlert,
    closeAlert,
    commandPaletteOpen,
    setCommandPaletteOpen,
    notificationsOpen,
    setNotificationsOpen,
    notifications,
    markAllNotificationsRead,
    activeModal,
    setActiveModal,
    tracks,
    playlists,
    totalListeningSec,
    resolvedTier,
    t,
    currentTrack,
    isPlaying,
    progressSec,
    togglePlayPause,
    playNext,
    playPrev,
    playTrack,
    playPlaylist,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
    addTrackToPlaylist,
    registerTracks,
    setPlaylistMixTransition,
    applyPlaylistMixPresetAll,
    importLocalFiles,
    importPlaylistFromUrl,
    isImportingPlaylist,
    addToQueue,
    toggleFavorite,
    favoriteIds,
    navigate,
    appearance,
    updateAppearance,
    applyFxMode,
    playback,
    updatePlayback,
    pushToast,
    karaokeModel,
    karaokeReadyIds,
    karaokeActiveJob,
    downloadKaraokeModel,
    toggleKaraokeMode,
    startKaraokeProcessForTrack,
  } = useNyrPlay();

  const [cmdQuery, setCmdQuery] = useState('');
  const [newPlName, setNewPlName] = useState('');
  const [newPlDesc, setNewPlDesc] = useState('');
  const [editPlName, setEditPlName] = useState('');
  const [editPlDesc, setEditPlDesc] = useState('');
  const [editPlCover, setEditPlCover] = useState('');
  const [editPlProcessing, setEditPlProcessing] = useState(false);
  const editPlFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importTab, setImportTab] = useState<'local' | 'url'>('local');
  const [importUrl, setImportUrl] = useState('');
  const [addSongQuery, setAddSongQuery] = useState('');
  const [addSongSearching, setAddSongSearching] = useState(false);
  const [addSongOnlineTracks, setAddSongOnlineTracks] = useState<Track[]>([]);
  const addSongSeqRef = useRef(0);
  const addSongAbortRef = useRef<AbortController | null>(null);
  const [sleepDate, setSleepDate] = useState<Date>(() => new Date(Date.now() + 30 * 60000));
  const [scheduledMixDate, setScheduledMixDate] = useState<Date>(() =>
    playback.scheduledMixStart ? new Date(playback.scheduledMixStart) : new Date(Date.now() + 60 * 60000)
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const notificationsRef = useRef<HTMLDivElement | null>(null);
  const cmdBackdropDownRef = useRef(false);
  const alertBackdropDownRef = useRef(false);
  const modalBackdropDownRef = useRef(false);

  useEffect(() => {
    if (!notificationsOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-notifications-trigger="true"]')) return;
      if (notificationsRef.current && !notificationsRef.current.contains(target)) {
        setNotificationsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [notificationsOpen, setNotificationsOpen]);

  const cmdMatches = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const matchedTracks = tracks.filter(
      (t) =>
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
    return matchedTracks.slice(0, 5);
  }, [cmdQuery, tracks]);

  useEffect(() => {
    if (activeModal?.type === 'edit-playlist') {
      const target = playlists.find((p) => p.id === activeModal.playlistId);
      if (target) {
        setEditPlName(target.name);
        setEditPlDesc(target.description || '');
        setEditPlCover(target.cover || '');
      }
    }
  }, [activeModal, playlists]);

  useEffect(() => {
    if (activeModal?.type !== 'playlist-importing') return;
    const blockEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', blockEscape, true);
    return () => window.removeEventListener('keydown', blockEscape, true);
  }, [activeModal?.type]);

  useEffect(() => {
    if (activeModal?.type !== 'add-songs' && activeModal?.type !== 'add-karaoke-music') {
      addSongAbortRef.current?.abort();
      setAddSongQuery('');
      setAddSongOnlineTracks([]);
      setAddSongSearching(false);
    }
  }, [activeModal]);

  useEffect(() => {
    if (activeModal?.type !== 'add-songs' && activeModal?.type !== 'add-karaoke-music') return;
    const clean = addSongQuery.trim();
    if (!clean) {
      addSongAbortRef.current?.abort();
      setAddSongOnlineTracks([]);
      setAddSongSearching(false);
      return;
    }
    const seq = ++addSongSeqRef.current;
    addSongAbortRef.current?.abort();
    setAddSongOnlineTracks([]);
    setAddSongSearching(true);

    const timer = window.setTimeout(() => {
      const controller = new AbortController();
      addSongAbortRef.current = controller;
      api
        .search(clean, { limit: 20, category: 'all', signal: controller.signal })
        .then((res) => {
          if (seq !== addSongSeqRef.current) return;
          setAddSongOnlineTracks(res.tracks || []);
        })
        .catch(() => {
          if (seq !== addSongSeqRef.current) return;
          setAddSongOnlineTracks([]);
        })
        .finally(() => {
          if (seq === addSongSeqRef.current) setAddSongSearching(false);
        });
    }, 320);

    return () => {
      window.clearTimeout(timer);
      addSongAbortRef.current?.abort();
    };
  }, [activeModal?.type, addSongQuery]);

  const addSongsCandidates = useMemo(() => {
    const clean = addSongQuery.trim().toLowerCase();
    const localMatches = tracks.filter(
      (t) =>
        !clean ||
        t.title.toLowerCase().includes(clean) ||
        t.artist.toLowerCase().includes(clean) ||
        t.album.toLowerCase().includes(clean)
    );
    if (!clean) return localMatches;
    const seen = new Set(localMatches.map((t) => t.id));
    const merged = [...localMatches];
    for (const remote of addSongOnlineTracks) {
      if (!seen.has(remote.id)) {
        seen.add(remote.id);
        merged.push(remote);
      }
    }
    return merged;
  }, [addSongQuery, addSongOnlineTracks, tracks]);

  return (
    <>
      {/* 1. Toast Notification Stack */}
      <div
        className="fixed top-5 right-5 z-[90] flex flex-col gap-2 w-80 pointer-events-none"
        aria-live="polite"
      >
        <AnimatePresence>
          {toasts.map((toast) => {
            const iconMap = {
              success: { icon: 'check_circle', cls: 'text-success' },
              info: { icon: 'info', cls: 'text-dark-primary' },
              warning: { icon: 'warning', cls: 'text-warning' },
              error: { icon: 'error', cls: 'text-dark-error' },
            }[toast.variant];

            return (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, x: 32, scale: 0.95 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 32, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                className="pointer-events-auto p-3.5 rounded-xl liquid-glass border border-white/20 flex items-start gap-3 shadow-2xl"
              >
                <span className={`material-symbols-outlined text-title-lg shrink-0 ${iconMap.cls}`}>
                  {iconMap.icon}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                    {toast.title}
                  </p>
                  {toast.message && (
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                      {toast.message}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => dismissToast(toast.id)}
                  className="p-0.5 text-dark-outline hover:text-dark-on-surface"
                >
                  <span className="material-symbols-outlined text-title-md">close</span>
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* 2. Notifications Popover */}
      <AnimatePresence>
        {notificationsOpen && (
          <motion.div
            ref={notificationsRef}
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className="fixed top-16 right-12 z-[75] w-80 p-5 rounded-2xl liquid-glass border border-white/20 shadow-2xl flex flex-col gap-3"
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <h3 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                Notifications
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={markAllNotificationsRead}
                  className="font-label text-label-sm text-dark-primary hover:underline"
                >
                  Mark all read
                </button>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  className="p-1 text-dark-outline hover:text-dark-on-surface"
                >
                  <span className="material-symbols-outlined text-title-md">close</span>
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-2.5 max-h-72 overflow-y-auto">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`p-3 rounded-lg border flex items-start gap-3 ${
                    n.read
                      ? 'bg-dark-surface-container-low/40 border-white/5 opacity-80'
                      : 'bg-dark-primary-container/15 border-dark-primary/35'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-md text-dark-primary shrink-0 mt-0.5">
                    {n.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {n.title}
                      </p>
                      <span className="font-mono text-mono-sm text-dark-outline shrink-0">{n.time}</span>
                    </div>
                    <p className="font-body text-label-sm text-dark-on-surface-variant">{n.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3. Ctrl+K Command Palette Popup */}
      <AnimatePresence>
        {commandPaletteOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onPointerDown={(e) => {
              cmdBackdropDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (cmdBackdropDownRef.current && e.target === e.currentTarget) {
                setCommandPaletteOpen(false);
              }
              cmdBackdropDownRef.current = false;
            }}
            className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-start justify-center pt-24 px-4"
          >
            <motion.div
              initial={{ opacity: 0, y: -16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl rounded-2xl liquid-glass border border-white/20 overflow-hidden shadow-2xl"
            >
              <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/10">
                <span className="material-symbols-outlined text-title-lg text-dark-primary">search</span>
                <input
                  autoFocus
                  type="text"
                  value={cmdQuery}
                  onChange={(e) => setCmdQuery(e.target.value)}
                  placeholder="Jump to tracks, playlists, equalizer, or actions..."
                  className="flex-1 bg-transparent text-body-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-outline focus:outline-none"
                />
                <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-mono-sm text-dark-on-surface-variant">
                  ESC
                </kbd>
              </div>

              <div className="p-3 flex flex-col gap-3 max-h-96 overflow-y-auto">
                <div>
                  <span className="px-2 font-mono text-mono-sm text-dark-outline uppercase">Tracks</span>
                  <div className="mt-1 flex flex-col gap-1">
                    {cmdMatches.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => {
                          playTrack(tr.id);
                          setCommandPaletteOpen(false);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-dark-primary-container/25 flex items-center justify-between gap-3 text-left transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <LiquidImage
                            src={tr.cover}
                            alt={tr.title}
                            wrapperClassName="w-9 h-9 rounded shrink-0"
                            className="w-full h-full object-cover"
                          />
                          <div className="min-w-0">
                            <p className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                              {tr.title}
                            </p>
                            <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
                              {tr.artist} • {tr.album}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-mono-sm text-dark-primary shrink-0">Play</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="px-2 font-mono text-mono-sm text-dark-outline uppercase">Quick Commands</span>
                  <div className="mt-1 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigate('settings', { settingsTab: 'equalizer' });
                        setCommandPaletteOpen(false);
                      }}
                      className="px-3 py-2 rounded-lg bg-white/5 hover:bg-dark-primary-container/25 flex items-center gap-2 text-left"
                    >
                      <span className="material-symbols-outlined text-title-md text-dark-primary">equalizer</span>
                      <span className="font-label text-label-md text-dark-on-surface">Open 10-Band Equalizer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        applyFxMode('slowed');
                        setCommandPaletteOpen(false);
                      }}
                      className="px-3 py-2 rounded-lg bg-white/5 hover:bg-dark-primary-container/25 flex items-center gap-2 text-left"
                    >
                      <span className="material-symbols-outlined text-title-md text-dark-primary">graphic_eq</span>
                      <span className="font-label text-label-md text-dark-on-surface">Enable Slowed + Reverb</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateAppearance({
                          themeMode: appearance.themeMode === 'dark' ? 'light' : 'dark',
                        });
                        setCommandPaletteOpen(false);
                      }}
                      className="px-3 py-2 rounded-lg bg-white/5 hover:bg-dark-primary-container/25 flex items-center gap-2 text-left"
                    >
                      <span className="material-symbols-outlined text-title-md text-dark-primary">contrast</span>
                      <span className="font-label text-label-md text-dark-on-surface">
                        Switch to {appearance.themeMode === 'dark' ? 'Light' : 'Dark'} Mode
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCommandPaletteOpen(false);
                        setActiveModal({ type: 'sleep-timer' });
                      }}
                      className="px-3 py-2 rounded-lg bg-white/5 hover:bg-dark-primary-container/25 flex items-center gap-2 text-left"
                    >
                      <span className="material-symbols-outlined text-title-md text-dark-primary">bedtime</span>
                      <span className="font-label text-label-md text-dark-on-surface">Sleep Timer & Schedule</span>
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 4. Alert / Confirmation Dialog */}
      <AnimatePresence>
        {alertConfig && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onPointerDown={(e) => {
              alertBackdropDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (alertBackdropDownRef.current && e.target === e.currentTarget) {
                closeAlert();
              }
              alertBackdropDownRef.current = false;
            }}
            className="fixed inset-0 z-[85] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              role="alertdialog"
              aria-modal="true"
              className="w-full max-w-md p-7 rounded-2xl liquid-glass border border-white/20 shadow-2xl flex flex-col gap-5"
            >
              <div className="flex items-start gap-gutter-md">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    alertConfig.destructive
                      ? 'bg-dark-error-container/50 text-dark-error border border-dark-error/40'
                      : 'bg-dark-primary-container/30 text-dark-primary border border-dark-primary/40'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-lg">
                    {alertConfig.destructive ? 'warning' : 'help'}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                    {alertConfig.title}
                  </h2>
                  <p className="font-body text-body-md text-dark-on-surface-variant">{alertConfig.description}</p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-gutter-sm pt-2">
                <button
                  type="button"
                  onClick={closeAlert}
                  className="px-4 py-2 rounded-full bg-dark-surface-container-high/80 border border-white/15 font-label text-label-md text-dark-on-surface hover:bg-dark-surface-bright"
                >
                  {alertConfig.cancelLabel ?? 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    alertConfig.onConfirm();
                    closeAlert();
                  }}
                  className={`px-5 py-2 rounded-full font-label text-label-md hover:brightness-110 ${
                    alertConfig.destructive
                      ? 'bg-dark-error-container text-dark-on-error-container'
                      : 'bg-dark-primary-container text-dark-on-primary-container'
                  }`}
                >
                  {alertConfig.confirmLabel}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5. Active Modal Dialogs */}
      <AnimatePresence>
        {activeModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onPointerDown={(e) => {
              if (activeModal.type === 'playlist-importing') return;
              modalBackdropDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (activeModal.type === 'playlist-importing') return;
              if (modalBackdropDownRef.current && e.target === e.currentTarget) {
                setActiveModal(null);
              }
              modalBackdropDownRef.current = false;
            }}
            className="fixed inset-0 z-[78] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full ${
                activeModal.type === 'mix-editor'
                  ? 'max-w-2xl'
                  : activeModal.type === 'tier-guide'
                    ? 'max-w-xl'
                    : 'max-w-lg'
              } p-7 rounded-2xl liquid-glass border border-white/20 shadow-2xl flex flex-col gap-5 max-h-[88vh] overflow-y-auto`}
            >
              {/* EDIT PLAYLIST MODAL */}
              {activeModal.type === 'edit-playlist' && (() => {
                const pl = playlists.find((p) => p.id === activeModal.playlistId);
                if (!pl) return null;
                const plTracks = pl.trackIds
                  .map((id) => tracks.find((t) => t.id === id))
                  .filter((t): t is Track => Boolean(t));
                const coverChoices = Array.from(
                  new Set(plTracks.map((t) => t.cover).filter((c): c is string => Boolean(c)))
                ).slice(0, 6);
                const fallbackCover = plTracks[0]?.cover || '';

                return (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      updatePlaylist(pl.id, {
                        name: editPlName,
                        description: editPlDesc,
                        cover: editPlCover,
                      });
                      setActiveModal(null);
                    }}
                    className="flex flex-col gap-gutter-md"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                        Edit Playlist
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveModal(null)}
                        className="text-dark-outline hover:text-dark-on-surface"
                      >
                        <span className="material-symbols-outlined">close</span>
                      </button>
                    </div>

                    <div className="flex items-start gap-4">
                      <div className="relative w-28 h-28 rounded-xl overflow-hidden border border-white/15 shrink-0 group/preview bg-black/30">
                        <LiquidImage
                          src={editPlCover || fallbackCover}
                          alt={editPlName || pl.name}
                          wrapperClassName="w-full h-full"
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => editPlFileInputRef.current?.click()}
                          className="absolute inset-0 bg-black/60 opacity-0 group-hover/preview:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 text-white"
                        >
                          <span className="material-symbols-outlined text-title-md">photo_camera</span>
                          <span className="font-label text-label-sm">Ganti Foto</span>
                        </button>
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col gap-2">
                        <input
                          ref={editPlFileInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            setEditPlProcessing(true);
                            try {
                              const compressed = await compressPlaylistCoverFile(file);
                              setEditPlCover(compressed);
                            } catch (err) {
                              pushToast(
                                'Gagal memproses foto',
                                err instanceof Error ? err.message : 'Pilih file gambar lain.',
                                'error'
                              );
                            } finally {
                              setEditPlProcessing(false);
                            }
                          }}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={editPlProcessing}
                            onClick={() => editPlFileInputRef.current?.click()}
                            className="px-3.5 py-1.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-60 inline-flex items-center gap-1.5"
                          >
                            <span className="material-symbols-outlined text-title-sm">upload</span>
                            <span>{editPlProcessing ? 'Memproses...' : 'Upload Foto'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditPlCover(fallbackCover)}
                            className="px-3 py-1.5 rounded-full bg-white/5 border border-white/15 font-label text-label-sm text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/10"
                          >
                            Reset Foto
                          </button>
                        </div>
                        {coverChoices.length > 0 && (
                          <div className="flex flex-col gap-1">
                            <span className="font-body text-label-sm text-dark-outline">
                              Pilih dari sampul lagu
                            </span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {coverChoices.map((coverUrl) => (
                                <button
                                  key={coverUrl}
                                  type="button"
                                  onClick={() => setEditPlCover(coverUrl)}
                                  className={`w-8 h-8 rounded-md overflow-hidden border transition-all ${
                                    editPlCover === coverUrl
                                      ? 'border-dark-primary ring-2 ring-dark-primary/50 scale-105'
                                      : 'border-white/15 opacity-80 hover:opacity-100'
                                  }`}
                                >
                                  <img src={coverUrl} alt="" className="w-full h-full object-cover" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-md text-dark-on-surface-variant">Nama Playlist</span>
                      <input
                        autoFocus
                        required
                        maxLength={80}
                        type="text"
                        value={editPlName}
                        onChange={(e) => setEditPlName(e.target.value)}
                        placeholder="Nama playlist..."
                        className="px-3.5 py-2.5 rounded-lg bg-dark-surface-container-low/80 border border-white/15 text-body-md text-dark-on-surface focus:border-dark-primary focus:outline-none"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-md text-dark-on-surface-variant">
                        Keterangan / Deskripsi
                      </span>
                      <textarea
                        rows={3}
                        maxLength={280}
                        value={editPlDesc}
                        onChange={(e) => setEditPlDesc(e.target.value)}
                        placeholder="Tambahkan deskripsi atau catatan playlist..."
                        className="px-3.5 py-2.5 rounded-lg bg-dark-surface-container-low/80 border border-white/15 text-body-md text-dark-on-surface focus:border-dark-primary focus:outline-none resize-none"
                      />
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          showAlert({
                            title: `Hapus playlist "${pl.name}"?`,
                            description:
                              'Playlist ini akan dihapus secara permanen. Lagu-lagu di library tidak akan ikut terhapus.',
                            confirmLabel: 'Hapus Playlist',
                            cancelLabel: 'Batal',
                            destructive: true,
                            onConfirm: () => {
                              deletePlaylist(pl.id);
                              setActiveModal(null);
                            },
                          })
                        }
                        className="px-3.5 py-2 rounded-full bg-dark-error-container/20 border border-dark-error/35 font-label text-label-md text-dark-error hover:bg-dark-error-container/35 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <span className="material-symbols-outlined text-title-sm">delete</span>
                        <span>Hapus Playlist</span>
                      </button>
                      <div className="flex items-center gap-2 ml-auto">
                        <button
                          type="button"
                          onClick={() => setActiveModal(null)}
                          className="px-4 py-2 rounded-full bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          disabled={editPlProcessing || !editPlName.trim()}
                          className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 disabled:opacity-60"
                        >
                          Simpan Perubahan
                        </button>
                      </div>
                    </div>
                  </form>
                );
              })()}

              {/* CREATE PLAYLIST MODAL */}
              {activeModal.type === 'create-playlist' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createPlaylist(newPlName, newPlDesc, currentTrack.id ? [currentTrack.id] : []);
                    setNewPlName('');
                    setNewPlDesc('');
                    setActiveModal(null);
                  }}
                  className="flex flex-col gap-gutter-md"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      Create New Playlist
                    </h2>
                    <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-md text-dark-on-surface-variant">Playlist Name</span>
                    <input
                      autoFocus
                      required
                      type="text"
                      value={newPlName}
                      onChange={(e) => setNewPlName(e.target.value)}
                      placeholder="e.g. Midnight Retrowave"
                      className="px-3.5 py-2.5 rounded-lg bg-dark-surface-container-low/80 border border-white/15 text-body-md text-dark-on-surface focus:border-dark-primary focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-md text-dark-on-surface-variant">Description</span>
                    <textarea
                      rows={2}
                      value={newPlDesc}
                      onChange={(e) => setNewPlDesc(e.target.value)}
                      placeholder="Mood, tempo, or lossless collection notes..."
                      className="px-3.5 py-2.5 rounded-lg bg-dark-surface-container-low/80 border border-white/15 text-body-md text-dark-on-surface focus:border-dark-primary focus:outline-none resize-none"
                    />
                  </label>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2 rounded-full bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
                    >
                      Create Playlist
                    </button>
                  </div>
                </form>
              )}

              {/* IMPORT MUSIC MODAL */}
              {activeModal.type === 'import-music' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      Import Music & Playlists
                    </h2>
                    <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  <div className="inline-flex self-start p-1 rounded-full bg-dark-surface-container-low/80 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setImportTab('local')}
                      className={`px-4 py-1.5 rounded-full font-label text-label-md ${
                        importTab === 'local'
                          ? 'bg-dark-primary-container text-dark-on-primary-container'
                          : 'text-dark-on-surface-variant'
                      }`}
                    >
                      Local Audio Files
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportTab('url')}
                      className={`px-4 py-1.5 rounded-full font-label text-label-md ${
                        importTab === 'url'
                          ? 'bg-dark-primary-container text-dark-on-primary-container'
                          : 'text-dark-on-surface-variant'
                      }`}
                    >
                      Playlist URL
                    </button>
                  </div>

                  {importTab === 'local' ? (
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (e.dataTransfer.files?.length) {
                          importLocalFiles(e.dataTransfer.files);
                          setActiveModal(null);
                        }
                      }}
                      className="p-gutter-xl rounded-xl border-2 border-dashed border-dark-primary/45 bg-dark-surface-container-low/50 flex flex-col items-center text-center gap-3"
                    >
                      <span className="material-symbols-outlined text-display-lg text-dark-primary">audio_file</span>
                      <p className="font-title text-title-md text-dark-on-surface">
                        Drop MP3, WAV, FLAC, OGG, or M4A files here
                      </p>
                      <p className="font-body text-label-md text-dark-on-surface-variant">
                        Imported files play directly through NyrPlay&apos;s real-time Web Audio 10-band EQ &amp; Slowed+Reverb DSP.
                      </p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept="audio/*,.flac,.wav,.mp3,.ogg,.m4a"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            importLocalFiles(e.target.files);
                            setActiveModal(null);
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-5 py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
                      >
                        Browse Computer Files
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3">
                      <div className="rounded-xl border border-white/10 bg-dark-surface-container-low/60 p-4">
                        <p className="font-title text-label-lg text-dark-on-surface">
                          Public Spotify &amp; YouTube Music URL
                        </p>
                        <p className="mt-1 font-body text-label-md text-dark-on-surface-variant">
                          Tempel URL playlist publik Spotify atau YouTube Music. NyrPlay mengimpor seluruh lagu &amp; judul asli playlist secara utuh.
                        </p>
                      </div>
                      <input
                        type="url"
                        value={importUrl}
                        onChange={(e) => setImportUrl(e.target.value)}
                        placeholder="https://open.spotify.com/playlist/... atau https://music.youtube.com/playlist?list=..."
                        className="px-3.5 py-2.5 rounded-lg bg-dark-surface-container-low/80 border border-white/15 font-mono text-mono-sm text-dark-on-surface focus:border-dark-primary focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-dark-on-surface-variant">
                          {isImportingPlaylist
                            ? 'Importing through the bridge…'
                            : 'Supports public Spotify & YouTube Music playlists'}
                        </span>
                        <button
                          type="button"
                          disabled={!importUrl.trim() || isImportingPlaylist}
                          onClick={() => {
                            const urlToImport = importUrl.trim();
                            setImportUrl('');
                            importPlaylistFromUrl(urlToImport);
                          }}
                          className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md disabled:opacity-50"
                        >
                          Import Playlist
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ADD KARAOKE MUSIC MODAL */}
              {activeModal.type === 'add-karaoke-music' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                        Add Karaoke Music
                      </h2>
                      <p className="font-body text-label-sm text-dark-on-surface-variant">
                        Pilih 1 lagu untuk dipisahkan vokalnya — otomatis tersimpan di playlist &ldquo;My Karaoke Music&rdquo;.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="text-dark-outline hover:text-dark-on-surface"
                    >
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-dark-surface-container-low/80 border border-white/15 focus-within:border-dark-primary">
                    <span className="material-symbols-outlined text-title-md text-dark-primary">search</span>
                    <input
                      autoFocus
                      type="text"
                      value={addSongQuery}
                      onChange={(e) => setAddSongQuery(e.target.value)}
                      placeholder="Cari judul lagu atau artis untuk Karaoke..."
                      aria-label="Cari lagu untuk Karaoke"
                      className="flex-1 bg-transparent text-body-md text-dark-on-surface placeholder:text-dark-outline focus:outline-none"
                    />
                    {addSongQuery && (
                      <button
                        type="button"
                        aria-label="Bersihkan pencarian"
                        onClick={() => setAddSongQuery('')}
                        className="p-0.5 text-dark-outline hover:text-dark-on-surface"
                      >
                        <span className="material-symbols-outlined text-title-md">close</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
                    {addSongSearching && addSongsCandidates.length === 0 ? (
                      <div className="flex flex-col gap-2 py-2">
                        {Array.from({ length: 4 }, (_, idx) => (
                          <ShimmerRow key={`add-karaoke-shimmer-${idx}`} />
                        ))}
                      </div>
                    ) : addSongsCandidates.length === 0 ? (
                      <div className="py-8 text-center">
                        <p className="font-body text-body-md text-dark-on-surface-variant">
                          Tidak ada lagu yang cocok dengan &ldquo;{addSongQuery.trim()}&rdquo;.
                        </p>
                      </div>
                    ) : (
                      <>
                        {addSongsCandidates.map((tr) => {
                          const vid = (tr.videoId || tr.id || '').trim();
                          const isLocal = Boolean(tr.localUrl);
                          const isReady = Boolean(vid && !isLocal && karaokeReadyIds.includes(vid));
                          const isThisProcessing = karaokeActiveJob?.videoId === vid && karaokeActiveJob.status === 'processing';
                          const isOtherBusy = Boolean(karaokeActiveJob && karaokeActiveJob.status === 'processing' && karaokeActiveJob.videoId !== vid);
                          return (
                            <div key={tr.id} className="flex items-center justify-between py-2.5 gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <LiquidImage
                                  src={tr.cover}
                                  alt={tr.title}
                                  wrapperClassName="w-10 h-10 rounded shrink-0"
                                  className="w-full h-full object-cover"
                                />
                                <div className="min-w-0">
                                  <p className="font-title text-body-md text-dark-on-surface truncate">{tr.title}</p>
                                  <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
                                    {tr.artist} • {tr.durationLabel}
                                  </p>
                                </div>
                              </div>
                              {isLocal ? (
                                <span className="px-3 py-1 rounded-full bg-white/5 border border-white/10 font-mono text-[11px] text-dark-outline shrink-0">
                                  Lokal
                                </span>
                              ) : isReady ? (
                                <span className="px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 font-label text-label-sm text-emerald-300 shrink-0 inline-flex items-center gap-1">
                                  <span className="material-symbols-outlined text-title-sm">check_circle</span>
                                  <span>Siap Karaoke</span>
                                </span>
                              ) : isThisProcessing ? (
                                <span className="px-3 py-1.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/45 font-mono text-label-sm text-dark-primary shrink-0">
                                  Memproses {karaokeActiveJob.progress}%
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isOtherBusy}
                                  onClick={() => {
                                    void startKaraokeProcessForTrack(tr);
                                    setActiveModal(null);
                                  }}
                                  className="px-3 py-1.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-45 shrink-0 inline-flex items-center gap-1"
                                >
                                  <span className="material-symbols-outlined text-title-sm">mic_off</span>
                                  <span>{isOtherBusy ? 'Menunggu...' : '+ Proses Karaoke'}</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                        {addSongSearching && (
                          <div className="py-2">
                            <ShimmerRow />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* ADD SONGS TO PLAYLIST */}
              {activeModal.type === 'add-songs' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      Add Songs to Playlist
                    </h2>
                    <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-dark-surface-container-low/80 border border-white/15 focus-within:border-dark-primary">
                    <span className="material-symbols-outlined text-title-md text-dark-primary">search</span>
                    <input
                      autoFocus
                      type="text"
                      value={addSongQuery}
                      onChange={(e) => setAddSongQuery(e.target.value)}
                      placeholder="Cari judul lagu atau artis (lokal & katalog online)..."
                      aria-label="Cari lagu untuk ditambahkan ke playlist"
                      className="flex-1 bg-transparent text-body-md text-dark-on-surface placeholder:text-dark-outline focus:outline-none"
                    />
                    {addSongQuery && (
                      <button
                        type="button"
                        aria-label="Bersihkan pencarian lagu"
                        onClick={() => setAddSongQuery('')}
                        className="p-0.5 text-dark-outline hover:text-dark-on-surface"
                      >
                        <span className="material-symbols-outlined text-title-md">close</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
                    {addSongSearching && addSongsCandidates.length === 0 ? (
                      <div className="flex flex-col gap-2 py-2">
                        {Array.from({ length: 4 }, (_, idx) => (
                          <ShimmerRow key={`add-song-shimmer-${idx}`} />
                        ))}
                      </div>
                    ) : addSongsCandidates.length === 0 ? (
                      <div className="py-8 text-center">
                        <p className="font-body text-body-md text-dark-on-surface-variant">
                          Tidak ada lagu yang cocok dengan &ldquo;{addSongQuery.trim()}&rdquo;.
                        </p>
                      </div>
                    ) : (
                      <>
                        {addSongsCandidates.map((tr) => {
                          const pl = playlists.find((p) => p.id === activeModal.playlistId);
                          const inPl = pl?.trackIds.includes(tr.id) ?? false;
                          return (
                            <div key={tr.id} className="py-2.5 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <LiquidImage src={tr.cover} alt={tr.title} wrapperClassName="w-10 h-10 rounded shrink-0" className="w-full h-full object-cover" />
                                <div className="min-w-0">
                                  <p className="font-title text-body-md text-dark-on-surface truncate">{tr.title}</p>
                                  <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
                                    {tr.artist} • {tr.durationLabel}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={inPl}
                                onClick={() => {
                                  if (!tracks.some((localTr) => localTr.id === tr.id)) {
                                    registerTracks([tr]);
                                  }
                                  addTrackToPlaylist(activeModal.playlistId, tr.id);
                                }}
                                className={`px-3 py-1.5 rounded-full font-label text-label-sm shrink-0 ${
                                  inPl
                                    ? 'bg-white/10 text-dark-outline cursor-default'
                                    : 'bg-dark-primary-container text-dark-on-primary-container hover:brightness-110'
                                }`}
                              >
                                {inPl ? 'Added' : '+ Add'}
                              </button>
                            </div>
                          );
                        })}
                        {addSongSearching && (
                          <div className="py-2">
                            <ShimmerRow />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* MIX TRANSITION EDITOR MODAL */}
              {activeModal.type === 'mix-editor' && (() => {
                const pl = playlists.find((p) => p.id === activeModal.playlistId);
                const fromTrack = tracks.find((t) => t.id === activeModal.fromTrackId);
                const toTrack = tracks.find((t) => t.id === activeModal.toTrackId);
                if (!pl || !fromTrack || !toTrack) {
                  return null;
                }
                const initialConfig =
                  pl.mixTransitions?.[mixTransitionKey(fromTrack.id, toTrack.id)] ?? MIX_PRESETS.auto;
                return (
                  <MixTransitionModal
                    playlistId={pl.id}
                    fromTrack={fromTrack}
                    toTrack={toTrack}
                    initialConfig={initialConfig}
                    onSave={(cfg) => setPlaylistMixTransition(pl.id, fromTrack.id, toTrack.id, cfg)}
                    onApplyAll={(preset) => applyPlaylistMixPresetAll(pl.id, preset)}
                    onClose={() => setActiveModal(null)}
                  />
                );
              })()}

              {/* ADD TRACK TO A PLAYLIST */}
              {activeModal.type === 'add-track-to-playlist' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      Add Track to Playlist
                    </h2>
                    <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>
                  <div className="flex flex-col gap-2">
                    {playlists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          addTrackToPlaylist(pl.id, activeModal.trackId);
                          setActiveModal(null);
                        }}
                        className="p-2.5 rounded-lg bg-dark-surface-container-low/70 hover:bg-dark-primary-container/25 border border-white/10 flex items-center justify-between text-left"
                      >
                        <div className="flex items-center gap-3">
                          <PlaylistCoverArtwork
                            playlistId={pl.id}
                            cover={pl.cover}
                            alt={pl.name}
                            wrapperClassName="w-10 h-10 rounded shrink-0 overflow-hidden"
                            className="w-full h-full object-cover"
                            iconSize="text-title-md"
                            compact
                          />
                          <div>
                            <p className="font-title text-body-md text-dark-on-surface">{pl.name}</p>
                            <p className="font-body text-label-sm text-dark-on-surface-variant">{pl.trackIds.length} tracks</p>
                          </div>
                        </div>
                        <span className="material-symbols-outlined text-dark-primary">add</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* TRACK DETAILS / MORE ACTIONS MODAL */}
              {activeModal.type === 'track-details' && (() => {
                const tr = tracks.find((t) => t.id === activeModal.trackId) ?? currentTrack;
                const isFav = favoriteIds.includes(tr.id);
                return (
                  <div className="flex flex-col gap-gutter-md">
                    <div className="flex items-center justify-between">
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                        Track Inspector
                      </h2>
                      <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                        <span className="material-symbols-outlined">close</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-gutter-md">
                      <LiquidImage src={tr.cover} alt={tr.title} wrapperClassName="w-20 h-20 rounded-xl border border-white/15 shrink-0" className="w-full h-full object-cover" />
                      <div className="min-w-0">
                        <h3 className="font-headline text-title-lg text-dark-on-surface truncate">{tr.title}</h3>
                        <p className="font-body text-body-md text-dark-on-surface-variant">{tr.artist} • {tr.album}</p>
                        <span className="inline-block mt-1 px-2 py-0.5 rounded bg-dark-primary-container/25 font-mono text-mono-sm text-dark-primary">
                          {tr.format} • {tr.sampleRate} / {tr.bitDepth} • {tr.bpm} BPM
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          playTrack(tr.id);
                          setActiveModal(null);
                        }}
                        className="py-2.5 rounded-lg bg-dark-primary-container text-dark-on-primary-container font-label text-label-md inline-flex items-center justify-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                        <span>Play Now</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          addToQueue(tr.id);
                          setActiveModal(null);
                        }}
                        className="py-2.5 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface inline-flex items-center justify-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-title-md">queue_music</span>
                        <span>Add to Queue</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(tr.id)}
                        className="py-2.5 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface inline-flex items-center justify-center gap-1.5"
                      >
                        <span className={`material-symbols-outlined text-title-md ${isFav ? 'text-dark-primary material-symbols-filled' : ''}`}>favorite</span>
                        <span>{isFav ? 'Favorited' : 'Favorite'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveModal({ type: 'add-track-to-playlist', trackId: tr.id })}
                        className="py-2.5 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface inline-flex items-center justify-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-title-md">playlist_add</span>
                        <span>Add to Playlist</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* MINI PLAYER POPUP */}
              {activeModal.type === 'mini-player' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/25 font-mono text-mono-sm text-dark-primary">
                      NyrPlay Mini Player
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="text-dark-on-surface-variant hover:text-dark-on-surface inline-flex items-center gap-1 font-label text-label-sm"
                    >
                      <span className="material-symbols-outlined text-title-md">open_in_full</span>
                      <span>Expand</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-gutter-md">
                    <LiquidImage
                      key={currentTrack.id}
                      src={currentTrack.cover}
                      alt={currentTrack.title}
                      wrapperClassName="w-24 h-24 rounded-xl border border-white/15 shadow-lg shrink-0"
                      className="w-full h-full object-cover"
                    />
                    <div className="flex-1 min-w-0">
                      <h3 className="font-headline text-headline-md text-dark-on-surface truncate">{currentTrack.title}</h3>
                      <p className="font-body text-body-md text-dark-on-surface-variant truncate">{currentTrack.artist}</p>
                      <p className="font-mono text-mono-sm text-dark-primary mt-1 tabular-nums">
                        {formatTime(progressSec)} / {currentTrack.durationLabel}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-gutter-lg pt-1">
                    <button type="button" onClick={playPrev} className="p-2 rounded-full text-dark-on-surface hover:bg-white/10">
                      <span className="material-symbols-outlined text-headline-md material-symbols-filled">skip_previous</span>
                    </button>
                    <button
                      type="button"
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      onClick={togglePlayPause}
                      className="w-14 h-14 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center shadow-xl"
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
                    <button type="button" onClick={playNext} className="p-2 rounded-full text-dark-on-surface hover:bg-white/10">
                      <span className="material-symbols-outlined text-headline-md material-symbols-filled">skip_next</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-center gap-gutter-md pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModal(null);
                        navigate('settings', { settingsTab: 'equalizer' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/15 text-dark-on-surface-variant hover:text-dark-primary hover:border-dark-primary/40 font-label text-label-sm transition-colors"
                    >
                      <span className="material-symbols-outlined text-title-md">equalizer</span>
                      <span>Equalizer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModal(null);
                        navigate('settings', { settingsTab: 'sound-effects' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/15 text-dark-on-surface-variant hover:text-dark-primary hover:border-dark-primary/40 font-label text-label-sm transition-colors"
                    >
                      <span className="material-symbols-outlined text-title-md">graphic_eq</span>
                      <span>Sound Effects</span>
                    </button>
                  </div>
                </div>
              )}

              {/* SLEEP TIMER & SCHEDULED PLAYBACK (WITH CUSTOM DATE / TIME / DATETIME PICKERS) */}
              {activeModal.type === 'sleep-timer' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                        Sleep Timer &amp; Playback Schedule
                      </h2>
                      <p className="font-body text-label-md text-dark-on-surface-variant">
                        Pick an exact date &amp; time to pause audio or launch your Daily Mix.
                      </p>
                    </div>
                    <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  {/* Quick presets */}
                  <div className="grid grid-cols-4 gap-2">
                    {[15, 30, 45, 60].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setSleepDate(new Date(Date.now() + mins * 60000))}
                        className="py-2 rounded-lg bg-dark-surface-container-low/80 border border-white/10 hover:border-dark-primary font-mono text-mono-sm text-dark-on-surface"
                      >
                        +{mins} min
                      </button>
                    ))}
                  </div>

                  {/* Custom DateTimePicker (DatePicker + TimePicker) */}
                  <DateTimePicker
                    label="Stop Playback At (Date & Time)"
                    value={sleepDate}
                    onChange={setSleepDate}
                  />

                  <div className="grid grid-cols-2 gap-gutter-sm pt-1">
                    <DatePicker
                      label="Daily Mix Schedule Date"
                      value={scheduledMixDate}
                      onChange={setScheduledMixDate}
                    />
                    <TimePicker
                      label="Daily Mix Start Time"
                      hours={scheduledMixDate.getHours()}
                      minutes={scheduledMixDate.getMinutes()}
                      onChange={(h, m) => {
                        const next = new Date(scheduledMixDate);
                        next.setHours(h, m, 0, 0);
                        setScheduledMixDate(next);
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    {playback.sleepTimerTarget ? (
                      <button
                        type="button"
                        onClick={() => {
                          updatePlayback({ sleepTimerTarget: null, scheduledMixStart: null });
                          pushToast('Sleep Timer Cleared', undefined, 'info');
                          setActiveModal(null);
                        }}
                        className="font-label text-label-md text-dark-error hover:underline"
                      >
                        Clear Active Timer
                      </button>
                    ) : (
                      <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                        Target: {sleepDate.toLocaleString()}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        updatePlayback({
                          sleepTimerTarget: sleepDate.toISOString(),
                          scheduledMixStart: scheduledMixDate.toISOString(),
                        });
                        pushToast('Sleep Timer Scheduled', `Will pause at ${sleepDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, 'success');
                        setActiveModal(null);
                      }}
                      className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
                    >
                      Enable Sleep Timer
                    </button>
                  </div>
                </div>
              )}

              {/* NON-CANCELABLE PLAYLIST IMPORT LOADING MODAL */}
              {activeModal.type === 'playlist-importing' && (
                <div className="flex flex-col items-center text-center gap-4 py-4 select-none">
                  <div className="w-16 h-16 rounded-2xl bg-dark-primary-container/25 border border-dark-primary/50 flex items-center justify-center relative">
                    <span className="w-10 h-10 rounded-full border-2 border-dark-primary/30 border-t-dark-primary animate-spin" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="mx-auto px-3 py-0.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/40 font-mono text-[11px] uppercase tracking-wider text-dark-primary">
                      {activeModal.source === 'spotify' ? 'Spotify Playlist' : 'YouTube Music Playlist'}
                    </span>
                    <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      {t('import.loadingTitle')}
                    </h2>
                    <p className="font-body text-body-md text-dark-on-surface-variant max-w-sm">
                      {t('import.loadingDesc')}
                    </p>
                  </div>
                  <p className="font-mono text-mono-xs text-dark-outline">
                    {t('import.doNotClose')}
                  </p>
                </div>
              )}

              {/* LISTENING TIER & RANKING ACHIEVEMENT GUIDE MODAL */}
              {activeModal.type === 'tier-guide' && (
                <div className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-col gap-1">
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                        {t('profile.tierGuideTitle')}
                      </h2>
                      <p className="font-body text-label-md text-dark-on-surface-variant">
                        {t('profile.tierGuideDesc')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="text-dark-outline hover:text-dark-on-surface shrink-0"
                    >
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  {/* Active Player Summary */}
                  <div className="p-4 rounded-xl bg-dark-surface-container-low/80 border border-white/12 flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <TierBadge tier={resolvedTier.tier.label} isAdmin={resolvedTier.isAdmin} size="md" />
                        <span className="font-mono text-mono-sm text-dark-on-surface tabular-nums">
                          {formatListeningDuration(totalListeningSec, appearance.language)}
                        </span>
                      </div>
                      <span className="font-mono text-mono-xs text-dark-primary">
                        {resolvedTier.nextTier
                          ? `${Math.round(resolvedTier.progressPct)}% → ${resolvedTier.nextTier.label} (${resolvedTier.nextTier.minHours}j)`
                          : 'MAX RANK REACHED'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(4, Math.min(100, resolvedTier.progressPct))}%`,
                          backgroundColor: resolvedTier.tier.colorHex,
                        }}
                      />
                    </div>
                  </div>

                  {resolvedTier.isAdmin && (
                    <div
                      className="p-3.5 rounded-xl border flex items-center justify-between gap-3"
                      style={{
                        background: 'linear-gradient(135deg, rgba(27, 20, 9, 0.96), rgba(45, 32, 11, 0.96))',
                        borderColor: 'rgba(245, 197, 66, 0.6)',
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TierBadge isAdmin size="md" />
                        <p className="font-body text-label-md text-[#FFF3D1]">
                          {t('profile.adminStatusDesc')}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Full 9-Tier Progression List */}
                  <div className="flex flex-col gap-2">
                    {LISTENING_TIERS.map((tierItem) => {
                      const unlocked = resolvedTier.totalSec >= tierItem.minSec;
                      const isCurrent = resolvedTier.tier.id === tierItem.id;
                      return (
                        <div
                          key={tierItem.id}
                          className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                            isCurrent
                              ? 'bg-dark-primary-container/18 border-dark-primary/55'
                              : unlocked
                                ? 'bg-black/10 dark:bg-dark-surface-container-low/65 border-white/12'
                                : 'bg-black/10 dark:bg-dark-surface-container-low/35 border-white/5 opacity-65'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <TierBadge tier={tierItem.label} size="sm" />
                            <div className="min-w-0">
                              <p className="font-body text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                                {appearance.language === 'id' ? tierItem.taglineId : tierItem.taglineEn}
                              </p>
                              <p className="font-mono text-[10.5px] text-dark-on-surface-variant">
                                {tierItem.minHours === 0 ? 'Starter Rank (0 jam)' : `Minimal ${tierItem.minHours} jam putar aktif`}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`material-symbols-outlined text-title-md shrink-0 ${
                              unlocked ? 'text-success material-symbols-filled' : 'text-dark-outline'
                            }`}
                          >
                            {unlocked ? 'check_circle' : 'lock'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* CUSTOM ACCENT COLOR */}
              {activeModal.type === 'custom-accent' && (
                <CustomColorPicker
                  initialHex={appearance.accentColor}
                  onCancel={() => setActiveModal(null)}
                  onApply={(hex) => {
                    updateAppearance({ accentColor: hex });
                    pushToast('Accent Color Updated', hex, 'success');
                    setActiveModal(null);
                  }}
                />
              )}

              {/* KARAOKE AI MODEL CONFIRMATION & REAL-TIME DOWNLOAD CARD */}
              {activeModal.type === 'karaoke-model-download' && (
                <div className="flex flex-col gap-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                          karaokeModel.installed
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                            : 'bg-dark-primary-container/25 border-dark-primary/45 text-dark-primary'
                        }`}
                      >
                        <span className="material-symbols-outlined text-title-lg">
                          {karaokeModel.installed ? 'verified' : 'mic_off'}
                        </span>
                      </div>
                      <div>
                        <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                          {karaokeModel.installed
                            ? 'Model Karaoke AI Siap!'
                            : karaokeModel.status === 'downloading'
                              ? 'Mengunduh Model Karaoke AI'
                              : 'Konfirmasi Unduh Model Karaoke'}
                        </h2>
                        <p className="font-body text-label-md text-dark-on-surface-variant">
                          Pemisahan vokal neural studio (UVR-MDX-NET)
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Tutup dialog"
                      onClick={() => setActiveModal(null)}
                      className="p-1.5 rounded-full text-dark-outline hover:text-dark-on-surface hover:bg-white/10"
                    >
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  {/* State 1: Confirmation */}
                  {!karaokeModel.installed && karaokeModel.status !== 'downloading' && (
                    <>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                          <p className="font-label text-label-sm text-dark-outline">Ukuran File</p>
                          <p className="font-mono text-label-md text-dark-on-surface mt-0.5">
                            ~60 MB · 1x
                          </p>
                        </div>
                        <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                          <p className="font-label text-label-sm text-dark-outline">Penyimpanan</p>
                          <p className="font-mono text-label-md text-dark-on-surface mt-0.5">
                            Lokal / Offline
                          </p>
                        </div>
                        <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                          <p className="font-label text-label-sm text-dark-outline">Arsitektur</p>
                          <p className="font-mono text-label-md text-dark-on-surface mt-0.5">
                            ONNX AI
                          </p>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-dark-surface-container-low/70 border border-white/10 font-body text-body-sm text-dark-on-surface-variant leading-relaxed">
                        Untuk menghemat kuota, NyrPlay hanya mengunduh model pemisah vokal ini jika Anda
                        menyetujuinya. Setelah selesai, Mode Karaoke dapat dipakai kapan saja tanpa mengunduh
                        ulang dan dapat dihapus kembali lewat{' '}
                        <span className="text-dark-on-surface font-medium">Settings → Playback</span>.
                      </div>

                      {karaokeModel.status === 'error' && karaokeModel.error && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-dark-error-container/25 border border-dark-error/45 font-body text-label-md text-dark-error">
                          {karaokeModel.error}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setActiveModal(null)}
                          className="px-4 py-2 rounded-full bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface hover:bg-white/10"
                        >
                          Nanti Saja
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadKaraokeModel()}
                          className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 inline-flex items-center gap-2 shadow-lg"
                        >
                          <span className="material-symbols-outlined text-title-sm">download</span>
                          <span>
                            {karaokeModel.status === 'error'
                              ? 'Coba Unduh Lagi'
                              : 'Konfirmasi & Unduh'}
                          </span>
                        </button>
                      </div>
                    </>
                  )}

                  {/* State 2: Real-Time Download Progress */}
                  {!karaokeModel.installed && karaokeModel.status === 'downloading' && (
                    <>
                      <div className="p-4 rounded-2xl bg-[#131318] border border-white/15 flex flex-col gap-3.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-body text-label-md text-dark-on-surface-variant truncate">
                            {karaokeModel.stage || 'Mengunduh model pemisah vokal AI...'}
                          </span>
                          <span className="font-mono text-headline-md text-dark-primary tabular-nums shrink-0">
                            {karaokeModel.progress}%
                          </span>
                        </div>

                        <div className="w-full h-3 rounded-full bg-black/50 border border-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-dark-primary-container via-dark-primary to-emerald-400 transition-all duration-200 shadow-[0_0_14px_rgba(164,118,255,0.55)]"
                            style={{ width: `${Math.max(3, karaokeModel.progress)}%` }}
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2.5 pt-1">
                          <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                            <p className="font-label text-[11px] text-dark-outline">Terunduh</p>
                            <p className="font-mono text-label-sm text-dark-on-surface tabular-nums mt-0.5">
                              {formatMb(karaokeModel.downloadedBytes)}
                              {karaokeModel.totalBytes > 0
                                ? ` / ${formatMb(karaokeModel.totalBytes)}`
                                : ''}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                            <p className="font-label text-[11px] text-dark-outline">Kecepatan</p>
                            <p className="font-mono text-label-sm text-dark-primary tabular-nums mt-0.5">
                              {formatSpeed(karaokeModel.speedBps)}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                            <p className="font-label text-[11px] text-dark-outline">Sisa Waktu</p>
                            <p className="font-mono text-label-sm text-dark-on-surface tabular-nums mt-0.5">
                              {formatEta(karaokeModel.etaSec)}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="font-mono text-[11px] text-dark-outline truncate">
                          {karaokeModel.modelName}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveModal(null)}
                          className="px-4 py-2 rounded-full bg-dark-surface-container-high border border-white/15 font-label text-label-sm text-dark-on-surface hover:bg-white/10 shrink-0"
                        >
                          Sembunyikan (Unduh di Latar)
                        </button>
                      </div>
                    </>
                  )}

                  {/* State 3: Completed */}
                  {karaokeModel.installed && (
                    <>
                      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/35 flex items-center gap-3.5">
                        <span className="material-symbols-outlined text-headline-md text-emerald-300 shrink-0">
                          check_circle
                        </span>
                        <div className="min-w-0">
                          <p className="font-title text-title-sm text-emerald-200">
                            Unduhan Selesai &amp; Terverifikasi ({formatMb(karaokeModel.sizeBytes)})
                          </p>
                          <p className="font-body text-label-sm text-emerald-200/80 mt-0.5">
                            Model pemisah vokal AI siap memproses lagu secara lokal dengan fade 3 detik.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setActiveModal(null)}
                          className="px-4 py-2 rounded-full bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface hover:bg-white/10"
                        >
                          Tutup
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModal(null);
                            toggleKaraokeMode();
                            navigate('lyrics');
                          }}
                          className="px-5 py-2 rounded-full bg-emerald-500 text-black font-label text-label-md font-semibold hover:brightness-110 inline-flex items-center gap-2 shadow-lg"
                        >
                          <span className="material-symbols-outlined text-title-sm">mic_off</span>
                          <span>Aktifkan Karaoke Sekarang</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
