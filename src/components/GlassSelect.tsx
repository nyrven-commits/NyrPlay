import React, { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';

export interface GlassSelectOption {
  value: string;
  label: string;
  icon?: string;
  description?: string;
}

interface GlassSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: (string | GlassSelectOption)[];
  label?: string;
  placeholder?: string;
  className?: string;
  placement?: 'bottom' | 'top';
  accentBorderClass?: string;
}

export const GlassSelect: React.FC<GlassSelectProps> = ({
  value,
  onChange,
  options,
  label,
  placeholder = 'Select option...',
  className = '',
  placement = 'bottom',
  accentBorderClass,
}) => {
  const id = useId();
  const popoverId = `glass-select-${id}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { activePopoverId, setActivePopoverId } = useNyrPlay();
  const open = activePopoverId === popoverId;

  const normalized: GlassSelectOption[] = options.map((opt) =>
    typeof opt === 'string' ? { value: opt, label: opt } : opt
  );

  const selected = normalized.find((opt) => opt.value === value);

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
    <div ref={containerRef} className={`relative flex flex-col gap-1 ${className}`}>
      {label && (
        <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {label}
        </span>
      )}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setActivePopoverId(open ? null : popoverId)}
        className={`w-full px-3.5 py-2.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border flex items-center justify-between gap-2 text-left transition-all ${
          open
            ? accentBorderClass || 'border-dark-primary ring-2 ring-dark-primary/25'
            : 'border-black/10 dark:border-white/15 hover:border-dark-primary/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {selected?.icon && (
            <span className="material-symbols-outlined text-title-md text-dark-primary shrink-0">
              {selected.icon}
            </span>
          )}
          <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
            {selected?.label ?? placeholder}
          </span>
        </div>
        <motion.span
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: 0.18 }}
          className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0"
        >
          expand_more
        </motion.span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            initial={{ opacity: 0, y: placement === 'top' ? 6 : -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: placement === 'top' ? 6 : -6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className={`absolute left-0 right-0 z-50 p-1.5 rounded-xl liquid-glass border border-black/15 dark:border-white/20 shadow-2xl max-h-64 overflow-y-auto flex flex-col gap-1 ${
              placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
            }`}
          >
            {normalized.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setActivePopoverId(null);
                  }}
                  className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-dark-primary-container text-dark-on-primary-container shadow-md'
                      : 'text-light-on-surface dark:text-dark-on-surface hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {opt.icon && (
                      <span
                        className={`material-symbols-outlined text-title-md shrink-0 ${
                          isSelected ? 'text-dark-on-primary-container' : 'text-dark-primary'
                        }`}
                      >
                        {opt.icon}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="font-label text-label-md truncate">{opt.label}</p>
                      {opt.description && (
                        <p
                          className={`font-body text-label-sm truncate ${
                            isSelected
                              ? 'text-dark-on-primary-container/80'
                              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                          }`}
                        >
                          {opt.description}
                        </p>
                      )}
                    </div>
                  </div>
                  {isSelected && (
                    <span className="material-symbols-outlined text-title-md text-dark-on-primary-container shrink-0">
                      check
                    </span>
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
