import React, { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';

export interface TrackDropdownAction {
  id: string;
  label: string;
  icon: string;
  onClick: () => void;
  destructive?: boolean;
}

interface TrackDropdownProps {
  trackId: string;
  actions: TrackDropdownAction[];
  className?: string;
}

export const TrackDropdown: React.FC<TrackDropdownProps> = ({ trackId, actions, className = '' }) => {
  const id = useId();
  const popoverId = `track-dropdown-${trackId}-${id}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { activePopoverId, setActivePopoverId } = useNyrPlay();
  const open = activePopoverId === popoverId;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setActivePopoverId(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open, setActivePopoverId]);

  return (
    <div ref={containerRef} className={`relative inline-block text-left ${className}`}>
      <motion.button
        whileTap={{ scale: 0.88 }}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More music options"
        onClick={() => setActivePopoverId(open ? null : popoverId)}
        className={`p-1.5 rounded-full transition-colors ${
          open
            ? 'bg-dark-primary-container/25 text-dark-primary'
            : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
        }`}
      >
        <span className="material-symbols-outlined text-title-md">more_horiz</span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="absolute right-0 top-full mt-1.5 z-50 w-52 p-1 rounded-xl bg-light-surface dark:bg-dark-surface border border-black/15 dark:border-white/15 shadow-xl flex flex-col gap-0.5"
          >
            {actions.map((act) => (
              <button
                key={act.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  act.onClick();
                  setActivePopoverId(null);
                }}
                className={`w-full px-3 py-2 rounded-lg flex items-center gap-2.5 text-left text-label-md transition-colors ${
                  act.destructive
                    ? 'text-dark-error hover:bg-dark-error-container/20'
                    : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <span className={`material-symbols-outlined text-title-md ${act.destructive ? 'text-dark-error' : 'text-dark-primary'}`}>
                  {act.icon}
                </span>
                <span className="font-label truncate">{act.label}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
