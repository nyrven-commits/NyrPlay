import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FloatingPlayer } from './components/FloatingPlayer';
import { GlobalSearchPopup } from './components/GlobalSearchPopup';
import { LiquidBackground } from './components/LiquidBackground';
import { OpeningSplash } from './components/OpeningSplash';
import { Overlays } from './components/Overlays';
import { Sidebar } from './components/Sidebar';
import { TooltipLayer } from './components/TooltipLayer';
import { NyrPlayProvider, useNyrPlay } from './context/NyrPlayContext';
import { api, waitForBridge } from './lib/api';
import { isTauri, notifyBackendReady, openMainWindow } from './lib/desktop';
import { ArtistPage } from './pages/ArtistPage';
import { AuthView } from './pages/AuthView';
import { CollectionPage } from './pages/CollectionPage';
import { CommunityPage } from './pages/CommunityPage';
import { HomePage } from './pages/HomePage';
import { LyricsPage } from './pages/LyricsPage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SetupFlow } from './pages/SetupFlow';
import { SettingsPage } from './pages/SettingsPage';
import { UpdateGate } from './pages/UpdateGate';
import type { SetupStatus } from './types/nyrplay';
import logo from './assets/images/nyrplay-logo.png';

type BootPhase = 'checking' | 'offline' | 'setup' | 'update' | 'ready' | 'auth';

const NyrPlayShell: React.FC = () => {
  const { activeView, appearance, sidebarCollapsed, splashVisible, setCommandPaletteOpen, setGlobalSearchQuery } = useNyrPlay();
  const transitionSec = Math.max(0.1, appearance.pageTransitionMs / 1000);
  const reduced = appearance.motionProfile === 'reduced' || !appearance.adaptiveLiquidMotion;

  const isAuth = activeView === 'auth-signin' || activeView === 'auth-register';
  const isLyrics = activeView === 'lyrics';

  // Global search keyboard shortcut (⌘K / Ctrl+K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setGlobalSearchQuery('');
        window.dispatchEvent(new CustomEvent('nyrplay:global-search-open'));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setCommandPaletteOpen, setGlobalSearchQuery]);

  const renderStandardPage = () => {
    switch (activeView) {
      case 'home':
        return <HomePage />;
      case 'search':
        return <SearchPage />;
      case 'collection':
        return <CollectionPage />;
      case 'playlists':
        return <PlaylistsPage />;
      case 'artist':
        return <ArtistPage />;
      case 'settings':
        return <SettingsPage />;
      case 'profile':
        return <ProfilePage />;
      case 'community':
        return <CommunityPage />;
      default:
        return <HomePage />;
    }
  };

  return (
    <div className="relative min-h-screen w-full flex flex-col bg-light-background dark:bg-obsidian-deep text-light-on-surface dark:text-dark-on-surface font-body antialiased selection:bg-dark-primary-container selection:text-dark-on-primary-container overflow-x-clip">
      <OpeningSplash />
      <LiquidBackground />

      {isAuth ? (
        <AuthView />
      ) : isLyrics ? (
        <motion.div
          key="lyrics-stage"
          initial={reduced ? false : { opacity: 0, scale: 0.99 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: transitionSec, ease: [0.16, 1, 0.3, 1] }}
          className="relative z-10 flex-1 flex flex-col"
        >
          <LyricsPage />
        </motion.div>
      ) : (
        <>
          <div className="relative z-10 flex flex-1 min-h-0 pb-32">
            <Sidebar />
            <div
              className={`flex-1 min-w-0 flex flex-col transition-[padding,opacity] duration-500 ease-out ${
                sidebarCollapsed ? 'pl-[6.75rem]' : 'pl-[17.75rem]'
              } ${splashVisible ? 'opacity-0' : 'opacity-100'}`}
            >
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeView}
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={reduced ? undefined : { opacity: 0 }}
                  transition={{ duration: transitionSec, ease: [0.16, 1, 0.3, 1] }}
                  className="flex-1 flex flex-col min-w-0"
                >
                  {renderStandardPage()}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
          <FloatingPlayer />
        </>
      )}

      <GlobalSearchPopup />
      <Overlays />
    </div>
  );
};

const BootScreen: React.FC<{
  phase: 'checking' | 'offline';
  error?: string;
  onRetry: () => void;
}> = ({ phase, error, onRetry }) => (
  <div className="setup-stage relative flex min-h-screen w-full items-center justify-center overflow-hidden px-6 text-white">
    <div className="setup-aurora setup-aurora-one" aria-hidden="true" />
    <div className="setup-aurora setup-aurora-two" aria-hidden="true" />
    <div className="setup-grid" aria-hidden="true" />
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className="relative z-10 w-full max-w-[360px] rounded-3xl border border-white/10 bg-white/[0.035] p-7 text-center backdrop-blur-2xl"
    >
      <div className="setup-logo-frame mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-[20px] border border-white/15">
        <img src={logo} alt="NyrPlay" className="h-[50px] w-[50px]" />
      </div>
      <h1 className="mt-5 text-[22px] font-semibold tracking-[-0.03em]">NyrPlay</h1>
      {phase === 'checking' ? (
        <>
          <p className="mt-2 text-[12.5px] leading-relaxed text-white/45">
            Starting the local music bridge and your library…
          </p>
          <div className="mt-6 flex items-center justify-center gap-2.5">
            <span className="setup-spinner" />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-violet-200/70">
              Connecting
            </span>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-[12.5px] leading-relaxed text-white/45">
            The local music bridge did not answer. NyrPlay keeps your library on this machine,
            so the service needs to be running.
          </p>
          {error && (
            <p className="mt-4 rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-left text-[11px] leading-relaxed text-amber-100/80">
              {error}
            </p>
          )}
          <button type="button" onClick={onRetry} className="setup-submit mt-6 h-10 w-full rounded-xl text-[12.5px] font-semibold">
            Retry connection
          </button>
          <p className="mt-3 font-mono text-[10px] text-white/25">Bridge target · 127.0.0.1:8797</p>
        </>
      )}
    </motion.div>
  </div>
);

export default function App() {
  const [phase, setPhase] = useState<BootPhase>('checking');
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [bootError, setBootError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setPhase('checking');
    setBootError('');
    const params = new URLSearchParams(window.location.search);
    const forcedSetup = params.get('setup') === '1';
    const isMain = params.get('main') === '1';

    const boot = async () => {
      await waitForBridge(40, 500);
      const nextStatus = await api.setupStatus();
      if (cancelled) return;
      setStatus(nextStatus);
      notifyBackendReady().catch(() => {});

      let savedFresh = false;
      try {
        savedFresh = window.sessionStorage.getItem('nyrplay:fresh-launch') === '1';
      } catch {
        savedFresh = false;
      }
      const fresh = params.get('fresh') === '1' || savedFresh;
      const isAuthWindow = params.get('auth') === '1';

      if (isAuthWindow) {
        setPhase('auth');
        return;
      }

      if (!nextStatus.authenticated || forcedSetup) {
        setPhase('setup');
        return;
      }
      if (!isMain && isTauri()) {
        const opened = await openMainWindow(!nextStatus.installed);
        if (opened) return;
      }
      if (fresh) {
        try {
          window.sessionStorage.removeItem('nyrplay:fresh-launch');
        } catch {
          // ignore restricted session storage
        }
        setPhase('ready');
        return;
      }
      setPhase(nextStatus.installed ? 'update' : 'ready');
    };

    boot().catch((error) => {
      if (cancelled) return;
      setBootError(
        error instanceof Error
          ? error.message
          : 'The local music bridge is not responding.'
      );
      setPhase('offline');
    });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const handleSetupComplete = useCallback((nextStatus: SetupStatus) => {
    try {
      window.sessionStorage.setItem('nyrplay:fresh-launch', '1');
    } catch {
      // session storage can be unavailable in restricted webviews
    }
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // history replacement is cosmetic; do not block setup completion
    }
    setStatus(nextStatus);
    setPhase('ready');
  }, []);

  const handleContinue = useCallback(() => {
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // history replacement is cosmetic; do not block update gate dismissal
    }
    setPhase('ready');
  }, []);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return (
    <div className="min-h-screen w-full bg-obsidian-deep text-white">
      {phase === 'checking' || phase === 'offline' ? (
        <BootScreen phase={phase} error={bootError} onRetry={retry} />
      ) : phase === 'setup' ? (
        <SetupFlow
          mode={status?.hasAccount ? 'login' : 'first-run'}
          hasAccount={Boolean(status?.hasAccount)}
          onComplete={handleSetupComplete}
        />
      ) : phase === 'update' ? (
        <UpdateGate
          installedVersion={status?.appVersion || '0.1.0'}
          onContinue={handleContinue}
        />
      ) : phase === 'auth' ? (
        <NyrPlayProvider>
          <AuthView />
        </NyrPlayProvider>
      ) : (
        <NyrPlayProvider>
          <NyrPlayShell />
        </NyrPlayProvider>
      )}
      <TooltipLayer />
    </div>
  );
}
