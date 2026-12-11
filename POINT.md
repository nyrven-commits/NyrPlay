# NyrPlay — Technical Handoff & Project Progress Specification (`POINT.md`)

> **Purpose of this document:** Self-contained engineering state snapshot so any developer or AI coding agent can immediately understand NyrPlay's architecture, conventions, implemented features, security boundaries, solved bugs/invariants, and remaining tasks toward v1.0 without re-auditing the entire repository.

---

## 1. Executive Snapshot

| Property | Current Value |
| :--- | :--- |
| **Product / Bundle ID** | `NyrPlay` / `com.nyrven.nyrplay` (`v0.1.0` working version, branded `V1.0` in UI) |
| **Developer / Admin Account** | Nyrven (`nyrven.project@gmail.com` — hardcoded Admin identity for `ADMIN` badge & Firestore `isAdmin()`) |
| **Git Remote & Branch** | `origin` → `https://github.com/nyrven-commits/NyrPlay.git` (`main`) |
| **Primary OS Target** | Windows (PowerShell 5.1 dev shell; NSIS/MSI desktop target); secondary macOS `.dmg` support in config |
| **Default UI Language** | Bahasa Indonesia (`'id'`), switchable across 10 languages |
| **Local Search** | Fuse.js 7.5.0 in-browser fuzzy index (3,000-track cap); bridge remains remote discovery |
| **Content Moderation** | Custom badwords engine (ID/EN, 7 categories) for display name, username, password, and Global Chat |
| **Release Artifacts** | NSIS `.exe` + MSI built 2026-12-11 (unsigned); installers are gitignored |
| **Release Notes** | [`CHANGELOG.md`](CHANGELOG.md) |
| **Verified Baseline (latest checks)** | `npx tsc --noEmit` (0 errors) · `npx vitest run` (**20 files / 155 tests passed**) · `npm run build:web` (**515 modules built**) |

---

## 2. Four-Layer Architecture & Exact Entrypoints

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. FRONTEND (React 19 + TypeScript + Tailwind v4 + Motion + Web Audio)  │
│    src/main.tsx -> RendererErrorBoundary -> App -> NyrPlayContext       │
│    Local search: src/lib/fuzzySearch.ts -> src/lib/searchService.ts     │
└───────────────────────────────┬─────────────────────────────────────────┘
          │ Tauri IPC (`invoke`)│ Loopback HTTP (127.0.0.1:8797 + X-NyrPlay-Bridge-Secret)
          ▼                     ▼
┌─────────────────────────────────┐  ┌────────────────────────────────────┐
│ 2. NATIVE SHELL (Tauri 2 Rust)  │  │ 3. PYTHON BRIDGE (nyrplay_bridge)  │
│    src-tauri/src/lib.rs         │  │    backend/nyrplay_bridge/main.py  │
│    src-tauri/src/ai_services.rs │  │    SQLite WAL: nyrplay.db          │
└─────────────────┬───────────────┘  └──────────────────┬─────────────────┘
                  │                                     │ HTTPS + Firebase ID Token
                  ▼                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ 4. CLOUD LAYER                                                          │
│    • Firebase Auth + Cloud Firestore (`firestore.rules`)                │
│    • Firebase Realtime Database (`database.rules.json`)                 │
│    • Cloudflare Worker `cloud/nyrplay-ai` (OpenRouter / Gemini / IK)    │
│    • Google Apps Script Webhook (6-digit Email OTP)                     │
└─────────────────────────────────────────────────────────────────────────┘
```

### Layer 2 — Rust (`src-tauri/src/lib.rs`)
Spawns/manages `nyrplay-bridge` sidecar (`NYRPLAY_DATA_DIR`, random per-launch `NYRPLAY_BRIDGE_SECRET`), loads `.env.local`/`.env`, tracks setup completion marker, and exposes Tauri commands:
- Window/App lifecycle: `finish_setup`, `open_main`, `minimize_window`, `toggle_fullscreen`, `close_window`, `restart_app`, `return_to_setup`, `open_auth_window`, `close_auth_window`, `open_external`
- Diagnostics: `renderer_log` (frontend boot/error/unhandled-rejection messages appended to `shell.log`)
- Bridge readiness/config: `backend_ready`, `get_bridge_secret`, `get_bridge_config`
- AI & media helpers (via `ai_services.rs`): `classify_track`, `get_ai_recommendations`, `upload_profile_photo`, `delete_profile_photo`, `check_username_availability`, `claim_username`, `release_username`

### Layer 3 — Python Bridge (`backend/nyrplay_bridge/`, port `8797`)
Uses **SQLite WAL** (`%APPDATA%\com.nyrven.nyrplay\nyrplay.db`) managed by `db.py` (one-time safe migration from legacy `library.db` via SQLite backup API). Key modules: `main.py`, `config.py`, `db.py`, `auth_service.py`, `firebase_token.py`, `otp_service.py`, `profile_service.py`, `ytmusic_service.py`, `track_filter.py`, `intelligence.py`, `ai_recommender.py`, `imagekit_service.py`, `karaoke_service.py`.

HTTP API endpoints served by `main.py`:
- **GET:** `/api/health`, `/api/stream/<id>`, `/api/karaoke/stream/<id>`, `/api/setup/status`, `/api/profile/me`, `/api/tracks`, `/api/search/suggest`, `/api/search`, `/api/discover`, `/api/artist/...`, `/api/album/...`, `/api/lyrics/...`, `/api/recommendations`, `/api/insights`, `/api/karaoke/model/status`, `/api/karaoke/library`, `/api/karaoke/status/<job>`, `/api/update/check`
- **POST:** `/api/setup/check`, `/api/setup/register`, `/api/setup/login`, `/api/setup/logout`, `/api/setup/complete`, `/api/auth/otp/verify-register`, `/api/auth/otp/verify-login`, `/api/profile/sync`, `/api/profile/update`, `/api/profile/link-legacy`, `/api/profile/avatar`, `/api/harvest`, `/api/shuffle/seed`, `/api/karaoke/model/download`, `/api/karaoke/cancel`, `/api/karaoke/prepare/<id>`, `/api/import-playlist`, `/api/tracks/played`, `/api/taste/sync`, `/api/feedback`, `/api/update/dismiss`
- **DELETE:** `/api/karaoke/model`, `/api/karaoke/stem/<id>`, `/api/tracks/<id>`

Offline audio policy: `POST /api/tracks/played` increments the per-account play count and warms the offline cache once the track has been played at least **3 times**; `/api/stream/<id>` follows the same threshold instead of caching every streamed track.

### Layer 4 — Cloudflare Worker (`cloud/nyrplay-ai/src/index.ts`)
Accepts `POST` with Firebase ID token (`requireFirebaseAuth`) + rate/daily quota check (`checkRateLimit`):
- `/v1/ai/classify` — Track metadata/scene/mood classification (OpenRouter Nemotron primary → Gemini fallback)
- `/v1/ai/recommendation-assist` — AI playlist/recommendation expansion
- `/v1/profile/avatar` — Validated ImageKit avatar upload proxy

---

## 3. Complete Frontend Codebase Map (`src/`)

- **State Orchestrator:** `src/context/NyrPlayContext.tsx` (single React Context holding auth, library, playback, dual-deck DSP, playlists, favorites sync, listening timers, cloud settings hydration/change-only saves, offline-track IDs, RTDB chat state, cooldowns, modals, alerts, toasts, language, theme).
- **Audio Engine:**
  - `src/audio/synthAudioEngine.ts` — Dual-deck Web Audio + `HTMLAudioElement` engine (crossfades, bar-synced DJ transitions, 10-band EQ, speed/pitch, reverb, silence trimming, karaoke stem ducking/isolation).
  - `public/karaoke-worklet.js` — AudioWorklet processor for real-time vocal suppression.
- **Local Search:**
  - `src/lib/fuzzySearch.ts` — Fuse.js 7.5.0 catalog capped at 3,000 tracks, lazy rebuild, dedupe by `id`/`videoId`, category filter, and weighted `title`/`artist`/`album` keys.
  - `src/lib/searchService.ts` — `searchMusic()` merges fuzzy hits in front of bridge results, prefers the richer bridge record for duplicates, and falls back to local fuzzy results when the bridge is offline.
- **Moderation:**
  - `src/lib/badwords/engine.ts` — TypeScript badwords matcher (normalization, leet, collapse, weighted Levenshtein, consonant similarity, whitelist, per-word cache).
  - `src/lib/badwords/index.ts` + `generatedDictionary.ts` — 7 categories (ID/EN), identity inspection for display name/username/password, and two-way Global Chat censorship. Chat excludes the `reserved` category so admin/support terms remain usable.
- **Pages (`src/pages/`):**
  - `BootScreen` in `App.tsx` + `SetupFlow.tsx` + `AuthView.tsx` + `UpdateGate.tsx` — Onboarding, Firebase+OTP login/register, offline mode, auto-updater UI.
  - `HomePage.tsx` — Top-3 dynamic most-played hero banner (with viral curated fallback), quick playlists, recent & recommended sections.
  - `SearchPage.tsx` — Explore hits (Indonesia & Western Pop), multi-tab search (`All`/`Songs`/`Artists`/`Albums`/`Playlists`), dropdown sync, `TrackDropdown`, and merged Fuse.js + bridge results through `searchMusic()`.
  - `CollectionPage.tsx` — User library tracks, deletion, filters.
  - `PlaylistsPage.tsx` — Playlist grid, **Acak Urutan** shuffle button, animated reorder rows, drag-and-drop, DJ Mix transition editor triggers, delete playlist, import modal trigger.
  - `ArtistPage.tsx` — Artist hero, top tracks, albums, bio.
  - `LyricsPage.tsx` — Full-screen synced lyrics stage with 60fps word gradient sweep, smooth line scaling/focus, offset/alignment/font controls, live rAF audio position, and Up Next drawer.
  - `CommunityPage.tsx` — Fixed-left multi-channel RTDB Global Chat (120s per-UID cooldown) + scrollable right FAQ & Bug Report.
  - `ProfilePage.tsx` — Tier badge + modal guide, active listening duration + weekly streak dots, animated `7D`/`30D`/`1Y` listening curve + vertical pillars, animated genre bars, Edit Profile with strict cooldown rules, badwords validation, and immutable email, Password change (Switch Account intentionally removed).
  - `SettingsPage.tsx` — Gesture-draggable `TickStepper` controls, Appearance, Background, Robot Eyes Animation toggle, Audio/EQ/FX, Lyrics, Playback, Library, Integrations (Spotify/YTM URL import), 10 Languages, `AboutDeveloperSection`, and `SupportMeSection`.
- **Key Components (`src/components/`):**
  - `Sidebar.tsx`, `FixedPageHeader.tsx`, `WindowHeaderControls.tsx`, `FloatingPlayer.tsx` (`WaveformSeekbar`)
  - `RendererErrorBoundary.tsx` — Catches renderer crashes, shows the recovery screen, and forwards the stack to `renderer_log`/`shell.log`
  - `LyricsCollabStage.tsx`, `LyricsAuroraCanvas.tsx`, `RobotEyesIcon.tsx`
  - `PlaylistCoverArtwork.tsx` (`LikedSongsVectorCover`, `PlaylistCoverSkeleton`), `TierBadge.tsx`
  - `SpotifySearchBar.tsx`, `GlobalSearchPopup.tsx`, `Overlays.tsx`, `MixTransitionModal.tsx`, `SupportMeSection.tsx`, `AboutDeveloperSection.tsx`, `CustomColorPicker.tsx`, `DateTimePickers.tsx`, `GlassSelect.tsx`, `GlassCheckbox.tsx`, `Shimmer.tsx` (`LiquidImage`)
- **Utilities (`src/utils/`):**
  - `smartShuffle.ts` — Scene-aware + artist-spaced + taste-weighted shuffle
  - `playlistShuffle.ts` — Fisher-Yates `shuffleTrackIds` guaranteeing visible change for `>= 2` items
  - `likedPlaylist.ts` — Auto-creates/syncs/deletes `pl-liked-songs` (`nyrplay:liked-songs`)
  - `listeningTiers.ts` — `Bronze`..`GOD` progression + `ADMIN_EMAIL` check + `sanitizeListeningTier`
  - `profileCooldowns.ts` — `120s` chat, `7d` avatar, `14d` name, `30d` username cooldown math + `sanitizeSafeText` + `sanitizeHttpsUrl`
  - `robotEyesPhysics.ts` — Continuous vertical-capsule eye blink/sleep/surprise/vibe physics
  - `mixEngine.ts` — Camelot key detection + transition preset math
  - `accentBootstrap.ts`, `color.ts`, `recommendationEngine.ts`
- **i18n (`src/i18n/translations.ts`):** 10 languages (`id` default, `en`, `ja`, `ko`, `zh`, `es`, `fr`, `de`, `ar`, `pt`).

---

## 4. Security Rules & Cooldown Contracts (Server + Client Enforced)

1. **Firebase Realtime Database (`database.rules.json`):**
   - Global default `.read: false`, `.write: false`.
   - `chat_cooldowns/$uid`: readable/writable only by `auth.uid === $uid`; write requires `newData.val() === now && (!data.exists() || now - data.val() >= 120000)` → strictly **120 seconds per individual account** (User B is never blocked by User A's cooldown).
   - `global_chats/$channel/$messageId` (`general`, `synthwave-room`, `audio-gear`): creates MUST atomically update `chat_cooldowns/$uid === now` in the same multi-path `update(ref(db), ...)`; `email` field is strictly forbidden (`$other: false`); `text`/`author` reject `<`, `>`, `javascript:`, `data:text/html`; `avatar` requires `""` or `^https://...`; `tier` is whitelisted (`ADMIN` only if `auth.token.email === 'nyrven.project@gmail.com'`).
2. **Cloud Firestore (`firestore.rules`):**
   - `profiles/{uid}` (owner read/write):
     - `email`: **permanently immutable** once non-empty.
     - `avatar` (`avatarUpdatedAt`): max 1 change per **7 days** (`duration.value(7, 'd')`); non-empty value must be `https://`.
     - `name` (`nameUpdatedAt`): max 1 change per **14 days**.
     - `username` (`usernameUpdatedAt`): max 1 change per **30 days**.
     - Safe string checks (`!matches('.*[<>].*')` etc.) on `name`, `username`, `bio`, `vibe`, and tier whitelist.
   - `user_data/{uid}`: `taste_profile.totalListeningSec` clamped `0..50_000_000` on both create and update; `dailyListeningSec` and `trackPlayCounts` must be maps when present; account `settings` must be a map. Long-term listening totals are no longer artificially capped at `+86400s` per update.
   - `tracks/{trackId}`: signed-in `create` allowed with safe string & `https://` cover validation; **`update` restricted to `isAdmin()`**; `delete: false`.
   - `usernames/{handle}`: handle regex `^[a-z0-9._-]{2,32}$`, owner-bound UID, safe string validation.
3. **Badwords Moderation (client-enforced + server-safe fields):**
   - `src/lib/badwords/` normalizes leet/collapsed text and matches 7 categories with a whitelist.
   - Identity inspection runs on display name, username, and password in register/setup/profile flows; Global Chat censors both incoming and outgoing messages.
   - Firestore/RTDB rules still reject `< >`, `javascript:`, and `data:text/html` payloads, so badwords is a UX layer rather than a replacement for server validation.
4. **Secrets Hygiene:**
   - `.env`, `.env.*`, `.env.example`, `cloud/nyrplay-ai/wrangler.jsonc`, `scripts/google-otp/Code.gs`, `.dev.vars*`, `.wrangler/`, `*.sqlite*`, `*.db*`, `src-tauri/resources/backend/*`, `node_modules/`, `.venv/`, `dist/`, `src-tauri/target/` are all ignored in `.gitignore` and `cloud/nyrplay-ai/.gitignore`.

---

## 5. Critical Engineering Invariants & Solved Pitfalls (DO NOT REGRESS)

> **Warning to future AI agents & contributors — read before editing these areas:**

1. **CSS `fixed` Containing-Block Bug (`App.tsx`, `CommunityPage.tsx`, `SupportMeSection.tsx`):**
   - NEVER add `transform`, `y`, `scale`, or `will-change-transform` to `<motion.div key={standardView}>` in `src/App.tsx`. Doing so creates a CSS containing block that shifts `FixedPageHeader` on every page and `lg:fixed` Global Chat to the right, causing overlap! Keep `App.tsx` page transitions as `opacity`-only.
   - `SupportMeSection.tsx` QR lightbox modal MUST remain rendered inside `createPortal(..., document.body)` because `SettingsPage.tsx` uses a `y` transition on tab panels.
   - Do not add `overflow-hidden` to `<main>` or scroll ancestors of `SettingsPage.tsx` Column 1 (`md:sticky`).
2. **Startup Play & Audio Sync (`NyrPlayContext.tsx` & `synthAudioEngine.ts`):**
   - `DEFAULT_PLAYBACK.startupBehavior` is `'paused'` (and unsaved/non-explicit legacy configs coerce to `'paused'`). Because `audioEngine` does NOT call `setTrack` at boot when paused, `togglePlayPause` MUST check `audioEngine.getCurrentTrackId() !== currentTrackRef.current.id` and invoke `audioEngine.setTrack(..., true)` on first Play!
3. **Crossfade & DJ Mix Visual Desync (`synthAudioEngine.ts` & `NyrPlayContext.tsx`):**
   - In `ensureDeckElement` `timeupdate`, ignore events while `deck.switching` or `this.isTransitioning && element.ended` so the dying outgoing deck never pulls progress back to the previous track's end.
   - During `startTransition`, if `outDeck.element?.ended` becomes true before `t >= 1`, complete the transition immediately and emit `onTransitionComplete(nextTrack)`, `onDurationChange(liveDur)`, and `onTimeUpdate(livePos, liveDur)`.
   - In `NyrPlayContext.tsx`, `onTransitionComplete` MUST upsert `nextTrack` into `tracks` and update `currentTrackRef.current`, AND `currentTrack` `useMemo` MUST check `tracks` → `recommendedTracks` → `catalogTracksRef` before falling back, otherwise Smart Shuffle tracks from AI catalog fall back to `tracks[0]` (stale thumbnail & mismatched duration!).
   - Both `FloatingPlayer.tsx` and `LyricsPage.tsx` cover images MUST stay keyed by `${currentTrack.id}-${currentTrack.cover}`.
4. **Lyrics Stage Transition Layering (`LyricsCollabStage.tsx`, `LyricsPage.tsx`, `LyricsAuroraCanvas.tsx`):**
   - Neither `LyricsPage` root `<div>` nor `LyricsAuroraCanvas` wrapper `<div>` may carry `bg-[#212121]`. Only `LyricsCollabStage`'s animated backdrop carries `bg-[#212121]` so cursors visibly build `#212121` → aurora → UI elements (and reverse cleanly on close without a black cut).
5. **Local Bundled Avatars vs Cloud `https://` Rules:**
   - `DEFAULT_PROFILE.avatar` uses a Vite-bundled asset path (not `https://`). Always normalize avatars with `sanitizeHttpsUrl()` before writing to Firestore/RTDB (`''` if non-HTTPS), while falling back to bundled art (`IMAGES.avatarNyrven` / `profile.avatar`) in JSX renderers.
6. **Liked Songs Playlist Synchronization (`NyrPlayContext.tsx` & `likedPlaylist.ts`):**
   - Never mutate `favoriteIds` and `playlists` independently inside React StrictMode nested setters; compute via `syncLikedSongsPlaylist()` alongside `favoriteIdsRef.current` & `playlistsRef.current`. Keep `PlaylistCoverArtwork` rendered everywhere playlists appear so `'nyrplay:liked-songs'` resolves cleanly.
7. **Windows Shell Convention:**
   - Host dev shell is **Windows PowerShell 5.1**: chain commands with `;` + check `$LASTEXITCODE`, never `&&`.
8. **Local Fuzzy Search & Bridge Merge (`fuzzySearch.ts` / `searchService.ts`):**
   - Fuse.js only indexes tracks the app has already seen (library + previous bridge results); it is **not** a remote discovery engine. The bridge must remain the source for brand-new remote tracks.
   - Keep the 3,000-track cap, lazy rebuild, dedupe by `id`/`videoId`, and weighted `title`/`artist`/`album` keys unless a benchmark proves a better configuration.
   - `searchMusic()` MUST keep merging fuzzy hits in front of bridge results, prefer the richer bridge record for duplicate keys, and return local fuzzy hits when the bridge is offline.
9. **Badwords Enforcement (`src/lib/badwords/`):**
   - Never bypass `inspectDisplayName`, `inspectUsername`, `inspectPassword`, or `censorChatMessage` in auth, setup, profile, and chat paths.
   - `generatedDictionary.ts` is generated data; the raw GitHub source folders were removed from the repo, so regenerating requires downloading those sources again before running `node scripts/generate-badwords.mjs`.

---

## 6. Verification Suite & Remaining v1.0 Checklist

### Run All Local Checks (PowerShell)

Current verified baseline (2026-12-11): `npx tsc --noEmit` **0 errors**, `npx vitest run` **155 tests across 20 files**, `npm run build:web` **515 modules**.

```powershell
# 1. Frontend & Audio Unit Tests + TypeScript + Production Bundle
npx tsc --noEmit; npx vitest run; npm run build:web

# 2. Validate RTDB JSON
Get-Content -Raw "database.rules.json" | ConvertFrom-Json | Out-Null

# 3. Rust Desktop Check
cargo check --manifest-path src-tauri/Cargo.toml

# 4. Python Backend Syntax & Tests
python -m compileall -q backend; $env:PYTHONPATH="backend"; python -m unittest discover -s backend/tests -v

# 5. Cloudflare Worker Tests (inside cloud/nyrplay-ai)
cd cloud/nyrplay-ai; npx vitest run
```

### Remaining Backlog Before Public v1.0 Release
1. **Deploy Live Firebase Rules:**
   Run `npx firebase-tools deploy --only firestore,database --project <your-project-id>` so `firestore.rules` and `database.rules.json` take effect on production Firebase.
2. **Verify Production Cloudflare Worker Secrets & Deploy:**
   Inside `cloud/nyrplay-ai`, confirm `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY` via `npx wrangler secret put` and deploy Worker (`npx wrangler deploy`), ensuring `VITE_NYRPLAY_AI_WORKER_URL` matches.
3. **Verify Google Apps Script OTP Deployment:**
   Confirm `OTP_SECRET` is configured in Script Properties and `/exec` URL matches `VITE_NYRPLAY_OTP_URL`.
4. **Enable Firebase App Check (Recommended):**
   Protects Firebase Auth/Firestore/RTDB against automated script abuse using the bundled public Firebase config.
5. **Windows Clean-Machine QA (installer build already verified):**
   The latest `npm run bundle:backend` + `npm run build:desktop` produced the NSIS `.exe` and MSI installers on 2026-12-11. Smoke-test them on a clean Windows profile: first launch paused state, OTP login/register, Lyrics Collab Stage, 60fps word lyrics, dual-deck transitions, Liked Songs playlist & Acak Urutan, Listening Tiers, Global Chat 120s cooldown, Profile 7d/14d/30d cooldowns, badwords rejection, offline cache after 3 plays, and Donations QR lightbox.
6. **Publish GitHub Release & Update Manifest:**
   Create a `v0.1.0` tag/release, upload the NSIS/MSI assets, then fill `backend/updates/manifest.json` (`releaseUrl` + `platforms.windows-x86_64.url`) so the in-app Update Gate can detect the new version.
7. **Optional macOS Release:**
   Build, code-sign, and notarize `.dmg` natively on macOS (`macos` targets cannot be validated from Windows).
