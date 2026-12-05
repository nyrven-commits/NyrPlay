/**
 * Track filtering utilities for NyrPlay
 * Detects official tracks and filters out non-standard variations
 */

export interface TrackFilterOptions {
  /** Allow explicit content */
  allowExplicit?: boolean;
  /** Allow live versions */
  allowLive?: boolean;
  /** Allow acoustic/stripped versions */
  allowAcoustic?: boolean;
  /** Allow instrumental versions */
  allowInstrumental?: boolean;
  /** Allow remixes from official sources */
  allowOfficialRemix?: boolean;
  /** Minimum popularity score (0-100) */
  minPopularity?: number;
  /** Maximum duration in seconds (to filter out extended mixes) */
  maxDurationSeconds?: number;
}

/**
 * Keywords that indicate non-official/unwanted track variations
 */
const NON_OFFICIAL_KEYWORDS = [
  // Speed/pitch modifications
  'slowed',
  'sped up',
  'speed up',
  'speedup',
  '2x',
  'double speed',
  'half speed',
  '0.5x',
  '0.75x',
  '1.25x',
  '1.5x',
  '1.75x',
  'nightcore',
  'daycore',

  // Reverb/echo modifications
  'reverb',
  'echo',
  'reverbed',
  'with reverb',
  'slowed + reverb',
  'slowed and reverb',
  'slowed reverb',
  'reverb version',

  // Pitch modifications
  'pitched',
  'pitch up',
  'pitch down',
  'chipmunk',
  'deep voice',

  // Low quality/unofficial
  'unofficial',
  'fan made',
  'fanmade',
  'bootleg',
  'leak',
  'demo',
  'snippet',
  'preview',
  'extended',
  'extended mix',
  '10 hour',
  '1 hour',
  'loop',
  'looped',

  // Mashups/edits (unless official)
  'mashup',
  'mash up',
  'edit',
  'flip',
  'refix',
  'vip',
  'vip mix',
  'bootleg',

  // Audio quality indicators
  'low quality',
  'hq',
  'hq audio',
  'hq version',
  '8d audio',
  '8d',
  '3d audio',
  'spatial audio',
  'bass boosted',
  'bass boost',
  'earrape',

  // Visual/lyric videos
  'lyrics',
  'lyric video',
  'visualizer',
  'visualiser',
  'audio only',
  'official audio',

  // Covers/remakes
  'cover',
  'cover version',
  'remake',
  'tribute',
  'karaoke',
  'instrumental',
  'acapella',
  'acapella version',
];

/**
 * Keywords that indicate official/desirable content
 */
const OFFICIAL_INDICATORS = [
  'official',
  'official video',
  'official audio',
  'official music video',
  'music video',
  'mv',
  'single',
  'album version',
  'radio edit',
  'original mix',
  'original version',
  'album',
  'ep',
  'deluxe',
  'remastered',
  'remaster',
  'anniversary',
  'explicit',
  'clean',
];

/**
 * Checks if a track title contains non-official keywords
 */
export function hasNonOfficialKeywords(title: string): boolean {
  const lowerTitle = title.toLowerCase();
  return NON_OFFICIAL_KEYWORDS.some(keyword => lowerTitle.includes(keyword.toLowerCase()));
}

/**
 * Checks if a track title contains official indicators
 */
export function hasOfficialIndicators(title: string): boolean {
  const lowerTitle = title.toLowerCase();
  return OFFICIAL_INDICATORS.some(keyword => lowerTitle.includes(keyword.toLowerCase()));
}

/**
 * Checks if track appears to be an official release
 */
export function isOfficialTrack(
  title: string,
  artist?: string,
  album?: string,
  explicit?: boolean,
  popularity?: number,
  durationSeconds?: number,
  options: TrackFilterOptions = {}
): boolean {
  const {
    allowExplicit = true,
    allowLive = false,
    allowAcoustic = false,
    allowInstrumental = false,
    allowOfficialRemix = true,
    minPopularity = 0,
    maxDurationSeconds = 600, // 10 minutes max
  } = options;

  // Check popularity threshold
  if (typeof popularity === 'number' && popularity < minPopularity) {
    return false;
  }

  // Check duration
  if (typeof durationSeconds === 'number' && durationSeconds > maxDurationSeconds) {
    return false;
  }

  // Check explicit content
  if (!allowExplicit && explicit === true) {
    return false;
  }

  const lowerTitle = title.toLowerCase();
  const lowerArtist = artist?.toLowerCase() || '';
  const lowerAlbum = album?.toLowerCase() || '';

  // Check for non-official keywords in title
  if (hasNonOfficialKeywords(title)) {
    // Allow if it has official indicators that override
    const hasOverride = OFFICIAL_INDICATORS.some(indicator =>
      lowerTitle.includes(indicator.toLowerCase()) ||
      lowerArtist.includes(indicator.toLowerCase()) ||
      lowerAlbum.includes(indicator.toLowerCase())
    );
    if (!hasOverride) {
      return false;
    }
  }

  // Check for live versions
  if (!allowLive && (lowerTitle.includes('live') || lowerTitle.includes('concert'))) {
    // Allow if it's an official live album
    if (!lowerAlbum.includes('live') && !lowerAlbum.includes('concert')) {
      return false;
    }
  }

  // Check for acoustic versions
  if (!allowAcoustic && lowerTitle.includes('acoustic')) {
    return false;
  }

  // Check for instrumental versions
  if (!allowInstrumental && lowerTitle.includes('instrumental')) {
    return false;
  }

  // Check for remixes
  if (!allowOfficialRemix && lowerTitle.includes('remix')) {
    // Allow if official remix indicator present
    if (!lowerTitle.includes('official remix') && !lowerAlbum.includes('remix')) {
      return false;
    }
  }

  return true;
}

/**
 * Filters an array of tracks to only include official/quality tracks
 */
export function filterOfficialTracks<T extends {
  title: string;
  artist?: string;
  album?: string;
  explicit?: boolean;
  popularity?: number;
  durationSeconds?: number;
  duration?: number; // Alternative duration field
}>(
  tracks: T[],
  options: TrackFilterOptions = {}
): T[] {
  return tracks.filter(track => {
    const durationSec = track.durationSeconds ?? (track.duration ? track.duration / 1000 : undefined);
    return isOfficialTrack(
      track.title,
      track.artist,
      track.album,
      track.explicit,
      track.popularity,
      durationSec,
      options
    );
  });
}

/**
 * Scores a track for "officialness" - higher is more likely official
 */
export function scoreTrackOfficialness(
  title: string,
  artist?: string,
  album?: string,
  explicit?: boolean,
  popularity?: number
): number {
  let score = 50; // Base score
  const lowerTitle = title.toLowerCase();
  const lowerArtist = artist?.toLowerCase() || '';
  const lowerAlbum = album?.toLowerCase() || '';

  // Positive indicators
  if (hasOfficialIndicators(title)) score += 20;
  if (lowerAlbum.includes('official')) score += 15;
  if (lowerAlbum.includes('album') || lowerAlbum.includes('ep') || lowerAlbum.includes('single')) score += 10;
  if (typeof popularity === 'number' && popularity > 50) score += 15;
  if (typeof popularity === 'number' && popularity > 80) score += 10;
  if (explicit === false) score += 5; // Clean version often official

  // Negative indicators
  if (hasNonOfficialKeywords(title)) score -= 30;
  if (lowerTitle.includes('cover')) score -= 15;
  if (lowerTitle.includes('remix') && !lowerTitle.includes('official')) score -= 10;
  if (lowerTitle.includes('live') && !lowerAlbum.includes('live')) score -= 10;
  if (lowerTitle.includes('acoustic')) score -= 10;
  if (lowerTitle.includes('instrumental')) score -= 10;
  if (lowerTitle.includes('lyric')) score -= 15;
  if (lowerTitle.includes('visualizer')) score -= 15;

  return Math.max(0, Math.min(100, score));
}

/**
 * Sorts tracks by officialness score (highest first)
 */
export function sortByOfficialness<T extends {
  title: string;
  artist?: string;
  album?: string;
  explicit?: boolean;
  popularity?: number;
}>(
  tracks: T[]
): T[] {
  return [...tracks].sort((a, b) => {
    const scoreA = scoreTrackOfficialness(a.title, a.artist, a.album, a.explicit, a.popularity);
    const scoreB = scoreTrackOfficialness(b.title, b.artist, b.album, b.explicit, b.popularity);
    return scoreB - scoreA;
  });
}

/**
 * Default filter options for library imports
 */
export const DEFAULT_LIBRARY_FILTER_OPTIONS: TrackFilterOptions = {
  allowExplicit: true,
  allowLive: false,
  allowAcoustic: false,
  allowInstrumental: false,
  allowOfficialRemix: true,
  minPopularity: 10,
  maxDurationSeconds: 600,
};

/**
 * Strict filter options for curated content
 */
export const STRICT_LIBRARY_FILTER_OPTIONS: TrackFilterOptions = {
  allowExplicit: false,
  allowLive: false,
  allowAcoustic: false,
  allowInstrumental: false,
  allowOfficialRemix: false,
  minPopularity: 30,
  maxDurationSeconds: 480,
};