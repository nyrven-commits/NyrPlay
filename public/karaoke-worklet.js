/**
 * Real-Time STFT Spectral Vocal Soft-Masking AudioWorklet for NyrPlay Karaoke Mode.
 * Performs Hann-windowed 1024-pt Overlap-Add STFT -> Frequency-Weighted Center Coherence
 * Soft Mask M(t, f) in [0.06, 1.0] -> Mono-safe Formant Suppression -> iSTFT -> RMS Matching.
 */

const FFT_SIZE = 1024;
const HOP_SIZE = 256;
const HALF_BINS = FFT_SIZE >> 1;

function createHannWindow(size) {
  const win = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / size));
  }
  return win;
}

const HANN = createHannWindow(FFT_SIZE);

// Compute COLA squared-window normalization scalar
let colaNormSum = 0;
for (let i = 0; i < FFT_SIZE; i += HOP_SIZE) {
  colaNormSum += HANN[i] * HANN[i];
}
const OLA_SCALE = 1 / Math.max(1e-6, colaNormSum);

function fftRadix2(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wLenCos = Math.cos(ang);
    const wLenSin = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wCos = 1;
      let wSin = 0;
      for (let j = 0; j < half; j += 1) {
        const idx1 = i + j;
        const idx2 = idx1 + half;
        const uRe = re[idx1];
        const uIm = im[idx1];
        const vRe = re[idx2] * wCos - im[idx2] * wSin;
        const vIm = re[idx2] * wSin + im[idx2] * wCos;
        re[idx1] = uRe + vRe;
        im[idx1] = uIm + vIm;
        re[idx2] = uRe - vRe;
        im[idx2] = uIm - vIm;
        const nextCos = wCos * wLenCos - wSin * wLenSin;
        wSin = wCos * wLenSin + wSin * wLenCos;
        wCos = nextCos;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

class NyrPlayKaraokeStftProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'vocalReduction',
        defaultValue: 0.92,
        minValue: 0,
        maxValue: 1,
        automationRate: 'k-rate',
      },
    ];
  }

  constructor() {
    super();
    this.inRingL = new Float32Array(FFT_SIZE * 2);
    this.inRingR = new Float32Array(FFT_SIZE * 2);
    this.outRingL = new Float32Array(FFT_SIZE * 2);
    this.outRingR = new Float32Array(FFT_SIZE * 2);
    this.ringMask = FFT_SIZE * 2 - 1;

    this.inWrite = 0;
    this.inCount = 0;
    this.outRead = 0;
    this.outWrite = FFT_SIZE;

    // Preallocated scratch buffers (zero GC pressure in audio thread)
    this.reL = new Float32Array(FFT_SIZE);
    this.imL = new Float32Array(FFT_SIZE);
    this.reR = new Float32Array(FFT_SIZE);
    this.imR = new Float32Array(FFT_SIZE);

    this.emaDryEnergy = 1e-4;
    this.emaWetEnergy = 1e-4;
  }

  processFrame(reduction) {
    const startIdx = (this.inWrite - FFT_SIZE + this.inRingL.length) & this.ringMask;
    let frameDiffEnergy = 0;
    let frameSumEnergy = 1e-9;

    for (let i = 0; i < FFT_SIZE; i += 1) {
      const idx = (startIdx + i) & this.ringMask;
      const w = HANN[i];
      const l = this.inRingL[idx];
      const r = this.inRingR[idx];
      const diff = l - r;
      const sum = l + r;
      frameDiffEnergy += diff * diff;
      frameSumEnergy += sum * sum;
      this.reL[i] = l * w;
      this.imL[i] = 0;
      this.reR[i] = r * w;
      this.imR[i] = 0;
    }

    fftRadix2(this.reL, this.imL, false);
    fftRadix2(this.reR, this.imR, false);

    const sr = sampleRate || 44100;
    const hzPerBin = sr / FFT_SIZE;
    const isNearMono = frameDiffEnergy / frameSumEnergy < 0.035;

    for (let k = 0; k <= HALF_BINS; k += 1) {
      const freq = k * hzPerBin;
      const lr = this.reL[k];
      const li = this.imL[k];
      const rr = this.reR[k];
      const ri = this.imR[k];

      let outLRe = lr;
      let outLIm = li;
      let outRRe = rr;
      let outRIm = ri;

      if (freq > 155 && reduction > 0.01) {
        // Vocal presence weighting: strongest across 220 Hz - 4200 Hz, gentle roll-off above
        let bandWeight = 0.0;
        if (freq < 260) {
          bandWeight = ((freq - 155) / (260 - 155)) * 0.9;
        } else if (freq <= 4600) {
          bandWeight = 1.0;
        } else if (freq <= 7600) {
          bandWeight = Math.max(0.28, 1.0 - (freq - 4600) / (7600 - 4600));
        } else {
          bandWeight = 0.22;
        }

        if (isNearMono) {
          // Mono-safe vocal formant attenuation so track stays rich instead of going silent
          const formantFocus = freq >= 260 && freq <= 3400 ? 0.72 : 0.25;
          const mask = 1.0 - reduction * formantFocus * bandWeight;
          outLRe = lr * mask;
          outLIm = li * mask;
          outRRe = rr * mask;
          outRIm = ri * mask;
        } else {
          // Mid/Side Spectral Wiener Soft-Mask: strips center lead vocal while keeping 100% of stereo Side & <155Hz bass
          const midRe = 0.5 * (lr + rr);
          const midIm = 0.5 * (li + ri);
          const sideRe = 0.5 * (lr - rr);
          const sideIm = 0.5 * (li - ri);

          const midPow = midRe * midRe + midIm * midIm;
          const sidePow = sideRe * sideRe + sideIm * sideIm;
          const midDominance = midPow / (midPow + sidePow + 1e-12);
          const midKeep = Math.max(
            0.03,
            1.0 - reduction * bandWeight * Math.pow(midDominance, 1.15)
          );

          const mRe = midRe * midKeep;
          const mIm = midIm * midKeep;
          outLRe = mRe + sideRe;
          outLIm = mIm + sideIm;
          outRRe = mRe - sideRe;
          outRIm = mIm - sideIm;
        }
      }

      this.reL[k] = outLRe;
      this.imL[k] = outLIm;
      this.reR[k] = outRRe;
      this.imR[k] = outRIm;

      if (k > 0 && k < HALF_BINS) {
        const mirror = FFT_SIZE - k;
        this.reL[mirror] = outLRe;
        this.imL[mirror] = -outLIm;
        this.reR[mirror] = outRRe;
        this.imR[mirror] = -outRIm;
      }
    }

    fftRadix2(this.reL, this.imL, true);
    fftRadix2(this.reR, this.imR, true);

    // Smooth RMS energy compensation to prevent loudness drop during Karaoke mode
    let wetEnergy = 1e-7;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      const sl = this.reL[i];
      const srSample = this.reR[i];
      wetEnergy += sl * sl + srSample * srSample;
    }
    const dryEnergy = Math.max(1e-7, frameSumEnergy * 0.25);
    this.emaDryEnergy = this.emaDryEnergy * 0.94 + dryEnergy * 0.06;
    this.emaWetEnergy = this.emaWetEnergy * 0.94 + wetEnergy * 0.06;
    const rawComp = Math.sqrt(this.emaDryEnergy / Math.max(1e-7, this.emaWetEnergy));
    const loudnessComp = Math.max(1.0, Math.min(1.42, rawComp));

    for (let i = 0; i < FFT_SIZE; i += 1) {
      const idx = (this.outWrite + i) & this.ringMask;
      const winGain = HANN[i] * OLA_SCALE * loudnessComp;
      this.outRingL[idx] += this.reL[i] * winGain;
      this.outRingR[idx] += this.reR[i] * winGain;
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || output[0];
    const frames = outL.length;

    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;
    const reductionArr = parameters.vocalReduction;
    const reduction = reductionArr && reductionArr.length > 0 ? reductionArr[0] : 0.92;

    for (let i = 0; i < frames; i += 1) {
      const lVal = inL ? inL[i] : 0;
      const rVal = inR ? inR[i] : 0;

      this.inRingL[this.inWrite] = lVal;
      this.inRingR[this.inWrite] = rVal;
      this.inWrite = (this.inWrite + 1) & this.ringMask;
      this.inCount += 1;

      if (this.inCount >= HOP_SIZE && (this.inCount % HOP_SIZE === 0)) {
        this.processFrame(reduction);
        this.outWrite = (this.outWrite + HOP_SIZE) & this.ringMask;
      }

      outL[i] = this.outRingL[this.outRead];
      if (output[1]) {
        outR[i] = this.outRingR[this.outRead];
      }
      this.outRingL[this.outRead] = 0;
      this.outRingR[this.outRead] = 0;
      this.outRead = (this.outRead + 1) & this.ringMask;
    }

    return true;
  }
}

registerProcessor('nyrplay-karaoke-stft', NyrPlayKaraokeStftProcessor);
