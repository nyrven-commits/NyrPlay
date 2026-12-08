export type MusicType =
  | "official"
  | "slowed"
  | "sped_up"
  | "remix"
  | "cover"
  | "other"
  | "uncertain";

export type TrackCategory =
  | "official"
  | "slowed_reverb"
  | "speedrun"
  | "trending_tiktok"
  | "other"
  | "uncertain";

export type TrendStatus = "viral" | "not_verified" | "unknown";

export interface ClassifyRequest {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  genre?: string;
  tags?: string;
  explicit?: boolean;
  source?: string;
  year?: string;
}

export interface ClassifyResponse {
  category: TrackCategory;
  musicType: MusicType;
  trendStatus: TrendStatus;
  confidence: number;
  evidence: string[];
  uncertain: boolean;
}

export interface RecommendationCandidate {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  plays?: number;
}

export interface RecommendationAssistRequest {
  userTracks: RecommendationCandidate[];
  candidates: RecommendationCandidate[];
  favoriteGenres?: string[];
  favoriteArtists?: string[];
  recentPlays?: string[];
  limit?: number;
}

export interface RecommendationAssistResult {
  trackId: string;
  title: string;
  artist: string;
  reason: string;
  confidence: number;
  musicType?: MusicType;
  trendStatus?: TrendStatus;
}

export interface RecommendationAssistResponse {
  recommendations: RecommendationAssistResult[];
}

export interface AvatarUploadRequest {
  image: string;
  fileName?: string;
  oldFileId?: string;
}

export interface AvatarUploadResponse {
  url: string;
  fileId: string;
  width?: number;
  height?: number;
}

export interface FirebaseUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
}

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface RateLimitBindingLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface WorkerEnv {
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
  OPENROUTER_TIMEOUT_MS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  FIREBASE_PROJECT_ID?: string;
  ALLOWED_ORIGINS?: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SECONDS?: string;
  DAILY_QUOTA?: string;
  MAX_REQUEST_BYTES?: string;
  MAX_AVATAR_REQUEST_BYTES?: string;
  IMAGEKIT_PUBLIC_KEY?: string;
  IMAGEKIT_PRIVATE_KEY?: string;
  AI_MAX_RETRIES?: string;
  AI_RETRY_BASE_DELAY_MS?: string;
  AI_CIRCUIT_BREAKER_THRESHOLD?: string;
  AI_CIRCUIT_BREAKER_COOLDOWN_MS?: string;
  GEMINI_TIMEOUT_MS?: string;
  GEMINI_MAX_RETRIES?: string;
  MAX_OUTPUT_TOKENS?: string;
  RATE_LIMITER?: RateLimitBindingLike;
  RATE_LIMIT_KV?: KVNamespaceLike;
}
