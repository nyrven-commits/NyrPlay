import React, { useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';
import { searchMusic } from '../lib/searchService';
import { PlaylistCoverArtwork } from './PlaylistCoverArtwork';
import { LiquidImage, ShimmerRow } from './Shimmer';
import { CATEGORY_FILTER_OPTIONS } from './SpotifySearchBar';
import type { Track, ArtistSummary, AlbumSummary, SearchResponse } from '../types/nyrplay';

const SEARCH_TABS = ['All', 'Songs', 'Artists', 'Albums', 'Playlists'] as const;

interface SkeletonTrack {
  id: string;
}

export const GlobalSearchPopup: React.FC = () => {
  const {
    activeView,
    globalSearchQuery,
    setGlobalSearchQuery,
    searchCategory,
    setSearchCategory,
    navigate,
    setActiveModal,
    setCommandPaletteOpen,
    registerCatalogTracks,
    playTrackEntity,
    playPlaylist,
    addToQueue,
    playNextTrack,
    pushToast,
    appearance,
  } = useNyrPlay();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<(typeof SEARCH_TABS)[number]>('All');
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const sequenceRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const query = globalSearchQuery.trim();

  // Listen for global search open event
  useEffect(() => {
    const handleOpenSearch = () => {
      setIsOpen(true);
    };
    window.addEventListener('nyrplay:global-search-open', handleOpenSearch);
    return () => window.removeEventListener('nyrplay:global-search-open', handleOpenSearch);
  }, []);

  // Automatically close and clear popup state when navigating to another page
  useEffect(() => {
    abortRef.current?.abort();
    setIsOpen(false);
    setSearching(false);
    setResults(null);
    setSearchError('');
    setSelectedIndex(0);
  }, [activeView]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        setIsOpen(false);
        setGlobalSearchQuery('');
        setResults(null);
        setSearchError('');
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const maxItems = activeTab === 'Songs' ? (results?.tracks?.length ?? 0) :
          activeTab === 'Artists' ? (results?.artists?.length ?? 0) :
          activeTab === 'Albums' ? (results?.albums?.length ?? 0) :
          activeTab === 'Playlists' ? (results?.playlists?.length ?? 0) : 0;
        setSelectedIndex(prev => Math.min(prev + 1, maxItems - 1));
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSelection();
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const tabs = SEARCH_TABS;
        const currentIndex = tabs.indexOf(activeTab);
        const nextIndex = (currentIndex + 1) % tabs.length;
        setActiveTab(tabs[nextIndex]);
        setSelectedIndex(0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, activeTab, results, setGlobalSearchQuery]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Close on outside click is handled by the backdrop
  const handleBackdropClick = () => {
    setIsOpen(false);
    setGlobalSearchQuery('');
    setResults(null);
    setSearchError('');
  };

  const runSearch = useCallback(
    async (value: string, category = searchCategory) => {
      const seq = ++sequenceRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSearching(true);
      setSearchError('');
      try {
        const response = await searchMusic(value, {
          limit: 40,
          expand: false,
          category,
          signal: controller.signal,
        });
        if (seq !== sequenceRef.current) return;
        setResults(response);
        registerCatalogTracks(response.tracks);
      } catch (error) {
        if (seq !== sequenceRef.current) return;
        if ((error as { code?: string })?.code === 'aborted') return;
        setSearchError(error instanceof Error ? error.message : 'Pencarian gagal dijalankan.');
      } finally {
        if (seq === sequenceRef.current) setSearching(false);
      }
    },
    [registerCatalogTracks, searchCategory]
  );

  // Debounced live search: immediately clear stale results and show shimmer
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
    setSelectedIndex(0);
    const timer = window.setTimeout(() => {
      runSearch(query, searchCategory).catch(() => {});
    }, 320);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, searchCategory, runSearch]);

  const handleSelection = () => {
    if (activeTab === 'Songs' && results?.tracks?.[selectedIndex]) {
      const track = results.tracks[selectedIndex];
      playTrackEntity(track);
      setIsOpen(false);
      setGlobalSearchQuery('');
    } else if (activeTab === 'Artists' && results?.artists?.[selectedIndex]) {
      const artist = results.artists[selectedIndex];
      navigate('artist', { artistId: artist.id });
      setIsOpen(false);
      setGlobalSearchQuery('');
    } else if (activeTab === 'Albums' && results?.albums?.[selectedIndex]) {
      const album = results.albums[selectedIndex];
      if (album.artistId) {
        navigate('artist', { artistId: album.artistId });
      } else {
        navigate('search');
        setGlobalSearchQuery(album.artist);
      }
      setIsOpen(false);
      setGlobalSearchQuery('');
    } else if (activeTab === 'Playlists' && results?.playlists?.[selectedIndex]) {
      const playlist = results.playlists[selectedIndex];
      playPlaylist(playlist.id);
      setIsOpen(false);
      setGlobalSearchQuery('');
    }
  };

  const handleTrackAction = (track: Track, action: 'play' | 'queue' | 'next') => {
    switch (action) {
      case 'play':
        playTrackEntity(track);
        break;
      case 'queue':
        addToQueue(track.id);
        pushToast('Added to Queue', track.title, 'info');
        break;
      case 'next':
        playNextTrack(track.id);
        break;
    }
    setIsOpen(false);
    setGlobalSearchQuery('');
  };

  if (!isOpen) return null;

  const activeResults = activeTab === 'Songs' ? results?.tracks ?? [] :
    activeTab === 'Artists' ? results?.artists ?? [] :
    activeTab === 'Albums' ? results?.albums ?? [] :
    activeTab === 'Playlists' ? results?.playlists ?? [] : [];

  const skeletonItems = Array.from({ length: 6 }, (_, i) => ({ id: `skeleton-${i}` }));

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4"
        onClick={() => { setIsOpen(false); setGlobalSearchQuery(''); setResults(null); }}
        role="dialog"
        aria-modal="true"
        aria-label="Global Search"
      >
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          onClick={handleBackdropClick}
        />

        {/* Search Panel */}
        <motion.div
          initial={{ opacity: 0, y: -20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -20, scale: 0.98 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="w-full max-w-3xl rounded-2xl liquid-glass border border-white/15 overflow-hidden shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Search Input */}
          <div className="p-4 border-b border-white/10">
            <div className="relative">
              <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 z-10 text-dark-primary text-title-lg pointer-events-none">
                search
              </span>
              <input
                ref={inputRef}
                type="search"
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="Search songs, artists, albums, playlists…"
                className="w-full pl-12 pr-12 py-3 rounded-xl bg-light-surface-container/80 dark:bg-dark-surface-container/60 backdrop-blur-xl border border-black/10 dark:border-white/15 text-body-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:ring-2 focus:ring-dark-primary/30 focus:outline-none"
                autoComplete="off"
                spellCheck={false}
              />
              {globalSearchQuery && (
                <button
                  type="button"
                  onClick={() => setGlobalSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                  aria-label="Clear search"
                >
                  <span className="material-symbols-outlined text-title-md">close</span>
                </button>
              )}
            </div>
          </div>

          {/* Tabs + Category Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 border-b border-white/10">
            <div className="flex overflow-x-auto">
              {SEARCH_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => { setActiveTab(tab); setSelectedIndex(0); }}
                  className={`px-3.5 py-2.5 font-label text-label-md whitespace-nowrap transition-colors relative flex items-center gap-1.5 ${
                    activeTab === tab
                      ? 'text-dark-primary'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                  }`}
                >
                  {tab === 'All' && <span className="material-symbols-outlined text-title-sm">apps</span>}
                  {tab === 'Songs' && <span className="material-symbols-outlined text-title-sm">music_note</span>}
                  {tab === 'Artists' && <span className="material-symbols-outlined text-title-sm">person</span>}
                  {tab === 'Albums' && <span className="material-symbols-outlined text-title-sm">album</span>}
                  {tab === 'Playlists' && <span className="material-symbols-outlined text-title-sm">queue_music</span>}
                  {tab}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 py-1.5 overflow-x-auto no-scrollbar">
              {CATEGORY_FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSearchCategory(opt.id)}
                  className={`px-2.5 py-1 rounded-full font-label text-label-sm whitespace-nowrap transition-colors ${
                    searchCategory === opt.id
                      ? 'bg-dark-primary-container text-dark-on-primary-container'
                      : 'bg-white/5 text-dark-on-surface-variant hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Results */}
          <div className="max-h-[60vh] overflow-y-auto p-4">
            {searching && query && (
              <div className="flex flex-col divide-y divide-white/10" role="status" aria-label="Mencari musik">
                {skeletonItems.map((item) => (
                  <ShimmerRow key={item.id} className="py-2.5" />
                ))}
              </div>
            )}

            {!searching && searchError && (
              <div className="p-8 text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span className="material-symbols-outlined text-4xl mb-2 block text-dark-error">error_outline</span>
                <p className="font-body text-body-md">{searchError}</p>
              </div>
            )}

            {!searching && !searchError && query && activeResults.length === 0 && (
              <div className="p-8 text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span className="material-symbols-outlined text-4xl mb-2 block">search_off</span>
                <p className="font-body text-body-md">No results found for "{query}"</p>
                <p className="font-body text-label-md mt-1">Try a different search term</p>
              </div>
            )}

            {!searching && !searchError && activeResults.length > 0 && (
              <div className="flex flex-col gap-2" role="listbox" aria-label={`${activeTab} results`}>
                {activeResults.map((item, index) => {
                  const isSelected = index === selectedIndex;

                  if (activeTab === 'Songs' || activeTab === 'All') {
                    const track = item as Track;
                    return (
                      <motion.button
                        key={track.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => handleTrackAction(track, 'play')}
                        onMouseEnter={() => setSelectedIndex(index)}
                        whileTap={{ scale: 0.99 }}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-xl text-left transition-colors ${
                          isSelected
                            ? 'bg-dark-primary-container/30 text-dark-on-primary-container'
                            : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <LiquidImage
                          src={track.cover}
                          alt={track.title}
                          wrapperClassName="w-12 h-12 rounded-lg shrink-0 object-cover"
                          className="w-full h-full object-cover"
                        />
                        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                          <p className="font-title text-body-md truncate">{track.title}</p>
                          <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">{track.artist}</p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {track.album && (
                              <span className="px-2 py-0.5 rounded-full bg-dark-primary-container/20 border border-dark-primary/30 font-mono text-mono-xs text-light-primary dark:text-dark-primary truncate max-w-[120px]">
                                {track.album}
                              </span>
                            )}
                            <span className="font-mono text-mono-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {track.durationLabel}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleTrackAction(track, 'queue'); }}
                            className="p-1.5 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                            aria-label="Add to queue"
                          >
                            <span className="material-symbols-outlined text-title-md">playlist_add</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleTrackAction(track, 'next'); }}
                            className="p-1.5 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                            aria-label="Play next"
                          >
                            <span className="material-symbols-outlined text-title-md">play_circle</span>
                          </button>
                        </div>
                      </motion.button>
                    );
                  }

                  if (activeTab === 'Artists') {
                    const artist = item as ArtistSummary;
                    return (
                      <motion.button
                        key={artist.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => { navigate('artist', { artistId: artist.id }); setIsOpen(false); setGlobalSearchQuery(''); }}
                        onMouseEnter={() => setSelectedIndex(index)}
                        whileTap={{ scale: 0.99 }}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-xl text-left transition-colors ${
                          isSelected
                            ? 'bg-dark-primary-container/30 text-dark-on-primary-container'
                            : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <LiquidImage
                          src={artist.cover}
                          alt={artist.name}
                          wrapperClassName="w-12 h-12 rounded-lg shrink-0 object-cover"
                          className="w-full h-full object-cover"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-title text-body-md truncate">{artist.name}</p>
                          <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                            {artist.trackCount ? `${artist.trackCount} tracks` : 'Artist'}
                          </p>
                        </div>
                        <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">chevron_right</span>
                      </motion.button>
                    );
                  }

                  if (activeTab === 'Albums') {
                    const album = item as AlbumSummary;
                    const handleAlbumClick = () => {
                      if (album.artistId) {
                        navigate('artist', { artistId: album.artistId });
                      } else {
                        navigate('search');
                        setGlobalSearchQuery(album.artist);
                      }
                      setIsOpen(false);
                      setGlobalSearchQuery('');
                    };
                    return (
                      <motion.button
                        key={album.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={handleAlbumClick}
                        onMouseEnter={() => setSelectedIndex(index)}
                        whileTap={{ scale: 0.99 }}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-xl text-left transition-colors ${
                          isSelected
                            ? 'bg-dark-primary-container/30 text-dark-on-primary-container'
                            : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <LiquidImage
                          src={album.cover}
                          alt={album.title}
                          wrapperClassName="w-12 h-12 rounded-lg shrink-0 object-cover"
                          className="w-full h-full object-cover"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-title text-body-md truncate">{album.title}</p>
                          <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">{album.artist}</p>
                          <p className="font-mono text-mono-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {album.year} • {album.trackCount} tracks
                          </p>
                        </div>
                        <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">chevron_right</span>
                      </motion.button>
                    );
                  }

                  if (activeTab === 'Playlists') {
                    const playlist = item as { id: string; name: string; author: string; cover: string; trackCount: number };
                    return (
                      <motion.button
                        key={playlist.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => { playPlaylist(playlist.id); setIsOpen(false); setGlobalSearchQuery(''); }}
                        onMouseEnter={() => setSelectedIndex(index)}
                        whileTap={{ scale: 0.99 }}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-xl text-left transition-colors ${
                          isSelected
                            ? 'bg-dark-primary-container/30 text-dark-on-primary-container'
                            : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <PlaylistCoverArtwork
                          playlistId={playlist.id}
                          cover={playlist.cover}
                          alt={playlist.name}
                          wrapperClassName="w-12 h-12 rounded-lg shrink-0 overflow-hidden"
                          className="w-full h-full object-cover"
                          iconSize="text-title-lg"
                          compact
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-title text-body-md truncate">{playlist.name}</p>
                          <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">{playlist.author}</p>
                          <p className="font-mono text-mono-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {playlist.trackCount} tracks
                          </p>
                        </div>
                        <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">chevron_right</span>
                      </motion.button>
                    );
                  }

                  return null;
                })}
              </div>
            )}

            {!query && !searching && (
              <div className="p-8 text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span className="material-symbols-outlined text-4xl mb-2 block text-dark-primary">music_note</span>
                <p className="font-title text-body-lg">Search Your Music</p>
                <p className="font-body text-body-md mt-1">Type to find songs, artists, albums, and playlists</p>
                <div className="flex flex-wrap gap-2 justify-center mt-4">
                  {['Trending', 'New Releases', 'Top Charts', 'Mood: Chill', 'Mood: Energy', 'Genre: Electronic'].map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setGlobalSearchQuery(suggestion)}
                      className="px-3 py-1.5 rounded-full liquid-glass border border-white/15 font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary transition-colors"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-3 border-t border-white/10 flex items-center justify-between">
            <span className="font-mono text-mono-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {query ? `${results?.tracks?.length ?? 0} tracks • ${results?.artists?.length ?? 0} artists • ${results?.albums?.length ?? 0} albums` : 'Press ⌘K to focus search'}
            </span>
            <kbd className="px-2 py-1 rounded bg-black/10 dark:bg-white/10 font-mono text-mono-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Esc to close
            </kbd>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

// Hook to open global search from anywhere
export function useGlobalSearch() {
  const { setGlobalSearchQuery, setCommandPaletteOpen } = useNyrPlay();
  const [isOpen, setIsOpen] = useState(false);

  const openSearch = useCallback((initialQuery = '') => {
    setGlobalSearchQuery(initialQuery);
    setIsOpen(true);
    setCommandPaletteOpen(false);
  }, [setGlobalSearchQuery, setCommandPaletteOpen]);

  const closeSearch = useCallback(() => {
    setIsOpen(false);
    setGlobalSearchQuery('');
  }, [setGlobalSearchQuery]);

  return { isOpen, setIsOpen, openSearch, closeSearch };
}