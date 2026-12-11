<!-- ================================================== -->
<!--                    NYRPLAY                        -->
<!-- ================================================== -->

<div align="center">

  <img src="public/nyrplay-logo.png" width="112" alt="NyrPlay Logo" />

  <h1 align="center">NYRPLAY</h1>

  <h3 align="center">Your Music. Your Experience.</h3>

  <p align="center">
    A modern desktop music player built for discovery,<br/>
    audiophile DSP customization, and a deeply personal listening experience.
  </p>

  <br/>

  <p align="center">
    <img src="https://img.shields.io/badge/DEVELOPMENT-ACTIVE-8B5CF6?style=for-the-badge" alt="Development Status"/>
    <img src="https://img.shields.io/badge/PLATFORM-WINDOWS-2563EB?style=for-the-badge" alt="Platform"/>
    <img src="https://img.shields.io/badge/LICENSE-SEE_REPOSITORY-64748B?style=for-the-badge" alt="License"/>
  </p>

  <p align="center">
    <img src="https://img.shields.io/badge/TAURI-2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri"/>
    <img src="https://img.shields.io/badge/REACT-19-20232A?style=flat-square&logo=react" alt="React"/>
    <img src="https://img.shields.io/badge/TYPESCRIPT-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"/>
    <img src="https://img.shields.io/badge/RUST-000000?style=flat-square&logo=rust&logoColor=white" alt="Rust"/>
    <img src="https://img.shields.io/badge/PYTHON-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python"/>
    <img src="https://img.shields.io/badge/FIREBASE-FFCA28?style=flat-square&logo=firebase&logoColor=black" alt="Firebase"/>
  </p>

  <br/>

  <a href="#-overview">Overview</a> •
  <a href="#-features">Features</a> •
  <a href="#-technology-stack">Tech Stack</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-installation">Installation</a> •
  <a href="#-external-integrations--security">Integrations & Security</a> •
  <a href="#-roadmap">Roadmap</a>

  <br/><br/>

</div>

---

## ✦ Overview

**NyrPlay** is a modern desktop music player developed by **Nyrven**, combining a Tauri 2 + Rust native shell, a React 19 + Motion interface, a local Python music bridge (`nyrplay_bridge`) backed by SQLite, and hardened Firebase + Cloudflare Worker cloud integrations.

> For a full technical handoff specification covering architecture, exact routes, state contracts, solved invariants, and remaining v1.0 work for developers or AI agents, see [`POINT.md`](POINT.md).

<div align="center">

  **Discover music. Customize your experience. Make it yours.**

</div>

---

## ✨ Features

### 🎵 Music Experience & Library
- **Home Top-3 Hero Banner**: Dynamically highlights your top 3 most-played tracks (falling back to curated trending hits on fresh installs).
- **Spotify & YouTube Music Playlist Import**: Import public playlists via URL with a lossless track-matching modal and skeleton covers.
- **Auto-Managed "Lagu yang Disukai" Playlist**: Liking any track automatically creates/syncs a dedicated *Lagu yang Disukai* playlist with a minimalist satin vector heart cover, and deletes it automatically if `0` liked tracks remain.
- **Playlist Shuffle Order & Drag Reordering**: Dedicated **Acak Urutan** button (Fisher-Yates with animated row reordering) alongside drag-and-drop and up/down controls.
- **Smart Shuffle & AI Catalog Enrichment**: Context-aware queue ordering backed by on-device scoring and live interactive dropdown search (`SpotifySearchBar`), full explore hits, artist exploration, and personal collections.
- **Clean Startup Behavior**: Launches paused by default (configurable under *Settings → Playback → Startup Behavior*) with instant track hydration on first play and smooth dual-deck transition sync.

### 🎚️ Advanced Audio & Karaoke DSP
- **10-Band Equalizer & Presets**: Interactive vertical EQ sliders and acoustic presets.
- **Slowed + Reverb & Playback Speed/Pitch**: Real-time Web Audio DSP customization.
- **Vocal-Off Karaoke Mode**: Dedicated vocal isolation processing with optional on-device AI stem separation and `karaoke-worklet.js`.
- **DJ Mix Transitions**: Configurable bar-synced crossfades, EQ swaps, volume curves, and an interactive transition curve editor.

### ✨ Immersive Lyrics & UI Craft
- **Collaborative Lyrics Stage (`LyricsCollabStage`)**: Dual multiplayer cursors construct the `#212121` backdrop, summon soft tone-reactive aurora waves (drifting light orbs when paused), and assemble each UI element sequentially in strict reverse order when closing.
- **60fps Smooth Word & Line Lyrics Animation**: Continuous character-weighted gradient sweep per word, buoyant micro-lift, and GPU spring focus transitions across lines.
- **Animated Robot Eyes Play/Pause Icon**: Continuous state machine (sleeping animation on pause, surprised wake transition, vibing on play) with an on/off toggle in *Settings → Animation*.
- **Personalization & 10-Language i18n**: Accent customization (`CustomColorPicker`), Dark / Light / AMOLED / System modes, Liquid Glass / Solid / High Contrast surfaces, gesture-friendly `TickStepper` controls, and 10 UI languages (default **Bahasa Indonesia**) with desktop restart prompt.

### 👤 Account, Tiers & Community
- **Firebase Auth + 6-Digit OTP**: Unified local PBKDF2 fallback + Firebase Authentication + Google Apps Script OTP verification.
- **Listening Tiers & Animated Profile Analytics**: 9 tiers (`Bronze` through `GOD`) + `ADMIN` crown badge, active playback timer (paused time excluded, synced to cloud), animated `7D` / `30D` / `1Y` listening curves with rising pillars, and animated Music Taste genre bars.
- **Fixed Global Chat & Support**: Multi-channel realtime Global Chat (`#general`, `#synthwave-room`, `#audio-gear`) pinned fixed on the left while FAQ & Bug Reports scroll independently on the right, enforcing a strict **120-second per-account cooldown**.
- **Support Me & About Developer**: Integrated QRIS, SociaBuzz, and PayPal donation showcase with portaled QR zoom lightbox.

---

## 🛠 Technology Stack

<div align="center">

  | Layer | Technology |
  |:---|:---|
  | Desktop Framework | Tauri 2 + Rust (`src-tauri`) |
  | Frontend | React 19 + TypeScript + Tailwind CSS + Motion |
  | Audio & DSP | Web Audio API + AudioWorklet + Dual-Deck `SynthAudioEngine` |
  | Local Service Bridge | Python 3 (`backend/nyrplay_bridge`) |
  | Local Database | SQLite (`nyrplay.db`, WAL mode + integrity checks) |
  | Cloud Identity & Sync | Firebase Authentication + Cloud Firestore |
  | Realtime Community | Firebase Realtime Database (RTDB) |
  | AI Worker Proxy | Cloudflare Workers (`cloud/nyrplay-ai`, OpenRouter + Gemini fallback) |
  | Media Storage | ImageKit |
  | Music Metadata | `ytmusicapi` + Spotify/YTM playlist resolver |
  | Verification | Vitest (`vitest.config.ts`) + TypeScript + Python `unittest` + Cargo |

</div>

---

## 🏗 Architecture

```text
NyrPlay
├── Desktop Shell (src-tauri/)      ── Tauri 2 windowing, process lifecycle, env loading
├── Frontend (src/)                 ── React 19 SPA, Web Audio DSP, Motion UI, Firebase SDK
├── Python Bridge (backend/)        ── Local HTTP server on 127.0.0.1:8797, SQLite WAL, ytmusicapi, Karaoke DSP
└── Cloud Services
    ├── Firebase Firestore          ── Profiles, user_data, usernames, catalog tracks (`firestore.rules`)
    ├── Firebase Realtime DB        ── Global chat + per-account 120s cooldown (`database.rules.json`)
    ├── Cloudflare AI Worker        ── `cloud/nyrplay-ai` authenticated AI/ImageKit proxy
    ├── Google Apps Script          ── 6-digit email OTP webhook
    └── ImageKit                    ── Profile avatar upload & optimization
```

---

## 📁 Project Structure

```text
NyrPlay/
├── backend/
│   ├── nyrplay_bridge/         # Python local API bridge, SQLite DB, intelligence & karaoke services
│   ├── tests/                  # Python unittest suite
│   ├── nyrplay_bridge_launcher.py
│   └── requirements.txt
├── cloud/
│   └── nyrplay-ai/             # Cloudflare Worker AI & avatar proxy + Vitest suite
├── design/                     # UI & brand design references
├── public/                     # Static icons, logos, karaoke-worklet.js
├── scripts/                    # Dev utilities, bundle scripts
├── src/
│   ├── assets/                 # Images & donation QR assets
│   ├── audio/                  # Web Audio engine & DSP tests
│   ├── components/             # Shared UI, modals, lyrics stage, aurora, robot eyes, covers
│   ├── context/                # NyrPlayContext global state & audio/cloud orchestrator
│   ├── data/                   # Catalog & seed metadata
│   ├── hooks/                  # React hooks (AI services, headset auto-pause)
│   ├── i18n/                   # 10-language translation dictionaries & tests
│   ├── lib/                    # API client, Firebase/RTDB clients, OTP, track filter
│   ├── pages/                  # Home, Search, Collection, Playlists, Artist, Community, Profile, Settings, Lyrics, Auth
│   ├── types/                  # Shared TypeScript interfaces
│   └── utils/                  # Smart shuffle, playlist shuffle, liked playlist, mix engine, tiers, cooldowns, eyes physics
├── src-tauri/                  # Tauri 2 Rust crate, capabilities, icons, bundle config
├── database.rules.json         # Firebase RTDB security rules
├── firebase.json               # Firebase rules deployment config
├── firestore.rules             # Cloud Firestore security rules
├── POINT.md                    # Complete AI & developer handoff specification
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

---

## 🚀 Installation

### Prerequisites

- **Node.js** (LTS) & **npm**
- **Rust** & **Cargo** + Tauri 2 Windows/macOS prerequisites
- **Python 3** + `.venv` (required for development, `npm run dev:backend`, `npm run bundle:backend`, and Python tests; packaged desktop installers bundle `nyrplay-bridge.exe`)

### 1. Clone & Install Dependencies

```powershell
git clone https://github.com/nyrven-commits/NyrPlay.git
cd NyrPlay
npm install
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
```

### 2. Configure Local Environment

Create a `.env.local` (or `.env`) file locally (**all `.env*` files are gitignored and never committed**):
- **Public Vite config (`VITE_*`):** `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_DATABASE_URL`, `VITE_NYRPLAY_OTP_URL`, `VITE_NYRPLAY_AI_WORKER_URL`, `VITE_SOCIABUZZ_URL`, `VITE_PAYPAL_URL`.
- **Desktop/Backend local config:** `NYRPLAY_OTP_URL`, `FIREBASE_PROJECT_ID`, `NYRPLAY_AI_WORKER_URL`, `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`.
- **Cloud-only secrets (never in desktop bundle or Git):** `OPENROUTER_API_KEY` and `GEMINI_API_KEY` in Cloudflare Worker Secrets (`cloud/nyrplay-ai`), and `OTP_SECRET` in Google Apps Script Script Properties.

### 3. Run Development Mode

```powershell
npm run dev:desktop
```

---

## 🔌 External Integrations & Security

### Firebase Firestore & Realtime Database

NyrPlay maintains local SQLite (`%APPDATA%\com.nyrven.nyrplay\nyrplay.db` on Windows) for instant offline access and mirrors user profiles, favorites, playlists, listening history, active listening durations, and global chat when signed in online.

Hardened production security rules are defined in [`firestore.rules`](firestore.rules) and [`database.rules.json`](database.rules.json) via [`firebase.json`](firebase.json):
- **Per-Account Global Chat Cooldown (RTDB):** Enforces a **120-second (2-minute)** interval per `auth.uid` via atomic multi-path writes (`global_chats` + `chat_cooldowns/$uid`), blocks email fields (`$other: false`), enforces `createdAt === now`, validates `https://` avatars, strips HTML/script payloads (`< >`, `javascript:`, `data:text/html`), and restricts `ADMIN` tier to `nyrven.project@gmail.com`.
- **Profile Cooldowns & Immutable Email (Firestore):** Enforces server timestamps of **7 days** (photo), **14 days** (display name), and **30 days** (username), keeps account `email` permanently immutable, restricts `tracks/{trackId}` updates to Admin only, and bounds `taste_profile.totalListeningSec` increments.

Deploy rules with:

```powershell
npx firebase-tools deploy --only firestore,database --project <your-project-id>
```

### AI Worker (`cloud/nyrplay-ai`)

Cloudflare Worker authenticating requests via Firebase ID tokens, enforcing per-user rate/quota limits, and routing track classification/recommendation assist to OpenRouter (Nemotron) with Gemini fallback and ImageKit avatar uploads.

### Support Me Links

Donation platforms supported on the UI: QRIS (`nyrven`, bundled QR asset), SociaBuzz (`VITE_SOCIABUZZ_URL` + QR), and PayPal (`VITE_PAYPAL_URL` + QR).

---

## 🧪 Testing & Verification

```powershell
npx tsc --noEmit
npx vitest run
npm run build:web
cargo check --manifest-path src-tauri/Cargo.toml
python -m compileall -q backend
$env:PYTHONPATH="backend"; python -m unittest discover -s backend/tests -v
```

### Windows Packaging

```powershell
npm install
npm run bundle:backend
npm run build:desktop
```

Outputs NSIS (`*-setup.exe`) and MSI installers under `src-tauri/target/release/bundle/`.

---

## 🗺 Roadmap

- [x] Core Tauri 2 + React + Python SQLite desktop experience
- [x] Firebase Auth + OTP + hardened Firestore & RTDB security rules
- [x] Spotify & YouTube Music playlist import + auto-managed Liked Songs playlist + playlist order shuffle
- [x] Smart Shuffle, top-3 dynamic Home hero banner, and AI search/catalog enrichment
- [x] 10-band EQ, Slowed+Reverb, DJ Mix transitions, dual-deck visual sync, and Vocal-Off Karaoke DSP
- [x] Lyrics Stage multiplayer cursor choreography, subtle aurora, 60fps word/line animation, and Robot Eyes icon
- [x] Listening Tiers (`Bronze`–`GOD` + `ADMIN`), live active timer, animated Profile stats, Fixed Global Chat, and 10-language i18n
- [ ] Deploy final Firebase rules (`firestore`, `database`), Cloudflare Worker production setup, and Firebase App Check
- [ ] Finalize signed Windows v1.0 installer release (`bundle:backend` + `build:desktop`)
- [ ] Evaluate & validate macOS `.dmg` build on macOS hardware

---

<div align="center">

  <h3>Nyrven</h3>

  <a href="https://github.com/nyrven-commits">
    <img src="https://img.shields.io/badge/GitHub-nyrven--commits-181717?style=for-the-badge&logo=github" alt="GitHub"/>
  </a>

  <br/><br/>

  <sub>© Nyrven · NyrPlay Project</sub>

</div>
