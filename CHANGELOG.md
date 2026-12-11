# Changelog

Semua perubahan penting pada **NyrPlay** didokumentasikan di file ini.

Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/), dan proyek ini menggunakan [Semantic Versioning](https://semver.org/lang/id/).

## [0.1.0] - 2026-12-11

Rilis awal NyrPlay untuk Windows x64. Versi ini adalah fondasi desktop music player lokal-first: katalog YouTube Music melalui bridge Python, pemutar audio dual-deck, DSP, lirik, akun Firebase, komunitas realtime, dan installer NSIS/MSI. Branding versi di aplikasi: **V1.0**.

### Ditambahkan

#### Desktop & Platform
- Shell desktop **Tauri 2 + Rust** dengan frontend **React 19 + TypeScript + Tailwind CSS 4 + Motion**.
- Bridge lokal **Python** (`backend/nyrplay_bridge`) di `127.0.0.1:8797` dengan SQLite WAL, `ytmusicapi`, dan `yt-dlp`; bridge dibundel sebagai sidecar `nyrplay-bridge.exe` di installer.
- Alur setup awal, login/register, mode offline, auth window terpisah, update gate, window controls, fullscreen, dan restart aplikasi.
- Installer **NSIS (.exe)** dan **MSI** untuk Windows x64, lengkap dengan backend Python terpaket.
- Pengecekan update dari manifest (`backend/updates/manifest.json`) dengan URL rilis per platform.
- **Renderer Error Boundary** dan perintah Tauri `renderer_log`; error renderer, unhandled rejection, dan log boot sekarang tercatat di `shell.log`.
- Perbaikan window opaque untuk menghindari layar hitam WebView2 setelah maximize/fullscreen.
- Referensi desain Android disimpan di `platforms/Android/refs` (dokumentasi desain, belum menjadi aplikasi Android).

#### Musik & Library
- Katalog **YouTube Music real** melalui bridge: pencarian, streaming audio lokal, halaman artis, album, lirik, dan discover.
- Halaman **Home** dengan hero top-3 track paling sering diputar, fallback kurasi viral, recent tracks, dan rekomendasi.
- Pencarian multi-tab **All / Songs / Artists / Albums / Playlists** dengan filter kategori musik.
- **Global Search Popup** dengan debounce dan pencarian *search-as-you-type*.
- **Fuse.js fuzzy search lokal** untuk toleransi typo:
  - `threshold: 0.35`, `ignoreLocation: true`, `minMatchCharLength: 2`.
  - Bobot `title` 0.6, `artist` 0.3, `album` 0.1.
  - Index maksimal 3.000 track, dibangun lazy, dedupe berdasarkan `id`/`videoId`, dan filter kategori.
  - Hasil fuzzy digabung di depan hasil bridge; track yang sama memakai record bridge yang lebih lengkap.
  - Jika bridge gagal/offline, hasil fuzzy lokal tetap ditampilkan.
- Library lokal dengan filter track resmi, penghapusan track, dan riwayat pemutaran.
- **Import playlist Spotify / YouTube Music** via URL dengan modal pencocokan track dan skeleton cover.
- Playlist **Lagu yang Disukai** otomatis: dibuat saat track pertama disukai, disinkronkan, memakai cover vector heart, dan dihapus otomatis saat kosong.
- Playlist grid dengan **Acak Urutan** (Fisher-Yates, dijamin berubah untuk >= 2 track), drag-and-drop, dan tombol naik/turun.
- **Smart Shuffle** berbasis scene, jarak artis, dan bobot selera; AI catalog enrichment; queue, play next, dan add to queue.
- **Cache audio offline** untuk track yang sudah diputar minimal 3 kali.
- Normalisasi track katalog cloud dan fallback waveform agar track tanpa metadata audio tetap bisa dirender.

#### Audio & DSP
- Engine audio **dual-deck** berbasis Web Audio API + `HTMLAudioElement` dengan crossfade mulus dan sinkronisasi progres antar-deck.
- **10-band equalizer** interaktif dengan preset akustik.
- **Slowed + Reverb**, playback speed, pitch, volume, dan silence trimming.
- **Vocal-Off Karaoke Mode** dengan AudioWorklet (`karaoke-worklet.js`) dan opsi pemisahan stem AI on-device, termasuk download/status/hapus model karaoke.
- **DJ Mix Transitions**: crossfade bar-synced, EQ swap, volume curve, editor transisi, dan deteksi Camelot key.
- Waveform seekbar, startup behavior (default paused), dan headset auto-pause.
- Posisi lirik mengikuti posisi audio engine secara real-time lewat `requestAnimationFrame` agar tidak drift saat playback.

#### Lirik & UI
- **Lyrics Stage** full-screen dengan koreografi cursor kolaboratif, aurora canvas, dan animasi penutupan terbalik.
- Animasi lirik **60fps** per kata/baris: gradient sweep berbobot karakter, spring focus, micro-lift, click-to-seek, offset, alignment, font, dan drawer Up Next.
- **Robot Eyes** play/pause icon dengan physics state machine (sleep, surprise, vibe) dan toggle di Settings.
- Personalisasi tampilan: **Dark / Light / AMOLED / System**, Liquid Glass / Solid / High Contrast, accent color picker, dan kontrol `TickStepper`.
- **10 bahasa UI** dengan default **Bahasa Indonesia**, plus prompt restart saat bahasa diganti.
- Komponen visual: shimmer/liquid image, playlist cover artwork, glass select/checkbox, toast, modal, dan lightbox QR.
- Layout Community dengan Global Chat tetap di kiri dan FAQ/Bug Report scroll independen di kanan.

#### Akun, Profil & Komunitas
- **Firebase Authentication + OTP 6 digit** melalui Google Apps Script, dengan fallback lokal PBKDF2 dan cache sesi offline.
- Profil pengguna, klaim/lepas username, email permanen, avatar ImageKit, serta cooldown 7 hari (foto), 14 hari (display name), dan 30 hari (username).
- **Listening Tiers** `Bronze` sampai `GOD` plus badge `ADMIN`, timer mendengarkan aktif, streak, kurva 7D/30D/1Y, dan bar genre Music Taste.
- **Global Chat realtime** multi-channel (`#general`, `#synthwave-room`, `#audio-gear`) dengan cooldown 120 detik per akun.
- Halaman Community berisi FAQ dan Bug Report di samping chat.
- **Cloud sync** untuk profil, favorit, playlist, play history, taste profile, total listening, daily listening history, track play counts, dan user settings.
- Halaman **Support Me** dengan QRIS, SociaBuzz, dan PayPal plus lightbox QR; halaman About Developer.
- **Cloudflare Worker AI** (`cloud/nyrplay-ai`) dengan autentikasi Firebase ID token, rate/daily quota, OpenRouter Nemotron sebagai primary, Gemini fallback, dan proxy upload avatar ImageKit.

#### Keamanan & Moderasi
- **Badwords engine TypeScript** dengan normalisasi, deteksi leet, collapse karakter, weighted Levenshtein, kemiripan konsonan, whitelist, dan cache per kata.
- Kategori badwords: `profanity`, `hate_speech`, `sexual`, `violence`, `harassment`, `spam`, dan `reserved`.
- Filter badwords diterapkan pada **display name**, **username**, **password** (register, setup, dan edit profil), serta **Global Chat** (pesan masuk dan keluar). Chat tidak memakai kategori `reserved` agar istilah admin/support tetap aman.
- **Firestore rules**: email immutable, cooldown 7/14/30 hari, update track hanya Admin, validasi string aman, batas total listening, dan validasi map settings.
- **RTDB rules**: cooldown 120 detik per `auth.uid` dengan atomic multi-path write, field email dilarang, sanitasi `< >` / `javascript:` / `data:text/html`, avatar wajib `https://`, dan badge `ADMIN` dibatasi ke email admin.
- Secrets tetap di luar repo: `.env*`, service account, private key, database lokal, dan artefak build diabaikan oleh `.gitignore`.
- AI Worker memverifikasi Firebase ID token dan membatasi quota per pengguna sebelum meneruskan request ke provider AI.

#### Teknis & Quality
- TypeScript strict check, Vitest, Python unittest, Cargo check, dan test Cloudflare Worker tersedia di repo.
- **155 test Vitest** pada 20 file, termasuk test fuzzy search, badwords, playlist shuffle, playback sync, Firebase service, auth, OTP, dan karaoke DSP.
- Pipeline build: `bundle:backend` (PyInstaller) dan `build:desktop` (Tauri NSIS/MSI).
- Lockfile ganda: `package-lock.json` untuk npm dan `bun.lock` untuk Bun.
- Performance fuzzy search: index 3.000 track, sekitar **27 ms per pencarian** pada benchmark lokal.

### Diubah
- Pencarian typo-tolerant dipindahkan dari **Meilisearch** ke **Fuse.js lokal** yang gratis, ringan, tanpa server, dan tetap mendukung pencarian real-time.
- Sinkronisasi settings akun sekarang **change-only** dan account-scoped: settings di-merge saat login, tidak menimpa pengaturan lokal secara agresif, dan baseline cloud dipakai agar login tidak memicu upload ulang.
- Statistik mendengarkan disinkronkan per bucket 20 detik, termasuk daily listening history dan track play counts; total listening memakai batas baru yang konsisten dengan Firestore rules.
- Kebijakan cache offline berubah menjadi hanya track yang sudah diputar minimal 3 kali.
- Animasi lirik diubah dari update periodik menjadi sinkronisasi `requestAnimationFrame` agar progress dan highlight tetap akurat.
- Layout Community diubah dari dua kolom sticky menjadi Global Chat fixed di kiri dan konten FAQ/Bug Report scroll di kanan.
- Window utama tidak lagi transparan dan tidak lagi memanggil `maximize()` terpisah; fullscreen ditangani langsung untuk menghindari bug compositing WebView2.
- Track dari katalog cloud dinormalisasi saat dibaca (category, waveform, chord notes, lyrics, plays, bpm, year, addedAt) agar field audio/UI tidak undefined.
- Validasi accent hex diperketat: hanya 3 atau 6 digit hex yang valid.
- `shuffleTrackIds` menjamin urutan berubah untuk playlist >= 2 track, bukan sekadar mengembalikan urutan yang sama.
- Installer Windows dibangun ulang dan disalin ke Publisher Web pada path `apps/bundle/nsis` dan `apps/bundle/msi`.

### Dihapus
- Dependency, service, helper, import, dan env **Meilisearch**:
  - package `meilisearch`
  - `src/lib/meiliSearch.ts`
  - `VITE_MEILISEARCH_URL`, `VITE_MEILISEARCH_API_KEY`, `VITE_MEILISEARCH_INDEX`
  - notice "Meilisearch offline" di UI
  - folder `meilisearch-main/`
- Folder sumber mentah badwords hasil unduhan GitHub di root project. Kamus hasil generate tetap disimpan di `src/lib/badwords/generatedDictionary.ts`; regenerasi memerlukan sumber tersebut diunduh ulang.

### Diperbaiki
- Layar hitam WebView2 setelah maximize/fullscreen pada window transparan.
- Renderer crash tanpa jejak: sekarang ditangkap Error Boundary dan dicatat ke `shell.log`.
- Crash waveform saat track cloud tidak memiliki `waveform`.
- Thumbnail/cover lama masih tampil saat track berubah; cover sekarang di-key dengan `id + cover`.
- Drift dan lag animasi lirik saat playback.
- Overlap layout Global Chat dan konten Community.
- Shuffle playlist yang kadang menghasilkan urutan sama.
- Settings akun yang tampak reset setelah logout/login.
- Bypass badwords pada display name, username, password, dan Global Chat.
- Track cloud yang kehilangan field audio penting setelah dibaca dari Firestore.
- Validasi accent color yang menerima hex tidak valid.
- Sinkronisasi total listening yang sebelumnya bisa tertahan/melebihi batas rules.

### Verifikasi Rilis
- `npx tsc --noEmit` — lolos, 0 error.
- `npx vitest run` — **155/155 test lolos** (20 file).
- `npm run build:web` — sukses.
- `npm run bundle:backend` — sukses, build backend `pkg-85186662aafd5d9e`.
- `npm run build:desktop` — sukses.
- Installer terverifikasi:
  - `NyrPlay_0.1.0_x64-setup.exe` (NSIS, 68,99 MB)
  - `NyrPlay_0.1.0_x64_en-US.msi` (MSI, 70,83 MB)

### Catatan & Keterbatasan
- Fuse.js hanya mengenali track yang sudah pernah dimuat (library atau hasil bridge). Track remote yang benar-benar baru tetap ditemukan melalui bridge, lalu masuk ke index fuzzy untuk pencarian berikutnya.
- Index fuzzy dibatasi 3.000 track untuk menjaga performa; track lama akan tereliminasi secara FIFO.
- Target utama adalah Windows x64. Konfigurasi macOS `.dmg` tersedia, tetapi belum divalidasi di hardware macOS.
- Deployment production Firebase rules, Cloudflare Worker, dan Google Apps Script OTP masih merupakan langkah operasional terpisah; Firebase App Check direkomendasikan sebelum rilis publik.
- Folder `platforms/Android/refs` hanya referensi desain; belum ada aplikasi Android yang dibangun dari folder tersebut.
