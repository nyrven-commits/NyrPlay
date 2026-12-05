import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { IMAGES } from '../data/catalog';
import { useNyrPlay } from '../context/NyrPlayContext';

const PACK_META = [
  { img: IMAGES.albumLostInDreams, auraA: '#7C3AED', auraB: '#38BDF8' },
  { img: IMAGES.albumEclipse, auraA: '#EC4899', auraB: '#8B5CF6' },
  { img: IMAGES.albumNeonLights, auraA: '#06B6D4', auraB: '#A855F7' },
  { img: IMAGES.albumBetterDays, auraA: '#10B981', auraB: '#A476FF' },
];

export const LiquidBackground: React.FC = () => {
  const { currentTrack, appearance } = useNyrPlay();
  const [windowUnfocused, setWindowUnfocused] = useState(false);

  useEffect(() => {
    const onBlur = () => setWindowUnfocused(true);
    const onFocus = () => setWindowUnfocused(false);
    const onVis = () => setWindowUnfocused(document.visibilityState === 'hidden');
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const isLight = appearance.themeMode === 'light';
  const isAmoled = appearance.themeMode === 'amoled';
  const dimFactor = appearance.dimWhenUnfocused && windowUnfocused ? 0.42 : 1;

  const pack = PACK_META[appearance.bgPackIndex % PACK_META.length];
  const bgImage = appearance.bgSource === 'custom-wallpaper' ? pack.img : currentTrack.cover;
  const blurPx = Math.round((appearance.artworkBlur / 100) * 64);

  return (
    <div
      className="pointer-events-none fixed inset-0 overflow-hidden z-0 transition-opacity duration-500"
      style={{ opacity: dimFactor }}
      aria-hidden="true"
    >
      {/* Layer 1: Animated Artwork / Ambient Backdrop Pack diffusion */}
      {appearance.bgSource !== 'pure-obsidian' && appearance.bgSource !== 'mesh-gradient' && (
        <AnimatePresence mode="wait">
          <motion.div
            key={`${appearance.bgSource}-${bgImage}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: isLight ? 0.2 : isAmoled ? 0.18 : 0.36 }}
            exit={{ opacity: 0 }}
            transition={{ duration: appearance.dynamicTrackCrossfade ? 0.9 : 0.15 }}
            className="absolute inset-0"
          >
            <img
              src={bgImage}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover backdrop-animate"
              style={{
                filter: `blur(${blurPx}px) saturate(${appearance.colorSaturation}%)`,
              }}
            />
          </motion.div>
        </AnimatePresence>
      )}

      {/* Pack-specific flowing aurora tint when using Ambient Backdrop Packs */}
      {appearance.bgSource === 'custom-wallpaper' && (
        <>
          <div
            className="cloud-a absolute -top-20 left-1/4 w-[640px] h-[420px] rounded-full blur-3xl transition-colors duration-700"
            style={{
              background: `radial-gradient(circle, ${pack.auraA}66 0%, transparent 70%)`,
              opacity: isLight ? 0.25 : 0.55,
            }}
          />
          <div
            className="cloud-b absolute bottom-0 right-1/4 w-[620px] h-[420px] rounded-full blur-3xl transition-colors duration-700"
            style={{
              background: `radial-gradient(circle, ${pack.auraB}55 0%, transparent 70%)`,
              opacity: isLight ? 0.22 : 0.5,
            }}
          />
        </>
      )}

      {/* Mesh Gradient mode (animated) */}
      {appearance.bgSource === 'mesh-gradient' && (
        <div
          className="absolute -inset-12 backdrop-animate transition-all duration-700"
          style={{
            filter: `saturate(${appearance.colorSaturation}%)`,
            background: isLight
              ? `radial-gradient(at 15% 20%, ${appearance.accentColor}40 0px, transparent 55%), radial-gradient(at 85% 25%, #A476FF35 0px, transparent 50%), radial-gradient(at 50% 85%, ${appearance.accentColor}30 0px, transparent 55%)`
              : `radial-gradient(at 18% 18%, ${appearance.accentColor}66 0px, transparent 52%), radial-gradient(at 82% 24%, #A476FF44 0px, transparent 48%), radial-gradient(at 45% 88%, #52378766 0px, transparent 56%)`,
          }}
        />
      )}

      {/* Layer 2: Base scrim */}
      <div
        className={`absolute inset-0 transition-colors duration-300 ${
          isLight
            ? 'bg-gradient-to-br from-light-background/88 via-light-surface/82 to-light-surface-container/88'
            : isAmoled
              ? 'bg-gradient-to-br from-black/94 via-black/88 to-[#07050c]/94'
              : 'bg-gradient-to-br from-obsidian-deep/78 via-dark-surface/62 to-obsidian-deep/82'
        }`}
      />

      {/* Layer 3 & 4: Flowing liquid light waves */}
      {appearance.bgSource !== 'pure-obsidian' && (
        <>
          <div
            className="cloud-a absolute -top-36 -left-24 w-[760px] h-[380px] rotate-12 rounded-full blur-3xl transition-opacity duration-500"
            style={{
              background: `linear-gradient(to right, ${appearance.accentColor}66, rgba(164,118,255,0.22), transparent)`,
              opacity: isLight ? 0.35 : 0.85,
            }}
          />
          <div
            className="cloud-b absolute bottom-0 -right-24 w-[720px] h-[420px] -rotate-12 rounded-full blur-3xl transition-opacity duration-500"
            style={{
              background: `linear-gradient(to left, ${appearance.accentColor}55, rgba(82,55,135,0.38), transparent)`,
              opacity: isLight ? 0.3 : 0.85,
            }}
          />
          <div
            className="cloud-a absolute top-1/3 left-1/3 w-[520px] h-[260px] -rotate-6 rounded-full bg-lavender-glow/20 blur-3xl"
            style={{ opacity: isLight ? 0.22 : 0.7 }}
          />
        </>
      )}

      {/* Layer 5: Subtle atmospheric grain */}
      {appearance.ambientGrain > 0 && (
        <div
          className="absolute inset-0"
          style={{
            opacity: (appearance.ambientGrain / 100) * 0.45,
            backgroundImage: `radial-gradient(${isLight ? 'rgba(99,14,212,0.16)' : 'rgba(232,223,238,0.18)'} 1px, transparent 0)`,
            backgroundSize: '24px 24px',
          }}
        />
      )}
    </div>
  );
};
