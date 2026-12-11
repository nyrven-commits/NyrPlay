import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../types/nyrplay';

function makeFakeAudioElement() {
  const listeners = new Map<string, Set<() => void>>();
  let _src = '';
  let _currentTime = 0;
  let _paused = true;
  let _ended = false;
  let playImpl: () => Promise<void> = async () => {
    _paused = false;
    _ended = false;
  };

  const emit = (event: string) => {
    for (const cb of [...(listeners.get(event) ?? [])]) {
      cb();
    }
  };

  const el = {
    crossOrigin: 'anonymous',
    preload: 'auto',
    readyState: 4,
    duration: 180,
    playbackRate: 1,
    get src() {
      return _src;
    },
    set src(value: string) {
      _src = value;
    },
    get currentTime() {
      return _currentTime;
    },
    set currentTime(value: number) {
      _currentTime = value;
    },
    get paused() {
      return _paused;
    },
    get ended() {
      return _ended;
    },
    getAttribute: vi.fn((name: string) => (name === 'src' ? _src : '')),
    removeAttribute: vi.fn((name: string) => {
      if (name === 'src') _src = '';
    }),
    canPlayType: vi.fn(() => 'probably'),
    addEventListener: vi.fn((event: string, cb: () => void, opts?: { once?: boolean }) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      const wrapped = opts?.once
        ? () => {
            listeners.get(event)?.delete(wrapped);
            cb();
          }
        : cb;
      listeners.get(event)?.add(wrapped);
      // Store ref for removeEventListener
      (cb as unknown as { __wrapped?: () => void }).__wrapped = wrapped;
    }),
    removeEventListener: vi.fn((event: string, cb: () => void) => {
      const wrapped = (cb as unknown as { __wrapped?: () => void }).__wrapped ?? cb;
      listeners.get(event)?.delete(wrapped);
    }),
    load: vi.fn(() => {
      // Chromium/WebView2 emits `pause` during media reload on an audio element
      _paused = true;
      emit('pause');
    }),
    play: vi.fn(async () => playImpl()),
    pause: vi.fn(() => {
      const wasPaused = _paused;
      _paused = true;
      if (!wasPaused) emit('pause');
    }),
    // Test helpers
    __emit: emit,
    __setPlayImpl: (fn: () => Promise<void>) => {
      playImpl = fn;
    },
    __setPaused: (val: boolean) => {
      _paused = val;
    },
    __setEnded: (val: boolean) => {
      _ended = val;
    },
  };

  return el;
}

const TRACK_A: Track = {
  id: 'track-a',
  videoId: 'vid-a',
  title: 'Song A',
  artist: 'Artist A',
  album: 'Album A',
  albumId: 'alb-a',
  durationSec: 180,
  durationLabel: '3:00',
  bpm: 120,
  cover: '',
  format: 'OPUS',
  sampleRate: '48 kHz',
  bitDepth: '24-bit',
  sourceType: 'Music Service',
  genre: 'Pop',
  waveform: [20, 40, 60],
  chordNotes: [60, 64, 67],
  lyrics: [],
  addedAt: '2026-01-01',
  plays: 0,
};

const TRACK_B: Track = {
  ...TRACK_A,
  id: 'track-b',
  videoId: 'vid-b',
  title: 'Song B',
};

describe('NyrPlayAudioEngine playback sync & playPrev recovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupMockGlobals() {
    const createdElements: Array<ReturnType<typeof makeFakeAudioElement>> = [];
    const MockAudio = vi.fn().mockImplementation(() => {
      const el = makeFakeAudioElement();
      createdElements.push(el);
      return el;
    });
    vi.stubGlobal('window', {
      AudioContext: undefined,
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('Audio', MockAudio);
    vi.stubGlobal('AudioContext', undefined);
    return createdElements;
  }

  it('does not emit spurious pause while switching tracks, and retries AbortError on previous track', async () => {
    const elements = setupMockGlobals();
    const { NyrPlayAudioEngine } = await import('./synthAudioEngine');
    const engine = new NyrPlayAudioEngine();
    const states: boolean[] = [];
    engine.setEventHandlers({
      onPlayingStateChange: (playing) => states.push(playing),
    });

    await engine.setTrack(TRACK_A, true);
    const activeEl = elements[0];
    expect(activeEl.paused).toBe(false);
    expect(states).not.toContain(false);

    // Simulate rapid previous-track switch where initial play() rejects with AbortError during load
    let attempts = 0;
    activeEl.__setPlayImpl(async () => {
      attempts += 1;
      if (attempts === 1) {
        activeEl.__setPaused(true);
        const err = new Error('The play() request was interrupted by a new load request.');
        err.name = 'AbortError';
        queueMicrotask(() => activeEl.__emit('canplay'));
        throw err;
      }
      activeEl.__setPaused(false);
    });

    await engine.setTrack(TRACK_B, true);
    expect(attempts).toBe(2);
    expect(activeEl.paused).toBe(false);
    expect(states).not.toContain(false);
  });

  it('syncs isPlaying to false if play() keeps failing or deck pauses unexpectedly', async () => {
    const elements = setupMockGlobals();
    const { NyrPlayAudioEngine } = await import('./synthAudioEngine');
    const engine = new NyrPlayAudioEngine();
    const states: boolean[] = [];
    engine.setEventHandlers({
      onPlayingStateChange: (playing) => states.push(playing),
    });

    await engine.setTrack(TRACK_A, true);
    const activeEl = elements[0];
    expect(activeEl.paused).toBe(false);

    // Unexpected pause outside track switching (e.g., OS focus/device pause or interrupted stream)
    activeEl.__setPaused(true);
    activeEl.__emit('pause');
    expect(states[states.length - 1]).toBe(false);

    // If next play() permanently rejects with AbortError, never leave UI stuck on playing
    activeEl.__setPlayImpl(async () => {
      activeEl.__setPaused(true);
      const err = new Error('Interrupted');
      err.name = 'AbortError';
      throw err;
    });
    await engine.setTrack(TRACK_B, true);
    expect(states[states.length - 1]).toBe(false);
  });

  it('resumes playback if seeking to 0s leaves audio paused while engine expects playing', async () => {
    const elements = setupMockGlobals();
    const { NyrPlayAudioEngine } = await import('./synthAudioEngine');
    const engine = new NyrPlayAudioEngine();

    await engine.setTrack(TRACK_A, true);
    const activeEl = elements[0];
    activeEl.currentTime = 24;
    // Simulate decoder pausing when seeking back to 0 on Previous press
    activeEl.__setPaused(true);
    activeEl.play.mockClear();

    engine.seekAudio(0);
    await Promise.resolve();

    expect(activeEl.currentTime).toBe(0);
    expect(activeEl.play).toHaveBeenCalledTimes(1);
    expect(activeEl.paused).toBe(false);
  });

  it('completes transition cleanly when outgoing deck ends and syncs time/duration to incoming track', async () => {
    const elements = setupMockGlobals();
    const { NyrPlayAudioEngine } = await import('./synthAudioEngine');
    const engine = new NyrPlayAudioEngine();
    const transitions: string[] = [];
    const timeUpdates: Array<[number, number]> = [];
    const durations: number[] = [];

    engine.setEventHandlers({
      onTransitionComplete: (tr) => transitions.push(tr.id),
      onTimeUpdate: (pos, dur) => timeUpdates.push([pos, dur]),
      onDurationChange: (dur) => durations.push(dur),
    });

    await engine.setTrack(TRACK_A, true);
    const outEl = elements[0];
    outEl.currentTime = 178;

    const started = await engine.startTransition(
      { ...TRACK_B, durationSec: 215 },
      { durationSec: 2 }
    );
    expect(started).toBe(true);

    const inEl = elements[1];
    inEl.duration = 215;
    inEl.currentTime = 1.5;

    // Outgoing song finishes early while incoming deck is already playing
    outEl.__setEnded(true);
    outEl.currentTime = 180;
    // Trailing timeupdate while ended during transition must not overwrite progress
    outEl.__emit('timeupdate');

    const intervalMock = window.setInterval as unknown as {
      mock: { calls: Array<[() => void, number]> };
    };
    const transitionFrame = intervalMock.mock.calls.find((c) => c[1] === 30)?.[0];
    expect(transitionFrame).toBeTypeOf('function');
    transitionFrame?.();

    expect(transitions).toEqual([TRACK_B.id]);
    expect(engine.getCurrentTrackId()).toBe(TRACK_B.id);
    expect(durations).toContain(215);
    expect(timeUpdates[timeUpdates.length - 1]).toEqual([1.5, 215]);
  });
});
