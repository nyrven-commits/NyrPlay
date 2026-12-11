import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { PlaylistCoverArtwork } from '../components/PlaylistCoverArtwork';
import { LiquidImage, ShimmerCard, ShimmerRow } from '../components/Shimmer';
import { CATEGORY_FILTER_OPTIONS, SpotifySearchBar } from '../components/SpotifySearchBar';
import { TrackDropdown } from '../components/TrackDropdown';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { ApiError } from '../lib/api';
import { searchMusic } from '../lib/searchService';
import type {
  ArtistSummary,
  MusicCategory,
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
    globalSearchQuery,
    setGlobalSearchQuery,
    searchCategory,
    setSearchCategory,
    playTrackEntity,
    playPlaylist,
    toggleFavorite,
    addToQueue,
    playNextTrack,
    importPlaylistFromUrl,
    isImportingPlaylist,
    navigate,
    setActiveModal,
    appearance,
    registerCatalogTracks,
    pushToast,
  } = useNyrPlay();

  const [activeTab, setActiveTab] = useState<(typeof SEARCH_TABS)[number]>('All');
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const sequenceRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const query = globalSearchQuery.trim();

  const runSearch = useCallback(
    async (value: string, category: 'all' | MusicCategory) => {
      const seq = ++sequenceRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setSearching(true);
      setSearchError('');
      try {
        const response = await searchMusic(value, {
          limit: 40,
          expand: true,
          category,
          signal: controller.signal,
        });
        if (seq !== sequenceRef.current) return;
        setResults(response);
        registerCatalogTracks(response.tracks);
      } catch (error) {
        if (seq !== sequenceRef.current) return;
        if (error instanceof ApiError && error.code === 'aborted') return;
        setSearchError(
          error instanceof ApiError ? error.message : 'Pencarian musik gagal dijalankan.'
        );
      } finally {
        if (seq === sequenceRef.current) setSearching(false);
      }
    },
    [registerCatalogTracks]
  );

  // Debounced live search: clear stale results immediately so shimmer shows cleanly while fetching.
  useEffect(() => {
    if (!query) {
      abortRef.current?.abort();
      setResults(null);
      setSearchError('');
      setSearching(false);
      return;
    }
    abortRef.current?.abort();
    setResults(null);
    setSearchError('');
    setSearching(true);

    const timer = window.setTimeout(() => {
      runSearch(query, searchCategory).catch(() => {});
    }, 380);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, searchCategory, runSearch]);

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
    if (query) {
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
      return [...map.values()].slice(0, 8);
    }
    return localArtists.slice(0, 8);
  }, [query, results, localArtists]);

  const albumCards = useMemo<AlbumCard[]>(() => {
    const source = query && results ? results.albums : query ? [] : localAlbums;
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
    if (!query) {
      playlists.forEach((playlist) => {
        map.set(`local:${playlist.id}`, {
          id: playlist.id,
          name: playlist.name,
          author: playlist.description || 'Playlist kamu',
          cover: playlist.cover,
          trackCount: playlist.trackIds.length,
          local: true,
        });
      });
    }
    return [...map.values()].slice(0, 6);
  }, [query, results, playlists]);

  const libraryIdSet = useMemo(() => new Set(tracks.map((tr) => tr.id)), [tracks]);

  const localLibraryMatches = useMemo<Track[]>(() => {
    if (!query) return [];
    const normalizeLookup = (val?: string) => (val || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const qLower = normalizeLookup(query);
    const qTokens = qLower.split(' ').filter(Boolean);
    if (qTokens.length === 0) return [];

    const scored: { score: number; track: Track }[] = [];
    for (const tr of tracks) {
      if (
        searchCategory !== 'all' &&
        tr.category !== searchCategory &&
        (!Array.isArray(tr.categories) || !tr.categories.includes(searchCategory))
      ) {
        continue;
      }
      const titleNorm = normalizeLookup(tr.title);
      const artistNorm = normalizeLookup(tr.artist);
      const albumNorm = normalizeLookup(tr.album);
      const haystack = `${titleNorm} ${artistNorm} ${albumNorm}`;
      const phraseHit =
        titleNorm.includes(qLower) || artistNorm.includes(qLower) || albumNorm.includes(qLower);
      const tokensHit = qTokens.every((tok) => haystack.includes(tok));
      if (!phraseHit && !tokensHit) continue;

      let score = 0;
      if (titleNorm === qLower) score += 120;
      else if (titleNorm.startsWith(qLower)) score += 90;
      else if (titleNorm.includes(qLower)) score += 65;
      if (artistNorm === qLower) score += 80;
      else if (artistNorm.startsWith(qLower)) score += 55;
      else if (artistNorm.includes(qLower)) score += 40;
      if (tokensHit) score += 20;
      score += Math.min(10, (tr.plays || 0) * 0.5);
      scored.push({ score, track: tr });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((entry) => entry.track);
  }, [query, tracks, searchCategory]);

  const resultTracks = useMemo<Track[]>(() => {
    if (query) {
      const merged: Track[] = [];
      const seenIds = new Set<string>();
      const seenKeys = new Set<string>();
      const dedupeKey = (tr: Track) =>
        `${(tr.title || '').trim().toLowerCase()}|${(tr.artist || '').split(',')[0].trim().toLowerCase()}`;

      for (const tr of localLibraryMatches) {
        const key = dedupeKey(tr);
        if (seenIds.has(tr.id) || seenKeys.has(key)) continue;
        seenIds.add(tr.id);
        seenKeys.add(key);
        merged.push(tr);
      }
      for (const tr of results?.tracks ?? []) {
        const key = dedupeKey(tr);
        if (seenIds.has(tr.id) || seenKeys.has(key)) continue;
        seenIds.add(tr.id);
        seenKeys.add(key);
        merged.push(tr);
      }
      return merged;
    }
    const base =
      searchCategory === 'all'
        ? tracks
        : tracks.filter(
            (t) =>
              t.category === searchCategory ||
              (Array.isArray(t.categories) && t.categories.includes(searchCategory))
          );
    return base.slice(0, 40);
  }, [query, results, localLibraryMatches, tracks, searchCategory]);

  const visibleTracks = useMemo(() => resultTracks.slice(0, 60), [resultTracks]);

  const openArtist = (artistId: string, artistName?: string) => {
    if (!artistId || artistId.startsWith('name:')) {
      setGlobalSearchQuery(artistName || '');
      pushToast('Detail artis belum tersedia', 'Cari nama artis untuk melihat daftar lagunya.', 'info');
      return;
    }
    navigate('artist', { artistId });
  };

  const openAlbum = (album: AlbumCard) => {
    if (album.artistId) {
      openArtist(album.artistId, album.artist);
      return;
    }
    pushToast('Album', `${album.title} • ${album.trackCount} lagu`, 'info');
  };

  const openPlaylist = (playlist: PlaylistCard) => {
    if (playlist.local) {
      playPlaylist(playlist.id);
      return;
    }
    importPlaylistFromUrl(`https://music.youtube.com/playlist?list=${playlist.id}`, 'ytm');
  };

  const showShimmer = searching && Boolean(query);

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[6.25rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex items-center justify-between gap-gutter-lg">
        <SpotifySearchBar
          autoFocus
          placeholder="Bosen? Cari Lagu Disini..."
          onSubmitSearch={(next) => {
            if (next.trim()) {
              runSearch(next.trim(), searchCategory).catch(() => {});
            }
          }}
        />
        <WindowHeaderControls showNotifications={false} />
      </FixedPageHeader>

      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div
          role="tablist"
          aria-label="Jenis hasil pencarian"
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

        {/* Category Filter Bar */}
        <div
          role="group"
          aria-label="Filter kategori musik"
          className="inline-flex flex-wrap items-center gap-1.5 p-1 rounded-full liquid-glass border border-black/10 dark:border-white/15"
        >
          {CATEGORY_FILTER_OPTIONS.map((opt) => {
            const active = searchCategory === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSearchCategory(opt.id)}
                className={`px-3 py-1 rounded-full font-label text-label-sm transition-colors ${
                  active
                    ? 'bg-dark-primary-container text-dark-on-primary-container'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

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
              <section
                className={`${
                  activeTab === 'Songs' ? 'col-span-12' : 'col-span-12 lg:col-span-8'
                } flex flex-col gap-gutter-sm`}
              >
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {query ? 'Hasil Lagu' : 'Pernah Didengar'}
                  {!showShimmer ? ` (${visibleTracks.length})` : ''}
                </h2>
                <div className="rounded-xl liquid-glass border border-white/15 divide-y divide-white/10 overflow-hidden">
                  {showShimmer && visibleTracks.length === 0 ? (
                    <div className="divide-y divide-white/10" role="status" aria-label="Mencari musik">
                      {Array.from({ length: 6 }, (_, index) => (
                        <ShimmerRow key={`search-shimmer-row-${index}`} />
                      ))}
                    </div>
                  ) : visibleTracks.length === 0 ? (
                    <div className="p-gutter-xl text-center flex flex-col items-center gap-2">
                      <span className="material-symbols-outlined text-headline-lg text-dark-outline">
                        search_off
                      </span>
                      <p className="font-title text-title-md text-dark-on-surface">
                        {query
                          ? 'Tidak ada lagu terverifikasi yang cocok'
                          : 'Belum ada lagu yang pernah diputar'}
                      </p>
                      <p className="font-body text-label-md text-dark-on-surface-variant max-w-sm">
                        {query
                          ? 'Gunakan filter Semua atau cari judul resmi beserta nama penyanyinya.'
                          : 'Cari lagu official atau viral favoritmu, lalu putar agar tersimpan offline.'}
                      </p>
                    </div>
                  ) : (
                    <>
                      {visibleTracks.map((tr) => {
                        const isFav = favoriteIds.includes(tr.id);
                        const inLibrary = Boolean(query && libraryIdSet.has(tr.id));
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
                                <div className="flex items-center gap-2 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => playTrackEntity(tr)}
                                    className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate text-left hover:text-dark-primary"
                                  >
                                    {tr.title}
                                  </button>
                                  {inLibrary && (
                                    <span className="px-2 py-0.5 rounded bg-dark-primary-container/25 border border-dark-primary/30 font-mono text-[10px] text-dark-primary shrink-0">
                                      Di Library
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openArtist(tr.artistId || `name:${tr.artist}`, tr.artist)
                                  }
                                  className="font-body text-label-md text-dark-on-surface-variant truncate text-left hover:text-dark-primary"
                                >
                                  {tr.artist}
                                </button>
                                <span className="font-body text-label-sm text-dark-on-surface-variant/75 truncate">
                                  {[tr.album, tr.category].filter(Boolean).join(' • ')}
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
                                className={`p-1 ${
                                  isFav
                                    ? 'text-dark-primary'
                                    : 'text-dark-outline hover:text-dark-primary'
                                }`}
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
                                    onClick: () =>
                                      setActiveModal({
                                        type: 'add-track-to-playlist',
                                        trackId: tr.id,
                                      }),
                                  },
                                  {
                                    id: 'details',
                                    label: 'Track Inspector',
                                    icon: 'info',
                                    onClick: () =>
                                      setActiveModal({ type: 'track-details', trackId: tr.id }),
                                  },
                                ]}
                              />
                            </div>
                          </motion.div>
                        );
                      })}
                      {showShimmer && (
                        <div className="divide-y divide-white/10" role="status" aria-label="Memuat hasil online">
                          <ShimmerRow />
                          <ShimmerRow />
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>
            )}

            {activeTab === 'All' && (
              <aside className="col-span-12 lg:col-span-4 flex flex-col gap-gutter-md">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Artists
                </h2>
                {showShimmer ? (
                  <div className="flex flex-col gap-gutter-md">
                    {Array.from({ length: 3 }, (_, index) => (
                      <div
                        key={`artist-shimmer-${index}`}
                        className="p-gutter-md rounded-xl liquid-glass border border-white/15 flex items-center gap-gutter-md"
                      >
                        <div className="w-14 h-14 rounded-full image-skeleton shrink-0" />
                        <div className="flex-1 flex flex-col gap-2">
                          <div className="h-3.5 w-3/4 rounded-full shimmer-surface" />
                          <div className="h-2.5 w-1/2 rounded-full shimmer-surface" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : artistCards.length === 0 ? (
                  <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 text-center">
                    <span className="material-symbols-outlined text-headline-lg text-dark-outline">
                      artist
                    </span>
                    <p className="mt-2 font-body text-label-md text-dark-on-surface-variant">
                      Profil artis yang teridentifikasi akan tampil di sini.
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
                          {artist.listeners ||
                            (artist.trackCount > 0
                              ? `${artist.trackCount} lagu di library`
                              : 'Artis terverifikasi')}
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
          {showShimmer ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
              {Array.from({ length: 3 }, (_, index) => (
                <div
                  key={`pl-shimmer-${index}`}
                  className="p-gutter-md rounded-xl liquid-glass border border-white/15 flex items-center gap-gutter-md"
                >
                  <div className="w-14 h-14 rounded image-skeleton shrink-0" />
                  <div className="flex-1 flex flex-col gap-2">
                    <div className="h-3.5 w-3/4 rounded-full shimmer-surface" />
                    <div className="h-2.5 w-1/2 rounded-full shimmer-surface" />
                  </div>
                </div>
              ))}
            </div>
          ) : playlistCards.length === 0 ? (
            <p className="rounded-xl liquid-glass border border-white/15 px-5 py-3 font-body text-label-md text-dark-on-surface-variant">
              Cari playlist musik atau impor tautan playlist publik dari My Playlists.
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
                  <PlaylistCoverArtwork
                    playlistId={playlist.local ? playlist.id : undefined}
                    cover={playlist.cover}
                    alt={playlist.name}
                    wrapperClassName="w-14 h-14 rounded shrink-0 overflow-hidden"
                    className="w-full h-full object-cover"
                    iconSize="text-title-lg"
                    compact
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                      {playlist.name}
                    </p>
                    <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                      {playlist.local ? 'Playlist kamu' : `${playlist.author}`}
                      {playlist.trackCount ? ` • ${playlist.trackCount} lagu` : ''}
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
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Albums
            </h2>
            {artistCards[0] && (
              <button
                type="button"
                onClick={() => openArtist(artistCards[0].id, artistCards[0].name)}
                className="font-label text-label-md text-dark-primary hover:underline"
              >
                Lihat artis
              </button>
            )}
          </div>
          {showShimmer ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-lg">
              {Array.from({ length: 4 }, (_, index) => (
                <ShimmerCard key={`album-shimmer-${index}`} />
              ))}
            </div>
          ) : albumCards.length === 0 ? (
            <p className="rounded-xl liquid-glass border border-white/15 px-5 py-3 font-body text-label-md text-dark-on-surface-variant">
              Album akan tampil saat pencarian selesai atau lagu diputar.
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
                      {album.trackCount ? ` • ${album.trackCount} lagu` : ''}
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
          {showShimmer
            ? Array.from({ length: 4 }, (_, index) => (
                <ShimmerCard key={`artist-grid-shimmer-${index}`} />
              ))
            : artistCards.map((artist) => (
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
                      {artist.listeners || `${artist.trackCount} lagu`}
                    </p>
                  </div>
                </motion.button>
              ))}
        </motion.section>
      )}
    </main>
  );
};
