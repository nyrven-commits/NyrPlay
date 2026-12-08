import { AIProviderError, type AIProvider, type AIProviderName, type ProviderRequest } from "./types";

export function intValue(value: string | undefined, fallback: number, min = 0): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function clamp01(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : 0;
}

export function clean(value: unknown, max = 300): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Extract JSON from a provider response that may be wrapped in a fenced block
 * or surrounded by short prose. Throws a plain error so each adapter can wrap it
 * in its own provider-specific error type.
 */
export function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Try a fenced JSON block.
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1]?.trim();
  if (fenced) {
    try {
      return JSON.parse(fenced);
    } catch {
      // Continue with brace extraction.
    }
  }
  const firstObject = trimmed.indexOf("{");
  const lastObject = trimmed.lastIndexOf("}");
  if (firstObject >= 0 && lastObject > firstObject) {
    try {
      return JSON.parse(trimmed.slice(firstObject, lastObject + 1));
    } catch {
      // Continue with array extraction.
    }
  }
  const firstArray = trimmed.indexOf("[");
  const lastArray = trimmed.lastIndexOf("]");
  if (firstArray >= 0 && lastArray > firstArray) {
    try {
      return JSON.parse(trimmed.slice(firstArray, lastArray + 1));
    } catch {
      // No usable JSON.
    }
  }
  throw new Error("Provider response did not contain valid JSON");
}

export function providerErrorFromStatus(
  provider: AIProviderName,
  status: number,
): AIProviderError {
  const label = provider === "nemotron" ? "Nemotron" : "Gemini";

  if (status === 400 || status === 404 || status === 422) {
    return new AIProviderError(provider, "invalid_request", `${label} rejected the request`, {
      status: 400,
      retryable: false,
      fallbackEligible: false,
    });
  }
  if (status === 401) {
    return new AIProviderError(provider, "unauthorized", `${label} authentication failed`, {
      status: 502,
      retryable: false,
      fallbackEligible: false,
    });
  }
  if (status === 403) {
    return new AIProviderError(provider, "forbidden", `${label} permission was denied`, {
      status: 502,
      retryable: false,
      fallbackEligible: false,
    });
  }
  if (status === 408 || status === 504) {
    return new AIProviderError(provider, "timeout", `${label} timed out`, {
      status: 504,
      retryable: true,
      fallbackEligible: true,
    });
  }
  if (status === 429) {
    return new AIProviderError(provider, "rate_limited", `${label} rate limit reached`, {
      status: 503,
      retryable: true,
      fallbackEligible: true,
    });
  }
  if (status >= 500) {
    return new AIProviderError(provider, "unavailable", `${label} is unavailable`, {
      status: 502,
      retryable: true,
      fallbackEligible: true,
    });
  }
  return new AIProviderError(provider, "internal", `${label} request failed`, {
    status: 502,
    retryable: false,
    fallbackEligible: false,
  });
}

export interface AIRetryOptions {
  maxRetries: number;
  baseDelayMs: number;
}

/**
 * Turn an adapter failure into a provider-neutral error. Adapters are expected
 * to throw AIProviderError already; this guards against unexpected runtime
 * errors without ever marking them fallback-eligible.
 */
export function normalizeProviderError(provider: AIProviderName, error: unknown): AIProviderError {
  if (error instanceof AIProviderError) return error;
  const label = provider === "nemotron" ? "Nemotron" : "Gemini";
  if ((error as Error)?.name === "AbortError") {
    return new AIProviderError(provider, "timeout", `${label} timed out`, {
      status: 504,
      retryable: true,
      fallbackEligible: true,
    });
  }
  return new AIProviderError(provider, "internal", `${label} request failed`, {
    status: 502,
    retryable: false,
    fallbackEligible: false,
  });
}

/**
 * Bounded retry for one provider. Retries only errors the adapter marked
 * retryable; the caller decides whether a fallback provider is allowed.
 */
export async function generateWithRetry(
  provider: AIProvider,
  request: ProviderRequest,
  options: AIRetryOptions,
): Promise<unknown> {
  let lastError: AIProviderError | null = null;

  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    try {
      return await provider.generateJson(request);
    } catch (error) {
      lastError = normalizeProviderError(provider.name, error);
      if (!lastError.retryable || attempt >= options.maxRetries) throw lastError;
      await sleep(Math.min(options.baseDelayMs * 2 ** attempt, 2_000));
    }
  }

  throw lastError ?? new AIProviderError(provider.name, "internal", "Provider request failed");
}

