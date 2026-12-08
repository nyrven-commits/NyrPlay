import React, { useEffect, useRef } from 'react';
import { audioEngine } from '../audio/synthAudioEngine';
import { hexToRgbTriplet } from '../utils/accentBootstrap';

interface LyricsAuroraCanvasProps {
  isPlaying: boolean;
  accentColor?: string;
  reducedMotion?: boolean;
}

interface OrbParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  radius: number;
  tintShift: number;
}

function parseRgbString(rgb: string): [number, number, number] {
  const parts = rgb.split(',').map((n) => parseInt(n.trim(), 10));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return [parts[0], parts[1], parts[2]];
  }
  return [124, 58, 237];
}

function shiftAccentRgb(base: [number, number, number], shift: number): [number, number, number] {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return [
    clampByte(base[0] * (1 - shift * 0.25) + 255 * shift * 0.35),
    clampByte(base[1] * (1 - shift * 0.15) + 190 * shift * 0.32),
    clampByte(base[2] + 45 * shift),
  ];
}

export const LyricsAuroraCanvas: React.FC<LyricsAuroraCanvasProps> = ({
  isPlaying,
  accentColor,
  reducedMotion = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputRef = useRef({ isPlaying, accentColor, reducedMotion });
  inputRef.current = { isPlaying, accentColor, reducedMotion };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const orbs: OrbParticle[] = Array.from({ length: 5 }, (_, i) => ({
      x: 0.14 + (i * 0.18) % 0.78,
      y: 0.24 + ((i * 0.27) % 0.56),
      vx: (i % 2 === 0 ? 1 : -1) * (0.045 + i * 0.011),
      vy: (i % 3 === 0 ? -1 : 1) * (0.036 + i * 0.009),
      phase: i * 1.37,
      radius: 0.24 + (i % 3) * 0.06,
      tintShift: (i % 3) * 0.35,
    }));

    let playBlend = inputRef.current.isPlaying ? 1 : 0;
    let waveTime = 0;
    let orbTime = 0;
    let smoothedBass = 0;
    let smoothedMid = 0;
    let smoothedTreble = 0;
    const smoothedBands = new Float32Array(8);
    let lastTs = performance.now();
    let rafId = 0;

    const resize = () => {
      const scale = 0.4;
      const w = Math.max(320, Math.round(window.innerWidth * scale));
      const h = Math.max(180, Math.round(window.innerHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    resize();
    window.addEventListener('resize', resize);

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const { isPlaying: playing, accentColor: accent, reducedMotion: reduced } = inputRef.current;
      const cssAccentRgb =
        accent && /^#[0-9a-fA-F]{3,6}$/.test(accent.trim())
          ? hexToRgbTriplet(accent)
          : getComputedStyle(document.documentElement).getPropertyValue('--nyr-accent-rgb') ||
            '124, 58, 237';
      const baseRgb = parseRgbString(cssAccentRgb);

      // Continuous cross-blend between paused orbs (0) and bottom music-reactive aurora (1)
      const targetBlend = playing ? 1 : 0;
      playBlend += (targetBlend - playBlend) * (1 - Math.exp(-3.4 * dt));

      const raw = playing ? audioEngine.getFrequencyBands() : { bass: 0, mid: 0, treble: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0] };
      const audioRate = 1 - Math.exp(-12 * dt);
      smoothedBass += (raw.bass - smoothedBass) * audioRate;
      smoothedMid += (raw.mid - smoothedMid) * audioRate;
      smoothedTreble += (raw.treble - smoothedTreble) * audioRate;
      for (let i = 0; i < 8; i += 1) {
        smoothedBands[i] += ((raw.bands[i] ?? 0) - smoothedBands[i]) * audioRate;
      }

      const speedScale = reduced ? 0.25 : 1;
      waveTime += dt * (1.1 + smoothedBass * 1.4) * speedScale;
      orbTime += dt * speedScale;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // 1. Paused Orbs Layer (smoothly wanders in random/lissajous drift, fades cleanly as music resumes)
      const orbVisibility = Math.max(0, 1 - playBlend * 0.88);
      if (orbVisibility > 0.015) {
        for (const orb of orbs) {
          orb.x += orb.vx * dt * speedScale * 0.72 + Math.sin(orbTime * 0.37 + orb.phase) * 0.00055;
          orb.y += orb.vy * dt * speedScale * 0.72 + Math.cos(orbTime * 0.31 + orb.phase) * 0.00045;

          if (orb.x < 0.08) {
            orb.x = 0.08;
            orb.vx = Math.abs(orb.vx);
          } else if (orb.x > 0.92) {
            orb.x = 0.92;
            orb.vx = -Math.abs(orb.vx);
          }
          if (orb.y < 0.14) {
            orb.y = 0.14;
            orb.vy = Math.abs(orb.vy);
          } else if (orb.y > 0.86) {
            orb.y = 0.86;
            orb.vy = -Math.abs(orb.vy);
          }

          const ox = orb.x * w;
          // Gently slide orbs down slightly toward horizon during pause -> play transition
          const oy = (orb.y + playBlend * 0.14) * h;
          const r = Math.min(w, h) * orb.radius * (0.9 + 0.12 * Math.sin(orbTime * 0.8 + orb.phase));
          const [cr, cg, cb] = shiftAccentRgb(baseRgb, orb.tintShift);

          const grad = ctx.createRadialGradient(ox, oy, 0, ox, oy, r);
          grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${(0.22 * orbVisibility).toFixed(3)})`);
          grad.addColorStop(0.5, `rgba(${cr}, ${cg}, ${cb}, ${(0.08 * orbVisibility).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(ox, oy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 2. Playing Bottom-Up Reactive Aurora Waves Layer (softened atmospheric glow so buttons stay crisp)
      const auroraVisibility = playBlend;
      if (auroraVisibility > 0.015) {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';

        const waveLayers = [
          {
            baseRise: 0.25,
            amp: 0.055 + smoothedBass * 0.11,
            freq: 2.2,
            speed: 1.0,
            alpha: 0.26,
            shift: 0,
            bandOffset: 0,
          },
          {
            baseRise: 0.20,
            amp: 0.045 + smoothedMid * 0.10,
            freq: 3.1,
            speed: -1.25,
            alpha: 0.19,
            shift: 0.35,
            bandOffset: 2,
          },
          {
            baseRise: 0.14,
            amp: 0.035 + smoothedTreble * 0.08,
            freq: 4.3,
            speed: 1.55,
            alpha: 0.13,
            shift: 0.6,
            bandOffset: 5,
          },
        ];

        for (let l = 0; l < waveLayers.length; l += 1) {
          const cfg = waveLayers[l];
          const [cr, cg, cb] = shiftAccentRgb(baseRgb, cfg.shift);
          const steps = 28;

          let minPeakY = h;
          const pts: Array<{ x: number; y: number }> = [];
          for (let s = 0; s <= steps; s += 1) {
            const normX = s / steps;
            const bandIdx = Math.min(7, cfg.bandOffset + Math.floor(normX * 4));
            const bandBoost = smoothedBands[bandIdx] * 0.07;
            const harmonic1 = Math.sin(normX * Math.PI * cfg.freq + waveTime * cfg.speed + l * 1.4);
            const harmonic2 =
              Math.cos(normX * Math.PI * (cfg.freq * 1.65) - waveTime * cfg.speed * 0.8 + l) * 0.45;
            const riseFraction =
              (cfg.baseRise + bandBoost + (harmonic1 + harmonic2) * cfg.amp) * auroraVisibility;
            const py = h - Math.max(8, riseFraction * h);
            if (py < minPeakY) minPeakY = py;
            pts.push({ x: normX * w, y: py });
          }

          const vGrad = ctx.createLinearGradient(0, h, 0, Math.max(0, minPeakY - h * 0.08));
          vGrad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${(cfg.alpha * auroraVisibility).toFixed(3)})`);
          vGrad.addColorStop(0.55, `rgba(${cr}, ${cg}, ${cb}, ${(cfg.alpha * 0.38 * auroraVisibility).toFixed(3)})`);
          vGrad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);

          ctx.fillStyle = vGrad;
          ctx.beginPath();
          ctx.moveTo(0, h);
          ctx.lineTo(pts[0].x, pts[0].y);
          for (let s = 1; s < pts.length; s += 1) {
            const prev = pts[s - 1];
            const curr = pts[s];
            const cx = (prev.x + curr.x) * 0.5;
            const cy = (prev.y + curr.y) * 0.5;
            ctx.quadraticCurveTo(prev.x, prev.y, cx, cy);
          }
          const last = pts[pts.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      <canvas
        ref={canvasRef}
        className="w-full h-full block blur-3xl scale-105 opacity-85"
      />
    </div>
  );
};
