import { describe, expect, it } from 'vitest';
import type { Playlist } from '../types/nyrplay';
import {
  LIKED_PLAYLIST_COVER,
  LIKED_PLAYLIST_ID,
  LIKED_PLAYLIST_NAME,
  isLikedSongsPlaylist,
  syncLikedSongsPlaylist,
} from './likedPlaylist';

const SAMPLE_PLAYLIST: Playlist = {
  id: 'pl-midnight',
  name: 'Midnight Drive',
  description: 'Synth',
  cover: 'https://example.com/cover.jpg',
  trackIds: ['trk-1'],
  updatedLabel: 'Today',
};

describe('syncLikedSongsPlaylist', () => {
  it('auto-creates "Lagu yang Disukai" with vector heart cover when first track is liked', () => {
    const next = syncLikedSongsPlaylist([SAMPLE_PLAYLIST], ['trk-99']);
    expect(next).toHaveLength(2);
    expect(next[0].id).toBe(LIKED_PLAYLIST_ID);
    expect(next[0].name).toBe(LIKED_PLAYLIST_NAME);
    expect(next[0].cover).toBe(LIKED_PLAYLIST_COVER);
    expect(next[0].trackIds).toEqual(['trk-99']);
    expect(isLikedSongsPlaylist(next[0])).toBe(true);
    expect(next[1]).toEqual(SAMPLE_PLAYLIST);
  });

  it('deduplicates and updates tracks inside "Lagu yang Disukai" cleanly', () => {
    const first = syncLikedSongsPlaylist([SAMPLE_PLAYLIST], ['trk-1']);
    const second = syncLikedSongsPlaylist(first, ['trk-2', 'trk-1', 'trk-2']);
    const liked = second.find((pl) => pl.id === LIKED_PLAYLIST_ID);
    expect(liked?.trackIds).toEqual(['trk-2', 'trk-1']);
  });

  it('automatically removes "Lagu yang Disukai" when all favorite tracks are unliked (0 left)', () => {
    const withLiked = syncLikedSongsPlaylist([SAMPLE_PLAYLIST], ['trk-99']);
    expect(withLiked).toHaveLength(2);

    const afterUnlikeAll = syncLikedSongsPlaylist(withLiked, []);
    expect(afterUnlikeAll).toHaveLength(1);
    expect(afterUnlikeAll[0]).toEqual(SAMPLE_PLAYLIST);
    expect(afterUnlikeAll.some((pl) => pl.id === LIKED_PLAYLIST_ID)).toBe(false);
  });
});
