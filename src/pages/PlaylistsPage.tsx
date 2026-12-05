import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { LiquidImage, ShimmerCard } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';

export const PlaylistsPage: React.FC = () => {
  const {
    playlists,
    tracks,
    selectedPlaylistId,
    setSelectedPlaylistId,
    playPlaylist,
    playTrack,
    reorderPlaylistTrack,
    removeTrackFromPlaylist,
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
                <div className="relative aspect-square rounded-lg overflow-hidden">
                  <LiquidImage
                    src={pl.cover}
                    alt={pl.name}
                    wrapperClassName="w-full h-full"
                    className="w-full h-full object-cover transition-transform duration-shared-element"
                  />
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
            <div className="flex items-center gap-gutter-md">
              <LiquidImage
                src={activePlaylist.cover}
                alt={activePlaylist.name}
                wrapperClassName="w-16 h-16 rounded-lg border border-white/15 shrink-0"
                className="w-full h-full object-cover"
              />
              <div>
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {activePlaylist.name} — Tracklist
                </h2>
                <p className="font-body text-body-md text-dark-on-surface-variant">
                  {playlistTracks.length} tracks • Drag handle to reorder or add tracks
                </p>
              </div>
            </div>

            <div className="flex items-center gap-gutter-sm">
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
                onClick={() => setActiveModal({ type: 'add-songs', playlistId: activePlaylist.id })}
                className="px-gutter-md py-2 rounded-lg bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface hover:bg-dark-surface-bright"
              >
                Add Songs
              </button>
            </div>
          </div>

          <div className="divide-y divide-white/10">
            {playlistTracks.length === 0 ? (
              <p className="py-6 text-center font-body text-body-md text-dark-on-surface-variant">
                No tracks in this playlist yet. Click &ldquo;Add Songs&rdquo; to populate it.
              </p>
            ) : (
              playlistTracks.map((tr, index) => (
                <div
                  key={tr.id}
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
              ))
            )}
          </div>
        </section>
      )}
    </main>
  );
};
