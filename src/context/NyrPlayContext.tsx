import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from '../audio/synthAudioEngine';
import { getOnAccentColor, mixHex, normalizeHex } from '../utils/color';
import { getCBFRecommendations } from '../utils/recommendationEngine';
import { api, ApiError, setSessionToken } from '../lib/api';
import { isTauri, minimizeDesktopWindow, toggleDesktopFullscreen, closeDesktopWindow, openAuthWindow } from '../lib/desktop';
import { filterOfficialTracks, DEFAULT_LIBRARY_FILTER_OPTIONS } from '../lib/trackFilter';
import { BASE_WAVEFORM, EQ_PRESETS, IMAGES } from '../data/catalog';
import type {
  AiInsights,
  AlertConfig,
  AppearanceSettings,
  AppView,
  AudioSettings,
  ChatMessage,
  CollectionTab,
  IntegrationsSettings,
  LibrarySettings,
  LyricsSettings,
  NotificationItem,
  PlaybackSettings,
  Playlist,
  SettingsTab,
  ToastItem,
  Track,
  UserProfile,
} from '../types/nyrplay';
import logo from '../assets/images/nyrplay-logo.png';

export type ActiveModal =
  | { type: 'create-playlist' }
  | { type: 'import-music' }
  | { type: 'add-songs'; playlistId: string }
  | { type: 'add-track-to-playlist'; trackId: string }
  | { type: 'track-details'; trackId: string }
  | { type: 'mini-player' }
  | { type: 'sleep-timer' }
  | { type: 'desktop-packaging' }
  | { type: 'custom-accent' };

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
  startupBehavior: 'resume',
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

  // Playlist & Track mutations
  createPlaylist: (name: string, description: string, trackIds?: string[]) => void;
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  reorderPlaylistTrack: (playlistId: string, fromIndex: number, toIndex: number) => void;
  importLocalFiles: (files: FileList | File[]) => void;
  importPlaylistFromUrl: (url: string, source: 'spotify' | 'ytm') => void;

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
  chatMessages: ChatMessage[];
  sendChatMessage: (channel: ChatMessage['channel'], text: string, attachedTrackId?: string) => void;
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
  switchAccount: () => void;

  // Crossfade Animation
  crossfadeAnimating: boolean;
  crossfadeDirection: 'forward' | 'backward';
}

const NyrPlayContext = createContext<NyrPlayContextValue | null>(null);

const STORAGE_KEY = 'nyrplay_v24_state';

function loadSavedState(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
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

export const NyrPlayProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const saved = useMemo(() => loadSavedState(), []);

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
  const [isScanningLibrary, setIsScanningLibrary] = useState(false);
  const [isImportingPlaylist, setIsImportingPlaylist] = useState(false);

  const [appearance, setAppearance] = useState<AppearanceSettings>(() => ({
    ...DEFAULT_APPEARANCE,
    ...((saved.appearance as Partial<AppearanceSettings>) ?? {}),
  }));
  const [audio, setAudio] = useState<AudioSettings>(() => ({
    ...DEFAULT_AUDIO,
    ...((saved.audio as Partial<AudioSettings>) ?? {}),
  }));
  const [lyrics, setLyrics] = useState<LyricsSettings>(() => ({
    ...DEFAULT_LYRICS,
    ...((saved.lyrics as Partial<LyricsSettings>) ?? {}),
  }));
  const [playback, setPlayback] = useState<PlaybackSettings>(() => ({
    ...DEFAULT_PLAYBACK,
    ...((saved.playback as Partial<PlaybackSettings>) ?? {}),
  }));
  const [library, setLibrary] = useState<LibrarySettings>(() => ({
    ...DEFAULT_LIBRARY,
    ...((saved.library as Partial<LibrarySettings>) ?? {}),
  }));
  const [integrations, setIntegrations] = useState<IntegrationsSettings>(() => ({
    ...DEFAULT_INTEGRATIONS,
    ...((saved.integrations as Partial<IntegrationsSettings>) ?? {}),
  }));
  const [profile, setProfile] = useState<UserProfile>(() => ({
    ...DEFAULT_PROFILE,
    ...((saved.profile as Partial<UserProfile>) ?? {}),
  }));

  const [tracks, setTracks] = useState<Track[]>([]);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryError, setLibraryError] = useState('');
  const [recommendedTracks, setRecommendedTracks] = useState<Track[]>([]);
  const [recommendationInsights, setRecommendationInsights] = useState<AiInsights | null>(null);

  const [playlists, setPlaylists] = useState<Playlist[]>(() =>
    Array.isArray(saved.playlists) ? (saved.playlists as Playlist[]) : []
  );

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    Array.isArray(saved.favoriteIds) ? (saved.favoriteIds as string[]) : []
  );

  const [playHistory, setPlayHistory] = useState<string[]>([]);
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

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [commandPaletteOpenState, setCommandPaletteOpenState] = useState(false);
  const [notificationsOpenState, setNotificationsOpenState] = useState(false);
  const [activeModalState, setActiveModalState] = useState<ActiveModal | null>(null);
  const [activePopoverIdState, setActivePopoverIdState] = useState<string | null>(null);
  const [alertConfig, setAlertConfig] = useState<AlertConfig | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [onBatteryPower, setOnBatteryPower] = useState(false);

  const scrobbledTrackRef = useRef<string | null>(null);
  const tracksRef = useRef<Track[]>([]);
  const currentTrackRef = useRef<Track>(EMPTY_TRACK);
  const favoriteIdsRef = useRef<string[]>([]);
  const repeatModeRef = useRef(repeatMode);
  const isPlayingRef = useRef(isPlaying);
  const playNextRef = useRef<() => void>(() => {});
  const recordSignalRef = useRef<NyrPlayContextValue['recordSignal']>(() => {});
  const recTimerRef = useRef<number | null>(null);

  const currentTrack = useMemo(
    () => tracks.find((t) => t.id === currentTrackId) ?? tracks[0] ?? EMPTY_TRACK,
    [tracks, currentTrackId]
  );

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  useEffect(() => {
    favoriteIdsRef.current = favoriteIds;
  }, [favoriteIds]);
  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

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

  const registerTracks = useCallback((incoming: Track[]) => {
    if (incoming.length === 0) return;

    // Filter tracks to only include official/quality releases
    const filtered = filterOfficialTracks(incoming, DEFAULT_LIBRARY_FILTER_OPTIONS);

    if (filtered.length === 0) return;

    setTracks((prev) => {
      const seen = new Set(prev.map((track) => track.id));
      const fresh = filtered.filter((track) => track.id && !seen.has(track.id));
      return fresh.length > 0 ? [...fresh, ...prev] : prev;
    });
    setLibraryTotal((total) => Math.max(total, tracksRef.current.length + filtered.length));
  }, []);

  const refreshLibrary = useCallback(async () => {
    setLibraryLoading(true);
    setLibraryError('');
    try {
      let response = await api.tracks({ limit: 2000 });
      if (response.tracks.length === 0) {
        try {
          await api.discover();
          response = await api.tracks({ limit: 2000 });
        } catch {
          // A fresh install without charts access stays empty until the first search.
        }
      }
      mergeLocalTracks(response.tracks);
      setLibraryTotal(response.total);
      await refreshRecommendations();
      await refreshInsights();
    } catch (error) {
      setLibraryError(
        error instanceof ApiError ? error.message : 'Could not load the local music library.'
      );
    } finally {
      setLibraryLoading(false);
    }
  }, [mergeLocalTracks, refreshInsights, refreshRecommendations]);

  useEffect(() => {
    refreshLibrary().catch(() => {});
    return () => {
      if (recTimerRef.current) window.clearTimeout(recTimerRef.current);
    };
  }, [refreshLibrary]);

  // Pull the local account into the profile card.
  useEffect(() => {
    api.setupStatus()
      .then((status) => {
        if (!status.account) return;
        setProfile((prev) => ({
          ...prev,
          name: status.account?.name || prev.name,
          email: status.account?.email || prev.email,
          username: status.account?.email ? `@${status.account.email.split('@')[0]}` : prev.username,
        }));
      })
      .catch(() => {});
  }, []);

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

  // Persist local preferences, playlists and the active queue.
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          playlists,
          favoriteIds,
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
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [
    playlists,
    favoriteIds,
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

    const blurPx = Math.round((appearance.blurIntensity / 100) * 32);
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

  const navigate = useCallback(
    (
      view: AppView,
      opts?: { settingsTab?: SettingsTab; playlistId?: string; artistId?: string; collectionTab?: CollectionTab }
    ) => {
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

  const playTrackEntity = useCallback(
    (target: Track, openLyrics = false, direction: 'forward' | 'backward' = 'forward') => {
      if (!target?.id) return;

      // Trigger crossfade UI animation if crossfade is enabled
      if (audio.crossfadeSec > 0 && audio.gaplessPlayback) {
        setCrossfadeDirection(direction);
        setCrossfadeAnimating(true);
        // Animation duration matches crossfade time (in ms)
        setTimeout(() => setCrossfadeAnimating(false), audio.crossfadeSec * 1000);
      }

      setTracks((prev) => (prev.some((track) => track.id === target.id) ? prev : [target, ...prev]));
      scrobbledTrackRef.current = null;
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
      recordSignalRef.current('play', target.id, { query: globalSearchQuery });
      if (openLyrics) {
        setActiveView('lyrics');
      }
    },
    [audio.keepFxAcrossTracks, audio.fxMode, audio.speed, audio.pitch, audio.gaplessPlayback, audio.crossfadeSec, globalSearchQuery]
  );

  const playTrack = useCallback(
    (trackId: string, openLyrics = false) => {
      const target =
        tracksRef.current.find((t) => t.id === trackId) ??
        recommendedTracks.find((t) => t.id === trackId);
      if (!target) return;
      playTrackEntity(target, openLyrics);
    },
    [recommendedTracks, playTrackEntity]
  );

  const togglePlayPause = useCallback(() => {
    if (!currentTrack.id) return;
    if (isPlayingRef.current) {
      setIsPlaying(false);
      audioEngine.setPlaying(false);
    } else {
      setIsPlaying(true);
      audioEngine.setTrack(currentTrack, true);
    }
  }, [currentTrack]);

  const playNext = useCallback(() => {
    const pool = tracksRef.current;
    if (pool.length === 0) return;
    const currentId = currentTrackRef.current.id;

    if (currentId && progressSec > 2 && progressSec < currentTrackRef.current.durationSec * 0.3) {
      recordSignalRef.current('skip', currentId, {
        positionSec: progressSec,
        durationSec: currentTrackRef.current.durationSec,
      });
    }

    const candidates = pool.filter((track) => track.id !== currentId);

    // Explicit Up Next entries always win, even while shuffle is enabled.
    const activeQueue = queueIds.filter((id) => pool.some((track) => track.id === id));
    if (activeQueue.length > 0) {
      const currentIndex = activeQueue.indexOf(currentId);
      const ordered =
        currentIndex >= 0
          ? [...activeQueue.slice(currentIndex + 1), ...activeQueue.slice(0, currentIndex)]
          : activeQueue;
      const nextId = ordered.find((id) => id !== currentId);
      if (nextId) {
        setQueueIds((prev) => prev.filter((id) => id !== nextId && id !== currentId));
        const next = pool.find((track) => track.id === nextId);
        if (next) {
          playTrackEntity(next, false, 'forward');
          return;
        }
      }
    }

    if (shuffle && candidates.length > 0) {
      const current = currentTrackRef.current;
      const keywords = (track: Track) =>
        new Set(
          `${track.title || ''} ${track.artist || ''} ${track.genre || ''}`
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((word) => word.length > 2)
        );
      const currentWords = keywords(current);
      const scored = candidates.map((track) => {
        const words = keywords(track);
        let overlap = 0;
        currentWords.forEach((word) => {
          if (words.has(word)) overlap += 1;
        });
        const similarity = overlap / Math.max(1, currentWords.size + words.size - overlap);
        const sameArtist =
          (track.artistId && current.artistId && track.artistId === current.artistId) ||
          track.artist.toLowerCase() === current.artist.toLowerCase()
            ? 0.38
            : 0;
        const sameAlbum =
          track.album && current.album && track.album.toLowerCase() === current.album.toLowerCase()
            ? 0.08
            : 0;
        const genreWords = new Set(
          `${current.genre || ''}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
        );
        const trackGenreWords = `${track.genre || ''}`
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((word) => genreWords.has(word)).length;
        const genreScore =
          genreWords.size > 0 ? (trackGenreWords / genreWords.size) * 0.22 : 0;
        return { track, score: similarity * 0.55 + sameArtist + sameAlbum + genreScore + Math.random() * 0.12 };
      });
      scored.sort((a, b) => b.score - a.score);
      playTrackEntity(scored[0].track, false, 'forward');
      return;
    }

    const order = activeQueue.length > 0 ? activeQueue : pool.map((track) => track.id);
    const index = order.indexOf(currentId);
    const nextId = order[(index + 1) % order.length];
    const next = pool.find((track) => track.id === nextId);
    if (next) playTrackEntity(next, false, 'forward');
  }, [queueIds, shuffle, playTrackEntity, progressSec]);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  const playPrev = useCallback(() => {
    if (progressSec > 5) {
      setProgressSec(0);
      audioEngine.seekAudio(0);
      return;
    }
    const pool = tracksRef.current;
    if (pool.length === 0) return;
    const index = pool.findIndex((track) => track.id === currentTrackRef.current.id);
    const previous = pool[(index - 1 + pool.length) % pool.length];
    if (previous) playTrackEntity(previous, false, 'backward');
  }, [progressSec, playTrackEntity]);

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

  // Media element callbacks: real progress, completion and playback failures.
  useEffect(() => {
    audioEngine.setEventHandlers({
      onTimeUpdate: (sec) => {
        setProgressSec((prev) => (Math.abs(prev - sec) > 0.12 ? sec : prev));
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
          audioEngine.setPlaying(true);
          return;
        }
        playNextRef.current();
      },
      onError: (message) => {
        pushToast('Playback issue', message, 'warning');
      },
    });
  }, [pushToast]);

  // Synth fallback clock. Stream/local tracks are driven by real media time.
  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      if (audioEngine.getPositionSec() !== null) return;
      setProgressSec((prev) => {
        const next = prev + 0.25 * audio.speed;
        if (next >= currentTrackRef.current.durationSec) {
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
      setFavoriteIds((prev) => {
        const exists = prev.includes(trackId);
        const t = tracksRef.current.find((tr) => tr.id === trackId);
        pushToast(
          exists ? 'Removed from Favorites' : 'Added to Favorites',
          t ? `${t.title} — ${t.artist}` : undefined,
          'info'
        );
        recordSignalRef.current(exists ? 'unlike' : 'like', trackId);
        return exists ? prev.filter((id) => id !== trackId) : [...prev, trackId];
      });
    },
    [pushToast]
  );

  const toggleShuffle = useCallback(() => {
    setShuffle((v) => {
      pushToast(!v ? 'Shuffle Enabled' : 'Shuffle Disabled', undefined, 'info');
      return !v;
    });
  }, [pushToast]);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      const next = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      pushToast(`Repeat: ${next === 'off' ? 'Off' : next === 'all' ? 'All Tracks' : 'Single Track'}`, undefined, 'info');
      return next;
    });
  }, [pushToast]);

  const addToQueue = useCallback(
    (trackId: string) => {
      const t = tracksRef.current.find((tr) => tr.id === trackId);
      setQueueIds((prev) => [...prev.filter((id) => id !== trackId), trackId]);
      recordSignalRef.current('queue', trackId);
      pushToast('Added to Up Next', t?.title, 'success');
    },
    [pushToast]
  );

  const playNextTrack = useCallback(
    (trackId: string) => {
      const t = tracksRef.current.find((tr) => tr.id === trackId);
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
    [pushToast]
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
      setQueueIds(playable.slice(1).map((track) => track.id));
      playTrackEntity(playable[0]);
      pushToast(`Playing ${pl.name}`, `${playable.length} tracks queued`, 'success');
    },
    [playlists, playTrackEntity, pushToast]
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

  const addTrackToPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          if (pl.trackIds.includes(trackId)) return pl;
          return {
            ...pl,
            cover: pl.cover || tracksRef.current.find((track) => track.id === trackId)?.cover || '',
            trackIds: [...pl.trackIds, trackId],
            updatedLabel: 'Updated just now',
          };
        })
      );
      recordSignalRef.current('playlist_add', trackId);
      const t = tracksRef.current.find((tr) => tr.id === trackId);
      const pl = playlists.find((p) => p.id === playlistId);
      pushToast('Song Added', `${t?.title ?? 'Track'} -> ${pl?.name ?? 'Playlist'}`, 'success');
    },
    [playlists, pushToast]
  );

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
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
    (url: string, source: 'spotify' | 'ytm') => {
      if (isImportingPlaylist) return;
      if (source === 'spotify') {
        pushToast('Spotify import unavailable', 'Use a public playlist URL.', 'warning');
        return;
      }
      setIsImportingPlaylist(true);
      api.importPlaylist(url)
        .then((result) => {
          registerTracks(result.tracks);
          const pl: Playlist = {
            id: `imported-${result.playlist.id}`,
            name: result.playlist.title,
            description: `Imported${result.playlist.author ? ` • ${result.playlist.author}` : ''}`,
            cover: result.playlist.cover || result.tracks[0]?.cover || '',
            trackIds: result.tracks.map((track) => track.id),
            updatedLabel: 'Imported just now',
          };
          setPlaylists((prev) => [pl, ...prev.filter((item) => item.id !== pl.id)]);
          setSelectedPlaylistId(pl.id);
          refreshRecommendations().catch(() => {});
          pushToast('Playlist Imported', `${pl.name} • ${pl.trackIds.length} tracks`, 'success');
        })
        .catch((error) => {
          pushToast(
            'Import failed',
            error instanceof ApiError ? error.message : 'The playlist could not be imported.',
            'error'
          );
        })
        .finally(() => setIsImportingPlaylist(false));
    },
    [isImportingPlaylist, registerTracks, refreshRecommendations, pushToast]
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

  const updateProfile = useCallback((patch: Partial<UserProfile>) => {
    setProfile((prev) => ({ ...prev, ...patch }));
  }, []);

  const sendChatMessage = useCallback(
    (channel: ChatMessage['channel'], text: string, attachedTrackId?: string) => {
      const clean = text.trim();
      if (!clean && !attachedTrackId) return;
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const newMsg: ChatMessage = {
        id: `msg-${Date.now()}`,
        channel,
        author: profile.name,
        badge: 'Local listener',
        avatar: profile.avatar,
        time,
        text: clean || 'Sharing what I am listening to right now:',
        attachedTrackId,
      };
      setChatMessages((prev) => [...prev, newMsg]);
    },
    [profile.name, profile.avatar]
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
      description: 'Playback stops, the local account locks, and the setup window returns.',
      confirmLabel: 'Sign out',
      cancelLabel: 'Stay in app',
      destructive: true,
      onConfirm: () => {
        setIsPlaying(false);
        audioEngine.setPlaying(false);
        api.logout().catch(() => {});
        setSessionToken(null);
        localStorage.removeItem('nyrplay:library-welcome-shown');
        window.setTimeout(() => window.location.reload(), 120);
      },
    });
  }, [showAlert]);

  const switchAccount = useCallback(() => {
    if (isTauri()) {
      openAuthWindow().catch(() => {});
      return;
    }
    // Web fallback: navigate to auth page
    navigate('auth-signin');
  }, []);

  const value: NyrPlayContextValue = {
    splashVisible,
    dismissSplash,
    activeView,
    navigate,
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
    createPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    reorderPlaylistTrack,
    importLocalFiles,
    importPlaylistFromUrl,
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
    chatMessages,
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
    logout,
    switchAccount,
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
