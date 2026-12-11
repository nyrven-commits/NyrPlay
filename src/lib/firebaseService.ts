import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { getFirebaseDb } from './firebase';
import { sanitizeHttpsUrl, sanitizeSafeText } from '../utils/profileCooldowns';
import type {
  CloudTasteProfile,
  CloudUserSettings,
  MixBars,
  MixEffectMode,
  MixEqMode,
  MixPresetId,
  MixTransitionConfig,
  MixVolumeCurve,
  Playlist,
  Track,
  UserProfile,
} from '../types/nyrplay';
import { BASE_WAVEFORM, INITIAL_PLAYLISTS, INITIAL_TRACKS } from '../data/catalog';

const COLLECTIONS = {
  tracks: 'tracks',
  playlists: 'playlists',
  profiles: 'profiles',
  userData: 'user_data',
  usernames: 'usernames',
} as const;

export interface CloudUserData {
  user_id: string;
  favorite_ids: string[];
  play_history: string[];
  playlists: Playlist[];
  taste_profile?: CloudTasteProfile;
  settings?: CloudUserSettings;
  updated_at?: string;
}

function recordFromSnapshot<T>(snapshot: DocumentSnapshot<DocumentData>): T {
  const data = snapshot.data() ?? {};
  return { ...data, id: (data as { id?: string }).id ?? snapshot.id } as T;
}

function isoFromTimestamp(value: unknown): unknown {
  if (value && typeof value === 'object' && 'toDate' in value) {
    const toDate = (value as { toDate?: () => Date }).toDate;
    if (typeof toDate === 'function') {
      return toDate.call(value).toISOString();
    }
  }
  return value;
}

function cleanUserId(userId: string): string {
  return (userId || '').trim();
}

function normalizeHandle(handle: string): string {
  return (handle || '').trim().replace(/^@+/, '').toLowerCase();
}

function isValidHandle(handle: string): boolean {
  return /^[a-z0-9._-]{2,32}$/.test(handle);
}

const VALID_MIX_PRESETS = new Set<MixPresetId>(['auto', 'fade', 'rise', 'blend']);
const VALID_MIX_VOLUMES = new Set<MixVolumeCurve>(['overlap', 'fade', 'cut', 'dip']);
const VALID_MIX_EQS = new Set<MixEqMode>(['end-bass-swap', 'mid-bass-swap', 'early-bass-swap', 'smooth-eq', 'off']);
const VALID_MIX_EFFECTS = new Set<MixEffectMode>(['low-pass', 'high-pass', 'echo-out', 'reverb-wash', 'off']);
const VALID_MIX_BARS = new Set<MixBars>([2, 4, 8, 16]);

function sanitizeCurvePoints(raw: unknown): Array<{ t: number; v: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pts = raw
    .slice(0, 9)
    .map((pt) => {
      if (!pt || typeof pt !== 'object') return null;
      const rec = pt as Record<string, unknown>;
      if (typeof rec.t !== 'number' || typeof rec.v !== 'number') return null;
      if (!Number.isFinite(rec.t) || !Number.isFinite(rec.v)) return null;
      return {
        t: Number(Math.max(0, Math.min(1, rec.t)).toFixed(3)),
        v: Number(Math.max(0, Math.min(1, rec.v)).toFixed(3)),
      };
    })
    .filter((p): p is { t: number; v: number } => p !== null)
    .sort((a, b) => a.t - b.t);
  return pts.length >= 2 ? pts : undefined;
}

function sanitizeCustomCurves(raw: unknown): MixTransitionConfig['customCurves'] | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const volumeIn = sanitizeCurvePoints(rec.volumeIn);
  const volumeOut = sanitizeCurvePoints(rec.volumeOut);
  const eq = sanitizeCurvePoints(rec.eq);
  const fx = sanitizeCurvePoints(rec.fx);
  if (!volumeIn && !volumeOut && !eq && !fx) return undefined;
  return {
    ...(volumeIn ? { volumeIn } : {}),
    ...(volumeOut ? { volumeOut } : {}),
    ...(eq ? { eq } : {}),
    ...(fx ? { fx } : {}),
  };
}

function sanitizeMixTransitionsForCloud(raw: unknown): Record<string, MixTransitionConfig> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, MixTransitionConfig> = {};
  let count = 0;
  for (const [k, val] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 200) break;
    const cleanKey = k.trim().slice(0, 160);
    if (!cleanKey || !val || typeof val !== 'object') continue;
    const cfg = val as Record<string, unknown>;
    const preset = VALID_MIX_PRESETS.has(cfg.preset as MixPresetId) ? (cfg.preset as MixPresetId) : 'auto';
    const bars = VALID_MIX_BARS.has(cfg.bars as MixBars) ? (cfg.bars as MixBars) : 4;
    const volumeCurve = VALID_MIX_VOLUMES.has(cfg.volumeCurve as MixVolumeCurve)
      ? (cfg.volumeCurve as MixVolumeCurve)
      : 'overlap';
    const eqMode = VALID_MIX_EQS.has(cfg.eqMode as MixEqMode) ? (cfg.eqMode as MixEqMode) : 'mid-bass-swap';
    const effectMode = VALID_MIX_EFFECTS.has(cfg.effectMode as MixEffectMode)
      ? (cfg.effectMode as MixEffectMode)
      : 'low-pass';
    const customCurves = sanitizeCustomCurves(cfg.customCurves);
    out[cleanKey] = {
      preset,
      bars,
      volumeCurve,
      eqMode,
      effectMode,
      ...(customCurves ? { customCurves } : {}),
    };
    count += 1;
  }
  return count > 0 ? out : undefined;
}

function sanitizePlaylistCoverForCloud(raw: unknown): string {
  const cover = String(raw || '').trim();
  if (!cover) return '';
  if (cover.startsWith('data:image/')) {
    return cover.length <= 65_000 ? cover : '';
  }
  return cover.slice(0, 2048);
}

function sanitizePlaylistForCloud(pl: Playlist): Playlist | null {
  if (!pl || typeof pl !== 'object' || typeof pl.id !== 'string' || !pl.id.trim()) {
    return null;
  }
  const mixTransitions = sanitizeMixTransitionsForCloud(pl.mixTransitions);
  return {
    id: pl.id.trim().slice(0, 120),
    name: String(pl.name || 'Untitled Mix').slice(0, 120),
    description: String(pl.description || '').slice(0, 300),
    cover: sanitizePlaylistCoverForCloud(pl.cover),
    trackIds: Array.isArray(pl.trackIds)
      ? pl.trackIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 500)
      : [],
    updatedLabel: String(pl.updatedLabel || 'Synced').slice(0, 64),
    ...(typeof pl.curated === 'boolean' ? { curated: pl.curated } : {}),
    ...(typeof pl.mixEnabled === 'boolean' ? { mixEnabled: pl.mixEnabled } : {}),
    ...(mixTransitions ? { mixTransitions } : {}),
  };
}

function sanitizeWeightMap(raw: unknown, maxEntries = 24): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries: Array<[string, number]> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = k.trim().slice(0, 80);
    if (!cleanKey || typeof v !== 'number' || !Number.isFinite(v)) continue;
    entries.push([cleanKey, Number(v.toFixed(3))]);
  }
  if (entries.length === 0) return undefined;
  entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function sanitizeCountMap(
  raw: unknown,
  maxEntries: number,
  maxValue: number
): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries: Array<[string, number]> = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) continue;
    const num = Math.floor(Number(value));
    if (!Number.isFinite(num) || num <= 0) continue;
    entries.push([cleanKey, Math.min(maxValue, num)]);
  }
  if (entries.length === 0) return undefined;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function sanitizeDailyHistory(raw: unknown, maxEntries: number): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries: Array<[string, number]> = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const num = Math.floor(Number(value));
    if (!Number.isFinite(num) || num <= 0) continue;
    entries.push([key, Math.min(86_400, num)]);
  }
  if (entries.length === 0) return undefined;
  // Keep the most recent days so long listening streaks survive the trim.
  entries.sort((a, b) => b[0].localeCompare(a[0]));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function sanitizeTasteForCloud(taste?: CloudTasteProfile | null): CloudTasteProfile | undefined {
  if (!taste) return undefined;
  const cleanList = (items: unknown, max: number): string[] =>
    Array.isArray(items)
      ? Array.from(
          new Set(
            items
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim().slice(0, 80))
              .filter(Boolean)
          )
        ).slice(0, max)
      : [];
  const topGenres = cleanList(taste.topGenres, 12);
  const topArtists = cleanList(taste.topArtists, 12);
  const topTokens = cleanList(taste.topTokens, 16);
  const moodTags = cleanList(taste.moodTags, 10);
  const skippedTrackIds = cleanList(taste.skippedTrackIds, 40);
  const artistWeights = sanitizeWeightMap(taste.artistWeights, 20);
  const genreWeights = sanitizeWeightMap(taste.genreWeights, 15);
  const categoryWeights = sanitizeWeightMap(taste.categoryWeights, 6);
  const vibe = typeof taste.vibe === 'string' ? taste.vibe.trim().slice(0, 64) : undefined;
  const rawTotal = Math.floor(Number(taste.totalListeningSec ?? 0));
  const totalListeningSec =
    Number.isFinite(rawTotal) && rawTotal > 0 ? Math.min(50_000_000, rawTotal) : undefined;
  const dailyListeningSec = sanitizeDailyHistory(taste.dailyListeningSec, 400);
  const trackPlayCounts = sanitizeCountMap(taste.trackPlayCounts, 300, 1_000_000);
  if (
    topGenres.length === 0 &&
    topArtists.length === 0 &&
    topTokens.length === 0 &&
    !artistWeights &&
    !genreWeights &&
    !categoryWeights &&
    !vibe &&
    !totalListeningSec &&
    !dailyListeningSec &&
    !trackPlayCounts
  ) {
    return undefined;
  }
  return {
    topGenres,
    topArtists,
    topTokens,
    ...(artistWeights ? { artistWeights } : {}),
    ...(genreWeights ? { genreWeights } : {}),
    ...(categoryWeights ? { categoryWeights } : {}),
    ...(moodTags.length > 0 ? { moodTags } : {}),
    ...(skippedTrackIds.length > 0 ? { skippedTrackIds } : {}),
    ...(vibe ? { vibe } : {}),
    ...(totalListeningSec ? { totalListeningSec } : {}),
    ...(dailyListeningSec ? { dailyListeningSec } : {}),
    ...(trackPlayCounts ? { trackPlayCounts } : {}),
    updatedAt: typeof taste.updatedAt === 'string' ? taste.updatedAt : new Date().toISOString(),
  };
}

/** Cloud catalog docs only store catalog metadata, so restore the fields the
 * renderer and audio engine require (waveform, chords, lyrics, plays). */
function normalizeCloudTrack(track: Track): Track {
  const category = typeof track.category === 'string' && track.category ? track.category : 'Official Musik';
  const categories =
    Array.isArray(track.categories) && track.categories.length > 0
      ? track.categories
      : [category];
  return {
    ...track,
    category,
    categories,
    waveform:
      Array.isArray(track.waveform) && track.waveform.length > 0
        ? track.waveform
        : BASE_WAVEFORM,
    chordNotes:
      Array.isArray(track.chordNotes) && track.chordNotes.length > 0
        ? track.chordNotes
        : [220, 261.63, 329.63, 392, 523.25],
    lyrics: Array.isArray(track.lyrics) ? track.lyrics : [],
    plays: Number.isFinite(track.plays) ? track.plays : 0,
    bpm: Number.isFinite(track.bpm) && track.bpm > 0 ? track.bpm : 120,
    year: String(track.year || ''),
    addedAt: typeof track.addedAt === 'string' ? track.addedAt : '',
  };
}

/** Cloud catalog fetch. Returns [] when empty or unavailable so local/playback stay distinct. */
export async function fetchFirebaseTracks(maxCount = 150): Promise<Track[]> {
  const db = getFirebaseDb();
  if (!db) return [];
  try {
    const q = query(collection(db, COLLECTIONS.tracks), limit(maxCount));
    const snapshot = await getDocs(q);
    if (snapshot.empty) return [];
    return snapshot.docs.map((item) => normalizeCloudTrack(recordFromSnapshot<Track>(item)));
  } catch (error) {
    console.warn('Firebase tracks fetch failed', error);
    return [];
  }
}

function sanitizeTrackForCloud(track: Track): Record<string, unknown> | null {
  if (!track || typeof track.id !== 'string' || !track.id.trim()) return null;
  if (track.localUrl) return null;
  const id = track.id.trim().slice(0, 128);
  if (!/^[A-Za-z0-9_-]{3,128}$/.test(id)) return null;
  const validCategories = new Set(['Official Musik', 'Musik Viral Indo', 'Musik Viral Barat']);
  const categories = Array.isArray(track.categories)
    ? track.categories.filter((c) => validCategories.has(c)).slice(0, 3)
    : [];
  const category = track.category && validCategories.has(track.category)
    ? track.category
    : (categories[0] ?? 'Official Musik');
  return {
    id,
    videoId: String(track.videoId || id).slice(0, 128),
    title: String(track.title || '').slice(0, 240),
    artist: String(track.artist || '').slice(0, 200),
    artistId: String(track.artistId || '').slice(0, 160),
    album: String(track.album || '').slice(0, 200),
    albumId: String(track.albumId || '').slice(0, 160),
    durationSec: Number.isFinite(track.durationSec) ? Math.max(0, Math.round(track.durationSec)) : 0,
    durationLabel: String(track.durationLabel || '00:00').slice(0, 20),
    year: String(track.year || '').slice(0, 12),
    cover: String(track.cover || '').slice(0, 2048),
    genre: String(track.genre || '').slice(0, 80),
    category,
    categories: categories.length > 0 ? categories : [category],
    explicit: Boolean(track.explicit),
    format: String(track.format || 'AAC').slice(0, 20),
    sampleRate: String(track.sampleRate || '48 kHz').slice(0, 24),
    bitDepth: String(track.bitDepth || '16-bit').slice(0, 24),
    sourceType: String(track.sourceType || 'Music Service').slice(0, 48),
    verifiedArtist: Boolean(track.verifiedArtist ?? true),
    updated_at: serverTimestamp(),
  };
}

const knownCloudTrackIds = new Set<string>();

export async function upsertCloudCatalogTracks(tracks: Track[]): Promise<number> {
  const db = getFirebaseDb();
  if (!db || !Array.isArray(tracks) || tracks.length === 0) return 0;
  const sanitized = tracks
    .map(sanitizeTrackForCloud)
    .filter((item): item is Record<string, unknown> => {
      if (!item) return false;
      const tid = String(item.id || '');
      return Boolean(tid && !knownCloudTrackIds.has(tid));
    })
    .slice(0, 30);
  if (sanitized.length === 0) return 0;
  let written = 0;
  await Promise.all(
    sanitized.map(async (payload) => {
      const tid = String(payload.id);
      const ref = doc(db, COLLECTIONS.tracks, tid);
      try {
        const existing = await getDoc(ref);
        if (existing.exists()) {
          knownCloudTrackIds.add(tid);
          return;
        }
        await setDoc(ref, payload);
        knownCloudTrackIds.add(tid);
        written += 1;
      } catch {
        // non-fatal background sync
      }
    })
  );
  return written;
}

export async function fetchFirebasePlaylists(): Promise<Playlist[]> {
  const db = getFirebaseDb();
  if (!db) return INITIAL_PLAYLISTS;
  try {
    const snapshot = await getDocs(collection(db, COLLECTIONS.playlists));
    if (snapshot.empty) return INITIAL_PLAYLISTS;
    return snapshot.docs.map((item) => recordFromSnapshot<Playlist>(item));
  } catch (error) {
    console.warn('Firebase playlists fetch failed', error);
    return INITIAL_PLAYLISTS;
  }
}

export async function fetchProfileFromFirebase(userId: string): Promise<Partial<UserProfile> | null> {
  const uid = cleanUserId(userId);
  if (!uid) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  try {
    const snapshot = await getDoc(doc(db, COLLECTIONS.profiles, uid));
    if (!snapshot.exists()) return null;
    const data = snapshot.data() ?? {};
    const validVibes = new Set(['Late Night Synth', 'Focus Flow', 'Morning Coffee', 'Audiophile Pure']);
    const result: Partial<UserProfile> = {};
    if (typeof data.name === 'string' && data.name.trim()) {
      result.name = sanitizeSafeText(data.name, 120);
    }
    if (typeof data.username === 'string' && data.username.trim()) {
      result.username = sanitizeSafeText(data.username, 64);
    }
    if (typeof data.email === 'string' && data.email.trim()) result.email = data.email.trim();
    if (typeof data.bio === 'string') result.bio = sanitizeSafeText(data.bio, 500);
    if (typeof data.avatar === 'string' && data.avatar.trim()) {
      const safeAvatar = sanitizeHttpsUrl(data.avatar);
      if (safeAvatar) result.avatar = safeAvatar;
    }
    if (typeof data.avatarFileId === 'string' && data.avatarFileId.trim()) {
      result.avatarFileId = sanitizeSafeText(data.avatarFileId, 160);
    }
    if (data.avatarUpdatedAt !== undefined) {
      const iso = isoFromTimestamp(data.avatarUpdatedAt);
      result.avatarUpdatedAt = typeof iso === 'string' ? iso : null;
    }
    if (data.nameUpdatedAt !== undefined) {
      const iso = isoFromTimestamp(data.nameUpdatedAt);
      result.nameUpdatedAt = typeof iso === 'string' ? iso : null;
    }
    if (data.usernameUpdatedAt !== undefined) {
      const iso = isoFromTimestamp(data.usernameUpdatedAt);
      result.usernameUpdatedAt = typeof iso === 'string' ? iso : null;
    }
    if (typeof data.streakDays === 'number' && Number.isFinite(data.streakDays)) {
      result.streakDays = data.streakDays;
    }
    if (typeof data.tier === 'string' && data.tier.trim()) result.tier = sanitizeSafeText(data.tier, 64);
    if (typeof data.vibe === 'string' && validVibes.has(data.vibe)) {
      result.vibe = data.vibe as UserProfile['vibe'];
    }
    if (typeof data.publicProfile === 'boolean') result.publicProfile = data.publicProfile;
    if (typeof data.shareActivity === 'boolean') result.shareActivity = data.shareActivity;
    if (typeof data.weeklyRecap === 'boolean') result.weeklyRecap = data.weeklyRecap;
    return result;
  } catch (error) {
    console.warn('Firebase profile fetch failed', error);
    return null;
  }
}

export async function saveProfileToFirebase(
  userId: string,
  profile: UserProfile,
  options?: { changedFields?: { avatar?: boolean; name?: boolean; username?: boolean } }
): Promise<boolean> {
  const uid = cleanUserId(userId);
  if (!uid) return false;
  const db = getFirebaseDb();
  if (!db) return false;

  const safeAvatar = sanitizeHttpsUrl(profile.avatar);
  const payload: Record<string, unknown> = {
    name: sanitizeSafeText(String(profile.name || ''), 120),
    username: sanitizeSafeText(String(profile.username || ''), 64),
    email: sanitizeSafeText(String(profile.email || ''), 254),
    bio: sanitizeSafeText(String(profile.bio || ''), 500),
    avatar: safeAvatar,
    streakDays: Number.isFinite(profile.streakDays) ? profile.streakDays : 0,
    tier: sanitizeSafeText(String(profile.tier || 'FREE LISTENER'), 64) || 'FREE LISTENER',
    vibe: sanitizeSafeText(String(profile.vibe || 'Late Night Synth'), 64) || 'Late Night Synth',
    publicProfile: Boolean(profile.publicProfile),
    shareActivity: Boolean(profile.shareActivity),
    weeklyRecap: Boolean(profile.weeklyRecap),
    updated_at: serverTimestamp(),
  };
  if (typeof profile.avatarFileId === 'string' && profile.avatarFileId.trim()) {
    payload.avatarFileId = sanitizeSafeText(profile.avatarFileId, 160);
  }
  const changed = options?.changedFields;
  if (changed?.avatar && safeAvatar) {
    payload.avatarUpdatedAt = serverTimestamp();
  }
  if (changed?.name) {
    payload.nameUpdatedAt = serverTimestamp();
  }
  if (changed?.username) {
    payload.usernameUpdatedAt = serverTimestamp();
  }
  try {
    await setDoc(doc(db, COLLECTIONS.profiles, uid), payload, { merge: true });
    return true;
  } catch (error) {
    console.warn('Firebase profile save failed', error);
    return false;
  }
}

export async function saveUserDataToFirebase(
  userId: string,
  favorites: string[],
  history: string[],
  playlists: Playlist[] = [],
  tasteProfile?: CloudTasteProfile | null
): Promise<boolean> {
  const uid = cleanUserId(userId);
  if (!uid) return false;
  const db = getFirebaseDb();
  if (!db) return false;

  const sanitizedPlaylists = playlists
    .filter((pl) => !pl.curated)
    .map(sanitizePlaylistForCloud)
    .filter((pl): pl is Playlist => pl !== null)
    .slice(0, 100);
  const sanitizedTaste = sanitizeTasteForCloud(tasteProfile);

  const payload: Record<string, unknown> = {
    user_id: uid,
    favorite_ids: favorites.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 1000),
    play_history: history.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 200),
    playlists: sanitizedPlaylists,
    updated_at: serverTimestamp(),
  };
  if (sanitizedTaste) {
    payload.taste_profile = sanitizedTaste;
  }

  try {
    await setDoc(doc(db, COLLECTIONS.userData, uid), payload, { merge: true });
    return true;
  } catch (error) {
    console.warn('Firebase user data save failed', error);
    return false;
  }
}

export async function fetchUserDataFromFirebase(userId: string): Promise<CloudUserData | null> {
  const uid = cleanUserId(userId);
  if (!uid) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  try {
    const snapshot = await getDoc(doc(db, COLLECTIONS.userData, uid));
    if (!snapshot.exists()) return null;
    const data = snapshot.data();
    const rawPlaylists = Array.isArray(data.playlists) ? (data.playlists as Playlist[]) : [];
    const playlists = rawPlaylists
      .map(sanitizePlaylistForCloud)
      .filter((pl): pl is Playlist => pl !== null);
    const taste = sanitizeTasteForCloud(data.taste_profile as CloudTasteProfile | undefined);
    const settings = (data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings))
      ? (data.settings as CloudUserSettings)
      : undefined;

    return {
      user_id: typeof data.user_id === 'string' ? data.user_id : uid,
      favorite_ids: Array.isArray(data.favorite_ids) ? (data.favorite_ids as string[]) : [],
      play_history: Array.isArray(data.play_history) ? (data.play_history as string[]) : [],
      playlists,
      ...(taste ? { taste_profile: taste } : {}),
      ...(settings ? { settings } : {}),
      updated_at: isoFromTimestamp(data.updated_at) as string | undefined,
    };
  } catch (error) {
    console.warn('Firebase user data fetch failed', error);
    return null;
  }
}

export async function saveUserSettingsToFirebase(
  userId: string,
  settings: CloudUserSettings
): Promise<boolean> {
  const uid = cleanUserId(userId);
  if (!uid) return false;
  const db = getFirebaseDb();
  if (!db) return false;

  const payload: Record<string, unknown> = {
    user_id: uid,
    settings,
    updated_at: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, COLLECTIONS.userData, uid), payload, { merge: true });
    return true;
  } catch (error) {
    console.warn('Firebase user settings save failed', error);
    return false;
  }
}

export interface CloudUserSettingsResult {
  ok: boolean;
  settings: CloudUserSettings | null;
}

export async function fetchUserSettingsFromFirebase(
  userId: string
): Promise<CloudUserSettingsResult> {
  const uid = cleanUserId(userId);
  if (!uid) return { ok: false, settings: null };
  const db = getFirebaseDb();
  if (!db) return { ok: false, settings: null };
  try {
    const snapshot = await getDoc(doc(db, COLLECTIONS.userData, uid));
    if (!snapshot.exists()) return { ok: true, settings: null };
    const data = snapshot.data();
    const settings = (data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings))
      ? (data.settings as CloudUserSettings)
      : null;
    return { ok: true, settings };
  } catch (error) {
    console.warn('Firebase user settings fetch failed', error);
    return { ok: false, settings: null };
  }
}

export async function checkCloudUsernameAvailable(
  username: string,
  currentUid?: string
): Promise<boolean | null> {
  const handle = normalizeHandle(username);
  if (!isValidHandle(handle)) return false;
  const db = getFirebaseDb();
  if (!db) return null;
  try {
    const snapshot = await getDoc(doc(db, COLLECTIONS.usernames, handle));
    if (!snapshot.exists()) return true;
    const owner = snapshot.data()?.uid;
    return typeof owner === 'string' && owner === cleanUserId(currentUid || '');
  } catch {
    return null;
  }
}

export async function claimCloudUsername(
  username: string,
  userId: string,
  displayHandle?: string
): Promise<boolean> {
  const uid = cleanUserId(userId);
  const handle = normalizeHandle(username);
  if (!uid || !isValidHandle(handle)) return false;
  const db = getFirebaseDb();
  if (!db) return false;
  try {
    const ref = doc(db, COLLECTIONS.usernames, handle);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const owner = existing.data()?.uid;
      if (owner && owner !== uid) return false;
    }
    await setDoc(ref, {
      uid,
      username: (displayHandle || `@${handle}`).slice(0, 64),
      updated_at: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.warn('Cloud username claim failed', error);
    return false;
  }
}

export async function releaseCloudUsername(username: string, userId: string): Promise<void> {
  const uid = cleanUserId(userId);
  const handle = normalizeHandle(username);
  if (!uid || !isValidHandle(handle)) return;
  const db = getFirebaseDb();
  if (!db) return;
  try {
    const ref = doc(db, COLLECTIONS.usernames, handle);
    const existing = await getDoc(ref);
    if (existing.exists() && existing.data()?.uid === uid) {
      await deleteDoc(ref);
    }
  } catch {
    // non-fatal cleanup
  }
}
