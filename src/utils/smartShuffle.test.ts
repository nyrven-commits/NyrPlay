import { describe, expect, it } from 'vitest';
import { pickNextSmartShuffleTrack } from './smartShuffle';
import type { Track } from '../types/nyrplay';

function makeTrack(id: string, artist: string, genre = 'Pop'): Track {
  return {
    id,
    title: `Song ${id}`,
    artist,
    artistId: `art_${artist.toLowerCase()}`,
    album: 'Album',
    albumId: 'alb_1',
    durationSec: 200,
    durationLabel: '03:20',
    format: 'AAC',
    sampleRate: '48 kHz',
    bitDepth: '16-bit',
    sourceType: 'Music Service',
    genre,
    category: 'Official Musik',
    bpm: 110,
    cover: '',
    waveform: [20, 40, 60],
    chordNotes: [220, 440],
    lyrics: [],
    addedAt: 'Just now',
    plays: 0,
  };
}

describe('pickNextSmartShuffleTrack', () => {
  it('avoids repeating tracks already played in the current cycle and resets cleanly once exhausted', () => {
    const t1 = makeTrack('t1', 'Tulus');
    const t2 = makeTrack('t2', 'Niki');
    const t3 = makeTrack('t3', 'Hindia');
    const pool = [t1, t2, t3];

    const cycle = new Set<string>(['t1', 't2']);
    const first = pickNextSmartShuffleTrack({
      currentTrack: t1,
      pool,
      cyclePlayedIds: cycle,
      recentArtistKeys: ['art_tulus'],
      favoriteIds: [],
      rng: () => 0.1,
    });
    expect(first.cycleReset).toBe(false);
    expect(first.track?.id).toBe('t3');

    cycle.add('t3');
    const second = pickNextSmartShuffleTrack({
      currentTrack: t3,
      pool,
      cyclePlayedIds: cycle,
      recentArtistKeys: ['art_hindia'],
      favoriteIds: [],
      rng: () => 0.2,
    });
    expect(second.cycleReset).toBe(true);
    expect(second.track?.id).not.toBe('t3');
  });

  it('prefers different artists over clustering the same recent artist when alternatives exist', () => {
    const t1 = makeTrack('t1', 'ArtistA', 'Indie');
    const t2 = makeTrack('t2', 'ArtistA', 'Indie');
    const t3 = makeTrack('t3', 'ArtistB', 'Indie');
    const pool = [t1, t2, t3];

    const res = pickNextSmartShuffleTrack({
      currentTrack: t1,
      pool,
      cyclePlayedIds: new Set(['t1']),
      recentArtistKeys: ['art_artista'],
      favoriteIds: [],
      rng: () => 0.5,
    });
    expect(res.track?.id).toBe('t3');
  });

  it('weights tracks according to the active account taste profile', () => {
    const current = makeTrack('cur', 'Host', 'Pop');
    const favIndo = makeTrack('indo', 'Tulus', 'Indonesian Pop');
    const favBarat = makeTrack('barat', 'The Weeknd', 'Synthwave');
    const pool = [current, favIndo, favBarat];

    const acct1Pick = pickNextSmartShuffleTrack({
      currentTrack: current,
      pool,
      cyclePlayedIds: new Set(['cur']),
      recentArtistKeys: [],
      favoriteIds: ['indo'],
      taste: { topGenres: ['Indonesian Pop'], topArtists: ['Tulus'], topTokens: [] },
      rng: () => 0.01,
    });
    const acct2Pick = pickNextSmartShuffleTrack({
      currentTrack: current,
      pool,
      cyclePlayedIds: new Set(['cur']),
      recentArtistKeys: [],
      favoriteIds: ['barat'],
      taste: { topGenres: ['Synthwave'], topArtists: ['The Weeknd'], topTokens: [] },
      rng: () => 0.01,
    });

    expect(acct1Pick.track?.id).toBe('indo');
    expect(acct2Pick.track?.id).toBe('barat');
  });

  it('keeps scene & sonic vibe cohesive (About You -> Western indie, never Teh Hijau)', () => {
    const aboutYou: Track = {
      ...makeTrack('about_you', 'The 1975', 'Indie Pop'),
      title: 'About You',
      category: 'Musik Viral Barat',
      bpm: 102,
    };
    const tehHijau: Track = {
      ...makeTrack('teh_hijau', 'Teh Hijau', 'Pop'),
      title: 'Teh Hijau',
      category: 'Musik Viral Indo',
      bpm: 138,
    };
    const apocalypse: Track = {
      ...makeTrack('apocalypse', 'Cigarettes After Sex', 'Dream Pop'),
      title: 'Apocalypse',
      category: 'Musik Viral Barat',
      bpm: 96,
    };
    const midnightCity: Track = {
      ...makeTrack('m83_mc', 'M83', 'Indie Synth'),
      title: 'Midnight City',
      category: 'Official Musik',
      bpm: 105,
    };

    const res = pickNextSmartShuffleTrack({
      currentTrack: aboutYou,
      pool: [aboutYou, tehHijau, apocalypse, midnightCity],
      cyclePlayedIds: new Set(['about_you']),
      recentArtistKeys: ['art_the 1975'],
      favoriteIds: [],
      rng: () => 0.25,
    });

    expect(res.track).not.toBeNull();
    expect(res.track?.id).not.toBe('teh_hijau');
    expect(['apocalypse', 'm83_mc']).toContain(res.track?.id);
  });

  it('keeps Indonesian songs cohesive within the Indonesian scene when alternatives exist', () => {
    const hindia: Track = {
      ...makeTrack('hindia_1', 'Hindia', 'Indonesian Indie'),
      title: 'Evaluasi',
      category: 'Musik Viral Indo',
      bpm: 112,
    };
    const bernadya: Track = {
      ...makeTrack('bern_1', 'Bernadya', 'Indonesian Pop'),
      title: 'Satu Bulan',
      category: 'Musik Viral Indo',
      bpm: 108,
    };
    const travis: Track = {
      ...makeTrack('trav_1', 'Travis Scott', 'Trap'),
      title: 'FE!N',
      category: 'Musik Viral Barat',
      bpm: 148,
    };

    const res = pickNextSmartShuffleTrack({
      currentTrack: hindia,
      pool: [hindia, bernadya, travis],
      cyclePlayedIds: new Set(['hindia_1']),
      recentArtistKeys: ['art_hindia'],
      favoriteIds: [],
      rng: () => 0.1,
    });

    expect(res.track?.id).toBe('bern_1');
  });
});
