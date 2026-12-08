type TauriInternals = {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
};

function internals(): TauriInternals | null {
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__ ?? null;
}

export function isTauri(): boolean {
  return Boolean(internals()?.invoke);
}

export async function invokeDesktop<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  const api = internals();
  if (!api?.invoke) return null;
  try {
    return (await api.invoke(command, args)) as T;
  } catch (error) {
    console.warn(`Desktop command ${command} failed`, error);
    return null;
  }
}

/** Called once the account exists and setup is finished. Resizes the shell to landscape. */
export async function finishDesktopSetup(): Promise<void> {
  await invokeDesktop('finish_setup');
}

/** Opens the landscape main window after an existing session authenticates. */
export async function openMainWindow(fresh: boolean): Promise<boolean> {
  const result = await invokeDesktop<boolean>('open_main', { fresh });
  return result === true;
}

export async function minimizeDesktopWindow(): Promise<void> {
  await invokeDesktop('minimize_window');
}

export async function toggleDesktopFullscreen(): Promise<void> {
  await invokeDesktop('toggle_fullscreen');
}

export async function closeDesktopWindow(): Promise<void> {
  await invokeDesktop('close_window');
}

/** Closes the main window and brings back the portrait setup/login window. */
export async function returnToSetupWindow(): Promise<void> {
  await invokeDesktop('return_to_setup');
}

export async function openAuthWindow(): Promise<void> {
  await invokeDesktop('open_auth_window');
}

export async function closeAuthWindow(): Promise<void> {
  await invokeDesktop('close_auth_window');
}

export async function openExternal(url: string): Promise<void> {
  const opened = await invokeDesktop<boolean>('open_external', { url });
  if (!opened) window.open(url, '_blank', 'noopener,noreferrer');
}

export async function notifyBackendReady(): Promise<void> {
  await invokeDesktop('backend_ready');
}

export interface BridgeConfig {
  baseUrl: string;
  secret: string | null;
  owned: boolean;
  verified?: boolean;
  runtimeMode?: string | null;
  buildId?: string | null;
  error?: string | null;
}

export async function getBridgeConfig(): Promise<BridgeConfig | null> {
  const cfg = await invokeDesktop<BridgeConfig | null>('get_bridge_config');
  if (!cfg || typeof cfg.baseUrl !== 'string' || !cfg.baseUrl.trim()) {
    return null;
  }
  return {
    baseUrl: cfg.baseUrl.replace(/\/$/, ''),
    secret: typeof cfg.secret === 'string' && cfg.secret.trim() ? cfg.secret.trim() : null,
    owned: Boolean(cfg.owned),
    verified: typeof cfg.verified === 'boolean' ? cfg.verified : undefined,
    runtimeMode: typeof cfg.runtimeMode === 'string' ? cfg.runtimeMode : null,
    buildId: typeof cfg.buildId === 'string' ? cfg.buildId : null,
    error: typeof cfg.error === 'string' && cfg.error.trim() ? cfg.error.trim() : null,
  };
}

export async function getBridgeSecret(): Promise<string | null> {
  const secret = await invokeDesktop<string | null>('get_bridge_secret');
  return typeof secret === 'string' && secret.trim() ? secret.trim() : null;
}

// ===== AI Services (Cloudflare Worker -> Gemini) =====

export type TrackCategoryName =
  | 'official'
  | 'slowed_reverb'
  | 'speedrun'
  | 'trending_tiktok'
  | 'other'
  | 'uncertain';

export interface TrackCategory {
  category: TrackCategoryName;
}

export interface UserTrackSummary {
  trackId: string;
  title: string;
  artist: string;
  genre?: string;
  plays?: number;
}

export interface RecommendationResult {
  trackId: string;
  title: string;
  artist: string;
  reason: string;
  confidence: number;
  musicType?: string;
  trendStatus?: string;
}

export async function classifyTrack(
  title: string,
  artist: string,
  album?: string,
  durationSec?: number
): Promise<TrackCategoryName | null> {
  const { getFirebaseIdToken } = await import('./firebaseAuth');
  const idToken = await getFirebaseIdToken(false);
  if (!idToken) return null;
  return invokeDesktop('classify_track', { title, artist, album, durationSec, idToken });
}

export async function getAIRecommendations(
  userTracks: UserTrackSummary[],
  favoriteGenres: string[],
  favoriteArtists: string[],
  recentPlays: string[],
  limit?: number
): Promise<RecommendationResult[] | null> {
  const { getFirebaseIdToken } = await import('./firebaseAuth');
  const idToken = await getFirebaseIdToken(false);
  if (!idToken) return null;
  return invokeDesktop('get_ai_recommendations', {
    userTracks,
    favoriteGenres,
    favoriteArtists,
    recentPlays,
    limit,
    idToken,
  });
}

// ===== ImageKit Profile Photo Management =====

export interface ImageKitUploadResponse {
  file_id: string;
  name: string;
  url: string;
  thumbnail_url: string;
  height: number;
  width: number;
  size: number;
}

export async function uploadProfilePhoto(
  username: string,
  imageBase64: string,
  oldFileId?: string
): Promise<ImageKitUploadResponse | null> {
  return invokeDesktop('upload_profile_photo', {
    username,
    imageBase64,
    oldFileId,
  });
}

export async function deleteProfilePhoto(fileId: string): Promise<void> {
  await invokeDesktop('delete_profile_photo', { fileId });
}

// ===== Username Management =====

export async function checkUsernameAvailability(username: string): Promise<boolean | null> {
  return invokeDesktop('check_username_availability', { username });
}

export async function claimUsername(username: string): Promise<void> {
  await invokeDesktop('claim_username', { username });
}

export async function releaseUsername(username: string): Promise<void> {
  await invokeDesktop('release_username', { username });
}

export async function restartDesktopApp(): Promise<void> {
  if (isTauri()) {
    try {
      await invokeDesktop('restart_app');
      return;
    } catch {
      // Fallback to browser reload if restart command is unavailable
    }
  }
  window.location.reload();
}
