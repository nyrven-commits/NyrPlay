import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { GlassCheckbox } from '../components/GlassCheckbox';
import { LiquidImage, ShimmerCard, ShimmerRow } from '../components/Shimmer';
import { TrackDropdown } from '../components/TrackDropdown';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import type { Track } from '../types/nyrplay';

const COLLECTION_TABS = ['All Songs', 'Albums', 'Artists', 'Genres', 'Favorites', 'Recently Played'] as const;

interface LibraryAlbum {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  cover: string;
  year: string;
  trackCount: number;
  firstTrack: Track;
}

interface LibraryArtist {
  id: string;
  name: string;
  cover: string;
  trackCount: number;
  firstTrack: Track;
}

export const CollectionPage: React.FC = () => {
  const {
    tracks,
    favoriteIds,
    playHistory,
    currentTrack,
    playTrack,
    playTrackEntity,
    toggleFavorite,
    addToQueue,
    playNextTrack,
    setActiveModal,
    showAlert,
    scanLibraryFolders,
    isScanningLibrary,
    navigate,
    collectionTab: tab,
    setCollectionTab: setTab,
  } = useNyrPlay();

  const [selectedRowId, setSelectedRowId] = useState('');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [genreFilter, setGenreFilter] = useState('');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setShowAll(false);
  }, [tab, genreFilter]);

  useEffect(() => {
    if (tracks.length === 0) {
      setSelectedRowId('');
      setCheckedIds([]);
      return;
    }
    if (!selectedRowId || !tracks.some((track) => track.id === selectedRowId)) {
      setSelectedRowId(tracks[0].id);
    }
  }, [tracks, selectedRowId]);

  const albums = useMemo<LibraryAlbum[]>(() => {
    const map = new Map<string, LibraryAlbum>();
    tracks.forEach((track) => {
      if (!track.album) return;
      const key = track.albumId || `${track.album}::${track.artist}`;
      const current = map.get(key);
      if (current) {
        current.trackCount += 1;
        if (!current.cover) current.cover = track.cover;
      } else {
        map.set(key, {
          id: key,
          title: track.album,
          artist: track.artist,
          artistId: track.artistId || '',
          cover: track.cover,
          year: track.year || '',
          trackCount: 1,
          firstTrack: track,
        });
      }
    });
    return [...map.values()].sort((a, b) => b.trackCount - a.trackCount);
  }, [tracks]);

  const artists = useMemo<LibraryArtist[]>(() => {
    const map = new Map<string, LibraryArtist>();
    tracks.forEach((track) => {
      const key = track.artistId || `name:${track.artist}`;
      const current = map.get(key);
      if (current) {
        current.trackCount += 1;
      } else {
        map.set(key, {
          id: key,
          name: track.artist,
          cover: track.cover,
          trackCount: 1,
          firstTrack: track,
        });
      }
    });
    return [...map.values()].sort((a, b) => b.trackCount - a.trackCount);
  }, [tracks]);

  const genres = useMemo(() => {
    const map = new Map<string, number>();
    tracks.forEach((track) => {
      const name = track.genre.trim();
      if (!name) return;
      map.set(name, (map.get(name) || 0) + 1);
    });
    return [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [tracks]);

  const filteredTracks = useMemo(() => {
    let list = tracks;
    if (tab === 'Favorites') list = list.filter((track) => favoriteIds.includes(track.id));
    if (tab === 'Recently Played') {
      const rank = new Map<string, number>();
      playHistory.forEach((id, idx) => rank.set(id, idx));
      list = [...list]
        .filter((tr) => rank.has(tr.id) || tr.plays > 0)
        .sort((a, b) => {
          const ra = rank.get(a.id) ?? 99999;
          const rb = rank.get(b.id) ?? 99999;
          if (ra !== rb) return ra - rb;
          return b.plays - a.plays;
        });
    }
    if (genreFilter) list = list.filter((track) => track.genre === genreFilter);
    return list;
  }, [tab, tracks, favoriteIds, playHistory, genreFilter]);

  const pageLimit = 15;
  const visibleAlbums = showAll ? albums : albums.slice(0, pageLimit);
  const visibleArtists = showAll ? artists : artists.slice(0, pageLimit);
  const visibleTracks = showAll ? filteredTracks : filteredTracks.slice(0, pageLimit);
  const currentCount =
    tab === 'Albums'
      ? albums.length
      : tab === 'Artists'
        ? artists.length
        : tab === 'Genres'
          ? genres.length
          : filteredTracks.length;
  const hasMore = currentCount > pageLimit;

  const inspectedTrack = useMemo(
    () => tracks.find((track) => track.id === selectedRowId) ?? currentTrack,
    [tracks, selectedRowId, currentTrack]
  );

  const allChecked =
    filteredTracks.length > 0 && filteredTracks.every((track) => checkedIds.includes(track.id));

  const toggleAll = () => {
    if (allChecked) setCheckedIds([]);
    else setCheckedIds(filteredTracks.map((track) => track.id));
  };

  const toggleOne = (id: string) => {
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]));
  };

  const openArtist = (artistId: string, firstTrack: Track) => {
    if (artistId && !artistId.startsWith('name:')) {
      navigate('artist', { artistId });
      return;
    }
    playTrack(firstTrack.id);
  };

  const selectTab = (value: (typeof COLLECTION_TABS)[number]) => {
    setTab(value);
    if (value !== 'Genres') setGenreFilter('');
  };

  const emptyLibrary = tracks.length === 0 && !isScanningLibrary;

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[7.5rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex flex-wrap items-center justify-between gap-gutter-lg">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Collection
          </h1>
          <p className="font-body text-body-md text-dark-on-surface-variant">
            Your music library, all in one place.
          </p>
        </div>

        <div className="flex items-center gap-gutter-md">
          <motion.button
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => setActiveModal({ type: 'import-music' })}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110"
          >
            <span className="material-symbols-outlined text-title-md">folder_open</span>
            <span>Import Music</span>
          </motion.button>
          <motion.button
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            type="button"
            disabled={isScanningLibrary}
            onClick={scanLibraryFolders}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded bg-dark-surface-container/80 border border-white/15 font-label text-label-lg text-dark-on-surface hover:bg-dark-surface-bright disabled:opacity-70"
          >
            <span className={`material-symbols-outlined text-title-md ${isScanningLibrary ? 'animate-spin text-dark-primary' : ''}`}>
              sync
            </span>
            <span>{isScanningLibrary ? 'Scanning...' : 'Scan'}</span>
          </motion.button>
          <WindowHeaderControls showNotifications={false} />
        </div>
      </FixedPageHeader>

      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div
          role="tablist"
          aria-label="Collection views"
          className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container-low border border-black/10 dark:border-dark-outline-variant/40"
        >
          {COLLECTION_TABS.map((value) => {
            const active = tab === value;
            return (
              <motion.button
                key={value}
                role="tab"
                aria-selected={active}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => selectTab(value)}
                className={`relative px-gutter-md py-1.5 rounded font-label text-label-md transition-colors ${
                  active
                    ? 'text-dark-on-primary-container'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="collectionTabPill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded bg-dark-primary-container -z-0"
                  />
                )}
                <span className="relative z-10">{value}</span>
              </motion.button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {genreFilter && (
            <button
              type="button"
              onClick={() => setGenreFilter('')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-dark-primary-container/20 border border-dark-primary/40 font-label text-label-md text-dark-primary"
            >
              {genreFilter}
              <span className="material-symbols-outlined text-label-md">close</span>
            </button>
          )}
          <AnimatePresence>
            {checkedIds.length > 0 && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: 4 }}
                transition={{ duration: 0.2 }}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full liquid-glass border border-dark-primary/40"
              >
                <span className="font-mono text-mono-sm text-dark-primary">{checkedIds.length} selected</span>
                <motion.button
                  whileTap={{ scale: 0.94 }}
                  type="button"
                  onClick={() => {
                    checkedIds.forEach((id) => addToQueue(id));
                    setCheckedIds([]);
                  }}
                  className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/25 font-label text-label-sm text-dark-primary hover:bg-dark-primary-container/40"
                >
                  Queue Selected
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-gutter-lg items-start">
        <div className="col-span-12 lg:col-span-8">
          <AnimatePresence mode="wait">
            {isScanningLibrary ? (
              tab === 'Albums' ? (
                <motion.div
                  key="scan-albums"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-md"
                >
                  {Array.from({ length: 6 }, (_, index) => (
                    <ShimmerCard key={index} />
                  ))}
                </motion.div>
              ) : (
                <motion.div
                  key="scan-rows"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="rounded-xl liquid-glass border border-white/15 divide-y divide-white/10 overflow-hidden"
                >
                  {Array.from({ length: 6 }, (_, index) => (
                    <ShimmerRow key={index} />
                  ))}
                </motion.div>
              )
            ) : emptyLibrary ? (
              <motion.div
                key="empty-library"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-xl liquid-glass border border-white/15 p-10 text-center flex flex-col items-center gap-3"
              >
                <span className="material-symbols-outlined text-[44px] text-dark-primary">library_music</span>
                <h2 className="font-headline text-headline-md text-dark-on-surface">Your collection is empty</h2>
                <p className="font-body text-body-md text-dark-on-surface-variant max-w-md">
                  Search a song or artist to build your music library.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('search')}
                  className="mt-1 px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110"
                >
                  Search for Music
                </button>
              </motion.div>
            ) : tab === 'Albums' ? (
              <motion.div
                key="tab-albums"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22 }}
                className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-md"
              >
                {albums.length === 0 ? (
                  <p className="col-span-full rounded-xl liquid-glass border border-white/15 px-5 py-6 text-center font-body text-label-md text-dark-on-surface-variant">
                    Album metadata appears when a searched track is linked to a release.
                  </p>
                ) : (
                  visibleAlbums.map((album, index) => (
                    <motion.button
                      key={album.id}
                      type="button"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: index * 0.03 }}
                      whileHover={{ y: -4 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => openArtist(album.artistId, album.firstTrack)}
                      className="p-4 rounded-xl liquid-glass border border-white/15 hover:border-dark-primary/50 text-left flex flex-col gap-3"
                    >
                      <LiquidImage
                        src={album.cover}
                        alt={album.title}
                        wrapperClassName="w-full aspect-square rounded-lg"
                        className="w-full h-full object-cover"
                      />
                      <p className="font-title text-title-md text-dark-on-surface truncate">{album.title}</p>
                      <p className="font-mono text-mono-sm text-dark-on-surface-variant truncate">
                        {album.artist}
                        {album.year ? ` • ${album.year}` : ''} • {album.trackCount} tracks
                      </p>
                    </motion.button>
                  ))
                )}
              </motion.div>
            ) : tab === 'Genres' ? (
              <motion.div
                key="tab-genres"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22 }}
                className="grid grid-cols-2 gap-gutter-md"
              >
                {genres.length === 0 ? (
                  <p className="col-span-full rounded-xl liquid-glass border border-white/15 px-5 py-6 text-center font-body text-label-md text-dark-on-surface-variant">
                    Not every track has a genre label. Genres appear when available.
                  </p>
                ) : (
                  genres.map((genre, index) => (
                    <motion.button
                      key={genre.name}
                      type="button"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: index * 0.04 }}
                      whileHover={{ y: -3, scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => {
                        setGenreFilter(genre.name);
                        setTab('All Songs');
                      }}
                      className="p-gutter-lg rounded-xl liquid-glass border border-white/15 hover:border-dark-primary/50 text-left flex items-center justify-between"
                    >
                      <div>
                        <p className="font-headline text-title-lg text-dark-on-surface">{genre.name}</p>
                        <p className="font-mono text-mono-sm text-dark-primary">{genre.count} tracks</p>
                      </div>
                      <span className="material-symbols-outlined text-title-lg text-dark-primary">arrow_forward</span>
                    </motion.button>
                  ))
                )}
              </motion.div>
            ) : tab === 'Artists' ? (
              <motion.div
                key="tab-artists"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22 }}
                className="grid grid-cols-2 gap-gutter-md"
              >
                {artists.length === 0 ? (
                  <p className="col-span-full rounded-xl liquid-glass border border-white/15 px-5 py-6 text-center font-body text-label-md text-dark-on-surface-variant">
                    Profil artis akan tampil setelah kamu memutar atau mencari lagu.
                  </p>
                ) : (
                  visibleArtists.map((artist, index) => (
                    <motion.button
                      key={artist.id}
                      type="button"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: index * 0.04 }}
                      whileHover={{ y: -3, scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => openArtist(artist.id, artist.firstTrack)}
                      className="p-gutter-md rounded-xl liquid-glass border border-white/15 hover:border-dark-primary/50 flex items-center gap-gutter-md text-left"
                    >
                      <LiquidImage
                        src={artist.cover}
                        alt={artist.name}
                        wrapperClassName="w-14 h-14 rounded-full border border-dark-primary/40 shrink-0"
                        className="w-full h-full object-cover"
                      />
                      <div className="min-w-0">
                        <p className="font-title text-title-md text-dark-on-surface truncate">{artist.name}</p>
                        <p className="font-body text-label-md text-dark-on-surface-variant">
                          {artist.trackCount} tracks in library
                        </p>
                      </div>
                    </motion.button>
                  ))
                )}
              </motion.div>
            ) : (
              <motion.div
                key={`tab-${tab}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22 }}
                className="rounded-xl liquid-glass border border-white/15 overflow-hidden"
              >
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 text-dark-outline font-label text-label-md">
                      <th className="py-3.5 px-4 w-10">
                        <GlassCheckbox checked={allChecked} onChange={toggleAll} ariaLabel="Select all" />
                      </th>
                      <th className="py-3.5 px-4">Track</th>
                      <th className="py-3.5 px-4">Album</th>
                      <th className="py-3.5 px-4 text-right">Duration</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    <AnimatePresence initial={false}>
                      {filteredTracks.length === 0 ? (
                        <motion.tr
                          key="empty-table"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                        >
                          <td colSpan={5} className="py-10 px-4 text-center font-body text-body-md text-dark-on-surface-variant">
                            {tab === 'Favorites'
                              ? 'No favorites yet. Tap the heart on any track.'
                              : tab === 'Recently Played'
                                ? 'Nothing has been played yet.'
                                : 'No tracks match your filters.'}
                          </td>
                        </motion.tr>
                      ) : (
                        visibleTracks.map((track) => {
                          const isSelected = track.id === inspectedTrack.id;
                          const isFav = favoriteIds.includes(track.id);
                          const isChecked = checkedIds.includes(track.id);
                          return (
                            <motion.tr
                              key={track.id}
                              layout
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, x: -16 }}
                              transition={{ duration: 0.18 }}
                              onClick={() => setSelectedRowId(track.id)}
                              onDoubleClick={() => playTrackEntity(track)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-dark-primary-container/15' : 'hover:bg-white/5'
                              }`}
                            >
                              <td className="py-3.5 px-4" onClick={(event) => event.stopPropagation()}>
                                <GlassCheckbox
                                  checked={isChecked}
                                  onChange={() => toggleOne(track.id)}
                                  ariaLabel={`Select ${track.title}`}
                                />
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="flex items-center gap-3">
                                  <LiquidImage
                                    src={track.cover}
                                    alt={track.title}
                                    wrapperClassName="w-10 h-10 rounded shrink-0"
                                    className="w-full h-full object-cover"
                                  />
                                  <div className="min-w-0">
                                    <p
                                      className={`font-title text-body-md truncate ${
                                        isSelected
                                          ? 'text-dark-primary'
                                          : 'text-light-on-surface dark:text-dark-on-surface'
                                      }`}
                                    >
                                      {track.title}
                                    </p>
                                    <button
                                      type="button"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        openArtist(track.artistId || `name:${track.artist}`, track);
                                      }}
                                      className="font-body text-label-md text-dark-on-surface-variant truncate text-left hover:text-dark-primary"
                                    >
                                      {track.artist}
                                    </button>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3.5 px-4 font-body text-body-md text-dark-on-surface-variant truncate max-w-[180px]">
                                {track.album || '—'}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono text-mono-md text-dark-on-surface-variant tabular-nums">
                                {track.durationLabel}
                              </td>
                              <td className="py-3.5 px-4 text-right" onClick={(event) => event.stopPropagation()}>
                                <div className="inline-flex items-center gap-1.5">
                                  <motion.button
                                    whileTap={{ scale: 0.85 }}
                                    type="button"
                                    aria-label="Favorite"
                                    onClick={() => toggleFavorite(track.id)}
                                    className={`p-1.5 rounded-full hover:bg-white/5 ${isFav ? 'text-dark-primary' : 'text-dark-outline hover:text-dark-primary'}`}
                                  >
                                    <span
                                      className={`material-symbols-outlined text-title-md ${
                                        isFav ? 'material-symbols-filled' : ''
                                      }`}
                                    >
                                      favorite
                                    </span>
                                  </motion.button>
                                  <TrackDropdown
                                    trackId={track.id}
                                    actions={[
                                      {
                                        id: 'play-next',
                                        label: 'Play Next',
                                        icon: 'playlist_play',
                                        onClick: () => playNextTrack(track.id),
                                      },
                                      {
                                        id: 'queue',
                                        label: 'Add to Up Next',
                                        icon: 'queue_music',
                                        onClick: () => addToQueue(track.id),
                                      },
                                      {
                                        id: 'playlist',
                                        label: 'Add to Playlist',
                                        icon: 'playlist_add',
                                        onClick: () => setActiveModal({ type: 'add-track-to-playlist', trackId: track.id }),
                                      },
                                      {
                                        id: 'details',
                                        label: 'Track Inspector',
                                        icon: 'info',
                                        onClick: () => setActiveModal({ type: 'track-details', trackId: track.id }),
                                      },
                                      ]}
                                  />
                                </div>
                              </td>
                            </motion.tr>
                          );
                        })
                      )}
                    </AnimatePresence>
                  </tbody>
                </table>
              </motion.div>
            )}
          </AnimatePresence>

          {(hasMore || showAll) && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setShowAll((value) => !value)}
                className="px-5 py-2 rounded-full border border-white/15 bg-white/[0.04] font-label text-label-md text-dark-on-surface hover:border-dark-primary/50 hover:bg-dark-primary-container/10"
              >
                {showAll ? 'Show less' : `Show more (${currentCount - pageLimit} more)`}
              </button>
            </div>
          )}
        </div>

        <aside className="col-span-12 lg:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15">
          {!inspectedTrack.id ? (
            <div className="py-10 text-center flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-headline-lg text-dark-outline">album</span>
              <p className="font-title text-title-md text-dark-on-surface">Nothing selected</p>
              <p className="font-body text-label-md text-dark-on-surface-variant">
                Add music to your library to inspect real metadata here.
              </p>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={inspectedTrack.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col gap-gutter-md"
              >
                <LiquidImage
                  src={inspectedTrack.cover}
                  alt={inspectedTrack.title}
                  wrapperClassName="w-full aspect-square rounded-lg border border-white/15"
                  className="w-full h-full object-cover"
                />
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    {inspectedTrack.title}
                  </h2>
                  <p className="font-body text-body-md text-dark-on-surface-variant">
                    {inspectedTrack.artist}
                    {inspectedTrack.album ? ` • ${inspectedTrack.album}` : ''}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 p-4 rounded-lg bg-dark-surface-container-low/75 border border-white/10">
                  <div>
                    <p className="font-label text-label-sm text-dark-outline">Stream</p>
                    <p className="font-mono text-mono-md text-dark-on-surface">
                      {inspectedTrack.sampleRate} / {inspectedTrack.bitDepth}
                    </p>
                  </div>
                  <div>
                    <p className="font-label text-label-sm text-dark-outline">Source</p>
                    <p className="font-mono text-mono-md text-dark-on-surface truncate">{inspectedTrack.sourceType}</p>
                  </div>
                  <div>
                    <p className="font-label text-label-sm text-dark-outline">Plays</p>
                    <p className="font-mono text-mono-md text-dark-on-surface">{inspectedTrack.plays}</p>
                  </div>
                  <div>
                    <p className="font-label text-label-sm text-dark-outline">Added</p>
                    <p className="font-mono text-mono-md text-dark-on-surface truncate">{inspectedTrack.addedAt}</p>
                  </div>
                </div>
                <div className="flex items-center gap-gutter-sm">
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => playTrackEntity(inspectedTrack)}
                    className="flex-1 py-2.5 rounded-lg bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 inline-flex items-center justify-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                    <span>Play Now</span>
                  </motion.button>
                  <motion.button
                    whileHover={{ scale: 1.06 }}
                    whileTap={{ scale: 0.92 }}
                    type="button"
                    aria-label="Favorite track"
                    onClick={() => toggleFavorite(inspectedTrack.id)}
                    className={`p-2.5 rounded-lg bg-dark-surface-container-high border border-white/15 hover:bg-dark-surface-bright ${
                      favoriteIds.includes(inspectedTrack.id) ? 'text-dark-primary' : 'text-dark-on-surface-variant'
                    }`}
                  >
                    <span
                      className={`material-symbols-outlined text-title-md ${
                        favoriteIds.includes(inspectedTrack.id) ? 'material-symbols-filled' : ''
                      }`}
                    >
                      favorite
                    </span>
                  </motion.button>
                </div>
              </motion.div>
            </AnimatePresence>
          )}
        </aside>
      </div>
    </main>
  );
};
