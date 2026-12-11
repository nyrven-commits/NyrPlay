import { streamUrlFor } from '../lib/api';
import type { AudioSettings, MixTransitionConfig, Track } from '../types/nyrplay';
import { evaluateTransitionCurves, transitionDurationSec } from '../utils/mixEngine';

const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const KARAOKE_FADE_DURATION_SEC = 3.0;

export function computeOutroZoneStart(durationSec: number, lastLyricSec?: number | null): number {
  if (!Number.isFinite(durationSec) || durationSec < 35) {
    return Number.POSITIVE_INFINITY;
  }
  const baseOutroStart = Math.max(durationSec * 0.76, durationSec - 34);
  if (
    typeof lastLyricSec === 'number' &&
    Number.isFinite(lastLyricSec) &&
    lastLyricSec > durationSec * 0.45 &&
    lastLyricSec < durationSec - 2.5
  ) {
    return Math.max(durationSec * 0.7, Math.min(baseOutroStart, lastLyricSec + 3.5));
  }
  return baseOutroStart;
}

type AudioEventHandlers = {
  onTimeUpdate?: (positionSec: number, durationSec: number) => void;
  onDurationChange?: (durationSec: number) => void;
  onPlayingStateChange?: (playing: boolean) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
  onTransitionComplete?: (track: Track) => void;
  onOutroEarlyEnd?: () => void;
};

interface DeckSlot {
  index: 0 | 1;
  element: HTMLAudioElement | null;
  source: MediaElementAudioSourceNode | null;
  bassFilter: BiquadFilterNode | null;
  fxFilter: BiquadFilterNode | null;
  gain: GainNode | null;
  reverbSend: GainNode | null;
  retryCount: number;
  activeFormat: 'webm' | 'm4a';
  switching: boolean;
}

interface VocalBounds {
  trackId: string;
  firstLyricSec: number | null;
  lastLyricSec: number | null;
}

/**
 * Dual-Deck Web Audio API DSP + Synthwave Audio Engine.
 * Supports:
 * - Seamless overlapping Crossfade & Spotify-style Mix transitions (Volume/EQ/Filter/Reverb)
 * - Smart Edge-Only Silence Trimmer (intro & post-vocal outro only; middle of track untouched)
 * - 10-Band Parametric EQ, Sub-Bass warmth, Atmospheric Reverb, Mid/Side Stereo Widener, 3D HRTF
 */
export class NyrPlayAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private crossfadeGain: GainNode | null = null;
  private replayGainComp: DynamicsCompressorNode | null = null;
  private replayGainMakeup: GainNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private subBassFilter: BiquadFilterNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;

  private widthDirectLGain: GainNode | null = null;
  private widthDirectRGain: GainNode | null = null;
  private widthCrossLtoRGain: GainNode | null = null;
  private widthCrossRtoLGain: GainNode | null = null;

  private spatialPanner: PannerNode | null = null;
  private analyser: AnalyserNode | null = null;
  private energyBuf: Uint8Array<ArrayBuffer> | null = null;
  private bandBuf: Uint8Array<ArrayBuffer> | null = null;
  private karaokeDryGain: GainNode | null = null;
  private karaokeWetGain: GainNode | null = null;
  private karaokeStemGain: GainNode | null = null;
  private karaokeWorkletIn: GainNode | null = null;
  private karaokeFallbackNode: BiquadFilterNode | null = null;
  private karaokeWorkletNode: AudioWorkletNode | null = null;
  private karaokeStemEl: HTMLAudioElement | null = null;
  private karaokeStemSource: MediaElementAudioSourceNode | null = null;
  private karaokeStemTrackId: string | null = null;
  private karaokeStemSeq = 0;
  private karaokeSyncTimer: number | null = null;
  private karaokePauseTimer: number | null = null;
  private karaokeEnabled = false;

  private decks: [DeckSlot, DeckSlot] = [
    {
      index: 0,
      element: null,
      source: null,
      bassFilter: null,
      fxFilter: null,
      gain: null,
      reverbSend: null,
      retryCount: 0,
      activeFormat: 'webm',
      switching: false,
    },
    {
      index: 1,
      element: null,
      source: null,
      bassFilter: null,
      fxFilter: null,
      gain: null,
      reverbSend: null,
      retryCount: 0,
      activeFormat: 'webm',
      switching: false,
    },
  ];
  private activeDeckIdx: 0 | 1 = 0;

  private eventHandlers: AudioEventHandlers = {};

  private isRunning = false;
  private stepTimer: number | null = null;
  private stepIndex = 0;
  private currentTrack: Track | null = null;
  private volume = 0.78;
  private dsp: AudioSettings | null = null;
  private loadSeq = 0;

  // Transition & preview state
  private transitionTimer: number | null = null;
  private isTransitioning = false;
  private previewActive = false;
  private previewCallbackEnd: (() => void) | null = null;

  // Smart Edge-Only Silence Trimmer state
  private silenceTimer: number | null = null;
  private vocalBounds: VocalBounds | null = null;
  private introLocked = false;
  private hadAudibleAudio = false;
  private introSilentMs = 0;
  private outroSilentMs = 0;
  private outroFired = false;

  private get activeDeck(): DeckSlot {
    return this.decks[this.activeDeckIdx];
  }

  private get inactiveDeck(): DeckSlot {
    return this.decks[this.activeDeckIdx === 0 ? 1 : 0];
  }

  private ensureGraph() {
    if (this.ctx) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.volume * 0.45;
    this.masterGain = masterGain;

    const crossfadeGain = ctx.createGain();
    crossfadeGain.gain.value = 1;
    this.crossfadeGain = crossfadeGain;

    const replayComp = ctx.createDynamicsCompressor();
    replayComp.threshold.value = -24;
    replayComp.knee.value = 18;
    replayComp.ratio.value = 1;
    replayComp.attack.value = 0.005;
    replayComp.release.value = 0.25;
    this.replayGainComp = replayComp;

    const replayMakeup = ctx.createGain();
    replayMakeup.gain.value = 1;
    this.replayGainMakeup = replayMakeup;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.75;
    this.analyser = analyser;

    const subBass = ctx.createBiquadFilter();
    subBass.type = 'lowshelf';
    subBass.frequency.value = 85;
    subBass.gain.value = 2;
    this.subBassFilter = subBass;

    this.eqFilters = EQ_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      f.gain.value = 0;
      return f;
    });

    const dryGain = ctx.createGain();
    dryGain.gain.value = 1;
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.25;
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.28;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.38;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2400;

    this.dryGain = dryGain;
    this.wetGain = wetGain;
    this.delayNode = delay;
    this.delayFeedback = feedback;

    const preWidthMix = ctx.createGain();
    preWidthMix.gain.value = 1;

    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const directL = ctx.createGain();
    const directR = ctx.createGain();
    const crossLtoR = ctx.createGain();
    const crossRtoL = ctx.createGain();
    directL.gain.value = 1.0;
    directR.gain.value = 1.0;
    crossLtoR.gain.value = 0.0;
    crossRtoL.gain.value = 0.0;
    this.widthDirectLGain = directL;
    this.widthDirectRGain = directR;
    this.widthCrossLtoRGain = crossLtoR;
    this.widthCrossRtoLGain = crossRtoL;

    // 3-Bus Studio Karaoke Output Stage (placed AFTER Stereo Widener so side components never collapse)
    // Bus 1: Dry original audio
    // Bus 2: Real-Time STFT Spectral Soft-Masking AudioWorklet (instant fallback while AI stem renders)
    // Bus 3: Studio AI Neural Instrumental Stem (HTMLAudioElement time-synced & 3s crossfaded)
    const karaokeOutput = ctx.createGain();
    karaokeOutput.gain.value = 1;
    const karaokeDryGain = ctx.createGain();
    karaokeDryGain.gain.value = this.karaokeEnabled ? 0 : 1;
    const karaokeWetGain = ctx.createGain();
    karaokeWetGain.gain.value = this.karaokeEnabled ? 1 : 0;
    const karaokeStemGain = ctx.createGain();
    karaokeStemGain.gain.value = 0;

    const karaokeWorkletIn = ctx.createGain();
    karaokeWorkletIn.gain.value = 1;
    const karaokeFallbackNode = ctx.createBiquadFilter();
    karaokeFallbackNode.type = 'peaking';
    karaokeFallbackNode.frequency.value = 1150;
    karaokeFallbackNode.Q.value = 0.8;
    karaokeFallbackNode.gain.value = -9.5;

    this.karaokeDryGain = karaokeDryGain;
    this.karaokeWetGain = karaokeWetGain;
    this.karaokeStemGain = karaokeStemGain;
    this.karaokeWorkletIn = karaokeWorkletIn;
    this.karaokeFallbackNode = karaokeFallbackNode;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.positionX.value = 0;
    panner.positionY.value = 0.15;
    panner.positionZ.value = -0.7;
    this.spatialPanner = panner;

    subBass.connect(this.eqFilters[0]);
    for (let i = 0; i < this.eqFilters.length - 1; i++) {
      this.eqFilters[i].connect(this.eqFilters[i + 1]);
    }
    const lastEq = this.eqFilters[this.eqFilters.length - 1];

    lastEq.connect(dryGain);
    lastEq.connect(delay);
    delay.connect(damp);
    damp.connect(feedback);
    feedback.connect(delay);
    damp.connect(wetGain);

    dryGain.connect(preWidthMix);
    wetGain.connect(preWidthMix);

    preWidthMix.connect(splitter);
    splitter.connect(directL, 0);
    splitter.connect(crossLtoR, 0);
    splitter.connect(directR, 1);
    splitter.connect(crossRtoL, 1);

    directL.connect(merger, 0, 0);
    crossRtoL.connect(merger, 0, 0);
    directR.connect(merger, 0, 1);
    crossLtoR.connect(merger, 0, 1);

    merger.connect(karaokeDryGain);
    karaokeDryGain.connect(karaokeOutput);

    merger.connect(karaokeWorkletIn);
    karaokeWorkletIn.connect(karaokeFallbackNode);
    karaokeFallbackNode.connect(karaokeWetGain);
    karaokeWetGain.connect(karaokeOutput);

    karaokeStemGain.connect(karaokeOutput);

    karaokeOutput.connect(panner);
    panner.connect(replayComp);
    replayComp.connect(replayMakeup);
    replayMakeup.connect(crossfadeGain);
    crossfadeGain.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    this.initKaraokeWorklet();

    // Wire per-deck filter & gain nodes if an audio element was created before graph init.
    for (const deck of this.decks) {
      this.wireDeckNodes(deck, deck.index === this.activeDeckIdx ? 1 : 0);
    }
  }

  private initKaraokeWorklet() {
    if (!this.ctx || this.karaokeWorkletNode) return;
    const workletApi = (this.ctx as AudioContext & { audioWorklet?: AudioWorklet }).audioWorklet;
    if (
      !workletApi ||
      typeof workletApi.addModule !== 'function' ||
      typeof AudioWorkletNode === 'undefined'
    ) {
      return;
    }
    workletApi
      .addModule('/karaoke-worklet.js')
      .then(() => {
        if (!this.ctx || !this.karaokeWorkletIn || !this.karaokeWetGain || this.karaokeWorkletNode) {
          return;
        }
        const node = new AudioWorkletNode(this.ctx, 'nyrplay-karaoke-stft', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
        });
        this.karaokeWorkletNode = node;
        if (this.karaokeFallbackNode) {
          try {
            this.karaokeWorkletIn.disconnect(this.karaokeFallbackNode);
            this.karaokeFallbackNode.disconnect();
          } catch {
            // ignore disconnect race
          }
        }
        this.karaokeWorkletIn.connect(node);
        node.connect(this.karaokeWetGain);
      })
      .catch(() => {
        // Keep synchronous spectral fallback connected cleanly
      });
  }

  private wireDeckNodes(deck: DeckSlot, initialGain: number) {
    if (!this.ctx || !this.subBassFilter) return;
    if (!deck.bassFilter) {
      const bass = this.ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 140;
      bass.gain.value = 0;

      const fx = this.ctx.createBiquadFilter();
      fx.type = 'lowpass';
      fx.frequency.value = 20000;
      fx.Q.value = 0.85;

      const gain = this.ctx.createGain();
      gain.gain.value = initialGain;

      const revSend = this.ctx.createGain();
      revSend.gain.value = 0;

      bass.connect(fx);
      fx.connect(gain);
      gain.connect(this.subBassFilter);
      if (this.delayNode) {
        gain.connect(revSend);
        revSend.connect(this.delayNode);
      }

      deck.bassFilter = bass;
      deck.fxFilter = fx;
      deck.gain = gain;
      deck.reverbSend = revSend;
    }
    if (deck.element && !deck.source) {
      try {
        deck.source = this.ctx.createMediaElementSource(deck.element);
        deck.source.connect(deck.bassFilter);
      } catch {
        // Ignore duplicate source binding on jsdom/edge runtimes
      }
    }
  }

  private resetDeckDsp(deck: DeckSlot, gainValue: number) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (deck.gain) {
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setValueAtTime(gainValue, now);
    }
    if (deck.bassFilter) {
      deck.bassFilter.gain.cancelScheduledValues(now);
      deck.bassFilter.gain.setValueAtTime(0, now);
    }
    if (deck.fxFilter) {
      deck.fxFilter.type = 'lowpass';
      deck.fxFilter.frequency.cancelScheduledValues(now);
      deck.fxFilter.frequency.setValueAtTime(20000, now);
    }
    if (deck.reverbSend) {
      deck.reverbSend.gain.cancelScheduledValues(now);
      deck.reverbSend.gain.setValueAtTime(0, now);
    }
  }

  private getInputNode(): AudioNode | null {
    this.ensureGraph();
    return this.subBassFilter;
  }

  public triggerCrossfade(durationSec: number) {
    if (!this.ctx || !this.crossfadeGain || durationSec <= 0) return;
    const now = this.ctx.currentTime;
    const rampDur = Math.min(2.0, Math.max(0.15, durationSec));
    this.crossfadeGain.gain.cancelScheduledValues(now);
    this.crossfadeGain.gain.setValueAtTime(0.12, now);
    this.crossfadeGain.gain.linearRampToValueAtTime(1.0, now + rampDur);
  }

  public setEventHandlers(handlers: AudioEventHandlers) {
    this.eventHandlers = handlers;
  }

  public isTransitionActive(): boolean {
    return this.isTransitioning;
  }

  public setTrackVocalBounds(
    trackId: string,
    bounds: { firstLyricSec: number | null; lastLyricSec: number | null } | null
  ) {
    if (!bounds || !trackId) {
      this.vocalBounds = null;
      return;
    }
    this.vocalBounds = {
      trackId,
      firstLyricSec: bounds.firstLyricSec,
      lastLyricSec: bounds.lastLyricSec,
    };
  }

  private resetEdgeSilenceState() {
    this.introLocked = false;
    this.hadAudibleAudio = false;
    this.introSilentMs = 0;
    this.outroSilentMs = 0;
    this.outroFired = false;
  }

  private measureRms(): number {
    if (!this.analyser) return 0;
    const len = this.analyser.fftSize;
    if (typeof this.analyser.getFloatTimeDomainData === 'function') {
      const buf = new Float32Array(len);
      this.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < len; i += 1) {
        const s = buf[i] || 0;
        sum += s * s;
      }
      return Math.sqrt(sum / len);
    }
    const bytes = new Uint8Array(len);
    this.analyser.getByteTimeDomainData(bytes);
    let sum = 0;
    for (let i = 0; i < len; i += 1) {
      const v = (bytes[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / len);
  }

  private startSilenceMonitor() {
    if (this.silenceTimer !== null) return;
    this.silenceTimer = window.setInterval(() => {
      if (
        !this.isRunning ||
        this.isTransitioning ||
        this.previewActive ||
        !this.dsp?.silenceTrimmer ||
        !this.hasMediaSource()
      ) {
        return;
      }
      const el = this.activeDeck.element;
      const track = this.currentTrack;
      if (!el || el.paused || !track) return;

      const ct = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      const duration =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : track.durationSec || 0;
      const rms = this.measureRms();

      if (rms >= 0.014) {
        this.hadAudibleAudio = true;
      }

      // 1. Edge Intro Trim (ONLY inside opening 0..20s, never touches middle)
      if (!this.introLocked) {
        if (ct >= 20) {
          this.introLocked = true;
          this.introSilentMs = 0;
        } else if (rms >= 0.014) {
          this.introLocked = true;
          this.introSilentMs = 0;
        } else if (ct >= 0.45 && rms < 0.0055) {
          this.introSilentMs += 120;
          if (this.introSilentMs >= 360) {
            this.introSilentMs = 0;
            const bounds = this.vocalBounds?.trackId === track.id ? this.vocalBounds : null;
            const maxJump =
              bounds?.firstLyricSec && bounds.firstLyricSec > 1.5
                ? Math.min(20, Math.max(0.5, bounds.firstLyricSec - 1.2))
                : 20;
            const targetSec = Math.min(maxJump, ct + 1.2);
            if (targetSec > ct + 0.15) {
              try {
                el.currentTime = targetSec;
              } catch {
                // ignore seek errors before buffered range
              }
            } else {
              this.introLocked = true;
            }
          }
        }
        return;
      }

      // 2. Edge Outro Trim (ONLY in the outro zone; strictly guarded against cutting middle pauses!)
      if (duration < 35 || !this.hadAudibleAudio || this.outroFired) return;
      const bounds = this.vocalBounds?.trackId === track.id ? this.vocalBounds : null;
      const outroStart = computeOutroZoneStart(duration, bounds?.lastLyricSec);
      if (ct < outroStart || duration - ct <= 0.6) {
        this.outroSilentMs = 0;
        return;
      }

      const postVocalPassed =
        typeof bounds?.lastLyricSec === 'number' &&
        bounds.lastLyricSec > 0 &&
        ct >= bounds.lastLyricSec + 4.0;
      const threshold = postVocalPassed ? 0.013 : 0.0085;

      if (rms < threshold) {
        this.outroSilentMs += 120;
      } else {
        this.outroSilentMs = Math.max(0, this.outroSilentMs - 180);
      }

      if (this.outroSilentMs >= 1300) {
        this.outroFired = true;
        this.outroSilentMs = 0;
        this.eventHandlers.onOutroEarlyEnd?.();
      }
    }, 120);
  }

  private stopSilenceMonitor() {
    if (this.silenceTimer !== null) {
      window.clearInterval(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private defaultFormatFor(element?: HTMLAudioElement | null): 'webm' | 'm4a' {
    const el = element || this.activeDeck.element;
    if (el && typeof el.canPlayType === 'function') {
      const support = el.canPlayType('audio/webm; codecs="opus"');
      if (support === 'probably' || support === 'maybe') {
        return 'webm';
      }
      return 'm4a';
    }
    return 'webm';
  }

  private mediaUrl(track: Track | null, format?: 'webm' | 'm4a'): string {
    if (!track) return '';
    if (track.localUrl) return track.localUrl;
    const vid = (track.videoId || track.id || '').trim();
    if (vid) {
      const fmt = format ?? this.activeDeck.activeFormat;
      return `${streamUrlFor(vid)}?format=${fmt}`;
    }
    return track.streamUrl || '';
  }

  private hasMediaSource(): boolean {
    return Boolean(this.mediaUrl(this.currentTrack));
  }

  public isUsingMediaSource(): boolean {
    return this.hasMediaSource();
  }

  private ensureDeckElement(deck: DeckSlot): HTMLAudioElement | null {
    if (deck.element) return deck.element;
    this.ensureGraph();
    const element = new Audio();
    element.crossOrigin = 'anonymous';
    element.preload = 'auto';

    element.addEventListener('loadedmetadata', () => {
      if (this.previewActive || deck.index !== this.activeDeckIdx) return;
      const duration =
        Number.isFinite(element.duration) && element.duration > 0 ? Math.round(element.duration) : 0;
      if (duration > 0) {
        this.eventHandlers.onDurationChange?.(duration);
      }
    });
    element.addEventListener('timeupdate', () => {
      if (this.previewActive || deck.index !== this.activeDeckIdx) return;
      if (deck.switching) return;
      if (this.isTransitioning && element.ended) return;
      const duration = Number.isFinite(element.duration) ? element.duration : 0;
      this.eventHandlers.onTimeUpdate?.(element.currentTime, duration);
    });
    element.addEventListener('playing', () => {
      deck.retryCount = 0;
      if (this.previewActive || deck.index !== this.activeDeckIdx) return;
      this.isRunning = true;
      this.eventHandlers.onPlayingStateChange?.(true);
    });
    element.addEventListener('pause', () => {
      if (
        this.previewActive ||
        deck.index !== this.activeDeckIdx ||
        this.isTransitioning ||
        deck.switching ||
        element.ended
      ) {
        return;
      }
      if (this.isRunning && element.paused) {
        this.isRunning = false;
        this.eventHandlers.onPlayingStateChange?.(false);
      }
    });
    element.addEventListener('loadeddata', () => {
      deck.retryCount = 0;
    });
    element.addEventListener('ended', () => {
      if (this.previewActive || deck.index !== this.activeDeckIdx) return;
      if (this.isTransitioning) return;
      this.isRunning = false;
      this.eventHandlers.onPlayingStateChange?.(false);
      this.eventHandlers.onEnded?.();
    });
    element.addEventListener('error', () => {
      if (this.previewActive || deck.index !== this.activeDeckIdx) return;
      const track = this.currentTrack;
      if (!track || !element.src) return;
      const vid = (track.videoId || track.id || '').trim();
      const seq = this.loadSeq;

      if (!track.localUrl && vid && deck.retryCount === 0) {
        deck.retryCount = 1;
        deck.activeFormat = deck.activeFormat === 'webm' ? 'm4a' : 'webm';
        element.src = `${streamUrlFor(vid)}?format=${deck.activeFormat}&refresh=1&retry=${Date.now()}`;
        element.load();
        if (this.isRunning) {
          void element.play().catch(() => {});
        }
        return;
      }

      if (!track.localUrl && vid && deck.retryCount === 1) {
        deck.retryCount = 2;
        window.setTimeout(() => {
          if (seq !== this.loadSeq || this.currentTrack?.id !== track.id) return;
          deck.activeFormat = this.defaultFormatFor(element);
          element.src = `${streamUrlFor(vid)}?format=${deck.activeFormat}&refresh=1&retry=${Date.now()}`;
          element.load();
          if (this.isRunning) {
            void element.play().catch(() => {});
          }
        }, 450);
        return;
      }

      const mediaError = element.error;
      const failedSrc = element.src;
      const finalizeError = (message: string) => {
        if (seq !== this.loadSeq || this.currentTrack?.id !== track.id) return;
        this.isRunning = false;
        this.eventHandlers.onPlayingStateChange?.(false);
        this.eventHandlers.onError?.(message);
      };

      if (mediaError?.code === 2) {
        finalizeError('Stream audio gagal dijangkau. Periksa koneksi atau coba lagu lain.');
        return;
      }

      if (mediaError?.code === 4 && !track.localUrl && typeof fetch === 'function') {
        fetch(failedSrc, { method: 'HEAD' })
          .then((resp) => {
            const ct = (resp.headers.get('Content-Type') || '').toLowerCase();
            if (resp.ok && ct.startsWith('audio/')) {
              finalizeError('Format audio tidak didukung oleh pemutar desktop.');
            } else {
              finalizeError(
                'Stream audio sedang sibuk atau tidak tersedia. Coba putar ulang atau pilih lagu lain.'
              );
            }
          })
          .catch(() => {
            finalizeError('Stream audio gagal dijangkau. Periksa koneksi atau coba lagu lain.');
          });
        return;
      }

      finalizeError(
        mediaError?.code === 4
          ? 'Format audio tidak didukung oleh pemutar desktop.'
          : 'Pemutaran audio terhenti tiba-tiba.'
      );
    });

    deck.element = element;
    this.wireDeckNodes(deck, deck.index === this.activeDeckIdx ? 1 : 0);
    return element;
  }

  private cancelActiveTransition() {
    if (this.transitionTimer !== null) {
      window.clearInterval(this.transitionTimer);
      this.transitionTimer = null;
    }
    this.isTransitioning = false;
    if (this.previewActive) {
      this.previewActive = false;
      this.previewCallbackEnd = null;
    }
  }

  private applyTransitionFrame(
    outDeck: DeckSlot,
    inDeck: DeckSlot,
    t: number,
    mixConfig?: MixTransitionConfig
  ) {
    const now = this.ctx?.currentTime ?? 0;
    if (mixConfig) {
      const f = evaluateTransitionCurves(mixConfig, t);
      if (outDeck.gain && this.ctx) outDeck.gain.gain.setTargetAtTime(f.outGain, now, 0.02);
      if (inDeck.gain && this.ctx) inDeck.gain.gain.setTargetAtTime(f.inGain, now, 0.02);
      if (outDeck.bassFilter && this.ctx)
        outDeck.bassFilter.gain.setTargetAtTime(f.outBassDb, now, 0.02);
      if (inDeck.bassFilter && this.ctx)
        inDeck.bassFilter.gain.setTargetAtTime(f.inBassDb, now, 0.02);
      if (outDeck.fxFilter && this.ctx) {
        if (outDeck.fxFilter.type !== f.outFilterType) outDeck.fxFilter.type = f.outFilterType;
        outDeck.fxFilter.frequency.setTargetAtTime(f.outFilterHz, now, 0.025);
      }
      if (inDeck.fxFilter && this.ctx) {
        if (inDeck.fxFilter.type !== f.inFilterType) inDeck.fxFilter.type = f.inFilterType;
        inDeck.fxFilter.frequency.setTargetAtTime(f.inFilterHz, now, 0.025);
      }
      if (outDeck.reverbSend && this.ctx)
        outDeck.reverbSend.gain.setTargetAtTime(f.outReverbSend, now, 0.03);
      if (inDeck.reverbSend && this.ctx)
        inDeck.reverbSend.gain.setTargetAtTime(f.inReverbSend, now, 0.03);
      return;
    }

    // Standard equal-power Crossfade
    const clamped = Math.max(0, Math.min(1, t));
    const outGain = Math.cos(clamped * (Math.PI / 2));
    const inGain = Math.sin(clamped * (Math.PI / 2));
    if (outDeck.gain && this.ctx) outDeck.gain.gain.setTargetAtTime(outGain, now, 0.02);
    if (inDeck.gain && this.ctx) inDeck.gain.gain.setTargetAtTime(inGain, now, 0.02);
  }

  public async startTransition(
    nextTrack: Track,
    opts: { durationSec: number; mixConfig?: MixTransitionConfig; startAtSec?: number }
  ): Promise<boolean> {
    if (!nextTrack?.id || this.isTransitioning) return false;
    this.stopMixPreview();
    this.detachKaraokeStem();

    const seq = ++this.loadSeq;
    const outDeck = this.activeDeck;
    const inDeck = this.inactiveDeck;
    const inEl = this.ensureDeckElement(inDeck);
    if (!inEl) return false;

    inDeck.retryCount = 0;
    inDeck.activeFormat = this.defaultFormatFor(inEl);
    const nextSource = nextTrack.localUrl
      ? nextTrack.localUrl
      : nextTrack.videoId || nextTrack.id
        ? `${streamUrlFor((nextTrack.videoId || nextTrack.id || '').trim())}?format=${inDeck.activeFormat}`
        : nextTrack.streamUrl || '';
    if (!nextSource) return false;

    this.resetDeckDsp(inDeck, 0);
    inEl.src = nextSource;
    inEl.load();
    if (typeof opts.startAtSec === 'number' && opts.startAtSec > 0) {
      try {
        inEl.currentTime = opts.startAtSec;
      } catch {
        // ignore seek before load
      }
    }
    if (this.dsp) {
      inEl.playbackRate = this.dsp.speed;
      this.applyPreservesPitch(inEl, !this.dsp.linkSpeedPitch);
    }

    if (this.ctx?.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    try {
      await inEl.play();
    } catch {
      if (seq === this.loadSeq) {
        this.resetDeckDsp(inDeck, 0);
        inEl.pause();
      }
      return false;
    }

    if (seq !== this.loadSeq) {
      inEl.pause();
      return false;
    }

    this.isTransitioning = true;
    const durMs = Math.max(800, Math.round(opts.durationSec * 1000));
    const startedAt = performance.now();

    this.transitionTimer = window.setInterval(() => {
      if (seq !== this.loadSeq) {
        this.cancelActiveTransition();
        return;
      }
      const elapsed = performance.now() - startedAt;
      const t = Math.min(1, elapsed / durMs);
      this.applyTransitionFrame(outDeck, inDeck, t, opts.mixConfig);

      if (t >= 1 || outDeck.element?.ended) {
        if (this.transitionTimer !== null) {
          window.clearInterval(this.transitionTimer);
          this.transitionTimer = null;
        }
        this.isTransitioning = false;
        outDeck.element?.pause();
        this.resetDeckDsp(outDeck, 0);
        this.resetDeckDsp(inDeck, 1);
        this.activeDeckIdx = inDeck.index;
        this.currentTrack = nextTrack;
        this.isRunning = true;
        this.resetEdgeSilenceState();
        this.startSilenceMonitor();
        const liveDur =
          Number.isFinite(inEl.duration) && inEl.duration > 0
            ? Math.round(inEl.duration)
            : nextTrack.durationSec || 0;
        const livePos =
          Number.isFinite(inEl.currentTime) && inEl.currentTime >= 0 ? inEl.currentTime : 0;
        this.eventHandlers.onTransitionComplete?.(nextTrack);
        if (liveDur > 0) {
          this.eventHandlers.onDurationChange?.(liveDur);
        }
        this.eventHandlers.onTimeUpdate?.(livePos, liveDur);
      }
    }, 30);

    return true;
  }

  public async previewMixTransition(
    outTrack: Track,
    inTrack: Track,
    config: MixTransitionConfig,
    callbacks?: { onProgress?: (t: number) => void; onEnd?: () => void }
  ): Promise<void> {
    this.stopMixPreview();
    this.cancelActiveTransition();
    this.stopSynthLoop();

    const outDeck = this.decks[0];
    const inDeck = this.decks[1];
    const outEl = this.ensureDeckElement(outDeck);
    const inEl = this.ensureDeckElement(inDeck);
    if (!outEl || !inEl) return;

    this.previewActive = true;
    this.previewCallbackEnd = callbacks?.onEnd ?? null;

    const durSec = transitionDurationSec(config.bars, outTrack.bpm);
    const outFormat = this.defaultFormatFor(outEl);
    const inFormat = this.defaultFormatFor(inEl);
    outDeck.activeFormat = outFormat;
    inDeck.activeFormat = inFormat;

    const outSrc = outTrack.localUrl
      ? outTrack.localUrl
      : `${streamUrlFor((outTrack.videoId || outTrack.id || '').trim())}?format=${outFormat}`;
    const inSrc = inTrack.localUrl
      ? inTrack.localUrl
      : `${streamUrlFor((inTrack.videoId || inTrack.id || '').trim())}?format=${inFormat}`;

    this.resetDeckDsp(outDeck, 1);
    this.resetDeckDsp(inDeck, 0);
    outEl.src = outSrc;
    inEl.src = inSrc;
    outEl.load();
    inEl.load();

    const seekOutTarget = Math.max(0, (outTrack.durationSec || 120) - durSec - 1.5);
    const attachSeek = (el: HTMLAudioElement, targetSec: number) => {
      if (targetSec <= 0) return;
      const apply = () => {
        try {
          el.currentTime = Math.min(targetSec, Math.max(0, (el.duration || targetSec + 5) - 1));
        } catch {
          // ignore
        }
      };
      if (el.readyState >= 1) apply();
      else el.addEventListener('loadedmetadata', apply, { once: true });
    };
    attachSeek(outEl, seekOutTarget);
    attachSeek(inEl, 4);

    if (this.ctx?.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    await Promise.all([outEl.play().catch(() => {}), inEl.play().catch(() => {})]);
    if (!this.previewActive) {
      outEl.pause();
      inEl.pause();
      return;
    }

    const durMs = Math.max(1500, Math.round(durSec * 1000));
    const startedAt = performance.now();
    this.transitionTimer = window.setInterval(() => {
      if (!this.previewActive) return;
      const t = Math.min(1, (performance.now() - startedAt) / durMs);
      this.applyTransitionFrame(outDeck, inDeck, t, config);
      callbacks?.onProgress?.(t);
      if (t >= 1) {
        this.stopMixPreview();
      }
    }, 30);
  }

  public stopMixPreview(): void {
    const endCb = this.previewCallbackEnd;
    if (!this.previewActive && !endCb) return;
    this.previewActive = false;
    this.previewCallbackEnd = null;
    if (this.transitionTimer !== null) {
      window.clearInterval(this.transitionTimer);
      this.transitionTimer = null;
    }
    for (const deck of this.decks) {
      deck.element?.pause();
      this.resetDeckDsp(deck, deck.index === this.activeDeckIdx ? 1 : 0);
    }
    endCb?.();
  }

  private async playDeckElementWithRetry(
    deck: DeckSlot,
    element: HTMLAudioElement,
    seq: number
  ): Promise<boolean> {
    try {
      await element.play();
      return seq === this.loadSeq && this.isRunning;
    } catch (err) {
      if (seq !== this.loadSeq || !this.isRunning) return false;
      if ((err as Error)?.name === 'AbortError') {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            element.removeEventListener('canplay', finish);
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(finish, 140);
          element.addEventListener('canplay', finish, { once: true });
        });
        if (seq !== this.loadSeq || !this.isRunning) return false;
        if (!element.paused) return true;
        try {
          await element.play();
          return seq === this.loadSeq && this.isRunning;
        } catch {
          if (seq !== this.loadSeq) return false;
        }
      }
      if (seq === this.loadSeq) {
        this.isRunning = false;
        this.eventHandlers.onPlayingStateChange?.(false);
      }
      return false;
    }
  }

  public getCurrentTrackId(): string | null {
    return this.currentTrack?.id ?? null;
  }

  public async setTrack(track: Track, shouldPlay: boolean) {
    const seq = ++this.loadSeq;
    this.stopMixPreview();
    this.cancelActiveTransition();

    const inactive = this.inactiveDeck;
    if (inactive.element) {
      inactive.element.pause();
      this.resetDeckDsp(inactive, 0);
    }

    const active = this.activeDeck;
    if (this.currentTrack?.id !== track.id) {
      this.detachKaraokeStem();
      active.retryCount = 0;
      active.activeFormat = this.defaultFormatFor(active.element);
      this.resetEdgeSilenceState();
      if (this.vocalBounds?.trackId !== track.id) {
        this.vocalBounds = null;
      }
    }
    this.currentTrack = track;
    const source = this.mediaUrl(track);
    if (source) {
      this.stopSynthLoop();
      const element = this.ensureDeckElement(active);
      if (!element) return;
      this.resetDeckDsp(active, 1);
      active.switching = true;
      try {
        const currentSrc = element.getAttribute('src') || element.src || '';
        if (currentSrc !== source) {
          try {
            element.currentTime = 0;
          } catch {
            // Ignore seek reset before load
          }
          element.src = source;
          element.load();
        } else {
          try {
            element.currentTime = 0;
          } catch {
            // Ignore seek reset before metadata loads
          }
        }
        this.eventHandlers.onTimeUpdate?.(0, track.durationSec || 0);
        if (this.dsp) {
          element.playbackRate = this.dsp.speed;
          this.applyPreservesPitch(element, !this.dsp.linkSpeedPitch);
        }
        this.isRunning = shouldPlay;
        if (shouldPlay) {
          if (this.ctx?.state === 'suspended') await this.ctx.resume().catch(() => {});
          if (seq !== this.loadSeq) return;
          this.startSilenceMonitor();
          await this.playDeckElementWithRetry(active, element, seq);
        } else {
          element.pause();
        }
      } finally {
        if (seq === this.loadSeq) {
          active.switching = false;
        }
      }
      return;
    }

    if (active.element) {
      active.element.pause();
    }

    if (shouldPlay) {
      await this.startSynth();
    } else {
      this.stopSynthLoop();
    }
  }

  private applyPreservesPitch(el: HTMLAudioElement, preserve: boolean) {
    const extEl = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    extEl.preservesPitch = preserve;
    extEl.mozPreservesPitch = preserve;
    extEl.webkitPreservesPitch = preserve;
  }

  public async setPlaying(play: boolean) {
    if (!this.currentTrack) return;
    if (this.hasMediaSource()) {
      const element = this.ensureDeckElement(this.activeDeck);
      if (!element) return;
      const seq = this.loadSeq;
      const source = this.mediaUrl(this.currentTrack);
      const currentSrc = element.getAttribute('src') || element.src || '';
      this.isRunning = play;
      if (play) {
        let playOk = false;
        this.activeDeck.switching = true;
        try {
          if (source && !currentSrc) {
            element.src = source;
            element.load();
          }
          if (this.ctx?.state === 'suspended') await this.ctx.resume().catch(() => {});
          if (seq !== this.loadSeq) return;
          this.startSilenceMonitor();
          playOk = await this.playDeckElementWithRetry(this.activeDeck, element, seq);
        } finally {
          if (seq === this.loadSeq) {
            this.activeDeck.switching = false;
          }
        }
        if (
          playOk &&
          this.karaokeEnabled &&
          this.karaokeStemEl &&
          this.karaokeStemTrackId === this.currentTrack.id
        ) {
          try {
            this.karaokeStemEl.currentTime = element.currentTime;
            await this.karaokeStemEl.play();
          } catch {
            // ignore stem autoplay race
          }
        }
      } else {
        element.pause();
        this.karaokeStemEl?.pause();
      }
      return;
    }

    if (play) {
      await this.startSynth();
    } else {
      this.stopSynthLoop();
    }
  }

  public seekAudio(sec: number) {
    const el = this.activeDeck.element;
    if (el && this.hasMediaSource() && Number.isFinite(sec)) {
      const clamped = Math.max(0, sec);
      try {
        el.currentTime = clamped;
        if (sec >= 20) {
          this.introLocked = true;
          this.hadAudibleAudio = true;
        }
        this.outroSilentMs = 0;
        this.outroFired = false;
      } catch {
        // Ignore seek out-of-range before metadata loads
      }
      if (this.karaokeStemEl && this.karaokeStemTrackId === this.currentTrack?.id) {
        try {
          this.karaokeStemEl.currentTime = clamped;
        } catch {
          // Ignore seek out-of-range before stem metadata loads
        }
      }
      if (this.isRunning && el.paused && !el.ended) {
        const seq = this.loadSeq;
        void this.playDeckElementWithRetry(this.activeDeck, el, seq);
        if (
          this.karaokeEnabled &&
          this.karaokeStemEl &&
          this.karaokeStemTrackId === this.currentTrack?.id &&
          this.karaokeStemEl.paused
        ) {
          void this.karaokeStemEl.play().catch(() => {});
        }
      }
    }
  }

  public seekLocalAudio(sec: number) {
    this.seekAudio(sec);
  }

  public getPositionSec(): number | null {
    const el = this.activeDeck.element;
    if (el && this.hasMediaSource()) {
      return Number.isFinite(el.currentTime) ? el.currentTime : 0;
    }
    return null;
  }

  private async startSynth() {
    this.ensureGraph();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    this.stopSynthLoop();
    this.isRunning = true;

    const triggerStep = () => {
      if (!this.isRunning || !this.ctx || !this.currentTrack) return;
      const input = this.getInputNode();
      if (!input) return;

      const now = this.ctx.currentTime;
      const notes = this.currentTrack.chordNotes;
      const speed = this.dsp?.speed ?? 1;
      const pitchShift = this.dsp?.pitch ?? 0;
      const pitchMult = Math.pow(2, pitchShift / 12);

      if (this.spatialPanner && this.dsp?.spatialHrtf) {
        const angle = (this.stepIndex / 32) * Math.PI * 2;
        this.spatialPanner.positionX.setTargetAtTime(Math.sin(angle) * 0.55, now, 0.25);
        this.spatialPanner.positionZ.setTargetAtTime(-0.65 + Math.cos(angle) * 0.2, now, 0.25);
      }

      if (this.stepIndex % 4 === 0) {
        const root = notes[(this.stepIndex / 4) % notes.length] * pitchMult;
        this.playTone(root * 0.5, now, 2.2 / speed, 'triangle', 0.14, input);
        this.playTone(root, now, 2.0 / speed, 'sawtooth', 0.055, input, 950);
        this.playTone(root * 1.498, now, 1.9 / speed, 'sine', 0.06, input);
      }

      const arpNote =
        notes[this.stepIndex % notes.length] * pitchMult * (this.stepIndex % 8 === 7 ? 2 : 1);
      this.playTone(arpNote, now, 0.36 / speed, 'sine', 0.075, input);

      this.stepIndex = (this.stepIndex + 1) % 32;
    };

    triggerStep();
    const bpm = this.currentTrack?.bpm || 105;
    const speed = this.dsp?.speed ?? 1;
    const intervalMs = Math.max(160, Math.round(60000 / bpm / 2 / speed));
    this.stepTimer = window.setInterval(triggerStep, intervalMs);
  }

  private playTone(
    freq: number,
    startTime: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
    dest: AudioNode,
    lowpassHz?: number
  ) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(32, Math.min(8000, freq)), startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    if (lowpassHz) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(lowpassHz, startTime);
      osc.connect(lp);
      lp.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  }

  private stopSynthLoop() {
    this.isRunning = false;
    if (this.stepTimer !== null) {
      window.clearInterval(this.stepTimer);
      this.stepTimer = null;
    }
    this.stopSilenceMonitor();
  }

  public setVolume(volPercent: number) {
    this.volume = Math.max(0, Math.min(1, volPercent / 100));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.04);
    }
  }

  private startKaraokeStemSync() {
    if (this.karaokeSyncTimer !== null) {
      window.clearInterval(this.karaokeSyncTimer);
    }
    this.karaokeSyncTimer = window.setInterval(() => {
      const deckEl = this.activeDeck.element;
      const stemEl = this.karaokeStemEl;
      if (!deckEl || !stemEl || !this.currentTrack || this.karaokeStemTrackId !== this.currentTrack.id) {
        return;
      }
      if (!this.karaokeEnabled || !this.isRunning || stemEl.readyState < 2) return;
      if (stemEl.paused && !deckEl.paused) {
        try {
          stemEl.currentTime = deckEl.currentTime;
          void stemEl.play().catch(() => {});
        } catch {
          // ignore
        }
        return;
      }
      const drift = Math.abs(stemEl.currentTime - deckEl.currentTime);
      if (drift > 0.08 && Number.isFinite(deckEl.currentTime)) {
        try {
          stemEl.currentTime = deckEl.currentTime;
        } catch {
          // ignore seek race
        }
      }
    }, 350);
  }

  public detachKaraokeStem(): void {
    this.karaokeStemSeq += 1;
    this.karaokeStemTrackId = null;
    if (this.karaokeSyncTimer !== null) {
      window.clearInterval(this.karaokeSyncTimer);
      this.karaokeSyncTimer = null;
    }
    if (this.karaokeStemEl) {
      try {
        this.karaokeStemEl.pause();
        this.karaokeStemEl.removeAttribute('src');
        this.karaokeStemEl.load();
      } catch {
        // ignore
      }
    }
    if (this.ctx && this.karaokeStemGain) {
      const now = this.ctx.currentTime;
      this.karaokeStemGain.gain.cancelScheduledValues(now);
      this.karaokeStemGain.gain.setValueAtTime(0, now);
    }
  }

  public async attachKaraokeStem(
    trackId: string,
    stemUrl: string,
    fadeSec = KARAOKE_FADE_DURATION_SEC
  ): Promise<boolean> {
    if (!trackId || !stemUrl || this.currentTrack?.id !== trackId) return false;
    this.ensureGraph();
    if (!this.ctx || !this.karaokeStemGain) return false;

    const seq = ++this.karaokeStemSeq;
    let stemEl = this.karaokeStemEl;
    if (!stemEl) {
      stemEl = new Audio();
      stemEl.crossOrigin = 'anonymous';
      stemEl.preload = 'auto';
      this.karaokeStemEl = stemEl;
      if (!this.karaokeStemSource) {
        try {
          this.karaokeStemSource = this.ctx.createMediaElementSource(stemEl);
          this.karaokeStemSource.connect(this.karaokeStemGain);
        } catch {
          // ignore duplicate binding
        }
      }
    }

    stemEl.pause();
    stemEl.src = stemUrl;
    stemEl.load();

    await new Promise<void>((resolve) => {
      if (!stemEl || stemEl.readyState >= 2) {
        resolve();
        return;
      }
      const done = () => {
        stemEl?.removeEventListener('canplay', done);
        stemEl?.removeEventListener('loadeddata', done);
        stemEl?.removeEventListener('error', done);
        resolve();
      };
      stemEl.addEventListener('canplay', done, { once: true });
      stemEl.addEventListener('loadeddata', done, { once: true });
      stemEl.addEventListener('error', done, { once: true });
      window.setTimeout(done, 8000);
    });

    if (seq !== this.karaokeStemSeq || this.currentTrack?.id !== trackId) {
      return false;
    }

    const deckEl = this.activeDeck.element;
    if (deckEl && Number.isFinite(deckEl.currentTime)) {
      try {
        stemEl.currentTime = deckEl.currentTime;
      } catch {
        // ignore seek race
      }
    }
    if (this.dsp) {
      stemEl.playbackRate = this.dsp.speed;
      this.applyPreservesPitch(stemEl, !this.dsp.linkSpeedPitch);
    }

    this.karaokeStemTrackId = trackId;
    this.startKaraokeStemSync();

    if (!this.karaokeEnabled) {
      return true;
    }

    if (this.isRunning) {
      try {
        await stemEl.play();
      } catch {
        return false;
      }
    }

    // Smooth 3-second crossfade from real-time STFT wet bus into studio AI instrumental stem
    const now = this.ctx.currentTime;
    const dur = Math.max(0.05, fadeSec);
    if (this.karaokeDryGain && this.karaokeWetGain && this.karaokeStemGain) {
      const curDry = this.karaokeDryGain.gain.value;
      const curWet = this.karaokeWetGain.gain.value;
      const curStem = this.karaokeStemGain.gain.value;

      this.karaokeDryGain.gain.cancelScheduledValues(now);
      this.karaokeWetGain.gain.cancelScheduledValues(now);
      this.karaokeStemGain.gain.cancelScheduledValues(now);

      this.karaokeDryGain.gain.setValueAtTime(curDry, now);
      this.karaokeWetGain.gain.setValueAtTime(curWet, now);
      this.karaokeStemGain.gain.setValueAtTime(curStem, now);

      this.karaokeDryGain.gain.linearRampToValueAtTime(0, now + dur);
      this.karaokeWetGain.gain.linearRampToValueAtTime(0, now + dur);
      this.karaokeStemGain.gain.linearRampToValueAtTime(1, now + dur);
    }
    return true;
  }

  public setKaraokeMode(enabled: boolean, fadeSec = KARAOKE_FADE_DURATION_SEC): void {
    const next = Boolean(enabled);
    this.karaokeEnabled = next;
    if (this.karaokePauseTimer !== null && typeof window.clearTimeout === 'function') {
      window.clearTimeout(this.karaokePauseTimer);
      this.karaokePauseTimer = null;
    }
    if (!this.ctx || !this.karaokeDryGain || !this.karaokeWetGain) return;

    const now = this.ctx.currentTime;
    const dur = Math.max(0.05, fadeSec);
    const hasStemReady =
      Boolean(this.karaokeStemGain) &&
      Boolean(this.karaokeStemEl) &&
      Boolean(this.currentTrack?.id) &&
      this.karaokeStemTrackId === this.currentTrack?.id;

    const curDry = this.karaokeDryGain.gain.value;
    const curWet = this.karaokeWetGain.gain.value;
    this.karaokeDryGain.gain.cancelScheduledValues(now);
    this.karaokeWetGain.gain.cancelScheduledValues(now);
    this.karaokeDryGain.gain.setValueAtTime(curDry, now);
    this.karaokeWetGain.gain.setValueAtTime(curWet, now);

    if (next) {
      if (hasStemReady && this.karaokeStemGain && this.karaokeStemEl) {
        const deckEl = this.activeDeck.element;
        if (deckEl && Number.isFinite(deckEl.currentTime)) {
          try {
            this.karaokeStemEl.currentTime = deckEl.currentTime;
          } catch {
            // ignore
          }
        }
        if (this.isRunning) {
          void this.karaokeStemEl.play().catch(() => {});
        }
        const curStem = this.karaokeStemGain.gain.value;
        this.karaokeStemGain.gain.cancelScheduledValues(now);
        this.karaokeStemGain.gain.setValueAtTime(curStem, now);

        this.karaokeDryGain.gain.linearRampToValueAtTime(0, now + dur);
        this.karaokeWetGain.gain.linearRampToValueAtTime(0, now + dur);
        this.karaokeStemGain.gain.linearRampToValueAtTime(1, now + dur);
      } else {
        this.karaokeDryGain.gain.linearRampToValueAtTime(0, now + dur);
        this.karaokeWetGain.gain.linearRampToValueAtTime(1, now + dur);
      }
      return;
    }

    this.karaokeDryGain.gain.linearRampToValueAtTime(1, now + dur);
    this.karaokeWetGain.gain.linearRampToValueAtTime(0, now + dur);
    if (this.karaokeStemGain && this.karaokeStemGain.gain.value > 0) {
      const curStem = this.karaokeStemGain.gain.value;
      this.karaokeStemGain.gain.cancelScheduledValues(now);
      this.karaokeStemGain.gain.setValueAtTime(curStem, now);
      this.karaokeStemGain.gain.linearRampToValueAtTime(0, now + dur);
    }
    if (this.karaokeStemEl) {
      this.karaokePauseTimer = window.setTimeout(() => {
        if (!this.karaokeEnabled) {
          this.karaokeStemEl?.pause();
        }
      }, Math.round(dur * 1000) + 100);
    }
  }

  public updateDSP(next: AudioSettings) {
    const prevSpeed = this.dsp?.speed;
    const nextKaraoke = Boolean(next.karaokeMode);
    const karaokeChanged = nextKaraoke !== this.karaokeEnabled;
    this.dsp = next;
    if (karaokeChanged) {
      this.setKaraokeMode(nextKaraoke, KARAOKE_FADE_DURATION_SEC);
    }
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    this.eqFilters.forEach((filter, i) => {
      const val = next.eqEnabled ? (next.eqBands[i] ?? 50) : 50;
      const db = ((val - 50) / 50) * 12;
      filter.gain.setTargetAtTime(db, now, 0.05);
    });

    if (this.subBassFilter) {
      const warmthDb = (next.subBassWarmth / 100) * 8;
      this.subBassFilter.gain.setTargetAtTime(warmthDb, now, 0.05);
    }

    if (this.wetGain && this.delayFeedback) {
      const rev = next.atmosphericReverb ? next.reverb / 100 : 0;
      this.wetGain.gain.setTargetAtTime(rev * 0.55, now, 0.05);
      this.delayFeedback.gain.setTargetAtTime(0.18 + rev * 0.35, now, 0.05);
    }

    if (
      this.widthDirectLGain &&
      this.widthDirectRGain &&
      this.widthCrossLtoRGain &&
      this.widthCrossRtoLGain
    ) {
      const w = next.stereoWidener / 100;
      const direct = 0.65 + w * 0.7;
      const cross = 0.35 - w * 0.7;
      this.widthDirectLGain.gain.setTargetAtTime(direct, now, 0.05);
      this.widthDirectRGain.gain.setTargetAtTime(direct, now, 0.05);
      this.widthCrossLtoRGain.gain.setTargetAtTime(cross, now, 0.05);
      this.widthCrossRtoLGain.gain.setTargetAtTime(cross, now, 0.05);
    }

    if (this.spatialPanner) {
      if (next.spatialHrtf) {
        this.spatialPanner.positionX.setTargetAtTime(0.18, now, 0.12);
        this.spatialPanner.positionY.setTargetAtTime(0.12, now, 0.12);
        this.spatialPanner.positionZ.setTargetAtTime(-0.55, now, 0.12);
      } else {
        this.spatialPanner.positionX.setTargetAtTime(0, now, 0.1);
        this.spatialPanner.positionY.setTargetAtTime(0, now, 0.1);
        this.spatialPanner.positionZ.setTargetAtTime(0, now, 0.1);
      }
    }

    if (this.replayGainComp && this.replayGainMakeup) {
      const engageReplayGain = next.replayGain && !next.wasapiExclusive;
      this.replayGainComp.ratio.setTargetAtTime(engageReplayGain ? 4.5 : 1, now, 0.06);
      this.replayGainMakeup.gain.setTargetAtTime(engageReplayGain ? 1.18 : 1.0, now, 0.06);
    }

    const pitchSemis = Number.isFinite(next.pitch) ? next.pitch : 0;
    const pitchFactor = Math.pow(2, pitchSemis / 12);
    const effectiveRate = Math.max(0.5, Math.min(2.0, next.speed * (next.linkSpeedPitch ? 1 : pitchFactor)));
    const shouldPreservePitch = next.linkSpeedPitch && Math.abs(pitchSemis) < 0.05;

    for (const deck of this.decks) {
      if (deck.element) {
        deck.element.playbackRate = effectiveRate;
        this.applyPreservesPitch(deck.element, shouldPreservePitch);
      }
    }
    if (this.karaokeStemEl) {
      this.karaokeStemEl.playbackRate = effectiveRate;
      this.applyPreservesPitch(this.karaokeStemEl, shouldPreservePitch);
    }

    if (this.isRunning && prevSpeed !== next.speed && !this.hasMediaSource()) {
      this.startSynth().catch(() => {});
    }
  }

  public async setOutputDevice(deviceId: string): Promise<boolean> {
    if (!deviceId) return false;
    let applied = false;
    for (const deck of this.decks) {
      const el = deck.element as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
      if (el && typeof el.setSinkId === 'function') {
        try {
          await el.setSinkId(deviceId);
          applied = true;
        } catch {
          // Ignore unsupported device switch
        }
      }
    }
    return applied;
  }

  public getFrequencyBands(): { bass: number; mid: number; treble: number; bands: number[] } {
    const emptyBands = [0, 0, 0, 0, 0, 0, 0, 0];
    if (!this.analyser || !this.isRunning) {
      return { bass: 0, mid: 0, treble: 0, bands: emptyBands };
    }
    const binCount = this.analyser.frequencyBinCount;
    if (!this.bandBuf || this.bandBuf.length !== binCount) {
      this.bandBuf = new Uint8Array(new ArrayBuffer(binCount));
    }
    this.analyser.getByteFrequencyData(this.bandBuf);
    const bandCount = 8;
    const sliceSize = Math.max(1, Math.floor(binCount / bandCount));
    const bands: number[] = [];
    for (let b = 0; b < bandCount; b += 1) {
      const start = b * sliceSize;
      const end = b === bandCount - 1 ? binCount : Math.min(binCount, start + sliceSize);
      let sum = 0;
      for (let i = start; i < end; i += 1) {
        sum += this.bandBuf[i] ?? 0;
      }
      bands.push(Math.max(0, Math.min(1, sum / (Math.max(1, end - start) * 255))));
    }
    const bass = (bands[0] + bands[1]) * 0.5;
    const mid = (bands[2] + bands[3] + bands[4]) / 3;
    const treble = (bands[5] + bands[6] + bands[7]) / 3;
    return { bass, mid, treble, bands };
  }

  public getAudioEnergy(): number {
    if (!this.analyser || !this.isRunning) return 0;
    const binCount = this.analyser.frequencyBinCount;
    if (!this.energyBuf || this.energyBuf.length !== binCount) {
      this.energyBuf = new Uint8Array(new ArrayBuffer(binCount));
    }
    this.analyser.getByteFrequencyData(this.energyBuf);
    const sampleBins = Math.min(12, binCount);
    if (sampleBins <= 0) return 0;
    let sum = 0;
    for (let i = 0; i < sampleBins; i += 1) {
      sum += this.energyBuf[i] ?? 0;
    }
    return Math.max(0, Math.min(1, sum / (sampleBins * 255)));
  }

  public getSpectrumSample(count = 16): number[] {
    if (!this.analyser || !this.isRunning) {
      return Array.from({ length: count }, () => 8);
    }
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const v = data[i % data.length] ?? 0;
      out.push(Math.max(10, Math.round((v / 255) * 100)));
    }
    return out;
  }
}

export const audioEngine = new NyrPlayAudioEngine();
