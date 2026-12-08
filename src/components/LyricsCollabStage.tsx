import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';

export type LyricsTransitionPhase = 'entering' | 'open' | 'exiting';

export type CollabElementId =
  | 'topbar-left'
  | 'topbar-right'
  | 'artwork'
  | 'track-meta'
  | 'player-deck'
  | 'lyrics-panel'
  | 'lyrics-divider'
  | 'lyrics-body';

type CursorId = 'a' | 'b';

interface CursorPose {
  visible: boolean;
  x: number;
  y: number;
  pressing: boolean;
  pulseKey: number;
}

interface CollabStageContextValue {
  visibleMap: Record<CollabElementId, boolean>;
  activeTargets: { a: CollabElementId | null; b: CollabElementId | null };
  backdropVisible: boolean;
  auroraVisible: boolean;
  phase: LyricsTransitionPhase;
  reduced: boolean;
  accentA: string;
  accentB: string;
}

const COLLAB_SPEED = 0.85;
const TIME_SCALE = 1 / COLLAB_SPEED;

const ALL_ELEMENTS: CollabElementId[] = [
  'topbar-left',
  'topbar-right',
  'artwork',
  'track-meta',
  'player-deck',
  'lyrics-panel',
  'lyrics-divider',
  'lyrics-body',
];

function createVisibilityMap(value: boolean): Record<CollabElementId, boolean> {
  return {
    'topbar-left': value,
    'topbar-right': value,
    artwork: value,
    'track-meta': value,
    'player-deck': value,
    'lyrics-panel': value,
    'lyrics-divider': value,
    'lyrics-body': value,
  };
}

const FALLBACK_COORDS: Record<CollabElementId, [number, number]> = {
  'topbar-left': [0.18, 0.08],
  'topbar-right': [0.76, 0.08],
  artwork: [0.27, 0.38],
  'track-meta': [0.27, 0.62],
  'player-deck': [0.27, 0.78],
  'lyrics-panel': [0.68, 0.45],
  'lyrics-divider': [0.68, 0.24],
  'lyrics-body': [0.68, 0.54],
};

const CollabStageContext = createContext<CollabStageContextValue>({
  visibleMap: createVisibilityMap(true),
  activeTargets: { a: null, b: null },
  backdropVisible: true,
  auroraVisible: true,
  phase: 'open',
  reduced: false,
  accentA: 'var(--nyr-accent)',
  accentB: 'var(--nyr-accent-glow)',
});

export function useLyricsCollabStage() {
  const { backdropVisible, auroraVisible, phase, reduced } = useContext(CollabStageContext);
  return { backdropVisible, auroraVisible, phase, reduced };
}

interface CollabSlotProps {
  id: CollabElementId;
  variant?: 'card' | 'bar' | 'text' | 'divider';
  className?: string;
  children: React.ReactNode;
}

export const CollabSlot: React.FC<CollabSlotProps> = ({
  id,
  variant = 'card',
  className = '',
  children,
}) => {
  const { visibleMap, activeTargets, phase, reduced, accentA, accentB } = useContext(CollabStageContext);
  const visible = visibleMap[id];
  const isSelectedByA = activeTargets.a === id;
  const isSelectedByB = activeTargets.b === id;
  const isSelected = !reduced && (isSelectedByA || isSelectedByB);
  const selectionColor = isSelectedByA ? accentA : accentB;

  const hiddenY = phase === 'exiting' ? (variant === 'text' ? -6 : -10) : variant === 'text' ? 8 : 14;
  const targetAnimate =
    variant === 'text' || variant === 'divider'
      ? { opacity: visible ? 1 : 0, y: visible ? 0 : hiddenY }
      : { opacity: visible ? 1 : 0, scale: visible ? 1 : 0.94, y: visible ? 0 : hiddenY };

  const duration = (variant === 'text' ? 0.22 : 0.27) * TIME_SCALE;

  return (
    <motion.div
      data-collab-id={id}
      initial={false}
      animate={reduced ? { opacity: visible ? 1 : 0 } : targetAnimate}
      transition={{ duration: reduced ? 0.14 : duration, ease: [0.22, 1, 0.36, 1] }}
      className={`relative ${className}`}
    >
      {children}

      {variant === 'divider' && (
        <motion.div
          aria-hidden="true"
          initial={false}
          animate={{
            scaleX: visible ? 1 : 0,
            opacity: visible ? 1 : 0,
          }}
          transition={{ duration: reduced ? 0.14 : 0.28 * TIME_SCALE, ease: [0.22, 1, 0.36, 1] }}
          className="absolute bottom-0 left-0 right-0 h-px pointer-events-none"
          style={{
            transformOrigin: phase === 'exiting' ? 'right center' : 'left center',
            background: isSelected
              ? `linear-gradient(90deg, ${selectionColor}, rgba(255,255,255,0.22))`
              : 'rgba(255, 255, 255, 0.1)',
          }}
        />
      )}

      <AnimatePresence>
        {isSelected && (
          <motion.div
            key={`collab-box-${id}`}
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.99 }}
            transition={{ duration: 0.14 * TIME_SCALE }}
            className="pointer-events-none absolute -inset-1 rounded-xl border"
            style={{
              borderColor: `color-mix(in srgb, ${selectionColor} 78%, transparent)`,
              boxShadow: `0 0 0 1px color-mix(in srgb, ${selectionColor} 20%, transparent), 0 0 18px color-mix(in srgb, ${selectionColor} 22%, transparent)`,
            }}
          >
            <span
              className="absolute -top-[3px] -left-[3px] w-1.5 h-1.5 rounded-[1px] bg-white border"
              style={{ borderColor: selectionColor }}
            />
            <span
              className="absolute -top-[3px] -right-[3px] w-1.5 h-1.5 rounded-[1px] bg-white border"
              style={{ borderColor: selectionColor }}
            />
            <span
              className="absolute -bottom-[3px] -left-[3px] w-1.5 h-1.5 rounded-[1px] bg-white border"
              style={{ borderColor: selectionColor }}
            />
            <span
              className="absolute -bottom-[3px] -right-[3px] w-1.5 h-1.5 rounded-[1px] bg-white border"
              style={{ borderColor: selectionColor }}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

const CollabPointerCursor: React.FC<{ pose: CursorPose; color: string }> = ({ pose, color }) => (
  <motion.div
    aria-hidden="true"
    initial={false}
    animate={{
      x: pose.x,
      y: pose.y,
      opacity: pose.visible ? 1 : 0,
      scale: pose.visible ? (pose.pressing ? 0.86 : 1) : 0.72,
    }}
    transition={{
      x: { type: 'spring', stiffness: 185, damping: 25, mass: 0.92 },
      y: { type: 'spring', stiffness: 185, damping: 25, mass: 0.92 },
      opacity: { duration: 0.18 * TIME_SCALE },
      scale: { duration: 0.14 * TIME_SCALE, ease: [0.22, 1, 0.36, 1] },
    }}
    className="pointer-events-none fixed top-0 left-0 z-[60]"
    style={{ willChange: 'transform, opacity' }}
  >
    <div className="relative">
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{
          filter: `drop-shadow(0 4px 12px color-mix(in srgb, ${color} 55%, rgba(0,0,0,0.45)))`,
        }}
      >
        <path
          d="M4.2 3.1L19.6 10.6C20.4 11 20.3 12.1 19.4 12.4L13.1 14.3L10.3 20.1C9.9 20.9 8.7 20.8 8.4 19.9L3.1 4.3C2.8 3.4 3.4 2.7 4.2 3.1Z"
          fill={color}
          stroke="#FFFFFF"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
      </svg>

      <AnimatePresence mode="popLayout">
        {pose.pulseKey > 0 && (
          <motion.span
            key={pose.pulseKey}
            initial={{ opacity: 0.8, scale: 0.35 }}
            animate={{ opacity: 0, scale: 2.3 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.38 * TIME_SCALE, ease: [0.16, 1, 0.3, 1] }}
            className="absolute -top-2 -left-2 w-6 h-6 rounded-full border-2 pointer-events-none"
            style={{ borderColor: color }}
          />
        )}
      </AnimatePresence>
    </div>
  </motion.div>
);

interface LyricsCollabStageProps {
  phase: LyricsTransitionPhase;
  reduced: boolean;
  onEnterComplete: () => void;
  onExitComplete: () => void;
  children: React.ReactNode;
}

export const LyricsCollabStage: React.FC<LyricsCollabStageProps> = ({
  phase,
  reduced,
  onEnterComplete,
  onExitComplete,
  children,
}) => {
  const { audio } = useNyrPlay();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const onEnterCompleteRef = useRef(onEnterComplete);
  const onExitCompleteRef = useRef(onExitComplete);

  useEffect(() => {
    onEnterCompleteRef.current = onEnterComplete;
  }, [onEnterComplete]);

  useEffect(() => {
    onExitCompleteRef.current = onExitComplete;
  }, [onExitComplete]);

  const accentA = audio.karaokeMode ? '#10B981' : 'var(--nyr-accent)';
  const accentB = audio.karaokeMode ? '#22D3EE' : 'var(--nyr-accent-glow)';

  const [visibleMap, setVisibleMap] = useState<Record<CollabElementId, boolean>>(() =>
    createVisibilityMap(phase === 'open' || reduced)
  );
  const [backdropVisible, setBackdropVisible] = useState<boolean>(() => phase === 'open' || reduced);
  const [auroraVisible, setAuroraVisible] = useState<boolean>(() => phase === 'open' || reduced);
  const [stageFocus, setStageFocus] = useState<'backdrop' | 'aurora' | null>(null);
  const [activeTargets, setActiveTargets] = useState<{
    a: CollabElementId | null;
    b: CollabElementId | null;
  }>({ a: null, b: null });

  const [cursorA, setCursorA] = useState<CursorPose>({
    visible: false,
    x: 40,
    y: 40,
    pressing: false,
    pulseKey: 0,
  });
  const [cursorB, setCursorB] = useState<CursorPose>({
    visible: false,
    x: 960,
    y: 40,
    pressing: false,
    pulseKey: 0,
  });

  // Lock background document scrolling while the full-screen lyrics overlay is mounted.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    const timers: number[] = [];
    let rafId = 0;

    const schedule = (ms: number, fn: () => void) => {
      const delay = reduced ? ms : Math.round(ms * TIME_SCALE);
      const id = window.setTimeout(fn, delay);
      timers.push(id);
    };

    const measurePoint = (id: CollabElementId, anchorX = 0.5, anchorY = 0.5) => {
      const root = stageRef.current;
      const el = root?.querySelector<HTMLElement>(`[data-collab-id="${id}"]`);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 2 && rect.height > 2) {
          return {
            x: Math.round(rect.left + rect.width * anchorX),
            y: Math.round(rect.top + rect.height * anchorY),
          };
        }
      }
      const [fx, fy] = FALLBACK_COORDS[id];
      return {
        x: Math.round(window.innerWidth * fx),
        y: Math.round(window.innerHeight * fy),
      };
    };

    const setCursorPose = (
      which: CursorId,
      updater: (prev: CursorPose) => CursorPose
    ) => {
      if (which === 'a') setCursorA(updater);
      else setCursorB(updater);
    };

    const triggerStep = (
      which: CursorId,
      targetId: CollabElementId,
      anchorX: number,
      anchorY: number,
      makeVisible: boolean,
      startMs: number,
      actionDelayMs = 105
    ) => {
      schedule(startMs, () => {
        const pt = measurePoint(targetId, anchorX, anchorY);
        setActiveTargets((prev) => ({ ...prev, [which]: targetId }));
        setCursorPose(which, (prev) => ({
          ...prev,
          visible: true,
          x: pt.x,
          y: pt.y,
          pressing: false,
        }));
      });

      schedule(startMs + actionDelayMs, () => {
        setVisibleMap((prev) => ({ ...prev, [targetId]: makeVisible }));
        setCursorPose(which, (prev) => ({
          ...prev,
          pressing: true,
          pulseKey: prev.pulseKey + 1,
        }));
      });

      schedule(startMs + actionDelayMs + 70, () => {
        setCursorPose(which, (prev) => ({ ...prev, pressing: false }));
      });
    };

    if (phase === 'open') {
      setBackdropVisible(true);
      setAuroraVisible(true);
      setStageFocus(null);
      setVisibleMap(createVisibilityMap(true));
      setActiveTargets({ a: null, b: null });
      setCursorA((prev) => ({ ...prev, visible: false, pressing: false }));
      setCursorB((prev) => ({ ...prev, visible: false, pressing: false }));
      return undefined;
    }

    if (reduced) {
      if (phase === 'entering') {
        setBackdropVisible(true);
        setAuroraVisible(true);
        setStageFocus(null);
        setVisibleMap(createVisibilityMap(true));
        setActiveTargets({ a: null, b: null });
        schedule(180, () => onEnterCompleteRef.current());
      } else {
        setVisibleMap(createVisibilityMap(false));
        setAuroraVisible(false);
        setBackdropVisible(false);
        setStageFocus(null);
        setActiveTargets({ a: null, b: null });
        schedule(180, () => onExitCompleteRef.current());
      }
      return () => {
        timers.forEach((id) => window.clearTimeout(id));
      };
    }

    if (phase === 'entering') {
      // Phase 0: Start completely transparent so underlying app stays visible without black cut
      setBackdropVisible(false);
      setAuroraVisible(false);
      setStageFocus(null);
      setVisibleMap(createVisibilityMap(false));
      setActiveTargets({ a: null, b: null });

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setCursorA({ visible: true, x: Math.round(vw * 0.08), y: Math.round(vh * 0.12), pressing: false, pulseKey: 0 });
      setCursorB({ visible: true, x: Math.round(vw * 0.90), y: Math.round(vh * 0.14), pressing: false, pulseKey: 0 });

      rafId = window.requestAnimationFrame(() => {
        // Step 1: Cursors arrive and frame & paint the solid #212121 canvas backdrop
        schedule(40, () => {
          setStageFocus('backdrop');
          setCursorA((prev) => ({ ...prev, visible: true, x: Math.round(vw * 0.18), y: Math.round(vh * 0.2), pressing: false }));
          setCursorB((prev) => ({ ...prev, visible: true, x: Math.round(vw * 0.82), y: Math.round(vh * 0.8), pressing: false }));
        });
        schedule(140, () => {
          setBackdropVisible(true);
          setCursorA((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
          setCursorB((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
        });
        schedule(220, () => {
          setCursorA((prev) => ({ ...prev, pressing: false }));
          setCursorB((prev) => ({ ...prev, pressing: false }));
        });

        // Step 2: Cursors descend to horizon and summon the aurora wave layer
        schedule(380, () => {
          setStageFocus('aurora');
          setCursorA((prev) => ({ ...prev, x: Math.round(vw * 0.24), y: Math.round(vh * 0.78), pressing: false }));
          setCursorB((prev) => ({ ...prev, x: Math.round(vw * 0.76), y: Math.round(vh * 0.78), pressing: false }));
        });
        schedule(470, () => {
          setAuroraVisible(true);
          setCursorA((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
          setCursorB((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
        });
        schedule(550, () => {
          setStageFocus(null);
          setCursorA((prev) => ({ ...prev, pressing: false }));
          setCursorB((prev) => ({ ...prev, pressing: false }));
        });

        // Step 3: Cursors assemble every UI element cleanly one by one
        // Cursor A builds the navigation header left + Now Playing deck
        triggerStep('a', 'topbar-left', 0.35, 0.55, true, 620, 105);
        triggerStep('a', 'artwork', 0.52, 0.48, true, 810, 110);
        triggerStep('a', 'track-meta', 0.42, 0.52, true, 1010, 105);
        triggerStep('a', 'player-deck', 0.5, 0.48, true, 1210, 110);

        schedule(1430, () => {
          setActiveTargets((prev) => ({ ...prev, a: null }));
          setCursorA((prev) => ({
            ...prev,
            x: Math.round(vw * 0.14),
            y: Math.round(vh * 0.96),
            visible: false,
            pressing: false,
          }));
        });

        // Cursor B builds the right controls + lyrics card, sweeps the divider, and populates lines
        triggerStep('b', 'topbar-right', 0.45, 0.55, true, 690, 105);
        triggerStep('b', 'lyrics-panel', 0.48, 0.25, true, 890, 110);
        triggerStep('b', 'lyrics-divider', 0.16, 0.92, true, 1090, 95);
        schedule(1210, () => {
          const endPt = measurePoint('lyrics-divider', 0.86, 0.92);
          setCursorB((prev) => ({ ...prev, x: endPt.x, y: endPt.y }));
        });
        triggerStep('b', 'lyrics-body', 0.46, 0.38, true, 1310, 105);

        schedule(1510, () => {
          setActiveTargets((prev) => ({ ...prev, b: null }));
          setCursorB((prev) => ({
            ...prev,
            x: Math.round(vw * 0.92),
            y: Math.round(vh * 0.72),
            visible: false,
            pressing: false,
          }));
        });

        schedule(1660, () => {
          setBackdropVisible(true);
          setAuroraVisible(true);
          setStageFocus(null);
          setVisibleMap(createVisibilityMap(true));
          setActiveTargets({ a: null, b: null });
          setCursorA((prev) => ({ ...prev, visible: false }));
          setCursorB((prev) => ({ ...prev, visible: false }));
          onEnterCompleteRef.current();
        });
      });
    } else if (phase === 'exiting') {
      // Exact reverse: first dismantle elements, then withdraw aurora, then dissolve #212121 backdrop
      setBackdropVisible(true);
      setAuroraVisible(true);
      setStageFocus(null);
      setVisibleMap(createVisibilityMap(true));
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const deckExitStart = measurePoint('player-deck', 0.6, 0.55);
      const bodyExitStart = measurePoint('lyrics-body', 0.55, 0.45);

      setCursorA({
        visible: true,
        x: Math.max(40, deckExitStart.x - 90),
        y: Math.min(vh - 30, deckExitStart.y + 80),
        pressing: false,
        pulseKey: 0,
      });
      setCursorB({
        visible: true,
        x: Math.min(vw - 40, bodyExitStart.x + 80),
        y: Math.min(vh - 30, bodyExitStart.y + 80),
        pressing: false,
        pulseKey: 0,
      });

      rafId = window.requestAnimationFrame(() => {
        // Step 1 (reverse): Clear lyrics lines, divider, lyrics card, and right controls
        triggerStep('b', 'lyrics-body', 0.48, 0.36, false, 40, 90);
        triggerStep('b', 'lyrics-divider', 0.84, 0.92, false, 200, 90);
        schedule(305, () => {
          const leftPt = measurePoint('lyrics-divider', 0.15, 0.92);
          setCursorB((prev) => ({ ...prev, x: leftPt.x, y: leftPt.y }));
        });
        triggerStep('b', 'lyrics-panel', 0.5, 0.3, false, 385, 90);
        triggerStep('b', 'topbar-right', 0.52, 0.5, false, 550, 90);

        // Simultaneously clear deck, track meta, artwork, and left topbar
        triggerStep('a', 'player-deck', 0.5, 0.5, false, 95, 90);
        triggerStep('a', 'track-meta', 0.42, 0.5, false, 260, 90);
        triggerStep('a', 'artwork', 0.5, 0.46, false, 430, 90);
        triggerStep('a', 'topbar-left', 0.36, 0.5, false, 595, 90);

        schedule(705, () => {
          setActiveTargets({ a: null, b: null });
        });

        // Step 2 (reverse): Cursors withdraw the aurora horizon
        schedule(740, () => {
          setStageFocus('aurora');
          setCursorA((prev) => ({ ...prev, visible: true, x: Math.round(vw * 0.26), y: Math.round(vh * 0.78), pressing: false }));
          setCursorB((prev) => ({ ...prev, visible: true, x: Math.round(vw * 0.74), y: Math.round(vh * 0.78), pressing: false }));
        });
        schedule(825, () => {
          setAuroraVisible(false);
          setCursorA((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
          setCursorB((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
        });
        schedule(900, () => {
          setCursorA((prev) => ({ ...prev, pressing: false }));
          setCursorB((prev) => ({ ...prev, pressing: false }));
        });

        // Step 3 (reverse): Cursors dismiss the solid #212121 canvas backdrop smoothly
        schedule(1010, () => {
          setStageFocus('backdrop');
          setCursorA((prev) => ({ ...prev, x: Math.round(vw * 0.2), y: Math.round(vh * 0.22), pressing: false }));
          setCursorB((prev) => ({ ...prev, x: Math.round(vw * 0.8), y: Math.round(vh * 0.78), pressing: false }));
        });
        schedule(1095, () => {
          setBackdropVisible(false);
          setCursorA((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
          setCursorB((prev) => ({ ...prev, pressing: true, pulseKey: prev.pulseKey + 1 }));
        });

        schedule(1280, () => {
          setStageFocus(null);
          setCursorA((prev) => ({
            ...prev,
            x: Math.round(vw * 0.04),
            y: 16,
            visible: false,
            pressing: false,
          }));
          setCursorB((prev) => ({
            ...prev,
            x: Math.round(vw * 0.96),
            y: 16,
            visible: false,
            pressing: false,
          }));
        });

        schedule(1460, () => {
          setVisibleMap(createVisibilityMap(false));
          setAuroraVisible(false);
          setBackdropVisible(false);
          setStageFocus(null);
          setActiveTargets({ a: null, b: null });
          setCursorA((prev) => ({ ...prev, visible: false }));
          setCursorB((prev) => ({ ...prev, visible: false }));
          onExitCompleteRef.current();
        });
      });
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [phase, reduced]);

  // Keep variable referenced so ALL_ELEMENTS stays tied to state shape checks if inspected
  void ALL_ELEMENTS;

  const isTransitioning = phase !== 'open';

  return (
    <CollabStageContext.Provider
      value={{
        visibleMap,
        activeTargets,
        backdropVisible,
        auroraVisible,
        phase,
        reduced,
        accentA,
        accentB,
      }}
    >
      <div
        ref={stageRef}
        data-lyrics-scroll-container="true"
        className={`fixed inset-0 z-50 overflow-y-auto overflow-x-clip flex flex-col ${
          phase === 'exiting' ? 'pointer-events-none select-none' : ''
        }`}
      >
        <motion.div
          aria-hidden="true"
          initial={false}
          animate={{
            opacity: backdropVisible ? 1 : 0,
            scale: backdropVisible ? 1 : 0.97,
          }}
          transition={{
            duration: reduced ? 0.16 : 0.32 * TIME_SCALE,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="pointer-events-none fixed inset-0 z-0 bg-[#212121] origin-center"
        >
          {/* Subtle collaborative dot-grid visible while cursors compose/dismantle the stage */}
          <div
            className="absolute inset-0 transition-opacity duration-300"
            style={{
              opacity: isTransitioning && !reduced && backdropVisible ? 0.35 : 0,
              backgroundImage:
                'radial-gradient(rgba(255, 255, 255, 0.12) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          />

          {/* Stage selection frame while cursors place/remove the backdrop or aurora */}
          <AnimatePresence>
            {stageFocus && !reduced && (
              <motion.div
                key={`stage-focus-${stageFocus}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 0.75 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="absolute inset-6 rounded-2xl border"
                style={{
                  borderColor: `color-mix(in srgb, ${stageFocus === 'backdrop' ? accentA : accentB} 55%, transparent)`,
                }}
              />
            )}
          </AnimatePresence>
        </motion.div>

        <div className="relative z-10 flex-1 flex flex-col">{children}</div>

        {!reduced && (
          <>
            <CollabPointerCursor pose={cursorA} color={accentA} />
            <CollabPointerCursor pose={cursorB} color={accentB} />
          </>
        )}
      </div>
    </CollabStageContext.Provider>
  );
};
