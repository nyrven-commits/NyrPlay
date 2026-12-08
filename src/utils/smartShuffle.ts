import type { CloudTasteProfile, Track } from '../types/nyrplay';

export interface SmartShuffleInput {
  currentTrack: Track | null;
  pool: Track[];
  cyclePlayedIds: Set<string>;
  recentArtistKeys: string[];
  recentTracks?: Track[];
  favoriteIds: string[];
  taste?: CloudTasteProfile | null;
  skippedIds?: string[];
  rng?: () => number;
}

export interface SmartShuffleResult {
  track: Track | null;
  cycleReset: boolean;
}

export type TrackScene = 'id' | 'en' | 'asia' | 'neutral';

const KNOWN_INDO_ARTISTS = new Set([
  'tulus',
  'mahalini',
  'tiara andini',
  'lyodra',
  'ziva magnolya',
  'rizky febian',
  'bernadya',
  'nadin amizah',
  'pamungkas',
  'hindia',
  'feast',
  'fiersa besari',
  'juicy luicy',
  'fabio asher',
  'raisa',
  'isyana sarasvati',
  'afgan',
  'yura yunita',
  'ardhito pramono',
  'kunto aji',
  'sal priadi',
  'sheila on 7',
  'dewa 19',
  'noah',
  'peterpan',
  'rossa',
  'judika',
  'virgoun',
  'budi doremi',
  'andmesh',
  'keisya levronka',
  'azis hedra',
  'nyoman paul',
  'anggi marito',
  'ghea indrawari',
  "maliq & d'essentials",
  'reality club',
  'lomba sihir',
  'fourtwnty',
  'payung teduh',
  'efek rumah kaca',
  'barasuara',
  'perunggu',
  'ungu',
  'wali',
  'armada',
  'geisha',
  "d'masiv",
  'nidji',
  'vierratale',
  'chrisye',
  'glenn fredly',
  'soegi bornean',
  'adrian khalif',
  'teh hijau',
]);

const INDO_TITLE_WORDS = new Set([
  'aku',
  'kamu',
  'cinta',
  'rindu',
  'hati',
  'jiwa',
  'kasih',
  'janji',
  'kenangan',
  'malam',
  'senja',
  'hujan',
  'rasa',
  'sepi',
  'pulang',
  'luka',
  'bahagia',
  'pergi',
  'tanpa',
  'bersama',
  'selamanya',
  'terbaik',
  'bintang',
  'langit',
  'tak',
  'yang',
  'dari',
  'untuk',
  'bukan',
  'ingin',
  'satu',
  'duka',
  'abadi',
  'sejati',
  'pilu',
  'menunggu',
  'kembali',
  'tertawan',
  'sial',
  'komang',
  'sempurna',
  'teh',
  'hijau',
  'daun',
  'kopi',
  'pagi',
  'sore',
  'sayang',
  'peluk',
  'lelah',
  'tenang',
  'rayuan',
  'kita',
  'seperti',
  'indah',
  'waktu',
  'cerita',
]);

const ENGLISH_TITLE_WORDS = new Set([
  'the',
  'you',
  'your',
  'about',
  'with',
  'from',
  'this',
  'that',
  'love',
  'night',
  'nights',
  'dream',
  'dreams',
  'forever',
  'after',
  'dark',
  'heaven',
  'starlight',
  'touch',
  'heart',
  'baby',
  'time',
  'stay',
  'away',
  'still',
  'never',
  'always',
  'someone',
  'somebody',
  'every',
  'everything',
  'falling',
  'lights',
  'ghost',
  'mirror',
  'blue',
  'velvet',
]);

const SONIC_FAMILY_RULES: ReadonlyArray<{ family: string; keywords: string[] }> = [
  {
    family: 'indie-dream',
    keywords: [
      'indie',
      'dream pop',
      'dreampop',
      'shoegaze',
      'bedroom pop',
      'alt pop',
      'alternative pop',
      'the 1975',
      'cigarettes after sex',
      'beach house',
      'm83',
      'clairo',
      'beabadoobee',
      'men i trust',
      'phoebe bridgers',
      'lorde',
      'mac demarco',
      'the neighbourhood',
      'lany',
      'alvvays',
    ],
  },
  {
    family: 'alt-rock',
    keywords: [
      'rock',
      'alternative',
      'britpop',
      'post-punk',
      'grunge',
      'arctic monkeys',
      'radiohead',
      'coldplay',
      'oasis',
      'the strokes',
      'tame impala',
      'blur',
      'muse',
      'Paramore',
    ],
  },
  {
    family: 'pop-mainstream',
    keywords: [
      'dance pop',
      'synth-pop',
      'synthpop',
      'teen pop',
      'taylor swift',
      'ariana grande',
      'dua lipa',
      'olivia rodrigo',
      'billie eilish',
      'sabrina carpenter',
      'charlie puth',
      'justin bieber',
      'shawn mendes',
      'katy perry',
      'harry styles',
    ],
  },
  {
    family: 'rnb-soul',
    keywords: [
      'r&b',
      'rnb',
      'soul',
      'neo-soul',
      'funk',
      'the weeknd',
      'frank ocean',
      'sza',
      'daniel caesar',
      'bruno mars',
      'keshi',
      'joji',
      'khalid',
      'brent faiyaz',
      'giveon',
    ],
  },
  {
    family: 'synth-electronic',
    keywords: [
      'synthwave',
      'electronic',
      'edm',
      'house',
      'electro',
      'daft punk',
      'disclosure',
      'fred again',
      'calvin harris',
      'flume',
      'kygo',
      'odesza',
    ],
  },
  {
    family: 'hiphop-rap',
    keywords: [
      'hip hop',
      'hip-hop',
      'rap',
      'trap',
      'kendrick',
      'drake',
      'travis scott',
      'kanye',
      'j. cole',
      'post malone',
      '21 savage',
    ],
  },
  {
    family: 'ballad-acoustic',
    keywords: [
      'ballad',
      'acoustic',
      'folk',
      'singer-songwriter',
      'galau',
      'adele',
      'ed sheeran',
      'lewis capaldi',
      'sam smith',
    ],
  },
  {
    family: 'indo-indie',
    keywords: [
      'indo indie',
      'indonesian indie',
      'hindia',
      'feast',
      'perunggu',
      'lomba sihir',
      'nadin amizah',
      'pamungkas',
      'reality club',
      'efek rumah kaca',
      'barasuara',
      'fourtwnty',
      'payung teduh',
      'kunto aji',
      'sal priadi',
      'ardhito pramono',
      'soegi bornean',
    ],
  },
  {
    family: 'indo-pop',
    keywords: [
      'indonesian pop',
      'indo pop',
      'pop indonesia',
      'tulus',
      'mahalini',
      'bernadya',
      'tiara andini',
      'lyodra',
      'rizky febian',
      'juicy luicy',
      'fabio asher',
      'raisa',
      'afgan',
      'yura yunita',
      'noah',
      'sheila on 7',
      'virgoun',
    ],
  },
];

function normalizeText(value: string | undefined): string {
  return (value || '').trim().toLowerCase();
}

export function artistKeyOf(track: Pick<Track, 'artistId' | 'artist'>): string {
  const id = (track.artistId || '').trim();
  if (id && !id.startsWith('name:')) return id;
  return normalizeText(track.artist.split(',')[0]);
}

function tokenSet(track: Track): Set<string> {
  const raw = `${track.title || ''} ${track.artist || ''} ${track.genre || ''} ${track.category || ''}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  return new Set(raw);
}

export function detectTrackScene(track: Track): TrackScene {
  const title = track.title || '';
  const artist = track.artist || '';
  const genre = normalizeText(track.genre);
  const category = track.category || '';
  const cats = Array.isArray(track.categories) ? track.categories : [];

  if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(`${title} ${artist}`)) {
    return 'asia';
  }

  if (
    category === 'Musik Viral Indo' ||
    cats.includes('Musik Viral Indo') ||
    genre.includes('indonesia') ||
    genre.includes('indo')
  ) {
    return 'id';
  }

  const primaryArtist = normalizeText(artist.split(',')[0]);
  if (KNOWN_INDO_ARTISTS.has(primaryArtist)) {
    return 'id';
  }

  const titleWords = normalizeText(title)
    .split(/[^a-z0-9']+/)
    .filter(Boolean);
  const indoHits = titleWords.filter((w) => INDO_TITLE_WORDS.has(w)).length;
  const enHits = titleWords.filter((w) => ENGLISH_TITLE_WORDS.has(w)).length;

  if (indoHits >= 2 || (indoHits >= 1 && enHits === 0)) {
    return 'id';
  }

  if (category === 'Musik Viral Barat' || cats.includes('Musik Viral Barat')) {
    return 'en';
  }

  if (enHits >= 1) {
    return 'en';
  }

  const families = sonicFamiliesOf(track);
  if (families.has('indo-indie') || families.has('indo-pop')) return 'id';
  if (
    families.has('indie-dream') ||
    families.has('alt-rock') ||
    families.has('rnb-soul') ||
    families.has('synth-electronic') ||
    families.has('hiphop-rap')
  ) {
    return 'en';
  }

  return 'neutral';
}

export function sonicFamiliesOf(track: Track): Set<string> {
  const haystack = normalizeText(
    `${track.genre || ''} ${track.artist || ''} ${track.title || ''} ${track.album || ''} ${track.category || ''}`
  );
  const matched = new Set<string>();
  for (const rule of SONIC_FAMILY_RULES) {
    if (rule.keywords.some((kw) => haystack.includes(kw.toLowerCase()))) {
      matched.add(rule.family);
    }
  }
  if (matched.size === 0 && normalizeText(track.genre).includes('pop')) {
    matched.add('pop-mainstream');
  }
  return matched;
}

function bpmCompatibilityScore(bpmA?: number, bpmB?: number): number {
  if (!bpmA || !bpmB || bpmA <= 0 || bpmB <= 0) return 0;
  const direct = Math.abs(bpmA - bpmB);
  const half = Math.abs(bpmA - bpmB * 0.5);
  const dbl = Math.abs(bpmA - bpmB * 2);
  const delta = Math.min(direct, half, dbl);
  if (delta <= 14) return 0.2;
  if (delta <= 28) return 0.1;
  if (delta > 45) return -0.08;
  return 0;
}

/**
 * Spotify-grade Smart Shuffle:
 * - Tracks an unplayed cycle so songs do not repeat until the pool is exhausted.
 * - Strongly enforces language/scene + sonic-vibe cohesion with the currently playing track
 *   (so playing e.g. "About You - The 1975" chains into cohesive Western indie/dream-pop,
 *   never jumping abruptly into unrelated regional tracks when compatible songs exist).
 * - Avoids clustering the last 3 played artists.
 * - Blends per-account taste profile and uses focused top-K softmax sampling.
 */
export function pickNextSmartShuffleTrack({
  currentTrack,
  pool,
  cyclePlayedIds,
  recentArtistKeys,
  recentTracks = [],
  favoriteIds,
  taste,
  skippedIds = [],
  rng = Math.random,
}: SmartShuffleInput): SmartShuffleResult {
  const currentId = currentTrack?.id || '';
  const baseCandidates = pool.filter((tr) => tr.id && tr.id !== currentId);
  if (baseCandidates.length === 0) {
    return { track: null, cycleReset: false };
  }

  let eligible = baseCandidates.filter((tr) => !cyclePlayedIds.has(tr.id));
  let cycleReset = false;
  if (eligible.length === 0) {
    eligible = baseCandidates;
    cycleReset = true;
  }

  const favSet = new Set(favoriteIds);
  const skipSet = new Set([...(skippedIds || []), ...(taste?.skippedTrackIds || [])]);
  const recentSet = new Set(recentArtistKeys.slice(-3));
  const lastArtist = recentArtistKeys[recentArtistKeys.length - 1] || '';

  const artistWeightLookup = new Map<string, number>();
  if (taste?.artistWeights) {
    for (const [k, v] of Object.entries(taste.artistWeights)) {
      artistWeightLookup.set(normalizeText(k), v);
    }
  }
  (taste?.topArtists || []).forEach((name, idx) => {
    const key = normalizeText(name);
    if (key && !artistWeightLookup.has(key)) {
      artistWeightLookup.set(key, Math.max(0.5, 2.5 - idx * 0.25));
    }
  });

  const genreWeightLookup = new Map<string, number>();
  if (taste?.genreWeights) {
    for (const [k, v] of Object.entries(taste.genreWeights)) {
      genreWeightLookup.set(normalizeText(k), v);
    }
  }
  (taste?.topGenres || []).forEach((name, idx) => {
    const key = normalizeText(name);
    if (key && !genreWeightLookup.has(key)) {
      genreWeightLookup.set(key, Math.max(0.4, 2.0 - idx * 0.2));
    }
  });

  const currentTokens = currentTrack ? tokenSet(currentTrack) : new Set<string>();
  const currentGenre = normalizeText(currentTrack?.genre);
  const currentCat = currentTrack?.category || '';
  const seedScene: TrackScene = currentTrack ? detectTrackScene(currentTrack) : 'neutral';
  const seedFamilies = new Set<string>();
  if (currentTrack) {
    sonicFamiliesOf(currentTrack).forEach((f) => seedFamilies.add(f));
  }
  recentTracks.slice(0, 2).forEach((rt) => {
    sonicFamiliesOf(rt).forEach((f) => seedFamilies.add(f));
  });

  const scored = eligible.map((track) => {
    let tasteScore = 0;
    if (favSet.has(track.id)) tasteScore += 0.35;
    const normArtist = normalizeText(track.artist.split(',')[0]);
    const artistAff = artistWeightLookup.get(normArtist) ?? 0;
    if (artistAff > 0) tasteScore += Math.min(0.28, artistAff * 0.09);

    const normGenre = normalizeText(track.genre);
    const genreAff = normGenre ? (genreWeightLookup.get(normGenre) ?? 0) : 0;
    if (genreAff > 0) tasteScore += Math.min(0.2, genreAff * 0.08);

    if (track.category && taste?.categoryWeights?.[track.category]) {
      tasteScore += Math.min(0.15, taste.categoryWeights[track.category] * 0.06);
    }

    let contextScore = 0.2;
    const candScene = detectTrackScene(track);
    let sceneConflict = false;

    if (currentTrack) {
      if (seedScene !== 'neutral') {
        if (candScene === seedScene) {
          contextScore += 0.58;
        } else if (candScene === 'neutral') {
          contextScore += 0.12;
        } else {
          sceneConflict = true;
        }
      }

      const candFamilies = sonicFamiliesOf(track);
      let familyOverlap = 0;
      seedFamilies.forEach((f) => {
        if (candFamilies.has(f)) familyOverlap += 1;
      });
      if (familyOverlap > 0) {
        contextScore += Math.min(0.48, familyOverlap * 0.28);
      }

      const trTokens = tokenSet(track);
      let overlap = 0;
      currentTokens.forEach((tok) => {
        if (trTokens.has(tok)) overlap += 1;
      });
      const jaccard = overlap / Math.max(1, currentTokens.size + trTokens.size - overlap);
      contextScore += jaccard * 0.24;

      if (currentGenre && normGenre && (currentGenre.includes(normGenre) || normGenre.includes(currentGenre))) {
        contextScore += 0.25;
      }
      if (currentCat && track.category === currentCat) {
        contextScore += 0.12;
      }
      contextScore += bpmCompatibilityScore(currentTrack.bpm, track.bpm);
    }

    let score = contextScore + tasteScore;

    if (sceneConflict) {
      score *= 0.08;
    }

    // Anti-clustering artist separation (core Spotify shuffle principle)
    const aKey = artistKeyOf(track);
    if (lastArtist && aKey === lastArtist) {
      score *= 0.06;
    } else if (aKey && recentSet.has(aKey)) {
      score *= 0.24;
    }

    // Negative signal penalty for skipped tracks
    if (skipSet.has(track.id)) {
      score *= 0.25;
    }

    // Gentle organic jitter before softmax
    score = Math.max(0.005, score + rng() * 0.08);
    return { track, score, sceneConflict, aKey };
  });

  scored.sort((a, b) => b.score - a.score);

  const nonConflicting = scored.filter((item) => !item.sceneConflict);
  const candidateSliceSource = nonConflicting.length > 0 ? nonConflicting : scored;

  // Sample from focused top-K pool proportionally to exp(score * temperature)
  const topPool = candidateSliceSource.slice(0, Math.min(5, candidateSliceSource.length));
  const weights = topPool.map((item) => Math.exp(item.score * 3.6));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 0) {
    return { track: topPool[0].track, cycleReset };
  }

  let threshold = rng() * totalWeight;
  for (let i = 0; i < topPool.length; i += 1) {
    threshold -= weights[i];
    if (threshold <= 0) {
      return { track: topPool[i].track, cycleReset };
    }
  }
  return { track: topPool[0].track, cycleReset };
}
