import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { LiquidImage } from '../components/Shimmer';
import { TrackDropdown } from '../components/TrackDropdown';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { api, ApiError } from '../lib/api';
import type {
  ArtistSummary,
  HarvestJob,
  SearchResponse,
  Track,
} from '../types/nyrplay';

const SEARCH_TABS = ['All', 'Songs', 'Artists', 'Albums', 'Playlists'] as const;

interface ArtistCard {
  id: string;
  name: string;
  cover: string;
  trackCount: number;
  listeners: string;
}

interface AlbumCard {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  year: string;
  cover: string;
  trackCount: number;
}

interface PlaylistCard {
  id: string;
  name: string;
  author: string;
  cover: string;
  trackCount: number;
  local: boolean;
}

export const SearchPage: React.FC = () => {
  const {
    tracks,
    playlists,
    favoriteIds,
    libraryTotal,
    globalSearchQuery,
    setGlobalSearchQuery,
    playTrackEntity,
    playPlaylist,
    toggleFavorite,
    addToQueue,
    playNextTrack,
    importPlaylistFromUrl,
    isImportingPlaylist,
    showAlert,
    navigate,
    setActiveModal,
    setCommandPaletteOpen,
    appearance,
    registerTracks,
    refreshLibrary,
    pushToast,
  } = useNyrPlay();

  const [activeTab, setActiveTab] = useState<(typeof SEARCH_TABS)[number]>('All');
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [harvestJobId, setHarvestJobId] = useState('');
  const [harvestJob, setHarvestJob] = useState<HarvestJob | null>(null);
  const sequenceRef = useRef(0);
  const query = globalSearchQuery.trim();

  const runSearch = useCallback(
    async (value: string, expand: boolean) => {
      const seq = ++sequenceRef.current;
      setSearching(true);
      setSearchError('');
      try {
        const response = await api.search(value, { limit: 50, expand });
        if (seq !== sequenceRef.current) return;
        setResults(response);
        registerTracks(response.tracks);
        if (response.harvest?.jobId) {
          setHarvestJobId(response.harvest.jobId);
        }
      } catch (error) {
        if (seq !== sequenceRef.current) return;
        setSearchError(
          error instanceof ApiError ? error.message : 'Music search failed.'
        );
      } finally {
        if (seq === sequenceRef.current) setSearching(false);
      }
    },
    [registerTracks]
  );

  // Debounced live search against the bridge. No local-only filtering.
  useEffect(() => {
    if (!query) {
      setResults(null);
      setSearchError('');
      setSearching(false);
      setHarvestJobId('');
      setHarvestJob(null);
      return;
    }
    const timer = window.setTimeout(() => {
      runSearch(query, true).catch(() => {});
    }, 420);
    return () => window.clearTimeout(timer);
  }, [query, runSearch]);

  // Follow the aggressive discography harvest, then refresh ranked results.
  useEffect(() => {
    if (!harvestJobId) return;
    let cancelled = false;
    let timer = 0;
    let lastStage = '';

    const poll = async () => {
      try {
        const job = await api.job(harvestJobId);
        if (cancelled) return;
        setHarvestJob(job);
        if (job.stage !== lastStage) {
          lastStage = job.stage;
        }
        if (job.status === 'completed' || job.status === 'failed') {
          setHarvestJobId('');
          if (job.status === 'completed') {
            await refreshLibrary();
            if (query) await runSearch(query, false);
            pushToast(
              'Discography indexed',
              `${job.artistName || 'Artist'} • ${job.newTracks} new / ${job.trackCount ?? job.newTracks + job.existingTracks} total tracks`,
              'success'
            );
          } else {
            pushToast('Discography harvest failed', job.error || 'Try the artist page again.', 'warning');
          }
          return;
        }
        timer = window.setTimeout(poll, 1200);
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 2400);
      }
    };

    poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [harvestJobId, query, refreshLibrary, runSearch, pushToast]);

  const localArtists = useMemo<ArtistCard[]>(() => {
    const map = new Map<string, ArtistCard>();
    tracks.forEach((track) => {
      const id = track.artistId || `name:${track.artist}`;
      const current = map.get(id);
      if (current) {
        current.trackCount += 1;
      } else {
        map.set(id, {
          id,
          name: track.artist,
          cover: track.cover,
          trackCount: 1,
          listeners: '',
        });
      }
    });
    return [...map.values()].sort((a, b) => b.trackCount - a.trackCount);
  }, [tracks]);

  const localAlbums = useMemo<AlbumCard[]>(() => {
    const map = new Map<string, AlbumCard>();
    tracks.forEach((track) => {
      if (!track.album) return;
      const key = track.albumId || `${track.album}::${track.artist}`;
      const current = map.get(key);
      if (current) {
        current.trackCount += 1;
        if (!current.cover) current.cover = track.cover;
      } else {
        map.set(key, {
          id: track.albumId || key,
          title: track.album,
          artist: track.artist,
          artistId: track.artistId || '',
          year: track.year || '',
          cover: track.cover,
          trackCount: 1,
        });
      }
    });
    return [...map.values()].sort((a, b) => b.trackCount - a.trackCount);
  }, [tracks]);

  const artistCards = useMemo<ArtistCard[]>(() => {
    const map = new Map<string, ArtistCard>();
    const add = (artist: Partial<ArtistSummary>) => {
      if (!artist?.id || !artist.name || map.has(artist.id)) return;
      map.set(artist.id, {
        id: artist.id,
        name: artist.name,
        cover: artist.cover || '',
        trackCount: artist.tracksInLibrary ?? artist.trackCount ?? 0,
        listeners: artist.monthlyListeners || artist.subscribers || '',
      });
    };
    if (results?.primaryArtist) add(results.primaryArtist);
    (results?.artists ?? []).forEach(add);
    localArtists.forEach((artist) => {
      if (!map.has(artist.id)) map.set(artist.id, artist);
    });
    return [...map.values()].slice(0, 8);
  }, [results, localArtists]);

  const albumCards = useMemo<AlbumCard[]>(() => {
    const source = query && results ? results.albums : localAlbums;
    const map = new Map<string, AlbumCard>();
    source.forEach((album) => {
      if (!album?.id || !album.title) return;
      map.set(album.id, {
        id: album.id,
        title: album.title,
        artist: album.artist,
        artistId: album.artistId || '',
        year: album.year || '',
        cover: album.cover || '',
        trackCount: album.trackCount || 0,
      });
    });
    return [...map.values()].slice(0, 8);
  }, [query, results, localAlbums]);

  const playlistCards = useMemo<PlaylistCard[]>(() => {
    const map = new Map<string, PlaylistCard>();
    (results?.playlists ?? []).forEach((playlist) => {
      if (!playlist.id) return;
      map.set(`ytm:${playlist.id}`, {
        id: playlist.id,
        name: playlist.title,
        author: playlist.author || 'Music Library',
        cover: playlist.cover || '',
        trackCount: playlist.trackCount || 0,
        local: false,
      });
    });
    playlists.forEach((playlist) => {
      map.set(`local:${playlist.id}`, {
        id: playlist.id,
        name: playlist.name,
        author: playlist.description || 'Your playlist',
        cover: playlist.cover,
        trackCount: playlist.trackIds.length,
        local: true,
      });
    });
    return [...map.values()].slice(0, 6);
  }, [results, playlists]);

  const resultTracks = useMemo<Track[]>(() => {
    if (query && results) return results.tracks;
    return tracks.slice(0, 40);
  }, [query, results, tracks]);

  const visibleTracks = useMemo(() => resultTracks.slice(0, 60), [resultTracks]);

  const openArtist = (artistId: string, artistName?: string) => {
    if (!artistId || artistId.startsWith('name:')) {
      setGlobalSearchQuery(artistName || '');
      pushToast('Artist channel not resolved', 'Search the artist name to load their discography.', 'info');
      return;
    }
    navigate('artist', { artistId });
  };

  const openAlbum = (album: AlbumCard) => {
    if (album.artistId) {
      openArtist(album.artistId, album.artist);
      return;
    }
    pushToast('Album catalogued', `${album.title} • ${album.trackCount} tracks`, 'info');
  };

  const openPlaylist = (playlist: PlaylistCard) => {
    if (playlist.local) {
      playPlaylist(playlist.id);
      return;
    }
    importPlaylistFromUrl(`https://music.youtube.com/playlist?list=${playlist.id}`, 'ytm');
    navigate('playlists');
  };

  const harvestLive =
    harvestJob?.status === 'queued' ||
    harvestJob?.status === 'running' ||
    (Boolean(harvestJobId) && !harvestJob);
  const harvestPercent =
    harvestJob && harvestJob.albumsTotal > 0
      ? Math.min(100, Math.round((harvestJob.albumsDone / harvestJob.albumsTotal) * 100))
      : 8;

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[6.25rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex items-center justify-between gap-gutter-lg">
        <div className="relative flex-1 max-w-2xl">
          <span
            className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 z-10 text-dark-primary text-title-md pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            value={globalSearchQuery}
            onChange={(e) => setGlobalSearchQuery(e.target.value)}
            placeholder="Search every song, artist, album, or playlist..."
            className="w-full pl-11 pr-36 py-2.5 rounded-full bg-light-surface-container/80 dark:bg-dark-surface-container/60 backdrop-blur-xl border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:ring-1 focus:ring-dark-primary focus:outline-none"
          />
          {searching && (
            <span
              aria-label="Searching"
              className="material-symbols-outlined absolute right-32 top-1/2 -translate-y-1/2 z-10 animate-spin text-dark-primary text-title-md pointer-events-none"
            >
              progress_activity
            </span>
          )}
          <AnimatePresence>
            {globalSearchQuery && (
              <motion.button
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                type="button"
                aria-label="Clear search"
                onClick={() => setGlobalSearchQuery('')}
                className="absolute right-24 top-1/2 -translate-y-1/2 z-10 p-1 text-dark-outline hover:text-dark-on-surface"
              >
                <span className="material-symbols-outlined text-title-md">close</span>
              </motion.button>
            )}
          </AnimatePresence>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 z-10 px-2.5 py-0.5 rounded bg-dark-surface-container-high/80 border border-dark-outline-variant/40 text-dark-on-surface-variant font-mono text-mono-sm"
          >
            Ctrl + K
          </button>
        </div>

        <div className="flex items-center gap-gutter-sm">
          <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-dark-surface-container/70 border border-white/15 font-label text-label-md text-dark-on-surface-variant">
            <span className={`h-1.5 w-1.5 rounded-full ${searching ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`} />
            {searching ? 'Searching...' : `${libraryTotal.toLocaleString()} local tracks`}
          </span>
          <WindowHeaderControls showNotifications={false} />
        </div>
      </FixedPageHeader>

      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div
          role="tablist"
          aria-label="Search categories"
          className="inline-flex items-center gap-1.5 p-1.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container-low border border-black/10 dark:border-dark-outline-variant/40"
        >
          {SEARCH_TABS.map((tab) => {
            const active = activeTab === tab;
            return (
              <motion.button
                key={tab}
                role="tab"
                aria-selected={active}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => setActiveTab(tab)}
                className={`relative px-gutter-md py-1.5 rounded font-label text-label-md transition-colors ${
                  active
                    ? 'text-dark-on-primary-container'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="searchTabPill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded bg-dark-primary-container"
                  />
                )}
                <span className="relative z-10">{tab}</span>
              </motion.button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-dark-surface-container/70 border border-white/15 font-label text-label-md text-dark-on-surface-variant">
            <span className="material-symbols-outlined text-title-md text-dark-primary">auto_awesome</span>
            Ranked for you
          </span>
        </div>
      </div>

      <AnimatePresence>
        {(harvestLive || harvestJob?.status === 'completed') && (
          <motion.section
            key="harvest-progress"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="rounded-xl liquid-glass border border-dark-primary/35 p-4 flex flex-col gap-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`material-symbols-outlined text-title-md text-dark-primary ${harvestLive ? 'animate-spin' : ''}`}>
                  {harvestLive ? 'progress_activity' : 'verified'}
                </span>
                <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {harvestLive
                    ? `Aggressively indexing ${harvestJob?.artistName || 'artist discography'}`
                    : `Discography ready • ${harvestJob?.artistName || 'artist'}`}
                </p>
              </div>
              <div className="flex items-center gap-3 font-mono text-mono-sm text-dark-on-surface-variant tabular-nums">
                <span>{harvestJob?.newTracks ?? 0} new</span>
                <span>•</span>
                <span>{harvestJob?.existingTracks ?? 0} known</span>
                {harvestJob?.albumsTotal ? (
                  <>
                    <span>•</span>
                    <span>
                      {harvestJob.albumsDone}/{harvestJob.albumsTotal} releases
                    </span>
                  </>
                ) : null}
              </div>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <motion.div
                animate={{ width: `${harvestLive ? Math.max(8, harvestPercent) : 100}%` }}
                transition={{ duration: 0.4 }}
                className="h-full rounded-full bg-gradient-to-r from-dark-primary-container to-lavender-glow"
              />
            </div>
            <p className="font-body text-label-md text-dark-on-surface-variant">
              {harvestLive
                ? `${harvestJob?.stage === 'songs' ? 'Scanning popular songs' : harvestJob?.stage === 'videos' ? 'Checking music videos' : `Reading ${harvestJob?.currentAlbum || 'the discography'}`} — every release is fetched, and tracks already in your library are skipped.`
                : 'All tracks by this artist are now in the local library and available to the recommendation model.'}
            </p>
          </motion.section>
        )}
      </AnimatePresence>

      {searchError && (
        <p className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-[12px] text-amber-100/85">
          {searchError}
        </p>
      )}

      <AnimatePresence mode="wait">
        {(activeTab === 'All' ||
          activeTab === 'Songs' ||
          activeTab === 'Artists' ||
          activeTab === 'Playlists') && (
          <motion.div
            key={`search-top-${activeTab}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22 }}
            className="grid grid-cols-12 gap-gutter-lg items-start"
          >
            {(activeTab === 'All' || activeTab === 'Songs') && (
              <section className={`${activeTab === 'Songs' ? 'col-span-12' : 'col-span-12 lg:col-span-8'} flex flex-col gap-gutter-sm`}>
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {query ? 'Matching Tracks' : 'In Your Library'} ({visibleTracks.length})
                </h2>
                <div className="rounded-xl liquid-glass border border-white/15 divide-y divide-white/10 overflow-hidden">
                  {visibleTracks.length === 0 ? (
                    <div className="p-gutter-xl text-center flex flex-col items-center gap-2">
                      <span className="material-symbols-outlined text-headline-lg text-dark-outline">
                        {searching ? 'hourglass_top' : 'search_off'}
                      </span>
                      <p className="font-title text-title-md text-dark-on-surface">
                        {searching
                          ? 'Searching…'
                          : query
                            ? 'No matching tracks found'
                            : 'Your library is empty'}
                      </p>
                      <p className="font-body text-label-md text-dark-on-surface-variant max-w-sm">
                        {query
                          ? 'Try the artist name on its own to trigger a full discography harvest.'
                          : 'Search for a song or artist to import music metadata.'}
                      </p>
                      {!query && (
                        <button
                          type="button"
                          onClick={() => navigate('search')}
                          className="mt-1 px-4 py-1.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md"
                        >
                          Start searching
                        </button>
                      )}
                    </div>
                  ) : (
                    visibleTracks.map((tr) => {
                      const isFav = favoriteIds.includes(tr.id);
                      return (
                        <motion.div
                          key={tr.id}
                          layout
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, x: -16 }}
                          transition={{ duration: 0.2 }}
                          className="flex items-center justify-between px-5 py-3.5 gap-4 hover:bg-white/5 transition-colors"
                        >
                          <div className="flex items-center gap-gutter-md min-w-0 flex-1 text-left">
                            <LiquidImage
                              src={tr.cover}
                              alt={tr.title}
                              wrapperClassName="w-11 h-11 rounded shrink-0"
                              className="w-full h-full object-cover"
                            />
                            <div className="flex flex-col min-w-0">
                              <button
                                type="button"
                                onClick={() => playTrackEntity(tr)}
                                className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate text-left hover:text-dark-primary"
                              >
                                {tr.title}
                              </button>
                              <button
                                type="button"
                                onClick={() => openArtist(tr.artistId || `name:${tr.artist}`, tr.artist)}
                                className="font-body text-label-md text-dark-on-surface-variant truncate text-left hover:text-dark-primary"
                              >
                                {tr.artist}
                              </button>
                              <span className="font-body text-label-sm text-dark-on-surface-variant/70 truncate">
                                {tr.album ? `${tr.album}` : ''}
                                {tr.score ? ` • match ${Math.round(tr.score * 100)}%` : ''}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-gutter-md shrink-0">
                            <span className="font-mono text-mono-md text-dark-on-surface-variant tabular-nums">
                              {tr.durationLabel}
                            </span>
                            <motion.button
                              whileTap={{ scale: 0.85 }}
                              type="button"
                              aria-label="Favorite"
                              onClick={() => toggleFavorite(tr.id)}
                              className={`p-1 ${isFav ? 'text-dark-primary' : 'text-dark-outline hover:text-dark-primary'}`}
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
                              trackId={tr.id}
                              actions={[
                                {
                                  id: 'play-next',
                                  label: 'Play Next',
                                  icon: 'playlist_play',
                                  onClick: () => playNextTrack(tr.id),
                                },
                                {
                                  id: 'queue',
                                  label: 'Add to Up Next',
                                  icon: 'queue_music',
                                  onClick: () => addToQueue(tr.id),
                                },
                                {
                                  id: 'playlist',
                                  label: 'Add to Playlist',
                                  icon: 'playlist_add',
                                  onClick: () => setActiveModal({ type: 'add-track-to-playlist', trackId: tr.id }),
                                },
                                {
                                  id: 'details',
                                  label: 'Track Inspector',
                                  icon: 'info',
                                  onClick: () => setActiveModal({ type: 'track-details', trackId: tr.id }),
                                },
                                ]}
                            />
                          </div>
                        </motion.div>
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {activeTab === 'All' && (
              <aside className="col-span-12 lg:col-span-4 flex flex-col gap-gutter-md">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Artists
                </h2>
                {artistCards.length === 0 ? (
                  <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 text-center">
                    <span className="material-symbols-outlined text-headline-lg text-dark-outline">artist</span>
                    <p className="mt-2 font-body text-label-md text-dark-on-surface-variant">
                      Artist channels appear here after the first search.
                    </p>
                  </div>
                ) : (
                  artistCards.slice(0, 4).map((artist) => (
                    <motion.div
                      key={artist.id}
                      whileHover={{ y: -2 }}
                      className="p-gutter-md rounded-xl liquid-glass border border-white/15 flex items-center gap-gutter-md"
                    >
                      <LiquidImage
                        src={artist.cover}
                        alt={artist.name}
                        wrapperClassName="w-14 h-14 rounded-full border border-dark-primary/40 shrink-0"
                        className="w-full h-full object-cover"
                      />
                      <div className="flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => openArtist(artist.id, artist.name)}
                          className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate hover:text-dark-primary block text-left"
                        >
                          {artist.name}
                        </button>
                        <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                          {artist.listeners || `${artist.trackCount} tracks in library`}
                        </p>
                      </div>
                      <motion.button
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.94 }}
                        type="button"
                        onClick={() => openArtist(artist.id, artist.name)}
                        className="px-3 py-1.5 rounded bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
                      >
                        Open
                      </motion.button>
                    </motion.div>
                  ))
                )}
              </aside>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {(activeTab === 'All' || activeTab === 'Playlists') && (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-gutter-md"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Playlists
            </h2>
            <button
              type="button"
              onClick={() => navigate('playlists')}
              className="font-label text-label-md text-dark-primary hover:underline"
            >
              My playlists
            </button>
          </div>
          {playlistCards.length === 0 ? (
            <p className="rounded-xl liquid-glass border border-white/15 px-5 py-3 font-body text-label-md text-dark-on-surface-variant">
              Search a playlist, or import a public playlist link from My Playlists.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
              {playlistCards.map((playlist) => (
                <motion.button
                  key={`${playlist.local ? 'local' : 'ytm'}-${playlist.id}`}
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  disabled={!playlist.local && isImportingPlaylist}
                  onClick={() => openPlaylist(playlist)}
                  className="p-gutter-md rounded-xl liquid-glass border border-white/15 flex items-center gap-gutter-md text-left hover:border-dark-primary/50 transition-colors disabled:opacity-60"
                >
                  <LiquidImage
                    src={playlist.cover}
                    alt={playlist.name}
                    wrapperClassName="w-14 h-14 rounded shrink-0"
                    className="w-full h-full object-cover"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                      {playlist.name}
                    </p>
                    <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                      {playlist.local ? 'Your playlist' : `${playlist.author}`}
                      {playlist.trackCount ? ` • ${playlist.trackCount} tracks` : ''}
                    </p>
                  </div>
                  <span className="material-symbols-outlined text-title-md text-dark-primary shrink-0">
                    {playlist.local ? 'play_arrow' : 'download'}
                  </span>
                </motion.button>
              ))}
            </div>
          )}
        </motion.section>
      )}

      {(activeTab === 'All' || activeTab === 'Albums') && (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-gutter-md"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">Albums</h2>
            {artistCards[0] && (
              <button
                type="button"
                onClick={() => openArtist(artistCards[0].id, artistCards[0].name)}
                className="font-label text-label-md text-dark-primary hover:underline"
              >
                See artist
              </button>
            )}
          </div>
          {albumCards.length === 0 ? (
            <p className="rounded-xl liquid-glass border border-white/15 px-5 py-3 font-body text-label-md text-dark-on-surface-variant">
              Album metadata appears as tracks are added to your library.
            </p>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-lg items-stretch">
              {albumCards.slice(0, 8).map((album, idx) => (
                <motion.button
                  key={album.id}
                  layout
                  initial={{ opacity: 0, y: 10, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.22, delay: idx * 0.03 }}
                  whileHover={appearance.coverHoverLift ? { y: -5 } : undefined}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={() => openAlbum(album)}
                  className="group p-4 rounded-xl liquid-glass border border-white/15 hover:border-dark-primary/50 flex flex-col gap-3 text-left transition-colors"
                >
                  <LiquidImage
                    src={album.cover}
                    alt={album.title}
                    wrapperClassName="aspect-square rounded w-full"
                    className="w-full h-full object-cover transition-transform duration-shared-element"
                  />
                  <div className="px-1 pb-1">
                    <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                      {album.title}
                    </h3>
                    <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                      {album.artist}
                      {album.year ? ` • ${album.year}` : ''}
                      {album.trackCount ? ` • ${album.trackCount} tracks` : ''}
                    </p>
                  </div>
                </motion.button>
              ))}
            </div>
          )}
        </motion.section>
      )}

      {activeTab === 'Artists' && (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md"
        >
          {artistCards.map((artist) => (
            <motion.button
              key={artist.id}
              whileHover={{ y: -3, scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              onClick={() => openArtist(artist.id, artist.name)}
              className="p-4 rounded-xl liquid-glass border border-white/10 hover:border-dark-primary/50 flex items-center gap-4 text-left transition-colors"
            >
              <LiquidImage
                src={artist.cover}
                alt={artist.name}
                wrapperClassName="w-12 h-12 rounded-full border border-dark-primary/40 shrink-0"
                className="w-full h-full object-cover"
              />
              <div className="min-w-0">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {artist.name}
                </h3>
                <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                  {artist.listeners || `${artist.trackCount} local tracks`}
                </p>
              </div>
            </motion.button>
          ))}
        </motion.section>
      )}

    </main>
  );
};
