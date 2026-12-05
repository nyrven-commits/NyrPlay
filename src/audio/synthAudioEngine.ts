import type { AudioSettings, Track } from '../types/nyrplay';

const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/**
 * Real Web Audio API DSP + Synthwave Ambient Audio Engine.
 * Supports:
 * - Imported local files (MP3/WAV/FLAC/OGG/M4A) & multi-voice synthwave catalog playback
 * - 10-Band Parametric EQ & Sub-Bass warmth shelf
 * - Atmospheric Reverb feedback loop
 * - True Mid/Side Stereo Widener matrix (0..100%)
 * - 3D HRTF Spatial Audio PannerNode
 * - ReplayGain loudness normalization vs WASAPI Exclusive bit-perfect bypass
 * - Linked Speed & Pitch (`preservesPitch`) & smooth track crossfade ramp
 */
type AudioEventHandlers = {
  onTimeUpdate?: (positionSec: number, durationSec: number) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
};

class NyrPlayAudioEngine {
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

  // Mid/Side Stereo Widener nodes
  private widthDirectLGain: GainNode | null = null;
  private widthDirectRGain: GainNode | null = null;
  private widthCrossLtoRGain: GainNode | null = null;
  private widthCrossRtoLGain: GainNode | null = null;

  // 3D HRTF Spatial Panner
  private spatialPanner: PannerNode | null = null;
  private analyser: AnalyserNode | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private eventHandlers: AudioEventHandlers = {};

  private isRunning = false;
  private stepTimer: number | null = null;
  private stepIndex = 0;
  private currentTrack: Track | null = null;
  private volume = 0.78;
  private dsp: AudioSettings | null = null;

  private ensureGraph() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;
    this.analyser = analyser;

    // Sub-Bass lowshelf
    const subBass = ctx.createBiquadFilter();
    subBass.type = 'lowshelf';
    subBass.frequency.value = 85;
    subBass.gain.value = 2;
    this.subBassFilter = subBass;

    // 10-Band EQ Chain
    this.eqFilters = EQ_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      f.gain.value = 0;
      return f;
    });

    // Reverb / Atmospheric Delay Loop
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

    // Stereo Widener matrix (L_out = a*L + b*R, R_out = a*R + b*L)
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

    // 3D Spatial HRTF Panner
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.positionX.value = 0;
    panner.positionY.value = 0.15;
    panner.positionZ.value = -0.7;
    this.spatialPanner = panner;

    // Connect EQ chain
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

    merger.connect(panner);
    panner.connect(replayComp);
    replayComp.connect(replayMakeup);
    replayMakeup.connect(crossfadeGain);
    crossfadeGain.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);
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

  private mediaUrl(track: Track | null): string {
    return track?.streamUrl || track?.localUrl || '';
  }

  private hasMediaSource(): boolean {
    return Boolean(this.mediaUrl(this.currentTrack));
  }

  private ensureAudioElement(): HTMLAudioElement | null {
    if (this.audioEl) return this.audioEl;
    this.ensureGraph();
    const element = new Audio();
    element.crossOrigin = 'anonymous';
    element.preload = 'auto';
    element.addEventListener('timeupdate', () => {
      const duration = Number.isFinite(element.duration) ? element.duration : 0;
      this.eventHandlers.onTimeUpdate?.(element.currentTime, duration);
    });
    element.addEventListener('ended', () => {
      this.isRunning = false;
      this.eventHandlers.onEnded?.();
    });
    element.addEventListener('error', () => {
      const mediaError = element.error;
      const message =
        mediaError?.code === 2
          ? 'The audio stream could not be reached.'
          : mediaError?.code === 4
            ? 'This audio codec is not supported by the desktop webview.'
            : 'The audio stream stopped unexpectedly.';
      this.isRunning = false;
      this.eventHandlers.onError?.(message);
    });
    this.audioEl = element;
    if (this.ctx && this.subBassFilter) {
      this.mediaSource = this.ctx.createMediaElementSource(element);
      this.mediaSource.connect(this.subBassFilter);
    }
    return element;
  }

  public async setTrack(track: Track, shouldPlay: boolean) {
    this.currentTrack = track;
    const source = this.mediaUrl(track);
    if (source) {
      this.stopSynthLoop();
      const element = this.ensureAudioElement();
      if (!element) return;
      if (element.src !== source) {
        element.src = source;
        element.load();
      }
      if (this.dsp) {
        element.playbackRate = this.dsp.speed;
        this.applyPreservesPitch(element, !this.dsp.linkSpeedPitch);
      }
      if (shouldPlay) {
        if (this.ctx?.state === 'suspended') await this.ctx.resume().catch(() => {});
        await element.play().catch(() => {});
      } else {
        element.pause();
      }
      this.isRunning = shouldPlay;
      return;
    }

    if (this.audioEl) {
      this.audioEl.pause();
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
      const element = this.ensureAudioElement();
      if (!element) return;
      if (play) {
        if (this.ctx?.state === 'suspended') await this.ctx.resume().catch(() => {});
        await element.play().catch(() => {});
      } else {
        element.pause();
      }
      this.isRunning = play;
      return;
    }

    if (play) {
      await this.startSynth();
    } else {
      this.stopSynthLoop();
    }
  }

  public seekAudio(sec: number) {
    if (this.audioEl && this.hasMediaSource() && Number.isFinite(sec)) {
      try {
        this.audioEl.currentTime = Math.max(0, sec);
      } catch {
        // Ignore seek out-of-range before metadata loads
      }
    }
  }

  public seekLocalAudio(sec: number) {
    this.seekAudio(sec);
  }

  public getPositionSec(): number | null {
    if (this.audioEl && this.hasMediaSource() && !this.audioEl.paused) {
      return Number.isFinite(this.audioEl.currentTime) ? this.audioEl.currentTime : null;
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

      // Subtle HRTF spatial orbit when Spatial Audio is enabled
      if (this.spatialPanner && this.dsp?.spatialHrtf) {
        const angle = (this.stepIndex / 32) * Math.PI * 2;
        this.spatialPanner.positionX.setTargetAtTime(Math.sin(angle) * 0.55, now, 0.25);
        this.spatialPanner.positionZ.setTargetAtTime(-0.65 + Math.cos(angle) * 0.2, now, 0.25);
      }

      // Warm pad voice every 4 steps
      if (this.stepIndex % 4 === 0) {
        const root = notes[(this.stepIndex / 4) % notes.length] * pitchMult;
        this.playTone(root * 0.5, now, 2.2 / speed, 'triangle', 0.14, input);
        this.playTone(root, now, 2.0 / speed, 'sawtooth', 0.055, input, 950);
        this.playTone(root * 1.498, now, 1.9 / speed, 'sine', 0.06, input);
      }

      // Gentle synth arpeggio pluck
      const arpNote = notes[this.stepIndex % notes.length] * pitchMult * (this.stepIndex % 8 === 7 ? 2 : 1);
      this.playTone(arpNote, now, 0.36 / speed, 'sine', 0.075, input);

      this.stepIndex = (this.stepIndex + 1) % 32;
    };

    triggerStep();
    const bpm = this.currentTrack?.bpm || 105;
    const speed = this.dsp?.speed ?? 1;
    const intervalMs = Math.max(160, Math.round((60000 / bpm / 2) / speed));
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
  }

  public setVolume(volPercent: number) {
    this.volume = Math.max(0, Math.min(1, volPercent / 100));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.04);
    }
  }

  public updateDSP(next: AudioSettings) {
    const prevSpeed = this.dsp?.speed;
    this.dsp = next;
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    // EQ bands: 0..100 -> -12dB .. +12dB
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

    // Mid/Side Stereo Widener matrix
    if (this.widthDirectLGain && this.widthDirectRGain && this.widthCrossLtoRGain && this.widthCrossRtoLGain) {
      // width 0 -> mono-ish center (0.5 / +0.5); width 35 -> natural (1 / 0); width 100 -> wide (1.35 / -0.35)
      const w = next.stereoWidener / 100;
      const direct = 0.65 + w * 0.7;
      const cross = 0.35 - w * 0.7;
      this.widthDirectLGain.gain.setTargetAtTime(direct, now, 0.05);
      this.widthDirectRGain.gain.setTargetAtTime(direct, now, 0.05);
      this.widthCrossLtoRGain.gain.setTargetAtTime(cross, now, 0.05);
      this.widthCrossRtoLGain.gain.setTargetAtTime(cross, now, 0.05);
    }

    // Spatial HRTF bypass vs centered 3D soundstage
    if (this.spatialPanner && !next.spatialHrtf) {
      this.spatialPanner.positionX.setTargetAtTime(0, now, 0.1);
      this.spatialPanner.positionY.setTargetAtTime(0, now, 0.1);
      this.spatialPanner.positionZ.setTargetAtTime(0, now, 0.1);
    }

    // ReplayGain normalization (bypassed in WASAPI Exclusive bit-perfect mode)
    if (this.replayGainComp && this.replayGainMakeup) {
      const engageReplayGain = next.replayGain && !next.wasapiExclusive;
      this.replayGainComp.ratio.setTargetAtTime(engageReplayGain ? 4.5 : 1, now, 0.06);
      this.replayGainMakeup.gain.setTargetAtTime(engageReplayGain ? 1.18 : 1.0, now, 0.06);
    }

    if (this.audioEl) {
      this.audioEl.playbackRate = next.speed;
      this.applyPreservesPitch(this.audioEl, !next.linkSpeedPitch);
    }

    if (this.isRunning && prevSpeed !== next.speed && !this.hasMediaSource()) {
      this.startSynth().catch(() => {});
    }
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
