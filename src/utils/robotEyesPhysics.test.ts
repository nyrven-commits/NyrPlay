import { describe, expect, it } from 'vitest';
import {
  buildRobotEyePath,
  createInitialRobotEyesState,
  stepRobotEyes,
} from './robotEyesPhysics';

describe('robotEyesPhysics', () => {
  it('keeps sleeping animation alive (breathing and drifting Z glyphs when paused)', () => {
    const state = createInitialRobotEyesState(false);
    const ySamples: number[] = [];
    const rotSamples: number[] = [];
    const z1Samples: number[] = [];

    for (let i = 0; i < 120; i += 1) {
      const pose = stepRobotEyes(state, 1 / 60, { isPlaying: false, bpm: 120 });
      ySamples.push(pose.headY);
      rotSamples.push(pose.headRot);
      z1Samples.push(pose.z1Progress);
      expect(pose.sleepArc).toBeGreaterThan(0.95);
    }

    const ySpan = Math.max(...ySamples) - Math.min(...ySamples);
    const rotSpan = Math.max(...rotSamples) - Math.min(...rotSamples);
    const zSpan = Math.max(...z1Samples) - Math.min(...z1Samples);

    expect(ySpan).toBeGreaterThan(0.5);
    expect(rotSpan).toBeGreaterThan(1.0);
    expect(zSpan).toBeGreaterThan(0.5);
  });

  it('transitions smoothly from sleeping through startled wake-up into vibing with zero cuts', () => {
    const state = createInitialRobotEyesState(false);
    // Warm up sleeping for 0.5s
    for (let i = 0; i < 30; i += 1) {
      stepRobotEyes(state, 1 / 60, { isPlaying: false, bpm: 120 });
    }

    let peakOpenness = 0;
    let peakSpark = 0;
    let minHeadY = Infinity;
    let maxHeadYDelta = 0;
    let maxOpennessDelta = 0;
    let prevHeadY = state.pose.headY;
    let prevOpenness = state.pose.openness;

    // Wake up and play for 2.2 seconds at 60fps
    for (let i = 0; i < 132; i += 1) {
      const pose = stepRobotEyes(state, 1 / 60, {
        isPlaying: true,
        bpm: 120,
        audioEnergy: 0.6,
      });

      peakOpenness = Math.max(peakOpenness, pose.openness);
      peakSpark = Math.max(peakSpark, pose.sparkOpacity);
      minHeadY = Math.min(minHeadY, pose.headY);

      maxHeadYDelta = Math.max(maxHeadYDelta, Math.abs(pose.headY - prevHeadY));
      maxOpennessDelta = Math.max(maxOpennessDelta, Math.abs(pose.openness - prevOpenness));

      prevHeadY = pose.headY;
      prevOpenness = pose.openness;
    }

    // Startled wake-up should trigger wide eyes, surprise rays, and upward recoil hop
    expect(peakOpenness).toBeGreaterThan(1.15);
    expect(peakSpark).toBeGreaterThan(0.2);
    expect(minHeadY).toBeLessThan(-1.0);

    // After settling into vibing, surprise sparks vanish and vibing settles cleanly
    expect(state.vibePresence).toBeGreaterThan(0.85);
    expect(state.pose.sparkOpacity).toBeLessThan(0.05);
    expect(state.pose.sleepArc).toBeLessThan(0.05);

    // Per-frame deltas stay smoothly bounded (zero hard jumps / animation cuts)
    expect(maxHeadYDelta).toBeLessThan(1.3);
    expect(maxOpennessDelta).toBeLessThan(0.38);
  });

  it('remains C1-continuous and finite even when toggled rapidly mid-transition', () => {
    const state = createInitialRobotEyesState(false);
    let prevOpen = state.pose.openness;
    let prevRot = state.pose.headRot;

    for (let frame = 0; frame < 180; frame += 1) {
      // Rapidly toggle play/pause every 12 frames (200ms) mid-startle/sleep
      const isPlaying = Math.floor(frame / 12) % 2 === 1;
      const pose = stepRobotEyes(state, 1 / 60, {
        isPlaying,
        bpm: 128,
        audioEnergy: isPlaying ? 0.8 : 0,
      });

      for (const value of Object.values(pose)) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(Math.abs(pose.openness - prevOpen)).toBeLessThan(0.42);
      expect(Math.abs(pose.headRot - prevRot)).toBeLessThan(3.5);

      const d = buildRobotEyePath(
        13.6 + pose.gazeX,
        21.6 + pose.gazeY,
        pose.openness,
        pose.sleepArc,
        pose.happyArch,
        pose.scaleX,
        pose.scaleY
      );
      expect(d.startsWith('M ')).toBe(true);
      expect(d.endsWith('Z')).toBe(true);
      expect(d).not.toContain('NaN');

      prevOpen = pose.openness;
      prevRot = pose.headRot;
    }
  });

  it('reacts interactively to hover gaze, sleeping hover peek, tap squash, and track switches without cuts', () => {
    const state = createInitialRobotEyesState(false);
    for (let i = 0; i < 30; i += 1) {
      stepRobotEyes(state, 1 / 60, { isPlaying: false });
    }
    const sleepingClosedOpenness = state.pose.openness;

    for (let i = 0; i < 20; i += 1) {
      stepRobotEyes(state, 1 / 60, {
        isPlaying: false,
        isHovered: true,
        pointerX: 0.85,
        pointerY: -0.4,
        tapPulse: i < 5 ? 0.9 : 0,
        trackId: 'trk-2',
      });
    }

    expect(state.pose.openness).toBeGreaterThan(sleepingClosedOpenness);
    expect(state.pose.gazeX).toBeGreaterThan(0.5);
    expect(Number.isFinite(state.pose.headRot)).toBe(true);
  });
});
