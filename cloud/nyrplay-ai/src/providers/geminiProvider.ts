import type { WorkerEnv } from "../types";
import type { AIProvider, AIProviderErrorKind, ProviderRequest } from "./types";
import { AIProviderError } from "./types";
import { intValue, parseJsonText } from "./utils";

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

interface GeminiErrorOptions {
  kind?: AIProviderErrorKind;
  fallbackEligible?: boolean;
}

/** Preserved for existing callers/tests; extends the provider-neutral error. */
export class GeminiProviderError extends AIProviderError {
  constructor(
    message: string,
    status = 502,
    retryable = false,
    options: GeminiErrorOptions = {},
  ) {
    const kind = options.kind
      ?? (status === 504 ? "timeout" : status === 503 ? "unavailable" : status === 400 ? "invalid_request" : "internal");
    super("gemini", kind, message, {
      status,
      retryable,
      fallbackEligible: options.fallbackEligible ?? false,
    });
    this.name = "GeminiProviderError";
  }
}

function extractGeminiText(value: unknown): string {
  if (!value || typeof value !== "object") {
    throw new GeminiProviderError("Malformed Gemini response", 502, false);
  }
  const obj = value as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> }; finishReason?: string }>;
    promptFeedback?: { blockReason?: string };
  };
  if (obj.promptFeedback?.blockReason) {
    throw new GeminiProviderError("Gemini blocked the request", 502, false);
  }
  const candidate = obj.candidates?.[0];
  if (!candidate || candidate.finishReason === "SAFETY" || candidate.finishReason === "BLOCKLIST") {
    throw new GeminiProviderError("Gemini returned no usable candidate", 502, false);
  }
  const parts = candidate.content?.parts;
  if (!Array.isArray(parts)) {
    throw new GeminiProviderError("Malformed Gemini response", 502, false);
  }
  const text = parts.map((part) => (typeof part?.text === "string" ? part.text : "")).join("").trim();
  if (!text) throw new GeminiProviderError("Empty Gemini response", 502, false);
  return text;
}

function statusError(status: number): GeminiProviderError {
  if (status === 400 || status === 404 || status === 422) {
    return new GeminiProviderError("Gemini rejected the request", 400, false, {
      kind: "invalid_request",
    });
  }
  if (status === 401) {
    return new GeminiProviderError("Gemini authentication failed", 502, false, {
      kind: "unauthorized",
    });
  }
  if (status === 403) {
    return new GeminiProviderError("Gemini permission was denied", 502, false, {
      kind: "forbidden",
    });
  }
  if (status === 429) {
    return new GeminiProviderError("Gemini rate limit reached", 503, true, {
      kind: "rate_limited",
      fallbackEligible: true,
    });
  }
  if (status === 408 || status === 504) {
    return new GeminiProviderError("Gemini timed out", 504, true, {
      kind: "timeout",
      fallbackEligible: true,
    });
  }
  if (status >= 500) {
    return new GeminiProviderError("Gemini is unavailable", 502, true, {
      kind: "unavailable",
      fallbackEligible: true,
    });
  }
  return new GeminiProviderError("Gemini request failed", 502, false, { kind: "internal" });
}

export class GeminiProvider implements AIProvider {
  readonly name = "gemini" as const;

  constructor(private readonly env: WorkerEnv) {}

  isConfigured(): boolean {
    return Boolean((this.env.GEMINI_API_KEY ?? "").trim());
  }

  async generateJson(request: ProviderRequest): Promise<unknown> {
    const apiKey = (this.env.GEMINI_API_KEY ?? "").trim();
    if (!apiKey) {
      throw new GeminiProviderError("Gemini provider is not configured", 503, false, {
        kind: "not_configured",
      });
    }

    const model = (this.env.GEMINI_MODEL ?? "").trim() || "gemini-3.5-flash";
    const url = `${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`;
    const timeoutMs = intValue(this.env.GEMINI_TIMEOUT_MS, 15_000, 1);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const body = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(request.user) }] }],
      generationConfig: {
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        responseMimeType: "application/json",
        candidateCount: 1,
      },
    };

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const responseText = await response.text();
      if (!response.ok) throw statusError(response.status);

      let parsed: unknown;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        throw new GeminiProviderError("Malformed Gemini transport response", 502, false);
      }

      const text = extractGeminiText(parsed);
      try {
        return parseJsonText(text);
      } catch {
        throw new GeminiProviderError("Malformed Gemini response", 502, false);
      }
    } catch (error) {
      if (error instanceof AIProviderError) throw error;
      if ((error as Error)?.name === "AbortError") {
        throw new GeminiProviderError("Gemini provider timeout", 504, true, {
          kind: "timeout",
          fallbackEligible: true,
        });
      }
      throw new GeminiProviderError("Gemini provider unavailable", 502, true, {
        kind: "network",
        fallbackEligible: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
