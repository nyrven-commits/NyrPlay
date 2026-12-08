import { requireFirebaseAuth, AuthenticationError } from "./middleware/firebaseAuth";
import { checkRateLimit } from "./services/rateLimiter";
import { classifyTrackWithAI, recommendationAssistWithAI } from "./services/aiService";
import { uploadAvatarWithImageKit, ImageKitServiceError } from "./services/imagekitService";
import { AIProvidersUnavailableError } from "./services/fallbackController";
import { AIProviderError } from "./providers/types";
import {
  InvalidRequest,
  PayloadTooLarge,
  readJsonBody,
  validateAvatarUploadRequest,
  validateClassifyRequest,
  validateRecommendationAssistRequest,
} from "./validators/requestValidator";
import type { WorkerEnv } from "./types";

const DEFAULT_ORIGINS = [
  "http://localhost:1420",
  "http://127.0.0.1:1420",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "null",
];

function origins(env: WorkerEnv): Set<string> {
  const configured = (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  return new Set(configured.length ? configured : DEFAULT_ORIGINS);
}

function cors(request: Request, env: WorkerEnv): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {};
  // No Origin is allowed for Tauri/native desktop. CORS is not authentication.
  if (origin && origins(env).has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  if (origin) headers.Vary = "Origin";
  return headers;
}

function json(body: unknown, status: number, request: Request, env: WorkerEnv, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...cors(request, env),
      ...extra,
    },
  });
}

function maxRequestBytes(env: WorkerEnv, endpoint: string): number {
  if (endpoint === "/v1/profile/avatar") {
    const parsedAvatar = Number.parseInt(env.MAX_AVATAR_REQUEST_BYTES ?? "", 10);
    return Number.isFinite(parsedAvatar) && parsedAvatar > 0 ? parsedAvatar : 8_388_608;
  }
  const parsed = Number.parseInt(env.MAX_REQUEST_BYTES ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 32_768;
}

function requestId(): string { return crypto.randomUUID(); }

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const id = requestId();
    const started = Date.now();
    const url = new URL(request.url);
    const endpoint = url.pathname;
    let status = 500;
    let provider: string | undefined;
    let fallbackUsed: boolean | undefined;

    try {
      if (request.method === "OPTIONS") {
        status = 204;
        return new Response(null, {
          status,
          headers: {
            ...cors(request, env),
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Max-Age": "86400",
          },
        });
      }

      if (request.method !== "POST") {
        status = 405;
        return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is allowed", requestId: id } }, status, request, env, { Allow: "POST, OPTIONS" });
      }

      const user = await requireFirebaseAuth(request, env);
      const rate = await checkRateLimit(user.uid, env);
      if (!rate.allowed) {
        status = 429;
        return json({ ok: false, error: { code: "RATE_LIMITED", message: "Rate limit or daily quota exceeded", requestId: id } }, status, request, env, { "Retry-After": String(rate.retryAfter) });
      }

      const body = await readJsonBody(request, maxRequestBytes(env, endpoint));

      if (endpoint === "/v1/profile/avatar") {
        const validated = validateAvatarUploadRequest(body);
        const result = await uploadAvatarWithImageKit(env, user.uid, validated);
        provider = "imagekit";
        status = 200;
        return json({ ok: true, ...result, requestId: id }, status, request, env);
      }

      if (endpoint === "/v1/ai/classify") {
        const validated = validateClassifyRequest(body);
        const result = await classifyTrackWithAI(env, validated);
        provider = result.provider;
        fallbackUsed = result.fallbackUsed;
        status = 200;
        return json({ ok: true, ...result, requestId: id }, status, request, env);
      }

      if (endpoint === "/v1/ai/recommendation-assist") {
        const validated = validateRecommendationAssistRequest(body);
        const result = await recommendationAssistWithAI(env, validated);
        provider = result.provider;
        fallbackUsed = result.fallbackUsed;
        status = 200;
        return json({ ok: true, ...result, requestId: id }, status, request, env);
      }

      status = 404;
      return json({ ok: false, error: { code: "NOT_FOUND", message: "Not found", requestId: id } }, status, request, env);
    } catch (error) {
      if (error instanceof AuthenticationError) status = 401;
      else if (error instanceof PayloadTooLarge) status = 413;
      else if (error instanceof InvalidRequest) status = 400;
      else if (error instanceof ImageKitServiceError) status = error.status;
      else if (error instanceof AIProvidersUnavailableError) status = error.status;
      else if (error instanceof AIProviderError) status = error.status;
      else status = 500;
      const code =
        error instanceof AuthenticationError ? "UNAUTHENTICATED" :
        error instanceof PayloadTooLarge ? "PAYLOAD_TOO_LARGE" :
        error instanceof InvalidRequest ? "INVALID_REQUEST" :
        error instanceof ImageKitServiceError ? error.code :
        error instanceof AIProvidersUnavailableError ? "AI_PROVIDERS_UNAVAILABLE" :
        error instanceof AIProviderError ? "AI_PROVIDER_ERROR" :
        "INTERNAL_ERROR";
      const message =
        error instanceof AuthenticationError ? error.message :
        error instanceof PayloadTooLarge ? "Request payload too large" :
        error instanceof InvalidRequest ? error.message :
        error instanceof ImageKitServiceError ? error.message :
        error instanceof AIProvidersUnavailableError ? error.message :
        error instanceof AIProviderError ? error.message :
        "Internal error";
      return json({ ok: false, error: { code, message, requestId: id } }, status, request, env);
    } finally {
      // No tokens, keys, full confidential payloads, or sensitive user data.
      console.log(JSON.stringify({ requestId: id, endpoint, method: request.method, status, provider, fallbackUsed, durationMs: Date.now() - started }));
    }
  },
};
