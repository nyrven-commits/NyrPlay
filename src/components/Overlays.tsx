import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';
import { CustomColorPicker } from './CustomColorPicker';
import { DatePicker, DateTimePicker, TimePicker } from './DateTimePickers';
import { formatTime } from './FloatingPlayer';
import { LiquidImage } from './Shimmer';

export const Overlays: React.FC = () => {
  const {
    toasts,
    dismissToast,
    alertConfig,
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
    currentTrack,
    isPlaying,
    progressSec,
    togglePlayPause,
    playNext,
    playPrev,
    playTrack,
    playPlaylist,
    createPlaylist,
    addTrackToPlaylist,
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
  } = useNyrPlay();

  const [cmdQuery, setCmdQuery] = useState('');
  const [newPlName, setNewPlName] = useState('');
  const [newPlDesc, setNewPlDesc] = useState('');
  const [importTab, setImportTab] = useState<'local' | 'url'>('local');
  const [importUrl, setImportUrl] = useState('');
  const [sleepDate, setSleepDate] = useState<Date>(() => new Date(Date.now() + 30 * 60000));
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const notificationsRef = useRef<HTMLDivElement | null>(null);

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
            onClick={() => setCommandPaletteOpen(false)}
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
            onClick={closeAlert}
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
            onClick={() => setActiveModal(null)}
            className="fixed inset-0 z-[78] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg p-7 rounded-2xl liquid-glass border border-white/20 shadow-2xl flex flex-col gap-5"
            >
              {/* CREATE PLAYLIST MODAL */}
              {activeModal.type === 'create-playlist' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createPlaylist(newPlName, newPlDesc, [currentTrack.id]);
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
                          Public playlist URL
                        </p>
                        <p className="mt-1 font-body text-label-md text-dark-on-surface-variant">
                          Paste a link that contains a <span className="font-mono">list=</span> parameter. NyrPlay
                          resolves every track and adds only new songs to your library.
                        </p>
                      </div>
                      <input
                        type="url"
                        value={importUrl}
                        onChange={(e) => setImportUrl(e.target.value)}
                        placeholder="https://music.youtube.com/playlist?list=..."
                        className="px-3.5 py-2.5 rounded-lg bg-dark-surface-container-low/80 border border-white/15 font-mono text-mono-sm text-dark-on-surface focus:border-dark-primary focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-dark-on-surface-variant">
                          {isImportingPlaylist ? 'Importing through the bridge…' : 'Spotify links are not supported'}
                        </span>
                        <button
                          type="button"
                          disabled={!importUrl.trim() || isImportingPlaylist}
                          onClick={() => {
                            importPlaylistFromUrl(importUrl.trim(), 'ytm');
                            setActiveModal(null);
                            navigate('playlists');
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
                  <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
                    {tracks.map((tr) => {
                      const pl = playlists.find((p) => p.id === activeModal.playlistId);
                      const inPl = pl?.trackIds.includes(tr.id) ?? false;
                      return (
                        <div key={tr.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <LiquidImage src={tr.cover} alt={tr.title} wrapperClassName="w-10 h-10 rounded shrink-0" className="w-full h-full object-cover" />
                            <div className="min-w-0">
                              <p className="font-title text-body-md text-dark-on-surface truncate">{tr.title}</p>
                              <p className="font-body text-label-sm text-dark-on-surface-variant truncate">{tr.artist}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={inPl}
                            onClick={() => addTrackToPlaylist(activeModal.playlistId, tr.id)}
                            className={`px-3 py-1.5 rounded-full font-label text-label-sm ${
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
                  </div>
                </div>
              )}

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
                          <LiquidImage src={pl.cover} alt={pl.name} wrapperClassName="w-10 h-10 rounded shrink-0" className="w-full h-full object-cover" />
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
                      onClick={togglePlayPause}
                      className="w-14 h-14 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center shadow-xl"
                    >
                      <span className="material-symbols-outlined text-headline-md material-symbols-filled">
                        {isPlaying ? 'pause' : 'play_arrow'}
                      </span>
                    </button>
                    <button type="button" onClick={playNext} className="p-2 rounded-full text-dark-on-surface hover:bg-white/10">
                      <span className="material-symbols-outlined text-headline-md material-symbols-filled">skip_next</span>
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
                      value={sleepDate}
                      onChange={setSleepDate}
                    />
                    <TimePicker
                      label="Wake Audio Fade-In"
                      hours={sleepDate.getHours()}
                      minutes={sleepDate.getMinutes()}
                      onChange={(h, m) => {
                        const next = new Date(sleepDate);
                        next.setHours(h, m, 0, 0);
                        setSleepDate(next);
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    {playback.sleepTimerTarget ? (
                      <button
                        type="button"
                        onClick={() => {
                          updatePlayback({ sleepTimerTarget: null });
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
                        updatePlayback({ sleepTimerTarget: sleepDate.toISOString() });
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

              {/* DESKTOP PACKAGING (.exe / .dmg) INFO */}
              {activeModal.type === 'desktop-packaging' && (
                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      Desktop Targets (.exe &amp; .dmg)
                    </h2>
                    <button type="button" onClick={() => setActiveModal(null)} className="text-dark-outline hover:text-dark-on-surface">
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>
                  <p className="font-body text-body-md text-dark-on-surface-variant">
                    NyrPlay is engineered desktop-first for Windows 10/11 (<code className="font-mono text-dark-primary">.exe</code> NSIS installer) and macOS Apple Silicon / Intel (<code className="font-mono text-dark-primary">.dmg</code> bundle) before mobile Companion builds.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-dark-surface-container-low/75 border border-white/10">
                      <p className="font-title text-title-md text-dark-on-surface">Windows (.exe)</p>
                      <p className="font-mono text-mono-sm text-dark-primary mt-1">WASAPI Exclusive • SMTC</p>
                      <p className="font-body text-label-sm text-dark-on-surface-variant mt-1">Electron / Tauri x64 Installer</p>
                    </div>
                    <div className="p-3 rounded-xl bg-dark-surface-container-low/75 border border-white/10">
                      <p className="font-title text-title-md text-dark-on-surface">macOS (.dmg)</p>
                      <p className="font-mono text-mono-sm text-dark-primary mt-1">CoreAudio • Vibrancy</p>
                      <p className="font-body text-label-sm text-dark-on-surface-variant mt-1">Universal arm64 + x86_64</p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([JSON.stringify({ app: 'NyrPlay', version: 'V1.0', targets: ['win32-nsis.exe', 'darwin-universal.dmg'] }, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = 'nyrplay-desktop-manifest.json';
                        a.click();
                        URL.revokeObjectURL(url);
                        pushToast('Desktop Manifest Downloaded', 'Ready for Electron / Tauri packaging.', 'success');
                        setActiveModal(null);
                      }}
                      className="px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md"
                    >
                      Export Packaging Manifest
                    </button>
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
