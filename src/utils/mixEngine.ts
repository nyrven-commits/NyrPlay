import type {
  MixBars,
  MixCurvePoint,
  MixCustomCurves,
  MixEffectMode,
  MixEqMode,
  MixPresetId,
  MixTransitionConfig,
  MixVolumeCurve,
} from '../types/nyrplay';

export const MIX_PRESETS: Record<MixPresetId, MixTransitionConfig> = {
  auto: {
    preset: 'auto',
    bars: 4,
    volumeCurve: 'overlap',
    eqMode: 'mid-bass-swap',
    effectMode: 'low-pass',
  },
  fade: {
    preset: 'fade',
    bars: 4,
    volumeCurve: 'fade',
    eqMode: 'smooth-eq',
    effectMode: 'off',
  },
  rise: {
    preset: 'rise',
    bars: 4,
    volumeCurve: 'overlap',
    eqMode: 'end-bass-swap',
    effectMode: 'low-pass',
  },
  blend: {
    preset: 'blend',
    bars: 8,
    volumeCurve: 'overlap',
    eqMode: 'mid-bass-swap',
    effectMode: 'reverb-wash',
  },
};

export const MIX_VOLUME_OPTIONS: ReadonlyArray<{ id: MixVolumeCurve; label: string }> = [
  { id: 'overlap', label: 'Overlap' },
  { id: 'fade', label: 'Fade' },
  { id: 'cut', label: 'Cut' },
  { id: 'dip', label: 'Dip' },
];

export const MIX_EQ_OPTIONS: ReadonlyArray<{ id: MixEqMode; label: string }> = [
  { id: 'end-bass-swap', label: 'End bass swap' },
  { id: 'mid-bass-swap', label: 'Mid bass swap' },
  { id: 'early-bass-swap', label: 'Early bass swap' },
  { id: 'smooth-eq', label: 'Smooth EQ' },
  { id: 'off', label: 'Off' },
];

export const MIX_EFFECT_OPTIONS: ReadonlyArray<{ id: MixEffectMode; label: string }> = [
  { id: 'low-pass', label: 'Low pass' },
  { id: 'high-pass', label: 'High pass' },
  { id: 'echo-out', label: 'Echo out' },
  { id: 'reverb-wash', label: 'Reverb wash' },
  { id: 'off', label: 'Off' },
];

export const MIX_BAR_OPTIONS: ReadonlyArray<MixBars> = [2, 4, 8, 16];

export function mixTransitionKey(fromTrackId: string, toTrackId: string): string {
  return `${fromTrackId}->${toTrackId}`;
}

const CAMELOT_CLASSES = [
  'bg-emerald-500/20 text-emerald-300 border-emerald-400/35',
  'bg-amber-500/20 text-amber-300 border-amber-400/35',
  'bg-sky-500/20 text-sky-300 border-sky-400/35',
  'bg-violet-500/20 text-violet-300 border-violet-400/35',
  'bg-rose-500/20 text-rose-300 border-rose-400/35',
  'bg-teal-500/20 text-teal-300 border-teal-400/35',
];

export function camelotKeyForTrack(
  trackId: string,
  bpm?: number
): { code: string; colorClass: string } {
  let hash = Math.round(bpm || 120);
  for (let i = 0; i < trackId.length; i += 1) {
    hash = (hash * 31 + trackId.charCodeAt(i)) >>> 0;
  }
  const num = (hash % 12) + 1;
  const letter = (hash >> 4) % 2 === 0 ? 'A' : 'B';
  return {
    code: `${num}${letter}`,
    colorClass: CAMELOT_CLASSES[hash % CAMELOT_CLASSES.length],
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function transitionDurationSec(bars: MixBars, bpm?: number): number {
  const safeBpm = clamp(Number.isFinite(bpm) && (bpm || 0) > 0 ? Number(bpm) : 120, 75, 165);
  const raw = bars * 4 * (60 / safeBpm);
  return Number(clamp(raw, 2.5, 18).toFixed(2));
}

export interface EvaluatedTransitionFrame {
  outGain: number;
  inGain: number;
  outBassDb: number;
  inBassDb: number;
  outFilterType: BiquadFilterType;
  outFilterHz: number;
  inFilterType: BiquadFilterType;
  inFilterHz: number;
  outReverbSend: number;
  inReverbSend: number;
  volumeVisual: number;
  eqVisual: number;
  fxVisual: number;
}

export function evaluateCustomCurve(points: MixCurvePoint[], tRaw: number): number {
  if (!Array.isArray(points) || points.length === 0) return clamp(tRaw, 0, 1);
  const sorted = [...points]
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .map((p) => ({ t: clamp(p.t, 0, 1), v: clamp(p.v, 0, 1) }))
    .sort((a, b) => a.t - b.t);
  if (sorted.length === 0) return clamp(tRaw, 0, 1);
  if (sorted.length === 1) return sorted[0].v;

  const t = clamp(tRaw, 0, 1);
  if (t <= sorted[0].t) return sorted[0].v;
  if (t >= sorted[sorted.length - 1].t) return sorted[sorted.length - 1].v;

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      if (span <= 1e-6) return b.v;
      const localT = (t - a.t) / span;
      const mu2 = (1 - Math.cos(localT * Math.PI)) / 2;
      return clamp(a.v * (1 - mu2) + b.v * mu2, 0, 1);
    }
  }
  return sorted[sorted.length - 1].v;
}

export function extractDefaultCurveKnots(
  config: MixTransitionConfig
): Required<MixCustomCurves> {
  const baseConfig: MixTransitionConfig = {
    preset: config.preset,
    bars: config.bars,
    volumeCurve: config.volumeCurve,
    eqMode: config.eqMode,
    effectMode: config.effectMode,
  };
  const knotTs = [0, 0.25, 0.5, 0.75, 1];
  const volumeIn: MixCurvePoint[] = [];
  const volumeOut: MixCurvePoint[] = [];
  const eq: MixCurvePoint[] = [];
  const fx: MixCurvePoint[] = [];

  for (const t of knotTs) {
    const frame = evaluateTransitionCurves(baseConfig, t);
    volumeIn.push({ t, v: Number(frame.inGain.toFixed(3)) });
    volumeOut.push({ t, v: Number(frame.outGain.toFixed(3)) });
    eq.push({ t, v: Number(frame.eqVisual.toFixed(3)) });
    fx.push({ t, v: Number(frame.fxVisual.toFixed(3)) });
  }
  return { volumeIn, volumeOut, eq, fx };
}

export function evaluateTransitionCurves(
  config: MixTransitionConfig,
  tRaw: number
): EvaluatedTransitionFrame {
  const t = clamp(tRaw, 0, 1);

  let outGain = 1;
  let inGain = 0;
  switch (config.volumeCurve) {
    case 'overlap': {
      outGain = t < 0.62 ? 1 - t * 0.14 : Math.cos(smoothstep(0.62, 1, t) * (Math.PI / 2));
      inGain = Math.sin(smoothstep(0, 0.72, t) * (Math.PI / 2));
      break;
    }
    case 'fade': {
      outGain = Math.cos(t * (Math.PI / 2));
      inGain = Math.sin(t * (Math.PI / 2));
      break;
    }
    case 'cut': {
      outGain = t < 0.82 ? 1 : 1 - smoothstep(0.82, 0.94, t);
      inGain = t < 0.76 ? 0.12 * smoothstep(0, 0.76, t) : smoothstep(0.76, 0.9, t);
      break;
    }
    case 'dip': {
      const dip = 1 - 0.35 * Math.sin(t * Math.PI);
      outGain = Math.cos(t * (Math.PI / 2)) * dip;
      inGain = Math.sin(t * (Math.PI / 2)) * dip;
      break;
    }
  }

  let outBassDb = 0;
  let inBassDb = 0;
  let eqVisual = 0.25;
  switch (config.eqMode) {
    case 'end-bass-swap': {
      const swap = smoothstep(0.7, 0.88, t);
      outBassDb = -18 * swap;
      inBassDb = -18 * (1 - swap);
      eqVisual = 0.2 + swap * 0.75;
      break;
    }
    case 'mid-bass-swap': {
      const swap = smoothstep(0.42, 0.58, t);
      outBassDb = -18 * swap;
      inBassDb = -18 * (1 - swap);
      eqVisual = 0.2 + swap * 0.75;
      break;
    }
    case 'early-bass-swap': {
      const swap = smoothstep(0.16, 0.34, t);
      outBassDb = -18 * swap;
      inBassDb = -18 * (1 - swap);
      eqVisual = 0.2 + swap * 0.75;
      break;
    }
    case 'smooth-eq': {
      outBassDb = -12 * smoothstep(0.25, 0.95, t);
      inBassDb = -12 * (1 - smoothstep(0.05, 0.75, t));
      eqVisual = 0.25 + smoothstep(0.1, 0.9, t) * 0.65;
      break;
    }
    case 'off':
    default:
      outBassDb = 0;
      inBassDb = 0;
      eqVisual = 0.5;
      break;
  }

  let outFilterType: BiquadFilterType = 'lowpass';
  let outFilterHz = 20000;
  let inFilterType: BiquadFilterType = 'lowpass';
  let inFilterHz = 20000;
  let outReverbSend = 0;
  let inReverbSend = 0;
  let fxVisual = 0.5;

  switch (config.effectMode) {
    case 'low-pass': {
      // Logarithmic sweep from muffled 360Hz -> 20000Hz on incoming, gentle warm rolloff on outgoing
      const open = smoothstep(0.05, 0.92, t);
      inFilterType = 'lowpass';
      inFilterHz = 360 * Math.pow(20000 / 360, open);
      outFilterType = 'lowpass';
      outFilterHz = 20000 * Math.pow(1200 / 20000, smoothstep(0.45, 1, t));
      fxVisual = 0.1 + 0.85 * open;
      break;
    }
    case 'high-pass': {
      const sweep = smoothstep(0.15, 0.95, t);
      outFilterType = 'highpass';
      outFilterHz = 45 * Math.pow(2400 / 45, sweep);
      inFilterType = 'lowpass';
      inFilterHz = 20000;
      fxVisual = 0.15 + 0.78 * sweep;
      break;
    }
    case 'echo-out': {
      const send = smoothstep(0.2, 0.85, t);
      outReverbSend = 0.65 * send;
      inReverbSend = 0.15 * (1 - t);
      fxVisual = 0.2 + 0.7 * send;
      break;
    }
    case 'reverb-wash': {
      const bell = Math.sin(t * Math.PI);
      outReverbSend = 0.5 * bell;
      inReverbSend = 0.45 * bell;
      fxVisual = 0.2 + 0.72 * bell;
      break;
    }
    case 'off':
    default:
      fxVisual = 0.5;
      break;
  }

  const custom = config.customCurves;
  if (custom?.volumeIn && custom.volumeIn.length >= 2) {
    inGain = evaluateCustomCurve(custom.volumeIn, t);
  }
  if (custom?.volumeOut && custom.volumeOut.length >= 2) {
    outGain = evaluateCustomCurve(custom.volumeOut, t);
  }
  if (config.eqMode !== 'off' && custom?.eq && custom.eq.length >= 2) {
    eqVisual = evaluateCustomCurve(custom.eq, t);
    const swap = clamp((eqVisual - 0.15) / 0.8, 0, 1);
    outBassDb = -18 * swap;
    inBassDb = -18 * (1 - swap);
  }
  if (config.effectMode !== 'off' && custom?.fx && custom.fx.length >= 2) {
    fxVisual = evaluateCustomCurve(custom.fx, t);
    const normFx = clamp((fxVisual - 0.1) / 0.85, 0, 1);
    switch (config.effectMode) {
      case 'low-pass':
        inFilterType = 'lowpass';
        inFilterHz = 360 * Math.pow(20000 / 360, normFx);
        outFilterType = 'lowpass';
        outFilterHz = 20000 * Math.pow(1200 / 20000, clamp(normFx * 0.65, 0, 1));
        break;
      case 'high-pass':
        outFilterType = 'highpass';
        outFilterHz = 45 * Math.pow(2400 / 45, normFx);
        inFilterType = 'lowpass';
        inFilterHz = 20000;
        break;
      case 'echo-out':
        outReverbSend = 0.75 * normFx;
        inReverbSend = 0.15 * (1 - t);
        break;
      case 'reverb-wash':
        outReverbSend = 0.55 * normFx;
        inReverbSend = 0.5 * normFx;
        break;
      default:
        break;
    }
  }

  return {
    outGain: clamp(outGain, 0, 1) || 0,
    inGain: clamp(inGain, 0, 1) || 0,
    outBassDb: outBassDb || 0,
    inBassDb: inBassDb || 0,
    outFilterType,
    outFilterHz,
    inFilterType,
    inFilterHz,
    outReverbSend: outReverbSend || 0,
    inReverbSend: inReverbSend || 0,
    volumeVisual: clamp(inGain, 0, 1) || 0,
    eqVisual: clamp(eqVisual, 0, 1) || 0,
    fxVisual: clamp(fxVisual, 0, 1) || 0,
  };
}

export interface SampledCurves {
  tValues: number[];
  volumeCurve: number[];
  outVolumeCurve: number[];
  eqCurve: number[];
  fxCurve: number[];
}

export function sampleTransitionCurves(config: MixTransitionConfig, steps = 40): SampledCurves {
  const count = Math.max(8, steps);
  const tValues: number[] = [];
  const volumeCurve: number[] = [];
  const outVolumeCurve: number[] = [];
  const eqCurve: number[] = [];
  const fxCurve: number[] = [];

  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const frame = evaluateTransitionCurves(config, t);
    tValues.push(t);
    volumeCurve.push(frame.inGain);
    outVolumeCurve.push(frame.outGain);
    eqCurve.push(frame.eqVisual);
    fxCurve.push(frame.fxVisual);
  }
  return { tValues, volumeCurve, outVolumeCurve, eqCurve, fxCurve };
}
