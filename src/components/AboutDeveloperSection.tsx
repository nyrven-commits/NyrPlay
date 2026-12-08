import React, { useState } from 'react';
import { motion } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';
import { IMAGES } from '../data/catalog';
import { api } from '../lib/api';
import { openExternal } from '../lib/desktop';

const ENGINEERING_STACK = [
  {
    icon: 'desktop_windows',
    badge: 'Desktop Shell',
    title: 'Tauri v2 + Rust',
    desc: 'Native process lifecycle, bridge supervision, WASAPI & IPC rendah latensi tanpa beban Chromium penuh.',
  },
  {
    icon: 'graphic_eq',
    badge: 'Studio DSP',
    title: 'Web Audio + ONNX AI',
    desc: 'Equalizer 10-band, Mix Engine beat-curve, Silence Trim, & pemisahan vokal Karaoke berbasis UVR-MDX-NET.',
  },
  {
    icon: 'psychology',
    badge: 'Curation Core',
    title: 'Gemini + NVIDIA AI',
    desc: 'Smart Shuffle kohesif berbasis scene & vibe lagu serta ekspansi katalog otomatis tersaring ketat.',
  },
  {
    icon: 'auto_awesome',
    badge: 'Visual Language',
    title: 'Liquid Glass 2.0',
    desc: 'Transparansi adaptif berbasis sampul album, tema aksen dinamis penuh, & animasi 60fps yang mulus.',
  },
];

const CRAFTSMANSHIP_PILLARS = [
  {
    icon: 'equalizer',
    title: 'Studio Playback & DJ Mix',
    desc: 'Kurva transisi perpindahan lagu kustom per pasangan lagu, crossfade halus, dan auto-trim intro/outro hening.',
  },
  {
    icon: 'mic_off',
    title: 'AI Karaoke Stage',
    desc: 'Pemrosesan stem instrumental khusus per lagu pilihan dengan fade perpindahan 3 detik tanpa mengunci CPU.',
  },
  {
    icon: 'shuffle',
    title: 'Spotify-Grade Smart Shuffle',
    desc: 'Menjaga kohesi bahasa, genre, BPM, dan anti-clustering artis agar urutan lagu selalu terasa nyambung.',
  },
  {
    icon: 'shield_lock',
    title: 'Privacy-First & Zero Ads',
    desc: 'Tidak ada iklan, tidak ada pelacakan komersial, dan seluruh library & preferensi tetap aman di perangkatmu.',
  },
];

export const AboutDeveloperSection: React.FC = () => {
  const {
    tracks,
    playlists,
    audio,
    appearance,
    karaokeModel,
    pushToast,
    setSettingsTab,
    navigate,
  } = useNyrPlay();

  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCheckUpdates = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const res = await api.updateCheck();
      if (res?.updateAvailable) {
        pushToast(
          'Pembaruan Tersedia',
          `NyrPlay ${res.latest} tersedia (${res.source}).`,
          'info'
        );
        if (res.releaseUrl) {
          void openExternal(res.releaseUrl);
        }
      } else {
        pushToast(
          'NyrPlay V1.0 Terbaru',
          'Kamu sudah menjalankan rilis Nyrven build paling baru.',
          'success'
        );
      }
    } catch {
      pushToast(
        'NyrPlay V1.0 Aktif',
        'Tidak dapat menjangkau server update saat ini; aplikasi berjalan normal.',
        'info'
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleCopyDiagnostics = async () => {
    const summary = [
      'NyrPlay Desktop V1.0 (by Nyrven / Muhammad Sheva Raditya)',
      `Library Tracks: ${tracks.length}`,
      `Playlists: ${playlists.length}`,
      `Audio Sample Rate: ${audio.sampleRate}`,
      `Theme Mode: ${appearance.themeMode} (${appearance.accentColor})`,
      `Karaoke AI Model: ${karaokeModel.installed ? karaokeModel.modelName : 'Belum diunduh'}`,
    ].join('\n');
    try {
      await navigator.clipboard?.writeText(summary);
      pushToast('Info Sistem Disalin', 'Ringkasan build NyrPlay berhasil disalin.', 'info');
    } catch {
      pushToast('Gagal Menyalin Info', 'Clipboard tidak tersedia.', 'warning');
    }
  };

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Studio & Developer Hero Card */}
      <section className="p-6 lg:p-7 rounded-2xl liquid-glass border border-white/15 relative overflow-hidden flex flex-col gap-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 w-80 h-80 rounded-full blur-3xl opacity-80"
          style={{
            background:
              'radial-gradient(circle, color-mix(in srgb, var(--nyr-accent, #7C3AED) 28%, transparent) 0%, transparent 72%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, currentColor 1px, transparent 0)',
            backgroundSize: '22px 22px',
          }}
        />

        <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 min-w-0">
            <div
              className="w-20 h-20 rounded-2xl border flex items-center justify-center shrink-0 shadow-xl"
              style={{
                background: 'color-mix(in srgb, var(--nyr-accent, #7C3AED) 22%, rgba(16,13,22,0.85))',
                borderColor: 'color-mix(in srgb, var(--nyr-accent-glow, #A476FF) 45%, transparent)',
              }}
            >
              <img
                src={IMAGES.avatarNyrven}
                alt="Nyrven emblem"
                referrerPolicy="no-referrer"
                className="w-12 h-12 object-contain"
              />
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/35 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                  Founder &amp; Lead Architect
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 font-mono text-mono-sm text-emerald-600 dark:text-emerald-300">
                  NyrPlay V1.0 • Build Aktif
                </span>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface leading-tight">
                  Nyrven
                </h2>
                <span className="font-title text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Muhammad Sheva Raditya
                </span>
              </div>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-2xl leading-relaxed">
                Merancang pemutar musik desktop yang cepat, bersih, dan bertenaga studio—memadukan pemutaran Hi-Res, AI Karaoke, kurva DJ Mix, dan kurasi cerdas dalam antarmuka Liquid Glass 2.0 tanpa gangguan iklan.
              </p>
            </div>
          </div>
        </div>

        {/* Action Strip */}
        <div className="relative z-10 flex flex-wrap items-center gap-3 pt-2 border-t border-black/10 dark:border-white/10">
          <motion.button
            whileTap={{ scale: 0.98 }}
            type="button"
            disabled={checkingUpdate}
            onClick={() => void handleCheckUpdates()}
            className="px-5 py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md font-semibold hover:brightness-110 disabled:opacity-65 inline-flex items-center gap-2 transition-all shadow-lg"
          >
            <span
              className={`material-symbols-outlined text-title-md ${
                checkingUpdate ? 'animate-spin' : ''
              }`}
            >
              {checkingUpdate ? 'sync' : 'system_update_alt'}
            </span>
            <span>{checkingUpdate ? 'Memeriksa Update...' : 'Check for Updates'}</span>
          </motion.button>

          <button
            type="button"
            onClick={() => void openExternal('https://nyrven.dev')}
            className="px-5 py-2.5 rounded-full bg-black/5 dark:bg-dark-surface-container-high/80 border border-black/10 dark:border-white/15 hover:border-dark-primary/45 font-label text-label-md text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-2 transition-colors"
          >
            <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
              public
            </span>
            <span>nyrven.dev</span>
            <span className="material-symbols-outlined text-label-md opacity-70">open_in_new</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsTab('support')}
            className="px-5 py-2.5 rounded-full bg-black/5 dark:bg-dark-surface-container-high/80 border border-black/10 dark:border-white/15 hover:border-dark-primary/45 font-label text-label-md text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-2 transition-colors"
          >
            <span className="material-symbols-outlined material-symbols-filled text-title-md text-light-primary dark:text-dark-primary">
              volunteer_activism
            </span>
            <span>Support Development</span>
          </button>
        </div>
      </section>

      {/* 4-Card Engineering Stack Bento Grid */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Arsitektur &amp; Teknologi Inti
          </h3>
          <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
            Engineered by Nyrven
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {ENGINEERING_STACK.map((item) => (
            <motion.div
              key={item.title}
              whileHover={{ y: -2 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="p-4 rounded-2xl liquid-glass border border-white/15 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-dark-primary-container/20 border border-dark-primary/35 flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-lg text-light-primary dark:text-dark-primary">
                    {item.icon}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {item.badge}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  {item.title}
                </p>
                <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                  {item.desc}
                </p>
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Bottom Split: Craftsmanship Pillars + Live Build & Runtime Info */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch">
        <div className="xl:col-span-7 p-6 rounded-2xl liquid-glass border border-white/15 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Pilar Kualitas NyrPlay
            </h3>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Release V1.0
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
            {CRAFTSMANSHIP_PILLARS.map((pillar) => (
              <div
                key={pillar.title}
                className="p-4 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex flex-col gap-2"
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
                    {pillar.icon}
                  </span>
                  <span className="font-title text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {pillar.title}
                  </span>
                </div>
                <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                  {pillar.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="xl:col-span-5 p-6 rounded-2xl liquid-glass border border-white/15 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Status Runtime &amp; Build
              </h3>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 font-mono text-[10px] text-emerald-600 dark:text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Live
              </span>
            </div>

            <div className="rounded-xl bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 divide-y divide-black/10 dark:divide-white/10">
              {[
                { label: 'Lagu di Library', value: `${tracks.length} tracks` },
                { label: 'Playlist Lokal', value: `${playlists.length} playlists` },
                { label: 'Audio Pipeline', value: audio.sampleRate },
                { label: 'Tema Aktif', value: `${appearance.themeMode.toUpperCase()} • ${appearance.accentColor}` },
                {
                  label: 'Model Karaoke AI',
                  value: karaokeModel.installed ? 'Terpasang (Siap)' : 'Belum Diunduh',
                },
              ].map((row) => (
                <div key={row.label} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <span className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {row.label}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface truncate">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleCopyDiagnostics()}
              className="py-2.5 px-4 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 hover:border-dark-primary/45 font-label text-label-sm text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <span className="material-symbols-outlined text-label-lg text-light-primary dark:text-dark-primary">
                content_copy
              </span>
              <span>Copy System Info</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('community')}
              className="py-2.5 px-4 rounded-xl bg-dark-primary-container/15 border border-dark-primary/30 hover:bg-dark-primary-container/25 font-label text-label-sm text-light-primary dark:text-dark-primary inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <span className="material-symbols-outlined text-label-lg">forum</span>
              <span>Buka Community</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
