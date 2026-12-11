import Fuse, { type IFuseOptions } from 'fuse.js';
import type { Track } from '../types/nyrplay';

/**
 * Local fuzzy catalog for search-as-you-type.
 *
 * Tracks come from the library and from bridge search results, so typo
 * tolerance works offline and instantly for anything the app has already
 * seen. The bridge still owns discovery of new remote tracks; this index only
 * augments and backs up those results.
 */

const MAX_TRACKS = 3000;
const MIN_QUERY_LENGTH = 2;

const FUSE_OPTIONS: IFuseOptions<Track> = {
  includeScore: true,
  threshold: 0.35,
  ignoreLocation: true,
  minMatchCharLength: 2,
  shouldSort: true,
  keys: [
    { name: 'title', weight: 0.6 },
    { name: 'artist', weight: 0.3 },
    { name: 'album', weight: 0.1 },
  ],
};

interface CatalogEntry {
  track: Track;
  signature: string;
}

const catalog = new Map<string, CatalogEntry>();
let fuse: Fuse<Track> | null = null;
let indexDirty = true;

function trackKey(track: Track): string {
  if (track.id) return `id:${track.id}`;
  if (track.videoId) return `video:${track.videoId}`;
  return `name:${(track.title || '').toLowerCase()}|${(track.artist || '').toLowerCase()}`;
}

function searchableSignature(track: Track): string {
  return [track.title, track.artist, track.album].join('\u0001');
}

function rebuildIfNeeded(): Fuse<Track> | null {
  if (!indexDirty) return fuse;
  const tracks = [...catalog.values()].map((entry) => entry.track);
  fuse = tracks.length > 0 ? new Fuse(tracks, FUSE_OPTIONS) : null;
  indexDirty = false;
  return fuse;
}

function matchesCategory(track: Track, category?: string): boolean {
  if (!category || category === 'all') return true;
  if (track.category === category) return true;
  return track.categories?.some((entry) => entry === category) ?? false;
}

/**
 * Adds or refreshes tracks in the local index. Safe to call often: the Fuse
 * index is rebuilt lazily and only when searchable text actually changes.
 */
export function registerFuzzyTracks(incoming: readonly Track[]): void {
  if (incoming.length === 0) return;

  for (const track of incoming) {
    if (!track?.id && !track?.videoId) continue;
    if (!track.title && !track.artist) continue;

    const key = trackKey(track);
    const signature = searchableSignature(track);
    const existing = catalog.get(key);

    if (existing && existing.signature === signature) {
      // Keep the newest, richest record without rebuilding the index.
      existing.track = track;
      continue;
    }

    catalog.delete(key);
    catalog.set(key, { track, signature });
    indexDirty = true;

    while (catalog.size > MAX_TRACKS) {
      const oldestKey = catalog.keys().next().value;
      if (oldestKey === undefined) break;
      catalog.delete(oldestKey);
    }
  }
}

export interface FuzzyTrackSearchOptions {
  limit?: number;
  category?: string;
}

/**
 * Typo-tolerant track search over the local catalog.
 *
 * Returns the freshest record for every hit, filtered by the active music
 * category. Fuse applies its own limit before category filtering, so a larger
 * candidate pool is requested when a category is active.
 */
export function searchFuzzyTracks(
  query: string,
  options: FuzzyTrackSearchOptions = {}
): Track[] {
  const value = query.trim();
  if (value.length < MIN_QUERY_LENGTH) return [];

  const index = rebuildIfNeeded();
  if (!index) return [];

  const limit = Math.max(1, options.limit ?? 20);
  const filtered = Boolean(options.category && options.category !== 'all');
  const candidates = index.search(value, { limit: filtered ? Math.max(limit * 5, 80) : limit });

  const results: Track[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const key = trackKey(candidate.item);
    if (seen.has(key)) continue;

    const latest = catalog.get(key)?.track ?? candidate.item;
    if (!matchesCategory(latest, options.category)) continue;

    seen.add(key);
    results.push(latest);
    if (results.length >= limit) break;
  }

  return results;
}

/** Clears the local catalog, e.g. on sign-out or in tests. */
export function resetFuzzySearchIndex(): void {
  catalog.clear();
  fuse = null;
  indexDirty = true;
}

export function getFuzzyCatalogSize(): number {
  return catalog.size;
}
