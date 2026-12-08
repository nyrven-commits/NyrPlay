import type {
  ClassifyRequest,
  ClassifyResponse,
  MusicType,
  RecommendationAssistRequest,
  RecommendationAssistResponse,
  RecommendationAssistResult,
  RecommendationCandidate,
  TrackCategory,
  TrendStatus,
  WorkerEnv,
} from "../types";
import type { ProviderRequest } from "../providers/types";
import { clamp01, clean, intValue } from "../providers/utils";

const MUSIC_TYPES = new Set<MusicType>(["official", "slowed", "sped_up", "remix", "cover", "other", "uncertain"]);
const TRENDS = new Set<TrendStatus>(["viral", "not_verified", "unknown"]);
const CATEGORIES = new Set<TrackCategory>(["official", "slowed_reverb", "speedrun", "trending_tiktok", "other", "uncertain"]);

const CLASSIFY_SYSTEM = [
  "You classify music track metadata. Return only JSON. Never invent track IDs, artist IDs, album IDs, YouTube video IDs, catalog entries, or evidence.",
  "Official on a title alone is not proof of official release. Use `uncertain` when evidence is insufficient.",
  "Separate musicType from trendStatus. Official viral is official + viral, not a mixed category.",
  "musicType: official|slowed|sped_up|remix|cover|other|uncertain. trendStatus: viral|not_verified|unknown.",
  "category compatibility: official|slowed_reverb|speedrun|trending_tiktok|other|uncertain. slowed->slowed_reverb, sped_up->speedrun.",
  "confidence 0..1. evidence array short strings only from supplied metadata.",
].join(" ");

const RECOMMENDATION_SYSTEM = [
  "You assist NyrPlay recommendation ranking. Return only JSON. Do not invent tracks.",
  "Select only candidates supplied in candidates. trackId must exactly match a supplied trackId.",
  "Do not output artistId, albumId, videoId, or catalog entries. Do not invent trackIds.",
  "Output {\"recommendations\":[{\"trackId\":\"...\",\"title\":\"...\",\"artist\":\"...\",\"reason\":\"...\",\"confidence\":0.0}]}.",
  "Title/artist must match supplied candidate. Keep local recommendation engine as source of truth.",
].join(" ");

export function buildClassifyProviderRequest(env: WorkerEnv, request: ClassifyRequest): ProviderRequest {
  return {
    system: CLASSIFY_SYSTEM,
    user: request,
    maxOutputTokens: intValue(env.MAX_OUTPUT_TOKENS, 256, 1),
    temperature: 0.1,
  };
}

export function buildRecommendationProviderRequest(
  env: WorkerEnv,
  request: RecommendationAssistRequest,
): ProviderRequest {
  const limit = Math.max(1, Math.min(50, request.limit ?? 10));
  return {
    system: RECOMMENDATION_SYSTEM,
    user: { ...request, limit },
    maxOutputTokens: intValue(env.MAX_OUTPUT_TOKENS, 1000, 1),
    temperature: 0.3,
  };
}

function categoryFromMusicType(
  musicType: MusicType,
  trendStatus: TrendStatus,
  category: unknown,
): TrackCategory {
  if (typeof category === "string" && CATEGORIES.has(category as TrackCategory)) {
    return category as TrackCategory;
  }
  if (musicType === "official") return trendStatus === "viral" ? "trending_tiktok" : "official";
  if (musicType === "slowed") return "slowed_reverb";
  if (musicType === "sped_up") return "speedrun";
  if (trendStatus === "viral") return "trending_tiktok";
  return musicType === "uncertain" ? "uncertain" : "other";
}

export function normalizeClassifyResponse(raw: unknown): ClassifyResponse {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const musicType = MUSIC_TYPES.has(obj.musicType as MusicType) ? (obj.musicType as MusicType) : "uncertain";
  const trendStatus = TRENDS.has(obj.trendStatus as TrendStatus) ? (obj.trendStatus as TrendStatus) : "unknown";
  const confidence = clamp01(obj.confidence);
  const evidence = Array.isArray(obj.evidence)
    ? obj.evidence
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, 200))
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const uncertain = obj.uncertain === true || musicType === "uncertain" || confidence < 0.55;
  const finalMusicType = uncertain && musicType === "official" ? "uncertain" : musicType;

  return {
    category:
      uncertain && !(obj.category === "trending_tiktok" && trendStatus === "viral")
        ? finalMusicType === "uncertain"
          ? "uncertain"
          : categoryFromMusicType(finalMusicType, trendStatus, obj.category)
        : categoryFromMusicType(finalMusicType, trendStatus, obj.category),
    musicType: finalMusicType,
    trendStatus,
    confidence,
    evidence,
    uncertain,
  };
}

function knownCandidate(known: RecommendationCandidate, result: unknown): RecommendationAssistResult | null {
  if (!result || typeof result !== "object") return null;
  const obj = result as Record<string, unknown>;
  const title = clean(obj.title, 300);
  const artist = clean(obj.artist, 200);
  if (title.toLowerCase() !== known.title.trim().toLowerCase()) return null;
  if (artist.toLowerCase() !== known.artist.trim().toLowerCase()) return null;
  const reason = clean(obj.reason, 500);
  if (!reason) return null;
  return {
    trackId: known.trackId,
    title: known.title,
    artist: known.artist,
    reason,
    confidence: clamp01(obj.confidence),
    musicType: MUSIC_TYPES.has(obj.musicType as MusicType) ? (obj.musicType as MusicType) : undefined,
    trendStatus: TRENDS.has(obj.trendStatus as TrendStatus) ? (obj.trendStatus as TrendStatus) : undefined,
  };
}

export function normalizeRecommendationResponse(
  raw: unknown,
  request: RecommendationAssistRequest,
): RecommendationAssistResponse {
  const limit = Math.max(1, Math.min(50, request.limit ?? 10));
  const list =
    raw && typeof raw === "object" && Array.isArray((raw as { recommendations?: unknown }).recommendations)
      ? (raw as { recommendations: unknown[] }).recommendations
      : Array.isArray(raw)
        ? raw
        : [];
  const knownById = new Map(request.candidates.map((candidate) => [candidate.trackId, candidate]));
  const seen = new Set<string>();
  const recommendations: RecommendationAssistResult[] = [];

  for (const item of list) {
    const trackId =
      item && typeof item === "object" ? clean((item as Record<string, unknown>).trackId, 200) : "";
    const known = knownById.get(trackId);
    if (!known || seen.has(trackId)) continue;
    const normalized = knownCandidate(known, item);
    if (!normalized) continue;
    seen.add(trackId);
    recommendations.push(normalized);
    if (recommendations.length >= limit) break;
  }

  return { recommendations };
}
