<!-- ================================================== -->
<!--                    NYRPLAY                        -->
<!-- ================================================== -->

<div align="center">

  <img src="public/nyrplay-logo.png" width="112" alt="NyrPlay Logo" />

  <h1 align="center">NYRPLAY</h1>

  <h3 align="center">Your Music. Your Experience.</h3>

  <p align="center">
    A modern desktop music player built for discovery,<br/>
    personalization, and a better listening experience.
  </p>

  <br/>

  <p align="center">
    <img src="https://img.shields.io/badge/DEVELOPMENT-ACTIVE-8B5CF6?style=for-the-badge" alt="Development Status"/>
    <img src="https://img.shields.io/badge/PLATFORM-WINDOWS-2563EB?style=for-the-badge" alt="Platform"/>
    <img src="https://img.shields.io/badge/LICENSE-SEE_REPOSITORY-64748B?style=for-the-badge" alt="License"/>
  </p>

  <p align="center">
    <img src="https://img.shields.io/badge/TAURI-2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri"/>
    <img src="https://img.shields.io/badge/REACT-20232A?style=flat-square&logo=react" alt="React"/>
    <img src="https://img.shields.io/badge/TYPESCRIPT-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"/>
    <img src="https://img.shields.io/badge/RUST-000000?style=flat-square&logo=rust&logoColor=white" alt="Rust"/>
    <img src="https://img.shields.io/badge/PYTHON-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python"/>
  </p>

  <br/>

  <a href="#-overview">Overview</a> •
  <a href="#-features">Features</a> •
  <a href="#-technology-stack">Tech Stack</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-installation">Installation</a> •
  <a href="#-roadmap">Roadmap</a>

  <br/><br/>

</div>

---

## ✦ Overview

**NyrPlay** is a modern desktop music player developed by **Nyrven**, designed to create a more personalized and flexible music listening experience.

Combining a native desktop runtime with a modern web-based interface, NyrPlay brings music discovery, personal collections, advanced playback customization, and AI-assisted music intelligence into one application.

The project is built with a modular architecture to support continuous development, future integrations, and maintainable software evolution.

<div align="center">

  **Discover music. Customize your experience. Make it yours.**

</div>

---

## ✨ Features

NyrPlay is being developed around several interconnected experiences.

### 🎵 Music Experience

- Music search and discovery.
- Artist and album exploration.
- Personal music collections.
- Playlist management.
- Lyrics interface.
- Playback queue and controls.
- Shuffle and repeat functionality.

### 🎚️ Advanced Audio

- Equalizer customization.
- Playback speed adjustment.
- Pitch control.
- Advanced audio processing.
- Customizable listening experience.

### 🧠 Music Intelligence

- AI-assisted music analysis.
- Personalized recommendation concepts.
- Listening preference analysis.
- Context-aware music discovery.

### 🎨 Personalization

- Dark and light appearance.
- Custom accent colors.
- Liquid Glass-inspired interface.
- Solid and high-contrast modes.
- Adaptive background concepts.
- Animated interface elements.

### 👤 Account & Community

- User authentication.
- Profile customization.
- Cloud synchronization.
- Global community chat.
- Notifications.
- User-oriented personalization.

> **Development note:** Features listed above describe the project's development scope. Not every feature is necessarily available in the current build.

---

## 🛠 Technology Stack

NyrPlay combines web technologies and native desktop development.

<div align="center">

  | Layer | Technology |
  |:---|:---|
  | Desktop Framework | Tauri 2 |
  | Frontend | React |
  | Programming Language | TypeScript |
  | Styling | Tailwind CSS |
  | Native Backend | Rust |
  | Service Backend | Python |
  | Build Tool | Vite |
  | Package Manager | npm / Bun |
  | Local Database | SQLite |
  | Cloud Database | Supabase |
  | AI Integration | Gemini API |
  | Image Service | ImageKit |
  | Music Metadata | ytmusicapi |

</div>

---

## 🏗 Architecture

NyrPlay follows a hybrid architecture with clearly separated responsibilities.

```text
NyrPlay
│
├── Desktop Application
│   ├── Tauri Runtime
│   └── Rust Backend
│
├── Frontend
│   ├── React
│   ├── TypeScript
│   ├── Components
│   ├── Pages
│   ├── Context
│   └── Audio Engine
│
├── Python Backend
│   ├── Authentication
│   ├── Database
│   ├── Music Services
│   ├── Intelligence
│   ├── ImageKit
│   └── Updater
│
└── External Services
    ├── Supabase
    ├── Gemini API
    ├── ImageKit
    └── YouTube Music Metadata
```

### Architecture Principles

- **Modularity** — Independent services with clear responsibilities.
- **Maintainability** — Organized code and reusable components.
- **Performance** — Efficient resource usage and processing.
- **Security** — Protected credentials and controlled data access.
- **Scalability** — Architecture prepared for future integrations.

---

## 📁 Project Structure

```text
NyrPlay/
│
├── backend/
│   ├── nyrplay_bridge/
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
│   └── Development utilities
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
│   └── utils/
│
├── src-tauri/
│   ├── capabilities/
│   ├── icons/
│   ├── resources/
│   └── src/
│
├── .env.example
├── package.json
├── server.ts
├── tsconfig.json
└── vite.config.ts
```

---

## 🚀 Installation

### Prerequisites

Make sure you have installed:

- Node.js
- npm
- Python 3
- Rust and Cargo
- Tauri 2 system prerequisites

### 1. Clone Repository

```bash
git clone https://github.com/nyrven-commits/NyrPlay.git

cd NyrPlay
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Set Up Python Environment

```bash
python -m venv .venv
```

Activate the environment:

**Windows PowerShell**

```powershell
.\.venv\Scripts\Activate.ps1
```

Install Python dependencies:

```bash
pip install -r backend/requirements.txt
```

### 4. Configure Environment

Create your local environment file:

```powershell
Copy-Item .env.example .env
```

Configure the required environment variables using the names provided in `.env.example`.

**Security:** Never commit API keys, service credentials, access tokens, or private environment files to GitHub.

### 5. Run Development Build

```bash
npm run tauri dev
```

Check `package.json` for the available scripts and commands.

---

## 🔌 External Integrations

### Supabase

Used for cloud-backed application data, account-related functionality, and synchronization.

### Gemini API

Provides AI-assisted capabilities for music intelligence and personalization.

### ImageKit

Supports image-related services and asset management.

### YouTube Music Metadata

NyrPlay explores `ytmusicapi` for music metadata and discovery.

Repository: https://github.com/sigma67/ytmusicapi

> `ytmusicapi` is an unofficial interface, not an official YouTube Music API. Metadata access and authorized audio playback are separate concerns.

---

## 🗺 Roadmap

NyrPlay is under active development. The following roadmap represents planned development directions.

- [ ] Complete core desktop experience.
- [ ] Refine authentication and account management.
- [ ] Improve music search and metadata handling.
- [ ] Complete playback and queue management.
- [ ] Develop advanced audio customization.
- [ ] Improve AI-assisted music intelligence.
- [ ] Develop personalized recommendations.
- [ ] Improve SQLite and Supabase synchronization.
- [ ] Refine community features.
- [ ] Improve update management.
- [ ] Prepare stable Windows release.
- [ ] Evaluate macOS support.

---

## 🤝 Contributing

NyrPlay is currently an actively developed independent project.

Contribution guidelines and additional development documentation may be introduced as the project evolves.

For feedback, feature requests, and bug reports, please use the repository's GitHub Issues.

---

## 👨‍💻 Developer

<div align="center">

  <h3>Nyrven</h3>

  Independent Developer

  <a href="https://github.com/nyrven-commits">
    <img src="https://img.shields.io/badge/GitHub-nyrven--commits-181717?style=for-the-badge&logo=github" alt="GitHub"/>
  </a>

  <br/><br/>

  <a href="https://github.com/nyrven-commits/NyrPlay">
    <strong>Explore NyrPlay Repository →</strong>
  </a>

</div>

---

<div align="center">

  <h3>NYRPLAY</h3>

  <i>Your Music. Your Experience.</i>

  <br/><br/>

  Developed with dedication by **Nyrven**.

  <br/>

  <sub>© Nyrven · NyrPlay Project</sub>

</div>