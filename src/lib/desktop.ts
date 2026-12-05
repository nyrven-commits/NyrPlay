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

// ===== AI Services (Gemini) =====

export interface TrackCategory {
  category: 'official' | 'slowed_reverb' | 'speedrun' | 'trending_tiktok' | 'other';
}

export interface UserTrackSummary {
  title: string;
  artist: string;
  genre: string;
  plays: number;
}

export interface RecommendationResult {
  title: string;
  artist: string;
  reason: string;
  confidence: number;
}

export async function classifyTrack(
  title: string,
  artist: string,
  album?: string,
  durationSec?: number
): Promise<TrackCategory | null> {
  return invokeDesktop('classify_track', { title, artist, album, duration_sec: durationSec });
}

export async function getAIRecommendations(
  userTracks: UserTrackSummary[],
  favoriteGenres: string[],
  favoriteArtists: string[],
  recentPlays: string[],
  limit?: number
): Promise<RecommendationResult[] | null> {
  return invokeDesktop('get_ai_recommendations', {
    user_tracks: userTracks,
    favorite_genres: favoriteGenres,
    favorite_artists: favoriteArtists,
    recent_plays: recentPlays,
    limit,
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
    image_base64: imageBase64,
    old_file_id: oldFileId,
  });
}

export async function deleteProfilePhoto(fileId: string): Promise<void> {
  await invokeDesktop('delete_profile_photo', { file_id: fileId });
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
