import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from '../audio/synthAudioEngine';
import { getOnAccentColor, mixHex, normalizeHex } from '../utils/color';
import { applyAccentCssVars, persistAccentHex } from '../utils/accentBootstrap';
import { getCBFRecommendations } from '../utils/recommendationEngine';
import { artistKeyOf, detectTrackScene, pickNextSmartShuffleTrack } from '../utils/smartShuffle';
import { MIX_PRESETS, mixTransitionKey, transitionDurationSec } from '../utils/mixEngine';
import { LIKED_PLAYLIST_ID, syncLikedSongsPlaylist } from '../utils/likedPlaylist';
import { shuffleTrackIds } from '../utils/playlistShuffle';
import {
  computeStreakDays,
  isAdminEmail,
  localDateKey,
  resolveListeningTier,
  type ResolvedListeningTier,
} from '../utils/listeningTiers';
import {
  LANGUAGE_OPTIONS,
  getSavedLanguage,
  normalizeLanguage,
  persistLanguage,
  translate,
  type TranslationKey,
} from '../i18n/translations';
import {
  publishGlobalChatMessage,
  subscribeChatCooldown,
  subscribeGlobalChat,
  type ChatConnectionStatus,
} from '../lib/realtimeChat';
import {
  AVATAR_COOLDOWN_MS,
  CHAT_COOLDOWN_MS,
  DISPLAY_NAME_COOLDOWN_MS,
  USERNAME_COOLDOWN_MS,
  formatCountdownMMSS,
  formatRemainingDurationId,
  getCooldownStatus,
  sanitizeHttpsUrl,
  sanitizeSafeText,
} from '../utils/profileCooldowns';
import { useHeadsetAutoPause } from '../hooks/useHeadsetAutoPause';
import {
  censorChatMessage,
  inspectDisplayName,
  inspectUsername,
} from '../lib/badwords';
import { registerFuzzyTracks } from '../lib/fuzzySearch';
import {
  api,
  ApiError,
  karaokeStreamUrlFor,
  setActiveAccountUid,
  type KaraokeModelStatus,
} from '../lib/api';
import {
  loginWithFirebaseAndOtp,
  revalidateActiveSession,
  saveOfflineProfileCache,
  signOutUnifiedSession,
  type PendingProfileSync,
} from '../lib/authLifecycle';
import {
  checkCloudUsernameAvailable,
  claimCloudUsername,
  fetchFirebaseTracks,
  fetchProfileFromFirebase,
  fetchUserDataFromFirebase,
  fetchUserSettingsFromFirebase,
  releaseCloudUsername,
  saveProfileToFirebase,
  saveUserDataToFirebase,
  saveUserSettingsToFirebase,
  upsertCloudCatalogTracks,
} from '../lib/firebaseService';
import {
  getFirebaseTokenStatus,
  onFirebaseAuthStateChanged,
} from '../lib/firebaseAuth';
import {
  isTauri,
  minimizeDesktopWindow,
  toggleDesktopFullscreen,
  closeDesktopWindow,
  returnToSetupWindow,
  restartDesktopApp,
} from '../lib/desktop';
import { filterOfficialTracks, DEFAULT_LIBRARY_FILTER_OPTIONS } from '../lib/trackFilter';
import { BASE_WAVEFORM, EQ_PRESETS, IMAGES } from '../data/catalog';
import type {
  AiInsights,
  AlertConfig,
  AppLanguage,
  AppearanceSettings,
  AppView,
  AudioSettings,
  AuthSessionMode,
  BridgeUserProfile,
  ChatMessage,
  CloudTasteProfile,
  CloudUserSettings,
  CollectionTab,
  IntegrationsSettings,
  LibrarySettings,
  LyricsSettings,
  MixPresetId,
  MixTransitionConfig,
  MusicCategory,
  NotificationItem,
  PlaybackSettings,
  Playlist,
  SettingsTab,
  ToastItem,
  Track,
  UserProfile,
} from '../types/nyrplay';
import logo from '../assets/images/nyrplay-logo.png';

export interface InitialAuthContext {
  mode: AuthSessionMode;
  profile: BridgeUserProfile;
  hasUnlinkedLegacyAccount?: boolean;
}

export type ActiveModal =
  | { type: 'create-playlist' }
  | { type: 'edit-playlist'; playlistId: string }
  | { type: 'import-music' }
  | { type: 'add-songs'; playlistId: string }
  | { type: 'add-track-to-playlist'; trackId: string }
  | { type: 'mix-editor'; playlistId: string; fromTrackId: string; toTrackId: string }
  | { type: 'track-details'; trackId: string }
  | { type: 'mini-player' }
  | { type: 'sleep-timer' }
  | { type: 'custom-accent' }
  | { type: 'karaoke-model-download' }
  | { type: 'add-karaoke-music' }
  | { type: 'tier-guide' }
  | { type: 'playlist-importing'; source: 'spotify' | 'ytm'; url: string };

export interface KaraokeActiveJob {
  videoId: string;
  trackId: string;
  title: string;
  artist: string;
  cover: string;
  status: 'processing' | 'failed';
  progress: number;
  stage: string;
  error?: string;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  themePreset: 'midnight-violet',
  themeMode: 'dark',
  materialStyle: 'liquid-glass',
  accentColor: '#7C3AED',
  cornerRadius: 'balanced',
  uiDensity: 'standard',
  blurIntensity: 65,
  glassOpacity: 75,
  adaptiveLiquidMotion: true,
  specularEdgeHighlight: true,
  hardwareAcceleration: true,
  bgSource: 'album-adaptive',
  bgPackIndex: 0,
  artworkBlur: 72,
  colorSaturation: 135,
  ambientGrain: 20,
  dynamicTrackCrossfade: true,
  dimWhenUnfocused: true,
  motionProfile: 'fluid-120',
  pageTransitionMs: 240,
  orbDriftSpeed: 1.0,
  waveform60fps: true,
  coverHoverLift: true,
  reduceMotionOnBattery: false,
  robotEyesPlayer: true,
  language: getSavedLanguage(),
};

export const DEFAULT_AUDIO: AudioSettings = {
  outputDevice: 'System Default Audio',
  sampleRate: '48 kHz / 24-bit',
  wasapiExclusive: false,
  gaplessPlayback: true,
  replayGain: false,
  eqEnabled: true,
  eqPreset: 'Synthwave',
  eqBands: EQ_PRESETS[0].curve,
  fxMode: 'normal',
  speed: 1.0,
  pitch: 0.0,
  reverb: 25,
  linkSpeedPitch: true,
  keepFxAcrossTracks: true,
  atmosphericReverb: true,
  crossfadeSec: 4.5,
  stereoWidener: 35,
  subBassWarmth: 50,
  spatialHrtf: true,
  silenceTrimmer: true,
  karaokeMode: false,
};

export const DEFAULT_LYRICS: LyricsSettings = {
  syncMode: 'word',
  fontSize: 'standard',
  autoFetchLrc: true,
  clickLineToSeek: true,
  showTranslation: false,
  alignment: 'left',
  offsetSec: 0,
};

export const DEFAULT_PLAYBACK: PlaybackSettings = {
  startupBehavior: 'paused',
  startupBehaviorExplicit: false,
  skipStepSec: 10,
  globalMediaKeys: true,
  preventSleep: true,
  sleepTimerTarget: null,
  scheduledMixStart: null,
};

export const DEFAULT_LIBRARY: LibrarySettings = {
  watchedFolders: [],
  autoScanOnStartup: true,
  ignoreUnder15s: true,
};

export const DEFAULT_INTEGRATIONS: IntegrationsSettings = {
  ytmConnected: false,
  ytmAccountName: '',
  syncYtmLiked: true,
  highBitrateYtm: true,
  discordRpc: false,
  lastFmScrobble: false,
  windowsSmtc: true,
  importSource: 'ytm',
  importUrl: '',
  ytmApiBridgeUrl: 'http://127.0.0.1:8797',
};

interface SettingsSnapshot {
  appearance: AppearanceSettings;
  audio: AudioSettings;
  lyrics: LyricsSettings;
  playback: PlaybackSettings;
  library: LibrarySettings;
  integrations: IntegrationsSettings;
}

function serializeSettingsSnapshot(snapshot: SettingsSnapshot): string {
  return JSON.stringify({
    appearance: snapshot.appearance,
    audio: snapshot.audio,
    lyrics: snapshot.lyrics,
    playback: snapshot.playback,
    library: snapshot.library,
    integrations: snapshot.integrations,
  });
}

export const DEFAULT_PROFILE: UserProfile = {
  name: 'Listener',
  username: '@local',
  email: '',
  bio: 'A private, local-first listener. Your music stays on this device.',
  avatar: logo,
  avatarFileId: undefined,
  streakDays: 0,
  tier: 'LOCAL LISTENER',
  vibe: 'Late Night Synth',
  publicProfile: false,
  shareActivity: false,
  weeklyRecap: false,
};

const EMPTY_TRACK: Track = {
  id: '',
  title: 'Nothing playing yet',
  artist: 'Search for music to begin',
  album: '',
  albumId: '',
  durationSec: 0,
  durationLabel: '00:00',
  format: 'AAC',
  sampleRate: '48 kHz',
  bitDepth: '16-bit',
  sourceType: 'Imported',
  genre: '',
  bpm: 0,
  cover: logo,
  waveform: BASE_WAVEFORM,
  chordNotes: [220, 261.63, 329.63, 440],
  lyrics: [],
  addedAt: '',
  plays: 0,
};

interface NyrPlayContextValue {
  splashVisible: boolean;
  dismissSplash: () => void;
  activeView: AppView;
  navigate: (
    view: AppView,
    opts?: { settingsTab?: SettingsTab; playlistId?: string; artistId?: string; collectionTab?: CollectionTab }
  ) => void;
  closeLyricsView: () => void;
  authMode: AuthSessionMode;
  firebaseUid: string;
  hasUnlinkedLegacyAccount: boolean;
  linkLegacyAccount: (legacyPassword: string) => Promise<{ ok: boolean; error?: string }>;
  login: (email: string, password: string, otpCode: string) => Promise<{
    success: boolean;
    error?: string;
    name?: string;
    email?: string;
    profile?: BridgeUserProfile;
    pendingSync?: PendingProfileSync;
  }>;
  settingsTab: SettingsTab;
  setSettingsTab: (tab: SettingsTab) => void;
  collectionTab: CollectionTab;
  setCollectionTab: (tab: CollectionTab) => void;
  selectedPlaylistId: string;
  setSelectedPlaylistId: (id: string) => void;
  selectedArtistId: string;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  globalSearchQuery: string;
  setGlobalSearchQuery: (q: string) => void;
  searchCategory: 'all' | MusicCategory;
  setSearchCategory: (cat: 'all' | MusicCategory) => void;
  playHistory: string[];
  cloudTaste: CloudTasteProfile | null;

  // Library & Playback
  tracks: Track[];
  libraryTotal: number;
  libraryLoading: boolean;
  libraryError: string;
  recommendationInsights: AiInsights | null;
  recommendedTracks: Track[];
  playlists: Playlist[];
  favoriteIds: string[];
  toggleFavorite: (trackId: string) => void;
  currentTrack: Track;
  isPlaying: boolean;
  progressSec: number;
  volume: number;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  queueIds: string[];
  queueOpen: boolean;
  setQueueOpen: React.Dispatch<React.SetStateAction<boolean>>;

  registerTracks: (incoming: Track[]) => void;
  registerCatalogTracks: (incoming: Track[]) => void;
  refreshLibrary: () => Promise<void>;
  recordSignal: (
    kind: string,
    trackId: string,
    extra?: { query?: string; positionSec?: number; durationSec?: number; weight?: number }
  ) => void;
  playTrack: (trackId: string, openLyrics?: boolean) => void;
  playTrackEntity: (track: Track, openLyrics?: boolean) => void;
  togglePlayPause: () => void;
  playNext: () => void;
  playNextTrack: (trackId: string) => void;
  playPrev: () => void;
  seekTo: (sec: number) => void;
  skipBy: (deltaSec: number) => void;
  setVolume: (vol: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  addToQueue: (trackId: string) => void;
  removeFromQueue: (trackId: string) => void;
  playPlaylist: (playlistId: string) => void;
  activePlaylistId: string | null;
  togglePlaylistMix: (playlistId: string) => void;
  setPlaylistMixTransition: (
    playlistId: string,
    fromTrackId: string,
    toTrackId: string,
    config: MixTransitionConfig
  ) => void;
  applyPlaylistMixPresetAll: (playlistId: string, preset: MixPresetId) => void;

  // Playlist & Track mutations
  createPlaylist: (name: string, description: string, trackIds?: string[]) => void;
  updatePlaylist: (
    playlistId: string,
    patch: { name?: string; description?: string; cover?: string }
  ) => void;
  deletePlaylist: (playlistId: string) => void;
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  reorderPlaylistTrack: (playlistId: string, fromIndex: number, toIndex: number) => void;
  shufflePlaylistTracks: (playlistId: string) => void;
  importLocalFiles: (files: FileList | File[]) => void;
  importPlaylistFromUrl: (
    url: string,
    source?: 'spotify' | 'ytm',
    opts?: { skipConfirm?: boolean }
  ) => void;
  setOutputDeviceId: (deviceId: string) => Promise<boolean>;

  // Language & Translation
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  changeLanguageAndRestart: (lang: AppLanguage) => void;

  // Library folder helpers & loading flags
  isScanningLibrary: boolean;
  isImportingPlaylist: boolean;
  addWatchedFolder: (path: string) => void;
  removeWatchedFolder: (id: string) => void;
  scanLibraryFolders: () => void;

  // Settings
  appearance: AppearanceSettings;
  updateAppearance: (patch: Partial<AppearanceSettings>) => void;
  audio: AudioSettings;
  updateAudio: (patch: Partial<AudioSettings>) => void;
  applyEqPreset: (presetName: string) => void;
  applyFxMode: (mode: 'slowed' | 'fast' | 'normal') => void;
  toggleKaraokeMode: () => void;
  karaokeStatus: {
    state: 'idle' | 'preparing' | 'ready' | 'fallback';
    progress: number;
    stage: string;
  };
  karaokeModel: KaraokeModelStatus;
  karaokeReadyIds: string[];
  karaokeActiveJob: KaraokeActiveJob | null;
  isTrackKaraokeReady: (track?: Track | null) => boolean;
  refreshKaraokeModelStatus: () => Promise<KaraokeModelStatus | null>;
  refreshKaraokeLibrary: () => Promise<string[]>;
  downloadKaraokeModel: () => Promise<void>;
  deleteKaraokeModel: () => Promise<void>;
  startKaraokeProcessForTrack: (track: Track) => Promise<void>;
  cancelKaraokeProcess: () => Promise<void>;
  deleteKaraokeStem: (videoId: string) => Promise<void>;
  playTrackInKaraoke: (track: Track) => void;
  lyrics: LyricsSettings;
  updateLyrics: (patch: Partial<LyricsSettings>) => void;
  playback: PlaybackSettings;
  updatePlayback: (patch: Partial<PlaybackSettings>) => void;
  library: LibrarySettings;
  updateLibrary: (patch: Partial<LibrarySettings>) => void;
  integrations: IntegrationsSettings;
  updateIntegrations: (patch: Partial<IntegrationsSettings>) => void;
  resetAllSettings: () => void;

  // Profile & Community
  profile: UserProfile;
  updateProfile: (patch: Partial<UserProfile>) => void;
  totalListeningSec: number;
  dailyListeningSec: Record<string, number>;
  trackPlayCounts: Record<string, number>;
  resolvedTier: ResolvedListeningTier;
  chatMessages: ChatMessage[];
  activeChatChannel: ChatMessage['channel'];
  setActiveChatChannel: React.Dispatch<React.SetStateAction<ChatMessage['channel']>>;
  chatConnectionStatus: ChatConnectionStatus;
  chatCooldownUntilMs: number;
  sendChatMessage: (channel: ChatMessage['channel'], text: string) => Promise<boolean>;
  notifications: NotificationItem[];
  markAllNotificationsRead: () => void;

  // Overlays & Window Controls
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  notificationsOpen: boolean;
  setNotificationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeModal: ActiveModal | null;
  setActiveModal: (modal: ActiveModal | null) => void;
  activePopoverId: string | null;
  setActivePopoverId: (id: string | null) => void;
  closeAllPopups: () => void;
  alertConfig: AlertConfig | null;
  showAlert: (config: AlertConfig) => void;
  closeAlert: () => void;
  toasts: ToastItem[];
  pushToast: (title: string, message?: string, variant?: ToastItem['variant']) => void;
  dismissToast: (id: string) => void;
  windowMaximized: boolean;
  toggleWindowMaximized: () => void;
  minimizeWindow: () => void;
  requestCloseWindow: () => void;
  logout: () => void;

  // Crossfade Animation
  crossfadeAnimating: boolean;
  crossfadeDirection: 'forward' | 'backward';
}

const NyrPlayContext = createContext<NyrPlayContextValue | null>(null);

const LEGACY_STORAGE_KEY = 'nyrplay_v24_state';

function stateStorageKey(uid?: string): string {
  const clean = (uid || '').trim();
  return clean ? `${LEGACY_STORAGE_KEY}:${clean}` : LEGACY_STORAGE_KEY;
}

function loadSavedState(uid?: string): Record<string, unknown> {
  try {
    const cleanUid = (uid || '').trim();
    const raw = cleanUid
      ? localStorage.getItem(stateStorageKey(cleanUid))
      : localStorage.getItem(LEGACY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function clearUserLocalStorage(uid?: string): void {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    if (uid && uid.trim()) {
      localStorage.removeItem(stateStorageKey(uid));
    }
    localStorage.removeItem('nyrplay:library-welcome-shown');
  } catch {
    // ignore storage failures
  }
}

function measureAudioDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const temp = new Audio();
    const cleanup = () => {
      temp.removeAttribute('src');
    };
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, 2500);

    temp.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(temp.duration) && temp.duration > 0 ? Math.round(temp.duration) : null;
      cleanup();
      resolve(dur);
    };
    temp.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(null);
    };
    temp.src = url;
  });
}

function formatDurationLabel(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const NyrPlayProvider: React.FC<{
  children: React.ReactNode;
  initialAuth?: InitialAuthContext | null;
}> = ({ children, initialAuth = null }) => {
  const saved = useMemo(
    () => loadSavedState(initialAuth?.profile.firebaseUid),
    [initialAuth?.profile.firebaseUid]
  );

  const [splashVisible, setSplashVisible] = useState(true);
  const [activeView, setActiveView] = useState<AppView>('home');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [collectionTab, setCollectionTab] = useState<CollectionTab>('All Songs');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(() =>
    typeof saved.selectedPlaylistId === 'string' ? saved.selectedPlaylistId : ''
  );
  const [selectedArtistId, setSelectedArtistId] = useState<string>(() =>
    typeof saved.selectedArtistId === 'string' ? saved.selectedArtistId : ''
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<'all' | MusicCategory>('all');
  const [isScanningLibrary, setIsScanningLibrary] = useState(false);

  const [authMode, setAuthMode] = useState<AuthSessionMode>(initialAuth?.mode ?? 'online');
  const [firebaseUid, setFirebaseUid] = useState<string>(() => {
    const uid = initialAuth?.profile.firebaseUid ?? '';
    setActiveAccountUid(uid);
    return uid;
  });
  const [hasUnlinkedLegacyAccount, setHasUnlinkedLegacyAccount] = useState<boolean>(
    Boolean(initialAuth?.hasUnlinkedLegacyAccount)
  );
  const [isImportingPlaylist, setIsImportingPlaylist] = useState(false);

  const [appearance, setAppearance] = useState<AppearanceSettings>(() => ({
    ...DEFAULT_APPEARANCE,
    ...((saved.appearance as Partial<AppearanceSettings>) ?? {}),
    language: normalizeLanguage(
      (saved.appearance as Partial<AppearanceSettings> | undefined)?.language ?? getSavedLanguage()
    ),
  }));
  const [audio, setAudio] = useState<AudioSettings>(() => ({
    ...DEFAULT_AUDIO,
    ...((saved.audio as Partial<AudioSettings>) ?? {}),
    karaokeMode: false, // Default OFF per session; auto-persists ON only across processed tracks
  }));
  const [lyrics, setLyrics] = useState<LyricsSettings>(() => ({
    ...DEFAULT_LYRICS,
    ...((saved.lyrics as Partial<LyricsSettings>) ?? {}),
  }));
  const [playback, setPlayback] = useState<PlaybackSettings>(() => {
    const savedPlayback = (saved.playback as Partial<PlaybackSettings>) ?? {};
    return {
      ...DEFAULT_PLAYBACK,
      ...savedPlayback,
      startupBehavior: savedPlayback.startupBehaviorExplicit
        ? (savedPlayback.startupBehavior ?? 'paused')
        : 'paused',
    };
  });
  const [library, setLibrary] = useState<LibrarySettings>(() => ({
    ...DEFAULT_LIBRARY,
    ...((saved.library as Partial<LibrarySettings>) ?? {}),
  }));
  const [integrations, setIntegrations] = useState<IntegrationsSettings>(() => ({
    ...DEFAULT_INTEGRATIONS,
    ...((saved.integrations as Partial<IntegrationsSettings>) ?? {}),
  }));

  // Account-scoped settings sync: only write when the snapshot actually changes.
  const settingsSnapshotRef = useRef<SettingsSnapshot>({
    appearance,
    audio,
    lyrics,
    playback,
    library,
    integrations,
  });
  settingsSnapshotRef.current = { appearance, audio, lyrics, playback, library, integrations };
  const settingsSerialized = serializeSettingsSnapshot(settingsSnapshotRef.current);
  const settingsBaselineRef = useRef<string | null>(null);
  const settingsSaveSeqRef = useRef(0);

  // Account-scoped progress sync: user_data is only written when it changes.
  const collectionsSyncBaselineRef = useRef<string | null>(null);
  const userDataSaveSeqRef = useRef(0);
  const lastListeningBucketRef = useRef<number | null>(null);
  const wasPlayingRef = useRef(false);
  const [profile, setProfile] = useState<UserProfile>(() => {
    const base = {
      ...DEFAULT_PROFILE,
      ...((saved.profile as Partial<UserProfile>) ?? {}),
    };
    if (!initialAuth?.profile) return base;
    const bridge = initialAuth.profile;
    return {
      ...base,
      name: bridge.displayName || base.name,
      email: bridge.email || base.email,
      avatar: bridge.avatarUrl || base.avatar,
      username: bridge.email ? `@${bridge.email.split('@')[0]}` : base.username,
    };
  });

  const [tracks, setTracks] = useState<Track[]>([]);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryError, setLibraryError] = useState('');
  const [recommendedTracks, setRecommendedTracks] = useState<Track[]>([]);
  const [recommendationInsights, setRecommendationInsights] = useState<AiInsights | null>(null);

  const [playlists, setPlaylists] = useState<Playlist[]>(() => {
    const rawPlaylists = Array.isArray(saved.playlists) ? (saved.playlists as Playlist[]) : [];
    const rawFavs = Array.isArray(saved.favoriteIds) ? (saved.favoriteIds as string[]) : [];
    return syncLikedSongsPlaylist(rawPlaylists, rawFavs);
  });

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    Array.isArray(saved.favoriteIds) ? (saved.favoriteIds as string[]) : []
  );

  const [playHistory, setPlayHistory] = useState<string[]>(() =>
    Array.isArray(saved.playHistory) ? (saved.playHistory as string[]) : []
  );
  const [cloudTaste, setCloudTaste] = useState<CloudTasteProfile | null>(() =>
    saved.cloudTaste && typeof saved.cloudTaste === 'object'
      ? (saved.cloudTaste as CloudTasteProfile)
      : null
  );
  const [currentTrackId, setCurrentTrackId] = useState<string>(() =>
    typeof saved.currentTrackId === 'string' ? saved.currentTrackId : ''
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [progressSec, setProgressSec] = useState(0);
  const [volume, setVolumeState] = useState(78);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [queueIds, setQueueIds] = useState<string[]>(() =>
    Array.isArray(saved.queueIds) ? (saved.queueIds as string[]) : []
  );
  const [queueOpenState, setQueueOpenState] = useState(false);
  const [crossfadeAnimating, setCrossfadeAnimating] = useState(false);
  const [crossfadeDirection, setCrossfadeDirection] = useState<'forward' | 'backward'>('forward');
  const [karaokeStatus, setKaraokeStatus] = useState<{
    state: 'idle' | 'preparing' | 'ready' | 'fallback';
    progress: number;
    stage: string;
  }>({ state: 'idle', progress: 0, stage: '' });
  const [karaokeModel, setKaraokeModel] = useState<KaraokeModelStatus>({
    installed: false,
    status: 'not_installed',
    progress: 0,
    sizeBytes: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    etaSec: 0,
    modelName: 'UVR-MDX-NET-Inst_HQ_3.onnx',
    stage: 'Model belum diunduh',
  });
  const [karaokeReadyIds, setKaraokeReadyIds] = useState<string[]>([]);
  const [karaokeActiveJob, setKaraokeActiveJob] = useState<KaraokeActiveJob | null>(null);
  const karaokeReadyIdsRef = useRef<string[]>([]);
  const modelPollTimerRef = useRef<number | null>(null);
  const karaokeJobPollTimerRef = useRef<number | null>(null);
  const lastNonLyricsViewRef = useRef<AppView>('home');

  const [totalListeningSec, setTotalListeningSec] = useState<number>(() => {
    const raw = Number(saved.totalListeningSec ?? 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  });
  const [dailyListeningSec, setDailyListeningSec] = useState<Record<string, number>>(() =>
    saved.dailyListeningSec && typeof saved.dailyListeningSec === 'object'
      ? (saved.dailyListeningSec as Record<string, number>)
      : {}
  );
  const [trackPlayCounts, setTrackPlayCounts] = useState<Record<string, number>>(() =>
    saved.trackPlayCounts && typeof saved.trackPlayCounts === 'object'
      ? (saved.trackPlayCounts as Record<string, number>)
      : {}
  );
  const [offlineTrackIds, setOfflineTrackIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nyrplay_offline_tracks');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as string[];
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [activeChatChannel, setActiveChatChannel] = useState<ChatMessage['channel']>('general');
  const [chatConnectionStatus, setChatConnectionStatus] = useState<ChatConnectionStatus>('connecting');
  const [chatCooldownUntilMs, setChatCooldownUntilMs] = useState<number>(0);
  const chatCooldownUntilRef = useRef<number>(0);
  chatCooldownUntilRef.current = chatCooldownUntilMs;
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [commandPaletteOpenState, setCommandPaletteOpenState] = useState(false);
  const [notificationsOpenState, setNotificationsOpenState] = useState(false);
  const [activeModalState, setActiveModalState] = useState<ActiveModal | null>(null);
  const [activePopoverIdState, setActivePopoverIdState] = useState<string | null>(null);
  const [alertConfig, setAlertConfig] = useState<AlertConfig | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [onBatteryPower, setOnBatteryPower] = useState(false);

  // Offline track cache: tracks played more than 3 times are available for offline playback
  useEffect(() => {
    const offlineIds = Object.entries(trackPlayCounts)
      .filter(([, count]) => count > 3)
      .map(([id]) => id);
    setOfflineTrackIds(offlineIds);
    try {
      localStorage.setItem('nyrplay_offline_tracks', JSON.stringify(offlineIds));
    } catch {
      // ignore quota errors
    }
  }, [trackPlayCounts]);

  const scrobbledTrackRef = useRef<string | null>(null);
  const tracksRef = useRef<Track[]>([]);
  const recommendedTracksRef = useRef<Track[]>([]);
  const catalogTracksRef = useRef<Map<string, Track>>(new Map());
  const currentTrackRef = useRef<Track>(EMPTY_TRACK);
  const favoriteIdsRef = useRef<string[]>([]);
  const playHistoryRef = useRef<string[]>([]);
  const cloudTasteRef = useRef<CloudTasteProfile | null>(null);
  const skippedIdsRef = useRef<string[]>([]);
  const shuffleCycleRef = useRef<Set<string>>(new Set());
  const shuffleBackStackRef = useRef<string[]>([]);
  const recentArtistsRef = useRef<string[]>([]);
  const recentTracksRef = useRef<Track[]>([]);
  const seededShuffleIdsRef = useRef<Set<string>>(new Set());
  const repeatModeRef = useRef(repeatMode);
  const isPlayingRef = useRef(isPlaying);
  const playlistsRef = useRef<Playlist[]>(playlists);
  const queueIdsRef = useRef<string[]>(queueIds);
  const shuffleRef = useRef<boolean>(shuffle);
  const audioRef = useRef<AudioSettings>(audio);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const activePlaylistIdRef = useRef<string | null>(null);
  const autoTransitionTriggeredRef = useRef<string>('');
  const vocalBoundsCacheRef = useRef<Map<string, { firstLyricSec: number | null; lastLyricSec: number | null }>>(
    new Map()
  );
  const playNextRef = useRef<() => void>(() => {});
  const playNextWithTransitionRef = useRef<(reason: 'auto' | 'outro-trim') => void>(() => {});
  const recordSignalRef = useRef<NyrPlayContextValue['recordSignal']>(() => {});
  const recTimerRef = useRef<number | null>(null);

  const currentTrack = useMemo(
    () =>
      tracks.find((t) => t.id === currentTrackId) ??
      recommendedTracks.find((t) => t.id === currentTrackId) ??
      (currentTrackId ? catalogTracksRef.current.get(currentTrackId) : undefined) ??
      tracks[0] ??
      EMPTY_TRACK,
    [tracks, recommendedTracks, currentTrackId]
  );

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  useEffect(() => {
    recommendedTracksRef.current = recommendedTracks;
  }, [recommendedTracks]);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  useEffect(() => {
    favoriteIdsRef.current = favoriteIds;
  }, [favoriteIds]);
  useEffect(() => {
    playHistoryRef.current = playHistory;
  }, [playHistory]);
  useEffect(() => {
    cloudTasteRef.current = cloudTaste;
  }, [cloudTaste]);
  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    playlistsRef.current = playlists;
  }, [playlists]);
  useEffect(() => {
    karaokeReadyIdsRef.current = karaokeReadyIds;
  }, [karaokeReadyIds]);
  useEffect(() => {
    queueIdsRef.current = queueIds;
  }, [queueIds]);
  useEffect(() => {
    shuffleRef.current = shuffle;
  }, [shuffle]);
  useEffect(() => {
    audioRef.current = audio;
  }, [audio]);
  useEffect(() => {
    activePlaylistIdRef.current = activePlaylistId;
  }, [activePlaylistId]);

  useEffect(() => {
    setActiveAccountUid(firebaseUid);
  }, [firebaseUid]);

  // Keep the selected ids valid when the live library arrives.
  useEffect(() => {
    if (tracks.length === 0) return;
    if (!tracks.some((t) => t.id === currentTrackId)) {
      setCurrentTrackId(tracks[0].id);
    }
  }, [tracks, currentTrackId]);

  useEffect(() => {
    if (selectedArtistId || tracks.length === 0) return;
    const firstWithArtist = tracks.find((t) => t.artistId);
    if (firstWithArtist?.artistId) setSelectedArtistId(firstWithArtist.artistId);
  }, [tracks, selectedArtistId]);

  const pushToast = useCallback(
    (title: string, message?: string, variant: ToastItem['variant'] = 'success') => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, message, variant }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const mergeLocalTracks = useCallback((remote: Track[]) => {
    // Filter remote tracks to only include official/quality releases
    const filteredRemote = filterOfficialTracks(remote, DEFAULT_LIBRARY_FILTER_OPTIONS);
    setTracks((prev) => {
      const locals = prev.filter(
        (track) => Boolean(track.localUrl) && !filteredRemote.some((item) => item.id === track.id)
      );
      return [...filteredRemote, ...locals];
    });
  }, []);

  const refreshRecommendations = useCallback(async () => {
    const pool = tracksRef.current;
    try {
      const response = await api.recommendations(16);
      if (response.tracks.length > 0) {
        setRecommendedTracks(response.tracks);
      } else if (pool.length > 0) {
        setRecommendedTracks(getCBFRecommendations(pool, favoriteIdsRef.current, 16));
      } else {
        setRecommendedTracks([]);
      }
    } catch {
      setRecommendedTracks(
        pool.length > 0 ? getCBFRecommendations(pool, favoriteIdsRef.current, 16) : []
      );
    }
  }, []);

  const scheduleRecommendations = useCallback(() => {
    if (recTimerRef.current) window.clearTimeout(recTimerRef.current);
    recTimerRef.current = window.setTimeout(() => {
      refreshRecommendations().catch(() => {});
    }, 900);
  }, [refreshRecommendations]);

  const refreshInsights = useCallback(async () => {
    try {
      setRecommendationInsights(await api.insights());
    } catch {
      // Insights are optional; the library keeps working without them.
    }
  }, []);

  const registerTracks = useCallback(
    (incoming: Track[], opts?: { preserveAll?: boolean }) => {
      if (incoming.length === 0) return;

      const filtered = opts?.preserveAll
        ? incoming.filter((t) => Boolean(t?.id))
        : filterOfficialTracks(incoming, DEFAULT_LIBRARY_FILTER_OPTIONS);
      if (filtered.length === 0) return;

      setTracks((prev) => {
        const byId = new Map(prev.map((track) => [track.id, track]));
        let changed = false;
        const merged = [...prev];
        for (const track of filtered) {
          if (!track.id) continue;
          if (!byId.has(track.id)) {
            byId.set(track.id, track);
            merged.unshift(track);
            changed = true;
          }
        }
        return changed ? merged : prev;
      });
      for (const track of filtered) {
        if (track.id) catalogTracksRef.current.set(track.id, track);
      }
      setLibraryTotal((total) => Math.max(total, tracksRef.current.length + filtered.length));
      if (authMode === 'online' && firebaseUidRef.current) {
        upsertCloudCatalogTracks(filtered).catch(() => {});
      }
    },
    [authMode]
  );

  const refreshLibrary = useCallback(async () => {
    setLibraryLoading(true);
    setLibraryError('');
    try {
      const playlistTrackIds = Array.from(
        new Set(playlistsRef.current.flatMap((pl) => pl.trackIds).filter(Boolean))
      );
      const [response, playlistTracksResp] = await Promise.all([
        api.tracks({ limit: 500, playedOnly: true }),
        playlistTrackIds.length > 0
          ? api.tracks({ limit: Math.max(500, playlistTrackIds.length), ids: playlistTrackIds }).catch(() => ({
              tracks: [] as Track[],
            }))
          : Promise.resolve({ tracks: [] as Track[] }),
      ]);
      const seenBase = new Set(response.tracks.map((item) => item.id));
      let combined = [
        ...response.tracks,
        ...playlistTracksResp.tracks.filter((item) => item.id && !seenBase.has(item.id)),
      ];
      if (authMode === 'online') {
        try {
          const cloudTracks = await fetchFirebaseTracks(150);
          if (cloudTracks.length > 0) {
            const seenIds = new Set(combined.map((item) => item.id));
            combined = [
              ...combined,
              ...cloudTracks.filter((item) => item.id && !seenIds.has(item.id)),
            ];
          }
        } catch {
          // Offline or Firestore unavailable; played local tracks remain ready.
        }
      }
      mergeLocalTracks(combined);
      if (playlistTracksResp.tracks.length > 0) {
        registerTracks(playlistTracksResp.tracks, { preserveAll: true });
      }
      setLibraryTotal(response.total || combined.length);
      await refreshRecommendations();
      await refreshInsights();
    } catch (error) {
      setLibraryError(
        error instanceof ApiError ? error.message : 'Could not load your music library.'
      );
    } finally {
      setLibraryLoading(false);
    }
  }, [authMode, mergeLocalTracks, refreshInsights, refreshRecommendations, registerTracks]);

  const refreshKaraokeLibrary = useCallback(async (): Promise<string[]> => {
    try {
      const lib = await api.getKaraokeLibrary();
      const ids = Array.isArray(lib.readyIds) ? lib.readyIds : [];
      setKaraokeReadyIds(ids);
      return ids;
    } catch {
      return karaokeReadyIdsRef.current;
    }
  }, []);

  useEffect(() => {
    refreshLibrary().catch(() => {});
    refreshKaraokeLibrary().catch(() => {});
    return () => {
      if (recTimerRef.current) window.clearTimeout(recTimerRef.current);
    };
  }, [refreshLibrary, refreshKaraokeLibrary]);

  // Apply authoritative Firebase + SQLite profile when App boots or switches user.
  useEffect(() => {
    if (!initialAuth?.profile) {
      setAccountResolved(true);
      return;
    }
    const bridge = initialAuth.profile;
    setAuthMode(initialAuth.mode);
    setFirebaseUid(bridge.firebaseUid);
    setHasUnlinkedLegacyAccount(Boolean(initialAuth.hasUnlinkedLegacyAccount));
    setProfile((prev) => ({
      ...prev,
      name: bridge.displayName || prev.name,
      email: bridge.email || prev.email,
      avatar: bridge.avatarUrl || prev.avatar,
      username: bridge.email ? `@${bridge.email.split('@')[0]}` : prev.username,
    }));
    setAccountResolved(true);
  }, [initialAuth]);

  // Monitor Firebase auth revocation, offline transitions, online revalidation, and UID switches.
  const firebaseUidRef = useRef(firebaseUid);
  const revalidationInFlightRef = useRef<Promise<void> | null>(null);
  const signingOutRef = useRef(false);
  const cloudFlushSnapshotRef = useRef<{
    userKey: string;
    favoriteIds: string[];
    playHistory: string[];
    playlists: Playlist[];
    taste?: CloudTasteProfile;
    profile: UserProfile;
  } | null>(null);

  // Push the latest local snapshot to Firestore before sign-out / app close.
  const flushCloudSnapshot = useCallback(async (): Promise<void> => {
    const snap = cloudFlushSnapshotRef.current;
    if (!snap) return;
    const jobs: Array<Promise<unknown>> = [
      saveUserDataToFirebase(
        snap.userKey,
        snap.favoriteIds,
        snap.playHistory,
        snap.playlists,
        snap.taste
      ),
      saveProfileToFirebase(snap.userKey, snap.profile),
    ];
    // Account settings are only written when they differ from the last synced
    // snapshot, so a plain sign-out never re-posts unchanged data.
    const settingsSnapshot = settingsSnapshotRef.current;
    const serializedSettings = serializeSettingsSnapshot(settingsSnapshot);
    if (
      settingsBaselineRef.current !== null &&
      serializedSettings !== settingsBaselineRef.current
    ) {
      const seq = ++settingsSaveSeqRef.current;
      jobs.push(
        saveUserSettingsToFirebase(snap.userKey, {
          ...settingsSnapshot,
          updatedAt: new Date().toISOString(),
        }).then((ok) => {
          if (ok && seq === settingsSaveSeqRef.current) {
            settingsBaselineRef.current = serializedSettings;
          }
        })
      );
    }
    await Promise.allSettled(jobs);
  }, []);

  useEffect(() => {
    firebaseUidRef.current = firebaseUid;
  }, [firebaseUid]);

  const applyAuthenticatedProfile = useCallback(
    (bridged: BridgeUserProfile, switchedUser: boolean, nextHasUnlinkedLegacy: boolean) => {
      const previousUid = firebaseUidRef.current;
      firebaseUidRef.current = bridged.firebaseUid;
      setActiveAccountUid(bridged.firebaseUid);
      setAuthMode('online');
      setFirebaseUid(bridged.firebaseUid);
      setHasUnlinkedLegacyAccount(nextHasUnlinkedLegacy);
      if (switchedUser) {
        // Persist the outgoing account's latest snapshot before dropping its cache.
        void flushCloudSnapshot();
        clearUserLocalStorage(previousUid);
        cloudHydratedFor.current = null;
        setCloudSettingsLoaded(false);
        settingsBaselineRef.current = null;
        collectionsSyncBaselineRef.current = null;
        lastListeningBucketRef.current = null;
        wasPlayingRef.current = false;
        shuffleCycleRef.current.clear();
        shuffleBackStackRef.current = [];
        recentArtistsRef.current = [];
        skippedIdsRef.current = [];
        setRecommendedTracks([]);
        setRecommendationInsights(null);
        setFavoriteIds([]);
        setPlayHistory([]);
        setPlaylists([]);
        setQueueIds([]);
        setSelectedPlaylistId('');
        setSelectedArtistId('');
        setCloudTaste(null);
        setProfile({
          ...DEFAULT_PROFILE,
          name: bridged.displayName || 'Listener',
          email: bridged.email || '',
          avatar: bridged.avatarUrl || DEFAULT_PROFILE.avatar,
          username: bridged.email ? `@${bridged.email.split('@')[0]}` : DEFAULT_PROFILE.username,
        });
        // Reset settings to defaults for the new user; cloud hydration will overwrite
        setAppearance({ ...DEFAULT_APPEARANCE });
        setAudio({ ...DEFAULT_AUDIO });
        setLyrics({ ...DEFAULT_LYRICS });
        setPlayback({ ...DEFAULT_PLAYBACK });
        setLibrary({ ...DEFAULT_LIBRARY });
        setIntegrations({ ...DEFAULT_INTEGRATIONS });
        refreshLibrary().catch(() => {});
        return;
      }
      setProfile((prev) => ({
        ...prev,
        name: bridged.displayName || prev.name,
        email: bridged.email || prev.email,
        avatar: bridged.avatarUrl || prev.avatar,
        username: bridged.email ? `@${bridged.email.split('@')[0]}` : prev.username,
      }));
    },
    [flushCloudSnapshot, refreshLibrary]
  );

  useEffect(() => {
    const forceReturnToLogin = async () => {
      if (signingOutRef.current) return;
      signingOutRef.current = true;
      setIsPlaying(false);
      audioEngine.setPlaying(false);
      // Best-effort final cloud sync before the session is closed.
      await flushCloudSnapshot();
      await signOutUnifiedSession();
      // Do NOT wipe user settings from localStorage — they are synced to Firestore
      // and will be restored on next login via cloud hydration. Only auth/session
      // data is cleared by signOutUnifiedSession().
      if (isTauri()) {
        returnToSetupWindow().catch(() => window.location.reload());
      } else {
        window.location.reload();
      }
    };

    const revalidateSession = () => {
      if (revalidationInFlightRef.current) {
        return revalidationInFlightRef.current;
      }
      const task = (async () => {
        const result = await revalidateActiveSession(firebaseUidRef.current || null);
        if (result.action === 'sign_out') {
          await forceReturnToLogin();
          return;
        }
        if (result.action === 'offline') {
          setAuthMode('offline');
          return;
        }
        if (result.action === 'online') {
          applyAuthenticatedProfile(
            result.profile,
            result.switchedUser,
            result.hasUnlinkedLegacyAccount
          );
        }
      })().finally(() => {
        revalidationInFlightRef.current = null;
      });
      revalidationInFlightRef.current = task;
      return task;
    };

    const unsubscribe = onFirebaseAuthStateChanged((user) => {
      const currentUid = firebaseUidRef.current;
      if (!user && currentUid) {
        void forceReturnToLogin();
        return;
      }
      if (user && currentUid && user.uid !== currentUid) {
        void revalidateSession();
      }
    });
    const onOnline = () => {
      void revalidateSession();
    };
    const onOffline = () => {
      setAuthMode('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      unsubscribe();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [applyAuthenticatedProfile, flushCloudSnapshot]);

  // Firestore cloud backup: gated strictly on online Firebase UID (never email/default_user).
  const cloudUserKey = authMode === 'online' && firebaseUid ? firebaseUid : '';
  const cloudHydratedFor = useRef<string | null>(null);
  const [accountResolved, setAccountResolved] = useState(() => Boolean(initialAuth));
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudSettingsLoaded, setCloudSettingsLoaded] = useState(false);

  useEffect(() => {
    if (!accountResolved || !cloudUserKey) {
      setCloudReady(false);
      return;
    }
    if (cloudHydratedFor.current === cloudUserKey) {
      // Re-entering online mode for the same account: hydration is already done.
      setCloudReady(true);
      return;
    }
    cloudHydratedFor.current = cloudUserKey;
    let cancelled = false;
    setCloudReady(false);

    Promise.all([
      fetchProfileFromFirebase(cloudUserKey),
      fetchUserDataFromFirebase(cloudUserKey),
      fetchUserSettingsFromFirebase(cloudUserKey),
    ])
      .then(([cloudProfile, cloudData, cloudSettingsResult]) => {
        if (cancelled) return;
        const cloudSettings = cloudSettingsResult.settings ?? cloudData?.settings ?? null;
        if (cloudProfile) {
          let syncedDisplayName = '';
          let syncedAvatar: string | null = null;
          setProfile((prev) => {
            const next: UserProfile = {
              ...prev,
              ...cloudProfile,
              email: prev.email || cloudProfile.email || '',
            };
            syncedDisplayName = next.name;
            syncedAvatar = next.avatar || null;
            if (initialAuth?.profile && initialAuth.profile.firebaseUid === cloudUserKey) {
              saveOfflineProfileCache({
                ...initialAuth.profile,
                displayName: next.name || initialAuth.profile.displayName,
                avatarUrl: next.avatar || initialAuth.profile.avatarUrl,
              });
            }
            return next;
          });
          if (cloudProfile.name || cloudProfile.avatar) {
            getFirebaseTokenStatus(false)
              .then((tokenState) => {
                if (cancelled || tokenState.status !== 'valid') return;
                return api.updateProfileMetadata(tokenState.token, {
                  ...(syncedDisplayName ? { displayName: syncedDisplayName } : {}),
                  ...(syncedAvatar ? { avatarUrl: syncedAvatar } : {}),
                });
              })
              .catch(() => {});
          }
        }
        if (cloudData) {
          let mergedFavorites = favoriteIdsRef.current;
          if (cloudData.favorite_ids.length > 0) {
            mergedFavorites = Array.from(new Set([...favoriteIdsRef.current, ...cloudData.favorite_ids]));
            favoriteIdsRef.current = mergedFavorites;
            setFavoriteIds(mergedFavorites);
          }
          if (cloudData.play_history.length > 0) {
            setPlayHistory((prev) =>
              Array.from(new Set([...prev, ...cloudData.play_history])).slice(0, 200)
            );
          }
          if (cloudData.playlists.length > 0 || cloudData.favorite_ids.length > 0) {
            setPlaylists((prev) => {
              const seen = new Set(prev.map((item) => item.id));
              const merged = [...prev];
              for (const item of cloudData.playlists) {
                if (!seen.has(item.id)) {
                  seen.add(item.id);
                  merged.push(item);
                }
              }
              return syncLikedSongsPlaylist(merged, mergedFavorites);
            });
          }
          if (cloudData.taste_profile) {
            setCloudTaste(cloudData.taste_profile);
            const cloudTotalSec = Number(cloudData.taste_profile.totalListeningSec ?? 0);
            if (Number.isFinite(cloudTotalSec) && cloudTotalSec > 0) {
              setTotalListeningSec((prev) => Math.max(prev, Math.floor(cloudTotalSec)));
            }
            const cloudDaily = cloudData.taste_profile.dailyListeningSec;
            if (cloudDaily && typeof cloudDaily === 'object') {
              setDailyListeningSec((prev) => {
                const merged: Record<string, number> = { ...prev };
                for (const [dayKey, val] of Object.entries(cloudDaily)) {
                  const num = Math.floor(Number(val ?? 0));
                  if (Number.isFinite(num) && num > 0) {
                    merged[dayKey] = Math.max(merged[dayKey] ?? 0, num);
                  }
                }
                return merged;
              });
            }
            const cloudCounts = cloudData.taste_profile.trackPlayCounts;
            if (cloudCounts && typeof cloudCounts === 'object') {
              setTrackPlayCounts((prev) => {
                const merged: Record<string, number> = { ...prev };
                for (const [trId, val] of Object.entries(cloudCounts)) {
                  const num = Math.floor(Number(val ?? 0));
                  if (Number.isFinite(num) && num > 0) {
                    merged[trId] = Math.max(merged[trId] ?? 0, num);
                  }
                }
                return merged;
              });
            }
            api.syncTaste(cloudData.taste_profile)
              .then(() => refreshRecommendations())
              .catch(() => {});
          }
        }
        const knownCloudState = cloudSettingsResult.ok || Boolean(cloudData);
        const currentSettings = settingsSnapshotRef.current;
        const mergedSettings = {
          appearance: { ...currentSettings.appearance, ...(cloudSettings?.appearance ?? {}) },
          audio: { ...currentSettings.audio, ...(cloudSettings?.audio ?? {}) },
          lyrics: { ...currentSettings.lyrics, ...(cloudSettings?.lyrics ?? {}) },
          playback: { ...currentSettings.playback, ...(cloudSettings?.playback ?? {}) },
          library: { ...currentSettings.library, ...(cloudSettings?.library ?? {}) },
          integrations: { ...currentSettings.integrations, ...(cloudSettings?.integrations ?? {}) },
        };
        if (cloudSettings) {
          // Cloud wins on login. Apply the merged snapshot as one update.
          setAppearance(mergedSettings.appearance);
          setAudio(mergedSettings.audio);
          setLyrics(mergedSettings.lyrics);
          setPlayback(mergedSettings.playback);
          setLibrary(mergedSettings.library);
          setIntegrations(mergedSettings.integrations);
        }
        if (knownCloudState) {
          if (cloudSettings) {
            // The stored settings are now the baseline; logging in must not re-post them.
            settingsBaselineRef.current = serializeSettingsSnapshot(mergedSettings);
          } else {
            // Cloud has no settings yet. Treat defaults as the synced baseline;
            // the change-only effect below uploads local settings if customized.
            settingsBaselineRef.current = serializeSettingsSnapshot({
              appearance: DEFAULT_APPEARANCE,
              audio: DEFAULT_AUDIO,
              lyrics: DEFAULT_LYRICS,
              playback: DEFAULT_PLAYBACK,
              library: DEFAULT_LIBRARY,
              integrations: DEFAULT_INTEGRATIONS,
            });
          }
        } else {
          // Firestore state is unknown: never overwrite it with local defaults.
          settingsBaselineRef.current = null;
        }
        setCloudSettingsLoaded(knownCloudState);
      })
      .finally(() => {
        if (!cancelled) setCloudReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [accountResolved, cloudUserKey, initialAuth]);

  const resolvedTasteProfile = useMemo<CloudTasteProfile | undefined>(() => {
    const genreCounts = new Map<string, number>();
    const artistWeightsMap = new Map<string, number>();
    const categoryCounts = new Map<string, number>();
    const trackMap = new Map(tracks.map((track) => [track.id, track]));

    for (const id of favoriteIds) {
      const tr = trackMap.get(id);
      if (!tr) continue;
      const genre = tr.genre?.trim();
      if (genre) genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 2.5);
      if (tr.artist?.trim()) artistWeightsMap.set(tr.artist.trim(), (artistWeightsMap.get(tr.artist.trim()) ?? 0) + 3.0);
      if (tr.category) categoryCounts.set(tr.category, (categoryCounts.get(tr.category) ?? 0) + 2.0);
    }
    for (const id of playHistory.slice(0, 60)) {
      const tr = trackMap.get(id);
      if (!tr) continue;
      const genre = tr.genre?.trim();
      if (genre) genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1.0);
      if (tr.artist?.trim()) artistWeightsMap.set(tr.artist.trim(), (artistWeightsMap.get(tr.artist.trim()) ?? 0) + 1.2);
      if (tr.category) categoryCounts.set(tr.category, (categoryCounts.get(tr.category) ?? 0) + 1.0);
    }
    for (const item of recommendationInsights?.topArtists ?? []) {
      const name = item.name?.trim() || trackMap.get(item.id)?.artist?.trim() || '';
      if (name && item.weight > 0) {
        artistWeightsMap.set(name, Math.max(artistWeightsMap.get(name) ?? 0, item.weight));
      }
    }

    const derivedGenres = Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([genre]) => genre)
      .slice(0, 10);
    const derivedArtists = Array.from(artistWeightsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([artist]) => artist)
      .slice(0, 10);
    const derivedTokens = (recommendationInsights?.topTokens ?? [])
      .map((item) => item.token?.trim())
      .filter(Boolean)
      .slice(0, 14);

    const topGenres = derivedGenres.length > 0 ? derivedGenres : (cloudTaste?.topGenres ?? []);
    const topArtists = derivedArtists.length > 0 ? derivedArtists : (cloudTaste?.topArtists ?? []);
    const topTokens = derivedTokens.length > 0 ? derivedTokens : (cloudTaste?.topTokens ?? []);
    const artistWeights =
      artistWeightsMap.size > 0
        ? Object.fromEntries(Array.from(artistWeightsMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 20))
        : cloudTaste?.artistWeights;
    const genreWeights =
      genreCounts.size > 0
        ? Object.fromEntries(Array.from(genreCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 15))
        : cloudTaste?.genreWeights;
    const categoryWeights =
      categoryCounts.size > 0
        ? Object.fromEntries(Array.from(categoryCounts.entries()))
        : cloudTaste?.categoryWeights;
    const skippedTrackIds = skippedIdsRef.current.length > 0
      ? skippedIdsRef.current.slice(0, 30)
      : cloudTaste?.skippedTrackIds;

    const trimmedDaily = Object.fromEntries(
      Object.entries(dailyListeningSec)
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 90)
    );
    const trimmedPlayCounts = Object.fromEntries(
      Object.entries(trackPlayCounts)
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 200)
    );

    if (
      topGenres.length === 0 &&
      topArtists.length === 0 &&
      topTokens.length === 0 &&
      !artistWeights &&
      !genreWeights &&
      !profile.vibe &&
      totalListeningSec === 0 &&
      Object.keys(trimmedDaily).length === 0 &&
      Object.keys(trimmedPlayCounts).length === 0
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
      ...(skippedTrackIds && skippedTrackIds.length > 0 ? { skippedTrackIds } : {}),
      vibe: profile.vibe,
      totalListeningSec,
      dailyListeningSec: trimmedDaily,
      trackPlayCounts: trimmedPlayCounts,
      updatedAt: new Date().toISOString(),
    };
  }, [
    tracks,
    favoriteIds,
    playHistory,
    recommendationInsights,
    cloudTaste,
    profile.vibe,
    totalListeningSec,
    dailyListeningSec,
    trackPlayCounts,
  ]);

  cloudFlushSnapshotRef.current = cloudUserKey
    ? {
        userKey: cloudUserKey,
        favoriteIds,
        playHistory,
        playlists,
        taste: resolvedTasteProfile,
        profile,
      }
    : null;

  const listeningBucket = Math.floor(totalListeningSec / 20);
  const collectionsSerialized = useMemo(
    () =>
      JSON.stringify({
        favoriteIds,
        playHistory,
        playlists,
        taste: resolvedTasteProfile
          ? {
              ...resolvedTasteProfile,
              // Progress fields are synced by the listening bucket below.
              totalListeningSec: undefined,
              dailyListeningSec: undefined,
              updatedAt: undefined,
            }
          : null,
      }),
    [favoriteIds, playHistory, playlists, resolvedTasteProfile]
  );

  // Sync favorites, playlists and taste only when their stable content changes.
  useEffect(() => {
    if (!cloudReady || !cloudUserKey) return;
    if (collectionsSyncBaselineRef.current === null) {
      collectionsSyncBaselineRef.current = collectionsSerialized;
      return;
    }
    if (collectionsSerialized === collectionsSyncBaselineRef.current) return;
    const seq = ++userDataSaveSeqRef.current;
    const timer = window.setTimeout(() => {
      saveUserDataToFirebase(
        cloudUserKey,
        favoriteIdsRef.current,
        playHistoryRef.current,
        playlistsRef.current,
        cloudFlushSnapshotRef.current?.taste
      )
        .then((ok) => {
          if (ok && seq === userDataSaveSeqRef.current) {
            collectionsSyncBaselineRef.current = collectionsSerialized;
          }
        })
        .catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [cloudReady, cloudUserKey, collectionsSerialized]);

  // Listening seconds and streak history are written every 20s of playback.
  useEffect(() => {
    if (!cloudReady || !cloudUserKey) return;
    if (lastListeningBucketRef.current === null) {
      lastListeningBucketRef.current = listeningBucket;
      return;
    }
    if (listeningBucket === lastListeningBucketRef.current) return;
    lastListeningBucketRef.current = listeningBucket;
    const timer = window.setTimeout(() => {
      saveUserDataToFirebase(
        cloudUserKey,
        favoriteIdsRef.current,
        playHistoryRef.current,
        playlistsRef.current,
        cloudFlushSnapshotRef.current?.taste
      ).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [cloudReady, cloudUserKey, listeningBucket]);

  // Flush listening hours when playback actually pauses.
  useEffect(() => {
    const wasPlaying = wasPlayingRef.current;
    wasPlayingRef.current = isPlaying;
    if (!cloudReady || !cloudUserKey || isPlaying || !wasPlaying) return;
    saveUserDataToFirebase(
      cloudUserKey,
      favoriteIdsRef.current,
      playHistoryRef.current,
      playlistsRef.current,
      cloudFlushSnapshotRef.current?.taste
    ).catch(() => {});
  }, [cloudReady, cloudUserKey, isPlaying]);

  useEffect(() => {
    const flushOnLeave = () => {
      void flushCloudSnapshot();
    };
    window.addEventListener('beforeunload', flushOnLeave);
    return () => window.removeEventListener('beforeunload', flushOnLeave);
  }, [flushCloudSnapshot]);

  useEffect(() => {
    if (!cloudReady || !cloudUserKey) return;
    const timer = window.setTimeout(() => {
      saveProfileToFirebase(cloudUserKey, profile).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [cloudReady, cloudUserKey, profile]);

  // Change-only cloud sync for account settings. Nothing is written when the
  // snapshot matches the last synced state (including right after login hydration).
  useEffect(() => {
    if (!cloudReady || !cloudUserKey || !cloudSettingsLoaded) return;
    if (settingsSerialized === settingsBaselineRef.current) return;
    const seq = ++settingsSaveSeqRef.current;
    const timer = window.setTimeout(() => {
      const snapshot = settingsSnapshotRef.current;
      const serializedAtSave = serializeSettingsSnapshot(snapshot);
      saveUserSettingsToFirebase(cloudUserKey, {
        ...snapshot,
        updatedAt: new Date().toISOString(),
      })
        .then((ok) => {
          if (ok && seq === settingsSaveSeqRef.current) {
            settingsBaselineRef.current = serializedAtSave;
          }
        })
        .catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [cloudReady, cloudUserKey, cloudSettingsLoaded, settingsSerialized]);

  const recordSignal: NyrPlayContextValue['recordSignal'] = useCallback(
    (kind, trackId, extra = {}) => {
      if (!trackId) return;
      api.feedback({ trackId, kind, ...extra })
        .then((result) => {
          setRecommendationInsights(result.insights);
          scheduleRecommendations();
        })
        .catch(() => {
          // Offline learning signals are deliberately dropped rather than faked.
        });
    },
    [scheduleRecommendations]
  );

  useEffect(() => {
    recordSignalRef.current = recordSignal;
  }, [recordSignal]);

  const closeAllPopups = useCallback(() => {
    setNotificationsOpenState(false);
    setCommandPaletteOpenState(false);
    setQueueOpenState(false);
    setActiveModalState(null);
    setActivePopoverIdState(null);
    setAlertConfig(null);
  }, []);

  const setNotificationsOpen: React.Dispatch<React.SetStateAction<boolean>> = useCallback((value) => {
    setNotificationsOpenState((prev) => {
      const next = typeof value === 'function' ? value(prev) : value;
      if (next) {
        setCommandPaletteOpenState(false);
        setQueueOpenState(false);
        setActiveModalState(null);
        setActivePopoverIdState(null);
        setAlertConfig(null);
      }
      return next;
    });
  }, []);

  const setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>> = useCallback((value) => {
    setCommandPaletteOpenState((prev) => {
      const next = typeof value === 'function' ? value(prev) : value;
      if (next) {
        setNotificationsOpenState(false);
        setQueueOpenState(false);
        setActiveModalState(null);
        setActivePopoverIdState(null);
        setAlertConfig(null);
      }
      return next;
    });
  }, []);

  const setQueueOpen: React.Dispatch<React.SetStateAction<boolean>> = useCallback((value) => {
    setQueueOpenState((prev) => {
      const next = typeof value === 'function' ? value(prev) : value;
      if (next) {
        setNotificationsOpenState(false);
        setCommandPaletteOpenState(false);
        setActiveModalState(null);
        setActivePopoverIdState(null);
        setAlertConfig(null);
      }
      return next;
    });
  }, []);

  const setActiveModal = useCallback((modal: ActiveModal | null) => {
    setActiveModalState(modal);
    setActivePopoverIdState(null);
    if (modal !== null) {
      setNotificationsOpenState(false);
      setCommandPaletteOpenState(false);
      setQueueOpenState(false);
      setAlertConfig(null);
    }
  }, []);

  const setActivePopoverId = useCallback((id: string | null) => {
    setActivePopoverIdState(id);
    if (id !== null) {
      setNotificationsOpenState(false);
      setCommandPaletteOpenState(false);
      setQueueOpenState(false);
      setAlertConfig(null);
    }
  }, []);

  const showAlert = useCallback((config: AlertConfig) => {
    setNotificationsOpenState(false);
    setCommandPaletteOpenState(false);
    setQueueOpenState(false);
    setActiveModalState(null);
    setActivePopoverIdState(null);
    setAlertConfig(config);
  }, []);

  const closeAlert = useCallback(() => {
    setAlertConfig(null);
  }, []);

  // Persist local preferences, playlists and the active queue scoped by UID.
  useEffect(() => {
    try {
      const targetKey = stateStorageKey(firebaseUid);
      localStorage.setItem(
        targetKey,
        JSON.stringify({
          playlists,
          favoriteIds,
          playHistory,
          cloudTaste,
          currentTrackId,
          queueIds,
          selectedPlaylistId,
          selectedArtistId,
          appearance,
          audio,
          lyrics,
          playback,
          library,
          integrations,
          profile,
          totalListeningSec,
          dailyListeningSec,
          trackPlayCounts,
        })
      );
      if (firebaseUid) {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch {
      // ignore quota errors
    }
  }, [
    firebaseUid,
    playlists,
    favoriteIds,
    playHistory,
    cloudTaste,
    currentTrackId,
    queueIds,
    selectedPlaylistId,
    selectedArtistId,
    appearance,
    audio,
    lyrics,
    playback,
    library,
    integrations,
    profile,
    totalListeningSec,
    dailyListeningSec,
    trackPlayCounts,
  ]);

  // Monitor battery status when Reduce Motion on Battery is enabled
  useEffect(() => {
    if (!appearance.reduceMotionOnBattery) {
      setOnBatteryPower(false);
      return;
    }
    let cleanup: (() => void) | undefined;
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        charging: boolean;
        addEventListener: (ev: string, cb: () => void) => void;
        removeEventListener: (ev: string, cb: () => void) => void;
      }>;
    };
    nav.getBattery?.()
      .then((bat) => {
        const update = () => setOnBatteryPower(!bat.charging);
        update();
        bat.addEventListener('chargingchange', update);
        cleanup = () => bat.removeEventListener('chargingchange', update);
      })
      .catch(() => {});

    return () => cleanup?.();
  }, [appearance.reduceMotionOnBattery]);

  // Apply appearance tokens + accent palette + UI density + GPU mode to root HTML element
  useEffect(() => {
    const html = document.documentElement;
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
    const isDark =
      appearance.themeMode === 'dark' ||
      appearance.themeMode === 'amoled' ||
      (appearance.themeMode === 'system' && prefersDark);

    html.classList.toggle('dark', isDark);
    html.classList.toggle('amoled', appearance.themeMode === 'amoled');
    html.classList.toggle('material-solid', appearance.materialStyle === 'solid');
    html.classList.toggle('material-contrast', appearance.materialStyle === 'high-contrast');
    html.classList.toggle('radius-sharp', appearance.cornerRadius === 'sharp');
    html.classList.toggle('radius-pill', appearance.cornerRadius === 'pill');
    html.classList.toggle('density-compact', appearance.uiDensity === 'compact');
    html.classList.toggle('density-airy', appearance.uiDensity === 'airy');
    html.classList.toggle('no-gpu-fx', !appearance.hardwareAcceleration);
    html.classList.toggle(
      'reduce-motion',
      appearance.motionProfile === 'reduced' || !appearance.adaptiveLiquidMotion || onBatteryPower
    );

    const accent = normalizeHex(appearance.accentColor);
    const onAccent = getOnAccentColor(accent);
    const glow = mixHex(accent, '#FFFFFF', 0.34);
    const softText = mixHex(accent, '#FFFFFF', 0.62);
    const deepLightText = mixHex(accent, '#000000', 0.22);

    persistAccentHex(accent);
    applyAccentCssVars(accent);
    html.style.setProperty('--nyr-accent', accent);
    html.style.setProperty('--nyr-accent-glow', glow);
    html.style.setProperty('--nyr-on-accent', onAccent);
    html.style.setProperty('--color-electric-purple', accent);
    html.style.setProperty('--color-lavender-glow', glow);
    html.style.setProperty('--color-dark-primary-container', accent);
    html.style.setProperty('--color-light-primary-container', accent);
    html.style.setProperty('--color-dark-on-primary-container', onAccent);
    html.style.setProperty('--color-light-on-primary-container', onAccent);
    html.style.setProperty('--color-dark-primary', softText);
    html.style.setProperty('--color-light-primary', deepLightText);

    const blurPx = Math.round((appearance.blurIntensity / 100) * 44);
    html.style.setProperty('--nyr-blur', `${blurPx}px`);
    html.style.setProperty('--nyr-glass-alpha', `${Math.max(0.18, (appearance.glassOpacity / 100) * 0.68).toFixed(2)}`);
    html.style.setProperty('--nyr-specular', appearance.specularEdgeHighlight ? '0.20' : '0.0');
    html.style.setProperty('--nyr-motion-scale', String(appearance.orbDriftSpeed));

    // Ensure blur is applied to .liquid-glass elements by injecting a style rule
    // This works around potential CSS variable + backdrop-filter browser issues
    let styleEl = document.getElementById('nyr-dynamic-blur');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'nyr-dynamic-blur';
      document.head.appendChild(styleEl);
    }
    const glassAlpha = Math.max(0.18, (appearance.glassOpacity / 100) * 0.68).toFixed(2);
    const specular = appearance.specularEdgeHighlight ? '0.20' : '0.0';
    const isSolid = appearance.materialStyle === 'solid';
    const noGpuFx = !appearance.hardwareAcceleration;

    if (isSolid || noGpuFx) {
      styleEl.textContent = `
        .liquid-glass {
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
          background-color: ${isSolid ? (isDark ? '#1A1624' : '#FFFFFF') : `rgba(16, 13, 22, ${glassAlpha})`} !important;
        }
      `;
    } else {
      styleEl.textContent = `
        .liquid-glass {
          backdrop-filter: blur(${blurPx}px) saturate(150%) !important;
          -webkit-backdrop-filter: blur(${blurPx}px) saturate(150%) !important;
          background-color: rgba(16, 13, 22, ${glassAlpha}) !important;
          box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, ${specular}), inset 0 -1px 0 0 rgba(255, 255, 255, 0.05), 0 20px 44px -12px rgba(0, 0, 0, 0.65) !important;
        }
        html:not(.dark) .liquid-glass {
          background-color: rgba(255, 255, 255, 0.72) !important;
          border-color: rgba(99, 14, 212, 0.14) !important;
          box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, 0.9), 0 18px 36px -14px rgba(82, 55, 135, 0.16) !important;
        }
        html.amoled .liquid-glass {
          background-color: rgba(5, 4, 8, 0.84) !important;
          box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, 0.14), 0 24px 48px -12px rgba(0, 0, 0, 0.92) !important;
        }
      `;
    }
  }, [appearance, onBatteryPower]);

  // Sync audio DSP + volume
  useEffect(() => {
    audioEngine.updateDSP(audio);
  }, [audio]);

  // Pre-processed Karaoke stem attachment & smart persistence across tracks
  // Note: NEVER triggers heavy live AI separation during playback.
  useEffect(() => {
    if (!audio.karaokeMode) {
      setKaraokeStatus({ state: 'idle', progress: 0, stage: '' });
      return;
    }
    const trackId = currentTrack.id;
    const vid = (currentTrack.videoId || currentTrack.id || '').trim();
    const isProcessed = Boolean(vid && !currentTrack.localUrl && karaokeReadyIds.includes(vid));

    if (!isProcessed) {
      // Switching to an unprocessed track automatically turns Karaoke Mode OFF
      setAudio((prev) => (prev.karaokeMode ? { ...prev, karaokeMode: false } : prev));
      setKaraokeStatus({ state: 'idle', progress: 0, stage: '' });
      audioEngine.detachKaraokeStem();
      return;
    }

    setKaraokeStatus({
      state: 'ready',
      progress: 100,
      stage: 'Instrumen Karaoke Aktif',
    });
    void audioEngine.attachKaraokeStem(trackId, karaokeStreamUrlFor(vid));
  }, [audio.karaokeMode, currentTrack.id, currentTrack.localUrl, currentTrack.videoId, karaokeReadyIds]);

  useEffect(() => {
    return () => {
      if (modelPollTimerRef.current !== null) {
        window.clearTimeout(modelPollTimerRef.current);
      }
      if (karaokeJobPollTimerRef.current !== null) {
        window.clearTimeout(karaokeJobPollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    audioEngine.setVolume(volume);
  }, [volume]);

  // Keep screen awake during playback when Prevent Windows Sleep is enabled
  useEffect(() => {
    if (!playback.preventSleep || !isPlaying) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    nav.wakeLock?.request('screen')
      .then((s) => {
        sentinel = s;
      })
      .catch(() => {});

    return () => {
      sentinel?.release().catch(() => {});
    };
  }, [playback.preventSleep, isPlaying]);

  const dismissSplash = useCallback(() => {
    setSplashVisible(false);
  }, []);

  const updateProfile = useCallback((patch: Partial<UserProfile>) => {
    const blockedMessages: { title: string; body: string }[] = [];
    setProfile((prev) => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const safeNext: UserProfile = {
        ...prev,
        ...(patch.vibe !== undefined ? { vibe: patch.vibe } : {}),
        ...(patch.publicProfile !== undefined ? { publicProfile: patch.publicProfile } : {}),
        ...(patch.shareActivity !== undefined ? { shareActivity: patch.shareActivity } : {}),
        ...(patch.weeklyRecap !== undefined ? { weeklyRecap: patch.weeklyRecap } : {}),
        ...(patch.streakDays !== undefined ? { streakDays: patch.streakDays } : {}),
        ...(patch.tier !== undefined ? { tier: patch.tier } : {}),
      };

      // Email is strictly immutable after account initialization
      if (patch.email !== undefined && patch.email !== prev.email) {
        blockedMessages.push({
          title: 'Email Permanen',
          body: 'Alamat email terikat dengan akun dan tidak dapat diubah.',
        });
      }

      if (patch.bio !== undefined) {
        safeNext.bio = sanitizeSafeText(patch.bio, 500);
      }

      let avatarChanged = false;
      if (patch.avatar !== undefined) {
        const sanitizedUrl = sanitizeHttpsUrl(patch.avatar);
        const prevHttps = sanitizeHttpsUrl(prev.avatar);
        if (sanitizedUrl && sanitizedUrl !== prevHttps) {
          const avatarCd = getCooldownStatus(prev.avatarUpdatedAt, AVATAR_COOLDOWN_MS, nowMs);
          if (avatarCd.allowed) {
            safeNext.avatar = sanitizedUrl;
            safeNext.avatarUpdatedAt = nowIso;
            if (patch.avatarFileId !== undefined) {
              safeNext.avatarFileId = sanitizeSafeText(patch.avatarFileId, 160);
            }
            avatarChanged = true;
          } else {
            blockedMessages.push({
              title: 'Batas Ganti Foto Profil',
              body: `Foto profil hanya bisa diganti 1x per 7 hari. Tunggu ${formatRemainingDurationId(avatarCd.remainingMs)}.`,
            });
          }
        } else if (!sanitizedUrl && patch.avatar && patch.avatar !== prev.avatar) {
          // Local bundled fallback asset allowed only if same or not pushing new cloud URL
          safeNext.avatar = patch.avatar;
        }
      }

      let nameChanged = false;
      if (patch.name !== undefined) {
        const nameViolation = inspectDisplayName(patch.name);
        if (nameViolation) {
          blockedMessages.push({
            title: 'Display Name Ditolak',
            body: nameViolation.message,
          });
        } else {
          const cleanName = sanitizeSafeText(patch.name, 120);
          if (cleanName && cleanName !== sanitizeSafeText(prev.name, 120)) {
            const nameCd = getCooldownStatus(prev.nameUpdatedAt, DISPLAY_NAME_COOLDOWN_MS, nowMs);
            if (nameCd.allowed) {
              safeNext.name = cleanName;
              safeNext.nameUpdatedAt = nowIso;
              nameChanged = true;
            } else {
              blockedMessages.push({
                title: 'Batas Ganti Display Name',
                body: `Display name hanya bisa diganti 1x per 14 hari. Tunggu ${formatRemainingDurationId(nameCd.remainingMs)}.`,
              });
            }
          }
        }
      }

      let usernameChanged = false;
      if (patch.username !== undefined) {
        const usernameViolation = inspectUsername(patch.username);
        if (usernameViolation) {
          blockedMessages.push({
            title: 'Username Ditolak',
            body: usernameViolation.message,
          });
        } else {
          const cleanUsername = sanitizeSafeText(patch.username, 64);
          if (cleanUsername && cleanUsername !== sanitizeSafeText(prev.username, 64)) {
            const userCd = getCooldownStatus(prev.usernameUpdatedAt, USERNAME_COOLDOWN_MS, nowMs);
            if (userCd.allowed) {
              safeNext.username = cleanUsername;
              safeNext.usernameUpdatedAt = nowIso;
              usernameChanged = true;
            } else {
              blockedMessages.push({
                title: 'Batas Ganti Username',
                body: `Username hanya bisa diganti 1x per 30 hari. Tunggu ${formatRemainingDurationId(userCd.remainingMs)}.`,
              });
            }
          }
        }
      }

      const uid = firebaseUidRef.current;
      if (uid && authMode === 'online') {
        saveProfileToFirebase(uid, safeNext, {
          changedFields: {
            avatar: avatarChanged,
            name: nameChanged,
            username: usernameChanged,
          },
        }).catch(() => {});
        if (nameChanged || avatarChanged) {
          getFirebaseTokenStatus(false)
            .then((tokenState) => {
              if (tokenState.status !== 'valid') return;
              return api.updateProfileMetadata(tokenState.token, {
                ...(nameChanged ? { displayName: safeNext.name } : {}),
                ...(avatarChanged ? { avatarUrl: safeNext.avatar || null } : {}),
              });
            })
            .catch(() => {});
        }
        if (initialAuth?.profile && initialAuth.profile.firebaseUid === uid) {
          saveOfflineProfileCache({
            ...initialAuth.profile,
            displayName: safeNext.name || initialAuth.profile.displayName,
            avatarUrl: safeNext.avatar || initialAuth.profile.avatarUrl,
          });
        }
      }
      return safeNext;
    });
    for (const msg of blockedMessages) {
      pushToast(msg.title, msg.body, 'warning');
    }
  }, [authMode, initialAuth, pushToast]);

  const linkLegacyAccount = useCallback(async (legacyPassword: string) => {
    const tokenState = await getFirebaseTokenStatus(true);
    if (tokenState.status !== 'valid') {
      return { ok: false, error: 'You must be online and signed in to link a legacy account.' };
    }
    try {
      const res = await api.linkLegacyAccount(tokenState.token, legacyPassword);
      saveOfflineProfileCache(res.profile);
      setHasUnlinkedLegacyAccount(false);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Could not link legacy local account.',
      };
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string, otpCode: string) => {
      try {
        const result = await loginWithFirebaseAndOtp({ email, password, otpCode });
        if (result.status === 'sync_retry_required') {
          return {
            success: false,
            error: result.message,
            pendingSync: result.pendingSync,
          };
        }
        const bridged = result.profile;
        const switchedUser = Boolean(firebaseUidRef.current && firebaseUidRef.current !== bridged.firebaseUid);
        applyAuthenticatedProfile(bridged, switchedUser, result.hasUnlinkedLegacyAccount);
        return {
          success: true,
          name: bridged.displayName || 'Listener',
          email: bridged.email || email.trim(),
          profile: bridged,
        };
      } catch (error) {
        if (error instanceof ApiError || error instanceof Error) {
          return { success: false, error: error.message };
        }
        return { success: false, error: 'Login failed. Please try again.' };
      }
    },
    [applyAuthenticatedProfile]
  );

  const navigate = useCallback(
    (
      view: AppView,
      opts?: { settingsTab?: SettingsTab; playlistId?: string; artistId?: string; collectionTab?: CollectionTab }
    ) => {
      if (view !== 'lyrics') {
        lastNonLyricsViewRef.current = view;
      }
      if (view !== 'search') {
        setGlobalSearchQuery('');
      }
      setActiveView(view);
      if (opts?.settingsTab) setSettingsTab(opts.settingsTab);
      if (opts?.collectionTab) setCollectionTab(opts.collectionTab);
      if (opts?.playlistId) setSelectedPlaylistId(opts.playlistId);
      if (opts?.artistId) setSelectedArtistId(opts.artistId);
      setNotificationsOpenState(false);
      setCommandPaletteOpenState(false);
      setActiveModalState(null);
      setActivePopoverIdState(null);
    },
    []
  );

  const closeLyricsView = useCallback(() => {
    navigate(lastNonLyricsViewRef.current || 'home');
  }, [navigate]);

  // Auto-pause whenever headset/audio output is plugged in or unplugged.
  const handleHeadsetAutoPause = useCallback(() => {
    if (!isPlayingRef.current) return;
    setIsPlaying(false);
    void audioEngine.setPlaying(false);
    pushToast('Musik dijeda', 'Perangkat audio berubah (headset terpasang atau tercabut).', 'info');
  }, [pushToast]);

  useHeadsetAutoPause({
    isPlaying,
    onAutoPause: handleHeadsetAutoPause,
  });

  const registerCatalogTracks = useCallback((incoming: Track[]) => {
    if (incoming.length === 0) return;
    const filtered = filterOfficialTracks(incoming, DEFAULT_LIBRARY_FILTER_OPTIONS);
    if (filtered.length === 0) return;
    registerFuzzyTracks(filtered);
    const map = catalogTracksRef.current;
    for (const track of filtered) {
      if (!track.id) continue;
      map.set(track.id, track);
    }
    while (map.size > 600) {
      const oldestKey = map.keys().next().value;
      if (!oldestKey) break;
      map.delete(oldestKey);
    }
  }, []);

  useEffect(() => {
    if (tracks.length > 0) registerFuzzyTracks(tracks);
  }, [tracks]);

  const resolveTrackById = useCallback((trackId: string): Track | undefined => {
    if (!trackId) return undefined;
    return (
      tracksRef.current.find((t) => t.id === trackId) ??
      recommendedTracksRef.current.find((t) => t.id === trackId) ??
      catalogTracksRef.current.get(trackId)
    );
  }, []);

  const getShufflePool = useCallback((): Track[] => {
    const seen = new Set<string>();
    const merged: Track[] = [];
    for (const tr of tracksRef.current) {
      if (!tr.id || seen.has(tr.id)) continue;
      seen.add(tr.id);
      merged.push(tr);
    }
    for (const tr of catalogTracksRef.current.values()) {
      if (!tr.id || seen.has(tr.id)) continue;
      seen.add(tr.id);
      merged.push(tr);
    }
    for (const tr of recommendedTracksRef.current) {
      if (!tr.id || seen.has(tr.id)) continue;
      seen.add(tr.id);
      merged.push(tr);
    }
    return merged;
  }, []);

  const ensureShuffleCatalogForTrack = useCallback(
    (seed: Track) => {
      if (!seed?.id || !seed.title || seed.localUrl) return;
      if (seededShuffleIdsRef.current.has(seed.id)) return;
      const seedScene = detectTrackScene(seed);
      const compatibleCount = getShufflePool().filter((tr) => {
        if (!tr.id || tr.id === seed.id) return false;
        const sc = detectTrackScene(tr);
        return seedScene === 'neutral' || sc === seedScene;
      }).length;
      seededShuffleIdsRef.current.add(seed.id);
      if (seedScene !== 'neutral' && compatibleCount >= 6) {
        return;
      }
      api
        .seedShuffleRelated({
          trackId: seed.videoId || seed.id,
          title: seed.title,
          artist: seed.artist,
          category: seed.category,
          maxAdd: 8,
        })
        .then((res) => {
          if (res?.added?.length) {
            registerCatalogTracks(res.added);
          }
        })
        .catch(() => {});
    },
    [getShufflePool, registerCatalogTracks]
  );

  const playTrackEntity = useCallback(
    (target: Track, openLyrics = false, direction: 'forward' | 'backward' = 'forward') => {
      if (!target?.id) return;

      const previousTrack = currentTrackRef.current;
      if (direction === 'forward' && previousTrack.id && previousTrack.id !== target.id) {
        const stack = shuffleBackStackRef.current;
        if (stack[stack.length - 1] !== previousTrack.id) {
          shuffleBackStackRef.current = [...stack.slice(-49), previousTrack.id];
        }
      }
      shuffleCycleRef.current.add(target.id);
      recentTracksRef.current = [target, ...recentTracksRef.current.filter((t) => t.id !== target.id)].slice(0, 4);
      const aKey = artistKeyOf(target);
      if (aKey) {
        recentArtistsRef.current = [...recentArtistsRef.current.slice(-5), aKey];
      }
      if (shuffleRef.current) {
        ensureShuffleCatalogForTrack(target);
      }

      if (audio.crossfadeSec > 0 && audio.gaplessPlayback) {
        setCrossfadeDirection(direction);
        setCrossfadeAnimating(true);
        setTimeout(() => setCrossfadeAnimating(false), audio.crossfadeSec * 1000);
      }

      setTracks((prev) => (prev.some((track) => track.id === target.id) ? prev : [target, ...prev]));
      scrobbledTrackRef.current = null;
      autoTransitionTriggeredRef.current = '';
      if (activePlaylistIdRef.current) {
        const activePl = playlistsRef.current.find((p) => p.id === activePlaylistIdRef.current);
        if (!activePl || !activePl.trackIds.includes(target.id)) {
          setActivePlaylistId(null);
          activePlaylistIdRef.current = null;
        }
      }
      currentTrackRef.current = target;
      setCurrentTrackId(target.id);
      setProgressSec(0);
      setIsPlaying(true);

      if (!audio.keepFxAcrossTracks && (audio.fxMode !== 'normal' || audio.speed !== 1.0 || audio.pitch !== 0)) {
        setAudio((prev) => ({
          ...prev,
          fxMode: 'normal',
          speed: 1.0,
          pitch: 0.0,
          reverb: 0,
        }));
      }

      if (!audio.gaplessPlayback && audio.crossfadeSec > 0) {
        audioEngine.triggerCrossfade(Math.min(2, audio.crossfadeSec / 3));
      }

      audioEngine.setTrack(target, true);
      setPlayHistory((prev) => [target.id, ...prev.filter((id) => id !== target.id)].slice(0, 50));
      setTrackPlayCounts((prev) => ({
        ...prev,
        [target.id]: (prev[target.id] ?? target.plays ?? 0) + 1,
      }));
      if (!target.localUrl) {
        api.recordPlayedTrack(target)
          .then((res) => {
            if (res?.track?.id) {
              setTracks((prev) =>
                prev.map((item) => (item.id === res.track.id ? { ...item, ...res.track } : item))
              );
            }
          })
          .catch(() => {});
        if (authMode === 'online' && firebaseUidRef.current) {
          upsertCloudCatalogTracks([target]).catch(() => {});
        }
      }
      recordSignalRef.current('play', target.id, { query: globalSearchQuery });
      if (openLyrics) {
        setActiveView('lyrics');
      }
    },
    [
      audio.keepFxAcrossTracks,
      audio.fxMode,
      audio.speed,
      audio.pitch,
      audio.gaplessPlayback,
      audio.crossfadeSec,
      authMode,
      globalSearchQuery,
      ensureShuffleCatalogForTrack,
    ]
  );

  const playTrack = useCallback(
    (trackId: string, openLyrics = false) => {
      const target = resolveTrackById(trackId);
      if (!target) return;
      playTrackEntity(target, openLyrics);
    },
    [resolveTrackById, playTrackEntity]
  );

  const togglePlayPause = useCallback(() => {
    if (!currentTrack.id) return;
    if (isPlayingRef.current) {
      setIsPlaying(false);
      void audioEngine.setPlaying(false);
    } else {
      setIsPlaying(true);
      if (audioEngine.getCurrentTrackId() !== currentTrackRef.current.id) {
        const resumeAt = progressSec;
        void audioEngine.setTrack(currentTrackRef.current, true).then(() => {
          if (resumeAt > 0.5) {
            audioEngine.seekAudio(resumeAt);
          }
        });
      } else {
        void audioEngine.setPlaying(true);
      }
    }
  }, [currentTrack.id, progressSec]);

  const playNext = useCallback(() => {
    const libraryPool = tracksRef.current;
    const shufflePool = shuffle ? getShufflePool() : libraryPool;
    const pool = shufflePool.length > 0 ? shufflePool : libraryPool;
    if (pool.length === 0) return;
    const currentId = currentTrackRef.current.id;

    if (currentId && progressSec > 2 && currentTrackRef.current.durationSec > 0 && progressSec < currentTrackRef.current.durationSec * 0.3) {
      skippedIdsRef.current = [currentId, ...skippedIdsRef.current.filter((id) => id !== currentId)].slice(0, 30);
      recordSignalRef.current('skip', currentId, {
        positionSec: progressSec,
        durationSec: currentTrackRef.current.durationSec,
      });
    }

    const activeQueue = queueIds.filter((id) => Boolean(resolveTrackById(id)));
    if (activeQueue.length > 0) {
      const currentIndex = activeQueue.indexOf(currentId);
      const ordered =
        currentIndex >= 0
          ? [...activeQueue.slice(currentIndex + 1), ...activeQueue.slice(0, currentIndex)]
          : activeQueue;
      const nextId = ordered.find((id) => id !== currentId);
      if (nextId) {
        setQueueIds((prev) => prev.filter((id) => id !== nextId && id !== currentId));
        const next = resolveTrackById(nextId);
        if (next) {
          playTrackEntity(next, false, 'forward');
          return;
        }
      }
    }

    if (shuffle && pool.length > 1) {
      const picked = pickNextSmartShuffleTrack({
        currentTrack: currentTrackRef.current,
        pool,
        cyclePlayedIds: shuffleCycleRef.current,
        recentArtistKeys: recentArtistsRef.current,
        recentTracks: recentTracksRef.current,
        favoriteIds: favoriteIdsRef.current,
        taste: cloudTasteRef.current,
        skippedIds: skippedIdsRef.current,
      });
      if (picked.cycleReset) {
        shuffleCycleRef.current.clear();
        if (currentId) shuffleCycleRef.current.add(currentId);
      }
      if (picked.track) {
        playTrackEntity(picked.track, false, 'forward');
        return;
      }
    }

    const order = activeQueue.length > 0 ? activeQueue : pool.map((track) => track.id);
    const index = order.indexOf(currentId);
    const nextId = order[(index + 1) % order.length];
    const next = resolveTrackById(nextId);
    if (next) playTrackEntity(next, false, 'forward');
  }, [queueIds, shuffle, playTrackEntity, progressSec, getShufflePool, resolveTrackById]);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  const resolveUpcomingTrack = useCallback((): { track: Track; fromQueue: boolean } | null => {
    const libraryPool = tracksRef.current;
    const shufflePool = shuffleRef.current ? getShufflePool() : libraryPool;
    const pool = shufflePool.length > 0 ? shufflePool : libraryPool;
    if (pool.length === 0) return null;
    const currentId = currentTrackRef.current.id;

    const activeQueue = queueIdsRef.current.filter((id) => Boolean(resolveTrackById(id)));
    if (activeQueue.length > 0) {
      const currentIndex = activeQueue.indexOf(currentId);
      const ordered =
        currentIndex >= 0
          ? [...activeQueue.slice(currentIndex + 1), ...activeQueue.slice(0, currentIndex)]
          : activeQueue;
      const nextId = ordered.find((id) => id !== currentId);
      if (nextId) {
        const next = resolveTrackById(nextId);
        if (next) return { track: next, fromQueue: true };
      }
    }

    if (shuffleRef.current && pool.length > 1) {
      const picked = pickNextSmartShuffleTrack({
        currentTrack: currentTrackRef.current,
        pool,
        cyclePlayedIds: shuffleCycleRef.current,
        recentArtistKeys: recentArtistsRef.current,
        recentTracks: recentTracksRef.current,
        favoriteIds: favoriteIdsRef.current,
        taste: cloudTasteRef.current,
        skippedIds: skippedIdsRef.current,
      });
      if (picked.track) {
        return { track: picked.track, fromQueue: false };
      }
    }

    const index = pool.findIndex((track) => track.id === currentId);
    const next = pool[(index + 1) % pool.length];
    return next ? { track: next, fromQueue: false } : null;
  }, [getShufflePool, resolveTrackById]);

  const playNextWithTransition = useCallback(
    (reason: 'auto' | 'outro-trim') => {
      if (repeatModeRef.current === 'one') return;
      if (audioEngine.isTransitionActive()) return;
      const curr = currentTrackRef.current;
      if (!curr.id) return;
      if (autoTransitionTriggeredRef.current === curr.id) return;

      const upcoming = resolveUpcomingTrack();
      if (!upcoming || upcoming.track.id === curr.id) {
        if (reason === 'outro-trim') playNextRef.current();
        return;
      }

      const nextTrack = upcoming.track;
      const pl = activePlaylistIdRef.current
        ? playlistsRef.current.find((p) => p.id === activePlaylistIdRef.current)
        : undefined;
      const isPlaylistMix = Boolean(
        pl?.mixEnabled && pl.trackIds.includes(curr.id) && pl.trackIds.includes(nextTrack.id)
      );

      let mixConfig: MixTransitionConfig | undefined;
      let durSec = 0;
      if (isPlaylistMix && pl) {
        mixConfig = pl.mixTransitions?.[mixTransitionKey(curr.id, nextTrack.id)] ?? MIX_PRESETS.auto;
        durSec = transitionDurationSec(mixConfig.bars, curr.bpm);
      } else if (audioRef.current.crossfadeSec > 0) {
        durSec = audioRef.current.crossfadeSec;
      }

      if (durSec <= 0) {
        if (reason === 'outro-trim') {
          autoTransitionTriggeredRef.current = curr.id;
          playNextRef.current();
        }
        return;
      }

      const pos = audioEngine.getPositionSec() ?? 0;
      const remaining = curr.durationSec > 0 ? Math.max(1.2, curr.durationSec - pos) : durSec;
      const actualDur = Math.min(durSec, remaining);
      autoTransitionTriggeredRef.current = curr.id;

      recordSignalRef.current('complete', curr.id, {
        positionSec: Math.round(pos),
        durationSec: curr.durationSec,
      });

      setCrossfadeDirection('forward');
      setCrossfadeAnimating(true);
      window.setTimeout(() => setCrossfadeAnimating(false), Math.round(actualDur * 1000));

      void audioEngine
        .startTransition(nextTrack, {
          durationSec: actualDur,
          ...(mixConfig ? { mixConfig } : {}),
        })
        .then((started) => {
          if (!started && reason === 'outro-trim') {
            playNextRef.current();
          }
        });
    },
    [resolveUpcomingTrack]
  );

  useEffect(() => {
    playNextWithTransitionRef.current = playNextWithTransition;
  }, [playNextWithTransition]);

  const playPrev = useCallback(() => {
    const liveSec = audioEngine.getPositionSec() ?? progressSec;
    if (liveSec > 5) {
      setProgressSec(0);
      audioEngine.seekAudio(0);
      if (isPlayingRef.current) {
        void audioEngine.setPlaying(true);
      }
      return;
    }
    const pool = tracksRef.current;
    if (pool.length === 0) return;
    while (shuffleBackStackRef.current.length > 0) {
      const prevId = shuffleBackStackRef.current[shuffleBackStackRef.current.length - 1];
      shuffleBackStackRef.current = shuffleBackStackRef.current.slice(0, -1);
      const prevTrack = resolveTrackById(prevId);
      if (prevTrack && prevTrack.id !== currentTrackRef.current.id) {
        playTrackEntity(prevTrack, false, 'backward');
        return;
      }
    }
    const index = pool.findIndex((track) => track.id === currentTrackRef.current.id);
    const previous = index >= 0 ? pool[(index - 1 + pool.length) % pool.length] : pool[pool.length - 1];
    if (previous) playTrackEntity(previous, false, 'backward');
  }, [progressSec, playTrackEntity, resolveTrackById]);

  const seekTo = useCallback(
    (sec: number) => {
      const duration = currentTrackRef.current.durationSec;
      const clamped = Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, sec));
      setProgressSec(clamped);
      audioEngine.seekAudio(clamped);
    },
    []
  );

  const skipBy = useCallback(
    (deltaSec: number) => {
      seekTo(progressSec + deltaSec);
    },
    [progressSec, seekTo]
  );

  // Media element callbacks: real progress, duration sync, completion and playback failures.
  useEffect(() => {
    audioEngine.setEventHandlers({
      onTimeUpdate: (sec, dur) => {
        setProgressSec((prev) => (Math.abs(prev - sec) > 0.12 ? sec : prev));
        if (!isPlayingRef.current || audioEngine.isTransitionActive()) return;
        const curr = currentTrackRef.current;
        const totalDur = dur > 0 ? dur : curr.durationSec;
        if (!curr.id || totalDur <= 20 || autoTransitionTriggeredRef.current === curr.id) return;
        if (repeatModeRef.current === 'one') return;

        const pl = activePlaylistIdRef.current
          ? playlistsRef.current.find((p) => p.id === activePlaylistIdRef.current)
          : undefined;
        let triggerWindow = 0;
        if (pl?.mixEnabled && pl.trackIds.includes(curr.id)) {
          const currIdx = pl.trackIds.indexOf(curr.id);
          const nextId =
            currIdx >= 0 && currIdx + 1 < pl.trackIds.length ? pl.trackIds[currIdx + 1] : '';
          const cfg =
            (nextId && pl.mixTransitions?.[mixTransitionKey(curr.id, nextId)]) || MIX_PRESETS.auto;
          triggerWindow = transitionDurationSec(cfg.bars, curr.bpm);
        } else if (audioRef.current.crossfadeSec > 0) {
          triggerWindow = audioRef.current.crossfadeSec;
        }
        const remaining = totalDur - sec;
        if (triggerWindow > 0 && remaining <= triggerWindow && remaining > 0.45) {
          playNextWithTransitionRef.current('auto');
        }
      },
      onDurationChange: (durSec) => {
        const activeId = currentTrackRef.current.id;
        if (!activeId || durSec <= 0) return;
        setTracks((prev) =>
          prev.map((tr) =>
            tr.id === activeId && (!tr.durationSec || Math.abs(tr.durationSec - durSec) > 3)
              ? { ...tr, durationSec: durSec, durationLabel: formatDurationLabel(durSec) }
              : tr
          )
        );
      },
      onPlayingStateChange: (playing) => {
        setIsPlaying(playing);
      },
      onTransitionComplete: (nextTrack) => {
        const prev = currentTrackRef.current;
        if (prev.id && prev.id !== nextTrack.id) {
          const stack = shuffleBackStackRef.current;
          if (stack[stack.length - 1] !== prev.id) {
            shuffleBackStackRef.current = [...stack.slice(-49), prev.id];
          }
        }
        shuffleCycleRef.current.add(nextTrack.id);
        const aKey = artistKeyOf(nextTrack);
        if (aKey) {
          recentArtistsRef.current = [...recentArtistsRef.current.slice(-5), aKey];
        }
        setQueueIds((q) => q.filter((id) => id !== nextTrack.id && id !== prev.id));
        scrobbledTrackRef.current = null;
        autoTransitionTriggeredRef.current = '';
        currentTrackRef.current = nextTrack;
        setTracks((list) =>
          list.some((track) => track.id === nextTrack.id) ? list : [nextTrack, ...list]
        );
        setCurrentTrackId(nextTrack.id);
        setProgressSec(audioEngine.getPositionSec() ?? 0);
        setCrossfadeAnimating(false);
        setIsPlaying(true);
        setPlayHistory((h) => [nextTrack.id, ...h.filter((id) => id !== nextTrack.id)].slice(0, 50));
        setTrackPlayCounts((prev) => ({
          ...prev,
          [nextTrack.id]: (prev[nextTrack.id] ?? nextTrack.plays ?? 0) + 1,
        }));
        if (!nextTrack.localUrl) {
          api.recordPlayedTrack(nextTrack).catch(() => {});
          if (authMode === 'online' && firebaseUidRef.current) {
            upsertCloudCatalogTracks([nextTrack]).catch(() => {});
          }
        }
        recordSignalRef.current('play', nextTrack.id, { query: globalSearchQuery });
      },
      onOutroEarlyEnd: () => {
        if (!isPlayingRef.current) return;
        playNextWithTransitionRef.current('outro-trim');
      },
      onEnded: () => {
        const finished = currentTrackRef.current;
        if (finished.id) {
          recordSignalRef.current('complete', finished.id, {
            positionSec: finished.durationSec,
            durationSec: finished.durationSec,
          });
        }
        if (repeatModeRef.current === 'one') {
          audioEngine.seekAudio(0);
          void audioEngine.setPlaying(true);
          return;
        }
        playNextRef.current();
      },
      onError: (message) => {
        setIsPlaying(false);
        pushToast('Playback issue', message, 'warning');
      },
    });
  }, [authMode, globalSearchQuery, pushToast]);

  // Feed lyric vocal edge boundaries silently when Auto-Cut Silence is enabled.
  useEffect(() => {
    const tid = currentTrack.id;
    const vid = (currentTrack.videoId || tid || '').trim();
    if (!audio.silenceTrimmer || !tid) {
      audioEngine.setTrackVocalBounds(tid, null);
      return;
    }
    const cached = vocalBoundsCacheRef.current.get(tid);
    if (cached) {
      audioEngine.setTrackVocalBounds(tid, cached);
      return;
    }
    if (Array.isArray(currentTrack.lyrics) && currentTrack.lyrics.length >= 2) {
      const bounds = {
        firstLyricSec: currentTrack.lyrics[0].timeSec ?? null,
        lastLyricSec: currentTrack.lyrics[currentTrack.lyrics.length - 1].timeSec ?? null,
      };
      vocalBoundsCacheRef.current.set(tid, bounds);
      audioEngine.setTrackVocalBounds(tid, bounds);
      return;
    }
    if (!vid || currentTrack.localUrl) {
      audioEngine.setTrackVocalBounds(tid, null);
      return;
    }
    let cancelled = false;
    api
      .lyrics(vid)
      .then((res) => {
        if (cancelled) return;
        const lines = res?.lines || [];
        if (res?.hasTimestamps && lines.length >= 2) {
          const bounds = {
            firstLyricSec: lines[0].timeSec ?? null,
            lastLyricSec: lines[lines.length - 1].timeSec ?? null,
          };
          vocalBoundsCacheRef.current.set(tid, bounds);
          audioEngine.setTrackVocalBounds(tid, bounds);
        } else {
          audioEngine.setTrackVocalBounds(tid, null);
        }
      })
      .catch(() => {
        if (!cancelled) audioEngine.setTrackVocalBounds(tid, null);
      });
    return () => {
      cancelled = true;
    };
  }, [audio.silenceTrimmer, currentTrack.id, currentTrack.videoId, currentTrack.localUrl, currentTrack.lyrics]);

  // Synth fallback clock. Only runs when track has no real audio/stream source.
  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      if (audioEngine.isUsingMediaSource() || audioEngine.getPositionSec() !== null) return;
      setProgressSec((prev) => {
        const next = prev + 0.25 * audio.speed;
        const dur = currentTrackRef.current.durationSec || 180;
        if (next >= dur) {
          if (repeatModeRef.current === 'one') {
            audioEngine.seekAudio(0);
            return 0;
          }
          window.setTimeout(() => playNextRef.current(), 0);
          return 0;
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(interval);
  }, [isPlaying, audio.speed, currentTrack.id]);

  // Last.fm is only a local UI signal until a real integration token is configured.
  useEffect(() => {
    if (!isPlaying || !integrations.lastFmScrobble) return;
    if (scrobbledTrackRef.current === currentTrack.id) return;
    if (progressSec < currentTrack.durationSec * 0.5) return;
    scrobbledTrackRef.current = currentTrack.id;
    pushToast('Half-way mark reached', `${currentTrack.title} — ${currentTrack.artist}`, 'info');
  }, [isPlaying, integrations.lastFmScrobble, progressSec, currentTrack, pushToast]);

  // Active listening time counter: counts every playing second, pause excluded.
  useEffect(() => {
    if (!isPlaying || !currentTrack.id) return;
    const timer = window.setInterval(() => {
      if (!isPlayingRef.current || !currentTrackRef.current.id) return;
      const dayKey = localDateKey();
      setTotalListeningSec((prev) => prev + 1);
      setDailyListeningSec((prev) => ({
        ...prev,
        [dayKey]: (prev[dayKey] ?? 0) + 1,
      }));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPlaying, currentTrack.id]);

  // Derived tier & daily streak synchronized with profile
  const resolvedTier = useMemo(
    () => resolveListeningTier(totalListeningSec, profile.email),
    [totalListeningSec, profile.email]
  );
  const computedStreakDays = useMemo(
    () => (Object.keys(dailyListeningSec).length > 0 ? computeStreakDays(dailyListeningSec) : null),
    [dailyListeningSec]
  );

  useEffect(() => {
    // With no local/cloud daily history yet, keep the streak value hydrated from the
    // cloud profile instead of overwriting it with 0.
    if (computedStreakDays === null) return;
    setProfile((prev) => {
      const nextTier = resolvedTier.displayLabel;
      const nextStreak = computedStreakDays;
      if (prev.tier === nextTier && prev.streakDays === nextStreak) return prev;
      return {
        ...prev,
        tier: nextTier,
        streakDays: nextStreak,
      };
    });
  }, [resolvedTier.displayLabel, computedStreakDays]);

  // Apply startup playback behavior once library arrives
  const startupAppliedRef = useRef(false);
  useEffect(() => {
    if (startupAppliedRef.current || libraryLoading || tracks.length === 0) return;
    startupAppliedRef.current = true;
    if (playback.startupBehavior === 'resume' && currentTrack.id) {
      setIsPlaying(true);
      void audioEngine.setTrack(currentTrack, true);
    } else if (playback.startupBehavior === 'daily-mix') {
      const pick = recommendedTracks[0] ?? tracks[0];
      if (pick) {
        playTrackEntity(pick, false, 'forward');
      }
    }
  }, [libraryLoading, tracks, recommendedTracks, playback.startupBehavior, currentTrack, playTrackEntity]);

  // Subscribe live to Firebase Realtime Database Global Chat for active channel
  useEffect(() => {
    const unsubscribe = subscribeGlobalChat(
      activeChatChannel,
      (messages) => setChatMessages(messages),
      (status) => setChatConnectionStatus(status)
    );
    return () => unsubscribe();
  }, [activeChatChannel]);

  useEffect(() => {
    const unsubscribe = subscribeChatCooldown(firebaseUid, (unlockAtMs) => {
      setChatCooldownUntilMs(unlockAtMs);
    });
    return () => unsubscribe();
  }, [firebaseUid]);

  const t = useCallback<NyrPlayContextValue['t']>(
    (key, vars) => translate(appearance.language, key, vars),
    [appearance.language]
  );

  const changeLanguageAndRestart = useCallback(
    (nextLang: AppLanguage) => {
      if (nextLang === appearance.language) return;
      const langMeta = LANGUAGE_OPTIONS.find((item) => item.code === nextLang);
      const langName = langMeta ? `${langMeta.nativeName} (${langMeta.englishName})` : nextLang;
      showAlert({
        title: translate(appearance.language, 'lang.confirmTitle'),
        description: translate(appearance.language, 'lang.confirmDesc', { language: langName }),
        confirmLabel: translate(appearance.language, 'lang.confirmYes'),
        cancelLabel: translate(appearance.language, 'lang.confirmNo'),
        onConfirm: () => {
          persistLanguage(nextLang);
          setAppearance((prev) => {
            const nextAppearance = { ...prev, language: nextLang };
            try {
              const targetKey = stateStorageKey(firebaseUidRef.current);
              const raw = localStorage.getItem(targetKey);
              const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
              localStorage.setItem(
                targetKey,
                JSON.stringify({ ...parsed, appearance: nextAppearance })
              );
            } catch {
              // ignore storage errors
            }
            return nextAppearance;
          });
          void restartDesktopApp();
        },
      });
    },
    [appearance.language, showAlert]
  );

  const setOutputDeviceId = useCallback(async (deviceId: string) => {
    return audioEngine.setOutputDevice(deviceId);
  }, []);

  // Windows SMTC / MediaSession metadata + Global Media Keys handlers
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    if (integrations.windowsSmtc && currentTrack.id) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          artwork: currentTrack.cover ? [{ src: currentTrack.cover, sizes: '512x512', type: 'image/jpeg' }] : [],
        });
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      } catch {
        // ignore environments without MediaMetadata
      }
    } else {
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        // ignore
      }
    }
  }, [integrations.windowsSmtc, currentTrack, isPlaying]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action in browser
      }
    };
    if (playback.globalMediaKeys) {
      setHandler('play', () => togglePlayPause());
      setHandler('pause', () => togglePlayPause());
      setHandler('nexttrack', () => playNext());
      setHandler('previoustrack', () => playPrev());
      setHandler('seekbackward', () => skipBy(-playback.skipStepSec));
      setHandler('seekforward', () => skipBy(playback.skipStepSec));
    } else {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('nexttrack', null);
      setHandler('previoustrack', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
    }
  }, [playback.globalMediaKeys, playback.skipStepSec, togglePlayPause, playNext, playPrev, skipBy]);

  // Global keyboard shortcuts (Ctrl+K Command Palette + Global Media Keys)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (activePopoverIdState) {
          setActivePopoverIdState(null);
          return;
        }
        closeAllPopups();
        return;
      }

      if (!playback.globalMediaKeys) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skipBy(playback.skipStepSec);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-playback.skipStepSec);
      } else if (e.key.toLowerCase() === 'm') {
        setVolumeState((v) => (v === 0 ? 78 : 0));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playback.globalMediaKeys, playback.skipStepSec, togglePlayPause, skipBy, activePopoverIdState, closeAllPopups, setCommandPaletteOpen]);

  // Sleep Timer watcher
  useEffect(() => {
    if (!playback.sleepTimerTarget) return;
    const timer = window.setInterval(() => {
      const targetMs = new Date(playback.sleepTimerTarget!).getTime();
      if (Date.now() >= targetMs) {
        setIsPlaying(false);
        audioEngine.setPlaying(false);
        setPlayback((p) => ({ ...p, sleepTimerTarget: null }));
        pushToast('Sleep Timer Finished', 'Playback paused gently as scheduled.', 'info');
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playback.sleepTimerTarget, pushToast]);

  const setVolume = useCallback((vol: number) => {
    setVolumeState(Math.max(0, Math.min(100, vol)));
  }, []);

  const toggleFavorite = useCallback(
    (trackId: string) => {
      if (!trackId) return;
      const resolved = resolveTrackById(trackId);
      if (resolved && !tracksRef.current.some((tr) => tr.id === trackId)) {
        registerTracks([resolved]);
      }
      const prevFavs = favoriteIdsRef.current;
      const exists = prevFavs.includes(trackId);
      const nextFavs = exists
        ? prevFavs.filter((id) => id !== trackId)
        : [trackId, ...prevFavs.filter((id) => id !== trackId)];
      favoriteIdsRef.current = nextFavs;
      setFavoriteIds(nextFavs);

      const nextPlaylists = syncLikedSongsPlaylist(playlistsRef.current, nextFavs);
      playlistsRef.current = nextPlaylists;
      setPlaylists(nextPlaylists);

      if (nextFavs.length === 0) {
        setSelectedPlaylistId((sel) =>
          sel === LIKED_PLAYLIST_ID ? nextPlaylists[0]?.id ?? '' : sel
        );
        if (activePlaylistIdRef.current === LIKED_PLAYLIST_ID) {
          setActivePlaylistId(null);
          activePlaylistIdRef.current = null;
        }
      }

      pushToast(
        exists ? 'Dihapus dari Lagu yang Disukai' : 'Ditambahkan ke Lagu yang Disukai',
        resolved ? `${resolved.title} — ${resolved.artist}` : undefined,
        'info'
      );
      recordSignalRef.current(exists ? 'unlike' : 'like', trackId);
    },
    [pushToast, registerTracks, resolveTrackById]
  );

  const toggleShuffle = useCallback(() => {
    setShuffle((v) => {
      const next = !v;
      pushToast(next ? 'Shuffle Enabled' : 'Shuffle Disabled', undefined, 'info');
      if (next && currentTrackRef.current.id) {
        ensureShuffleCatalogForTrack(currentTrackRef.current);
      }
      return next;
    });
  }, [pushToast, ensureShuffleCatalogForTrack]);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      const next = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      pushToast(`Repeat: ${next === 'off' ? 'Off' : next === 'all' ? 'All Tracks' : 'Single Track'}`, undefined, 'info');
      return next;
    });
  }, [pushToast]);

  const addToQueue = useCallback(
    (trackId: string) => {
      const t = resolveTrackById(trackId);
      setQueueIds((prev) => [...prev.filter((id) => id !== trackId), trackId]);
      recordSignalRef.current('queue', trackId);
      pushToast('Added to Up Next', t?.title, 'success');
    },
    [pushToast, resolveTrackById]
  );

  const playNextTrack = useCallback(
    (trackId: string) => {
      const t = resolveTrackById(trackId);
      setQueueIds((prev) => {
        const filtered = prev.filter((id) => id !== trackId);
        const currIdx = filtered.indexOf(currentTrackRef.current.id);
        if (currIdx >= 0) {
          const next = [...filtered];
          next.splice(currIdx + 1, 0, trackId);
          return next;
        }
        return [trackId, ...filtered];
      });
      pushToast('Set to Play Next', t?.title, 'success');
    },
    [pushToast, resolveTrackById]
  );

  const removeFromQueue = useCallback((trackId: string) => {
    setQueueIds((prev) => prev.filter((id) => id !== trackId));
  }, []);

  const playPlaylist = useCallback(
    (playlistId: string) => {
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl || pl.trackIds.length === 0) {
        pushToast('Playlist is empty', 'Add tracks from Search or Collection first.', 'warning');
        return;
      }
      const playable = pl.trackIds
        .map((id) => tracksRef.current.find((track) => track.id === id))
        .filter((track): track is Track => Boolean(track));
      if (playable.length === 0) {
        pushToast('Playlist tracks are not in the library', 'Search the songs again to restore them.', 'warning');
        return;
      }
      setSelectedPlaylistId(playlistId);
      setActivePlaylistId(playlistId);
      activePlaylistIdRef.current = playlistId;
      setQueueIds(playable.slice(1).map((track) => track.id));
      playTrackEntity(playable[0]);
      pushToast(`Playing ${pl.name}`, `${playable.length} tracks queued`, 'success');
    },
    [playlists, playTrackEntity, pushToast]
  );

  const togglePlaylistMix = useCallback(
    (playlistId: string) => {
      let enabledNow = false;
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          enabledNow = !pl.mixEnabled;
          return {
            ...pl,
            mixEnabled: enabledNow,
            updatedLabel: 'Mix updated just now',
          };
        })
      );
      pushToast(
        enabledNow ? 'Playlist Mix Aktif' : 'Playlist Mix Dimatikan',
        enabledNow
          ? 'Transisi antar lagu aktif. Klik tombol Mix / pil transisi untuk mengatur kurva.'
          : undefined,
        'info'
      );
    },
    [pushToast]
  );

  const setPlaylistMixTransition = useCallback(
    (
      playlistId: string,
      fromTrackId: string,
      toTrackId: string,
      config: MixTransitionConfig
    ) => {
      const key = mixTransitionKey(fromTrackId, toTrackId);
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          return {
            ...pl,
            mixEnabled: true,
            mixTransitions: {
              ...(pl.mixTransitions ?? {}),
              [key]: config,
            },
            updatedLabel: 'Mix updated just now',
          };
        })
      );
      pushToast('Transisi Mix Disimpan', `${config.preset.toUpperCase()} • ${config.bars} bars`, 'success');
    },
    [pushToast]
  );

  const applyPlaylistMixPresetAll = useCallback(
    (playlistId: string, preset: MixPresetId) => {
      const cfg = MIX_PRESETS[preset];
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          const nextMap: Record<string, MixTransitionConfig> = {};
          for (let i = 0; i < pl.trackIds.length - 1; i += 1) {
            nextMap[mixTransitionKey(pl.trackIds[i], pl.trackIds[i + 1])] = { ...cfg };
          }
          return {
            ...pl,
            mixEnabled: true,
            mixTransitions: nextMap,
            updatedLabel: 'Mix updated just now',
          };
        })
      );
      pushToast(
        'Preset Mix Diterapkan ke Semua',
        `${preset.toUpperCase()} (${cfg.bars} bars)`,
        'success'
      );
    },
    [pushToast]
  );

  const createPlaylist = useCallback(
    (name: string, description: string, trackIds: string[] = []) => {
      const newPl: Playlist = {
        id: `pl-${Date.now()}`,
        name: name.trim() || 'Untitled Mix',
        description: description.trim() || 'Private local playlist',
        cover: tracksRef.current.find((t) => t.id === trackIds[0])?.cover ?? tracksRef.current[0]?.cover ?? '',
        trackIds,
        updatedLabel: 'Updated just now',
      };
      setPlaylists((prev) => [newPl, ...prev]);
      setSelectedPlaylistId(newPl.id);
      pushToast('Playlist Created', newPl.name, 'success');
    },
    [pushToast]
  );

  const updatePlaylist = useCallback(
    (playlistId: string, patch: { name?: string; description?: string; cover?: string }) => {
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          const nextName =
            typeof patch.name === 'string' ? patch.name.trim() || pl.name : pl.name;
          const nextDesc =
            typeof patch.description === 'string' ? patch.description.trim() : pl.description;
          const nextCover = typeof patch.cover === 'string' ? patch.cover : pl.cover;
          return {
            ...pl,
            name: nextName,
            description: nextDesc,
            cover: nextCover,
            updatedLabel: 'Updated just now',
          };
        })
      );
      pushToast('Playlist Diperbarui', patch.name?.trim() || undefined, 'success');
    },
    [pushToast]
  );

  const deletePlaylist = useCallback(
    (playlistId: string) => {
      const target = playlistsRef.current.find((pl) => pl.id === playlistId);
      const remaining = playlistsRef.current.filter((pl) => pl.id !== playlistId);
      playlistsRef.current = remaining;
      setPlaylists(remaining);
      if (playlistId === LIKED_PLAYLIST_ID) {
        favoriteIdsRef.current = [];
        setFavoriteIds([]);
      }
      setSelectedPlaylistId((prev) => (prev === playlistId ? remaining[0]?.id ?? '' : prev));
      if (activePlaylistIdRef.current === playlistId) {
        setActivePlaylistId(null);
        activePlaylistIdRef.current = null;
      }
      pushToast('Playlist Dihapus', target?.name || 'Playlist berhasil dihapus', 'info');
    },
    [pushToast]
  );

  const addTrackToPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      const resolved = resolveTrackById(trackId);
      if (resolved && !tracksRef.current.some((tr) => tr.id === trackId)) {
        registerTracks([resolved]);
      }
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          if (pl.trackIds.includes(trackId)) return pl;
          return {
            ...pl,
            cover: pl.cover || resolved?.cover || '',
            trackIds: [...pl.trackIds, trackId],
            updatedLabel: 'Updated just now',
          };
        })
      );
      recordSignalRef.current('playlist_add', trackId);
      const pl = playlists.find((p) => p.id === playlistId);
      pushToast('Song Added', `${resolved?.title ?? 'Track'} -> ${pl?.name ?? 'Playlist'}`, 'success');
    },
    [playlists, pushToast, registerTracks, resolveTrackById]
  );

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    if (playlistId === LIKED_PLAYLIST_ID) {
      const nextFavs = favoriteIdsRef.current.filter((id) => id !== trackId);
      favoriteIdsRef.current = nextFavs;
      setFavoriteIds(nextFavs);
      const nextPlaylists = syncLikedSongsPlaylist(playlistsRef.current, nextFavs);
      playlistsRef.current = nextPlaylists;
      setPlaylists(nextPlaylists);
      if (nextFavs.length === 0) {
        setSelectedPlaylistId((sel) =>
          sel === LIKED_PLAYLIST_ID ? nextPlaylists[0]?.id ?? '' : sel
        );
        if (activePlaylistIdRef.current === LIKED_PLAYLIST_ID) {
          setActivePlaylistId(null);
          activePlaylistIdRef.current = null;
        }
      }
      return;
    }
    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.id === playlistId
          ? { ...pl, trackIds: pl.trackIds.filter((id) => id !== trackId), updatedLabel: 'Updated just now' }
          : pl
      )
    );
  }, []);

  const reorderPlaylistTrack = useCallback((playlistId: string, fromIdx: number, toIdx: number) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        if (fromIdx < 0 || toIdx < 0 || fromIdx >= pl.trackIds.length || toIdx >= pl.trackIds.length) return pl;
        const copy = [...pl.trackIds];
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, moved);
        return { ...pl, trackIds: copy };
      })
    );
  }, []);

  const shufflePlaylistTracks = useCallback(
    (playlistId: string) => {
      const target = playlistsRef.current.find((pl) => pl.id === playlistId);
      if (!target || target.trackIds.length < 2) return;
      const shuffledIds = shuffleTrackIds(target.trackIds);
      const nextPlaylists = playlistsRef.current.map((pl) =>
        pl.id === playlistId
          ? { ...pl, trackIds: shuffledIds, updatedLabel: 'Urutan diacak' }
          : pl
      );
      playlistsRef.current = nextPlaylists;
      setPlaylists(nextPlaylists);
      if (activePlaylistIdRef.current === playlistId) {
        setQueueIds(shuffledIds);
      }
      pushToast('Urutan Playlist Diacak', target.name, 'info');
    },
    [pushToast]
  );

  const importLocalFiles = useCallback(
    async (files: FileList | File[]) => {
      const arr = Array.from(files).filter(
        (f) => f.type.startsWith('audio/') || /\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(f.name)
      );
      if (arr.length === 0) {
        pushToast('No Supported Audio Found', 'Select MP3, WAV, FLAC, OGG, or M4A audio files.', 'warning');
        return;
      }

      const candidateTracks: Track[] = [];
      let skippedShortCount = 0;

      for (let idx = 0; idx < arr.length; idx++) {
        const file = arr[idx];
        const url = URL.createObjectURL(file);
        const measuredSec = await measureAudioDuration(url);
        const durSec = measuredSec ?? 210;

        if (library.ignoreUnder15s && measuredSec !== null && measuredSec < 15) {
          URL.revokeObjectURL(url);
          skippedShortCount += 1;
          continue;
        }

        const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
        const ext = (file.name.split('.').pop()?.toUpperCase() ?? 'WAV') as Track['format'];
        candidateTracks.push({
          id: `local-${Date.now()}-${idx}`,
          title: cleanTitle,
          artist: 'Local Library',
          album: 'Imported Files',
          albumId: 'imported-files',
          durationSec: durSec,
          durationLabel: formatDurationLabel(durSec),
          format: ['FLAC', 'ALAC', 'WAV', 'MP3', 'OPUS'].includes(ext) ? ext : 'WAV',
          sampleRate: '48 kHz',
          bitDepth: '24-bit',
          sourceType: 'Imported',
          genre: 'Local Audio',
          bpm: 110,
          cover: IMAGES.albumNeonLights,
          localUrl: url,
          waveform: BASE_WAVEFORM,
          chordNotes: [220, 261.63, 329.63, 440],
          addedAt: 'Just now',
          plays: 1,
          lyrics: [],
        });
      }

      if (candidateTracks.length === 0) {
        pushToast(
          'Short Clips Skipped',
          `Skipped ${skippedShortCount} file(s) under 15s (see Library Indexing Rules).`,
          'warning'
        );
        return;
      }

      setTracks((prev) => [...candidateTracks, ...prev]);
      setCurrentTrackId(candidateTracks[0].id);
      setProgressSec(0);
      setIsPlaying(true);
      audioEngine.setTrack(candidateTracks[0], true);
      pushToast(
        `Imported ${candidateTracks.length} Local Track${candidateTracks.length > 1 ? 's' : ''}`,
        skippedShortCount > 0 ? `${skippedShortCount} clip(s) under 15s skipped.` : candidateTracks[0].title,
        'success'
      );
    },
    [library.ignoreUnder15s, pushToast]
  );

  const importPlaylistFromUrl = useCallback(
    (url: string, _source?: 'spotify' | 'ytm', opts?: { skipConfirm?: boolean }) => {
      const cleanUrl = url.trim();
      if (!cleanUrl || isImportingPlaylist) return;

      const detectedSource: 'spotify' | 'ytm' = /spotify\.com|spotify:/i.test(cleanUrl)
        ? 'spotify'
        : 'ytm';

      const executeImport = () => {
        setIsImportingPlaylist(true);
        setActiveModalState({ type: 'playlist-importing', source: detectedSource, url: cleanUrl });
        api
          .importPlaylist(cleanUrl)
          .then((result) => {
            registerTracks(result.tracks, { preserveAll: true });
            const pl: Playlist = {
              id: `imported-${result.playlist.id}`,
              name: result.playlist.title || 'Imported Playlist',
              description: `Imported from ${
                result.playlist.source === 'spotify' ? 'Spotify' : 'YouTube Music'
              }${result.playlist.author ? ` • ${result.playlist.author}` : ''}`,
              cover: result.playlist.cover || '',
              trackIds: result.tracks.map((track) => track.id),
              updatedLabel: 'Imported just now',
            };
            setPlaylists((prev) => [pl, ...prev.filter((item) => item.id !== pl.id)]);
            setSelectedPlaylistId(pl.id);
            setActiveModalState(null);
            setActiveView('playlists');
            refreshRecommendations().catch(() => {});
            const reqCount = result.playlist.requestedCount;
            const summary =
              reqCount && reqCount > pl.trackIds.length
                ? `${pl.name} • ${pl.trackIds.length}/${reqCount} lagu dimuat`
                : `${pl.name} • ${pl.trackIds.length} lagu`;
            pushToast('Playlist Imported', summary, 'success');
          })
          .catch((error) => {
            setActiveModalState(null);
            pushToast(
              'Import failed',
              error instanceof ApiError ? error.message : 'Playlist tidak dapat diimpor.',
              'error'
            );
          })
          .finally(() => setIsImportingPlaylist(false));
      };

      if (opts?.skipConfirm) {
        executeImport();
        return;
      }

      showAlert({
        title: translate(appearance.language, 'import.confirmTitle'),
        description: translate(appearance.language, 'import.confirmDesc', {
          source: detectedSource === 'spotify' ? 'Spotify' : 'YouTube Music',
        }),
        confirmLabel: 'Import',
        cancelLabel: translate(appearance.language, 'lang.confirmNo'),
        onConfirm: executeImport,
      });
    },
    [isImportingPlaylist, appearance.language, registerTracks, refreshRecommendations, pushToast, showAlert]
  );

  const addWatchedFolder = useCallback(
    (folderPath: string) => {
      const trimmed = folderPath.trim();
      if (!trimmed) return;
      if (library.watchedFolders.some((f) => f.path.toLowerCase() === trimmed.toLowerCase())) {
        pushToast('Folder Already Watched', trimmed, 'info');
        return;
      }
      setLibrary((prev) => ({
        ...prev,
        watchedFolders: [...prev.watchedFolders, { id: `f-${Date.now()}`, path: trimmed, count: 0, active: true }],
      }));
      pushToast('Watched Folder Added', trimmed, 'success');
    },
    [library.watchedFolders, pushToast]
  );

  const removeWatchedFolder = useCallback(
    (id: string) => {
      setLibrary((prev) => ({
        ...prev,
        watchedFolders: prev.watchedFolders.filter((f) => f.id !== id),
      }));
      pushToast('Watched Folder Removed', undefined, 'info');
    },
    [pushToast]
  );

  const scanLibraryFolders = useCallback(() => {
    if (isScanningLibrary) return;
    setIsScanningLibrary(true);
    refreshLibrary()
      .then(() => {
        pushToast('Library Refreshed', `${tracksRef.current.length.toLocaleString()} tracks in the local bridge.`, 'success');
      })
      .finally(() => setIsScanningLibrary(false));
  }, [isScanningLibrary, refreshLibrary, pushToast]);

  const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
    setAppearance((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateAudio = useCallback((patch: Partial<AudioSettings>) => {
    setAudio((prev) => ({ ...prev, ...patch }));
  }, []);

  const startModelStatusPolling = useCallback(() => {
    if (modelPollTimerRef.current !== null) {
      window.clearTimeout(modelPollTimerRef.current);
      modelPollTimerRef.current = null;
    }

    const poll = () => {
      api
        .getKaraokeModelStatus()
        .then((st) => {
          setKaraokeModel(st);
          if (st.installed || st.status === 'installed') {
            pushToast('Model Karaoke Siap', 'Mode Karaoke AI sekarang siap digunakan!', 'success');
            return;
          }
          if (st.status === 'error') {
            pushToast(
              'Unduhan Model Gagal',
              st.error || 'Periksa koneksi internet Anda dan coba lagi.',
              'error'
            );
            return;
          }
          if (st.status === 'downloading') {
            modelPollTimerRef.current = window.setTimeout(poll, 350);
          }
        })
        .catch(() => {
          // stop polling if bridge is unreachable
        });
    };

    modelPollTimerRef.current = window.setTimeout(poll, 350);
  }, [pushToast]);

  const refreshKaraokeModelStatus = useCallback(async (): Promise<KaraokeModelStatus | null> => {
    try {
      const status = await api.getKaraokeModelStatus();
      setKaraokeModel(status);
      if (status.status === 'downloading' && modelPollTimerRef.current === null) {
        startModelStatusPolling();
      }
      return status;
    } catch {
      return null;
    }
  }, [startModelStatusPolling]);

  const downloadKaraokeModel = useCallback(async () => {
    if (modelPollTimerRef.current !== null) {
      window.clearTimeout(modelPollTimerRef.current);
      modelPollTimerRef.current = null;
    }
    try {
      const initial = await api.downloadKaraokeModel();
      setKaraokeModel(initial);
      if (initial.installed || initial.status === 'installed') {
        pushToast('Model Karaoke Siap', 'Model pemisah vokal AI berhasil terpasang.', 'success');
        return;
      }
      if (initial.status === 'downloading') {
        startModelStatusPolling();
      }
    } catch (error) {
      pushToast(
        'Gagal Memulai Unduhan',
        error instanceof ApiError ? error.message : 'Pastikan layanan NyrPlay bridge aktif.',
        'error'
      );
    }
  }, [pushToast, startModelStatusPolling]);

  const deleteKaraokeModel = useCallback(async () => {
    if (modelPollTimerRef.current !== null) {
      window.clearTimeout(modelPollTimerRef.current);
      modelPollTimerRef.current = null;
    }
    try {
      const next = await api.deleteKaraokeModel();
      setKaraokeModel(next);
      setAudio((prev) => (prev.karaokeMode ? { ...prev, karaokeMode: false } : prev));
      pushToast('Model Karaoke Dihapus', 'Penyimpanan lokal telah dibebaskan.', 'info');
    } catch (error) {
      pushToast(
        'Gagal Menghapus Model',
        error instanceof ApiError ? error.message : 'Coba lagi beberapa saat.',
        'error'
      );
    }
  }, [pushToast]);

  const isTrackKaraokeReady = useCallback(
    (track?: Track | null): boolean => {
      const target = track ?? currentTrackRef.current;
      if (!target || target.localUrl) return false;
      const vid = (target.videoId || target.id || '').trim();
      return Boolean(vid && karaokeReadyIds.includes(vid));
    },
    [karaokeReadyIds]
  );

  const ensureTrackInKaraokePlaylist = useCallback((track: Track) => {
    setPlaylists((prev) => {
      const existing = prev.find(
        (pl) =>
          pl.id === 'pl-my-karaoke-music' ||
          pl.name.trim().toLowerCase() === 'my karaoke music'
      );
      if (!existing) {
        const created: Playlist = {
          id: 'pl-my-karaoke-music',
          name: 'My Karaoke Music',
          description: 'Koleksi lagu instrumental karaoke yang sudah diproses AI.',
          cover: track.cover || '',
          trackIds: [track.id],
          updatedLabel: 'Updated just now',
        };
        return [created, ...prev];
      }
      if (existing.trackIds.includes(track.id)) {
        return prev;
      }
      return prev.map((pl) =>
        pl.id === existing.id
          ? {
              ...pl,
              cover: pl.cover || track.cover || '',
              trackIds: [...pl.trackIds, track.id],
              updatedLabel: 'Updated just now',
            }
          : pl
      );
    });
  }, []);

  const startKaraokeProcessForTrack = useCallback(
    async (track: Track) => {
      const vid = (track.videoId || track.id || '').trim();
      if (!vid || track.localUrl) {
        pushToast('Tidak Didukung', 'Pilih lagu katalog streaming untuk diproses Karaoke AI.', 'warning');
        return;
      }
      registerTracks([track]);

      const modelSt = await refreshKaraokeModelStatus();
      if (!modelSt || !modelSt.installed) {
        setActiveModalState({ type: 'karaoke-model-download' });
        return;
      }

      if (karaokeActiveJob?.status === 'processing') {
        pushToast(
          'Maksimal 1 Lagu Diproses',
          `Sedang memproses "${karaokeActiveJob.title}". Tunggu selesai atau batalkan terlebih dahulu.`,
          'info'
        );
        return;
      }

      try {
        const res = await api.prepareKaraoke(vid);
        if (res.status === 'ready') {
          setKaraokeReadyIds((prev) => (prev.includes(vid) ? prev : [vid, ...prev]));
          ensureTrackInKaraokePlaylist(track);
          pushToast('Sudah Siap Karaoke', `"${track.title}" tersedia di My Karaoke Music.`, 'success');
          return;
        }
        if (res.status === 'model_required') {
          setActiveModalState({ type: 'karaoke-model-download' });
          return;
        }
        if (res.status === 'busy') {
          pushToast(
            'Maksimal 1 Lagu Diproses',
            res.stage || 'Sedang memproses lagu lain agar perangkat tetap lancar.',
            'info'
          );
          return;
        }
        if (res.status === 'failed' || res.status === 'error') {
          pushToast('Proses Karaoke Gagal', res.error || res.stage || 'Coba lagu lain.', 'error');
          return;
        }

        if (karaokeJobPollTimerRef.current !== null) {
          window.clearTimeout(karaokeJobPollTimerRef.current);
          karaokeJobPollTimerRef.current = null;
        }

        setKaraokeActiveJob({
          videoId: vid,
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          cover: track.cover,
          status: 'processing',
          progress: Math.max(4, res.progress || 5),
          stage: res.stage || 'Memproses pemisahan vokal...',
        });

        const pollJob = () => {
          api
            .getKaraokeStatus(vid)
            .then((st) => {
              if (st.status === 'ready') {
                setKaraokeActiveJob(null);
                setKaraokeReadyIds((prev) => (prev.includes(vid) ? prev : [vid, ...prev]));
                ensureTrackInKaraokePlaylist(track);
                pushToast(
                  'Karaoke Siap!',
                  `"${track.title}" selesai diproses & ditambahkan ke My Karaoke Music.`,
                  'success'
                );
                return;
              }
              if (st.status === 'failed' || st.status === 'error') {
                setKaraokeActiveJob(null);
                pushToast('Proses Karaoke Gagal', st.error || st.stage || 'Terjadi kendala.', 'error');
                return;
              }
              if (st.status === 'idle') {
                setKaraokeActiveJob(null);
                return;
              }
              setKaraokeActiveJob((prev) =>
                prev && prev.videoId === vid
                  ? {
                      ...prev,
                      status: 'processing',
                      progress: Math.max(5, Math.min(99, st.progress || prev.progress)),
                      stage: st.stage || prev.stage,
                    }
                  : prev
              );
              karaokeJobPollTimerRef.current = window.setTimeout(pollJob, 900);
            })
            .catch(() => {
              setKaraokeActiveJob(null);
            });
        };

        karaokeJobPollTimerRef.current = window.setTimeout(pollJob, 900);
      } catch (error) {
        pushToast(
          'Gagal Memulai Proses',
          error instanceof ApiError ? error.message : 'Pastikan bridge NyrPlay aktif.',
          'error'
        );
      }
    },
    [ensureTrackInKaraokePlaylist, karaokeActiveJob, pushToast, refreshKaraokeModelStatus, registerTracks]
  );

  const cancelKaraokeProcess = useCallback(async () => {
    if (karaokeJobPollTimerRef.current !== null) {
      window.clearTimeout(karaokeJobPollTimerRef.current);
      karaokeJobPollTimerRef.current = null;
    }
    const targetVid = karaokeActiveJob?.videoId;
    setKaraokeActiveJob(null);
    try {
      await api.cancelKaraoke(targetVid);
      pushToast('Proses Karaoke Dibatalkan', undefined, 'info');
    } catch {
      // non-fatal
    }
  }, [karaokeActiveJob?.videoId, pushToast]);

  const deleteKaraokeStem = useCallback(
    async (videoId: string) => {
      try {
        const res = await api.deleteKaraokeStem(videoId);
        const ids = Array.isArray(res.readyIds) ? res.readyIds : [];
        setKaraokeReadyIds(ids);
        const curVid = (currentTrackRef.current.videoId || currentTrackRef.current.id || '').trim();
        if (curVid === videoId && audioRef.current.karaokeMode) {
          setAudio((prev) => ({ ...prev, karaokeMode: false }));
          audioEngine.detachKaraokeStem();
        }
        pushToast('Instrumen Karaoke Dihapus', undefined, 'info');
      } catch {
        pushToast('Gagal Menghapus Instrumen', undefined, 'error');
      }
    },
    [pushToast]
  );

  const playTrackInKaraoke = useCallback(
    (track: Track) => {
      registerTracks([track]);
      playTrackEntity(track, true);
      setAudio((prev) => ({ ...prev, karaokeMode: true }));
    },
    [playTrackEntity, registerTracks]
  );

  const toggleKaraokeMode = useCallback(() => {
    if (audioRef.current.karaokeMode) {
      setAudio((prev) => ({ ...prev, karaokeMode: false }));
      pushToast('Mode Karaoke Nonaktif', 'Vokal dikembalikan secara halus dalam 3 detik.', 'info');
      return;
    }

    const active = currentTrackRef.current;
    if (isTrackKaraokeReady(active)) {
      setAudio((prev) => ({ ...prev, karaokeMode: true }));
      pushToast(
        'Mode Karaoke Aktif',
        'Vokal diredam secara halus dalam 3 detik — selamat bernyanyi!',
        'success'
      );
      return;
    }

    // Action Intent: arahkan user ke Settings -> Playback (Add Karaoke Music)
    void refreshKaraokeModelStatus().then((status) => {
      navigate('settings', { settingsTab: 'playback' });
      if (!status || !status.installed) {
        setActiveModalState({ type: 'karaoke-model-download' });
        return;
      }
      pushToast(
        'Tambahkan Lagu ke Karaoke Music',
        `Proses "${active.title || 'lagu ini'}" dulu di Settings → Playback agar siap Karaoke tanpa lag.`,
        'info'
      );
    });
  }, [isTrackKaraokeReady, navigate, pushToast, refreshKaraokeModelStatus]);

  const applyEqPreset = useCallback(
    (presetName: string) => {
      const found = EQ_PRESETS.find((p) => p.name === presetName);
      if (!found) return;
      setAudio((prev) => ({ ...prev, eqPreset: found.name, eqBands: found.curve }));
      pushToast('EQ Preset Applied', found.name, 'info');
    },
    [pushToast]
  );

  const applyFxMode = useCallback(
    (mode: 'slowed' | 'fast' | 'normal') => {
      if (mode === 'slowed') {
        setAudio((prev) => ({
          ...prev,
          fxMode: 'slowed',
          speed: 0.75,
          pitch: -5.0,
          reverb: 100,
          atmosphericReverb: true,
        }));
        pushToast('Slowed + Reverb Active', 'Speed x0.75 • Pitch -5.0 st • 100% Reverb', 'info');
      } else if (mode === 'fast') {
        setAudio((prev) => ({
          ...prev,
          fxMode: 'fast',
          speed: 1.25,
          pitch: 3.5,
          reverb: 20,
        }));
        pushToast('Fast Pitch Active', 'Speed x1.25 • Pitch +3.5 st', 'info');
      } else {
        setAudio((prev) => ({
          ...prev,
          fxMode: 'normal',
          speed: 1.0,
          pitch: 0.0,
          reverb: 0,
        }));
        pushToast('Normal Studio Playback', 'Speed x1.00 • Pitch 0.0 st', 'info');
      }
    },
    [pushToast]
  );

  const updateLyrics = useCallback((patch: Partial<LyricsSettings>) => {
    setLyrics((prev) => ({ ...prev, ...patch }));
  }, []);

  const updatePlayback = useCallback((patch: Partial<PlaybackSettings>) => {
    setPlayback((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateLibrary = useCallback((patch: Partial<LibrarySettings>) => {
    setLibrary((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateIntegrations = useCallback((patch: Partial<IntegrationsSettings>) => {
    setIntegrations((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetAllSettings = useCallback(() => {
    setAppearance(DEFAULT_APPEARANCE);
    setAudio(DEFAULT_AUDIO);
    setLyrics(DEFAULT_LYRICS);
    setPlayback(DEFAULT_PLAYBACK);
    setLibrary(DEFAULT_LIBRARY);
    setIntegrations(DEFAULT_INTEGRATIONS);
    pushToast('Settings Reset', 'All theme, audio DSP, and engine defaults restored.', 'info');
  }, [pushToast]);

  const sendChatMessage = useCallback(
    async (channel: ChatMessage['channel'], text: string): Promise<boolean> => {
      const hasDangerousMarkup = /[<>]|javascript\s*:|data\s*:\s*text\/html/i.test(text);
      const clean = sanitizeSafeText(text, 800);
      if (!clean) {
        if (hasDangerousMarkup) {
          pushToast(
            'Karakter Diblokir',
            'Tag HTML atau script tidak diizinkan demi keamanan Global Chat.',
            'warning'
          );
        }
        return false;
      }
      const uid = firebaseUidRef.current;
      if (!uid) {
        pushToast(
          'Login Diperlukan',
          'Masuk dengan akun online terlebih dahulu untuk mengirim pesan di Global Chat.',
          'warning'
        );
        return false;
      }
      const remainingMs = Math.max(0, chatCooldownUntilRef.current - Date.now());
      if (remainingMs > 0) {
        pushToast(
          'Jeda Anti-Spam Aktif (2 Menit)',
          `Tunggu ${formatCountdownMMSS(remainingMs)} sebelum mengirim pesan berikutnya.`,
          'warning'
        );
        return false;
      }
      const censored = censorChatMessage(clean);
      if (censored.censoredCount > 0) {
        pushToast(
          'Pesan Disensor',
          `${censored.censoredCount} kata tidak pantas disensor otomatis sebelum dikirim.`,
          'info'
        );
      }
      const email = profile.email;
      const admin = isAdminEmail(email);
      try {
        const sent = await publishGlobalChatMessage(channel, {
          uid,
          email,
          author: sanitizeSafeText(profile.name, 80) || 'Listener',
          tier: resolvedTier.tier.label,
          isAdmin: admin,
          avatar: profile.avatar,
          text: censored.text,
        });
        if (!sent) {
          pushToast(
            'Realtime Database Belum Terhubung',
            'Tambahkan VITE_FIREBASE_DATABASE_URL di konfigurasi Firebase untuk mengaktifkan Global Chat.',
            'warning'
          );
          return false;
        }
        setChatCooldownUntilMs(Date.now() + CHAT_COOLDOWN_MS);
        return true;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : '';
        const isPermissionDenied = /permission_denied|permission denied/i.test(rawMsg);
        pushToast(
          isPermissionDenied ? 'Ditolak Aturan Keamanan / Jeda 2 Menit' : 'Gagal Mengirim Pesan',
          isPermissionDenied
            ? 'Pesan diblokir server: pastikan jeda 120 detik terpenuhi dan teks bebas skrip berbahaya.'
            : rawMsg || 'Periksa koneksi Firebase Realtime Database.',
          'error'
        );
        return false;
      }
    },
    [profile.name, profile.email, profile.avatar, resolvedTier.tier.label, pushToast]
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const toggleWindowMaximized = useCallback(() => {
    setWindowMaximized((v) => {
      const next = !v;
      if (isTauri()) {
        toggleDesktopFullscreen().catch(() => {});
      } else if (next && document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (!next && document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      return next;
    });
  }, []);

  const minimizeWindow = useCallback(() => {
    if (isTauri()) {
      minimizeDesktopWindow().catch(() => {});
      return;
    }
    setActiveModal({ type: 'mini-player' });
    pushToast('Switched to Compact Mini Player', 'Use expand anytime to restore full workspace.', 'info');
  }, [pushToast]);

  const requestCloseWindow = useCallback(() => {
    if (isTauri()) {
      closeDesktopWindow().catch(() => {});
      return;
    }
    // Web fallback: reload the page (simulating app close)
    window.location.reload();
  }, []);

  const logout = useCallback(() => {
    showAlert({
      title: 'Sign out of NyrPlay?',
      description: 'Playback stops, your Firebase session closes, and the sign-in window returns.',
      confirmLabel: 'Sign out',
      cancelLabel: 'Stay in app',
      destructive: true,
      onConfirm: async () => {
        setIsPlaying(false);
        audioEngine.setPlaying(false);
        // Save the latest settings/progress to Firestore before closing the session.
        await flushCloudSnapshot();
        await signOutUnifiedSession();
        // Keep the per-UID local cache: it is the offline fallback, and clearing it
        // on sign-out is what made settings appear to "reset" on the next login.
        if (isTauri()) {
          returnToSetupWindow().catch(() => window.location.reload());
          return;
        }
        window.setTimeout(() => window.location.reload(), 120);
      },
    });
  }, [flushCloudSnapshot, showAlert]);

  const value: NyrPlayContextValue = {
    splashVisible,
    dismissSplash,
    activeView,
    navigate,
    closeLyricsView,
    settingsTab,
    setSettingsTab,
    collectionTab,
    setCollectionTab,
    selectedPlaylistId,
    setSelectedPlaylistId,
    selectedArtistId,
    sidebarCollapsed,
    setSidebarCollapsed,
    globalSearchQuery,
    setGlobalSearchQuery,
    searchCategory,
    setSearchCategory,
    playHistory,
    cloudTaste,
    tracks,
    libraryTotal,
    libraryLoading,
    libraryError,
    recommendationInsights,
    recommendedTracks,
    playlists,
    favoriteIds,
    toggleFavorite,
    currentTrack,
    isPlaying,
    progressSec,
    volume,
    shuffle,
    repeatMode,
    queueIds,
    queueOpen: queueOpenState,
    setQueueOpen,
    registerTracks,
    registerCatalogTracks,
    refreshLibrary,
    recordSignal,
    playTrack,
    playTrackEntity,
    togglePlayPause,
    playNext,
    playNextTrack,
    playPrev,
    seekTo,
    skipBy,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    addToQueue,
    removeFromQueue,
    playPlaylist,
    activePlaylistId,
    togglePlaylistMix,
    setPlaylistMixTransition,
    applyPlaylistMixPresetAll,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    reorderPlaylistTrack,
    shufflePlaylistTracks,
    importLocalFiles,
    importPlaylistFromUrl,
    setOutputDeviceId,
    t,
    changeLanguageAndRestart,
    isScanningLibrary,
    isImportingPlaylist,
    addWatchedFolder,
    removeWatchedFolder,
    scanLibraryFolders,
    appearance,
    updateAppearance,
    audio,
    updateAudio,
    applyEqPreset,
    applyFxMode,
    toggleKaraokeMode,
    karaokeStatus,
    karaokeModel,
    karaokeReadyIds,
    karaokeActiveJob,
    isTrackKaraokeReady,
    refreshKaraokeModelStatus,
    refreshKaraokeLibrary,
    downloadKaraokeModel,
    deleteKaraokeModel,
    startKaraokeProcessForTrack,
    cancelKaraokeProcess,
    deleteKaraokeStem,
    playTrackInKaraoke,
    lyrics,
    updateLyrics,
    playback,
    updatePlayback,
    library,
    updateLibrary,
    integrations,
    updateIntegrations,
    resetAllSettings,
    profile,
    updateProfile,
    totalListeningSec,
    dailyListeningSec,
    trackPlayCounts,
    resolvedTier,
    chatMessages,
    activeChatChannel,
    setActiveChatChannel,
    chatConnectionStatus,
    chatCooldownUntilMs,
    sendChatMessage,
    notifications,
    markAllNotificationsRead,
    commandPaletteOpen: commandPaletteOpenState,
    setCommandPaletteOpen,
    notificationsOpen: notificationsOpenState,
    setNotificationsOpen,
    activeModal: activeModalState,
    setActiveModal,
    activePopoverId: activePopoverIdState,
    setActivePopoverId,
    closeAllPopups,
    alertConfig,
    showAlert,
    closeAlert,
    toasts,
    pushToast,
    dismissToast,
    windowMaximized,
    toggleWindowMaximized,
    minimizeWindow,
    requestCloseWindow,
    login,
    logout,
    authMode,
    firebaseUid,
    hasUnlinkedLegacyAccount,
    linkLegacyAccount,
    crossfadeAnimating,
    crossfadeDirection,
  };

  return <NyrPlayContext.Provider value={value}>{children}</NyrPlayContext.Provider>;
};

export function useNyrPlay() {
  const ctx = useContext(NyrPlayContext);
  if (!ctx) throw new Error('useNyrPlay must be used inside NyrPlayProvider');
  return ctx;
}
