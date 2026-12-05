import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useNyrPlay } from '../context/NyrPlayContext';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatDateLabel(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTimeLabel(hours24: number, minutes: number): string {
  return `${String(hours24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export const DatePicker: React.FC<{
  value: Date;
  onChange: (date: Date) => void;
  label?: string;
}> = ({ value, onChange, label }) => {
  const id = useId();
  const popoverId = `date-picker-${id}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { activePopoverId, setActivePopoverId } = useNyrPlay();
  const open = activePopoverId === popoverId;
  const [viewMonth, setViewMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));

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

  const days = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (Date | null)[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
    return cells;
  }, [viewMonth]);

  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  return (
    <div ref={containerRef} className="relative flex flex-col gap-1">
      {label && <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</span>}
      <button
        type="button"
        onClick={() => setActivePopoverId(open ? null : popoverId)}
        className={`w-full px-3.5 py-2.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border flex items-center justify-between gap-2 text-left transition-colors ${
          open ? 'border-dark-primary ring-2 ring-dark-primary/25' : 'border-black/10 dark:border-white/15 hover:border-dark-primary/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="material-symbols-outlined text-title-md text-dark-primary">calendar_month</span>
          <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface truncate">
            {formatDateLabel(value)}
          </span>
        </div>
        <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {open ? 'expand_less' : 'expand_more'}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16 }}
            className="absolute top-full left-0 mt-2 z-50 w-72 p-gutter-md rounded-xl liquid-glass border border-white/20 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
                className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-dark-on-surface"
              >
                <span className="material-symbols-outlined text-title-md">chevron_left</span>
              </button>
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                {MONTHS[viewMonth.getMonth()]} {viewMonth.getFullYear()}
              </span>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))}
                className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-dark-on-surface"
              >
                <span className="material-symbols-outlined text-title-md">chevron_right</span>
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 pt-2.5 text-center">
              {WEEKDAYS.map((w) => (
                <span key={w} className="font-mono text-mono-sm text-dark-outline py-1">
                  {w}
                </span>
              ))}
              {days.map((day, idx) => {
                if (!day) return <span key={`e-${idx}`} />;
                const selected = isSameDay(day, value);
                const today = isSameDay(day, new Date());
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    onClick={() => {
                      const next = new Date(value);
                      next.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
                      onChange(next);
                      setActivePopoverId(null);
                    }}
                    className={`h-8 rounded-md font-mono text-mono-sm tabular-nums transition-colors ${
                      selected
                        ? 'bg-dark-primary-container text-dark-on-primary-container shadow-md font-semibold'
                        : today
                          ? 'border border-dark-primary/50 text-dark-primary hover:bg-dark-primary-container/25'
                          : 'text-light-on-surface dark:text-dark-on-surface hover:bg-white/10'
                    }`}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 mt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  const next = new Date(value);
                  next.setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
                  onChange(next);
                  setViewMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                  setActivePopoverId(null);
                }}
                className="font-label text-label-sm text-dark-primary hover:underline"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setActivePopoverId(null)}
                className="font-label text-label-sm text-dark-on-surface-variant hover:text-dark-on-surface"
              >
                Done
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const TimePicker: React.FC<{
  hours: number;
  minutes: number;
  onChange: (hours: number, minutes: number) => void;
  label?: string;
}> = ({ hours, minutes, onChange, label }) => {
  const id = useId();
  const popoverId = `time-picker-${id}`;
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

  const hoursList = Array.from({ length: 24 }, (_, i) => i);
  const minsList = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

  return (
    <div ref={containerRef} className="relative flex flex-col gap-1">
      {label && <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</span>}
      <button
        type="button"
        onClick={() => setActivePopoverId(open ? null : popoverId)}
        className={`w-full px-3.5 py-2.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border flex items-center justify-between gap-2 text-left transition-colors ${
          open ? 'border-dark-primary ring-2 ring-dark-primary/25' : 'border-black/10 dark:border-white/15 hover:border-dark-primary/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="material-symbols-outlined text-title-md text-dark-primary">schedule</span>
          <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
            {formatTimeLabel(hours, minutes)}
          </span>
        </div>
        <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {open ? 'expand_less' : 'expand_more'}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16 }}
            className="absolute top-full left-0 mt-2 z-50 w-64 p-gutter-md rounded-xl liquid-glass border border-white/20 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <span className="font-title text-label-lg text-dark-on-surface">Select Time (24h)</span>
              <span className="font-mono text-mono-sm text-dark-primary tabular-nums">
                {formatTimeLabel(hours, minutes)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2.5">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-mono-sm text-dark-outline text-center">HOUR</span>
                <div className="max-h-40 overflow-y-auto flex flex-col gap-1 pr-1">
                  {hoursList.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => onChange(h, minutes)}
                      className={`py-1 rounded font-mono text-mono-sm tabular-nums transition-colors ${
                        h === hours
                          ? 'bg-dark-primary-container text-dark-on-primary-container font-semibold'
                          : 'text-dark-on-surface hover:bg-white/10'
                      }`}
                    >
                      {String(h).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <span className="font-mono text-mono-sm text-dark-outline text-center">MIN</span>
                <div className="max-h-40 overflow-y-auto flex flex-col gap-1 pr-1">
                  {minsList.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onChange(hours, m)}
                      className={`py-1 rounded font-mono text-mono-sm tabular-nums transition-colors ${
                        m === minutes
                          ? 'bg-dark-primary-container text-dark-on-primary-container font-semibold'
                          : 'text-dark-on-surface hover:bg-white/10'
                      }`}
                    >
                      {String(m).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 mt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  onChange(now.getHours(), now.getMinutes());
                }}
                className="font-label text-label-sm text-dark-primary hover:underline"
              >
                Now
              </button>
              <button
                type="button"
                onClick={() => setActivePopoverId(null)}
                className="px-3 py-1 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-sm"
              >
                Apply
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const DateTimePicker: React.FC<{
  value: Date;
  onChange: (date: Date) => void;
  label?: string;
}> = ({ value, onChange, label }) => {
  return (
    <div className="flex flex-col gap-2">
      {label && <span className="font-label text-label-md text-dark-on-surface-variant">{label}</span>}
      <div className="grid grid-cols-2 gap-gutter-sm">
        <DatePicker value={value} onChange={onChange} />
        <TimePicker
          hours={value.getHours()}
          minutes={value.getMinutes()}
          onChange={(h, m) => {
            const next = new Date(value);
            next.setHours(h, m, 0, 0);
            onChange(next);
          }}
        />
      </div>
    </div>
  );
};
