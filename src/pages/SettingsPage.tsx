import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AboutDeveloperSection } from '../components/AboutDeveloperSection';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { RobotEyesIcon } from '../components/RobotEyesIcon';
import { LiquidImage, ShimmerRow } from '../components/Shimmer';
import { SupportMeSection } from '../components/SupportMeSection';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { EQ_PRESETS, IMAGES } from '../data/catalog';
import { LANGUAGE_OPTIONS, type TranslationKey } from '../i18n/translations';
import { api } from '../lib/api';
import type { SettingsTab, ThemePresetId } from '../types/nyrplay';

const SETTINGS_NAV: { id: SettingsTab; labelKey: TranslationKey; icon: string }[] = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: 'palette' },
  { id: 'background', labelKey: 'settings.tab.background', icon: 'blur_on' },
  { id: 'animation', labelKey: 'settings.tab.animation', icon: 'animation' },
  { id: 'audio', labelKey: 'settings.tab.audio', icon: 'speaker' },
  { id: 'equalizer', labelKey: 'settings.tab.equalizer', icon: 'equalizer' },
  { id: 'sound-effects', labelKey: 'settings.tab.sound-effects', icon: 'graphic_eq' },
  { id: 'lyrics', labelKey: 'settings.tab.lyrics', icon: 'lyrics' },
  { id: 'playback', labelKey: 'settings.tab.playback', icon: 'play_circle' },
  { id: 'library', labelKey: 'settings.tab.library', icon: 'folder' },
  { id: 'integrations', labelKey: 'settings.tab.integrations', icon: 'hub' },
  { id: 'language', labelKey: 'settings.tab.language', icon: 'translate' },
];

const EQ_FREQS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

const THEME_PRESETS: {
  id: ThemePresetId;
  name: string;
  dot: string;
  accent: string;
  mode: 'dark' | 'light' | 'amoled';
  bgPack: number;
}[] = [
  { id: 'midnight-violet', name: 'Midnight Violet', dot: 'bg-electric-purple', accent: '#7C3AED', mode: 'dark', bgPack: 0 },
  { id: 'lavender-mist', name: 'Lavender Mist', dot: 'bg-lavender-glow', accent: '#A476FF', mode: 'dark', bgPack: 1 },
  { id: 'obsidian-neon', name: 'Obsidian Neon', dot: 'bg-dark-secondary', accent: '#6366F1', mode: 'amoled', bgPack: 2 },
  { id: 'cyber-aurora', name: 'Cyber Aurora', dot: 'bg-success', accent: '#10B981', mode: 'dark', bgPack: 3 },
];

const ACCENT_SWATCHES = [
  { hex: '#7C3AED', title: 'Electric Purple', cls: 'bg-electric-purple' },
  { hex: '#6366F1', title: 'Indigo Violet', cls: 'bg-indigo-500' },
  { hex: '#A476FF', title: 'Lavender Glow', cls: 'bg-lavender-glow' },
  { hex: '#10B981', title: 'Cyber Emerald', cls: 'bg-success' },
  { hex: '#F59E0B', title: 'Amber Glow', cls: 'bg-warning' },
];

const BG_PACKS = [
  { name: 'Midnight Nebula', img: IMAGES.albumLostInDreams, aura: 'from-violet-600/45 via-sky-400/20 to-transparent' },
  { name: 'Violet Eclipse', img: IMAGES.albumEclipse, aura: 'from-pink-500/45 via-purple-500/25 to-transparent' },
  { name: 'Neon Horizon', img: IMAGES.albumNeonLights, aura: 'from-cyan-400/45 via-fuchsia-500/25 to-transparent' },
  { name: 'Aurora Mist', img: IMAGES.albumBetterDays, aura: 'from-emerald-400/45 via-violet-400/25 to-transparent' },
];

const GlassSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-white/20 transition-colors duration-instant-feedback ${
      checked ? 'bg-dark-primary-container' : 'bg-black/20 dark:bg-dark-surface-container-highest'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 rounded-full shadow-sm transition-transform duration-instant-feedback ${
        checked
          ? 'translate-x-6 bg-dark-on-primary-container'
          : 'translate-x-1 bg-white dark:bg-dark-on-surface'
      }`}
    />
  </button>
);

const TickStepper: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  prefix?: string;
  unit?: string;
  signed?: boolean;
  onChange: (val: number) => void;
}> = ({ label, value, min, max, step, decimals = 0, prefix = '', unit = '', signed = false, onChange }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const ticks = 25;
  const pct = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const activeIndex = Math.round(pct * (ticks - 1));

  const formatNum = (val: number) => {
    const fixed = val.toFixed(decimals);
    const sign = signed && val > 0 ? '+' : '';
    return `${prefix}${sign}${fixed}${unit}`;
  };

  const snapValue = (raw: number) => {
    const clamped = Math.min(max, Math.max(min, raw));
    const stepped = Math.round((clamped - min) / step) * step + min;
    const rounded = Math.round(Math.min(max, Math.max(min, stepped)) * Math.pow(10, decimals)) / Math.pow(10, decimals);
    onChange(rounded);
  };

  const clampStep = (delta: number) => {
    snapValue(value + delta);
  };

  const applyClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    snapValue(min + ratio * (max - min));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-title text-label-lg text-light-on-surface dark:text-dark-on-surface">{label}</span>
        <span className="font-mono text-mono-sm text-dark-primary tabular-nums">{formatNum(value)}</span>
      </div>

      {/* Gesture-enabled interactive track: drag, click, horizontal/vertical wheel scroll, or arrow keys */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={(e) => {
          draggingRef.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          applyClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) applyClientX(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onWheel={(e) => {
          e.preventDefault();
          const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
          if (Math.abs(delta) < 1) return;
          clampStep(delta > 0 ? step : -step);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            clampStep(step);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            clampStep(-step);
          }
        }}
        className="relative py-2 px-1.5 rounded-lg cursor-ew-resize select-none touch-none hover:bg-black/5 dark:hover:bg-white/[0.04] focus:outline-none focus:ring-2 focus:ring-dark-primary/60 transition-colors"
        title="Geser / drag atau scroll kanan-kiri untuk mengubah nilai"
      >
        <div
          className="absolute left-1.5 bottom-0.5 h-[2px] rounded-full bg-dark-primary/70 transition-[width] duration-75"
          style={{ width: `calc(${(pct * 100).toFixed(1)}% - 4px)` }}
          aria-hidden="true"
        />
        <div className="flex items-center justify-between h-5">
          {Array.from({ length: ticks }, (_, i) => {
            const isCenter = i === activeIndex;
            const isFilled = i <= activeIndex;
            const isMajor = i % 6 === 0;
            return (
              <span
                key={i}
                className={`w-[2px] rounded-full transition-all pointer-events-none ${
                  isCenter
                    ? 'h-4.5 bg-dark-primary shadow-[0_0_8px_rgba(210,187,255,0.85)]'
                    : isFilled
                      ? isMajor
                        ? 'h-3 bg-dark-primary/75'
                        : 'h-2.5 bg-dark-primary/45'
                      : isMajor
                        ? 'h-3 bg-light-on-surface/40 dark:bg-dark-on-surface/50'
                        : 'h-2 bg-light-on-surface/20 dark:bg-dark-on-surface/25'
                }`}
              />
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => clampStep(-step)}
          className="w-10 h-8 rounded-md bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/10 text-light-on-surface dark:text-dark-on-surface hover:bg-dark-surface-bright font-title text-title-md flex items-center justify-center"
        >
          −
        </button>
        <span className="px-3 h-8 rounded-md bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/10 font-mono text-label-sm text-light-on-surface dark:text-dark-on-surface flex items-center justify-center tabular-nums">
          {formatNum(value)}
        </span>
        <button
          type="button"
          onClick={() => clampStep(step)}
          className="w-10 h-8 rounded-md bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/10 text-light-on-surface dark:text-dark-on-surface hover:bg-dark-surface-bright font-title text-title-md flex items-center justify-center"
        >
          +
        </button>
      </div>
    </div>
  );
};

export const SettingsPage: React.FC = () => {
  const {
    settingsTab,
    setSettingsTab,
    appearance,
    updateAppearance,
    audio,
    updateAudio,
    applyEqPreset,
    applyFxMode,
    lyrics,
    updateLyrics,
    playback,
    updatePlayback,
    library,
    updateLibrary,
    addWatchedFolder,
    removeWatchedFolder,
    scanLibraryFolders,
    isScanningLibrary,
    integrations,
    updateIntegrations,
    importLocalFiles,
    importPlaylistFromUrl,
    isImportingPlaylist,
    setOutputDeviceId,
    t,
    changeLanguageAndRestart,
    resetAllSettings,
    currentTrack,
    tracks,
    playlists,
    navigate,
    profile,
    setActiveModal,
    showAlert,
    pushToast,
    karaokeModel,
    karaokeReadyIds,
    karaokeActiveJob,
    isTrackKaraokeReady,
    refreshKaraokeModelStatus,
    refreshKaraokeLibrary,
    deleteKaraokeModel,
    startKaraokeProcessForTrack,
    cancelKaraokeProcess,
    deleteKaraokeStem,
    playTrackInKaraoke,
  } = useNyrPlay();

  const importProfileRef = useRef<HTMLInputElement | null>(null);
  const folderPickerRef = useRef<HTMLInputElement | null>(null);
  const [newFolderPath, setNewFolderPath] = useState('');
  const [draggingBandIdx, setDraggingBandIdx] = useState<number | null>(null);
  const [robotPreviewPlaying, setRobotPreviewPlaying] = useState(false);
  const [outputDevices, setOutputDevices] = useState<Array<{ deviceId: string; label: string }>>([
    { deviceId: 'default', label: 'System Default Audio' },
  ]);
  const [bridgeStatus, setBridgeStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [bridgeLatencyMs, setBridgeLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    if (settingsTab !== 'audio') return;
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return;
    md.enumerateDevices()
      .then((list) => {
        const outs = list
          .filter((d) => d.kind === 'audiooutput' && d.deviceId)
          .map((d, i) => ({
            deviceId: d.deviceId,
            label: d.label || (d.deviceId === 'default' ? 'System Default Audio' : `Audio Output ${i + 1}`),
          }));
        if (outs.length > 0) {
          setOutputDevices(outs);
        }
      })
      .catch(() => {});
  }, [settingsTab]);

  useEffect(() => {
    if (settingsTab !== 'integrations') return;
    const t0 = performance.now();
    api
      .health()
      .then(() => {
        setBridgeStatus('ok');
        setBridgeLatencyMs(Math.round(performance.now() - t0));
      })
      .catch(() => {
        setBridgeStatus('error');
        setBridgeLatencyMs(null);
      });
  }, [settingsTab]);

  const activePresetLabel =
    THEME_PRESETS.find((preset) => preset.id === appearance.themePreset)?.name ?? 'Custom Theme';

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (settingsTab === 'playback') {
      void refreshKaraokeModelStatus();
      void refreshKaraokeLibrary();
    }
  }, [settingsTab, refreshKaraokeModelStatus, refreshKaraokeLibrary]);

  const handleExportProfile = () => {
    const payload = JSON.stringify({ appearance, audio, lyrics, playback }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nyrplay-midnight-glass-profile.json';
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Theme Profile Exported', 'Saved nyrplay-midnight-glass-profile.json', 'success');
  };

  const handleImportProfileFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed.appearance) updateAppearance(parsed.appearance);
        if (parsed.audio) updateAudio(parsed.audio);
        if (parsed.lyrics) updateLyrics(parsed.lyrics);
        if (parsed.playback) updatePlayback(parsed.playback);
        pushToast('Profile Imported', `Loaded settings from ${file.name}`, 'success');
      } catch {
        pushToast('Invalid Profile JSON', 'Please choose a valid NyrPlay JSON export.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const segBtn = (active: boolean) =>
    active
      ? 'flex-1 min-w-fit whitespace-nowrap py-2.5 px-3.5 rounded-md bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm shadow text-center transition-colors'
      : 'flex-1 min-w-fit whitespace-nowrap py-2.5 px-3.5 rounded-md bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface font-label text-label-sm text-center transition-colors';

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[8.25rem] lg:pt-[7.5rem] pb-10 flex flex-col gap-6">
      {/* Fixed Settings Title + Subtitle Header */}
      <FixedPageHeader className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {t('settings.title')}
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t('settings.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-gutter-md shrink-0">
          <button
            type="button"
            onClick={() =>
              showAlert({
                title: 'Reset All NyrPlay Settings?',
                description: 'This restores Appearance, Equalizer, Sound Effects, and Playback preferences to V1.0 defaults.',
                confirmLabel: 'Reset Defaults',
                destructive: true,
                onConfirm: resetAllSettings,
              })
            }
            className="px-4 py-2 rounded-lg liquid-glass border border-white/15 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
          >
            Reset to Default
          </button>
          <WindowHeaderControls />
        </div>
      </FixedPageHeader>

      <div className="flex flex-col md:flex-row items-start gap-6 min-w-0">
        {/* Column 1: Sticky Settings Categories + Active Profile */}
        <aside
          className="w-full md:w-56 lg:w-64 md:shrink-0 md:sticky md:top-[8.25rem] lg:top-[7.5rem] md:max-h-[calc(100vh-15.5rem)] md:overflow-y-auto md:pr-1 flex flex-col gap-4"
        >
          <div className="p-4 rounded-xl liquid-glass border border-white/15">
            <nav aria-label="Settings categories" className="flex flex-col gap-1">
              {SETTINGS_NAV.map((item) => {
                const active = settingsTab === item.id;
                return (
                  <motion.button
                    key={item.id}
                    type="button"
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => setSettingsTab(item.id)}
                    className={`relative flex items-center gap-3 px-3.5 py-2 rounded-md font-label text-label-md text-left transition-colors ${
                      active
                        ? 'text-dark-on-primary-container'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-dark-surface-container-high/45 hover:text-light-on-surface dark:hover:text-dark-on-surface'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="settingsNavPill"
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        className="absolute inset-0 rounded-md bg-dark-primary-container/90 shadow-md"
                      />
                    )}
                    <span className="relative z-10 material-symbols-outlined text-title-md">{item.icon}</span>
                    <span className="relative z-10">{t(item.labelKey)}</span>
                  </motion.button>
                );
              })}

              <div className="my-1 border-t border-black/10 dark:border-white/10" />

              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setSettingsTab('about-nyrven')}
                className={`relative flex items-center justify-between px-3.5 py-2 rounded-md font-label text-label-md text-left transition-colors ${
                  settingsTab === 'about-nyrven'
                    ? 'text-dark-on-primary-container'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-dark-surface-container-high/45'
                }`}
              >
                {settingsTab === 'about-nyrven' && (
                  <motion.span
                    layoutId="settingsNavPill"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                    className="absolute inset-0 rounded-md bg-dark-primary-container/90 shadow-md"
                  />
                )}
                <span className="relative z-10 flex items-center gap-3">
                  <span
                    className={`material-symbols-outlined text-title-md ${
                      settingsTab === 'about-nyrven' ? 'text-dark-on-primary-container' : 'text-dark-primary'
                    }`}
                  >
                    code
                  </span>
                  <span>About Nyrven</span>
                </span>
                <span
                  className={`relative z-10 font-mono text-mono-sm ${
                    settingsTab === 'about-nyrven' ? 'text-dark-on-primary-container' : 'text-dark-primary'
                  }`}
                >
                  V1.0
                </span>
              </motion.button>

              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setSettingsTab('support')}
                className={`relative flex items-center justify-between px-3.5 py-2 rounded-md font-label text-label-md text-left transition-colors ${
                  settingsTab === 'support'
                    ? 'text-dark-on-primary-container'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-dark-surface-container-high/45'
                }`}
              >
                {settingsTab === 'support' && (
                  <motion.span
                    layoutId="settingsNavPill"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                    className="absolute inset-0 rounded-md bg-dark-primary-container/90 shadow-md"
                  />
                )}
                <span className="relative z-10 flex items-center gap-3">
                  <span
                    className={`material-symbols-outlined text-title-md ${
                      settingsTab === 'support' ? 'text-dark-on-primary-container material-symbols-filled' : 'text-pink-400'
                    }`}
                  >
                    volunteer_activism
                  </span>
                  <span>Support Me</span>
                </span>
                <span
                  className={`relative z-10 px-1.5 py-0.5 rounded-sm font-mono text-mono-sm ${
                    settingsTab === 'support'
                      ? 'bg-white/20 text-dark-on-primary-container'
                      : 'bg-pink-500/15 text-pink-400'
                  }`}
                >
                  Donate
                </span>
              </motion.button>
            </nav>
          </div>

          <div className="p-4 rounded-xl liquid-glass border border-white/15 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Active Profile
              </span>
              <span className="px-1.5 py-0.5 rounded-sm bg-dark-primary-container/25 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                V1.0
              </span>
            </div>
            <p className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface">{activePresetLabel}</p>
            <input
              ref={importProfileRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => handleImportProfileFile(e.target.files?.[0])}
            />
            <div className="flex items-center gap-gutter-xs pt-1">
              <button
                type="button"
                onClick={() => importProfileRef.current?.click()}
                className="flex-1 py-1.5 rounded bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/10 font-label text-label-sm text-light-on-surface dark:text-dark-on-surface hover:bg-dark-surface-bright"
              >
                Import
              </button>
              <button
                type="button"
                onClick={handleExportProfile}
                className="flex-1 py-1.5 rounded bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/10 font-label text-label-sm text-light-on-surface dark:text-dark-on-surface hover:bg-dark-surface-bright"
              >
                Export
              </button>
            </div>
          </div>
        </aside>

        {/* Column 2: Scrollable Editorial Settings Panels (flows naturally with page scroll) */}
        <div className="flex-1 w-full flex flex-col gap-gutter-lg min-w-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={settingsTab}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col gap-gutter-lg min-w-0"
            >
          {/* 1. APPEARANCE */}
          {settingsTab === 'appearance' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-center">
                <div className="xl:col-span-7 flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Live Appearance Preview
                    </h2>
                    <span className="font-mono text-mono-sm text-dark-primary">1440 × 900</span>
                  </div>
                  <div className="relative rounded-lg overflow-hidden border border-white/15 h-48 flex flex-col justify-between bg-obsidian-deep p-gutter-md">
                    <img
                      src={currentTrack.cover}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover opacity-55 scale-105"
                    />
                    <div className="absolute inset-0 bg-obsidian-deep/20" aria-hidden="true" />
                    <div className="relative z-10 flex items-center justify-between">
                      <span className="px-2.5 py-1 rounded-full bg-dark-surface-container-lowest/70 border border-white/10 font-mono text-mono-sm text-dark-primary">
                        {appearance.themeMode.toUpperCase()} • {appearance.materialStyle}
                      </span>
                      <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                        {appearance.blurIntensity}% Blur
                      </span>
                    </div>
                    <div className="relative z-10 flex gap-3 flex-1 my-2.5">
                      <div className="w-12 rounded-md bg-dark-surface-container-lowest/65 border border-white/10 p-1.5 flex flex-col gap-1.5">
                        <div
                          className="w-4 h-4 rounded-full mx-auto"
                          style={{ backgroundColor: appearance.accentColor }}
                        />
                        <div className="h-1.5 rounded-full bg-dark-primary/70" />
                        <div className="h-1.5 rounded-full bg-white/15" />
                        <div className="h-1.5 rounded-full bg-white/15" />
                      </div>
                      <div
                        className="flex-1 rounded-md liquid-glass border border-white/20 p-3 flex flex-col justify-center items-center text-center gap-1.5"
                        style={{
                          backgroundColor: 'rgba(13, 10, 20, 0.30)',
                          backdropFilter: 'blur(var(--nyr-blur)) saturate(150%)',
                          WebkitBackdropFilter: 'blur(var(--nyr-blur)) saturate(150%)',
                        }}
                      >
                        <img src={IMAGES.logo} alt="NyrPlay" referrerPolicy="no-referrer" className="w-6 h-6 object-contain" />
                        <p className="font-title text-label-lg text-dark-on-surface">Liquid Glass 2.0</p>
                        <p className="font-body text-label-sm text-dark-on-surface-variant">
                          Live preview · {appearance.blurIntensity}% glass blur
                        </p>
                      </div>
                    </div>
                    <div className="relative z-10 h-5 rounded-md bg-dark-surface-container-lowest/70 border border-white/10 px-2.5 flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: appearance.accentColor }}
                      />
                      <div className="flex-1 h-1 rounded-full bg-white/15 overflow-hidden">
                        <div
                          className="w-1/2 h-full"
                          style={{
                            background: `linear-gradient(90deg, ${appearance.accentColor}, #A476FF)`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="xl:col-span-5 flex flex-col gap-gutter-md">
                  <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Theme Presets
                  </h3>
                  <div className="grid grid-cols-2 gap-gutter-md">
                    {THEME_PRESETS.map((preset) => {
                      const active = appearance.themePreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            updateAppearance({
                              themePreset: preset.id,
                              accentColor: preset.accent,
                              themeMode: preset.mode,
                              bgPackIndex: preset.bgPack,
                            })
                          }
                          className={`p-3 rounded-lg text-left flex flex-col gap-1.5 transition-all ${
                            active
                              ? 'bg-dark-primary-container/20 border border-dark-primary'
                              : 'bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className={`w-3 h-3 rounded-full ${preset.dot}`} />
                            {active && <span className="font-mono text-mono-sm text-dark-primary">Active</span>}
                          </div>
                          <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                            {preset.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => pushToast('Theme Applied', `Synced ${appearance.themePreset} across all surfaces.`, 'success')}
                    className="w-full py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 active:scale-95 transition-transform shadow-lg"
                  >
                    Apply Theme Changes
                  </button>
                </div>
              </div>

              {/* Theme Mode, Material, Accent, Radius, Density */}
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-lg">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-xl">
                  <div className="flex flex-col gap-gutter-sm min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Theme Mode
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(['dark', 'light', 'amoled', 'system'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updateAppearance({ themeMode: m })}
                          className={segBtn(appearance.themeMode === m)}
                        >
                          {m === 'amoled' ? 'AMOLED' : m.charAt(0).toUpperCase() + m.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-gutter-sm min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Material Style
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'liquid-glass', label: 'Liquid Glass' },
                          { id: 'solid', label: 'Solid' },
                          { id: 'high-contrast', label: 'High Contrast' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateAppearance({ materialStyle: m.id })}
                          className={segBtn(appearance.materialStyle === m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-gutter-xl pt-1">
                  <div className="flex flex-col gap-gutter-sm min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        Accent Color
                      </h2>
                      <span className="font-mono text-mono-sm text-dark-primary">{appearance.accentColor}</span>
                    </div>
                    <div className="flex items-center gap-gutter-sm pt-1 flex-wrap">
                      {ACCENT_SWATCHES.map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          title={sw.title}
                          aria-label={sw.title}
                          onClick={() => updateAppearance({ accentColor: sw.hex })}
                          className={`w-6 h-6 shrink-0 rounded-full ${sw.cls} transition-transform hover:scale-110 ${
                            appearance.accentColor.toUpperCase() === sw.hex
                              ? 'ring-2 ring-light-on-surface dark:ring-dark-on-surface ring-offset-2 ring-offset-dark-surface-container'
                              : ''
                          }`}
                        />
                      ))}
                      <button
                        type="button"
                        onClick={() => setActiveModal({ type: 'custom-accent' })}
                        className="px-3 py-1.5 shrink-0 rounded-full bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/15 font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary hover:border-dark-primary/50 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-white/30"
                          style={{ background: 'conic-gradient(#FF3B30, #FFCC00, #34C759, #00C7BE, #007AFF, #AF52DE, #FF3B30)' }}
                        />
                        <span>Custom Picker</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-gutter-sm min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Corner Radius
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(['sharp', 'balanced', 'pill'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => updateAppearance({ cornerRadius: r })}
                          className={segBtn(appearance.cornerRadius === r)}
                        >
                          {r.charAt(0).toUpperCase() + r.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-gutter-sm min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      UI Density
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(['compact', 'standard', 'airy'] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => updateAppearance({ uiDensity: d })}
                          className={segBtn(appearance.uiDensity === d)}
                        >
                          {d.charAt(0).toUpperCase() + d.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Glass Optics */}
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-lg">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-xl">
                  <TickStepper
                    label="Blur Intensity"
                    value={appearance.blurIntensity}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAppearance({ blurIntensity: v })}
                  />
                  <TickStepper
                    label="Glass Opacity"
                    value={appearance.glassOpacity}
                    min={10}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAppearance({ glassOpacity: v })}
                  />
                </div>

                <div className="flex flex-col gap-gutter-md">
                  <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-gutter-md">
                    <div className="flex items-center gap-gutter-md min-w-0">
                      <div className="w-10 h-10 rounded-md bg-dark-primary-container/20 border border-dark-primary/30 flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-title-md text-dark-primary">motion_photos_on</span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                          Adaptive Liquid Motion
                        </p>
                        <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                          Ambient orb drift synced to playback
                        </p>
                      </div>
                    </div>
                    <GlassSwitch
                      checked={appearance.adaptiveLiquidMotion}
                      onChange={(v) => updateAppearance({ adaptiveLiquidMotion: v })}
                      ariaLabel="Toggle Adaptive Liquid Motion"
                    />
                  </div>

                  <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-gutter-md">
                    <div className="flex items-center gap-gutter-md min-w-0">
                      <div className="w-10 h-10 rounded-md bg-dark-primary-container/20 border border-dark-primary/30 flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-title-md text-dark-primary">auto_awesome</span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                          Specular Edge Highlight
                        </p>
                        <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                          Crisp top rim reflections on glass cards
                        </p>
                      </div>
                    </div>
                    <GlassSwitch
                      checked={appearance.specularEdgeHighlight}
                      onChange={(v) => updateAppearance({ specularEdgeHighlight: v })}
                      ariaLabel="Toggle Specular Edge Highlight"
                    />
                  </div>

                  <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-gutter-md">
                    <div className="flex items-center gap-gutter-md min-w-0">
                      <div className="w-10 h-10 rounded-md bg-dark-primary-container/20 border border-dark-primary/30 flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-title-md text-dark-primary">memory</span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                          Hardware Acceleration
                        </p>
                        <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                          GPU-composited blur & 120Hz transitions
                        </p>
                      </div>
                    </div>
                    <GlassSwitch
                      checked={appearance.hardwareAcceleration}
                      onChange={(v) => updateAppearance({ hardwareAcceleration: v })}
                      ariaLabel="Toggle Hardware Acceleration"
                    />
                  </div>
                </div>
              </div>

              {/* Developer Credit */}
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex items-center justify-between gap-gutter-md">
                <div className="flex items-center gap-gutter-md min-w-0">
                  <div className="w-11 h-11 rounded-lg bg-dark-primary-container/25 border border-dark-primary/40 flex items-center justify-center shrink-0">
                    <img src={IMAGES.avatarNyrven} alt="Nyrven mark" referrerPolicy="no-referrer" className="w-7 h-7 object-contain" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-title text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
                      Developed by Nyrven
                    </p>
                    <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      NyrPlay V1.0 • Windows 10/11 &amp; macOS
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsTab('about-nyrven')}
                  className="px-4 py-2 rounded-full bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/10 font-label text-label-sm text-dark-primary hover:bg-dark-surface-bright shrink-0"
                >
                  About Developer
                </button>
              </div>
            </div>
          )}

          {/* 2. BACKGROUND */}
          {settingsTab === 'background' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex flex-col gap-gutter-sm">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Background Source
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                    {(
                      [
                        { id: 'album-adaptive', label: 'Album Art Adaptive' },
                        { id: 'mesh-gradient', label: 'Mesh Gradient' },
                        { id: 'custom-wallpaper', label: 'Custom Wallpaper' },
                        { id: 'pure-obsidian', label: 'Pure Obsidian' },
                      ] as const
                    ).map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => updateAppearance({ bgSource: src.id })}
                        className={`py-2.5 px-3.5 rounded-md font-label text-label-md text-left whitespace-nowrap transition-colors ${
                          appearance.bgSource === src.id
                            ? 'bg-dark-primary-container text-dark-on-primary-container shadow-sm'
                            : 'bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                        }`}
                      >
                        {src.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md pt-2">
                  <TickStepper
                    label="Artwork Blur"
                    value={appearance.artworkBlur}
                    min={0}
                    max={100}
                    step={4}
                    unit="%"
                    onChange={(v) => updateAppearance({ artworkBlur: v })}
                  />
                  <TickStepper
                    label="Color Saturation"
                    value={appearance.colorSaturation}
                    min={50}
                    max={200}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAppearance({ colorSaturation: v })}
                  />
                  <TickStepper
                    label="Ambient Grain"
                    value={appearance.ambientGrain}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAppearance({ ambientGrain: v })}
                  />
                </div>
              </div>

              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3">
                <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-9 h-9 rounded-md bg-dark-primary-container/20 border border-dark-primary/30 flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-title-md text-dark-primary">gradient</span>
                    </div>
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Dynamic Track Crossfade
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        Smoothly morph backdrop colors on track change
                      </p>
                    </div>
                  </div>
                  <GlassSwitch
                    checked={appearance.dynamicTrackCrossfade}
                    onChange={(v) => updateAppearance({ dynamicTrackCrossfade: v })}
                    ariaLabel="Dynamic Track Crossfade"
                  />
                </div>

                <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-9 h-9 rounded-md bg-dark-primary-container/20 border border-dark-primary/30 flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-title-md text-dark-primary">brightness_4</span>
                    </div>
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Dim Backdrop When Unfocused
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        Save GPU power when NyrPlay is in background
                      </p>
                    </div>
                  </div>
                  <GlassSwitch
                    checked={appearance.dimWhenUnfocused}
                    onChange={(v) => updateAppearance({ dimWhenUnfocused: v })}
                    ariaLabel="Dim Backdrop When Unfocused"
                  />
                </div>
              </div>

              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Ambient Backdrop Packs
                  </h3>
                  <span className="font-mono text-mono-sm text-dark-primary">Live Animated</span>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-sm">
                  {BG_PACKS.map((pack, i) => {
                    const active = appearance.bgPackIndex === i;
                    return (
                      <motion.button
                        key={pack.name}
                        type="button"
                        whileHover={{ scale: 1.03, y: -2 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => updateAppearance({ bgPackIndex: i, bgSource: 'custom-wallpaper' })}
                        className={`group relative h-28 rounded-lg overflow-hidden border text-left transition-all ${
                          active ? 'border-dark-primary ring-2 ring-dark-primary/45 shadow-lg' : 'border-white/10 hover:border-white/25'
                        }`}
                      >
                        <img
                          src={pack.img}
                          alt={pack.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover blur-[2px] backdrop-pack-motion"
                          style={{ animationDelay: `-${i * 2.4}s` }}
                        />
                        <div
                          className={`absolute -inset-6 bg-gradient-to-tr ${pack.aura} backdrop-sheen pointer-events-none`}
                          style={{ animationDelay: `-${i * 1.9}s` }}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-obsidian-deep/90 via-obsidian-deep/25 to-transparent" />
                        {active && (
                          <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-mono text-[10px] font-semibold shadow">
                            Active
                          </span>
                        )}
                        <span className="absolute bottom-2 left-2.5 right-2 font-label text-label-sm text-white truncate">
                          {pack.name}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 3. ANIMATION */}
          {settingsTab === 'animation' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex flex-col gap-gutter-sm">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Motion Profile
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: 'fluid-120', label: 'Fluid 120Hz' },
                        { id: 'balanced', label: 'Balanced' },
                        { id: 'reduced', label: 'Reduced' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateAppearance({ motionProfile: m.id })}
                        className={segBtn(appearance.motionProfile === m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg pt-2">
                  <TickStepper
                    label="Page Transition Duration"
                    value={appearance.pageTransitionMs}
                    min={100}
                    max={500}
                    step={20}
                    unit="ms"
                    onChange={(v) => updateAppearance({ pageTransitionMs: v })}
                  />
                  <TickStepper
                    label="Ambient Orb Drift Speed"
                    value={appearance.orbDriftSpeed}
                    min={0.5}
                    max={2.0}
                    step={0.1}
                    decimals={1}
                    unit="x"
                    onChange={(v) => updateAppearance({ orbDriftSpeed: v })}
                  />
                </div>
              </div>

              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface pb-1">
                  Animation Toggles
                </h3>
                {[
                  {
                    key: 'robotEyesPlayer' as const,
                    title: 'Robot Eyes Play Button',
                    sub: 'Animated sleeping, startled wake-up & music-vibing eyes on play/pause',
                  },
                  {
                    key: 'waveform60fps' as const,
                    title: '60fps Waveform Seekbar',
                    sub: 'Live glow & playhead spring',
                  },
                  {
                    key: 'coverHoverLift' as const,
                    title: 'Cover Art Hover Lift',
                    sub: 'Subtle 3D parallax on album cards',
                  },
                  {
                    key: 'reduceMotionOnBattery' as const,
                    title: 'Reduce Motion on Battery',
                    sub: 'Auto-pause ambient clouds when unplugged',
                  },
                ].map((row) => (
                  <div
                    key={row.key}
                    className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {row.title}
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {row.sub}
                      </p>
                    </div>
                    <GlassSwitch
                      checked={appearance[row.key]}
                      onChange={(v) => updateAppearance({ [row.key]: v })}
                      ariaLabel={row.title}
                    />
                  </div>
                ))}

                {appearance.robotEyesPlayer && (
                  <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Interactive Preview: {robotPreviewPlaying ? 'Vibing (Playing)' : 'Sleeping (Paused)'}
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        Click the button to test the Sleeping → Startled Wake-up → Vibing transition live.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={robotPreviewPlaying ? 'Preview pause sleeping' : 'Preview play startled vibing'}
                      onClick={() => setRobotPreviewPlaying((prev) => !prev)}
                      className="w-12 h-12 shrink-0 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center hover:brightness-110 active:scale-95 transition-transform shadow-lg"
                    >
                      <RobotEyesIcon
                        isPlaying={robotPreviewPlaying}
                        bpm={118}
                        size={40}
                        readAudioEnergy={false}
                        reducedMotion={appearance.motionProfile === 'reduced'}
                      />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. AUDIO */}
          {settingsTab === 'audio' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex flex-col gap-gutter-sm">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Audio Output Device
                  </h2>
                  <div className="flex flex-col gap-gutter-sm">
                    {outputDevices.map((dev) => {
                      const active =
                        audio.outputDevice === dev.label ||
                        (dev.deviceId === 'default' && audio.outputDevice === 'System Default Audio');
                      return (
                        <button
                          key={dev.deviceId}
                          type="button"
                          onClick={async () => {
                            await setOutputDeviceId(dev.deviceId);
                            updateAudio({ outputDevice: dev.label });
                            pushToast('Output Device Switched', dev.label, 'info');
                          }}
                          className={`px-4 py-3.5 rounded-lg border flex items-center justify-between text-left transition-colors ${
                            active
                              ? 'bg-dark-primary-container/20 border-dark-primary'
                              : 'bg-black/5 dark:bg-dark-surface-container-low/65 border-black/10 dark:border-white/10'
                          }`}
                        >
                          <div>
                            <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                              {dev.label}
                            </p>
                            <p className={`font-mono text-mono-sm ${active ? 'text-dark-primary' : 'text-dark-on-surface-variant'}`}>
                              {dev.deviceId === 'default' ? 'System Output • Active WebAudio Sink' : `Sink ID: ${dev.deviceId.slice(0, 18)}`}
                            </p>
                          </div>
                          {active && <span className="material-symbols-outlined text-title-md text-dark-primary">check_circle</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-gutter-sm">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Target Sample Rate
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {(['48 kHz / 24-bit', '96 kHz / 24-bit', '192 kHz / 32-bit'] as const).map((sr) => (
                      <button
                        key={sr}
                        type="button"
                        onClick={() => updateAudio({ sampleRate: sr })}
                        className={segBtn(audio.sampleRate === sr)}
                      >
                        {sr}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface pb-1">
                  Audio Engine Options
                </h3>
                {[
                  {
                    key: 'wasapiExclusive' as const,
                    title: 'WASAPI Exclusive Mode',
                    sub: 'Bypass Windows mixer for pure bit-perfect signal',
                  },
                  {
                    key: 'gaplessPlayback' as const,
                    title: 'Gapless Playback',
                    sub: 'Zero silence between album tracks',
                  },
                  {
                    key: 'replayGain' as const,
                    title: 'ReplayGain Normalization',
                    sub: 'Consistent loudness across playlists (Shared mode)',
                  },
                ].map((opt) => (
                  <div
                    key={opt.key}
                    className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {opt.title}
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {opt.sub}
                      </p>
                    </div>
                    <GlassSwitch
                      checked={audio[opt.key]}
                      onChange={(v) => updateAudio({ [opt.key]: v })}
                      ariaLabel={opt.title}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. EQUALIZER */}
          {settingsTab === 'equalizer' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      10-Band Parametric Equalizer
                    </h2>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Preset: {audio.eqPreset} • Drag sliders or click to sculpt Web Audio Biquad Filters
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        updateAudio({ eqBands: Array(10).fill(50), eqPreset: 'Flat' });
                        pushToast('EQ Flattened', 'All 10 bands reset to 0.0 dB', 'info');
                      }}
                      className="px-3.5 py-1.5 rounded-full bg-black/5 dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/15 font-label text-label-sm text-dark-on-surface-variant hover:text-dark-primary"
                    >
                      Flatten (0 dB)
                    </button>
                    <GlassSwitch
                      checked={audio.eqEnabled}
                      onChange={(v) => updateAudio({ eqEnabled: v })}
                      ariaLabel="Toggle 10-Band Equalizer"
                    />
                  </div>
                </div>

                {/* Interactive 10-band visualizer with drag + keyboard support */}
                <div className="grid grid-cols-10 gap-3 h-52 items-end p-5 rounded-xl bg-black/10 dark:bg-dark-surface-container-low/50 border border-black/10 dark:border-white/10">
                  {audio.eqBands.map((val, idx) => {
                    const db = (((val - 50) / 50) * 12).toFixed(1);
                    const applyPointerY = (el: HTMLElement, clientY: number) => {
                      const rect = el.getBoundingClientRect();
                      const ratio = 1 - (clientY - rect.top) / rect.height;
                      const nextVal = Math.max(8, Math.min(98, Math.round(ratio * 100)));
                      const nextBands = audio.eqBands.map((b, i) => (i === idx ? nextVal : b));
                      updateAudio({ eqBands: nextBands, eqPreset: 'Custom Curve' });
                    };
                    return (
                      <div key={EQ_FREQS[idx]} className="flex flex-col items-center gap-2 h-full justify-end">
                        <span className="font-mono text-[10px] text-dark-primary tabular-nums">
                          {Number(db) >= 0 ? `+${db}` : db}
                        </span>
                        <div
                          role="slider"
                          aria-label={`${EQ_FREQS[idx]} Hz`}
                          aria-valuemin={8}
                          aria-valuemax={98}
                          aria-valuenow={val}
                          tabIndex={0}
                          onPointerDown={(e) => {
                            setDraggingBandIdx(idx);
                            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                            applyPointerY(e.currentTarget, e.clientY);
                          }}
                          onPointerMove={(e) => {
                            if (draggingBandIdx === idx) applyPointerY(e.currentTarget, e.clientY);
                          }}
                          onPointerUp={() => setDraggingBandIdx(null)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              const delta = e.key === 'ArrowUp' ? 4 : -4;
                              const nextVal = Math.max(8, Math.min(98, val + delta));
                              const nextBands = audio.eqBands.map((b, i) => (i === idx ? nextVal : b));
                              updateAudio({ eqBands: nextBands, eqPreset: 'Custom Curve' });
                            }
                          }}
                          className="w-4 flex-1 rounded-full bg-black/15 dark:bg-dark-surface-container-highest/70 flex items-end overflow-hidden cursor-ns-resize hover:ring-1 hover:ring-dark-primary touch-none"
                        >
                          <div
                            className={`w-full rounded-full transition-all duration-75 ${
                              audio.eqEnabled
                                ? 'bg-gradient-to-t from-electric-purple to-lavender-glow'
                                : 'bg-dark-outline/40'
                            }`}
                            style={{ height: `${val}%` }}
                          />
                        </div>
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {EQ_FREQS[idx]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between">
                  <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    EQ Presets (16)
                  </h3>
                  <span className="font-mono text-mono-sm text-dark-primary">{audio.eqPreset}</span>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-sm">
                  {EQ_PRESETS.map((preset) => {
                    const active = audio.eqPreset === preset.name;
                    return (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => applyEqPreset(preset.name)}
                        className={`py-2.5 px-3 rounded-md font-label text-label-sm text-left truncate transition-colors ${
                          active
                            ? 'bg-dark-primary-container text-dark-on-primary-container shadow'
                            : 'bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface'
                        }`}
                      >
                        {preset.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 6. SOUND EFFECTS */}
          {settingsTab === 'sound-effects' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-lg">
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <div>
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Speed, Pitch & Slowed + Reverb
                    </h2>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Real-time time-stretching & atmospheric space
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    {(
                      [
                        { id: 'slowed', label: 'Slowed + Reverb' },
                        { id: 'fast', label: 'Fast Pitch' },
                        { id: 'normal', label: 'Normal' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => applyFxMode(m.id)}
                        className={`px-3.5 py-1.5 rounded-full font-label text-label-sm whitespace-nowrap transition-colors ${
                          audio.fxMode === m.id
                            ? 'bg-dark-primary-container text-dark-on-primary-container'
                            : 'bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick Speed Chips */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-gutter-sm">
                  {[0.8, 0.9, 1.0, 1.15, 1.25, 1.35].map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() =>
                        updateAudio({
                          speed: sp,
                          pitch: audio.linkSpeedPitch ? Number(((sp - 1) * 12).toFixed(1)) : audio.pitch,
                        })
                      }
                      className={`py-2 rounded-md font-mono text-label-sm transition-colors ${
                        Math.abs(audio.speed - sp) < 0.02
                          ? 'bg-dark-primary-container text-dark-on-primary-container'
                          : 'bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 text-light-on-surface dark:text-dark-on-surface hover:bg-dark-surface-bright'
                      }`}
                    >
                      x{sp === 1 ? '1.0' : sp}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg">
                  <TickStepper
                    label="Speed"
                    value={audio.speed}
                    min={0.5}
                    max={1.75}
                    step={0.05}
                    decimals={2}
                    prefix="x"
                    onChange={(v) =>
                      updateAudio({
                        speed: v,
                        pitch: audio.linkSpeedPitch ? Number(((v - 1) * 14).toFixed(1)) : audio.pitch,
                      })
                    }
                  />
                  <TickStepper
                    label="Pitch"
                    value={audio.pitch}
                    min={-12}
                    max={12}
                    step={0.5}
                    decimals={1}
                    unit=" st"
                    signed
                    onChange={(v) => updateAudio({ pitch: v })}
                  />
                  <TickStepper
                    label="Reverb"
                    value={audio.reverb}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAudio({ reverb: v })}
                  />
                </div>

                <div className="flex flex-col gap-gutter-sm">
                  {[
                    {
                      key: 'linkSpeedPitch' as const,
                      title: 'Link Speed & Pitch',
                      sub: 'Vinyl & cassette style: speed shifts pitch',
                    },
                    {
                      key: 'keepFxAcrossTracks' as const,
                      title: 'Keep Across All Tracks',
                      sub: 'Keep speed, pitch & reverb active for next tracks',
                    },
                    {
                      key: 'atmosphericReverb' as const,
                      title: 'Atmospheric Reverb ✦',
                      sub: 'Spatial room & ambient depth',
                    },
                  ].map((row) => (
                    <div
                      key={row.key}
                      className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-gutter-md"
                    >
                      <div className="min-w-0">
                        <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                          {row.title}
                        </p>
                        <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                          {row.sub}
                        </p>
                      </div>
                      <GlassSwitch
                        checked={audio[row.key]}
                        onChange={(v) => updateAudio({ [row.key]: v })}
                        ariaLabel={row.title}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-lg">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  DSP & Spatial Processing
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg">
                  <TickStepper
                    label="Crossfade"
                    value={audio.crossfadeSec}
                    min={0}
                    max={12}
                    step={0.5}
                    decimals={1}
                    unit="s"
                    onChange={(v) => updateAudio({ crossfadeSec: v })}
                  />
                  <TickStepper
                    label="Stereo Widener"
                    value={audio.stereoWidener}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAudio({ stereoWidener: v })}
                  />
                  <TickStepper
                    label="Sub-Bass Warmth"
                    value={audio.subBassWarmth}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => updateAudio({ subBassWarmth: v })}
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                  <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-gutter-sm">
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Spatial Audio (HRTF)
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        3D soundstage for headphones
                      </p>
                    </div>
                    <GlassSwitch
                      checked={audio.spatialHrtf}
                      onChange={(v) => updateAudio({ spatialHrtf: v })}
                      ariaLabel="Spatial Audio HRTF"
                    />
                  </div>
                  <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-gutter-sm">
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Auto-Cut Silence (Intro &amp; Outro)
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        Potong hening di awal &amp; setelah vokal terakhir (bagian tengah tetap utuh)
                      </p>
                    </div>
                    <GlassSwitch
                      checked={audio.silenceTrimmer}
                      onChange={(v) => updateAudio({ silenceTrimmer: v })}
                      ariaLabel="Auto-Cut Silence (Intro & Outro)"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 7. LYRICS */}
          {settingsTab === 'lyrics' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-5">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                  <div className="flex flex-col gap-2.5 min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Synchronization Mode
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'word', label: 'Word-by-Word' },
                          { id: 'line', label: 'Line Sync' },
                          { id: 'static', label: 'Static Sheet' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateLyrics({ syncMode: m.id })}
                          className={segBtn(lyrics.syncMode === m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5 min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Lyrics Alignment
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'left', label: 'Left Aligned' },
                          { id: 'center', label: 'Centered Stage' },
                        ] as const
                      ).map((al) => (
                        <button
                          key={al.id}
                          type="button"
                          onClick={() => updateLyrics({ alignment: al.id })}
                          className={segBtn(lyrics.alignment === al.id)}
                        >
                          {al.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-end">
                  <div className="flex flex-col gap-2.5 min-w-0">
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Lyrics Font Size
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'compact', label: 'Compact' },
                          { id: 'standard', label: 'Standard' },
                          { id: 'cinema', label: 'Cinema Large' },
                        ] as const
                      ).map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          onClick={() => updateLyrics({ fontSize: sz.id })}
                          className={segBtn(lyrics.fontSize === sz.id)}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <TickStepper
                    label="Sync Offset"
                    value={lyrics.offsetSec}
                    min={-5}
                    max={5}
                    step={0.5}
                    decimals={1}
                    unit="s"
                    signed
                    onChange={(v) => updateLyrics({ offsetSec: v })}
                  />
                </div>
              </div>

              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface pb-1">
                  Lyrics Behavior
                </h3>
                {[
                  {
                    key: 'autoFetchLrc' as const,
                    title: 'Auto-Fetch Lyrics',
                    sub: 'Request timed lyrics when a track starts',
                  },
                  {
                    key: 'clickLineToSeek' as const,
                    title: 'Click Lyric Line to Seek',
                    sub: 'Jump playback directly to verse',
                  },
                ].map((row) => (
                  <div
                    key={row.key}
                    className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {row.title}
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {row.sub}
                      </p>
                    </div>
                    <GlassSwitch
                      checked={lyrics[row.key]}
                      onChange={(v) => updateLyrics({ [row.key]: v })}
                      ariaLabel={row.title}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 8. PLAYBACK */}
          {settingsTab === 'playback' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-5">
                <div className="flex flex-col gap-2.5">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Startup Behavior
                  </h2>
                  <div className="flex flex-wrap gap-2.5">
                    {(
                      [
                        { id: 'resume', label: 'Resume Last' },
                        { id: 'paused', label: 'Start Paused' },
                        { id: 'daily-mix', label: 'Daily Mix' },
                      ] as const
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => updatePlayback({ startupBehavior: b.id, startupBehaviorExplicit: true })}
                        className={segBtn(playback.startupBehavior === b.id)}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-2.5">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Skip Seek Step
                  </h2>
                  <div className="flex flex-wrap gap-2.5">
                    {([5, 10, 15, 30] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => updatePlayback({ skipStepSec: sec })}
                        className={segBtn(playback.skipStepSec === sec)}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
                  <div className="flex items-center gap-3">
                    <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Playback Controls & Schedule
                    </h3>
                    {playback.sleepTimerTarget && (
                      <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/40 font-mono text-mono-sm text-dark-primary">
                        Stops at {new Date(playback.sleepTimerTarget).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveModal({ type: 'sleep-timer' })}
                    className="px-3.5 py-1.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/40 font-label text-label-sm text-dark-primary hover:bg-dark-primary-container/40 inline-flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-title-md">bedtime</span>
                    <span>Sleep Timer & Schedule</span>
                  </button>
                </div>

                <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                      Global Media Keys
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      Control NyrPlay via Space, Arrow keys &amp; OS Media Session
                    </p>
                  </div>
                  <GlassSwitch
                    checked={playback.globalMediaKeys}
                    onChange={(v) => updatePlayback({ globalMediaKeys: v })}
                    ariaLabel="Global Media Keys"
                  />
                </div>

                <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                      Prevent Windows Sleep
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      Keep screen &amp; system awake via WakeLock during playback
                    </p>
                  </div>
                  <GlassSwitch
                    checked={playback.preventSleep}
                    onChange={(v) => updatePlayback({ preventSleep: v })}
                    ariaLabel="Prevent Windows Sleep"
                  />
                </div>
              </div>

              {/* Karaoke AI Model Manager */}
              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-dark-primary-container/20 border border-dark-primary/35 flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-title-lg text-dark-primary">
                        mic_off
                      </span>
                    </div>
                    <div>
                      <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        Mode Karaoke — Model Pemisah Vokal AI
                      </h3>
                      <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 max-w-xl">
                        Unduhan opsional (~60 MB, hanya 1 kali) untuk memisahkan vokal dari instrumen secara
                        bersih menggunakan AI tanpa menghabiskan kuota pengguna yang tidak memakai Karaoke.
                      </p>
                    </div>
                  </div>

                  <span
                    className={`px-3 py-1 rounded-full font-mono text-[11px] border shrink-0 ${
                      karaokeModel.installed
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                        : karaokeModel.status === 'downloading'
                          ? 'bg-dark-primary-container/25 border-dark-primary/50 text-dark-primary'
                          : karaokeModel.status === 'error'
                            ? 'bg-dark-error-container/30 border-dark-error/45 text-dark-error'
                            : 'bg-white/5 border-white/15 text-dark-on-surface-variant'
                    }`}
                  >
                    {karaokeModel.installed
                      ? `Terpasang (${(karaokeModel.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                      : karaokeModel.status === 'downloading'
                        ? `Mengunduh ${karaokeModel.progress}%`
                        : karaokeModel.status === 'error'
                          ? 'Unduhan Gagal'
                          : 'Belum Terunduh'}
                  </span>
                </div>

                {karaokeModel.status === 'downloading' && (
                  <div className="flex flex-col gap-1.5">
                    <div className="w-full h-2.5 rounded-full bg-black/25 dark:bg-dark-surface-container-highest overflow-hidden border border-white/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-dark-primary-container via-dark-primary to-emerald-400 transition-all duration-200"
                        style={{ width: `${Math.max(4, karaokeModel.progress)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-dark-on-surface-variant">
                      <span>{karaokeModel.stage || 'Mengunduh model AI...'}</span>
                      <span>
                        {(karaokeModel.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
                        {karaokeModel.totalBytes > 0
                          ? ` / ${(karaokeModel.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                          : ''}
                        {karaokeModel.speedBps && karaokeModel.speedBps > 0
                          ? ` • ${(karaokeModel.speedBps / (1024 * 1024)).toFixed(2)} MB/s`
                          : ''}
                      </span>
                    </div>
                  </div>
                )}

                {karaokeModel.status === 'error' && karaokeModel.error && (
                  <p className="px-3 py-2 rounded-lg bg-dark-error-container/20 border border-dark-error/35 font-body text-label-sm text-dark-error">
                    {karaokeModel.error}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="font-mono text-mono-sm text-dark-outline">
                    Model: {karaokeModel.modelName}
                  </span>

                  <div className="flex items-center gap-2">
                    {karaokeModel.installed ? (
                      <button
                        type="button"
                        onClick={() => void deleteKaraokeModel()}
                        className="px-4 py-2 rounded-full bg-dark-error-container/25 border border-dark-error/40 font-label text-label-sm text-dark-error hover:bg-dark-error-container/40 inline-flex items-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-title-sm">delete</span>
                        <span>Hapus Model</span>
                      </button>
                    ) : karaokeModel.status === 'downloading' ? (
                      <button
                        type="button"
                        onClick={() => setActiveModal({ type: 'karaoke-model-download' })}
                        className="px-4 py-2 rounded-full bg-dark-primary-container/25 border border-dark-primary/45 font-label text-label-sm text-dark-primary hover:bg-dark-primary-container/35 inline-flex items-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-title-sm animate-spin">sync</span>
                        <span>Lihat Detail ({karaokeModel.progress}%)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveModal({ type: 'karaoke-model-download' })}
                        className="px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm hover:brightness-110 inline-flex items-center gap-1.5 shadow-md"
                      >
                        <span className="material-symbols-outlined text-title-sm">download</span>
                        <span>Unduh Model Karaoke (~60 MB)</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Add Karaoke Music Studio (Pre-Processing + "My Karaoke Music" Playlist) */}
              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        Add Karaoke Music
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 font-mono text-[11px] text-emerald-300">
                        {karaokeReadyIds.length} Lagu Siap
                      </span>
                    </div>
                    <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                      Proses lagu pilihan di sini agar Karaoke instan &amp; ringan saat diputar (maks. 1 lagu diproses bersamaan). Otomatis masuk ke playlist &ldquo;My Karaoke Music&rdquo;.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const karaokePl = playlists.find(
                        (pl) =>
                          pl.id === 'pl-my-karaoke-music' ||
                          pl.name.trim().toLowerCase() === 'my karaoke music'
                      );
                      if (!karaokePl) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => navigate('playlists', { playlistId: karaokePl.id })}
                          className="px-3.5 py-2 rounded-full bg-white/5 border border-white/15 font-label text-label-sm text-dark-on-surface hover:bg-white/10 inline-flex items-center gap-1.5"
                        >
                          <span className="material-symbols-outlined text-title-sm text-emerald-300">queue_music</span>
                          <span>My Karaoke Music</span>
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      disabled={!karaokeModel.installed || karaokeActiveJob?.status === 'processing'}
                      onClick={() => setActiveModal({ type: 'add-karaoke-music' })}
                      className="px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-45 inline-flex items-center gap-1.5 shadow-md"
                    >
                      <span className="material-symbols-outlined text-title-sm">add</span>
                      <span>Tambah Musik Karaoke</span>
                    </button>
                  </div>
                </div>

                {/* Quick-add banner for the currently playing track when not processed yet */}
                {karaokeModel.installed &&
                  currentTrack.id &&
                  !currentTrack.localUrl &&
                  !isTrackKaraokeReady(currentTrack) &&
                  karaokeActiveJob?.videoId !== (currentTrack.videoId || currentTrack.id) && (
                    <div className="p-3.5 rounded-xl bg-dark-primary-container/10 border border-dark-primary/30 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <LiquidImage
                          src={currentTrack.cover}
                          alt={currentTrack.title}
                          wrapperClassName="w-11 h-11 rounded-lg border border-white/15 shrink-0"
                          className="w-full h-full object-cover"
                        />
                        <div className="min-w-0">
                          <p className="font-label text-label-sm text-dark-primary">
                            Sedang diputar · Belum diproses Karaoke
                          </p>
                          <p className="font-title text-body-md text-dark-on-surface truncate">
                            {currentTrack.title} — {currentTrack.artist}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={karaokeActiveJob?.status === 'processing'}
                        onClick={() => void startKaraokeProcessForTrack(currentTrack)}
                        className="px-4 py-1.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-45 inline-flex items-center gap-1.5 shrink-0"
                      >
                        <span className="material-symbols-outlined text-title-sm">mic_off</span>
                        <span>Proses Lagu Ini</span>
                      </button>
                    </div>
                  )}

                {/* Single Active AI Processing Card (max 1 track) */}
                {karaokeActiveJob && karaokeActiveJob.status === 'processing' && (
                  <div className="p-4 rounded-xl bg-[#131318] border border-dark-primary/35 flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <LiquidImage
                          src={karaokeActiveJob.cover}
                          alt={karaokeActiveJob.title}
                          wrapperClassName="w-11 h-11 rounded-lg border border-white/15 shrink-0"
                          className="w-full h-full object-cover"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-title text-body-md text-dark-on-surface truncate">
                              {karaokeActiveJob.title}
                            </p>
                            <span className="px-2 py-0.5 rounded-full bg-dark-primary-container/25 font-mono text-[10px] text-dark-primary shrink-0">
                              1/1 Proses Aktif
                            </span>
                          </div>
                          <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
                            {karaokeActiveJob.artist} • {karaokeActiveJob.stage}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono text-title-sm text-dark-primary tabular-nums">
                          {karaokeActiveJob.progress}%
                        </span>
                        <button
                          type="button"
                          onClick={() => void cancelKaraokeProcess()}
                          className="px-3 py-1 rounded-full bg-white/5 border border-white/15 font-label text-label-sm text-dark-on-surface-variant hover:text-dark-error hover:border-dark-error/40"
                        >
                          Batalkan
                        </button>
                      </div>
                    </div>

                    <div className="w-full h-2.5 rounded-full bg-black/45 border border-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-dark-primary-container via-dark-primary to-emerald-400 transition-all duration-300"
                        style={{ width: `${Math.max(4, karaokeActiveJob.progress)}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Ready Karaoke Music List */}
                {karaokeReadyIds.length === 0 ? (
                  <div className="py-5 px-4 rounded-xl bg-black/10 dark:bg-dark-surface-container-low/50 border border-white/10 text-center">
                    <p className="font-body text-body-sm text-dark-on-surface-variant">
                      {karaokeModel.installed
                        ? 'Belum ada lagu Karaoke yang diproses. Klik "+ Tambah Musik Karaoke" untuk memilih lagu.'
                        : 'Unduh Model Pemisah Vokal AI di atas terlebih dahulu untuk menambahkan musik Karaoke.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/10 rounded-xl bg-black/10 dark:bg-dark-surface-container-low/50 border border-white/10 px-3">
                    {karaokeReadyIds.map((vid) => {
                      const matched = tracks.find(
                        (tr) => tr.videoId === vid || tr.id === vid
                      );
                      return (
                        <div key={vid} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            {matched ? (
                              <LiquidImage
                                src={matched.cover}
                                alt={matched.title}
                                wrapperClassName="w-10 h-10 rounded-md border border-emerald-400/35 shrink-0"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-md bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shrink-0">
                                <span className="material-symbols-outlined text-title-md text-emerald-300">
                                  mic_off
                                </span>
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-title text-body-md text-dark-on-surface truncate">
                                {matched ? matched.title : `Track ${vid}`}
                              </p>
                              <p className="font-body text-label-sm text-emerald-300/85 truncate">
                                {matched ? `${matched.artist} • Siap Karaoke` : 'Instrumen Karaoke Tersimpan'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {matched && (
                              <button
                                type="button"
                                onClick={() => playTrackInKaraoke(matched)}
                                className="px-3.5 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/45 font-label text-label-sm text-emerald-200 hover:bg-emerald-500/30 inline-flex items-center gap-1"
                              >
                                <span className="material-symbols-outlined text-title-sm material-symbols-filled">
                                  play_arrow
                                </span>
                                <span>Putar Karaoke</span>
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Hapus stem karaoke"
                              title="Hapus file instrumen karaoke"
                              onClick={() => void deleteKaraokeStem(vid)}
                              className="p-1.5 rounded-full text-dark-outline hover:text-dark-error hover:bg-white/10"
                            >
                              <span className="material-symbols-outlined text-title-sm">delete</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 9. LIBRARY */}
          {settingsTab === 'library' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Watched Music Folders
                  </h2>
                  <div className="flex items-center gap-2.5">
                    <motion.button
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      disabled={isScanningLibrary}
                      onClick={scanLibraryFolders}
                      className="px-3.5 py-1.5 rounded-full bg-black/5 dark:bg-dark-surface-container-high border border-white/15 font-label text-label-sm text-dark-on-surface hover:bg-dark-surface-bright inline-flex items-center gap-1.5 disabled:opacity-70"
                    >
                      <span className={`material-symbols-outlined text-title-md ${isScanningLibrary ? 'animate-spin text-dark-primary' : ''}`}>
                        sync
                      </span>
                      <span>{isScanningLibrary ? 'Scanning...' : 'Scan Now'}</span>
                    </motion.button>
                    <motion.button
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => setActiveModal({ type: 'import-music' })}
                      className="px-3.5 py-1.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm hover:brightness-110"
                    >
                      + Import Audio Files
                    </motion.button>
                  </div>
                </div>

                {/* Inline Add Watched Folder Bar + Real Folder Audio Scanner */}
                  <input
                    ref={folderPickerRef}
                    type="file"
                    multiple
                    webkitdirectory=""
                    className="hidden"
                  onChange={(e) => {
                    const files = e.target.files;
                    if (!files || files.length === 0) return;
                    const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
                    const folderName = firstRel.split('/')[0] || 'Local Music Folder';
                    const audioFiles = Array.from(files).filter((f) => /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/i.test(f.name) || f.type.startsWith('audio/'));
                    if (audioFiles.length > 0) {
                      importLocalFiles(audioFiles);
                    }
                    updateLibrary({
                      watchedFolders: [
                        { id: `f-${Date.now()}`, path: folderName, count: audioFiles.length, active: true },
                        ...library.watchedFolders.filter((f) => f.path !== folderName),
                      ],
                    });
                    e.target.value = '';
                  }}
                />
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addWatchedFolder(newFolderPath);
                    setNewFolderPath('');
                  }}
                  className="flex flex-wrap items-center gap-2.5"
                >
                  <input
                    type="text"
                    value={newFolderPath}
                    onChange={(e) => setNewFolderPath(e.target.value)}
                    placeholder="Add local music folder path (e.g. D:\\Lossless\\Albums)..."
                    className="flex-1 min-w-[220px] px-4 py-2.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/15 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => folderPickerRef.current?.click()}
                    className="px-4 py-2.5 rounded-lg bg-black/10 dark:bg-dark-surface-container-high border border-white/15 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-dark-surface-bright shrink-0"
                  >
                    Browse Folder
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2.5 rounded-lg bg-dark-primary-container/25 border border-dark-primary/45 font-label text-label-md text-dark-primary hover:bg-dark-primary-container/40 shrink-0"
                  >
                    + Watch Path
                  </button>
                </form>

                <div className="flex flex-col gap-3">
                  {isScanningLibrary ? (
                    <div className="rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-white/10 divide-y divide-white/10">
                      <ShimmerRow />
                      <ShimmerRow />
                    </div>
                  ) : (
                    library.watchedFolders.map((folder) => (
                      <div
                        key={folder.id}
                        className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface truncate">
                            {folder.path}
                          </p>
                          <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {folder.count.toLocaleString()} lossless tracks indexed
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              updateLibrary({
                                watchedFolders: library.watchedFolders.map((f) =>
                                  f.id === folder.id ? { ...f, active: !f.active } : f
                                ),
                              })
                            }
                            className={`px-3 py-1 rounded-sm font-mono text-mono-sm ${
                              folder.active
                                ? 'bg-dark-primary-container/25 text-dark-primary'
                                : 'bg-black/10 text-dark-outline'
                            }`}
                          >
                            {folder.active ? 'Active' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${folder.path}`}
                            onClick={() => removeWatchedFolder(folder.id)}
                            className="p-1.5 rounded-full text-dark-outline hover:text-dark-error hover:bg-white/5"
                          >
                            <span className="material-symbols-outlined text-title-md">delete</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="p-6 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface pb-1">
                  Indexing Rules
                </h3>
                <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                      Auto-Scan on Startup
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      Detect new tracks automatically when NyrPlay opens
                    </p>
                  </div>
                  <GlassSwitch
                    checked={library.autoScanOnStartup}
                    onChange={(v) => updateLibrary({ autoScanOnStartup: v })}
                    ariaLabel="Auto-Scan on Startup"
                  />
                </div>
                <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                      Ignore Clips Under 15s
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      Skip short SFX &amp; voice memos during file import
                    </p>
                  </div>
                  <GlassSwitch
                    checked={library.ignoreUnder15s}
                    onChange={(v) => updateLibrary({ ignoreUnder15s: v })}
                    ariaLabel="Ignore Clips Under 15s"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 10. INTEGRATIONS */}
          {settingsTab === 'integrations' && (
            <div className="flex flex-col gap-gutter-lg">
              {/* Import Playlist via URL (Spotify & YouTube Music) */}
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <div>
                    <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Import Playlist from Spotify &amp; YouTube Music
                    </h2>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Tempel tautan playlist publik Spotify atau YouTube Music. Seluruh lagu, urutan, dan nama playlist dimuat utuh tanpa pengurangan.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 font-mono text-[10.5px] text-emerald-300">
                      Spotify
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/35 font-mono text-[10.5px] text-rose-300">
                      YT Music
                    </span>
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!integrations.importUrl.trim() || isImportingPlaylist) return;
                    importPlaylistFromUrl(integrations.importUrl);
                  }}
                  className="flex flex-wrap items-center gap-gutter-sm"
                >
                  <div className="relative flex-1 min-w-[240px] flex items-center">
                    <span className="material-symbols-outlined absolute left-3.5 text-title-md text-dark-on-surface-variant pointer-events-none">
                      link
                    </span>
                    <input
                      type="url"
                      value={integrations.importUrl}
                      onChange={(e) => updateIntegrations({ importUrl: e.target.value })}
                      placeholder="https://open.spotify.com/playlist/... atau https://music.youtube.com/playlist?list=..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-full bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/15 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:ring-2 focus:ring-dark-primary"
                    />
                  </div>
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.96 }}
                    type="submit"
                    disabled={isImportingPlaylist || !integrations.importUrl.trim()}
                    className="px-5 py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 shrink-0 disabled:opacity-70"
                  >
                    {isImportingPlaylist ? 'Importing...' : 'Import Playlist'}
                  </motion.button>
                </form>
              </div>

              {/* Active Playback Integrations & Real Local Bridge Health */}
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Desktop Bridge &amp; Media Services
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const t0 = performance.now();
                      api
                        .health()
                        .then(() => {
                          setBridgeStatus('ok');
                          setBridgeLatencyMs(Math.round(performance.now() - t0));
                          pushToast('Bridge Online', 'Local music bridge merespons normal.', 'success');
                        })
                        .catch(() => {
                          setBridgeStatus('error');
                          setBridgeLatencyMs(null);
                          pushToast('Bridge Offline', 'Pastikan nyrven-bridge berjalan.', 'error');
                        });
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border font-mono text-mono-sm ${
                      bridgeStatus === 'ok'
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : bridgeStatus === 'error'
                          ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                          : 'bg-white/5 border-white/15 text-dark-on-surface-variant'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${bridgeStatus === 'ok' ? 'bg-success' : bridgeStatus === 'error' ? 'bg-dark-error' : 'bg-dark-outline'}`} />
                    <span>
                      {bridgeStatus === 'ok'
                        ? `Bridge Online${bridgeLatencyMs !== null ? ` (${bridgeLatencyMs}ms)` : ''}`
                        : bridgeStatus === 'error'
                          ? 'Bridge Offline (Retry)'
                          : 'Check Bridge'}
                    </span>
                  </button>
                </div>

                <div className="flex flex-col gap-gutter-sm">
                  <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Windows Media Overlay (SMTC)
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        Lock screen &amp; hardware media flyout controls via MediaSession
                      </p>
                    </div>
                    <GlassSwitch
                      checked={integrations.windowsSmtc}
                      onChange={(v) => updateIntegrations({ windowsSmtc: v })}
                      ariaLabel="Windows Media Overlay"
                    />
                  </div>
                  <div className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        Half-Way Track Milestone Signal
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        Notify &amp; record completion telemetry when reaching 50% of a track
                      </p>
                    </div>
                    <GlassSwitch
                      checked={integrations.lastFmScrobble}
                      onChange={(v) => updateIntegrations({ lastFmScrobble: v })}
                      ariaLabel="Half-Way Track Milestone Signal"
                    />
                  </div>
                </div>

                <div className="pt-1 flex flex-wrap items-center justify-between gap-4">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Local Bridge HTTP Endpoint
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const endpoint = integrations.ytmApiBridgeUrl || 'http://127.0.0.1:8797';
                      navigator.clipboard?.writeText(endpoint).catch(() => {});
                      pushToast('Endpoint Disalin', endpoint, 'info');
                    }}
                    className="px-3.5 py-2 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 hover:border-dark-primary/50 font-mono text-mono-sm text-dark-primary inline-flex items-center gap-2 transition-colors"
                  >
                    <span>{integrations.ytmApiBridgeUrl || 'http://127.0.0.1:8797'}</span>
                    <span className="material-symbols-outlined text-label-md">content_copy</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 11. LANGUAGE */}
          {settingsTab === 'language' && (
            <div className="flex flex-col gap-gutter-lg">
              <div className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
                <div className="flex flex-col gap-1">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {t('lang.heading')}
                  </h2>
                  <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t('lang.subtitle')}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const active = appearance.language === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => changeLanguageAndRestart(opt.code)}
                        className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-left transition-all ${
                          active
                            ? 'bg-dark-primary-container/25 border-dark-primary shadow-md'
                            : 'bg-black/5 dark:bg-dark-surface-container-low/65 border-black/10 dark:border-white/10 hover:border-dark-primary/45'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-9 h-9 rounded-lg font-mono text-label-md flex items-center justify-center shrink-0 ${
                              active
                                ? 'bg-dark-primary-container text-dark-on-primary-container'
                                : 'bg-black/10 dark:bg-dark-surface-container-high text-dark-on-surface'
                            }`}
                          >
                            {opt.badge}
                          </span>
                          <div className="min-w-0">
                            <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                              {opt.nativeName}
                            </p>
                            <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                              {opt.englishName}
                            </p>
                          </div>
                        </div>
                        {active && (
                          <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-mono text-[10px] shrink-0">
                            {t('lang.currentBadge')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 11. ABOUT NYRVEN */}
          {settingsTab === 'about-nyrven' && <AboutDeveloperSection />}

          {/* 12. SUPPORT ME / DONATE */}
          {settingsTab === 'support' && <SupportMeSection />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </main>
  );
};
