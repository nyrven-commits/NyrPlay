import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerEnv } from "../src/types";
import { classifyTrackWithAI, recommendationAssistWithAI } from "../src/services/aiService";
import { getAIProviderStatuses, resetAICircuitBreakers } from "../src/services/aiProviderManager";

const CLASSIFY = { title: "Song", artist: "Artist" };
const CLASSIFICATION = JSON.stringify({
  category: "official",
  musicType: "official",
  trendStatus: "not_verified",
  confidence: 0.9,
  evidence: ["title"],
  uncertain: false,
});

const BASE_ENV: WorkerEnv = {
  OPENROUTER_API_KEY: "openrouter-secret",
  OPENROUTER_MODEL: "nvidia/nemotron-3.5-super-vl:free",
  OPENROUTER_TIMEOUT_MS: "100",
  GEMINI_API_KEY: "gemini-secret",
  GEMINI_MODEL: "gemini-test",
  GEMINI_TIMEOUT_MS: "100",
  AI_MAX_RETRIES: "0",
  AI_RETRY_BASE_DELAY_MS: "1",
  AI_CIRCUIT_BREAKER_THRESHOLD: "3",
  AI_CIRCUIT_BREAKER_COOLDOWN_MS: "60000",
  MAX_OUTPUT_TOKENS: "256",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function openRouterText(text: string, status = 200): Response {
  return jsonResponse({ choices: [{ message: { content: text }, finish_reason: "stop" }] }, status);
}

function geminiText(text: string, status = 200): Response {
  return jsonResponse(
    { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] },
    status,
  );
}

function isOpenRouter(url: string): boolean {
  return url.startsWith("https://openrouter.ai/");
}

function stubFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): ReturnType<typeof vi.fn> {
  const mock = vi.fn((input: unknown, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", mock);
  return mock;
}

function aborting(init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(new DOMException("Aborted", "AbortError"));
    });
  });
}

beforeEach(() => {
  resetAICircuitBreakers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AI provider orchestration", () => {
  it("uses Nemotron through OpenRouter first and never calls Gemini", async () => {
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) return openRouterText(CLASSIFICATION);
      throw new Error("Gemini must not be called");
    });

    const result = await classifyTrackWithAI(BASE_ENV, CLASSIFY);

    expect(result.provider).toBe("nemotron");
    expect(result.fallbackUsed).toBe(false);
    expect(result.category).toBe("official");
    expect(result.musicType).toBe("official");
    expect(result.confidence).toBe(0.9);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(isOpenRouter(url)).toBe(true);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer openrouter-secret");
    expect(JSON.stringify(result)).not.toContain("openrouter-secret");
    expect(JSON.stringify(result)).not.toContain("gemini-secret");
  });

  it("falls back to Gemini on 429", async () => {
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) return new Response("rate limited", { status: 429 });
      return geminiText(CLASSIFICATION);
    });

    const result = await classifyTrackWithAI(BASE_ENV, CLASSIFY);

    expect(result.provider).toBe("gemini");
    expect(result.fallbackUsed).toBe(true);
    expect(result.category).toBe("official");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to Gemini on 503", async () => {
    stubFetch(async (url) => {
      if (isOpenRouter(url)) return new Response("unavailable", { status: 503 });
      return geminiText(CLASSIFICATION);
    });

    const result = await classifyTrackWithAI(BASE_ENV, CLASSIFY);
    expect(result.provider).toBe("gemini");
    expect(result.fallbackUsed).toBe(true);
  });

  it("falls back to Gemini on timeout", async () => {
    stubFetch((url, init) => {
      if (isOpenRouter(url)) return aborting(init);
      return Promise.resolve(geminiText(CLASSIFICATION));
    });

    const result = await classifyTrackWithAI({ ...BASE_ENV, OPENROUTER_TIMEOUT_MS: "1" }, CLASSIFY);
    expect(result.provider).toBe("gemini");
    expect(result.fallbackUsed).toBe(true);
  });

  it("reports both providers unavailable as a 503", async () => {
    stubFetch(async (url) => {
      if (isOpenRouter(url)) return new Response("down", { status: 503 });
      return new Response("down", { status: 502 });
    });

    await expect(classifyTrackWithAI(BASE_ENV, CLASSIFY)).rejects.toMatchObject({
      name: "AIProvidersUnavailableError",
      status: 503,
    });
  });

  it("does not fall back on an invalid API key (401)", async () => {
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) return new Response("unauthorized", { status: 401 });
      return geminiText(CLASSIFICATION);
    });

    await expect(classifyTrackWithAI(BASE_ENV, CLASSIFY)).rejects.toMatchObject({
      name: "AIProviderError",
      kind: "unauthorized",
      status: 502,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not fall back on an invalid request (400)", async () => {
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) return new Response("bad request", { status: 400 });
      return geminiText(CLASSIFICATION);
    });

    await expect(classifyTrackWithAI(BASE_ENV, CLASSIFY)).rejects.toMatchObject({
      name: "AIProviderError",
      kind: "invalid_request",
      status: 400,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects unexpected provider tool calls instead of executing them", async () => {
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "call-1",
                    type: "function",
                    function: { name: "delete_everything", arguments: "{}" },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        });
      }
      return geminiText(CLASSIFICATION);
    });

    await expect(classifyTrackWithAI(BASE_ENV, CLASSIFY)).rejects.toMatchObject({
      name: "AIProviderError",
      kind: "malformed_response",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a retryable provider failure before falling back", async () => {
    let openRouterCalls = 0;
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) {
        openRouterCalls += 1;
        return openRouterCalls === 1
          ? new Response("down", { status: 503 })
          : openRouterText(CLASSIFICATION);
      }
      throw new Error("Gemini must not be called");
    });

    const result = await classifyTrackWithAI({ ...BASE_ENV, AI_MAX_RETRIES: "1" }, CLASSIFY);

    expect(result.provider).toBe("nemotron");
    expect(result.fallbackUsed).toBe(false);
    expect(openRouterCalls).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("opens the circuit after repeated health failures and skips the primary", async () => {
    const env = { ...BASE_ENV, AI_CIRCUIT_BREAKER_THRESHOLD: "2" };
    let openRouterCalls = 0;
    stubFetch(async (url) => {
      if (isOpenRouter(url)) {
        openRouterCalls += 1;
        return new Response("down", { status: 503 });
      }
      return geminiText(CLASSIFICATION);
    });

    const first = await classifyTrackWithAI(env, CLASSIFY);
    const second = await classifyTrackWithAI(env, CLASSIFY);
    expect(first.provider).toBe("gemini");
    expect(second.provider).toBe("gemini");
    expect(openRouterCalls).toBe(2);

    const third = await classifyTrackWithAI(env, CLASSIFY);
    expect(third.provider).toBe("gemini");
    expect(openRouterCalls).toBe(2);

    const nemotron = getAIProviderStatuses(env).find((status) => status.provider === "nemotron");
    expect(nemotron?.circuitOpen).toBe(true);
    expect(nemotron?.consecutiveFailures).toBe(2);
  });

  it("reports no configured provider instead of guessing", async () => {
    await expect(
      classifyTrackWithAI({ AI_MAX_RETRIES: "0" }, CLASSIFY),
    ).rejects.toMatchObject({
      name: "AIProvidersUnavailableError",
      status: 503,
    });
  });

  it("uses Gemini when the OpenRouter key is absent", async () => {
    const fetchMock = stubFetch(async (url) => {
      if (isOpenRouter(url)) throw new Error("OpenRouter must not be called");
      return geminiText(CLASSIFICATION);
    });

    const result = await classifyTrackWithAI({ ...BASE_ENV, OPENROUTER_API_KEY: "" }, CLASSIFY);

    expect(result.provider).toBe("gemini");
    expect(result.fallbackUsed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to Gemini on a network failure", async () => {
    stubFetch(async (url) => {
      if (isOpenRouter(url)) throw new TypeError("fetch failed");
      return geminiText(CLASSIFICATION);
    });

    const result = await classifyTrackWithAI(BASE_ENV, CLASSIFY);
    expect(result.provider).toBe("gemini");
    expect(result.fallbackUsed).toBe(true);
  });

  it("allows a probe after the circuit cooldown expires", async () => {
    const env = {
      ...BASE_ENV,
      AI_CIRCUIT_BREAKER_THRESHOLD: "1",
      AI_CIRCUIT_BREAKER_COOLDOWN_MS: "5",
    };
    let openRouterCalls = 0;
    let openRouterHealthy = false;
    stubFetch(async (url) => {
      if (isOpenRouter(url)) {
        openRouterCalls += 1;
        return openRouterHealthy
          ? openRouterText(CLASSIFICATION)
          : new Response("down", { status: 503 });
      }
      return geminiText(CLASSIFICATION);
    });

    const first = await classifyTrackWithAI(env, CLASSIFY);
    expect(first.provider).toBe("gemini");
    expect(openRouterCalls).toBe(1);

    const second = await classifyTrackWithAI(env, CLASSIFY);
    expect(second.provider).toBe("gemini");
    expect(openRouterCalls).toBe(1);

    openRouterHealthy = true;
    await new Promise((resolve) => setTimeout(resolve, 10));

    const third = await classifyTrackWithAI(env, CLASSIFY);
    expect(third.provider).toBe("nemotron");
    expect(third.fallbackUsed).toBe(false);
    expect(openRouterCalls).toBe(2);
  });

  it("normalizes recommendation output after fallback and drops invented IDs", async () => {
    const candidate = { trackId: "known-1", title: "Song", artist: "Artist" };
    const recommendation = JSON.stringify({
      recommendations: [
        { trackId: "known-1", title: "Song", artist: "Artist", reason: "matches", confidence: 0.9 },
        { trackId: "invented", title: "Song", artist: "Artist", reason: "nope", confidence: 0.9 },
      ],
    });
    stubFetch(async (url) => {
      if (isOpenRouter(url)) return new Response("rate limited", { status: 429 });
      return geminiText(recommendation);
    });

    const result = await recommendationAssistWithAI(BASE_ENV, {
      userTracks: [candidate],
      candidates: [candidate],
      limit: 5,
    });

    expect(result.provider).toBe("gemini");
    expect(result.fallbackUsed).toBe(true);
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0]?.trackId).toBe("known-1");
  });
});
