import { describe, expect, it } from 'vitest';
import { computeOutroZoneStart } from '../audio/synthAudioEngine';
import {
  MIX_PRESETS,
  camelotKeyForTrack,
  evaluateCustomCurve,
  evaluateTransitionCurves,
  extractDefaultCurveKnots,
  mixTransitionKey,
  sampleTransitionCurves,
  transitionDurationSec,
} from './mixEngine';

describe('mixEngine', () => {
  it('defines Spotify-style presets accurately (including Rise preset)', () => {
    expect(MIX_PRESETS.rise).toEqual({
      preset: 'rise',
      bars: 4,
      volumeCurve: 'overlap',
      eqMode: 'end-bass-swap',
      effectMode: 'low-pass',
    });
    expect(mixTransitionKey('a', 'b')).toBe('a->b');
  });

  it('computes musical transition durations bounded cleanly across BPMs', () => {
    expect(transitionDurationSec(4, 120)).toBe(8);
    expect(transitionDurationSec(4, 130)).toBeCloseTo(7.38, 1);
    expect(transitionDurationSec(2, 165)).toBeCloseTo(2.91, 1);
    expect(transitionDurationSec(16, 75)).toBe(18);
  });

  it('evaluates volume, bass-swap EQ, and low-pass sweep curves cleanly', () => {
    const start = evaluateTransitionCurves(MIX_PRESETS.rise, 0);
    const mid = evaluateTransitionCurves(MIX_PRESETS.rise, 0.5);
    const end = evaluateTransitionCurves(MIX_PRESETS.rise, 1);

    expect(start.outGain).toBeGreaterThan(0.9);
    expect(start.inGain).toBe(0);
    expect(start.inFilterHz).toBeLessThan(500);
    expect(start.inBassDb).toBe(-18);

    // At midpoint of Rise (end-bass-swap), outgoing keeps bass while incoming opens up
    expect(mid.outBassDb).toBe(0);
    expect(mid.inGain).toBeGreaterThan(0.7);
    expect(mid.inFilterHz).toBeGreaterThan(start.inFilterHz);

    // At end, bass has swapped cleanly and incoming is at full gain & open filter
    expect(end.inGain).toBe(1);
    expect(end.outGain).toBeCloseTo(0, 4);
    expect(end.inBassDb).toBe(0);
    expect(end.outBassDb).toBe(-18);
    expect(end.inFilterHz).toBeGreaterThan(18000);

    const sampled = sampleTransitionCurves(MIX_PRESETS.rise, 20);
    expect(sampled.tValues).toHaveLength(21);
    expect(sampled.volumeCurve).toHaveLength(21);
    expect(sampled.eqCurve).toHaveLength(21);
    expect(sampled.fxCurve).toHaveLength(21);
  });

  it('supports user-draggable custom curve knots for volume, eq, and fx', () => {
    const base = extractDefaultCurveKnots(MIX_PRESETS.auto);
    expect(base.volumeIn).toHaveLength(5);
    expect(base.volumeIn[0].t).toBe(0);
    expect(base.volumeIn[4].t).toBe(1);

    const val = evaluateCustomCurve(
      [
        { t: 0, v: 0 },
        { t: 0.5, v: 0.9 },
        { t: 1, v: 0.2 },
      ],
      0.5
    );
    expect(val).toBeCloseTo(0.9, 3);

    const customCfg = {
      ...MIX_PRESETS.blend,
      customCurves: {
        volumeIn: [
          { t: 0, v: 0.1 },
          { t: 0.5, v: 0.85 },
          { t: 1, v: 1 },
        ],
        volumeOut: [
          { t: 0, v: 1 },
          { t: 0.5, v: 0.25 },
          { t: 1, v: 0 },
        ],
        eq: [
          { t: 0, v: 0.95 },
          { t: 1, v: 0.95 },
        ],
        fx: [
          { t: 0, v: 0.95 },
          { t: 1, v: 0.95 },
        ],
      },
    };
    const mid = evaluateTransitionCurves(customCfg, 0.5);
    expect(mid.inGain).toBeCloseTo(0.85, 2);
    expect(mid.outGain).toBeCloseTo(0.25, 2);
    expect(mid.outBassDb).toBeCloseTo(-18, 2);
    expect(mid.inBassDb).toBeCloseTo(0, 2);
    expect(mid.outReverbSend).toBeCloseTo(0.55, 2);
  });

  it('produces deterministic Camelot key badges', () => {
    const k1 = camelotKeyForTrack('trk_123', 130);
    const k2 = camelotKeyForTrack('trk_123', 130);
    expect(k1).toEqual(k2);
    expect(k1.code).toMatch(/^([1-9]|1[0-2])[AB]$/);
  });
});

describe('computeOutroZoneStart (edge-only silence guard)', () => {
  it('never cuts in the middle of a song even if last lyric timestamp is early', () => {
    // 200s song where lyrics stopped early at 105s -> still waits until >= 70% (140s)
    const zoneEarlyVocal = computeOutroZoneStart(200, 105);
    expect(zoneEarlyVocal).toBeGreaterThanOrEqual(140);

    // 240s song where vocals end at 212s -> outro zone begins right after vocals (min 215.5s / 206s)
    const zoneLateVocal = computeOutroZoneStart(240, 212);
    expect(zoneLateVocal).toBeGreaterThanOrEqual(240 * 0.7);
    expect(zoneLateVocal).toBeLessThan(220);

    // Very short track (<35s) disables outro trimming
    expect(computeOutroZoneStart(28, 20)).toBe(Number.POSITIVE_INFINITY);
  });
});
