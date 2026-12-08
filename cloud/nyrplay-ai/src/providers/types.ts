export type AIProviderName = "nemotron" | "gemini";

export type AIProviderErrorKind =
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "network"
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_configured"
  | "malformed_response"
  | "internal";

export interface AIProviderErrorOptions {
  status?: number;
  retryable?: boolean;
  fallbackEligible?: boolean;
}

/**
 * Provider-neutral failure. `status` is the safe HTTP status returned to the
 * desktop client, not necessarily the upstream provider status. Messages must
 * never include API keys, tokens, or raw provider payloads.
 */
export class AIProviderError extends Error {
  readonly provider: AIProviderName;
  readonly kind: AIProviderErrorKind;
  readonly status: number;
  readonly retryable: boolean;
  readonly fallbackEligible: boolean;

  constructor(
    provider: AIProviderName,
    kind: AIProviderErrorKind,
    message: string,
    options: AIProviderErrorOptions = {},
  ) {
    super(message);
    this.name = "AIProviderError";
    this.provider = provider;
    this.kind = kind;
    this.status = options.status ?? 502;
    this.retryable = options.retryable ?? false;
    this.fallbackEligible = options.fallbackEligible ?? false;
  }
}

export interface ProviderRequest {
  system: string;
  user: unknown;
  maxOutputTokens: number;
  temperature: number;
}

export interface AIProvider {
  readonly name: AIProviderName;
  isConfigured(): boolean;
  generateJson(request: ProviderRequest): Promise<unknown>;
}

export interface AIProviderMetadata {
  provider: AIProviderName;
  fallbackUsed: boolean;
}
