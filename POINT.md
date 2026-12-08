# 📊 Status Progres Proyek NyrPlay (`POINT.md`)

Dokumen ini merangkum progres keseluruhan pengembangan **NyrPlay** hingga saat ini—mencakup arsitektur yang sudah terpasang, daftar fitur yang sudah berfungsi, hasil pengujian terkini, serta langkah tersisa sebelum rilis publik v1.0.

---

## 1. Ringkasan Arsitektur Saat Ini

NyrPlay berjalan dengan arsitektur **4-layer** terpisah dan saling terintegrasi:

1. **Frontend Desktop/Web ([`src/`](src)):** React 19 + TypeScript + Tailwind CSS + Motion + Web Audio DSP Engine (`SynthAudioEngine`) + Vitest test suite.
2. **Native Desktop Shell ([`src-tauri/`](src-tauri)):** Tauri 2 (Rust) untuk manajemen window, enkapsulasi sidecar backend Python, loading `.env`, serta command native seperti `restart_app` dan manajemen window.
3. **Local Python Bridge ([`backend/nyrplay_bridge/`](backend/nyrplay_bridge)):** HTTP service lokal (`127.0.0.1:8797`), database SQLite WAL (`nyrplay.db`), autentikasi lokal PBKDF2, integrasi `ytmusicapi`, playlist importer (Spotify & YouTube Music), AI recommender, ImageKit avatar upload, dan pemrosesan karaoke stem.
4. **Cloud & Keamanan:**
   - **Firebase Authentication + Google Apps Script OTP** ([`scripts/google-otp/Code.gs`](scripts/google-otp/Code.gs))
   - **Cloud Firestore** ([`firestore.rules`](firestore.rules)) untuk sinkronisasi profil, favorit, playlist, histori, listening duration, dan username
   - **Firebase Realtime Database** ([`database.rules.json`](database.rules.json)) untuk Global Chat real-time dan cooldown anti-spam
   - **Cloudflare AI Worker** ([`cloud/nyrplay-ai/`](cloud/nyrplay-ai)) sebagai proxy aman menuju OpenRouter / Gemini tanpa membocorkan API key di sisi klien

---

## 2. Fitur yang Sudah Selesai & Berfungsi

### A. Playback, Queue & Audio DSP
- **Audio Engine & Playback Sync:** Kontrol Play/Pause, Next, Previous (`playPrev` tanpa bug icon desync), Seekbar, Volume, dan Repeat (`off` / `all` / `one`).
- **Tanpa Autoplay Startup:** Aplikasi default start dalam kondisi `paused` (`startupBehavior: 'paused'`) agar tidak langsung memutar lagu saat baru dibuka, dan tombol Play pertama langsung memuat stream track dengan mulus.
- **Smart Shuffle:** Pemilihan lagu berikutnya mempertimbangkan relevansi artist, vibe, serta dukungan pengayaan katalog AI agar perpindahan lagu tetap nyambung.
- **Audio DSP:** Equalizer 10-band + preset, kontrol Speed & Pitch (*Slowed + Reverb*), Karaoke Mode (vocal suppression + AudioWorklet + opsional AI stem separation), serta **DJ Mix Transitions** per playlist.

### B. Discovery, Search, Koleksi & Playlist
- **Top 3 Most-Played Banner (Beranda):** Menampilkan Top 3 lagu paling sering diputar oleh pengguna (atau fallback lagu hits populer saat akun masih baru).
- **Search Engine & Dropdown:** Pencarian responsif (*SpotifySearchBar*), menampilkan lagu lokal di library maupun hasil YTM/online, hasil tidak hilang setelah keluar/pindah halaman dengan rapi, dan kategori jelajahi berisi lagu hits Indonesia & Barat.
- **Auto-Managed Playlist "Lagu yang Disukai":** Menyukai lagu otomatis membuat dan mengisi playlist *Lagu yang Disukai* dengan cover vektor hati minimalis; menghapus semua favorit (`0` lagu tersisa) otomatis menghapus playlist tersebut.
- **Spotify & YouTube Music Playlist Import:** Impor playlist dari URL dengan modal loading terkunci selama proses, pemetaan lagu akurat, serta tampilan skeleton cover elegan untuk playlist tanpa cover.
- **Manajemen Playlist Penuh:** Buat, edit metadata/cover, urutkan track (drag-and-drop), tambah/hapus track, dan hapus playlist.

### C. Pengalaman Visual, Lirik & Animasi
- **Halaman Lirik (`LyricsPage` + `LyricsCollabStage`):**
  - Animasi masuk multiplayer dua kursor yang berurutan: kursor muncul → membentuk latar `#212121` → memunculkan gelombang aurora → menyusun elemen UI satu per satu.
  - Animasi keluar kebalikan persis (*reverse*): elemen UI dibongkar → aurora ditarik → backdrop `#212121` menghilang mulus tanpa cut hitam mendadak.
  - **Tone-Reactive Aurora:** Gelombang aurora lembut berwarna aksen bergerak mengikuti audio saat play, bertransisi menjadi light orbs melayang saat pause, tanpa menabrak kontras tombol aksen.
- **Robot Eyes Play/Pause Icon:** Mata robot lonjong vertikal yang animasinya nyambung (*continuous state machine*: tidur bernafas saat pause, ekspresi terkejut saat bangun, dan vibing saat musik berjalan), disertai toggle ON/OFF di *Pengaturan → Animasi*.
- **Transisi Halaman & Komponen Halus:** Perpindahan antar halaman menggunakan transisi ringan (`opacity`) yang menjaga posisi `FixedPageHeader`, **Komunitas** (Grid + Sticky Global Chat), dan **Pengaturan** (Flex + Sticky Sidebar) bebas dari tumpang tindih; modal QR Support Me memakai Portal agar selalu center penuh.
- **Animasi Halaman Profile:** Staggered entrance kartu statistik, animasi naik/berdiri pada pilar grafik *Listening Activity Curve* saat pertama dibuka maupun saat berganti mode `7D` / `30D` / `1Y`, dan animasi pengisian bar *Music Taste Profile*.

### D. Akun, Tiers, Komunitas, Bahasa & Support Me
- **Listening Tiers & Waktu Dengar Aktif:** Menghitung durasi dengar aktif (waktu pause tidak dihitung) tersimpan ke cloud, menentukan 9 tier (`Bronze`, `Silver`, `Gold`, `Platinum`, `Diamond`, `Master`, `Pro`, `GrandMaster`, `GOD`) lengkap dengan modal panduan tier serta status `ADMIN` bermahkota untuk `nyrven.project@gmail.com`.
- **Realtime Global Chat:** Terhubung ke Firebase RTDB dengan 3 channel (`#general`, `#synthwave-room`, `#audio-gear`), layout bubble kanan/kiri, tampilan khusus Admin, hanya menampilkan avatar, display name, tier, dan isi pesan (tanpa bocor email).
- **Pengaturan & Multi-Bahasa (10 Bahasa):** Default **Bahasa Indonesia** (+ Inggris, Jepang, Korea, Mandarin, Spanyol, Prancis, Jerman, Arab, Portugis) dengan dialog konfirmasi restart otomatis; gesture/drag seekbar pada kontrol `TickStepper`; bagian *About Nyrven*; dan halaman **Support Me** (QRIS, SociaBuzz, PayPal + modal zoom QR).
- **Pembersihan Auth:** Fitur *Switch Account* dihapus agar alur akun ringkas cukup melalui *Sign Out*.

### E. Keamanan & Anti-Abuse (Frontend + Server Rules)
- **Global Chat Anti-Spam (`database.rules.json`):** Jeda wajib **120 detik (2 menit) per akun** (`chat_cooldowns/$uid`) menggunakan write atomik + server timestamp, pemblokiran HTML/script (`< >`, `javascript:`, `data:text/html`), dan validasi URL avatar `https://`.
- **Profile Cooldowns & Email Permanen (`firestore.rules` + UI):**
  - Foto Profil: maksimal **1x per 7 hari**
  - Display Name: maksimal **1x per 14 hari**
  - Username: maksimal **1x per 30 hari**
  - Email: **permanen / terkunci** dan ditolak rule jika dimodifikasi
  - Dilengkapi banner peraturan langsung di Edit Profile & Global Chat, pembatasan lonjakan `totalListeningSec`, serta `tracks` update khusus Admin.

---

## 3. Status Verifikasi Terkini

Pemeriksaan terakhir pada codebase menunjukkan seluruh modul inti lulus tanpa error:

- **TypeScript (`npx tsc --noEmit`):** Lolos (`0` error)
- **Frontend Unit Tests (`npx vitest run`):** **17 file test / 137 test lulus** (termasuk test DSP audio, karaoke, shuffle, tiers, cooldowns & sanitizer, liked playlist, i18n, dan Firebase lifecycle)
- **Production Web Build (`npm run build:web`):** Berhasil (`506` modul ter-bundle via Vite)
- **Python Backend (`backend/tests`) & Rust (`src-tauri`):** Terstruktur dan dapat diverifikasi dengan `unittest` serta `cargo check`

---

## 4. Yang Masih Perlu Dilakukan Menuju Rilis v1.0

1. **Deploy Rules Firebase ke Production:**
   Jalankan `npx firebase-tools deploy --only firestore,database --project <project-id>` agar aturan keamanan terbaru di [`firestore.rules`](firestore.rules) dan [`database.rules.json`](database.rules.json) aktif di server live.
2. **Pastikan Secret Cloudflare Worker & OTP Terpasang:**
   Verifikasi `OPENROUTER_API_KEY` dan `GEMINI_API_KEY` pada Worker `cloud/nyrplay-ai` (`npx wrangler secret put`) serta `OTP_SECRET` di Google Apps Script (`Code.gs`).
3. **Aktifkan Firebase App Check (Direkomendasikan sebelum publik):**
   Untuk mencegah penyalahgunaan API key publik lewat pembuatan akun massal otomatis di luar aplikasi resmi.
4. **Build & Uji Installer Final Windows:**
   Jalankan `npm run bundle:backend` lalu `npm run build:desktop`, kemudian uji instalasi bersih dari `.exe` / `.msi` di mesin Windows target (cek playback lokal, YTM stream, auto-update manifest, dan sync cloud live).
5. **macOS Packaging (Opsional / Jika Menarget macOS):**
   Kompilasi dan notarisasi `.dmg` harus dijalankan langsung pada perangkat macOS.
