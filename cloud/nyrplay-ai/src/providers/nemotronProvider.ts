import type { WorkerEnv } from "../types";
import type { AIProvider, ProviderRequest } from "./types";
import { AIProviderError } from "./types";
import { intValue, parseJsonText, providerErrorFromStatus } from "./utils";

export const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-super-vl:free";

interface OpenRouterMessage {
  content?: unknown;
  tool_calls?: unknown;
  refusal?: unknown;
}

interface OpenRouterChoice {
  message?: OpenRouterMessage;
  finish_reason?: unknown;
}

function malformed(message: string): AIProviderError {
  return new AIProviderError("nemotron", "malformed_response", message, {
    status: 502,
    retryable: false,
    fallbackEligible: false,
  });
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";

  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push(part);
      continue;
    }
    if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
      parts.push((part as { text: string }).text);
    }
  }
  return parts.join("").trim();
}

/**
 * OpenRouter normalizes chat-completions responses across models, but Nemotron
 * is not Gemini. Tool calls are never requested by this Worker; if a provider
 * returns them anyway they are rejected instead of being executed.
 */
export function extractOpenRouterText(value: unknown): string {
  if (!value || typeof value !== "object") throw malformed("Malformed Nemotron response");

  const body = value as { choices?: unknown; error?: unknown };
  if (body.error) {
    throw new AIProviderError("nemotron", "unavailable", "OpenRouter returned an error", {
      status: 502,
      retryable: true,
      fallbackEligible: true,
    });
  }
  if (!Array.isArray(body.choices) || body.choices.length === 0) {
    throw malformed("OpenRouter returned no choices");
  }

  const choice = body.choices[0] as OpenRouterChoice | undefined;
  const message = choice?.message;
  if (!message || typeof message !== "object") throw malformed("OpenRouter returned no message");

  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    throw malformed("OpenRouter returned unsupported tool calls");
  }
  if (message.refusal) throw malformed("OpenRouter refused the request");
  if (choice?.finish_reason === "content_filter") {
    throw malformed("OpenRouter filtered the response");
  }

  const text = contentToText(message.content);
  if (!text) throw malformed("OpenRouter returned an empty response");
  return text;
}

export class NemotronProvider implements AIProvider {
  readonly name = "nemotron" as const;

  constructor(private readonly env: WorkerEnv) {}

  isConfigured(): boolean {
    return Boolean((this.env.OPENROUTER_API_KEY ?? "").trim());
  }

  async generateJson(request: ProviderRequest): Promise<unknown> {
    const apiKey = (this.env.OPENROUTER_API_KEY ?? "").trim();
    if (!apiKey) {
      throw new AIProviderError("nemotron", "not_configured", "Nemotron provider is not configured", {
        status: 503,
        retryable: false,
        fallbackEligible: false,
      });
    }

    const model = (this.env.OPENROUTER_MODEL ?? "").trim() || DEFAULT_OPENROUTER_MODEL;
    const timeoutMs = intValue(this.env.OPENROUTER_TIMEOUT_MS, 15_000, 1);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(OPENROUTER_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "NyrPlay",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: JSON.stringify(request.user) },
          ],
          temperature: request.temperature,
          max_tokens: request.maxOutputTokens,
          stream: false,
        }),
        signal: controller.signal,
      });

      const responseText = await response.text();
      if (!response.ok) throw providerErrorFromStatus("nemotron", response.status);

      let parsed: unknown;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        throw malformed("Malformed OpenRouter transport response");
      }

      const text = extractOpenRouterText(parsed);
      try {
        return parseJsonText(text);
      } catch {
        throw malformed("Nemotron returned malformed JSON");
      }
    } catch (error) {
      if (error instanceof AIProviderError) throw error;
      if ((error as Error)?.name === "AbortError") {
        throw new AIProviderError("nemotron", "timeout", "Nemotron provider timed out", {
          status: 504,
          retryable: true,
          fallbackEligible: true,
        });
      }
      throw new AIProviderError("nemotron", "network", "Nemotron provider is unavailable", {
        status: 502,
        retryable: true,
        fallbackEligible: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
