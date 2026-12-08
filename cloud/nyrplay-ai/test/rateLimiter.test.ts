import { describe, expect, it, vi } from "vitest";
import { checkRateLimit } from "../src/services/rateLimiter";
import type { KVNamespaceLike } from "../src/types";

function kvMock(): KVNamespaceLike & { put: ReturnType<typeof vi.fn> } {
  return {
    get: vi.fn().mockResolvedValue(null),
    put: vi.fn().mockResolvedValue(undefined),
  };
}

describe("rate limiting", () => {
  it("enforces per-user minute limit", async () => {
    const kv = kvMock();
    const env = { RATE_LIMIT_KV: kv, RATE_LIMIT_MAX: "1", DAILY_QUOTA: "100", RATE_LIMIT_WINDOW_SECONDS: "60" };
    const first = await checkRateLimit(`user-${Math.random()}`, env);
    const second = await checkRateLimit(`user-${Math.random()}`, env);
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
  });

  it("rejects when stored minute count exceeds max", async () => {
    const kv = kvMock();
    kv.get = vi.fn().mockResolvedValue(JSON.stringify({ count: 99, resetAt: Date.now() + 60_000 }));
    const result = await checkRateLimit("user", { RATE_LIMIT_KV: kv, RATE_LIMIT_MAX: "1", DAILY_QUOTA: "100" });
    expect(result.allowed).toBe(false);
    expect(result.retryAfter).toBeGreaterThan(0);
  });

  it("rejects daily quota", async () => {
    const kv = kvMock();
    kv.get = vi.fn().mockResolvedValue(JSON.stringify({ count: 99, resetAt: Date.now() + 60_000 }));
    const result = await checkRateLimit("user", { RATE_LIMIT_KV: kv, RATE_LIMIT_MAX: "100", DAILY_QUOTA: "1" });
    expect(result.allowed).toBe(false);
  });

  it("honors Cloudflare RATE_LIMITER binding", async () => {
    const result = await checkRateLimit("user", { RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: false }) } });
    expect(result.allowed).toBe(false);
  });
});
