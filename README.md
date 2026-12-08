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

> For a full Indonesian milestone breakdown of everything completed and remaining toward v1.0, see [`POINT.md`](POINT.md).

<div align="center">

  **Discover music. Customize your experience. Make it yours.**

</div>

---

## ✨ Features

### 🎵 Music Experience & Library
- **Home Top-3 Hero Banner**: Dynamically highlights your top 3 most-played tracks (falling back to curated trending hits for fresh installs).
- **Spotify & YouTube Music Playlist Import**: Import public playlists via URL with a lossless metadata/track matching modal and cover skeleton states.
- **Auto-Managed "Lagu yang Disukai" Playlist**: Favoriting any track creates/syncs a dedicated *Lagu yang Disukai* playlist with a minimalist vector heart cover, and automatically deletes it if all tracks are unliked (`0` remaining).
- **Smart Shuffle & AI Catalog Enrichment**: Context-aware queue ordering paired with interactive dropdown search (`SpotifySearchBar`), full search & explore hits, artist exploration, and personal collections.
- **Local Startup Control**: Starts paused by default (configurable under *Settings → Playback → Startup Behavior*) and supports local file/folder watching.

### 🎚️ Advanced Audio & Karaoke DSP
- **10-Band Equalizer & Presets**: Interactive vertical EQ sliders and acoustic presets.
- **Slowed + Reverb & Playback Speed/Pitch**: Real-time Web Audio DSP customization.
- **Vocal-Off Karaoke Mode**: Dedicated vocal isolation processing with optional on-device AI stem separation and audio worklet DSP.
- **DJ Mix Transitions**: Configurable bar-synced crossfades, EQ swaps, volume curves, and interactive transition editor.

### ✨ Immersive Lyrics & UI Craft
- **Collaborative Lyrics Stage (`LyricsCollabStage`)**: Multiplayer-style dual cursor choreography builds the `#212121` stage backdrop, subtle tone-reactive aurora wave (drifting orbs when paused), and each UI element sequentially in reverse when closing.
- **Animated Robot Eyes Play/Pause Icon**: Continuous physics-driven eyes (sleeping animation on pause, surprised wake transition, vibing on play) with a Settings toggle.
- **Personalization & 10-Language i18n**: Accent color customization (`CustomColorPicker`), Dark / Light / AMOLED / System modes, Liquid Glass / Solid / High Contrast surfaces, gesture-friendly `TickStepper` controls, and 10 UI languages (default **Bahasa Indonesia**) with desktop restart prompt.

### 👤 Account, Tiers & Community
- **Firebase Auth + 6-Digit OTP**: Unified local PBKDF2 fallback + Firebase Authentication + Google Apps Script OTP verification.
- **Listening Tiers & Profile Analytics**: 9 progression tiers (`Bronze` through `GOD`) + `ADMIN` crown badge, active playback timer (paused time excluded, synced to cloud), animated `7D` / `30D` / `1Y` listening curves, and animated Music Taste genre bars.
- **Realtime Global Chat**: Multi-channel global chat (`#general`, `#synthwave-room`, `#audio-gear`) powered by Firebase Realtime Database with live connection indicator and per-account anti-spam cooldowns.
- **Support Me & About Developer**: Integrated QRIS, SociaBuzz, and PayPal donation panel with QR lightbox preview.

---

## 🛠 Technology Stack

<div align="center">

  | Layer | Technology |
  |:---|:---|
  | Desktop Shell | Tauri 2 + Rust (`src-tauri`) |
  | Frontend | React 19 + TypeScript + Tailwind CSS + Motion |
  | Audio & DSP | Web Audio API + AudioWorklet + SynthAudioEngine |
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
    ├── Cloudflare AI Worker        ── `cloud/nyrplay-ai` authenticated AI proxy (`OPENROUTER` / `GEMINI`)
    ├── Google Apps Script          ── `scripts/google-otp/Code.gs` 6-digit email OTP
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
│   └── nyrplay-ai/             # Cloudflare Worker AI proxy + Vitest suite
├── design/                     # UI & brand design references
├── public/                     # Static icons, logos, karaoke-worklet.js
├── scripts/                    # Dev utilities, bundle scripts, Google Apps Script OTP (`Code.gs`)
├── src/
│   ├── assets/                 # Images & donation QR assets
│   ├── audio/                  # Web Audio engine & DSP tests
│   ├── components/             # Shared UI components, modals, lyrics stage, aurora, robot eyes
│   ├── context/                # NyrPlayContext global state & audio/cloud orchestrator
│   ├── data/                   # Catalog & seed metadata
│   ├── hooks/                  # React hooks (AI services, headset auto-pause)
│   ├── i18n/                   # 10-language translation dictionaries & tests
│   ├── lib/                    # API client, Firebase/RTDB clients, OTP, track filter
│   ├── pages/                  # Home, Search, Collection, Playlists, Artist, Community, Profile, Settings, Lyrics, Auth
│   ├── types/                  # Shared TypeScript interfaces
│   └── utils/                  # Smart shuffle, mix engine, tiers, liked playlist, cooldowns, robot eyes physics
├── src-tauri/                  # Tauri 2 Rust crate, capabilities, icons, bundle config
├── .env.example                # Environment variable template (safe for Git)
├── database.rules.json         # Firebase RTDB security rules
├── firebase.json               # Firebase rules deployment config
├── firestore.rules             # Cloud Firestore security rules
├── POINT.md                    # Detailed Indonesian progress tracker & v1.0 checklist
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
- **Python 3** + `.venv` (needed only for development, `npm run dev:backend`, `npm run bundle:backend`, and Python tests; packaged installers bundle `nyrplay-bridge.exe`)

### 1. Clone & Install Dependencies

```powershell
git clone https://github.com/nyrven-commits/NyrPlay.git
cd NyrPlay
npm install
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
```

### 2. Configure Environment

```powershell
Copy-Item .env.example .env.local
```

Populate `.env.local` (or `.env`) using the keys documented in [`.env.example`](.env.example).

> **Important env scoping:**
> - `VITE_*` variables are public frontend config embedded at Vite build time (`VITE_FIREBASE_*`, `VITE_NYRPLAY_OTP_URL`, `VITE_NYRPLAY_AI_WORKER_URL`, `VITE_SOCIABUZZ_URL`, `VITE_PAYPAL_URL`). Never put server secrets with a `VITE_` prefix.
> - Provider AI keys (`OPENROUTER_API_KEY`, `GEMINI_API_KEY`) live only in **Cloudflare Worker Secrets** (`npx wrangler secret put ...` inside `cloud/nyrplay-ai`).
> - `OTP_SECRET` lives only in **Google Apps Script Properties** for [`scripts/google-otp/Code.gs`](scripts/google-otp/Code.gs).

### 3. Run Development Mode

```powershell
npm run dev:desktop
```

---

## 🔌 External Integrations & Security

### Firebase Firestore & Realtime Database

NyrPlay maintains local SQLite (`%APPDATA%\com.nyrven.nyrplay\nyrplay.db` on Windows) as its fast offline cache and mirrors account profiles, favorites, playlists, listening time, and global chat when online.

Hardened production security rules ship in [`firestore.rules`](firestore.rules) and [`database.rules.json`](database.rules.json) (configured in [`firebase.json`](firebase.json)):
- **Per-Account Global Chat Cooldown (RTDB):** Enforces a **120-second (2-minute)** interval per `auth.uid` via atomic multi-path writes (`global_chats` + `chat_cooldowns/$uid`), strips script/HTML injection, blocks email storage/leakage, enforces `createdAt === now`, and whitelists tier badges (`ADMIN` restricted to `nyrven.project@gmail.com`).
- **Profile Cooldowns & Immutable Email (Firestore):** Enforces server timestamps of **7 days** (photo), **14 days** (display name), and **30 days** (username), locks account `email` permanently after creation, restricts `tracks/{trackId}` updates to Admin only, and bounds `taste_profile.totalListeningSec` updates.

Deploy both rule sets with:

```powershell
npx firebase-tools deploy --only firestore,database --project <your-project-id>
```

### AI Worker (`cloud/nyrplay-ai`)

Cloudflare Worker authenticating requests with Firebase ID tokens and routing music intelligence tasks to OpenRouter (Nemotron) with Gemini fallback and built-in rate limiting.

### Support Me Links

Optional public donation URLs in `.env`: `VITE_SOCIABUZZ_URL` and `VITE_PAYPAL_URL` (bundled QR assets reside in `src/assets/images/donate/`).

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
- [x] Spotify & YouTube Music playlist import + auto-managed Liked Songs playlist
- [x] Smart Shuffle, top-3 dynamic Home hero banner, and AI search/catalog enrichment
- [x] 10-band EQ, Slowed+Reverb, DJ Mix transitions, and Vocal-Off Karaoke DSP
- [x] Lyrics Stage multiplayer cursor sequence, tone-reactive aurora, and Robot Eyes icon
- [x] Listening Tiers (`Bronze`–`GOD` + `ADMIN`), live active timer, animated Profile stats, and 10-language i18n
- [ ] Deploy final Firebase rules, Cloudflare Worker production secrets, and Firebase App Check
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
