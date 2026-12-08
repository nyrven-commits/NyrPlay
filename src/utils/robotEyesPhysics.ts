export interface RobotEyesInput {
  isPlaying: boolean;
  bpm?: number;
  audioEnergy?: number;
  reducedMotion?: boolean;
  isHovered?: boolean;
  pointerX?: number;
  pointerY?: number;
  tapPulse?: number;
  trackId?: string;
}

export interface RobotEyesPose {
  openness: number;
  sleepArc: number;
  happyArch: number;
  scaleX: number;
  scaleY: number;
  gazeX: number;
  gazeY: number;
  headX: number;
  headY: number;
  headRot: number;
  sparkOpacity: number;
  sparkSpread: number;
  z1Progress: number;
  z2Progress: number;
  zOpacity: number;
  glintOpacity: number;
}

export interface RobotEyesState {
  time: number;
  beatPhase: number;
  sleepBreathPhase: number;
  wasPlaying: boolean;
  lastTrackId?: string;
  trackSwitchTimer: number;
  wakeElapsed: number;
  wakeIntensity: number;
  blinkTimer: number;
  blinkProgress: number;
  sleepPresence: number;
  vibePresence: number;
  smoothedEnergy: number;
  pose: RobotEyesPose;
}

const WAKE_DURATION_SEC = 0.72;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  const factor = 1 - Math.exp(-lambda * Math.max(0, dt));
  return current + (target - current) * factor;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates a smooth bell pulse peaking at 1.0 around `center` with half-width `radius`.
 */
function bellPulse(x: number, center: number, radius: number): number {
  const d = Math.abs(x - center) / Math.max(1e-4, radius);
  if (d >= 1) return 0;
  const c = Math.cos((d * Math.PI) / 2);
  return c * c;
}

export function createInitialRobotEyesState(isPlaying: boolean): RobotEyesState {
  return {
    time: 0,
    beatPhase: 0,
    sleepBreathPhase: 0,
    wasPlaying: isPlaying,
    lastTrackId: undefined,
    trackSwitchTimer: 0,
    wakeElapsed: 10,
    wakeIntensity: 0,
    blinkTimer: 2.4,
    blinkProgress: 0,
    sleepPresence: isPlaying ? 0 : 1,
    vibePresence: isPlaying ? 1 : 0,
    smoothedEnergy: 0,
    pose: isPlaying
      ? {
          openness: 1.0,
          sleepArc: 0,
          happyArch: 0.12,
          scaleX: 1,
          scaleY: 1,
          gazeX: 0,
          gazeY: 0,
          headX: 0,
          headY: 0,
          headRot: 0,
          sparkOpacity: 0,
          sparkSpread: 0,
          z1Progress: 0,
          z2Progress: 0.5,
          zOpacity: 0,
          glintOpacity: 0.85,
        }
      : {
          openness: 0.05,
          sleepArc: 1,
          happyArch: 0,
          scaleX: 1.04,
          scaleY: 0.96,
          gazeX: 0,
          gazeY: 0.4,
          headX: 0,
          headY: 0.4,
          headRot: -2.2,
          sparkOpacity: 0,
          sparkSpread: 0,
          z1Progress: 0,
          z2Progress: 0.5,
          zOpacity: 0.85,
          glintOpacity: 0,
        },
  };
}

/**
 * Advances the continuous robot eyes animation state by `dt` seconds.
 * Every pose channel is exponentially damped so transitions between sleeping,
 * startled wake-up, and music vibing never produce a hard frame cut.
 */
export function stepRobotEyes(
  state: RobotEyesState,
  rawDt: number,
  input: RobotEyesInput
): RobotEyesPose {
  const dt = clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0, 0.05);
  const reduced = Boolean(input.reducedMotion);
  const effectiveBpm = clamp(input.bpm && input.bpm > 0 ? input.bpm : 112, 78, 142);

  state.time += dt;
  state.sleepBreathPhase += dt * (reduced ? 1.1 : 2.15);
  state.beatPhase += (effectiveBpm / 60) * dt * (reduced ? 0.5 : 1.0);

  const rawEnergy = clamp(input.audioEnergy ?? 0, 0, 1);
  state.smoothedEnergy = damp(state.smoothedEnergy, input.isPlaying ? rawEnergy : 0, 10, dt);

  // Detect pause -> play edge cleanly without resetting smoothed pose channels.
  if (input.isPlaying && !state.wasPlaying) {
    state.wakeElapsed = 0;
    state.wakeIntensity = clamp(0.45 + state.sleepPresence * 0.55, 0.45, 1.0);
    state.blinkProgress = 0;
    state.blinkTimer = 2.6;
  }
  state.wasPlaying = input.isPlaying;

  if (input.trackId && state.lastTrackId && input.trackId !== state.lastTrackId) {
    state.trackSwitchTimer = 0.28;
  }
  if (input.trackId) {
    state.lastTrackId = input.trackId;
  }
  if (state.trackSwitchTimer > 0) {
    state.trackSwitchTimer = Math.max(0, state.trackSwitchTimer - dt);
  }

  if (input.isPlaying && state.wakeElapsed < WAKE_DURATION_SEC + 1) {
    state.wakeElapsed += dt;
  } else if (!input.isPlaying && state.wakeElapsed < WAKE_DURATION_SEC + 1) {
    // Allow wake timers to keep ageing cleanly so resuming quickly stays smooth
    state.wakeElapsed += dt;
  }

  const wakeActive = input.isPlaying && state.wakeElapsed < WAKE_DURATION_SEC;
  const wakeT = wakeActive ? state.wakeElapsed / WAKE_DURATION_SEC : 1;

  // Compute presence weights smoothly (0..1)
  const sleepTarget = input.isPlaying ? 0 : 1;
  state.sleepPresence = damp(state.sleepPresence, sleepTarget, input.isPlaying ? 13 : 5.5, dt);

  const vibeHoldOff = wakeActive ? 1 - smoothstep(0.42, 0.92, wakeT) : 0;
  const vibeTarget = input.isPlaying ? 1 - vibeHoldOff * state.wakeIntensity : 0;
  state.vibePresence = damp(state.vibePresence, vibeTarget, input.isPlaying ? 7.5 : 8.5, dt);

  // Periodic natural eye blink during active vibing
  if (input.isPlaying && !wakeActive && !reduced) {
    state.blinkTimer -= dt;
    if (state.blinkTimer <= 0 && state.blinkProgress <= 0) {
      state.blinkProgress = 0.001;
      state.blinkTimer = 2.8 + ((Math.sin(state.time * 1.7) + 1) * 0.7);
    }
  }
  if (state.blinkProgress > 0) {
    state.blinkProgress += dt / 0.16;
    if (state.blinkProgress >= 1) {
      state.blinkProgress = 0;
    }
  }
  const regularBlink = state.blinkProgress > 0 ? Math.sin(state.blinkProgress * Math.PI) : 0;

  // 1. Sleeping target pose (breathing & floating Zs, never frozen)
  const breath = Math.sin(state.sleepBreathPhase);
  const sleepDrift = Math.sin(state.sleepBreathPhase * 0.55 - 0.7);
  const sleepHeadY = (reduced ? 0.45 : 0.7 + breath * 1.05);
  const sleepHeadX = reduced ? 0 : sleepDrift * 0.45;
  const sleepHeadRot = reduced ? -2.0 : -2.5 + sleepDrift * 3.8;
  const sleepScaleX = 1.04 + breath * 0.025;
  const sleepScaleY = 0.95 - breath * 0.025;

  // 2. Wake-up startled reaction ("tiba-tiba terkejut"):
  //    - 0.00..0.38: sudden wide-eyed pop + upward recoil hop + surprise sparks
  //    - 0.42..0.60: quick alert blink before settling into vibing groove
  const wi = wakeActive ? state.wakeIntensity : 0;
  const startlePop = wakeActive ? bellPulse(wakeT, 0.19, 0.24) * wi : 0;
  const wakeHop = wakeActive ? bellPulse(wakeT, 0.15, 0.18) * wi : 0;
  const wakeBlink = wakeActive ? bellPulse(wakeT, 0.55, 0.09) * wi : 0;
  const wakeOpenBoost = wakeActive
    ? smoothstep(0.0, 0.12, wakeT) * (1 - smoothstep(0.48, 0.98, wakeT)) * 0.36 * wi
    : 0;
  const sparkEnv = wakeActive
    ? smoothstep(0.03, 0.14, wakeT) * (1 - smoothstep(0.28, 0.56, wakeT)) * wi
    : 0;
  const sparkSpreadTarget = wakeActive ? smoothstep(0.02, 0.45, wakeT) : 0;

  // 3. Vibing target pose (BPM beat bounce + pendulum tilt + happy squint pulses)
  const beatAngle = state.beatPhase * Math.PI;
  const beatBounce = Math.abs(Math.sin(beatAngle));
  const beatAccent = Math.pow(beatBounce, 1.8);
  const energyBoost = 1 + state.smoothedEnergy * 0.45;

  const vibeHeadY = reduced ? 0 : (-0.5 + beatAccent * 1.95) * energyBoost;
  const vibeHeadX = reduced ? 0 : Math.sin(beatAngle) * 1.45 * energyBoost;
  const vibeHeadRot = reduced ? 0 : Math.sin(beatAngle) * 7.8 * energyBoost;

  // Happy arch rises rhythmically every ~2 beats (alternating open-groove & smiling eyes)
  const grooveCycle = (Math.sin(beatAngle * 0.5 - 0.3) + 1) * 0.5;
  const beatHappyPulse = reduced
    ? 0.2
    : clamp((grooveCycle * 0.62 + beatAccent * 0.28) * (0.65 + state.smoothedEnergy * 0.5), 0, 0.88);
  const vibeGazeX = reduced ? 0 : Math.sin(beatAngle * 0.5 + 0.6) * 1.25;
  const vibeGazeY = reduced ? 0 : -0.35 + Math.cos(beatAngle) * 0.45;

  // Interactive hover curiosity + tap squash + track switch perk
  const hovered = Boolean(input.isHovered);
  const px = clamp(input.pointerX ?? 0, -1, 1);
  const py = clamp(input.pointerY ?? 0, -1, 1);
  const tap = clamp(input.tapPulse ?? 0, 0, 1);
  const switchPerk = state.trackSwitchTimer > 0 ? Math.sin((state.trackSwitchTimer / 0.28) * Math.PI) : 0;

  // Blend targets smoothly across sleepPresence, wake reaction, and vibePresence
  const sW = state.sleepPresence;
  const vW = state.vibePresence;
  const awakeW = 1 - sW;

  // Hovering while sleeping makes one eye / eyelids gently peek open with curiosity!
  const hoverPeek = hovered && !input.isPlaying && !reduced ? 0.28 : 0;
  const targetSleepArc = clamp(sW * (1 - hoverPeek * 1.15), 0, 1);
  const combinedBlink = clamp(Math.max(regularBlink, wakeBlink), 0, 0.95);

  const baseOpenness = lerp(0.05 + hoverPeek, 1.0, awakeW) + wakeOpenBoost + switchPerk * 0.16;
  const targetOpenness = clamp(baseOpenness * (1 - combinedBlink * 0.9) * (1 - tap * 0.2), 0.04, 1.38);

  const targetHappyArch = vW * beatHappyPulse * (1 - clamp(startlePop * 1.4, 0, 1)) * (1 - combinedBlink);

  const targetScaleX =
    sleepScaleX * sW +
    (1 - sW) * (1.0 + startlePop * 0.1 + beatAccent * 0.055 * vW) +
    tap * 0.12;
  const targetScaleY =
    sleepScaleY * sW +
    (1 - sW) * (1.0 + startlePop * 0.14 - beatAccent * 0.04 * vW) -
    tap * 0.1;

  const targetHeadX = sleepHeadX * sW + vibeHeadX * vW + (hovered ? px * 1.1 : 0);
  const targetHeadY =
    sleepHeadY * sW +
    vibeHeadY * vW -
    wakeHop * (reduced ? 1.4 : 3.3) +
    (hovered ? py * 0.75 - 0.35 : 0) +
    tap * 1.15;
  const targetHeadRot =
    sleepHeadRot * sW +
    vibeHeadRot * vW +
    (hovered ? px * 6.5 : 0) +
    (wakeActive ? Math.sin(wakeT * Math.PI * 3) * 4.5 * startlePop : 0);

  const targetGazeX = hovered ? px * 2.15 : vibeGazeX * vW * (1 - startlePop * 0.8);
  const targetGazeY = hovered ? py * 1.35 : 0.35 * sW + vibeGazeY * vW - wakeHop * 0.7;

  const targetGlint = clamp((targetOpenness - 0.35) / 0.65, 0, 1) * (1 - targetHappyArch * 0.68) * (1 - sW);

  const p = state.pose;
  const fastRate = 18;
  const medRate = 13;

  p.sleepArc = damp(p.sleepArc, targetSleepArc, medRate, dt);
  p.openness = damp(p.openness, targetOpenness, fastRate, dt);
  p.happyArch = damp(p.happyArch, targetHappyArch, medRate, dt);
  p.scaleX = damp(p.scaleX, targetScaleX, fastRate, dt);
  p.scaleY = damp(p.scaleY, targetScaleY, fastRate, dt);
  p.headX = damp(p.headX, targetHeadX, medRate, dt);
  p.headY = damp(p.headY, targetHeadY, fastRate, dt);
  p.headRot = damp(p.headRot, targetHeadRot, medRate, dt);
  p.gazeX = damp(p.gazeX, targetGazeX, medRate, dt);
  p.gazeY = damp(p.gazeY, targetGazeY, medRate, dt);
  p.sparkOpacity = damp(p.sparkOpacity, sparkEnv, 22, dt);
  p.sparkSpread = damp(p.sparkSpread, sparkSpreadTarget, 16, dt);
  p.glintOpacity = damp(p.glintOpacity, targetGlint, 16, dt);

  const zCycleRate = reduced ? 0.22 : 0.42;
  p.z1Progress = (state.time * zCycleRate) % 1;
  p.z2Progress = (state.time * zCycleRate + 0.5) % 1;
  p.zOpacity = damp(p.zOpacity, sW, 11, dt);

  return p;
}

/**
 * Generates a single continuous closed 4-segment cubic Bezier SVG path for one robot eye.
 * Morphs seamlessly across closed sleeping crescent, open LED oval, startled wide eye,
 * blink slit, and happy vibing arch with zero discrete path switches or self-intersection.
 */
export function buildRobotEyePath(
  cx: number,
  cy: number,
  openness: number,
  sleepArc: number,
  happyArch: number,
  scaleX: number,
  scaleY: number
): string {
  const sArc = clamp(sleepArc, 0, 1);
  const hArch = clamp(happyArch, 0, 1);
  const open = clamp(openness, 0.04, 1.45);

  const baseW = 3.1 * scaleX;
  const hw = baseW * (1 + sArc * 0.34 + hArch * 0.28);

  // Open eye geometry (vertically elongated capsule)
  const ryOpen = Math.max(0.8, 6.5 * open * scaleY);
  const openSideY = cy;
  const openTopY = cy - ryOpen;
  const openBotY = cy + ryOpen;

  // Sleeping crescent geometry (curved U-shaped closed eyelid, botY strictly > topY)
  const sleepSideY = cy - 0.85;
  const sleepTopY = cy + 0.95;
  const sleepBotY = cy + 3.15;

  // Happy vibing arch geometry (curved ^-shaped cheerful squint, botY strictly > topY)
  const happySideY = cy + 1.95;
  const happyTopY = cy - 3.35 * scaleY;
  const happyBotY = cy - 0.85 * scaleY;

  // Blend awake pose (open <-> happy arch), then blend with sleeping pose
  const awakeSideY = lerp(openSideY, happySideY, hArch);
  const awakeTopY = lerp(openTopY, happyTopY, hArch);
  const awakeBotY = lerp(openBotY, happyBotY, hArch);

  const sideY = lerp(awakeSideY, sleepSideY, sArc);
  const topY = lerp(awakeTopY, sleepTopY, sArc);
  const botY = Math.max(topY + 1.25, lerp(awakeBotY, sleepBotY, sArc));

  const kSide = lerp(0.82, 0.56, Math.max(sArc, hArch * 0.7));
  const kMid = lerp(0.68, 0.54, Math.max(sArc, hArch));

  const lx = cx - hw;
  const rx = cx + hw;

  const topSideHandleY = sideY + (topY - sideY) * kSide;
  const botSideHandleY = sideY + (botY - sideY) * kSide;

  const f = (n: number) => n.toFixed(2);

  return [
    `M ${f(lx)} ${f(sideY)}`,
    `C ${f(lx)} ${f(topSideHandleY)} ${f(cx - hw * kMid)} ${f(topY)} ${f(cx)} ${f(topY)}`,
    `C ${f(cx + hw * kMid)} ${f(topY)} ${f(rx)} ${f(topSideHandleY)} ${f(rx)} ${f(sideY)}`,
    `C ${f(rx)} ${f(botSideHandleY)} ${f(cx + hw * kMid)} ${f(botY)} ${f(cx)} ${f(botY)}`,
    `C ${f(cx - hw * kMid)} ${f(botY)} ${f(lx)} ${f(botSideHandleY)} ${f(lx)} ${f(sideY)}`,
    'Z',
  ].join(' ');
}
