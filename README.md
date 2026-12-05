# NyrPlay

**A modern desktop music player built for a personalized listening experience.**

NyrPlay is a desktop music player developed by **Nyrven**, designed to bring music discovery, personal collections, intelligent recommendations, and advanced playback customization into one application.

Built with Tauri, React, TypeScript, Rust, and Python, NyrPlay combines a modern desktop interface with a modular backend architecture.

> **Project Status:** Active Development  
> **Developer:** Nyrven  
> **Platform Target:** Windows (initial target), with macOS support under consideration.

---

## Overview

NyrPlay aims to provide more than a conventional music player. The project focuses on personalization, flexible playback, and an interface that adapts to individual listening preferences.

The application is designed around several core areas:

- Music discovery and search.
- Personal music collections and playlists.
- Advanced audio customization.
- Lyrics and playback controls.
- AI-assisted music intelligence.
- User profiles and personalization.
- Community features and global chat.
- Application settings and update management.

NyrPlay is being developed as a modular application so that individual services can evolve without requiring a complete architectural rewrite.

## Core Features

The following features represent the project's development scope. Their implementation and availability may vary between development builds.

### 🎵 Music & Playback
- Music search and discovery.
- Personal collection and playlist management.
- Playback controls and queue management.
- Shuffle and repeat modes.
- Lyrics interface.
- Artist and album exploration.

### 🎚️ Audio Customization
- Equalizer customization.
- Playback speed control.
- Pitch adjustment.
- Advanced audio processing.
- Customizable listening experience.

### 🧠 AI & Music Intelligence
- AI-assisted music analysis.
- Personalized music recommendations.
- Listening preference analysis.
- Context-aware music discovery.

### 🎨 Interface & Personalization
- Dark and light appearance modes.
- Custom accent colors.
- Liquid Glass-inspired interface.
- Solid and high-contrast appearance options.
- Adaptive background concepts.
- Animated interface elements with configurable appearance settings.

### 👤 Account & Community
- User authentication.
- Profile customization.
- Playlist and collection synchronization.
- Global chat.
- Notifications and community-oriented features.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Desktop Framework | Tauri 2 |
| Frontend | React |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Native Backend | Rust |
| Service Backend | Python |
| Build Tool | Vite |
| Package Management | npm / Bun |
| Database | SQLite + Supabase |
| Music Metadata | YouTube Music integration via ytmusicapi |
| AI Integration | Gemini API |
| Image Service | ImageKit |

### Architecture

NyrPlay uses a hybrid architecture that separates the desktop application, frontend interface, native functionality, and supporting backend services.

```text
NyrPlay
│
├── Frontend
│   ├── React
│   ├── TypeScript
│   └── Tailwind CSS
│
├── Desktop Runtime
│   └── Tauri 2
│       └── Rust
│
├── Python Backend
│   ├── Authentication Service
│   ├── Database Service
│   ├── Music Service
│   ├── Intelligence Service
│   ├── ImageKit Service
│   └── Update Service
│
└── External Services
    ├── Supabase
    ├── Gemini API
    ├── ImageKit
    └── YouTube Music Metadata
```

The architecture is intended to keep responsibilities separated and make future development and maintenance easier.

---

## Project Structure

```text
NyrPlay/
│
├── backend/
│   ├── nyrplay_bridge/
│   │   ├── auth_service.py
│   │   ├── config.py
│   │   ├── db.py
│   │   ├── imagekit_service.py
│   │   ├── intelligence.py
│   │   ├── main.py
│   │   ├── text.py
│   │   ├── updater.py
│   │   └── ytmusic_service.py
│   │
│   ├── updates/
│   ├── nyrplay_bridge_launcher.py
│   └── requirements.txt
│
├── design/
│   └── UI design references
│
├── public/
│   └── Static assets
│
├── scripts/
│   └── Development and build scripts
│
├── src/
│   ├── assets/
│   ├── audio/
│   ├── components/
│   ├── context/
│   ├── data/
│   ├── hooks/
│   ├── lib/
│   ├── pages/
│   ├── types/
│   ├── utils/
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
│
├── src-tauri/
│   ├── capabilities/
│   ├── icons/
│   ├── resources/
│   └── src/
│
├── index.html
├── package.json
├── server.ts
├── tsconfig.json
└── vite.config.ts
```

---

## Getting Started

### Prerequisites

Make sure the following tools are installed:

- Node.js
- npm
- Rust toolchain
- Cargo
- Tauri 2 prerequisites for your operating system
- Python 3

Bun is optional if you prefer using Bun for package management.

### 1. Clone the Repository

```bash
git clone https://github.com/nyrven-commits/NyrPlay.git
cd NyrPlay
```

### 2. Install Frontend Dependencies

```bash
npm install
```

### 3. Install Python Dependencies

```bash
python -m venv .venv
```

Activate the environment.

**Windows PowerShell:**

```powershell
.\.venv\Scripts\Activate.ps1
```

Install the dependencies:

```bash
pip install -r backend/requirements.txt
```

### 4. Configure Environment Variables

Create a local `.env` file based on `.env.example`.

```bash
cp .env.example .env
```

On Windows PowerShell, you can also use:

```powershell
Copy-Item .env.example .env
```

Configure the required service credentials according to the environment variable names documented in `.env.example`.

**Important:** Never commit `.env` files, API keys, access tokens, or private credentials to the repository.

### 5. Run Development Mode

```bash
npm run tauri dev
```

The exact available scripts can be checked in `package.json`.

---

## Database & External Services

NyrPlay is designed around a hybrid database approach.

**SQLite**
- Local application data.
- Local persistence.
- Data that needs to remain accessible on the desktop.

**Supabase**
- Cloud-backed account data.
- User-related synchronization.
- Shared application data.

External integrations include Gemini for AI-assisted functionality, ImageKit for image services, and YouTube Music metadata integration through ytmusicapi.

### Music Data Integration

NyrPlay uses a YouTube Music integration approach for music-related metadata and discovery.

The `ytmusicapi` project is an unofficial YouTube Music interface. It is not an official YouTube Music API.

Metadata retrieval and audio playback are separate concerns. Availability of metadata does not automatically imply playback rights or access to an authorized audio stream.

---

## Development Principles

NyrPlay follows several development principles:

- **Modularity:** Separate application responsibilities into maintainable modules.
- **Maintainability:** Keep the codebase understandable and organized.
- **Performance:** Avoid unnecessary processing and resource consumption.
- **Security:** Keep private credentials out of frontend code and public repositories.
- **Scalability:** Design services so that future features can be integrated without unnecessary architectural complexity.
- **User Experience:** Prioritize usability, consistency, and responsive interactions.

---

## Roadmap

The following roadmap represents the intended development direction and is subject to change.

- [ ] Complete core desktop application.
- [ ] Refine authentication and account management.
- [ ] Improve music search and metadata handling.
- [ ] Complete playback and queue management.
- [ ] Develop advanced audio customization.
- [ ] Improve AI-assisted music intelligence.
- [ ] Develop personalized recommendation features.
- [ ] Improve local and cloud data synchronization.
- [ ] Refine community and global chat features.
- [ ] Improve application update management.
- [ ] Prepare stable Windows release.
- [ ] Evaluate macOS support.

---

## Contributing

NyrPlay is currently under active development.

Contribution guidelines, issue templates, and development documentation may be added as the project matures.

For suggestions, bug reports, or technical discussions, use the GitHub Issues section.

---

## Developer

**Nyrven**

NyrPlay is an independent software development project focused on building a modern, customizable, and intelligent desktop music listening experience.

GitHub: https://github.com/nyrven-commits

Repository: https://github.com/nyrven-commits/NyrPlay

---

<p align="center">
  **NyrPlay — Your Music, Your Experience.**
</p>