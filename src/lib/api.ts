import type {
  AiInsights,
  AlbumSummary,
  ArtistSummary,
  HarvestHandle,
  HarvestJob,
  SearchResponse,
  SetupStatus,
  Track,
  UpdateCheck,
} from '../types/nyrplay';

export const API_BASE = (
  (import.meta.env.VITE_NYRPLAY_BRIDGE as string | undefined) || 'http://127.0.0.1:8797'
).replace(/\/$/, '');

const TOKEN_KEY = 'nyrplay_session_token';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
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
  options: { method?: string; body?: unknown; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const token = getSessionToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${API_BASE}${path}`, {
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
      const message =
        (payload as { error?: string } | null)?.error || `Request failed (${response.status})`;
      throw new ApiError(message, response.status);
    }
    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if ((error as Error)?.name === 'AbortError') {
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

export const api = {
  health: () => request<HealthResponse>('/api/health', { timeoutMs: 12_000 }),

  setupStatus: () => request<SetupStatus>('/api/setup/status', { timeoutMs: 12_000 }),

  register: (payload: { name: string; email: string; password: string }) =>
    request<{ token: string; account: SetupStatus['account']; status: SetupStatus }>(
      '/api/setup/register',
      { method: 'POST', body: payload }
    ),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; account: SetupStatus['account']; status: SetupStatus }>(
      '/api/setup/login',
      { method: 'POST', body: payload }
    ),

  logout: () => request<{ ok: boolean }>('/api/setup/logout', { method: 'POST' }),

  completeSetup: () =>
    request<{ ok: boolean; status: SetupStatus }>('/api/setup/complete', { method: 'POST' }),

  tracks: (params: { limit?: number; order?: string; artistId?: string } = {}) => {
    const query = new URLSearchParams();
    if (params.limit) query.set('limit', String(params.limit));
    if (params.order) query.set('order', params.order);
    if (params.artistId) query.set('artistId', params.artistId);
    return request<{ tracks: Track[]; total: number; stats: HealthResponse['stats'] }>(
      `/api/tracks?${query.toString()}`,
      { timeoutMs: 30_000 }
    );
  },

  deleteTrack: (trackId: string) =>
    request<{ ok: boolean }>(`/api/tracks/${encodeURIComponent(trackId)}`, {
      method: 'DELETE',
    }),

  search: (query: string, params: { limit?: number; expand?: boolean } = {}) => {
    const search = new URLSearchParams({ q: query });
    search.set('limit', String(params.limit ?? 40));
    search.set('expand', params.expand === false ? '0' : '1');
    return request<SearchResponse>(`/api/search?${search.toString()}`, { timeoutMs: 90_000 });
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

  job: (jobId: string) =>
    request<HarvestJob>(`/api/jobs/${encodeURIComponent(jobId)}`, { timeoutMs: 20_000 }),

  importPlaylist: (urlOrId: string) =>
    request<{
      playlist: { id: string; title: string; author: string; cover: string; trackCount: number };
      tracks: Track[];
    }>('/api/import-playlist', {
      method: 'POST',
      body: { url: urlOrId },
      timeoutMs: 120_000,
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
};

export async function waitForBridge(attempts = 40, delayMs = 500): Promise<HealthResponse> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await api.health();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ApiError('The NyrPlay music bridge is not running.');
}

export function streamUrlFor(trackId: string): string {
  return `${API_BASE}/api/stream/${encodeURIComponent(trackId)}`;
}

export async function uploadAvatar(file: File): Promise<{ url: string; fileId: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.readAsDataURL(file);
  });
  const token = getSessionToken();
  const response = await fetch(`${API_BASE}/api/profile/avatar`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ image: dataUrl, fileName: file.name || 'avatar.png' }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    url?: string;
    fileId?: string;
    error?: string;
  };
  if (!response.ok || !payload.url) {
    throw new ApiError(payload.error || 'Could not upload the photo.', response.status);
  }
  return { url: payload.url, fileId: payload.fileId || '' };
}
