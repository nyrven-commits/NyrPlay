import type { Playlist } from '../types/nyrplay';

export const LIKED_PLAYLIST_ID = 'pl-liked-songs';
export const LIKED_PLAYLIST_COVER = 'nyrplay:liked-songs';
export const LIKED_PLAYLIST_NAME = 'Lagu yang Disukai';
export const LIKED_PLAYLIST_DESC = 'Koleksi otomatis lagu-lagu favoritmu.';

export function isLikedSongsPlaylist(
  playlist: Pick<Playlist, 'id' | 'cover'> | null | undefined
): boolean {
  if (!playlist) return false;
  return playlist.id === LIKED_PLAYLIST_ID || playlist.cover === LIKED_PLAYLIST_COVER;
}

/**
 * Synchronizes the auto-managed "Lagu yang Disukai" playlist with the user's favorite track IDs.
 * - Creates the playlist automatically once there is at least 1 favorite track.
 * - Updates trackIds in sync while preserving other playlists.
 * - Removes the playlist automatically when favoriteIds becomes empty (0 tracks).
 */
export function syncLikedSongsPlaylist(
  playlists: Playlist[],
  favoriteIds: string[]
): Playlist[] {
  const uniqueFavs: string[] = [];
  const seen = new Set<string>();
  for (const id of favoriteIds) {
    if (typeof id !== 'string') continue;
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    uniqueFavs.push(clean);
  }

  const existingIndex = playlists.findIndex((pl) => pl.id === LIKED_PLAYLIST_ID);

  if (uniqueFavs.length === 0) {
    return existingIndex >= 0
      ? playlists.filter((pl) => pl.id !== LIKED_PLAYLIST_ID)
      : playlists;
  }

  if (existingIndex >= 0) {
    const existing = playlists[existingIndex];
    const unchanged =
      existing.trackIds.length === uniqueFavs.length &&
      existing.trackIds.every((id, idx) => id === uniqueFavs[idx]) &&
      Boolean(existing.cover);

    if (unchanged) {
      return playlists;
    }

    const updated: Playlist = {
      ...existing,
      cover: existing.cover || LIKED_PLAYLIST_COVER,
      trackIds: uniqueFavs,
      updatedLabel: 'Baru saja',
    };
    const next = [...playlists];
    next[existingIndex] = updated;
    return next;
  }

  const created: Playlist = {
    id: LIKED_PLAYLIST_ID,
    name: LIKED_PLAYLIST_NAME,
    description: LIKED_PLAYLIST_DESC,
    cover: LIKED_PLAYLIST_COVER,
    trackIds: uniqueFavs,
    updatedLabel: 'Baru saja',
  };
  return [created, ...playlists];
}
