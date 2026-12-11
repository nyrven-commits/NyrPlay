import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { PlaylistCoverArtwork } from '../components/PlaylistCoverArtwork';
import { LiquidImage, ShimmerCard } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { MIX_PRESETS, camelotKeyForTrack, mixTransitionKey } from '../utils/mixEngine';

export const PlaylistsPage: React.FC = () => {
  const {
    playlists,
    tracks,
    selectedPlaylistId,
    setSelectedPlaylistId,
    playPlaylist,
    playTrack,
    reorderPlaylistTrack,
    shufflePlaylistTracks,
    removeTrackFromPlaylist,
    togglePlaylistMix,
    applyPlaylistMixPresetAll,
    deletePlaylist,
    showAlert,
    setActiveModal,
    isImportingPlaylist,
    appearance,
  } = useNyrPlay();

  const activePlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? playlists[0] ?? null;
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const playlistTracks = (activePlaylist?.trackIds ?? [])
    .map((id) => tracks.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[7.5rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex flex-wrap items-center justify-between gap-gutter-lg">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            My Playlists
          </h1>
          <p className="font-body text-body-md text-dark-on-surface-variant">
            Your personal playlists and curated mixes.
          </p>
        </div>

        <div className="flex items-center gap-gutter-md">
          <button
            type="button"
            onClick={() => setActiveModal({ type: 'import-music' })}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-2 rounded-full liquid-glass border border-white/15 font-label text-label-lg text-light-on-surface dark:text-dark-on-surface hover:bg-white/10"
          >
            <span className="material-symbols-outlined text-title-md">playlist_add</span>
            <span>Import Playlist</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModal({ type: 'create-playlist' })}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110"
          >
            <span className="material-symbols-outlined text-title-md">add</span>
            <span>Create Playlist</span>
          </button>
          <WindowHeaderControls showNotifications={false} />
        </div>
      </FixedPageHeader>

      {/* My Playlists Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-lg items-stretch">
        <AnimatePresence>
          {isImportingPlaylist && <ShimmerCard key="importing-playlist-shimmer" />}
          {playlists.map((pl) => {
            const isSelected = pl.id === activePlaylist?.id;
            return (
              <motion.article
                layout
                key={pl.id}
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                whileHover={appearance.coverHoverLift ? { y: -4 } : { scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setSelectedPlaylistId(pl.id)}
                className={`group cursor-pointer p-4 rounded-xl liquid-glass border transition-colors flex flex-col gap-3 ${
                  isSelected ? 'border-dark-primary shadow-lg' : 'border-white/15 hover:border-dark-primary/50'
                }`}
              >
                <div className="relative aspect-square rounded-lg overflow-hidden border border-white/10">
                  <PlaylistCoverArtwork
                    playlistId={pl.id}
                    cover={pl.cover}
                    alt={pl.name}
                    wrapperClassName="w-full h-full"
                    className="w-full h-full object-cover transition-transform duration-shared-element"
                  />
                  <button
                    type="button"
                    aria-label={`Edit ${pl.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveModal({ type: 'edit-playlist', playlistId: pl.id });
                    }}
                    className="absolute top-2 right-2 z-20 w-8 h-8 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-white/20"
                  >
                    <span className="material-symbols-outlined text-label-lg">edit</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Play ${pl.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      playPlaylist(pl.id);
                    }}
                    className="absolute bottom-2 right-2 z-20 w-9 h-9 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg"
                  >
                    <span className="material-symbols-outlined text-title-lg material-symbols-filled">play_arrow</span>
                  </button>
                </div>
                <div className="px-1 pb-0.5">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                    {pl.name}
                  </h2>
                  <p className="font-body text-label-md text-dark-on-surface-variant">
                    {pl.trackIds.length} tracks • {pl.updatedLabel}
                  </p>
                </div>
              </motion.article>
            );
          })}
        </AnimatePresence>
      </section>

      {playlists.length === 0 && !isImportingPlaylist && (
        <section className="p-gutter-xl rounded-xl liquid-glass border border-white/15 flex flex-col items-center justify-center gap-4 text-center min-h-[240px]">
          <span className="material-symbols-outlined text-[48px] text-dark-outline">queue_music</span>
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              No playlists yet
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md mt-1">
              Build a playlist from your library or import a public playlist. Everything stays on this
              device.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setActiveModal({ type: 'create-playlist' })}
              className="px-5 py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
            >
              Create Playlist
            </button>
            <button
              type="button"
              onClick={() => setActiveModal({ type: 'import-music' })}
              className="px-5 py-2.5 rounded-full liquid-glass border border-white/15 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-white/10"
            >
              Import Playlist
            </button>
          </div>
        </section>
      )}

      {/* Active Playlist Detail & Track Reordering */}
      {activePlaylist && (
        <section className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex items-center gap-gutter-md min-w-0">
              <button
                type="button"
                aria-label="Ubah cover playlist"
                onClick={() => setActiveModal({ type: 'edit-playlist', playlistId: activePlaylist.id })}
                className="group/cover relative w-16 h-16 rounded-lg border border-white/15 shrink-0 overflow-hidden text-left"
              >
                <PlaylistCoverArtwork
                  playlistId={activePlaylist.id}
                  cover={activePlaylist.cover}
                  alt={activePlaylist.name}
                  wrapperClassName="w-full h-full"
                  className="w-full h-full object-cover"
                  iconSize="text-title-lg"
                  compact
                />
                <span className="absolute inset-0 bg-black/60 opacity-0 group-hover/cover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white text-[10px] font-label gap-0.5">
                  <span className="material-symbols-outlined text-title-sm">photo_camera</span>
                  <span>Ubah</span>
                </span>
              </button>
              <div className="min-w-0">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {activePlaylist.name}
                </h2>
                {activePlaylist.description && (
                  <p className="font-body text-body-sm text-dark-on-surface-variant line-clamp-1">
                    {activePlaylist.description}
                  </p>
                )}
                <p className="font-body text-label-md text-dark-outline mt-0.5">
                  {playlistTracks.length} tracks • Drag handle to reorder or add tracks
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <button
                type="button"
                onClick={() => playPlaylist(activePlaylist.id)}
                className="px-gutter-md py-2 rounded-lg bg-dark-primary-container text-dark-on-primary-container font-label text-label-md inline-flex items-center gap-1.5 hover:brightness-110"
              >
                <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                <span>Play All</span>
              </button>
              <button
                type="button"
                disabled={playlistTracks.length < 2}
                onClick={() => shufflePlaylistTracks(activePlaylist.id)}
                title="Acak urutan lagu di playlist ini"
                className="px-gutter-md py-2 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface inline-flex items-center gap-1.5 hover:bg-dark-surface-bright disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <span className="material-symbols-outlined text-title-md">shuffle</span>
                <span>Acak Urutan</span>
              </button>
              <button
                type="button"
                aria-pressed={Boolean(activePlaylist.mixEnabled)}
                onClick={() => togglePlaylistMix(activePlaylist.id)}
                className={`px-gutter-md py-2 rounded-lg border font-label text-label-md inline-flex items-center gap-1.5 transition-all ${
                  activePlaylist.mixEnabled
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.25)]'
                    : 'bg-dark-surface-container-high border-white/15 text-dark-on-surface hover:bg-dark-surface-bright'
                }`}
              >
                <span className="material-symbols-outlined text-title-md">graphic_eq</span>
                <span>{activePlaylist.mixEnabled ? 'Mix Active' : 'Mix'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveModal({ type: 'edit-playlist', playlistId: activePlaylist.id })}
                className="px-gutter-md py-2 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface inline-flex items-center gap-1.5 hover:bg-dark-surface-bright"
              >
                <span className="material-symbols-outlined text-title-md">edit</span>
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveModal({ type: 'add-songs', playlistId: activePlaylist.id })}
                className="px-gutter-md py-2 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface hover:bg-dark-surface-bright"
              >
                Add Songs
              </button>
              <button
                type="button"
                aria-label={`Hapus ${activePlaylist.name}`}
                onClick={() =>
                  showAlert({
                    title: `Hapus playlist "${activePlaylist.name}"?`,
                    description:
                      'Playlist ini akan dihapus dari daftar kamu. Lagu-lagu di library tidak akan terhapus.',
                    confirmLabel: 'Hapus Playlist',
                    cancelLabel: 'Batal',
                    destructive: true,
                    onConfirm: () => deletePlaylist(activePlaylist.id),
                  })
                }
                className="px-gutter-md py-2 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface-variant hover:text-dark-error hover:border-dark-error/45 hover:bg-dark-error-container/20 inline-flex items-center gap-1.5 transition-colors"
              >
                <span className="material-symbols-outlined text-title-md">delete</span>
                <span>Hapus</span>
              </button>
            </div>
          </div>

          {activePlaylist.mixEnabled && playlistTracks.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/25">
              <div className="flex items-center gap-2 text-emerald-200">
                <span className="material-symbols-outlined text-title-md">auto_awesome</span>
                <span className="font-body text-label-md">
                  Mode Mix aktif — klik pil transisi di antara lagu untuk mengedit kurva perpindahan.
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {(['auto', 'fade', 'rise', 'blend'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyPlaylistMixPresetAll(activePlaylist.id, preset)}
                    className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-emerald-400/25 border border-white/15 font-label text-label-sm text-dark-on-surface capitalize transition-colors"
                  >
                    All: {preset}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="divide-y divide-white/10">
            {playlistTracks.length === 0 ? (
              <p className="py-6 text-center font-body text-body-md text-dark-on-surface-variant">
                No tracks in this playlist yet. Click &ldquo;Add Songs&rdquo; to populate it.
              </p>
            ) : (
              playlistTracks.map((tr, index) => {
                const nextTrack = index < playlistTracks.length - 1 ? playlistTracks[index + 1] : null;
                const keyBadge = camelotKeyForTrack(tr.id, tr.bpm);
                const transCfg = nextTrack
                  ? activePlaylist.mixTransitions?.[mixTransitionKey(tr.id, nextTrack.id)] ?? MIX_PRESETS.auto
                  : null;
                return (
                  <motion.div
                    key={tr.id}
                    layout
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div
                      draggable
                      onDragStart={() => setDragIdx(index)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx !== null && dragIdx !== index) {
                          reorderPlaylistTrack(activePlaylist.id, dragIdx, index);
                        }
                        setDragIdx(null);
                      }}
                      className="flex items-center justify-between py-3 px-4 hover:bg-white/5 rounded-lg transition-colors"
                    >
                      <div className="flex items-center gap-gutter-md min-w-0">
                        <span
                          className="material-symbols-outlined text-dark-outline cursor-grab active:cursor-grabbing"
                          title="Drag to reorder"
                        >
                          drag_indicator
                        </span>
                        <button
                          type="button"
                          onClick={() => playTrack(tr.id)}
                          className="flex items-center gap-3 min-w-0 text-left"
                        >
                          <LiquidImage
                            src={tr.cover}
                            alt={tr.title}
                            wrapperClassName="w-10 h-10 rounded shrink-0"
                            className="w-full h-full object-cover"
                          />
                          <div className="min-w-0">
                            <p className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                              {tr.title}
                            </p>
                            <p className="font-body text-label-md text-dark-on-surface-variant truncate">{tr.artist}</p>
                          </div>
                        </button>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {activePlaylist.mixEnabled && (
                          <div className="hidden sm:flex items-center gap-1.5 mr-1">
                            <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                              {tr.bpm || 120} bpm
                            </span>
                            <span className={`px-1.5 py-0.5 rounded border font-mono text-[11px] ${keyBadge.colorClass}`}>
                              {keyBadge.code}
                            </span>
                          </div>
                        )}
                        <button
                          type="button"
                          aria-label="Move up"
                          disabled={index === 0}
                          onClick={() => reorderPlaylistTrack(activePlaylist.id, index, index - 1)}
                          className="p-1.5 rounded-full hover:bg-white/5 text-dark-outline hover:text-dark-on-surface disabled:opacity-30"
                        >
                          <span className="material-symbols-outlined text-title-md">arrow_upward</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Move down"
                          disabled={index === playlistTracks.length - 1}
                          onClick={() => reorderPlaylistTrack(activePlaylist.id, index, index + 1)}
                          className="p-1.5 rounded-full hover:bg-white/5 text-dark-outline hover:text-dark-on-surface disabled:opacity-30"
                        >
                          <span className="material-symbols-outlined text-title-md">arrow_downward</span>
                        </button>
                        <span className="font-mono text-mono-sm text-dark-on-surface-variant tabular-nums mx-1.5">
                          {tr.durationLabel}
                        </span>
                        <button
                          type="button"
                          aria-label="Remove track"
                          onClick={() => removeTrackFromPlaylist(activePlaylist.id, tr.id)}
                          className="p-1.5 rounded-full hover:bg-white/5 text-dark-outline hover:text-dark-error"
                        >
                          <span className="material-symbols-outlined text-title-md">delete</span>
                        </button>
                      </div>
                    </div>
                    {activePlaylist.mixEnabled && nextTrack && transCfg && (
                      <div className="py-1.5 px-4 flex items-center gap-2">
                        <span className="h-px flex-1 bg-white/10" />
                        <button
                          type="button"
                          onClick={() =>
                            setActiveModal({
                              type: 'mix-editor',
                              playlistId: activePlaylist.id,
                              fromTrackId: tr.id,
                              toTrackId: nextTrack.id,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-dark-surface-container-high/90 hover:bg-emerald-500/20 border border-white/15 hover:border-emerald-400/50 font-label text-label-sm text-emerald-200 transition-colors"
                        >
                          <span className="material-symbols-outlined text-title-sm text-emerald-300">
                            {transCfg.preset === 'auto' ? 'auto_awesome' : 'graphic_eq'}
                          </span>
                          <span className="capitalize">{transCfg.preset}</span>
                          <span className="text-dark-outline">•</span>
                          <span className="font-mono text-[11px]">{transCfg.bars} bars</span>
                          <span className="material-symbols-outlined text-title-sm text-dark-outline">chevron_right</span>
                        </button>
                        <span className="h-px flex-1 bg-white/10" />
                      </div>
                    )}
                  </motion.div>
                );
              })
            )}
          </div>
        </section>
      )}
    </main>
  );
};
