import type { AIProviderName, ProviderRequest } from "../providers/types";
import { normalizeProviderError, generateWithRetry } from "../providers/utils";
import type { AIRetryOptions } from "../providers/utils";
import type { AIProviderManager } from "./aiProviderManager";

export class AIProvidersUnavailableError extends Error {
  readonly status = 503;
  readonly code = "AI_PROVIDERS_UNAVAILABLE";
  readonly lastErrorKind: string | undefined;

  constructor(message = "No AI provider is available", lastErrorKind?: string) {
    super(message);
    this.name = "AIProvidersUnavailableError";
    this.lastErrorKind = lastErrorKind;
  }
}

export interface AIGenerationResult {
  raw: unknown;
  provider: AIProviderName;
  fallbackUsed: boolean;
}

/**
 * Runs providers in order (Nemotron, then Gemini). Retries stay inside one
 * provider. A fallback provider is attempted only when the failure is marked
 * fallback-eligible: rate limit, unavailable, timeout, or network failure.
 */
export class FallbackController {
  constructor(
    private readonly manager: AIProviderManager,
    private readonly retry: AIRetryOptions,
  ) {}

  async generate(request: ProviderRequest): Promise<AIGenerationResult> {
    let configured = 0;
    let lastErrorKind: string | undefined;

    for (const provider of this.manager.providers) {
      if (!provider.isConfigured()) continue;
      configured += 1;

      if (this.manager.isCircuitOpen(provider.name)) continue;

      try {
        const raw = await generateWithRetry(provider, request, this.retry);
        this.manager.recordSuccess(provider.name);
        return {
          raw,
          provider: provider.name,
          fallbackUsed: provider.name !== this.manager.primaryName,
        };
      } catch (error) {
        const normalized = normalizeProviderError(provider.name, error);
        this.manager.recordFailure(provider.name, normalized);
        lastErrorKind = normalized.kind;
        if (!normalized.fallbackEligible) throw normalized;
      }
    }

    if (configured === 0) {
      throw new AIProvidersUnavailableError("No AI provider is configured");
    }
    throw new AIProvidersUnavailableError("All AI providers are unavailable", lastErrorKind);
  }
}
