# NyrPlay

NyrPlay is a local-first desktop music player that streams real YouTube Music audio through
[a `ytmusicapi` + `yt-dlp` loopback bridge](https://github.com/sigma67/ytmusicapi) and learns your
taste on-device with a field-weighted TF-IDF recommender.

There is no dummy catalog. Search, artist harvests, albums, playlists, lyrics, audio and
recommendations all come from the live bridge and the SQLite library it builds on your machine.

## What is in the box

- `backend/nyrplay_bridge/` — Python HTTP bridge on `127.0.0.1:8797`
  - `ytmusicapi` metadata, search, discographies, playlists and lyrics
  - `yt-dlp` audio URL resolution with byte-range streaming
  - SQLite WAL library with dedupe keys, local PBKDF2 accounts and interaction signals
  - TF-IDF + cosine recommendations with MMR diversification
- `src/` — React 19 desktop UI
- `src-tauri/` — Tauri 2 shell
  - portrait setup window on first install
  - landscape fullscreen main window after setup
  - update gate on every later launch
  - backend process lifecycle (bundled sidecar in production, `.venv` Python in development)

## Prerequisites

- Node.js 20+
- Python 3.11+
- Rust 1.77+ with the Tauri 2 platform prerequisites
  - Windows: Microsoft C++ Build Tools and WebView2
  - macOS: Xcode Command Line Tools
- A `.venv` with the bridge dependencies

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend\requirements.txt
npm install
```

macOS/Linux equivalents use `.venv/bin/python`.

## Development

```powershell
npm run dev:desktop
```

`tauri dev` starts Vite on `http://localhost:1420` and the Rust shell. The shell reuses an already
running bridge on port 8797; otherwise it starts `nyrplay_bridge.main` from `.venv` (or
`NYRPLAY_PYTHON`). Backend logs go to the app data folder, not the terminal.

Browser-only development is also available:

```powershell
npm run dev:backend   # terminal 1
npm run dev:web       # terminal 2
```

Useful checks:

```powershell
npm run lint          # tsc --noEmit
npm run build:web     # production frontend
```

## Packaging a desktop build

Build the Python sidecar first, then the installer. Run both on the target operating system;
Tauri does not cross-compile installers.

```powershell
.\.venv\Scripts\python -m pip install pyinstaller
npm run bundle:backend
npm run build:desktop
```

`bundle:backend` writes `src-tauri/resources/backend/nyrplay-bridge` (or `.exe`) with PyInstaller,
including `ytmusicapi`, `yt-dlp` and the update manifest. Tauri copies that folder into the app
resources. Build artifacts land in:

- Windows: `src-tauri\target\release\bundle\nsis\`
- macOS: `src-tauri\target\release\bundle\dmg\` and `bundle/macos/NyrPlay.app`

The desktop app icon lives in `src-tauri/icons/`. Regenerate it from the colored logo:

```powershell
npx tauri icon src\assets\images\nyrplay-app-icon.png -o src-tauri\icons
```

The white logo (`src/assets/images/nyrplay-logo.png`) is used inside the app; the colored logo
(`src/assets/images/nyrplay-app-icon.png`, also copied to `public/nyrplay-logo.png`) is the desktop
icon/favicon.

## First run and updates

1. Every launch first creates a 460×720 portrait auth window (sign in / sign up).
2. Credentials are verified with a 6-digit code from the Google Apps Script OTP service.
3. After verification the local bridge creates the account/session, `setup.json` is written, the
   portrait window closes, and a landscape, maximized, fullscreen main window opens.
4. Later launches still start in the portrait auth window; if the stored session is already
   authenticated, the shell immediately promotes it to the landscape main window and shows the
   update gate before the library.

### OTP setup

Deploy `scripts/google-otp/Code.gs` as a Google Apps Script web app, set the `OTP_SECRET` script
property, and put its `/macros/s/<id>/exec` URL in `.env` as `VITE_NYRPLAY_OTP_URL`. Details are in
`scripts/google-otp/README.md`. Without that URL the form reports that verification is not
configured; no fake OTP is used. After editing `Code.gs`, create a new deployment version — the
existing `/exec` URL keeps serving the deployed revision, including the branded HTML email.

### Profile photo storage

Profile photos are uploaded through the local bridge to ImageKit. Add `IMAGEKIT_PUBLIC_KEY`,
`IMAGEKIT_PRIVATE_KEY`, and `IMAGEKIT_URL_ENDPOINT` to `.env` (or to a `.env` inside the app data
folder for an installed build). The private key never reaches the frontend.

App data (SQLite library, logs, `setup.json`) is resolved by the Tauri identifier
`com.nyrven.nyrplay`:

- Windows: `%APPDATA%\com.nyrven.nyrplay\`
- macOS: `~/Library/Application Support/com.nyrven.nyrplay/`

The bridge receives that folder as `NYRPLAY_DATA_DIR`.

## Update manifest

`backend/updates/manifest.json` is bundled into the app. To publish a release, raise `version`
above the installed build and fill the platform download URLs:

```json
{
  "version": "0.2.0",
  "mandatory": false,
  "notes": ["What changed"],
  "releaseUrl": "https://example.com/nyrplay",
  "platforms": {
    "windows-x86_64": { "url": "https://example.com/NyrPlay-Setup.exe" },
    "darwin-x86_64": { "url": "https://example.com/NyrPlay-x64.dmg" },
    "darwin-aarch64": { "url": "https://example.com/NyrPlay-arm64.dmg" }
  }
}
```

Keep `package.json`, `src-tauri/tauri.conf.json` and the manifest version in sync. You can also
point `NYRPLAY_UPDATE_MANIFEST_URL` at a remote manifest for over-the-air checks.

## Security notes

- The bridge binds to `127.0.0.1` only and accepts local Tauri origins.
- Music account passwords are hashed locally with PBKDF2-SHA256 (240k rounds).
- No music metadata leaves the device except the requests needed to reach YouTube Music.
- `yt-dlp` should be kept current; YouTube changes can break stream resolution until it is updated.
