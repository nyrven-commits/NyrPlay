import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyTrackWithGemini, GeminiProviderError, recommendationAssistWithGemini } from "../src/services/geminiService";

const env = { GEMINI_API_KEY: "secret-test-key", GEMINI_MODEL: "test-model", GEMINI_MAX_RETRIES: "0", GEMINI_TIMEOUT_MS: "100" };
const classify = { title: "Song", artist: "Artist" };

function geminiResponse(text: string, status = 200): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] }), { status });
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Gemini service", () => {
  it("accepts mocked valid classification", async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({
      category: "official", musicType: "official", trendStatus: "not_verified", confidence: 0.9, evidence: ["supplied"], uncertain: false,
    })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await classifyTrackWithGemini(env, classify);
    expect(result.musicType).toBe("official");
    expect(result.category).toBe("official");
    expect(result.confidence).toBe(0.9);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toMatchObject({ "x-goog-api-key": "secret-test-key" });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/models/test-model:generateContent");
  });

  it("marks insufficient evidence uncertain", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({ musicType: "official", confidence: 0.1, evidence: [] }))));
    const result = await classifyTrackWithGemini(env, classify);
    expect(result.uncertain).toBe(true);
    expect(result.musicType).toBe("uncertain");
  });

  it("rejects invalid API key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 401 })));
    await expect(classifyTrackWithGemini(env, classify)).rejects.toMatchObject({ name: "GeminiProviderError" });
  });

  it("handles provider rate limit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 429 })));
    await expect(classifyTrackWithGemini(env, classify)).rejects.toMatchObject({ status: 503 });
  });

  it("handles provider unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 503 })));
    await expect(classifyTrackWithGemini(env, classify)).rejects.toMatchObject({ status: 502 });
  });

  it("handles malformed Gemini output", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiResponse("not json")));
    await expect(classifyTrackWithGemini(env, classify)).rejects.toBeInstanceOf(GeminiProviderError);
  });

  it("handles provider timeout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    })));
    await expect(classifyTrackWithGemini({ ...env, GEMINI_TIMEOUT_MS: "1" }, classify)).rejects.toMatchObject({ status: 504 });
  });

  it("never returns API key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({ category: "other", musicType: "other", confidence: 0.8 }))));
    const result = await classifyTrackWithGemini(env, classify);
    expect(JSON.stringify(result)).not.toContain("secret-test-key");
  });

  it("drops unknown track IDs", async () => {
    const candidate = { trackId: "known-1", title: "Song", artist: "Artist" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({
      recommendations: [{ trackId: "invented", title: "Song", artist: "Artist", reason: "x", confidence: 0.9 }],
    }))));
    const result = await recommendationAssistWithGemini(env, { userTracks: [candidate], candidates: [candidate], limit: 1 });
    expect(result.recommendations).toEqual([]);
  });

  it("keeps only known track IDs", async () => {
    const candidate = { trackId: "known-1", title: "Song", artist: "Artist" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiResponse(JSON.stringify({
      recommendations: [{ trackId: "known-1", title: "Song", artist: "Artist", reason: "matches", confidence: 0.9 }],
    }))));
    const result = await recommendationAssistWithGemini(env, { userTracks: [candidate], candidates: [candidate], limit: 1 });
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0]?.trackId).toBe("known-1");
  });
});
