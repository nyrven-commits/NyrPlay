import { beforeEach, describe, expect, it } from 'vitest';
import {
  getFuzzyCatalogSize,
  registerFuzzyTracks,
  resetFuzzySearchIndex,
  searchFuzzyTracks,
} from './fuzzySearch';
import type { Track } from '../types/nyrplay';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    videoId: 'video-1',
    title: 'Love Story',
    artist: 'Taylor Swift',
    artistId: 'artist-1',
    album: 'Fearless',
    albumId: 'album-1',
    durationSec: 235,
    durationLabel: '3:55',
    format: 'MP3',
    sampleRate: '44.1 kHz',
    bitDepth: '16-bit',
    sourceType: 'Music Service',
    genre: 'Pop',
    category: 'Musik Viral Barat',
    categories: ['Musik Viral Barat'],
    bpm: 120,
    cover: 'https://example.com/cover.jpg',
    streamUrl: 'https://example.com/stream.m4a',
    addedAt: '2026-01-01T00:00:00.000Z',
    plays: 5,
    waveform: [],
    chordNotes: [],
    lyrics: [],
    ...overrides,
  };
}

describe('fuzzy track search', () => {
  beforeEach(() => {
    resetFuzzySearchIndex();
  });

  it('finds a track even when the query has typos', () => {
    registerFuzzyTracks([makeTrack()]);
    const results = searchFuzzyTracks('taylr swft');
    expect(results.map((track) => track.title)).toEqual(['Love Story']);
  });

  it('finds a typo in the song title', () => {
    registerFuzzyTracks([makeTrack()]);
    expect(searchFuzzyTracks('love stroy')[0]?.title).toBe('Love Story');
  });

  it('respects the active music category', () => {
    registerFuzzyTracks([makeTrack()]);
    expect(searchFuzzyTracks('taylr swft', { category: 'Musik Viral Barat' })).toHaveLength(1);
    expect(searchFuzzyTracks('taylr swft', { category: 'Official Musik' })).toHaveLength(0);
  });

  it('deduplicates by id and returns the freshest playable record', () => {
    registerFuzzyTracks([makeTrack()]);
    registerFuzzyTracks([makeTrack({ streamUrl: 'https://example.com/new.m4a' })]);
    expect(getFuzzyCatalogSize()).toBe(1);
    expect(searchFuzzyTracks('taylr')[0]?.streamUrl).toBe('https://example.com/new.m4a');
  });

  it('ignores queries shorter than two characters', () => {
    registerFuzzyTracks([makeTrack()]);
    expect(searchFuzzyTracks('t')).toEqual([]);
  });

  it('returns no results for a different song', () => {
    registerFuzzyTracks([makeTrack()]);
    expect(searchFuzzyTracks('bohemian rhapsody')).toEqual([]);
  });
});
