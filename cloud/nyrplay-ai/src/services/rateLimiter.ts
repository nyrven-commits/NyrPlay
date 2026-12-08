import type { WorkerEnv } from "../types";

export interface RateLimitDecision {
  allowed: boolean;
  retryAfter: number;
  remaining?: number;
}

interface Counter { count: number; resetAt: number; }

const memory = new Map<string, Counter>();

function intValue(value: string | undefined, fallback: number, min = 1): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

async function kvCounter(kv: WorkerEnv["RATE_LIMIT_KV"], key: string, windowSeconds: number): Promise<Counter> {
  const raw = await kv!.get(key);
  let current: Counter | null = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Counter;
      if (typeof parsed.count === "number" && typeof parsed.resetAt === "number") current = parsed;
    } catch { current = null; }
  }
  const now = Date.now();
  if (!current || current.resetAt <= now) current = { count: 0, resetAt: now + windowSeconds * 1000 };
  current.count += 1;
  await kv!.put(key, JSON.stringify(current), { expirationTtl: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) });
  return current;
}

function memoryCounter(key: string, windowSeconds: number): Counter {
  const now = Date.now();
  const current = memory.get(key);
  if (!current || current.resetAt <= now) {
    const next = { count: 1, resetAt: now + windowSeconds * 1000 };
    memory.set(key, next);
    return next;
  }
  current.count += 1;
  return current;
}

export async function checkRateLimit(userId: string, env: WorkerEnv): Promise<RateLimitDecision> {
  const max = intValue(env.RATE_LIMIT_MAX, 30);
  const windowSeconds = intValue(env.RATE_LIMIT_WINDOW_SECONDS, 60);
  const dailyQuota = intValue(env.DAILY_QUOTA, 200);
  const userKey = `nyrplay-ai:${userId}`;

  if (env.RATE_LIMITER) {
    const limited = await env.RATE_LIMITER.limit({ key: userKey });
    if (!limited.success) return { allowed: false, retryAfter: windowSeconds };
  }

  const kv = env.RATE_LIMIT_KV;
  let minute: Counter;
  let daily: Counter;

  if (kv) {
    const minuteKey = `${userKey}:minute:${Math.floor(Date.now() / (windowSeconds * 1000))}`;
    const dailyKeyName = `${userKey}:day:${dayKey()}`;
    minute = await kvCounter(kv, minuteKey, windowSeconds);
    daily = await kvCounter(kv, dailyKeyName, 86_400);
  } else {
    minute = memoryCounter(`${userKey}:minute`, windowSeconds);
    daily = memoryCounter(`${userKey}:day`, 86_400);
  }

  if (minute.count > max) return { allowed: false, retryAfter: Math.max(1, Math.ceil((minute.resetAt - Date.now()) / 1000)), remaining: 0 };
  if (daily.count > dailyQuota) return { allowed: false, retryAfter: Math.max(1, Math.ceil((daily.resetAt - Date.now()) / 1000)), remaining: 0 };
  return { allowed: true, retryAfter: 0, remaining: Math.max(0, max - minute.count) };
}
