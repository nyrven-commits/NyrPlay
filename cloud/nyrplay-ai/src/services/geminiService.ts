import type {
  ClassifyRequest,
  ClassifyResponse,
  RecommendationAssistRequest,
  RecommendationAssistResponse,
  WorkerEnv,
} from "../types";
import { GeminiProvider, GeminiProviderError } from "../providers/geminiProvider";
import type { ProviderRequest } from "../providers/types";
import { generateWithRetry, intValue } from "../providers/utils";
import {
  buildClassifyProviderRequest,
  buildRecommendationProviderRequest,
  normalizeClassifyResponse,
  normalizeRecommendationResponse,
} from "./aiNormalization";

export { GeminiProviderError };

function geminiRetryOptions(env: WorkerEnv) {
  return {
    // Preserve the legacy GEMINI_MAX_RETRIES setting for direct Gemini callers.
    maxRetries: intValue(env.AI_MAX_RETRIES || env.GEMINI_MAX_RETRIES, 1, 0),
    baseDelayMs: intValue(env.AI_RETRY_BASE_DELAY_MS, 250, 1),
  };
}

async function callGemini(env: WorkerEnv, request: ProviderRequest): Promise<unknown> {
  return generateWithRetry(new GeminiProvider(env), request, geminiRetryOptions(env));
}

/**
 * Gemini-only entry point kept for compatibility. Production endpoints use
 * aiService.ts, where Gemini is the fallback after Nemotron.
 */
export async function classifyTrackWithGemini(
  env: WorkerEnv,
  request: ClassifyRequest,
): Promise<ClassifyResponse> {
  const raw = await callGemini(env, buildClassifyProviderRequest(env, request));
  return normalizeClassifyResponse(raw);
}

/**
 * Gemini-only entry point kept for compatibility. Production endpoints use
 * aiService.ts, where Gemini is the fallback after Nemotron.
 */
export async function recommendationAssistWithGemini(
  env: WorkerEnv,
  request: RecommendationAssistRequest,
): Promise<RecommendationAssistResponse> {
  const raw = await callGemini(env, buildRecommendationProviderRequest(env, request));
  return normalizeRecommendationResponse(raw, request);
}
