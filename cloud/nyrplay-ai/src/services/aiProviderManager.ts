import type { WorkerEnv } from "../types";
import type { AIProvider, AIProviderErrorKind, AIProviderName } from "../providers/types";
import type { AIProviderError } from "../providers/types";
import { GeminiProvider } from "../providers/geminiProvider";
import { NemotronProvider } from "../providers/nemotronProvider";
import { intValue } from "../providers/utils";
import type { AIRetryOptions } from "../providers/utils";

interface CircuitState {
  failures: number;
  openUntil: number;
  lastErrorKind: AIProviderErrorKind | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
}

export interface ProviderStatusSnapshot {
  provider: AIProviderName;
  configured: boolean;
  circuitOpen: boolean;
  consecutiveFailures: number;
  openUntil: number | null;
  lastErrorKind: AIProviderErrorKind | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
}

/**
 * Circuit state is per Worker isolate. Cloudflare may run many isolates, so this
 * limits repeated upstream calls inside one isolate but is not a global breaker.
 */
const circuits = new Map<AIProviderName, CircuitState>();

const HEALTH_FAILURE_KINDS = new Set<AIProviderErrorKind>([
  "rate_limited",
  "unavailable",
  "timeout",
  "network",
]);

export function resetAICircuitBreakers(): void {
  circuits.clear();
}

export function retryOptions(env: WorkerEnv): AIRetryOptions {
  return {
    // Hard cap keeps a misconfigured environment from causing unbounded retries.
    maxRetries: Math.min(5, intValue(env.AI_MAX_RETRIES, 1, 0)),
    baseDelayMs: intValue(env.AI_RETRY_BASE_DELAY_MS, 250, 1),
  };
}

export class AIProviderManager {
  readonly providers: readonly AIProvider[];
  readonly primaryName: AIProviderName = "nemotron";

  constructor(private readonly env: WorkerEnv) {
    this.providers = [new NemotronProvider(env), new GeminiProvider(env)];
  }

  private threshold(): number {
    return intValue(this.env.AI_CIRCUIT_BREAKER_THRESHOLD, 3, 1);
  }

  private cooldownMs(): number {
    return intValue(this.env.AI_CIRCUIT_BREAKER_COOLDOWN_MS, 60_000, 1);
  }

  isCircuitOpen(name: AIProviderName): boolean {
    const state = circuits.get(name);
    return Boolean(state && state.openUntil > Date.now());
  }

  recordSuccess(name: AIProviderName): void {
    const now = Date.now();
    const previous = circuits.get(name);
    circuits.set(name, {
      failures: 0,
      openUntil: 0,
      lastErrorKind: null,
      lastSuccessAt: now,
      lastFailureAt: previous?.lastFailureAt ?? null,
    });
  }

  recordFailure(name: AIProviderName, error: AIProviderError): void {
    if (!HEALTH_FAILURE_KINDS.has(error.kind)) return;

    const now = Date.now();
    const state: CircuitState = circuits.get(name) ?? {
      failures: 0,
      openUntil: 0,
      lastErrorKind: null,
      lastSuccessAt: null,
      lastFailureAt: null,
    };

    state.failures += 1;
    state.lastErrorKind = error.kind;
    state.lastFailureAt = now;
    if (state.failures >= this.threshold()) state.openUntil = now + this.cooldownMs();
    circuits.set(name, state);
  }

  statuses(): ProviderStatusSnapshot[] {
    return this.providers.map((provider) => {
      const state = circuits.get(provider.name);
      return {
        provider: provider.name,
        configured: provider.isConfigured(),
        circuitOpen: this.isCircuitOpen(provider.name),
        consecutiveFailures: state?.failures ?? 0,
        openUntil: state && state.openUntil > 0 ? state.openUntil : null,
        lastErrorKind: state?.lastErrorKind ?? null,
        lastSuccessAt: state?.lastSuccessAt ?? null,
        lastFailureAt: state?.lastFailureAt ?? null,
      };
    });
  }
}

/** Diagnostics helper. Contains no keys or request payloads. */
export function getAIProviderStatuses(env: WorkerEnv): ProviderStatusSnapshot[] {
  return new AIProviderManager(env).statuses();
}
