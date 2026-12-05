import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { IMAGES } from '../data/catalog';
import { useNyrPlay } from '../context/NyrPlayContext';

const BOOT_PHASES = [
  'Warming Liquid Glass Shaders...',
  'Calibrating 10-Band Web Audio DSP...',
  'Syncing Hi-Res Library & Atmosphere...',
];

export const OpeningSplash: React.FC = () => {
  const { splashVisible, dismissSplash } = useNyrPlay();
  const [phaseIdx, setPhaseIdx] = useState(0);

  useEffect(() => {
    if (!splashVisible) return;
    const p1 = window.setTimeout(() => setPhaseIdx(1), 520);
    const p2 = window.setTimeout(() => setPhaseIdx(2), 1080);
    const done = window.setTimeout(() => dismissSplash(), 1850);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        dismissSplash();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(p1);
      window.clearTimeout(p2);
      window.clearTimeout(done);
      window.removeEventListener('keydown', onKey);
    };
  }, [splashVisible, dismissSplash]);

  return (
    <AnimatePresence>
      {splashVisible && (
        <motion.div
          key="nyrplay-splash"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.07, filter: 'blur(20px)' }}
          transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
          onClick={dismissSplash}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-obsidian-deep/95 cursor-pointer select-none overflow-hidden p-6"
        >
          {/* Ambient Multi-Layer Orbs */}
          <motion.div
            initial={{ scale: 0.65, opacity: 0 }}
            animate={{ scale: 1.2, opacity: 0.55 }}
            exit={{ scale: 1.45, opacity: 0 }}
            transition={{ duration: 1.4, ease: 'easeOut' }}
            className="absolute w-[620px] h-[620px] rounded-full bg-electric-purple/35 blur-[130px] pointer-events-none"
          />
          <motion.div
            initial={{ scale: 0.6, opacity: 0, x: 90, y: -60 }}
            animate={{ scale: 1.1, opacity: 0.38, x: 110, y: -80 }}
            exit={{ scale: 1.35, opacity: 0 }}
            transition={{ duration: 1.6, delay: 0.1, ease: 'easeOut' }}
            className="absolute w-[420px] h-[420px] rounded-full bg-lavender-glow/25 blur-[100px] pointer-events-none"
          />
          <motion.div
            initial={{ scale: 0.6, opacity: 0, x: -110, y: 80 }}
            animate={{ scale: 1.05, opacity: 0.25, x: -90, y: 70 }}
            transition={{ duration: 1.6, delay: 0.2, ease: 'easeOut' }}
            className="absolute w-[360px] h-[360px] rounded-full bg-dark-secondary/25 blur-[100px] pointer-events-none"
          />

          {/* Central Liquid Glass Launch Card */}
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -18, scale: 1.04 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-[min(92vw,440px)] rounded-3xl liquid-glass border border-white/20 p-8 md:p-9 shadow-2xl flex flex-col items-center gap-6"
          >
            {/* Card Top Status Bar */}
            <div className="w-full flex items-center justify-between">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-white/5 border border-white/10">
                <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
                <span className="font-mono text-mono-sm text-dark-on-surface-variant">WASAPI 24-bit</span>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-electric-purple/25 border border-lavender-glow/40 font-mono text-mono-sm text-dark-primary">
                V1.0
              </span>
            </div>

            {/* Orbital Emblem + Animated Spectrum Halo */}
            <div className="relative flex items-center justify-center my-1">
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 12, repeat: Infinity, ease: 'linear' }}
                className="absolute -inset-4 rounded-[2rem] border border-lavender-glow/20 border-t-lavender-glow/75 pointer-events-none"
              />
              <motion.div
                animate={{ rotate: -360 }}
                transition={{ duration: 18, repeat: Infinity, ease: 'linear' }}
                className="absolute -inset-7 rounded-[2.5rem] border border-electric-purple/15 border-b-dark-primary/50 pointer-events-none"
              />
              <motion.div
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.55, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
                className="w-24 h-24 rounded-2xl bg-dark-surface-container-low/80 border border-white/20 flex items-center justify-center shadow-[0_0_40px_rgba(124,58,237,0.35)]"
              >
                <img
                  src={IMAGES.logo}
                  alt="NyrPlay"
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 object-contain drop-shadow-[0_0_24px_rgba(164,118,255,0.8)]"
                />
              </motion.div>
            </div>

            {/* Brand Title + Tagline */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.18 }}
              className="text-center flex flex-col items-center gap-1.5"
            >
              <h1 className="font-display text-display-lg text-dark-on-surface tracking-tight leading-none">
                NyrPlay
              </h1>
              <p className="font-body text-body-md text-dark-on-surface-variant">
                Your Music. Your Atmosphere. Your Control.
              </p>
            </motion.div>

            {/* 5-Bar Live Spectrum + Progress */}
            <div className="w-full flex flex-col items-center gap-3">
              <div className="flex items-end justify-center gap-1.5 h-5" aria-hidden="true">
                {[0.45, 0.85, 1, 0.7, 0.5].map((amp, i) => (
                  <motion.span
                    key={i}
                    animate={{ scaleY: [0.3, amp, 0.45, amp * 0.9, 0.3] }}
                    transition={{
                      duration: 0.95 + i * 0.1,
                      repeat: Infinity,
                      ease: 'easeInOut',
                      delay: i * 0.08,
                    }}
                    className="w-1 h-full origin-bottom rounded-full bg-gradient-to-t from-electric-purple to-dark-primary"
                  />
                ))}
              </div>

              <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: '0%' }}
                  transition={{ duration: 1.65, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full w-full rounded-full bg-gradient-to-r from-electric-purple via-lavender-glow to-dark-primary"
                />
              </div>

              <div className="w-full flex items-center justify-between gap-2 text-center">
                <AnimatePresence mode="wait">
                  <motion.span
                    key={phaseIdx}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22 }}
                    className="font-mono text-mono-sm text-dark-primary truncate"
                  >
                    {BOOT_PHASES[phaseIdx]}
                  </motion.span>
                </AnimatePresence>
                <span className="font-mono text-mono-sm text-dark-outline shrink-0">Click to skip</span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
