export type AppView =
  | 'home'
  | 'search'
  | 'community'
  | 'collection'
  | 'playlists'
  | 'artist'
  | 'lyrics'
  | 'settings'
  | 'profile'
  | 'auth-signin'
  | 'auth-signin-otp'
  | 'auth-register';

export type CollectionTab =
  | 'All Songs'
  | 'Albums'
  | 'Artists'
  | 'Genres'
  | 'Favorites'
  | 'Recently Played';


export type AppLanguage = 'id' | 'en' | 'ja' | 'ko' | 'zh' | 'es' | 'fr' | 'de' | 'pt' | 'ar';

export type SettingsTab =
  | 'appearance'
  | 'background'
  | 'animation'
  | 'audio'
  | 'equalizer'
  | 'sound-effects'
  | 'lyrics'
  | 'playback'
  | 'library'
  | 'integrations'
  | 'language'
  | 'about-nyrven'
  | 'support';

export interface LyricLine {
  timeSec: number;
  text: string;
  translation?: string;
}

export type MusicCategory = 'Official Musik' | 'Musik Viral Indo' | 'Musik Viral Barat';

export interface Track {
  id: string;
  videoId?: string;
  title: string;
  artist: string;
  artistId?: string;
  album: string;
  albumId: string;
  durationSec: number;
  durationLabel: string;
  format: 'FLAC' | 'ALAC' | 'WAV' | 'MP3' | 'OPUS' | 'AAC';
  sampleRate: string;
  bitDepth: string;
  sourceType: 'Local FLAC' | 'Imported' | 'Studio Master' | 'Music Service';
  genre: string;
  category?: MusicCategory;
  categories?: MusicCategory[];
  verifiedArtist?: boolean;
  offlineCached?: boolean;
  bpm: number;
  cover: string;
  localUrl?: string;
  streamUrl?: string;
  year?: string;
  explicit?: boolean;
  waveform: number[];
  chordNotes: number[];
  lyrics: LyricLine[];
  addedAt: string;
  plays: number;
  score?: number;
  reasons?: string[];
}

export interface ArtistSummary {
  id: string;
  name: string;
  cover: string;
  description?: string;
  subscribers?: string;
  monthlyListeners?: string;
  trackCount?: number;
  tracksInLibrary?: number;
  harvestedAt?: number;
}

export interface AlbumSummary {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  year: string;
  cover: string;
  trackCount: number;
  albumType?: string;
  tracks?: Track[];
}

export interface MusicPlaylistSummary {
  id: string;
  title: string;
  author: string;
  cover: string;
  trackCount: number;
}

export interface SearchResponse {
  query: string;
  category?: string;
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  playlists: MusicPlaylistSummary[];
  primaryArtist: ArtistSummary | null;
  harvest: HarvestHandle | null;
  librarySize: number;
  newInSearch: number;
}

export interface SearchSuggestResponse {
  query: string;
  category: string;
  suggestions: string[];
  tracks: Track[];
}

export interface HarvestHandle {
  jobId: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'fresh' | string;
  artistId: string;
  reused?: boolean;
  trackCount?: number;
}

export interface HarvestJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: string;
  artistId: string;
  artistName: string;
  albumsDone: number;
  albumsTotal: number;
  newTracks: number;
  existingTracks: number;
  trackCount?: number;
  currentAlbum?: string;
  errors?: string[];
  error?: string;
  durationSec?: number;
}

export interface AiInsights {
  interactionCount: number;
  trackCount: number;
  modelGeneration: number;
  kindCounts: Record<string, number>;
  topTokens: { token: string; weight: number }[];
  topArtists: { id: string; name: string; cover: string; weight: number }[];
  recentQueries: string[];
  recommendationMode: string;
}

export interface UpdateCheck {
  current: string;
  latest: string;
  updateAvailable: boolean;
  mandatory?: boolean;
  notes: string[];
  publishedAt?: string;
  platforms?: Record<string, { url?: string; signature?: string } | string>;
  releaseUrl?: string;
  source: string;
  checkedAt: number;
}

export interface SetupStatus {
  installed: boolean;
  hasAccount: boolean;
  authenticated: boolean;
  account: { id: string; name: string; email: string; createdAt: number } | null;
  appVersion: string;
  needsSetup: boolean;
  hasFirebaseProfile?: boolean;
  legacyAuthEnabled?: boolean;
}

export type AuthSessionMode = 'online' | 'offline';

export interface BridgeUserProfile {
  firebaseUid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  legacyAccountId: string | null;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number | null;
}

export interface AlbumTrackRow {
  title: string;
  duration: string;
  durationSec: number;
  bpm: number;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  year: string;
  trackCount: number;
  badge: string;
  cover: string;
  genre: string;
  category: 'Albums' | 'Singles & EPs';
  tracks: AlbumTrackRow[];
}

export type MixPresetId = 'auto' | 'fade' | 'rise' | 'blend';
export type MixVolumeCurve = 'overlap' | 'fade' | 'cut' | 'dip';
export type MixEqMode = 'end-bass-swap' | 'mid-bass-swap' | 'early-bass-swap' | 'smooth-eq' | 'off';
export type MixEffectMode = 'low-pass' | 'high-pass' | 'echo-out' | 'reverb-wash' | 'off';
export type MixBars = 2 | 4 | 8 | 16;

export interface MixCurvePoint {
  t: number; // 0..1 normalized time
  v: number; // 0..1 normalized amplitude
}

export interface MixCustomCurves {
  volumeIn?: MixCurvePoint[];
  volumeOut?: MixCurvePoint[];
  eq?: MixCurvePoint[];
  fx?: MixCurvePoint[];
}

export interface MixTransitionConfig {
  preset: MixPresetId;
  bars: MixBars;
  volumeCurve: MixVolumeCurve;
  eqMode: MixEqMode;
  effectMode: MixEffectMode;
  customCurves?: MixCustomCurves;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  cover: string;
  trackIds: string[];
  updatedLabel: string;
  curated?: boolean;
  mixEnabled?: boolean;
  mixTransitions?: Record<string, MixTransitionConfig>;
}

export type ThemePresetId =
  | 'midnight-violet'
  | 'lavender-mist'
  | 'obsidian-neon'
  | 'cyber-aurora';

export type ThemeMode = 'dark' | 'light' | 'amoled' | 'system';
export type MaterialStyle = 'liquid-glass' | 'solid' | 'high-contrast';
export type CornerRadiusMode = 'sharp' | 'balanced' | 'pill';
export type UIDensityMode = 'compact' | 'standard' | 'airy';

export interface AppearanceSettings {
  themePreset: ThemePresetId;
  themeMode: ThemeMode;
  materialStyle: MaterialStyle;
  accentColor: string;
  cornerRadius: CornerRadiusMode;
  uiDensity: UIDensityMode;
  blurIntensity: number;
  glassOpacity: number;
  adaptiveLiquidMotion: boolean;
  specularEdgeHighlight: boolean;
  hardwareAcceleration: boolean;
  bgSource: 'album-adaptive' | 'mesh-gradient' | 'custom-wallpaper' | 'pure-obsidian';
  bgPackIndex: number;
  artworkBlur: number;
  colorSaturation: number;
  ambientGrain: number;
  dynamicTrackCrossfade: boolean;
  dimWhenUnfocused: boolean;
  motionProfile: 'fluid-120' | 'balanced' | 'reduced';
  pageTransitionMs: number;
  orbDriftSpeed: number;
  waveform60fps: boolean;
  coverHoverLift: boolean;
  reduceMotionOnBattery: boolean;
  robotEyesPlayer: boolean;
  language: AppLanguage;
}

export interface AudioSettings {
  outputDevice: string;
  sampleRate: '48 kHz / 24-bit' | '96 kHz / 24-bit' | '192 kHz / 32-bit';
  wasapiExclusive: boolean;
  gaplessPlayback: boolean;
  replayGain: boolean;
  eqEnabled: boolean;
  eqPreset: string;
  eqBands: number[]; // 10 values 0..100 (50 is 0dB)
  fxMode: 'slowed' | 'fast' | 'normal';
  speed: number; // 0.50 .. 1.75
  pitch: number; // -12 .. +12 semitones
  reverb: number; // 0 .. 100
  linkSpeedPitch: boolean;
  keepFxAcrossTracks: boolean;
  atmosphericReverb: boolean;
  crossfadeSec: number;
  stereoWidener: number;
  subBassWarmth: number;
  spatialHrtf: boolean;
  silenceTrimmer: boolean;
  karaokeMode: boolean;
}

export interface LyricsSettings {
  syncMode: 'word' | 'line' | 'static';
  fontSize: 'compact' | 'standard' | 'cinema';
  autoFetchLrc: boolean;
  clickLineToSeek: boolean;
  showTranslation: boolean;
  alignment: 'left' | 'center';
  offsetSec: number;
}

export interface PlaybackSettings {
  startupBehavior: 'resume' | 'paused' | 'daily-mix';
  startupBehaviorExplicit?: boolean;
  skipStepSec: 5 | 10 | 15 | 30;
  globalMediaKeys: boolean;
  preventSleep: boolean;
  sleepTimerTarget: string | null; // ISO datetime string or null
  scheduledMixStart: string | null;
}

export interface LibrarySettings {
  watchedFolders: { id: string; path: string; count: number; active: boolean }[];
  autoScanOnStartup: boolean;
  ignoreUnder15s: boolean;
}

export interface IntegrationsSettings {
  ytmConnected: boolean;
  ytmAccountName: string;
  syncYtmLiked: boolean;
  highBitrateYtm: boolean;
  discordRpc: boolean;
  lastFmScrobble: boolean;
  windowsSmtc: boolean;
  importSource: 'spotify' | 'ytm';
  importUrl: string;
  ytmApiBridgeUrl: string;
}

export interface CloudTasteProfile {
  topGenres: string[];
  topArtists: string[];
  topTokens: string[];
  artistWeights?: Record<string, number>;
  genreWeights?: Record<string, number>;
  categoryWeights?: Record<string, number>;
  moodTags?: string[];
  skippedTrackIds?: string[];
  vibe?: string;
  updatedAt?: string;
  totalListeningSec?: number;
  dailyListeningSec?: Record<string, number>;
  trackPlayCounts?: Record<string, number>;
}

export interface CloudUserSettings {
  appearance?: Partial<AppearanceSettings>;
  audio?: Partial<AudioSettings>;
  lyrics?: Partial<LyricsSettings>;
  playback?: Partial<PlaybackSettings>;
  library?: Partial<LibrarySettings>;
  integrations?: Partial<IntegrationsSettings>;
  updatedAt?: string;
}

export interface UserProfile {
  name: string;
  username: string;
  email: string;
  bio: string;
  avatar: string;
  avatarFileId?: string;
  avatarUpdatedAt?: string | null;
  nameUpdatedAt?: string | null;
  usernameUpdatedAt?: string | null;
  streakDays: number;
  tier: string;
  vibe: 'Late Night Synth' | 'Focus Flow' | 'Morning Coffee' | 'Audiophile Pure';
  publicProfile: boolean;
  shareActivity: boolean;
  weeklyRecap: boolean;
}

export interface ChatMessage {
  id: string;
  channel: 'general' | 'synthwave-room' | 'audio-gear';
  uid?: string;
  author: string;
  tier: string;
  isAdmin?: boolean;
  avatar: string;
  text: string;
  createdAt: number;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  time: string;
  read: boolean;
  icon: string;
}

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  variant: 'success' | 'info' | 'warning' | 'error';
}

export interface AlertConfig {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
}
