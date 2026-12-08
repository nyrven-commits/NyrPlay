import { afterEach, describe, expect, it, vi } from 'vitest';

function makeParam(initial = 0) {
  const param = {
    value: initial,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    linearRampToValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
  return param;
}
type ParamMock = ReturnType<typeof makeParam>;

function makeGainNode() {
  const gain = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((val: number) => {
      gain.value = val;
    }),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
  return {
    gain,
    connect: vi.fn(),
  };
}

function makeFilterNode() {
  return {
    type: 'lowpass',
    frequency: makeParam(1000) as ParamMock,
    Q: makeParam(1) as ParamMock,
    gain: makeParam(0) as ParamMock,
    connect: vi.fn(),
  };
}

describe('Karaoke Mode DSP', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('fades smoothly over 3 seconds when toggling Karaoke ON and OFF', async () => {
    const gains: Array<ReturnType<typeof makeGainNode>> = [];
    const MockAudioContext = vi.fn().mockImplementation(() => ({
      currentTime: 10,
      state: 'running',
      destination: {},
      resume: vi.fn().mockResolvedValue(undefined),
      createGain: vi.fn(() => {
        const g = makeGainNode();
        gains.push(g);
        return g;
      }),
      createDynamicsCompressor: vi.fn(() => ({
        threshold: makeParam(-24),
        knee: makeParam(18),
        ratio: makeParam(1),
        attack: makeParam(0.005),
        release: makeParam(0.25),
        connect: vi.fn(),
      })),
      createAnalyser: vi.fn(() => ({
        fftSize: 256,
        smoothingTimeConstant: 0.75,
        frequencyBinCount: 128,
        getByteFrequencyData: vi.fn(),
        connect: vi.fn(),
      })),
      createBiquadFilter: vi.fn(() => makeFilterNode()),
      createDelay: vi.fn(() => ({
        delayTime: makeParam(0.28),
        connect: vi.fn(),
      })),
      createChannelSplitter: vi.fn(() => ({ connect: vi.fn() })),
      createChannelMerger: vi.fn(() => ({ connect: vi.fn() })),
      createPanner: vi.fn(() => ({
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        positionX: makeParam(0),
        positionY: makeParam(0),
        positionZ: makeParam(0),
        connect: vi.fn(),
      })),
      createMediaElementSource: vi.fn(() => ({ connect: vi.fn() })),
    }));

    const MockAudio = vi.fn().mockImplementation(() => ({
      crossOrigin: 'anonymous',
      preload: 'auto',
      src: '',
      paused: true,
      readyState: 4,
      currentTime: 0,
      duration: 180,
      playbackRate: 1,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      removeAttribute: vi.fn(),
      getAttribute: vi.fn(() => ''),
      load: vi.fn(),
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
      canPlayType: vi.fn(() => 'probably'),
    }));

    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal('Audio', MockAudio);

    const { audioEngine, KARAOKE_FADE_DURATION_SEC } = await import('./synthAudioEngine');
    expect(KARAOKE_FADE_DURATION_SEC).toBe(3);

    // Initialize graph via setTrack
    await audioEngine.setTrack(
      {
        id: 'trk_kar_1',
        title: 'everything u are',
        artist: 'Hindia',
        album: 'Doves',
        albumId: 'alb_1',
        durationSec: 237,
        durationLabel: '03:57',
        format: 'AAC',
        sampleRate: '48 kHz',
        bitDepth: '16-bit',
        sourceType: 'Music Service',
        genre: 'Pop',
        bpm: 112,
        cover: '',
        waveform: [],
        chordNotes: [220, 261.63],
        lyrics: [],
        addedAt: '',
        plays: 0,
      },
      false
    );

    const setKaraokeNodes = gains.filter((g) => g.gain.linearRampToValueAtTime.mock.calls.length > 0);
    expect(setKaraokeNodes).toHaveLength(0);

    // Turn Karaoke ON -> must ramp dry -> 0 and wet -> 1 at currentTime + 3.0s
    audioEngine.setKaraokeMode(true);
    const rampedOn = gains.filter((g) => g.gain.linearRampToValueAtTime.mock.calls.length === 1);
    expect(rampedOn).toHaveLength(2);
    const targetsOn = rampedOn.map((g) => g.gain.linearRampToValueAtTime.mock.calls[0]);
    expect(targetsOn).toContainEqual([0, 13]);
    expect(targetsOn).toContainEqual([1, 13]);

    // Turn Karaoke OFF -> must ramp dry -> 1 and wet -> 0 at currentTime + 3.0s
    audioEngine.setKaraokeMode(false);
    const rampedOff = gains.filter((g) => g.gain.linearRampToValueAtTime.mock.calls.length === 2);
    expect(rampedOff).toHaveLength(2);
    const targetsOff = rampedOff.map((g) => g.gain.linearRampToValueAtTime.mock.calls[1]);
    expect(targetsOff).toContainEqual([1, 13]);
    expect(targetsOff).toContainEqual([0, 13]);

    // Turn Karaoke ON again and attach studio AI instrumental stem -> must ramp stem -> 1 over 3s
    audioEngine.setKaraokeMode(true);
    const attached = await audioEngine.attachKaraokeStem('trk_kar_1', 'http://127.0.0.1:8797/api/karaoke/stream/trk_kar_1');
    expect(attached).toBe(true);
    const stemRampedToFull = gains.some((g) =>
      g.gain.linearRampToValueAtTime.mock.calls.some(([val, t]) => val === 1 && t === 13)
    );
    expect(stemRampedToFull).toBe(true);
    audioEngine.detachKaraokeStem();
  });
});
