import { api } from './api';
import { registerFuzzyTracks, searchFuzzyTracks } from './fuzzySearch';
import type { SearchResponse, Track } from '../types/nyrplay';

export interface MusicSearchParams {
  limit?: number;
  expand?: boolean;
  category?: string;
  signal?: AbortSignal;
}

function trackKey(track: Track): string {
  if (track.id) return `id:${track.id}`;
  if (track.videoId) return `video:${track.videoId}`;
  return `name:${(track.title || '').toLowerCase()}|${(track.artist || '').toLowerCase()}`;
}

/**
 * Merges local Fuse.js hits in front of bridge results. When the same song
 * exists in both, the bridge version wins because it is the richer, playable
 * record, while the fuzzy relevance order is kept.
 */
function mergeTrackResults(primary: Track[], secondary: Track[]): Track[] {
  const secondaryByKey = new Map(secondary.map((track) => [trackKey(track), track]));
  const seen = new Set<string>();
  const merged: Track[] = [];

  for (const track of primary) {
    const key = trackKey(track);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(secondaryByKey.get(key) ?? track);
  }
  for (const track of secondary) {
    const key = trackKey(track);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(track);
  }
  return merged;
}

function fromFuzzyTracks(
  query: string,
  params: MusicSearchParams,
  tracks: Track[]
): SearchResponse {
  return {
    query,
    category: params.category,
    tracks,
    artists: [],
    albums: [],
    playlists: [],
    primaryArtist: null,
    harvest: null,
    librarySize: tracks.length,
    newInSearch: 0,
  };
}

/**
 * Search entry point used by the search UI.
 *
 * Fuzzy search runs immediately against tracks the app has already seen
 * (library + previous bridge results), then bridge results are merged in.
 * If the bridge is unreachable, the fuzzy matches still render instead of an
 * error. The bridge remains the only way to discover brand-new remote tracks.
 */
export async function searchMusic(
  query: string,
  params: MusicSearchParams = {}
): Promise<SearchResponse> {
  const value = query.trim();
  const fuzzyTracks = value
    ? searchFuzzyTracks(value, {
        limit: Math.min(20, params.limit ?? 12),
        category: params.category,
      })
    : [];

  try {
    const response = await api.search(query, params);
    registerFuzzyTracks(response.tracks);

    return {
      ...response,
      tracks:
        fuzzyTracks.length > 0
          ? mergeTrackResults(fuzzyTracks, response.tracks)
          : response.tracks,
    };
  } catch (error) {
    if (!params.signal?.aborted && fuzzyTracks.length > 0) {
      return fromFuzzyTracks(value, params, fuzzyTracks);
    }
    throw error;
  }
}
