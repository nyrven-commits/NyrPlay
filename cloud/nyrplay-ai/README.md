# NyrPlay AI — Cloudflare Worker

Secure Cloudflare Workers TypeScript gateway for NyrPlay AI. Provider order:

1. **OpenRouter / NVIDIA Nemotron** — `nvidia/nemotron-3.5-super-vl:free` (primary)
2. **Gemini** — fallback only

Desktop never receives `OPENROUTER_API_KEY` or `GEMINI_API_KEY`. The local NyrPlay session token is **not** a Firebase ID token. SQLite + Python + Rust + Tauri + local recommendations stay intact.

## Endpoints

- `POST /v1/ai/classify` → `{ ok, category, musicType, trendStatus, confidence, evidence, uncertain, provider, fallbackUsed, requestId }`
- `POST /v1/ai/recommendation-assist` → `{ ok, recommendations, provider, fallbackUsed, requestId }`; only known `trackId`s; no invented IDs.
- `OPTIONS`; no `interpret-search`; no arbitrary prompt proxy.

`provider` and `fallbackUsed` are additive metadata. Existing desktop clients keep reading `category` / `recommendations` unchanged.

`Authorization: Bearer FIREBASE_ID_TOKEN`. Firebase ID token required. `401` otherwise.

## Provider orchestration

- **Nemotron first**, Gemini only when the primary fails with a fallback-eligible error.
- **Fallback eligible:** HTTP `429`, `408`/`504`, `5xx`, timeout, and network failure.
- **No fallback:** `400`/`404`/`422`, `401`, `403`, malformed responses, and unexpected tool calls.
- **Bounded retry:** `AI_MAX_RETRIES` per provider (hard cap 5), exponential delay with a 2 s cap.
- **Circuit breaker:** per Worker isolate, `AI_CIRCUIT_BREAKER_THRESHOLD` consecutive health failures opens the circuit for `AI_CIRCUIT_BREAKER_COOLDOWN_MS`. This is **not** globally coordinated across isolates.
- **Tool calls:** never requested. Any provider tool call is rejected instead of executed.
- **All providers unavailable:** `503` with code `AI_PROVIDERS_UNAVAILABLE`.

## Firebase authentication / local accounts

SQLite + PBKDF2 + Google Apps Script OTP remain authoritative. Firebase Auth is a best-effort cloud identity layer.

- New local registration: after OTP, the client automatically creates the Firebase identity with the same email/password.
- Existing local account: after PBKDF2 + OTP, the client automatically attempts Firebase registration/migration.
- Existing Firebase identity: `auth/email-already-in-use` returns `sign_in_required`; the client shows an integrated Firebase password step. It never auto-links by matching email.
- Firebase failure: the local account and local session stay valid. No local account is deleted or replaced. The next sign-in retries automatically.
- No Firebase Admin SDK on desktop; no Firebase ID token in `nyrplay_session_token`.

## Prereqs

Node.js + npm; Cloudflare account; Wrangler; OpenRouter key; optional Gemini fallback key. `cd cloud/nyrplay-ai && npm install`.

## Local development

```bash
npm install
npx wrangler login
cp .dev.vars.example .dev.vars   # local only, placeholders; do NOT commit
npx wrangler dev
```

`.dev.vars` secrets:

```text
OPENROUTER_API_KEY="..."
GEMINI_API_KEY="..."
```

Non-secret `wrangler.jsonc` vars: `FIREBASE_PROJECT_ID`, `OPENROUTER_MODEL`, `OPENROUTER_TIMEOUT_MS`, `GEMINI_MODEL`, `ALLOWED_ORIGINS`, `RATE_LIMIT_*`, `DAILY_QUOTA`, `MAX_REQUEST_BYTES`, `AI_MAX_RETRIES`, `AI_RETRY_BASE_DELAY_MS`, `AI_CIRCUIT_BREAKER_THRESHOLD`, `AI_CIRCUIT_BREAKER_COOLDOWN_MS`, `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_RETRIES`, `MAX_OUTPUT_TOKENS`.

Example (real Firebase ID token, no logs):

```bash
curl -X POST http://127.0.0.1:8787/v1/ai/classify \
  -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Song","artist":"Artist","album":"Album","durationSec":180}'
```

## Worker secrets / production

```bash
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler deploy
npx wrangler deploy --dry-run
npm test
npx tsc --noEmit
```

Keys only in Cloudflare Worker Secrets. Never `.dev.vars` committed, `VITE_*`, frontend, Rust/Python, Tauri resources, EXE/MSI/DMG, GitHub, or logs. `FIREBASE_PROJECT_ID`, `OPENROUTER_MODEL`, `GEMINI_MODEL` are non-secret. No Firebase Hosting/Functions. **No deploy claimed.**

## NyrPlay desktop integration

`NYRPLAY_AI_WORKER_URL=https://...workers.dev`. `src-tauri/src/ai_services.rs` sends Worker `Authorization: Bearer <Firebase ID token>`; no provider key; no direct `generativelanguage.googleapis.com` or `openrouter.ai`. `src/lib/desktop.ts` `classifyTrack`/`getAIRecommendations` use `getFirebaseIdToken(true)`. `NYRPLAY_AI_WORKER_URL` is public.

Worker unavailable → error/null; local `TrackFilter`, `RecommendationEngine`, `getCBFRecommendations`, SQLite playback remain. No silent exposed-key fallback. No `NYRPLAY_AI_WORKER_URL` → `NYRPLAY_AI_WORKER_URL not configured`; no Firebase token → null/401.

**Known app gap:** `classifyTrackCategory` exists but `classify_track` is not called by every page; `filterOfficialTracks` is not applied globally. `TrackFilter` + local engine remain source of truth. Firestore cloud sync stays disabled by deny-all rules.

## Security / rate limits

`jose` `createRemoteJWKSet`, `jwtVerify`, `RS256`, `https://securetoken.google.com/{FIREBASE_PROJECT_ID}`, `aud=FIREBASE_PROJECT_ID`, `sub`, `exp`, `iat`, `nbf`, `maxTokenAge`, `clockTolerance`; remote Firebase JWKS; no body UID; no insecure dev bypass. `401`. `CORS` only `ALLOWED_ORIGINS`; no-origin allowed for Tauri; CORS is not auth. `POST`. `413`, `429`, controlled `500`. No tokens/keys/sensitive payload logs; request logs include only request ID, endpoint, method, status, provider, fallback flag, and duration.

Payload `MAX_REQUEST_BYTES`. Fields length/types. Controlled prompts; no arbitrary prompt. No invented IDs. No official release without evidence; `uncertain`. Provider timeout, bounded retry, circuit breaker, schema validation. Per-user `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SECONDS`, `DAILY_QUOTA`. `RATE_LIMITER` Cloudflare Rate Limiting binding optional. `RATE_LIMIT_KV` optional. In-memory limiter is **dev-only, not distributed production**. Production requires `RATE_LIMITER` or `RATE_LIMIT_KV`; KV is not perfectly atomic. No paid service silently enabled.

## `Code.gs`

`scripts/google-otp/Code.gs`: Google Apps Script OTP, `OTP_SECRET`, `OTP_TTL_MS`, `OTP_COOLDOWN_MS`, `MAX_OTP_ATTEMPTS`, `MailApp`. Subject: `Kode Verifikasi OTP NyrPlay`. The email uses a table layout, inline CSS, dynamic recipient name, real six-digit code, expiration derived from `OTP_TTL_MS`, and version from `NYRPLAY_APP_VERSION` with `0.1.0` fallback. It does not issue Firebase tokens or create NyrPlay sessions.

## `firestore.rules`

Deny-all `if false`; not loosened. Firebase Auth is integrated client-side, but Firestore sync remains disabled until rules are scoped to `request.auth.uid` and verified. `npx firebase-tools deploy --only firestore:rules` is manual and not run.

## Automated tests (actual)

`npm test`: **44 passed** (`aiService` 15, `firebaseAuth` 8, `geminiService` 10, `requestValidator` 7, `rateLimiter` 4). Mocked providers/JWKS. No real OpenRouter/Gemini quota or Firebase runtime claimed. `npx tsc --noEmit` and `wrangler deploy --dry-run` pass locally. **Deployed successfully: NOT CLAIMED.**

**Remaining manual work:** real OpenRouter/Gemini verification with rotated Worker secrets; Firebase test-account E2E; production rate-limit store; `NYRPLAY_AI_WORKER_URL`; Firestore rules review; no live Firebase/provider/macOS/Windows packaged-app claim. ImageKit untouched.
