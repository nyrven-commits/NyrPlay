import type {
  AiInsights,
  AlbumSummary,
  ArtistSummary,
  BridgeUserProfile,
  CloudTasteProfile,
  HarvestHandle,
  HarvestJob,
  SearchResponse,
  SearchSuggestResponse,
  SetupStatus,
  Track,
  UpdateCheck,
} from '../types/nyrplay';
import { getBridgeConfig, getBridgeSecret, isTauri, type BridgeConfig } from './desktop';

export const API_BASE = (
  (import.meta.env.VITE_NYRPLAY_BRIDGE as string | undefined) || 'http://127.0.0.1:8797'
).replace(/\/$/, '');

export function getAiWorkerBase(): string {
  return ((import.meta.env.VITE_NYRPLAY_AI_WORKER_URL as string | undefined) || '')
    .trim()
    .replace(/\/$/, '');
}

const TOKEN_KEY = 'nyrplay_session_token';

let activeAccountUid = '';
let cachedBridgeConfig: BridgeConfig | null = null;
let bridgeConfigInflight: Promise<BridgeConfig | null> | null = null;

export function setActiveAccountUid(uid: string | null | undefined): void {
  activeAccountUid = (uid || '').trim();
}

export function getActiveAccountUid(): string {
  return activeAccountUid;
}

async function resolveBridgeConfig(): Promise<BridgeConfig> {
  if (cachedBridgeConfig !== null) return cachedBridgeConfig;
  if (!isTauri()) {
    return { baseUrl: API_BASE, secret: null, owned: false };
  }
  if (!bridgeConfigInflight) {
    bridgeConfigInflight = (async () => {
      const config = await getBridgeConfig();
      if (config) {
        if (config.error) {
          throw new ApiError(config.error, 0, 'bridge_startup_failed');
        }
        if (!config.owned || config.verified !== false) {
          cachedBridgeConfig = config;
        }
        return config;
      }
      const fallbackSecret = await getBridgeSecret();
      if (fallbackSecret) {
        const synthesized: BridgeConfig = {
          baseUrl: API_BASE,
          secret: fallbackSecret,
          owned: true,
        };
        cachedBridgeConfig = synthesized;
        return synthesized;
      }
      // Never cache null after a transient IPC failure so the next call retries.
      return null;
    })()
      .catch((error) => {
        if (error instanceof ApiError && error.code === 'bridge_startup_failed') {
          throw error;
        }
        return null;
      })
      .finally(() => {
        bridgeConfigInflight = null;
      });
  }
  const resolved = await bridgeConfigInflight;
  return resolved ?? { baseUrl: API_BASE, secret: null, owned: false };
}

export function getActiveApiBase(): string {
  return cachedBridgeConfig?.baseUrl || API_BASE;
}

export function resetBridgeSecretCache(): void {
  cachedBridgeConfig = null;
  bridgeConfigInflight = null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function getSessionToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setSessionToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage can be unavailable in private webviews
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    timeoutMs?: number;
    signal?: AbortSignal;
    bearerToken?: string | null;
    skipLegacyToken?: boolean;
  } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const bridgeConfig = await resolveBridgeConfig();
    if (bridgeConfig.secret) {
      headers['X-NyrPlay-Bridge-Secret'] = bridgeConfig.secret;
    }
    if (options.bearerToken) {
      headers.Authorization = `Bearer ${options.bearerToken}`;
    } else if (!options.skipLegacyToken) {
      if (activeAccountUid) {
        headers['X-NyrPlay-Uid'] = activeAccountUid;
        try {
          const { getFirebaseIdToken } = await import('./firebaseAuth');
          const idToken = await getFirebaseIdToken(false);
          if (idToken) {
            headers.Authorization = `Bearer ${idToken}`;
          }
        } catch {
          // Offline or uninitialized Firebase auth; X-NyrPlay-Uid handles verified local isolation.
        }
      }
      if (!headers.Authorization) {
        const token = getSessionToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
    }
    const response = await fetch(`${bridgeConfig.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = { error: text };
    }
    if (!response.ok) {
      const parsed = (payload as { error?: string; code?: string } | null) ?? null;
      const message = parsed?.error || `Request failed (${response.status})`;
      throw new ApiError(message, response.status, parsed?.code);
    }
    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if ((error as Error)?.name === 'AbortError') {
      if (options.signal?.aborted) {
        throw new ApiError('Search cancelled.', 0, 'aborted');
      }
      throw new ApiError('The music bridge took too long to respond.', 0);
    }
    throw new ApiError(
      'Cannot reach the NyrPlay music bridge. Make sure the desktop service is running.',
      0
    );
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  stats: {
    tracks: number;
    artists: number;
    albums: number;
    interactions: number;
    lastAddedAt: number;
    databasePath: string;
  };
  providers: { ytmusicapi: string; ytdlp: string; authenticated: boolean };
  dataDir: string;
}

export interface KaraokeModelStatus {
  installed: boolean;
  status: 'not_installed' | 'downloading' | 'installed' | 'error';
  progress: number;
  sizeBytes: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps?: number;
  etaSec?: number;
  modelName: string;
  stage: string;
  error?: string;
}

export interface KaraokeJobStatus {
  videoId: string;
  status: 'idle' | 'processing' | 'ready' | 'failed' | 'error' | 'model_required' | 'busy';
  progress: number;
  method: string;
  stage: string;
  streamUrl?: string;
  modelInstalled?: boolean;
  activeVideoId?: string;
  error?: string;
}

export interface KaraokeLibraryResponse {
  readyIds: string[];
  items: Array<{
    videoId: string;
    sizeBytes: number;
    updatedAt: number;
    streamUrl: string;
  }>;
  activeJob: KaraokeJobStatus | null;
}

export const api = {
  health: () => request<HealthResponse>('/api/health', { timeoutMs: 12_000 }),

  setupStatus: () => request<SetupStatus>('/api/setup/status', { timeoutMs: 12_000 }),

  checkCredentials: (payload: {
    email: string;
    password?: string;
    purpose?: 'login' | 'register';
  }) =>
    request<{
      ok: boolean;
      purpose: 'login' | 'register';
      registered: boolean;
      account?: NonNullable<SetupStatus['account']>;
    }>('/api/setup/check', { method: 'POST', body: payload }),

  register: (payload: { name: string; email: string; password: string; otpCode: string }) =>
    request<{ token: string; account: SetupStatus['account']; status: SetupStatus }>(
      '/api/setup/register',
      { method: 'POST', body: payload }
    ),

  login: (payload: { email: string; password: string; otpCode: string }) =>
    request<{ token: string; account: SetupStatus['account']; status: SetupStatus }>(
      '/api/setup/login',
      { method: 'POST', body: payload }
    ),

  logout: () => request<{ ok: boolean }>('/api/setup/logout', { method: 'POST' }),

  verifyRegisterOtp: (payload: { email: string; otpCode: string }) =>
    request<{
      ok: boolean;
      otpProof: string;
      email: string;
      purpose: 'register';
      expiresInSec: number;
      expiresAt: number;
    }>('/api/auth/otp/verify-register', {
      method: 'POST',
      body: payload,
      skipLegacyToken: true,
      timeoutMs: 20_000,
    }),

  verifyLoginOtp: (payload: { email: string; otpCode: string }) =>
    request<{
      ok: boolean;
      otpProof: string;
      email: string;
      purpose: 'login';
      expiresInSec: number;
      expiresAt: number;
    }>('/api/auth/otp/verify-login', {
      method: 'POST',
      body: payload,
      skipLegacyToken: true,
      timeoutMs: 20_000,
    }),

  syncProfile: (
    idToken: string,
    payload: {
      otpProof: string;
      purpose: 'register' | 'login';
      displayName?: string;
      avatarUrl?: string | null;
    }
  ) =>
    request<{
      ok: boolean;
      created: boolean;
      hasUnlinkedLegacyAccount?: boolean;
      profile: BridgeUserProfile;
    }>('/api/profile/sync', {
      method: 'POST',
      body: payload,
      bearerToken: idToken,
      skipLegacyToken: true,
      timeoutMs: 20_000,
    }),

  getProfileMe: (idToken: string) =>
    request<{
      ok: boolean;
      authenticated: boolean;
      profileExists: boolean;
      hasUnlinkedLegacyAccount?: boolean;
      profile: BridgeUserProfile;
    }>('/api/profile/me', {
      bearerToken: idToken,
      skipLegacyToken: true,
      timeoutMs: 15_000,
    }),

  updateProfileMetadata: (
    idToken: string,
    payload: { displayName?: string; avatarUrl?: string | null }
  ) =>
    request<{ ok: boolean; profile: BridgeUserProfile }>('/api/profile/update', {
      method: 'POST',
      body: payload,
      bearerToken: idToken,
      skipLegacyToken: true,
      timeoutMs: 15_000,
    }),

  linkLegacyAccount: (idToken: string, legacyPassword: string) =>
    request<{
      ok: boolean;
      alreadyLinked: boolean;
      profile: BridgeUserProfile;
    }>('/api/profile/link-legacy', {
      method: 'POST',
      body: { legacyPassword },
      bearerToken: idToken,
      skipLegacyToken: true,
      timeoutMs: 15_000,
    }),

  completeSetup: () =>
    request<{ ok: boolean; status: SetupStatus }>('/api/setup/complete', { method: 'POST' }),

  tracks: (
    params: { limit?: number; order?: string; artistId?: string; playedOnly?: boolean; ids?: string[] } = {}
  ) => {
    const query = new URLSearchParams();
    if (params.limit) query.set('limit', String(params.limit));
    if (params.order) query.set('order', params.order);
    if (params.artistId) query.set('artistId', params.artistId);
    if (params.playedOnly) query.set('playedOnly', '1');
    if (params.ids && params.ids.length > 0) query.set('ids', params.ids.join(','));
    return request<{ tracks: Track[]; total: number; stats: HealthResponse['stats'] }>(
      `/api/tracks?${query.toString()}`,
      { timeoutMs: 30_000 }
    );
  },

  recordPlayedTrack: (track: Track) =>
    request<{ ok: boolean; track: Track }>('/api/tracks/played', {
      method: 'POST',
      body: { track },
      timeoutMs: 15_000,
    }),

  syncTaste: (taste: CloudTasteProfile) =>
    request<{ ok: boolean; accountId: string }>('/api/taste/sync', {
      method: 'POST',
      body: { taste },
      timeoutMs: 15_000,
    }),

  deleteTrack: (trackId: string) =>
    request<{ ok: boolean }>(`/api/tracks/${encodeURIComponent(trackId)}`, {
      method: 'DELETE',
    }),

  searchSuggest: (
    query: string,
    params: { category?: string; limit?: number; signal?: AbortSignal } = {}
  ) => {
    const search = new URLSearchParams({ q: query });
    if (params.category) search.set('category', params.category);
    search.set('limit', String(params.limit ?? 5));
    return request<SearchSuggestResponse>(`/api/search/suggest?${search.toString()}`, {
      timeoutMs: 25_000,
      signal: params.signal,
    });
  },

  search: (
    query: string,
    params: { limit?: number; expand?: boolean; category?: string; signal?: AbortSignal } = {}
  ) => {
    const search = new URLSearchParams({ q: query });
    search.set('limit', String(params.limit ?? 40));
    search.set('expand', params.expand ? '1' : '0');
    if (params.category) search.set('category', params.category);
    return request<SearchResponse>(`/api/search?${search.toString()}`, {
      timeoutMs: 90_000,
      signal: params.signal,
    });
  },

  searchEmpty: () => request<SearchResponse>('/api/search?q=&limit=24', { timeoutMs: 20_000 }),

  discover: (country = 'ID') =>
    request<{ tracks: Track[]; source: string; country: string; newTracks?: number }>(
      `/api/discover?country=${encodeURIComponent(country)}`,
      { timeoutMs: 90_000 }
    ),

  hits: (country = 'ID', limit = 18) =>
    request<{ tracks: Track[]; source: string; country: string }>(
      `/api/hits?country=${encodeURIComponent(country)}&limit=${limit}`,
      { timeoutMs: 90_000 }
    ),

  recommendations: (limit = 12, exclude: string[] = []) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (exclude.length) query.set('exclude', exclude.join(','));
    return request<{ tracks: Track[]; count: number }>(`/api/recommendations?${query}`, {
      timeoutMs: 30_000,
    });
  },

  insights: () => request<AiInsights>('/api/insights', { timeoutMs: 20_000 }),

  artist: (artistId: string, ensure = true) =>
    request<{
      artist: ArtistSummary;
      tracks: Track[];
      albums: AlbumSummary[];
      harvest: HarvestHandle | null;
    }>(`/api/artist/${encodeURIComponent(artistId)}?ensure=${ensure ? '1' : '0'}`, {
      timeoutMs: 120_000,
    }),

  album: (albumId: string) =>
    request<{ album: AlbumSummary | null; tracks: Track[] }>(
      `/api/album/${encodeURIComponent(albumId)}`,
      { timeoutMs: 90_000 }
    ),

  albums: (limit = 300) =>
    request<{ albums: AlbumSummary[] }>(`/api/albums?limit=${limit}`, { timeoutMs: 30_000 }),

  harvest: (artistId: string, force = false) =>
    request<HarvestHandle>('/api/harvest', {
      method: 'POST',
      body: { artistId, force },
      timeoutMs: 20_000,
    }),

  seedShuffleRelated: (payload: {
    trackId: string;
    title: string;
    artist: string;
    category?: string;
    maxAdd?: number;
  }) =>
    request<{ ok: boolean; added: Track[]; count: number }>('/api/shuffle/seed', {
      method: 'POST',
      body: payload,
      timeoutMs: 35_000,
    }),

  job: (jobId: string) =>
    request<HarvestJob>(`/api/jobs/${encodeURIComponent(jobId)}`, { timeoutMs: 20_000 }),

  importPlaylist: (urlOrId: string) =>
    request<{
      playlist: { id: string; title: string; author: string; cover: string; trackCount: number; requestedCount?: number; source?: 'spotify' | 'ytm' };
      tracks: Track[];
    }>('/api/import-playlist', {
      method: 'POST',
      body: { url: urlOrId },
      timeoutMs: 180_000,
    }),

  lyrics: (videoId: string) =>
    request<{
      available: boolean;
      lines: { timeSec: number; text: string }[];
      source: string;
      hasTimestamps: boolean;
      error?: string;
    }>(`/api/lyrics/${encodeURIComponent(videoId)}`, { timeoutMs: 45_000 }),

  feedback: (payload: {
    trackId: string;
    kind: string;
    query?: string;
    positionSec?: number;
    durationSec?: number;
    weight?: number;
  }) =>
    request<{ kind: string; weight: number; trackId: string; insights: AiInsights }>(
      '/api/feedback',
      { method: 'POST', body: payload, timeoutMs: 20_000 }
    ),

  updateCheck: (current?: string) =>
    request<UpdateCheck>(
      `/api/update/check${current ? `?current=${encodeURIComponent(current)}` : ''}`,
      { timeoutMs: 20_000 }
    ),

  dismissUpdate: (version: string) =>
    request<{ ok: boolean }>('/api/update/dismiss', { method: 'POST', body: { version } }),

  getKaraokeModelStatus: () =>
    request<KaraokeModelStatus>('/api/karaoke/model', { timeoutMs: 12_000 }),

  downloadKaraokeModel: () =>
    request<KaraokeModelStatus>('/api/karaoke/model/download', {
      method: 'POST',
      timeoutMs: 25_000,
    }),

  deleteKaraokeModel: () =>
    request<KaraokeModelStatus>('/api/karaoke/model', {
      method: 'DELETE',
      timeoutMs: 15_000,
    }),

  cancelKaraoke: (videoId?: string) =>
    request<{ ok: boolean; cancelled?: string | null }>('/api/karaoke/cancel', {
      method: 'POST',
      body: videoId ? { videoId } : {},
      timeoutMs: 8_000,
    }),

  prepareKaraoke: (videoId: string) =>
    request<KaraokeJobStatus>(`/api/karaoke/prepare/${encodeURIComponent(videoId)}`, {
      method: 'POST',
      timeoutMs: 25_000,
    }),

  getKaraokeStatus: (videoId: string) =>
    request<KaraokeJobStatus>(`/api/karaoke/status/${encodeURIComponent(videoId)}`, {
      timeoutMs: 12_000,
    }),

  getKaraokeLibrary: () =>
    request<KaraokeLibraryResponse>('/api/karaoke/library', { timeoutMs: 12_000 }),

  deleteKaraokeStem: (videoId: string) =>
    request<{ ok: boolean; videoId: string; readyIds: string[] }>(
      `/api/karaoke/stem/${encodeURIComponent(videoId)}`,
      { method: 'DELETE', timeoutMs: 12_000 }
    ),
};

export async function waitForBridge(attempts = 40, delayMs = 500): Promise<HealthResponse> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const config = await resolveBridgeConfig();
      if (config.owned && config.verified === false) {
        lastError = new ApiError('Waiting for NyrPlay bridge verification...', 0, 'bridge_verifying');
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      return await api.health();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'bridge_startup_failed') {
        throw error;
      }
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ApiError('The NyrPlay music bridge is not running.');
}

export function streamUrlFor(trackId: string): string {
  return `${getActiveApiBase()}/api/stream/${encodeURIComponent(trackId)}`;
}

export function karaokeStreamUrlFor(videoId: string): string {
  return `${getActiveApiBase()}/api/karaoke/stream/${encodeURIComponent(videoId)}`;
}

export async function uploadAvatar(
  file: File,
  oldFileId?: string
): Promise<{ url: string; fileId: string }> {
  const { getFirebaseIdToken } = await import('./firebaseAuth');
  const idToken = await getFirebaseIdToken(false);
  if (!idToken) {
    throw new ApiError('Sign in with Firebase before uploading a profile photo.', 401, 'missing_token');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.readAsDataURL(file);
  });

  const workerBase = getAiWorkerBase();
  if (workerBase) {
    const response = await fetch(`${workerBase}/v1/profile/avatar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        image: dataUrl,
        fileName: file.name || 'avatar.png',
        ...(oldFileId ? { oldFileId } : {}),
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      url?: string;
      fileId?: string;
      error?: string | { code?: string; message?: string };
    };
    const errorMessage =
      typeof payload.error === 'string'
        ? payload.error
        : payload.error?.message;
    const errorCode =
      typeof payload.error === 'object' && payload.error ? payload.error.code : undefined;
    if (!response.ok || !payload.url) {
      throw new ApiError(errorMessage || 'Could not upload the photo.', response.status, errorCode);
    }
    api.updateProfileMetadata(idToken, { avatarUrl: payload.url }).catch(() => {});
    return { url: payload.url, fileId: payload.fileId || '' };
  }

  const bridgeConfig = await resolveBridgeConfig();
  const response = await fetch(`${bridgeConfig.baseUrl}/api/profile/avatar`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${idToken}`,
      ...(bridgeConfig.secret ? { 'X-NyrPlay-Bridge-Secret': bridgeConfig.secret } : {}),
    },
    body: JSON.stringify({
      image: dataUrl,
      fileName: file.name || 'avatar.png',
      ...(oldFileId ? { oldFileId } : {}),
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    url?: string;
    fileId?: string;
    code?: string;
    error?: string;
  };
  if (!response.ok || !payload.url) {
    throw new ApiError(payload.error || 'Could not upload the photo.', response.status, payload.code);
  }
  return { url: payload.url, fileId: payload.fileId || '' };
}
