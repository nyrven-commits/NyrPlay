import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';
import { api } from '../lib/api';
import { LiquidImage, ShimmerRow } from './Shimmer';
import type { MusicCategory, Track } from '../types/nyrplay';

export const CATEGORY_FILTER_OPTIONS: ReadonlyArray<{
  id: 'all' | MusicCategory;
  label: string;
}> = [
  { id: 'all', label: 'Semua' },
  { id: 'Official Musik', label: 'Official Musik' },
  { id: 'Musik Viral Indo', label: 'Musik Viral Indo' },
  { id: 'Musik Viral Barat', label: 'Musik Viral Barat' },
];

type DropdownEntry =
  | { kind: 'suggestion'; value: string }
  | { kind: 'track'; track: Track; inLibrary: boolean };

function normalizeLookup(value: string | undefined): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function trackDedupeKey(tr: Track): string {
  const title = normalizeLookup(tr.title);
  const artist = normalizeLookup(tr.artist.split(',')[0]);
  return `${title}|${artist}`;
}

interface SpotifySearchBarProps {
  placeholder?: string;
  onSubmitSearch?: (query: string) => void;
  className?: string;
  autoFocus?: boolean;
}

export const SpotifySearchBar: React.FC<SpotifySearchBarProps> = ({
  placeholder = 'Bosen? Cari Lagu Disini...',
  onSubmitSearch,
  className = 'flex-1 max-w-2xl',
  autoFocus = false,
}) => {
  const {
    activeView,
    tracks,
    globalSearchQuery,
    setGlobalSearchQuery,
    searchCategory,
    setSearchCategory,
    registerCatalogTracks,
    playTrackEntity,
    addToQueue,
    navigate,
    setCommandPaletteOpen,
  } = useNyrPlay();

  const [focused, setFocused] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [quickTracks, setQuickTracks] = useState<Track[]>([]);
  const [activeIdx, setActiveIdx] = useState(-1);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const trimmed = globalSearchQuery.trim();

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus();
    }
  }, [autoFocus]);

  // Always close search dropdown and cancel pending suggestions when switching pages
  useEffect(() => {
    abortRef.current?.abort();
    setFocused(false);
    setSuggesting(false);
    setSuggestions([]);
    setQuickTracks([]);
    setActiveIdx(-1);
    inputRef.current?.blur();
  }, [activeView]);

  // Close dropdown on outside click
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  // Debounced live suggest with immediate shimmer clearing stale results
  useEffect(() => {
    if (!focused || !trimmed) {
      abortRef.current?.abort();
      setSuggesting(false);
      setSuggestions([]);
      setQuickTracks([]);
      setActiveIdx(-1);
      return;
    }

    const seq = ++seqRef.current;
    abortRef.current?.abort();
    setSuggesting(true);
    setSuggestions([]);
    setQuickTracks([]);
    setActiveIdx(-1);

    const timer = window.setTimeout(() => {
      const controller = new AbortController();
      abortRef.current = controller;
      api
        .searchSuggest(trimmed, {
          category: searchCategory,
          limit: 4,
          signal: controller.signal,
        })
        .then((res) => {
          if (seq !== seqRef.current) return;
          setSuggestions((res.suggestions || []).slice(0, 4));
          const verified = res.tracks || [];
          setQuickTracks(verified);
          if (verified.length > 0) registerCatalogTracks(verified);
        })
        .catch(() => {
          if (seq !== seqRef.current) return;
          setSuggestions([]);
          setQuickTracks([]);
        })
        .finally(() => {
          if (seq === seqRef.current) setSuggesting(false);
        });
    }, 280);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [focused, trimmed, searchCategory, registerCatalogTracks]);

  const libraryIdSet = useMemo(() => new Set(tracks.map((tr) => tr.id)), [tracks]);

  const localLibraryMatches = useMemo<Track[]>(() => {
    if (!trimmed) return [];
    const qLower = normalizeLookup(trimmed);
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

      const exactPhrase =
        titleNorm.includes(qLower) || artistNorm.includes(qLower) || albumNorm.includes(qLower);
      const allTokens = qTokens.every((tok) => haystack.includes(tok));
      if (!exactPhrase && !allTokens) continue;

      let score = 0;
      if (titleNorm === qLower) score += 120;
      else if (titleNorm.startsWith(qLower)) score += 90;
      else if (titleNorm.includes(qLower)) score += 65;
      if (artistNorm === qLower) score += 80;
      else if (artistNorm.startsWith(qLower)) score += 55;
      else if (artistNorm.includes(qLower)) score += 40;
      if (allTokens) score += 20;
      score += Math.min(10, (tr.plays || 0) * 0.5);
      scored.push({ score, track: tr });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 6).map((item) => item.track);
  }, [tracks, trimmed, searchCategory]);

  const entries = useMemo<DropdownEntry[]>(() => {
    const list: DropdownEntry[] = [];
    for (const s of suggestions) list.push({ kind: 'suggestion', value: s });

    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    for (const tr of localLibraryMatches) {
      const k = trackDedupeKey(tr);
      if (seenIds.has(tr.id) || seenKeys.has(k)) continue;
      seenIds.add(tr.id);
      seenKeys.add(k);
      list.push({ kind: 'track', track: tr, inLibrary: true });
    }
    for (const tr of quickTracks) {
      const k = trackDedupeKey(tr);
      if (seenIds.has(tr.id) || seenKeys.has(k)) continue;
      seenIds.add(tr.id);
      seenKeys.add(k);
      list.push({ kind: 'track', track: tr, inLibrary: libraryIdSet.has(tr.id) });
    }
    return list;
  }, [suggestions, localLibraryMatches, quickTracks, libraryIdSet]);

  const submitQuery = useCallback(
    (nextQuery: string) => {
      const clean = nextQuery.trim();
      setGlobalSearchQuery(clean);
      setFocused(false);
      if (onSubmitSearch) {
        onSubmitSearch(clean);
      } else {
        navigate('search');
      }
    },
    [navigate, onSubmitSearch, setGlobalSearchQuery]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setFocused(false);
      inputRef.current?.blur();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!focused) setFocused(true);
      setActiveIdx((prev) => (entries.length === 0 ? -1 : Math.min(entries.length - 1, prev + 1)));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => Math.max(-1, prev - 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const selected = activeIdx >= 0 ? entries[activeIdx] : undefined;
      if (selected?.kind === 'track') {
        playTrackEntity(selected.track);
        setFocused(false);
        return;
      }
      if (selected?.kind === 'suggestion') {
        submitQuery(selected.value);
        return;
      }
      submitQuery(globalSearchQuery);
    }
  };

  const renderHighlightedSuggestion = (textValue: string) => {
    const lowerText = textValue.toLowerCase();
    const lowerQuery = trimmed.toLowerCase();
    if (!lowerQuery || !lowerText.startsWith(lowerQuery)) {
      return <span className="font-semibold text-light-on-surface dark:text-dark-on-surface">{textValue}</span>;
    }
    const prefix = textValue.slice(0, trimmed.length);
    const suffix = textValue.slice(trimmed.length);
    return (
      <span>
        <span className="font-bold text-light-on-surface dark:text-dark-on-surface">{prefix}</span>
        <span className="font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">{suffix}</span>
      </span>
    );
  };

  const dropdownOpen = focused && Boolean(trimmed);

  return (
    <div ref={containerRef} className={`relative z-40 ${className}`}>
      <div
        className={`flex items-center rounded-full bg-light-surface-container/90 dark:bg-dark-surface-container/80 backdrop-blur-xl border transition-all ${
          focused
            ? 'border-white/75 ring-2 ring-white/25 dark:border-white/80'
            : 'border-black/10 dark:border-white/15 hover:border-white/30'
        }`}
      >
        <span
          className="material-symbols-outlined pl-4 pr-2.5 text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-lg pointer-events-none select-none"
          aria-hidden="true"
        >
          search
        </span>
        <input
          ref={inputRef}
          type="text"
          value={globalSearchQuery}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setGlobalSearchQuery(e.target.value);
            if (!focused) setFocused(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          aria-label="Cari lagu, artis, atau album"
          className="flex-1 min-w-0 py-2.5 bg-transparent text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:outline-none"
        />
        {globalSearchQuery && (
          <button
            type="button"
            aria-label="Hapus pencarian"
            onClick={() => {
              setGlobalSearchQuery('');
              setSuggestions([]);
              setQuickTracks([]);
              inputRef.current?.focus();
            }}
            className="p-1.5 mr-1 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
          >
            <span className="material-symbols-outlined text-title-md">close</span>
          </button>
        )}
        <span className="h-5 w-px bg-black/15 dark:bg-white/15 mx-1" aria-hidden="true" />
        <button
          type="button"
          title="Perintah cepat (Ctrl + K)"
          aria-label="Buka pencarian cepat"
          onClick={() => {
            setFocused(false);
            setCommandPaletteOpen(true);
          }}
          className="pl-2.5 pr-4 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary transition-colors flex items-center"
        >
          <span className="material-symbols-outlined text-title-md">library_music</span>
        </button>
      </div>

      <AnimatePresence>
        {dropdownOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.99 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="absolute left-0 right-0 top-full mt-2 rounded-2xl bg-[#181520]/95 dark:bg-[#181520]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden"
          >
            {/* Keyboard navigation hint header (matching Spotify UX) */}
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-label-sm text-dark-on-surface-variant">
              <div className="flex items-center gap-1.5">
                <kbd className="inline-flex items-center justify-center w-6 h-5 rounded border border-white/25 bg-white/5 font-mono text-[11px]">
                  ↑
                </kbd>
                <kbd className="inline-flex items-center justify-center w-6 h-5 rounded border border-white/25 bg-white/5 font-mono text-[11px]">
                  ↓
                </kbd>
                <span className="ml-1">Menavigasi</span>
              </div>
              <div className="flex items-center gap-1.5">
                <kbd className="inline-flex items-center justify-center px-2 h-5 rounded border border-white/25 bg-white/5 font-mono text-[11px]">
                  Enter
                </kbd>
                <span>Cari</span>
              </div>
            </div>

            {/* Category filter chips */}
            <div className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {CATEGORY_FILTER_OPTIONS.map((opt) => {
                const active = searchCategory === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setSearchCategory(opt.id)}
                    className={`px-2.5 py-1 rounded-full font-label text-label-sm whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-dark-primary-container text-dark-on-primary-container'
                        : 'bg-white/5 text-dark-on-surface-variant hover:bg-white/10 hover:text-dark-on-surface'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="max-h-[420px] overflow-y-auto py-1.5">
              {suggesting && entries.length === 0 ? (
                <div className="flex flex-col" role="status" aria-label="Mencari musik">
                  <div className="px-4 py-2.5 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full shimmer-surface shrink-0" />
                    <div className="h-3.5 w-2/5 rounded-full shimmer-surface" />
                  </div>
                  <div className="px-4 py-2.5 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full shimmer-surface shrink-0" />
                    <div className="h-3.5 w-1/2 rounded-full shimmer-surface" />
                  </div>
                  <ShimmerRow className="py-2.5" />
                  <ShimmerRow className="py-2.5" />
                </div>
              ) : entries.length === 0 ? (
                <div className="px-4 py-6 text-center text-dark-on-surface-variant text-label-md">
                  Tidak ada musik terverifikasi untuk "{trimmed}" pada kategori ini.
                </div>
              ) : (
                <div role="listbox" aria-label="Hasil pencarian cepat">
                  {entries.map((entry, idx) => {
                    const selected = idx === activeIdx;
                    if (entry.kind === 'suggestion') {
                      return (
                        <button
                          key={`sug-${entry.value}`}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => submitQuery(entry.value)}
                          className={`w-full px-4 py-2 flex items-center gap-3.5 text-left transition-colors ${
                            selected ? 'bg-white/12' : 'hover:bg-white/8'
                          }`}
                        >
                          <span className="w-10 h-10 rounded-full bg-white/8 border border-white/10 flex items-center justify-center shrink-0 text-dark-on-surface-variant">
                            <span className="material-symbols-outlined text-title-md">search</span>
                          </span>
                          <span className="text-body-md truncate">
                            {renderHighlightedSuggestion(entry.value)}
                          </span>
                        </button>
                      );
                    }

                    const tr = entry.track;
                    return (
                      <div
                        key={`trk-${tr.id}`}
                        role="option"
                        aria-selected={selected}
                        onMouseEnter={() => setActiveIdx(idx)}
                        className={`px-4 py-2 flex items-center justify-between gap-3 transition-colors ${
                          selected ? 'bg-white/12' : 'hover:bg-white/8'
                        }`}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            playTrackEntity(tr);
                            setFocused(false);
                          }}
                          className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
                        >
                          <LiquidImage
                            src={tr.cover}
                            alt={tr.title}
                            wrapperClassName="w-11 h-11 rounded-md shrink-0"
                            className="w-full h-full object-cover"
                          />
                          <div className="min-w-0 flex-1 flex flex-col">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-title text-body-md text-dark-on-surface truncate">
                                {tr.title}
                              </span>
                              {entry.inLibrary && (
                                <span className="px-1.5 py-0.5 rounded bg-dark-primary-container/25 border border-dark-primary/30 font-mono text-[10px] text-dark-primary shrink-0">
                                  Di Library
                                </span>
                              )}
                            </div>
                            <span className="font-body text-label-md text-dark-on-surface-variant truncate">
                              Lagu • {tr.artist}
                              {tr.category ? ` • ${tr.category}` : ''}
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          title="Tambahkan ke antrean"
                          aria-label={`Tambahkan ${tr.title} ke antrean`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.stopPropagation();
                            addToQueue(tr.id);
                          }}
                          className="w-7 h-7 rounded-full border border-white/30 text-dark-on-surface-variant hover:text-white hover:border-white flex items-center justify-center shrink-0 transition-colors"
                        >
                          <span className="material-symbols-outlined text-title-sm">add</span>
                        </button>
                      </div>
                    );
                  })}
                  {suggesting && (
                    <div className="border-t border-white/10" role="status" aria-label="Memuat hasil online">
                      <ShimmerRow className="py-2" />
                      <ShimmerRow className="py-2" />
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
