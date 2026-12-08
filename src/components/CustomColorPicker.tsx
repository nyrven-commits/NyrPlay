import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getOnAccentColor } from '../utils/color';

interface CustomColorPickerProps {
  initialHex: string;
  onCancel: () => void;
  onApply: (hex: string) => void;
}

type PickerTab = 'spectrum' | 'palette' | 'rgb';

const CURATED_SWATCHES = [
  { name: 'Electric Purple', hex: '#7C3AED' },
  { name: 'Lavender Glow', hex: '#A476FF' },
  { name: 'Indigo Pulse', hex: '#6366F1' },
  { name: 'Cyber Mint', hex: '#10B981' },
  { name: 'Neon Cyan', hex: '#06B6D4' },
  { name: 'Cobalt Sky', hex: '#3B82F6' },
  { name: 'Crimson Rose', hex: '#F43F5E' },
  { name: 'Magenta Neon', hex: '#EC4899' },
  { name: 'Sunset Amber', hex: '#F59E0B' },
  { name: 'Coral Ember', hex: '#F97316' },
  { name: 'Lime Acid', hex: '#84CC16' },
  { name: 'Silver Frost', hex: '#94A3B8' },
];

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

function normalizeHex(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[0] + cleaned[0];
    const g = cleaned[1] + cleaned[1];
    const b = cleaned[2] + cleaned[2];
    return `#${(r + g + b).toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex) ?? '#7C3AED';
  const num = parseInt(norm.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToHsb(r: number, g: number, b: number): { h: number; s: number; b: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  return { h: Math.round(h), s: Math.round(s), b: Math.round(max * 100) };
}

function hsbToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vn - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

function hsbToHex(h: number, s: number, v: number): string {
  const { r, g, b } = hsbToRgb(h, s, v);
  return rgbToHex(r, g, b);
}

export const CustomColorPicker: React.FC<CustomColorPickerProps> = ({ initialHex, onCancel, onApply }) => {
  const [tab, setTab] = useState<PickerTab>('spectrum');
  const [hsb, setHsb] = useState<{ h: number; s: number; b: number }>(() => {
    const rgb = hexToRgb(initialHex);
    return rgbToHsb(rgb.r, rgb.g, rgb.b);
  });
  const [hexDraft, setHexDraft] = useState<string>(() => normalizeHex(initialHex) ?? '#7C3AED');

  const satBoxRef = useRef<HTMLDivElement | null>(null);
  const hueBarRef = useRef<HTMLDivElement | null>(null);
  const draggingMode = useRef<'sat' | 'hue' | null>(null);

  const activeRgb = useMemo(() => hsbToRgb(hsb.h, hsb.s, hsb.b), [hsb]);
  const activeHex = useMemo(() => rgbToHex(activeRgb.r, activeRgb.g, activeRgb.b), [activeRgb]);
  const activeInk = useMemo(() => getOnAccentColor(activeHex), [activeHex]);

  useEffect(() => {
    setHexDraft(activeHex);
  }, [activeHex]);

  const applyHexImmediate = (hex: string) => {
    const norm = normalizeHex(hex);
    if (!norm) return;
    const rgb = hexToRgb(norm);
    setHsb(rgbToHsb(rgb.r, rgb.g, rgb.b));
    setHexDraft(norm);
  };

  const updateSatFromPointer = (clientX: number, clientY: number) => {
    const el = satBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    const b = clamp((1 - (clientY - rect.top) / rect.height) * 100, 0, 100);
    setHsb((prev) => ({ ...prev, s: Math.round(s), b: Math.round(b) }));
  };

  const updateHueFromPointer = (clientX: number) => {
    const el = hueBarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const h = clamp(((clientX - rect.left) / rect.width) * 360, 0, 359);
    setHsb((prev) => ({ ...prev, h: Math.round(h) }));
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingMode.current === 'sat') updateSatFromPointer(e.clientX, e.clientY);
      else if (draggingMode.current === 'hue') updateHueFromPointer(e.clientX);
    };
    const onUp = () => {
      draggingMode.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const harmonies = useMemo(
    () => [
      { label: 'Soft Tint', hex: hsbToHex(hsb.h, Math.max(25, hsb.s - 30), Math.min(100, hsb.b + 15)) },
      { label: 'Vivid Core', hex: hsbToHex(hsb.h, 88, 92) },
      { label: 'Deep Tone', hex: hsbToHex(hsb.h, Math.min(100, hsb.s + 10), Math.max(35, hsb.b - 28)) },
      { label: 'Analogous', hex: hsbToHex((hsb.h + 32) % 360, hsb.s, hsb.b) },
      { label: 'Complement', hex: hsbToHex((hsb.h + 180) % 360, Math.max(45, hsb.s), Math.max(55, hsb.b)) },
    ],
    [hsb]
  );

  const hueColor = `hsl(${hsb.h}, 100%, 50%)`;

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="w-7 h-7 rounded-lg border border-white/25 shadow-md shrink-0"
            style={{ backgroundColor: activeHex, boxShadow: `0 0 18px ${activeHex}66` }}
          />
          <div>
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface leading-tight">
              Accent Colour Picker
            </h2>
            <p className="font-mono text-mono-sm text-dark-on-surface-variant">
              HSB {hsb.h}° • {hsb.s}% • {hsb.b}%
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close colour picker"
          onClick={onCancel}
          className="p-1.5 rounded-full text-dark-outline hover:text-dark-on-surface hover:bg-white/10 transition-colors"
        >
          <span className="material-symbols-outlined text-title-md">close</span>
        </button>
      </div>

      {/* Colour Tab Switcher */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-black/15 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/10">
        {(
          [
            { id: 'spectrum', label: 'Spectrum', icon: 'gradient' },
            { id: 'palette', label: 'Palette', icon: 'palette' },
            { id: 'rgb', label: 'RGB Sliders', icon: 'tune' },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-2 px-2.5 rounded-md font-label text-label-sm inline-flex items-center justify-center gap-1.5 transition-all ${
                active
                  ? 'bg-dark-primary-container text-dark-on-primary-container shadow'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-label-lg">{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: SPECTRUM (2D HSB + HUE BAR) */}
      {tab === 'spectrum' && (
        <div className="flex flex-col gap-3.5">
          <div
            ref={satBoxRef}
            role="slider"
            aria-label="Color saturation and brightness"
            aria-valuetext={activeHex}
            tabIndex={0}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              draggingMode.current = 'sat';
              e.currentTarget.setPointerCapture?.(e.pointerId);
              updateSatFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (draggingMode.current === 'sat') {
                e.stopPropagation();
                updateSatFromPointer(e.clientX, e.clientY);
              }
            }}
            onPointerUp={(e) => {
              if (draggingMode.current === 'sat') {
                draggingMode.current = null;
                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                  e.currentTarget.releasePointerCapture?.(e.pointerId);
                }
              }
            }}
            onPointerCancel={() => {
              draggingMode.current = null;
            }}
            className="relative w-full h-44 rounded-xl overflow-hidden cursor-crosshair border border-white/20 select-none touch-none"
            style={{ backgroundColor: hueColor }}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-white to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-black to-transparent" />
            <div
              className="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.65)] pointer-events-none"
              style={{
                left: `${hsb.s}%`,
                top: `${100 - hsb.b}%`,
                backgroundColor: activeHex,
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-dark-on-surface-variant">Hue</span>
              <span className="font-mono text-mono-sm text-dark-primary tabular-nums">{hsb.h}°</span>
            </div>
            <div
              ref={hueBarRef}
              role="slider"
              aria-label="Color hue"
              aria-valuemin={0}
              aria-valuemax={359}
              aria-valuenow={hsb.h}
              tabIndex={0}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                draggingMode.current = 'hue';
                e.currentTarget.setPointerCapture?.(e.pointerId);
                updateHueFromPointer(e.clientX);
              }}
              onPointerMove={(e) => {
                if (draggingMode.current === 'hue') {
                  e.stopPropagation();
                  updateHueFromPointer(e.clientX);
                }
              }}
              onPointerUp={(e) => {
                if (draggingMode.current === 'hue') {
                  draggingMode.current = null;
                  if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                    e.currentTarget.releasePointerCapture?.(e.pointerId);
                  }
                }
              }}
              onPointerCancel={() => {
                draggingMode.current = null;
              }}
              className="relative h-4 w-full rounded-full cursor-ew-resize border border-white/20 select-none touch-none"
              style={{
                background:
                  'linear-gradient(90deg, #FF0000 0%, #FFFF00 17%, #00FF00 33%, #00FFFF 50%, #0000FF 67%, #FF00FF 83%, #FF0000 100%)',
              }}
            >
              <div
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-white shadow-md pointer-events-none"
                style={{
                  left: `${(hsb.h / 359) * 100}%`,
                  backgroundColor: hueColor,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PALETTE SWATCHES + HARMONIES */}
      {tab === 'palette' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-dark-on-surface-variant">Studio Swatches</span>
            <div className="grid grid-cols-6 gap-2.5">
              {CURATED_SWATCHES.map((sw) => {
                const selected = activeHex === sw.hex;
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    title={`${sw.name} (${sw.hex})`}
                    onClick={() => applyHexImmediate(sw.hex)}
                    className={`h-9 rounded-lg border transition-transform hover:scale-105 ${
                      selected ? 'border-white ring-2 ring-white/70 scale-105' : 'border-white/15'
                    }`}
                    style={{ backgroundColor: sw.hex }}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-dark-on-surface-variant">
              Generated Harmonies from {activeHex}
            </span>
            <div className="grid grid-cols-5 gap-2">
              {harmonies.map((har) => (
                <button
                  key={har.label}
                  type="button"
                  onClick={() => applyHexImmediate(har.hex)}
                  className="p-2 rounded-lg bg-black/15 dark:bg-dark-surface-container-low/75 border border-white/10 hover:border-white/30 flex flex-col items-center gap-1.5 transition-colors"
                >
                  <span
                    className="w-full h-6 rounded-md border border-white/15"
                    style={{ backgroundColor: har.hex }}
                  />
                  <span className="font-mono text-[10px] text-dark-on-surface-variant truncate w-full text-center">
                    {har.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RGB SLIDERS */}
      {tab === 'rgb' && (
        <div className="flex flex-col gap-3.5 py-1">
          {(
            [
              {
                key: 'r' as const,
                label: 'Red',
                val: activeRgb.r,
                grad: `linear-gradient(90deg, rgb(0,${activeRgb.g},${activeRgb.b}), rgb(255,${activeRgb.g},${activeRgb.b}))`,
              },
              {
                key: 'g' as const,
                label: 'Green',
                val: activeRgb.g,
                grad: `linear-gradient(90deg, rgb(${activeRgb.r},0,${activeRgb.b}), rgb(${activeRgb.r},255,${activeRgb.b}))`,
              },
              {
                key: 'b' as const,
                label: 'Blue',
                val: activeRgb.b,
                grad: `linear-gradient(90deg, rgb(${activeRgb.r},${activeRgb.g},0), rgb(${activeRgb.r},${activeRgb.g},255))`,
              },
            ]
          ).map((ch) => (
            <div key={ch.key} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-dark-on-surface-variant">{ch.label}</span>
                <span className="font-mono text-mono-sm text-dark-on-surface tabular-nums">{ch.val}</span>
              </div>
              <input
                type="range"
                min={0}
                max={255}
                value={ch.val}
                onChange={(e) => {
                  const next = { ...activeRgb, [ch.key]: Number(e.target.value) };
                  setHsb(rgbToHsb(next.r, next.g, next.b));
                }}
                aria-label={`${ch.label} channel`}
                className="w-full h-3 rounded-full appearance-none cursor-pointer border border-white/20 accent-white"
                style={{ background: ch.grad }}
              />
            </div>
          ))}
        </div>
      )}

      {/* Hex Input + Live UI Preview Strip */}
      <div className="p-3 rounded-xl bg-black/15 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="font-label text-label-sm text-dark-on-surface-variant">HEX</span>
          <input
            type="text"
            value={hexDraft}
            maxLength={7}
            onChange={(e) => {
              const val = e.target.value;
              setHexDraft(val);
              const norm = normalizeHex(val);
              if (norm) {
                const rgb = hexToRgb(norm);
                setHsb(rgbToHsb(rgb.r, rgb.g, rgb.b));
              }
            }}
            className="w-28 px-3 py-1.5 rounded-lg bg-black/10 dark:bg-obsidian-deep/80 border border-white/15 font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-white/40 uppercase"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-mono-sm text-dark-on-surface-variant hidden sm:inline">Preview</span>
          <span
            className="px-3.5 py-1.5 rounded-full font-label text-label-sm shadow-md"
            style={{ backgroundColor: activeHex, color: activeInk, boxShadow: `0 6px 18px ${activeHex}55` }}
          >
            NyrPlay Accent
          </span>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center justify-end gap-2.5 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 rounded-full bg-black/5 dark:bg-dark-surface-container-high border border-black/10 dark:border-white/15 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-white/10"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onApply(activeHex)}
          className="px-5 py-2 rounded-full font-label text-label-md shadow-lg hover:brightness-110 transition-all"
          style={{ backgroundColor: activeHex, color: activeInk }}
        >
          Apply Colour
        </button>
      </div>
    </div>
  );
};
