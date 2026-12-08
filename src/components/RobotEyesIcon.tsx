import React, { useEffect, useRef } from 'react';
import { audioEngine } from '../audio/synthAudioEngine';
import {
  buildRobotEyePath,
  createInitialRobotEyesState,
  stepRobotEyes,
} from '../utils/robotEyesPhysics';

export interface RobotEyesIconProps {
  isPlaying: boolean;
  bpm?: number;
  size?: number;
  trackId?: string;
  reducedMotion?: boolean;
  readAudioEnergy?: boolean;
  className?: string;
}

export const RobotEyesIcon: React.FC<RobotEyesIconProps> = ({
  isPlaying,
  bpm,
  size = 36,
  trackId,
  reducedMotion = false,
  readAudioEnergy = true,
  className = '',
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const headGroupRef = useRef<SVGGElement | null>(null);
  const leftEyeRef = useRef<SVGPathElement | null>(null);
  const rightEyeRef = useRef<SVGPathElement | null>(null);
  const leftGlintRef = useRef<SVGEllipseElement | null>(null);
  const rightGlintRef = useRef<SVGEllipseElement | null>(null);
  const sparkGroupRef = useRef<SVGGElement | null>(null);
  const sparkLeftRef = useRef<SVGLineElement | null>(null);
  const sparkCenterRef = useRef<SVGLineElement | null>(null);
  const sparkRightRef = useRef<SVGLineElement | null>(null);
  const z1Ref = useRef<SVGPathElement | null>(null);
  const z2Ref = useRef<SVGPathElement | null>(null);

  const pointerStateRef = useRef({
    isHovered: false,
    pointerX: 0,
    pointerY: 0,
    tapPulse: 0,
  });

  const inputRef = useRef({
    isPlaying,
    bpm,
    trackId,
    reducedMotion,
    readAudioEnergy,
  });
  inputRef.current = { isPlaying, bpm, trackId, reducedMotion, readAudioEnergy };

  const stateRef = useRef(createInitialRobotEyesState(isPlaying));

  useEffect(() => {
    const svg = svgRef.current;
    const hostButton = svg?.closest('button') ?? svg;
    if (!hostButton) return;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = hostButton.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      pointerStateRef.current.isHovered = true;
      pointerStateRef.current.pointerX = Math.max(-1, Math.min(1, nx));
      pointerStateRef.current.pointerY = Math.max(-1, Math.min(1, ny));
    };

    const handlePointerEnter = (e: PointerEvent) => {
      pointerStateRef.current.isHovered = true;
      handlePointerMove(e);
    };

    const handlePointerLeave = () => {
      pointerStateRef.current.isHovered = false;
      pointerStateRef.current.pointerX = 0;
      pointerStateRef.current.pointerY = 0;
    };

    const handlePointerDown = () => {
      pointerStateRef.current.tapPulse = 1;
    };

    hostButton.addEventListener('pointerenter', handlePointerEnter as EventListener);
    hostButton.addEventListener('pointermove', handlePointerMove as EventListener);
    hostButton.addEventListener('pointerleave', handlePointerLeave);
    hostButton.addEventListener('pointerdown', handlePointerDown);

    return () => {
      hostButton.removeEventListener('pointerenter', handlePointerEnter as EventListener);
      hostButton.removeEventListener('pointermove', handlePointerMove as EventListener);
      hostButton.removeEventListener('pointerleave', handlePointerLeave);
      hostButton.removeEventListener('pointerdown', handlePointerDown);
    };
  }, []);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const applyPoseToDom = () => {
      const p = stateRef.current.pose;

      if (headGroupRef.current) {
        headGroupRef.current.setAttribute(
          'transform',
          `translate(${p.headX.toFixed(2)} ${p.headY.toFixed(2)}) rotate(${p.headRot.toFixed(2)} 20 21)`
        );
      }

      const eyeCxL = 14.3 + p.gazeX;
      const eyeCxR = 25.7 + p.gazeX;
      const eyeCy = 21.4 + p.gazeY;

      if (leftEyeRef.current) {
        leftEyeRef.current.setAttribute(
          'd',
          buildRobotEyePath(eyeCxL, eyeCy, p.openness, p.sleepArc, p.happyArch, p.scaleX, p.scaleY)
        );
      }
      if (rightEyeRef.current) {
        rightEyeRef.current.setAttribute(
          'd',
          buildRobotEyePath(eyeCxR, eyeCy, p.openness, p.sleepArc, p.happyArch, p.scaleX, p.scaleY)
        );
      }

      const glintOp = (p.glintOpacity * 0.68).toFixed(3);
      if (leftGlintRef.current) {
        leftGlintRef.current.setAttribute('cx', (eyeCxL - 0.85 + p.gazeX * 0.3).toFixed(2));
        leftGlintRef.current.setAttribute('cy', (eyeCy - 2.6 + p.gazeY * 0.3).toFixed(2));
        leftGlintRef.current.setAttribute('opacity', glintOp);
      }
      if (rightGlintRef.current) {
        rightGlintRef.current.setAttribute('cx', (eyeCxR - 0.85 + p.gazeX * 0.3).toFixed(2));
        rightGlintRef.current.setAttribute('cy', (eyeCy - 2.6 + p.gazeY * 0.3).toFixed(2));
        rightGlintRef.current.setAttribute('opacity', glintOp);
      }

      if (sparkGroupRef.current) {
        sparkGroupRef.current.setAttribute('opacity', p.sparkOpacity.toFixed(3));
      }
      const spread = p.sparkSpread;
      const sLen = 2.4 + spread * 1.25;
      if (sparkCenterRef.current) {
        const y2 = 6.2 - spread * 2.2;
        sparkCenterRef.current.setAttribute('y1', (y2 + sLen).toFixed(2));
        sparkCenterRef.current.setAttribute('y2', y2.toFixed(2));
      }
      if (sparkLeftRef.current) {
        const dx = 1.5 + spread * 1.7;
        const dy = 1.6 + spread * 1.9;
        sparkLeftRef.current.setAttribute('x1', (11.5 - dx * 0.35).toFixed(2));
        sparkLeftRef.current.setAttribute('y1', (8.8 - dy * 0.35).toFixed(2));
        sparkLeftRef.current.setAttribute('x2', (11.5 - dx).toFixed(2));
        sparkLeftRef.current.setAttribute('y2', (8.8 - dy).toFixed(2));
      }
      if (sparkRightRef.current) {
        const dx = 1.5 + spread * 1.7;
        const dy = 1.6 + spread * 1.9;
        sparkRightRef.current.setAttribute('x1', (28.5 + dx * 0.35).toFixed(2));
        sparkRightRef.current.setAttribute('y1', (8.8 - dy * 0.35).toFixed(2));
        sparkRightRef.current.setAttribute('x2', (28.5 + dx).toFixed(2));
        sparkRightRef.current.setAttribute('y2', (8.8 - dy).toFixed(2));
      }

      const applyZ = (el: SVGPathElement | null, prog: number, baseX: number, baseY: number, baseScale: number) => {
        if (!el) return;
        const env = Math.sin(prog * Math.PI);
        const opacity = p.zOpacity * env * 0.92;
        const tx = baseX + prog * 3.8 + Math.sin(prog * Math.PI * 2) * 0.7;
        const ty = baseY - prog * 6.8;
        const sc = baseScale * (0.72 + prog * 0.42);
        el.setAttribute('opacity', opacity.toFixed(3));
        el.setAttribute('transform', `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${sc.toFixed(2)})`);
      };
      applyZ(z1Ref.current, p.z1Progress, 29.2, 13.5, 0.88);
      applyZ(z2Ref.current, p.z2Progress, 26.8, 15.2, 0.7);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const cfg = inputRef.current;
      const ptr = pointerStateRef.current;
      ptr.tapPulse = Math.max(0, ptr.tapPulse - dt * 5.2);
      const energy = cfg.isPlaying && cfg.readAudioEnergy ? audioEngine.getAudioEnergy() : 0;

      stepRobotEyes(stateRef.current, dt, {
        isPlaying: cfg.isPlaying,
        bpm: cfg.bpm,
        audioEnergy: energy,
        reducedMotion: cfg.reducedMotion,
        isHovered: ptr.isHovered,
        pointerX: ptr.pointerX,
        pointerY: ptr.pointerY,
        tapPulse: ptr.tapPulse,
        trackId: cfg.trackId,
      });

      applyPoseToDom();
      rafId = window.requestAnimationFrame(tick);
    };

    applyPoseToDom();
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <svg
      ref={svgRef}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none select-none overflow-visible ${className}`}
    >
      <path
        ref={z1Ref}
        d="M -2 -2 H 2 L -2 2 H 2"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0"
      />
      <path
        ref={z2Ref}
        d="M -1.8 -1.8 H 1.8 L -1.8 1.8 H 1.8"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0"
      />

      <g ref={headGroupRef}>
        <g ref={sparkGroupRef} opacity="0">
          <line
            ref={sparkLeftRef}
            x1="11.5"
            y1="8.8"
            x2="9.5"
            y2="6.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <line
            ref={sparkCenterRef}
            x1="20"
            y1="8.6"
            x2="20"
            y2="5.6"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <line
            ref={sparkRightRef}
            x1="28.5"
            y1="8.8"
            x2="30.5"
            y2="6.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </g>

        <path ref={leftEyeRef} fill="currentColor" />
        <path ref={rightEyeRef} fill="currentColor" />

        <ellipse ref={leftGlintRef} cx="13.45" cy="18.8" rx="0.82" ry="1.35" fill="#ffffff" opacity="0" />
        <ellipse ref={rightGlintRef} cx="24.85" cy="18.8" rx="0.82" ry="1.35" fill="#ffffff" opacity="0" />
      </g>
    </svg>
  );
};
