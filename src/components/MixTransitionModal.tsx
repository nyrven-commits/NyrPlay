import React, { useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from '../audio/synthAudioEngine';
import type {
  MixBars,
  MixCurvePoint,
  MixCustomCurves,
  MixPresetId,
  MixTransitionConfig,
  Track,
} from '../types/nyrplay';
import {
  MIX_BAR_OPTIONS,
  MIX_EFFECT_OPTIONS,
  MIX_EQ_OPTIONS,
  MIX_PRESETS,
  MIX_VOLUME_OPTIONS,
  camelotKeyForTrack,
  extractDefaultCurveKnots,
  sampleTransitionCurves,
  transitionDurationSec,
} from '../utils/mixEngine';
import { GlassSelect } from './GlassSelect';
import { LiquidImage } from './Shimmer';

interface MixTransitionModalProps {
  playlistId: string;
  fromTrack: Track;
  toTrack: Track;
  initialConfig: MixTransitionConfig;
  onSave: (config: MixTransitionConfig) => void;
  onApplyAll: (preset: MixPresetId) => void;
  onClose: () => void;
}

type EditableCurveKey = keyof MixCustomCurves;

const SVG_W = 480;
const SVG_H = 190;
const PAD_Y = 18;

const CURVE_META: Record<
  EditableCurveKey,
  { label: string; color: string; pillClass: string; activePillClass: string }
> = {
  volumeIn: {
    label: 'Vol Masuk',
    color: '#2DD4BF',
    pillClass: 'text-teal-300 border-white/10 bg-white/5 hover:bg-teal-500/15',
    activePillClass: 'text-teal-200 border-teal-400/70 bg-teal-500/20 shadow-[0_0_12px_rgba(45,212,191,0.28)]',
  },
  volumeOut: {
    label: 'Vol Keluar',
    color: '#38BDF8',
    pillClass: 'text-sky-300 border-white/10 bg-white/5 hover:bg-sky-500/15',
    activePillClass: 'text-sky-200 border-sky-400/70 bg-sky-500/20 shadow-[0_0_12px_rgba(56,189,248,0.28)]',
  },
  eq: {
    label: 'EQ Bass',
    color: '#FACC15',
    pillClass: 'text-amber-300 border-white/10 bg-white/5 hover:bg-amber-500/15',
    activePillClass: 'text-amber-200 border-amber-400/70 bg-amber-500/20 shadow-[0_0_12px_rgba(250,204,21,0.25)]',
  },
  fx: {
    label: 'Effects',
    color: '#E879F9',
    pillClass: 'text-fuchsia-300 border-white/10 bg-white/5 hover:bg-fuchsia-500/15',
    activePillClass: 'text-fuchsia-200 border-fuchsia-400/70 bg-fuchsia-500/20 shadow-[0_0_12px_rgba(232,121,249,0.28)]',
  },
};

function pointToSvg(t: number, v: number): { x: number; y: number } {
  const x = Math.max(0, Math.min(1, t)) * SVG_W;
  const clampedV = Math.max(0, Math.min(1, v));
  const y = SVG_H - PAD_Y - clampedV * (SVG_H - PAD_Y * 2);
  return { x, y };
}

function polylinePoints(values: number[]): string {
  const n = Math.max(1, values.length - 1);
  return values
    .map((v, i) => {
      const { x, y } = pointToSvg(i / n, v);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export const MixTransitionModal: React.FC<MixTransitionModalProps> = ({
  fromTrack,
  toTrack,
  initialConfig,
  onSave,
  onApplyAll,
  onClose,
}) => {
  const [config, setConfig] = useState<MixTransitionConfig>(initialConfig);
  const [activeLayer, setActiveLayer] = useState<EditableCurveKey>('volumeIn');
  const [dragKnotIdx, setDragKnotIdx] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setConfig(initialConfig);
  }, [initialConfig]);

  useEffect(() => {
    return () => {
      audioEngine.stopMixPreview();
    };
  }, []);

  // Automatically fallback if user turns off EQ/Effects while editing them
  useEffect(() => {
    if (activeLayer === 'eq' && config.eqMode === 'off') {
      setActiveLayer('volumeIn');
    } else if (activeLayer === 'fx' && config.effectMode === 'off') {
      setActiveLayer('volumeIn');
    }
  }, [activeLayer, config.eqMode, config.effectMode]);

  const fromKey = useMemo(() => camelotKeyForTrack(fromTrack.id, fromTrack.bpm), [fromTrack.id, fromTrack.bpm]);
  const toKey = useMemo(() => camelotKeyForTrack(toTrack.id, toTrack.bpm), [toTrack.id, toTrack.bpm]);
  const durSec = useMemo(() => transitionDurationSec(config.bars, fromTrack.bpm), [config.bars, fromTrack.bpm]);
  const curves = useMemo(() => sampleTransitionCurves(config, 48), [config]);

  const activeKnots = useMemo<MixCurvePoint[]>(() => {
    const existing = config.customCurves?.[activeLayer];
    if (existing && existing.length >= 2) return existing;
    return extractDefaultCurveKnots(config)[activeLayer];
  }, [activeLayer, config]);

  const hasAnyCustomCurve = Boolean(
    config.customCurves &&
      (config.customCurves.volumeIn?.length ||
        config.customCurves.volumeOut?.length ||
        config.customCurves.eq?.length ||
        config.customCurves.fx?.length)
  );

  const outWave = useMemo(() => {
    const raw = fromTrack.waveform?.length ? fromTrack.waveform : Array.from({ length: 36 }, (_, i) => 35 + ((i * 19) % 55));
    return Array.from({ length: 36 }, (_, i) => raw[i % raw.length] ?? 48);
  }, [fromTrack.waveform]);

  const inWave = useMemo(() => {
    const raw = toTrack.waveform?.length ? toTrack.waveform : Array.from({ length: 36 }, (_, i) => 32 + ((i * 23) % 58));
    return Array.from({ length: 36 }, (_, i) => raw[i % raw.length] ?? 48);
  }, [toTrack.waveform]);

  const handleTogglePreview = () => {
    if (previewing) {
      audioEngine.stopMixPreview();
      setPreviewing(false);
      setPreviewProgress(0);
      return;
    }
    setPreviewing(true);
    setPreviewProgress(0);
    void audioEngine.previewMixTransition(fromTrack, toTrack, config, {
      onProgress: (t) => setPreviewProgress(t),
      onEnd: () => {
        setPreviewing(false);
        setPreviewProgress(0);
      },
    });
  };

  const applyPreset = (presetId: MixPresetId) => {
    setConfig({ ...MIX_PRESETS[presetId] });
  };

  const patchConfig = (patch: Partial<MixTransitionConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  };

  const updateActiveKnots = (updater: (pts: MixCurvePoint[]) => MixCurvePoint[]) => {
    setConfig((prev) => {
      const current = prev.customCurves?.[activeLayer]?.length
        ? [...prev.customCurves[activeLayer]!]
        : extractDefaultCurveKnots(prev)[activeLayer];
      const nextPts = updater(current);
      return {
        ...prev,
        customCurves: {
          ...prev.customCurves,
          [activeLayer]: nextPts,
        },
      };
    });
  };

  const clientToNormalized = (clientX: number, clientY: number): { t: number; v: number } => {
    const svg = svgRef.current;
    if (!svg) return { t: 0.5, v: 0.5 };
    const rect = svg.getBoundingClientRect();
    const rawT = clamp01((clientX - rect.left) / Math.max(1, rect.width));
    const py = ((clientY - rect.top) / Math.max(1, rect.height)) * SVG_H;
    const rawV = clamp01((SVG_H - PAD_Y - py) / (SVG_H - PAD_Y * 2));
    return { t: Number(rawT.toFixed(3)), v: Number(rawV.toFixed(3)) };
  };

  const moveKnotFromPointer = (knotIndex: number, clientX: number, clientY: number) => {
    const { t, v } = clientToNormalized(clientX, clientY);
    updateActiveKnots((pts) => {
      const next = [...pts];
      if (!next[knotIndex]) return next;
      const isFirst = knotIndex === 0;
      const isLast = knotIndex === next.length - 1;
      let clampedT = t;
      if (isFirst) clampedT = 0;
      else if (isLast) clampedT = 1;
      else {
        const minT = (next[knotIndex - 1]?.t ?? 0) + 0.04;
        const maxT = (next[knotIndex + 1]?.t ?? 1) - 0.04;
        clampedT = Math.max(minT, Math.min(maxT, t));
      }
      next[knotIndex] = { t: Number(clampedT.toFixed(3)), v };
      return next;
    });
  };

  const handleSvgDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeKnots.length >= 8) return;
    const { t, v } = clientToNormalized(e.clientX, e.clientY);
    updateActiveKnots((pts) => {
      const tooClose = pts.some((p) => Math.abs(p.t - t) < 0.05);
      if (tooClose) return pts;
      return [...pts, { t, v }].sort((a, b) => a.t - b.t);
    });
  };

  const volumeGlassOptions = useMemo(
    () =>
      MIX_VOLUME_OPTIONS.map((opt) => ({
        value: opt.id,
        label: opt.label,
        icon: 'volume_up',
      })),
    []
  );

  const eqGlassOptions = useMemo(
    () =>
      MIX_EQ_OPTIONS.map((opt) => ({
        value: opt.id,
        label: opt.label,
        icon: opt.id === 'off' ? 'equalizer' : 'graphic_eq',
      })),
    []
  );

  const effectGlassOptions = useMemo(
    () =>
      MIX_EFFECT_OPTIONS.map((opt) => ({
        value: opt.id,
        label: opt.label,
        icon: opt.id === 'off' ? 'block' : 'blur_on',
      })),
    []
  );

  const draggedKnot = dragKnotIdx !== null ? activeKnots[dragKnotIdx] ?? null : null;

  return (
    <div className="flex flex-col gap-3.5 max-h-[85vh] overflow-y-auto pr-1">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface flex items-center gap-2">
            <span className="material-symbols-outlined text-dark-primary text-title-lg">graphic_eq</span>
            <span>Mix Transition Editor</span>
          </h2>
          <p className="font-body text-label-sm text-dark-on-surface-variant">
            Atur dan tarik titik kurva perpindahan secara langsung ({durSec}s · {config.bars} bars)
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            audioEngine.stopMixPreview();
            onClose();
          }}
          aria-label="Tutup Mix Editor"
          className="p-1.5 rounded-full text-dark-outline hover:text-dark-on-surface hover:bg-white/10"
        >
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>

      {/* Outgoing Track Pill */}
      <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-white/5 border border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <LiquidImage
            src={fromTrack.cover}
            alt={fromTrack.title}
            wrapperClassName="w-9 h-9 rounded-md shrink-0"
            className="w-full h-full object-cover"
          />
          <div className="min-w-0">
            <p className="font-title text-label-md text-dark-on-surface truncate">
              Keluar: {fromTrack.title}
            </p>
            <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
              {fromTrack.artist}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-mono-sm text-dark-on-surface-variant">
            {fromTrack.bpm || 120} bpm
          </span>
          <span className={`px-1.5 py-0.5 rounded border font-mono text-[11px] ${fromKey.colorClass}`}>
            {fromKey.code}
          </span>
        </div>
      </div>

      {/* Beat Grid + Dual Waveforms + Interactive Draggable Curves */}
      <div className="relative rounded-2xl bg-[#121216] border border-white/15 p-3">
        {/* Top Curve Selector & Reset Bar */}
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['volumeIn', 'volumeOut', 'eq', 'fx'] as EditableCurveKey[]).map((layerKey) => {
              const meta = CURVE_META[layerKey];
              const disabled =
                (layerKey === 'eq' && config.eqMode === 'off') ||
                (layerKey === 'fx' && config.effectMode === 'off');
              const isSelected = activeLayer === layerKey;
              const isCustomized = Boolean(config.customCurves?.[layerKey]?.length);
              return (
                <button
                  key={layerKey}
                  type="button"
                  disabled={disabled}
                  onClick={() => setActiveLayer(layerKey)}
                  className={`px-2.5 py-1 rounded-full border font-mono text-[11px] inline-flex items-center gap-1.5 transition-all disabled:opacity-35 disabled:cursor-not-allowed ${
                    isSelected ? meta.activePillClass : meta.pillClass
                  }`}
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.color }} />
                  <span>{meta.label}</span>
                  {isCustomized && <span className="text-[9px] opacity-80">• custom</span>}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            {hasAnyCustomCurve && (
              <button
                type="button"
                onClick={() => patchConfig({ customCurves: undefined })}
                className="px-2.5 py-1 rounded-full bg-white/5 border border-white/15 font-mono text-[11px] text-dark-on-surface-variant hover:text-white hover:bg-white/10 inline-flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[13px]">restart_alt</span>
                <span>Reset Kurva</span>
              </button>
            )}
          </div>
        </div>

        {/* Interactive Canvas */}
        <div className="relative h-52 rounded-xl bg-[#18181f] border border-white/10 overflow-hidden select-none">
          {/* Beat grid lines */}
          <div
            className="absolute inset-0 grid pointer-events-none"
            style={{ gridTemplateColumns: `repeat(${Math.min(16, config.bars * 2)}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: Math.min(16, config.bars * 2) }, (_, idx) => (
              <div
                key={idx}
                className={`h-full border-r ${idx % 4 === 3 ? 'border-white/15' : 'border-white/5'}`}
              />
            ))}
          </div>

          {/* Center horizontal divider */}
          <div className="absolute left-0 right-0 top-1/2 h-px bg-white/10 pointer-events-none" />

          {/* Top Outgoing Track Waveform */}
          <div className="absolute left-3 right-3 top-3 h-16 flex items-center justify-between gap-1 pointer-events-none">
            {outWave.map((val, idx) => {
              const fade = 1 - Math.max(0, (idx / outWave.length - 0.5) * 1.45);
              return (
                <div
                  key={`out-w-${idx}`}
                  className="flex-1 rounded-full bg-white/60 transition-all"
                  style={{
                    height: `${Math.max(14, val * 0.88)}%`,
                    opacity: Math.max(0.16, fade * 0.8),
                  }}
                />
              );
            })}
          </div>

          {/* Bottom Incoming Track Waveform */}
          <div className="absolute left-3 right-3 bottom-3 h-16 flex items-center justify-between gap-1 pointer-events-none">
            {inWave.map((val, idx) => {
              const rise = Math.min(1, 0.25 + (idx / inWave.length) * 0.95);
              return (
                <div
                  key={`in-w-${idx}`}
                  className="flex-1 rounded-full bg-white/65 transition-all"
                  style={{
                    height: `${Math.max(14, val * 0.88)}%`,
                    opacity: rise * 0.8,
                  }}
                />
              );
            })}
          </div>

          {/* Interactive SVG Curves + Draggable Handles */}
          <svg
            ref={svgRef}
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="none"
            onDoubleClick={handleSvgDoubleClick}
            className="absolute inset-0 w-full h-full touch-none cursor-crosshair"
          >
            {/* Outgoing gain (Sky) */}
            <polyline
              fill="none"
              stroke="#38BDF8"
              strokeOpacity={activeLayer === 'volumeOut' ? 0.95 : 0.42}
              strokeDasharray={activeLayer === 'volumeOut' ? undefined : '5 4'}
              strokeWidth={activeLayer === 'volumeOut' ? 3 : 2}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints(curves.outVolumeCurve)}
              onClick={() => setActiveLayer('volumeOut')}
              className="cursor-pointer"
            />
            {/* Incoming volume curve (Teal) */}
            <polyline
              fill="none"
              stroke="#2DD4BF"
              strokeOpacity={activeLayer === 'volumeIn' ? 1 : 0.45}
              strokeWidth={activeLayer === 'volumeIn' ? 3.2 : 2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints(curves.volumeCurve)}
              onClick={() => setActiveLayer('volumeIn')}
              className="cursor-pointer"
            />
            {/* EQ Bass-Swap curve (Amber) */}
            {config.eqMode !== 'off' && (
              <polyline
                fill="none"
                stroke="#FACC15"
                strokeOpacity={activeLayer === 'eq' ? 1 : 0.48}
                strokeWidth={activeLayer === 'eq' ? 3 : 2}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints(curves.eqCurve)}
                onClick={() => setActiveLayer('eq')}
                className="cursor-pointer"
              />
            )}
            {/* Effects sweep curve (Magenta) */}
            {config.effectMode !== 'off' && (
              <polyline
                fill="none"
                stroke="#E879F9"
                strokeOpacity={activeLayer === 'fx' ? 1 : 0.48}
                strokeWidth={activeLayer === 'fx' ? 3 : 2}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints(curves.fxCurve)}
                onClick={() => setActiveLayer('fx')}
                className="cursor-pointer"
              />
            )}

            {/* Draggable Control Knots for Active Layer */}
            {activeKnots.map((pt, idx) => {
              const { x, y } = pointToSvg(pt.t, pt.v);
              const meta = CURVE_META[activeLayer];
              const isDragging = dragKnotIdx === idx;
              return (
                <g key={`${activeLayer}-knot-${idx}`}>
                  {/* Invisible wider touch/mouse hit target */}
                  <circle
                    cx={x}
                    cy={y}
                    r={14}
                    fill="transparent"
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setDragKnotIdx(idx);
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      moveKnotFromPointer(idx, e.clientX, e.clientY);
                    }}
                    onPointerMove={(e) => {
                      if (dragKnotIdx === idx) {
                        e.stopPropagation();
                        moveKnotFromPointer(idx, e.clientX, e.clientY);
                      }
                    }}
                    onPointerUp={(e) => {
                      if (dragKnotIdx === idx) {
                        setDragKnotIdx(null);
                        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                          e.currentTarget.releasePointerCapture?.(e.pointerId);
                        }
                      }
                    }}
                    onPointerCancel={() => setDragKnotIdx(null)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (idx > 0 && idx < activeKnots.length - 1 && activeKnots.length > 3) {
                        updateActiveKnots((pts) => pts.filter((_, i) => i !== idx));
                      }
                    }}
                  />
                  {/* Visible knot halo + dot */}
                  <circle
                    cx={x}
                    cy={y}
                    r={isDragging ? 7.5 : 5.5}
                    fill="#121216"
                    stroke={meta.color}
                    strokeWidth={isDragging ? 3 : 2.5}
                    className="pointer-events-none"
                  />
                  <circle
                    cx={x}
                    cy={y}
                    r={2.2}
                    fill="#FFFFFF"
                    className="pointer-events-none"
                  />
                </g>
              );
            })}
          </svg>

          {/* Drag Value HUD */}
          {draggedKnot && (
            <div className="absolute left-2.5 top-2.5 z-20 px-2.5 py-1 rounded-full bg-black/75 border border-white/20 font-mono text-[11px] text-white pointer-events-none">
              {CURVE_META[activeLayer].label}: {Math.round(draggedKnot.v * 100)}% @ {(draggedKnot.t * durSec).toFixed(1)}s
            </div>
          )}

          {/* Live Preview Playhead */}
          {previewing && (
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_10px_#fff] pointer-events-none z-20"
              style={{ left: `${Math.round(previewProgress * 100)}%` }}
            />
          )}

          {/* Non-obstructing Top-Right Preview Play/Stop Button */}
          <button
            type="button"
            onClick={handleTogglePreview}
            aria-label={previewing ? 'Hentikan preview mix' : 'Putar preview mix'}
            className="absolute right-2.5 top-2.5 z-30 px-3 py-1.5 rounded-full bg-[#24242c]/95 border border-white/25 text-white inline-flex items-center gap-1.5 shadow-xl hover:scale-105 hover:border-dark-primary transition-transform font-label text-label-sm"
          >
            <span className="material-symbols-outlined text-title-sm material-symbols-filled">
              {previewing ? 'stop' : 'play_arrow'}
            </span>
            <span>{previewing ? 'Stop' : 'Preview'}</span>
          </button>
        </div>

        {/* Interactive Hint & Bar Length Pills */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="font-body text-[11px] text-dark-on-surface-variant">
            Tarik titik untuk ubah kurva • Double-click area untuk tambah titik • Klik kanan titik untuk hapus
          </p>

          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-white/5 border border-white/10">
            {MIX_BAR_OPTIONS.map((bars: MixBars) => (
              <button
                key={bars}
                type="button"
                onClick={() => patchConfig({ bars })}
                className={`px-2.5 py-1 rounded-full font-mono text-[11px] transition-colors ${
                  config.bars === bars
                    ? 'bg-white text-black font-semibold'
                    : 'text-dark-on-surface-variant hover:text-white'
                }`}
              >
                {bars} bars
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Incoming Track Info */}
      <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-white/5 border border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <LiquidImage
            src={toTrack.cover}
            alt={toTrack.title}
            wrapperClassName="w-10 h-10 rounded-md shrink-0"
            className="w-full h-full object-cover"
          />
          <div className="min-w-0">
            <p className="font-title text-body-md text-dark-on-surface truncate">
              Masuk: {toTrack.title}
            </p>
            <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
              {toTrack.artist}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-mono-sm text-dark-on-surface-variant">
            {toTrack.bpm || 120} bpm
          </span>
          <span className={`px-1.5 py-0.5 rounded border font-mono text-[11px] ${toKey.colorClass}`}>
            {toKey.code}
          </span>
          <span className="font-mono text-mono-sm text-dark-outline">{toTrack.durationLabel}</span>
        </div>
      </div>

      {/* 3-Column Liquid-Glass Parameter Controls (Volume / EQ / Effects) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="p-2.5 rounded-xl bg-white/5 border border-teal-400/20 flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-teal-300 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-teal-400" />
            Volume
          </span>
          <GlassSelect
            value={config.volumeCurve}
            placement="top"
            accentBorderClass="border-teal-400 ring-2 ring-teal-400/25"
            options={volumeGlassOptions}
            onChange={(val) =>
              setConfig((prev) => ({
                ...prev,
                volumeCurve: val as MixTransitionConfig['volumeCurve'],
                customCurves: prev.customCurves
                  ? {
                      ...(prev.customCurves.eq ? { eq: prev.customCurves.eq } : {}),
                      ...(prev.customCurves.fx ? { fx: prev.customCurves.fx } : {}),
                    }
                  : undefined,
              }))
            }
          />
        </div>

        <div className="p-2.5 rounded-xl bg-white/5 border border-amber-400/20 flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-amber-300 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            EQ
          </span>
          <GlassSelect
            value={config.eqMode}
            placement="top"
            accentBorderClass="border-amber-400 ring-2 ring-amber-400/25"
            options={eqGlassOptions}
            onChange={(val) =>
              setConfig((prev) => ({
                ...prev,
                eqMode: val as MixTransitionConfig['eqMode'],
                customCurves: prev.customCurves
                  ? {
                      ...(prev.customCurves.volumeIn ? { volumeIn: prev.customCurves.volumeIn } : {}),
                      ...(prev.customCurves.volumeOut ? { volumeOut: prev.customCurves.volumeOut } : {}),
                      ...(prev.customCurves.fx ? { fx: prev.customCurves.fx } : {}),
                    }
                  : undefined,
              }))
            }
          />
        </div>

        <div className="p-2.5 rounded-xl bg-white/5 border border-fuchsia-400/20 flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-fuchsia-300 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-fuchsia-400" />
            Effects
          </span>
          <GlassSelect
            value={config.effectMode}
            placement="top"
            accentBorderClass="border-fuchsia-400 ring-2 ring-fuchsia-400/25"
            options={effectGlassOptions}
            onChange={(val) =>
              setConfig((prev) => ({
                ...prev,
                effectMode: val as MixTransitionConfig['effectMode'],
                customCurves: prev.customCurves
                  ? {
                      ...(prev.customCurves.volumeIn ? { volumeIn: prev.customCurves.volumeIn } : {}),
                      ...(prev.customCurves.volumeOut ? { volumeOut: prev.customCurves.volumeOut } : {}),
                      ...(prev.customCurves.eq ? { eq: prev.customCurves.eq } : {}),
                    }
                  : undefined,
              }))
            }
          />
        </div>
      </div>

      {/* Presets Row: Auto / Fade / Rise / Blend */}
      <div className="grid grid-cols-4 gap-2">
        {(
          [
            { id: 'auto', label: 'Auto', icon: 'auto_awesome' },
            { id: 'fade', label: 'Fade', icon: 'gradient' },
            { id: 'rise', label: 'Rise', icon: 'trending_up' },
            { id: 'blend', label: 'Blend', icon: 'blur_on' },
          ] as const
        ).map((preset) => {
          const active = config.preset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset.id)}
              className={`py-2.5 px-2 rounded-xl border font-label text-label-md flex items-center justify-center gap-1.5 transition-all ${
                active
                  ? 'bg-white text-black border-white font-semibold shadow-md'
                  : 'bg-white/5 text-dark-on-surface border-white/10 hover:bg-white/10'
              }`}
            >
              <span className="material-symbols-outlined text-title-sm">{preset.icon}</span>
              <span>{preset.label}</span>
            </button>
          );
        })}
      </div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            audioEngine.stopMixPreview();
            onApplyAll(config.preset);
            onClose();
          }}
          className="px-4 py-2 rounded-full bg-white/5 border border-white/15 font-label text-label-sm text-dark-on-surface hover:bg-white/10"
        >
          Terapkan Preset ke Semua Transisi
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              audioEngine.stopMixPreview();
              onClose();
            }}
            className="px-4 py-2 rounded-full bg-dark-surface-container-high border border-white/15 font-label text-label-md text-dark-on-surface"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => {
              audioEngine.stopMixPreview();
              onSave(config);
              onClose();
            }}
            className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
          >
            Simpan Transisi
          </button>
        </div>
      </div>
    </div>
  );
};
