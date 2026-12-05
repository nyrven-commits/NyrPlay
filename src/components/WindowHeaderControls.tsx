import React from 'react';
import { useNyrPlay } from '../context/NyrPlayContext';

export const WindowHeaderControls: React.FC<{ showNotifications?: boolean }> = ({
  showNotifications = true,
}) => {
  const {
    notifications,
    notificationsOpen,
    setNotificationsOpen,
    minimizeWindow,
    toggleWindowMaximized,
    requestCloseWindow,
    setActiveModal,
    playback,
  } = useNyrPlay();

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="flex items-center gap-gutter-sm shrink-0">
      <button
        type="button"
        title="Sleep Timer & Schedule"
        onClick={() => setActiveModal({ type: 'sleep-timer' })}
        className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors duration-instant-feedback ${
          playback.sleepTimerTarget
            ? 'bg-dark-primary-container/25 text-dark-primary border border-dark-primary/40'
            : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50'
        }`}
      >
        <span className="material-symbols-outlined text-title-lg">bedtime</span>
        {playback.sleepTimerTarget && (
          <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-success" />
        )}
      </button>

      {showNotifications && (
        <button
          type="button"
          data-notifications-trigger="true"
          aria-label="Notifications"
          onClick={() => setNotificationsOpen(!notificationsOpen)}
          className="relative w-9 h-9 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50 transition-colors duration-instant-feedback"
        >
          <span className="material-symbols-outlined text-title-lg">notifications</span>
          {unreadCount > 0 && (
            <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-dark-error" />
          )}
        </button>
      )}

      <div
        className="flex items-center gap-1 pl-gutter-sm border-l border-black/10 dark:border-dark-outline-variant/30"
        aria-label="Window controls"
      >
        <button
          type="button"
          aria-label="Minimize to Mini Player"
          title="Minimize to Mini Player"
          onClick={minimizeWindow}
          className="w-8 h-8 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-dark-surface-container-high"
        >
          <span className="material-symbols-outlined text-title-md">remove</span>
        </button>
        <button
          type="button"
          aria-label="Maximize"
          title="Toggle Fullscreen"
          onClick={toggleWindowMaximized}
          className="w-8 h-8 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/5 dark:hover:bg-dark-surface-container-high"
        >
          <span className="material-symbols-outlined text-label-lg">crop_square</span>
        </button>
        <button
          type="button"
          aria-label="Close"
          title="Close App"
          onClick={requestCloseWindow}
          className="w-8 h-8 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-dark-error-container hover:text-dark-on-error-container transition-colors"
        >
          <span className="material-symbols-outlined text-title-md">close</span>
        </button>
      </div>
    </div>
  );
};
