import type {
  ClassifyRequest,
  ClassifyResponse,
  RecommendationAssistRequest,
  RecommendationAssistResponse,
  WorkerEnv,
} from "../types";
import type { AIProviderName } from "../providers/types";
import { AIProviderManager, retryOptions } from "./aiProviderManager";
import { FallbackController } from "./fallbackController";
import {
  buildClassifyProviderRequest,
  buildRecommendationProviderRequest,
  normalizeClassifyResponse,
  normalizeRecommendationResponse,
} from "./aiNormalization";

export interface AIResponseMetadata {
  provider: AIProviderName;
  fallbackUsed: boolean;
}

export type ClassifyAIResponse = ClassifyResponse & AIResponseMetadata;
export type RecommendationAssistAIResponse = RecommendationAssistResponse & AIResponseMetadata;

function controller(env: WorkerEnv): FallbackController {
  return new FallbackController(new AIProviderManager(env), retryOptions(env));
}

/**
 * Primary path for /v1/ai/classify. Existing response fields are unchanged;
 * `provider` and `fallbackUsed` are additive metadata.
 */
export async function classifyTrackWithAI(
  env: WorkerEnv,
  request: ClassifyRequest,
): Promise<ClassifyAIResponse> {
  const result = await controller(env).generate(buildClassifyProviderRequest(env, request));
  return {
    ...normalizeClassifyResponse(result.raw),
    provider: result.provider,
    fallbackUsed: result.fallbackUsed,
  };
}

/**
 * Primary path for /v1/ai/recommendation-assist. Local recommendation data stays
 * authoritative; provider output is normalized against supplied candidates.
 */
export async function recommendationAssistWithAI(
  env: WorkerEnv,
  request: RecommendationAssistRequest,
): Promise<RecommendationAssistAIResponse> {
  const result = await controller(env).generate(buildRecommendationProviderRequest(env, request));
  return {
    ...normalizeRecommendationResponse(result.raw, request),
    provider: result.provider,
    fallbackUsed: result.fallbackUsed,
  };
}
