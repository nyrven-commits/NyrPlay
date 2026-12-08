import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FloatingPlayer } from './components/FloatingPlayer';
import { GlobalSearchPopup } from './components/GlobalSearchPopup';
import { LiquidBackground } from './components/LiquidBackground';
import { LyricsCollabStage, type LyricsTransitionPhase } from './components/LyricsCollabStage';
import { OpeningSplash } from './components/OpeningSplash';
import { Overlays } from './components/Overlays';
import { Sidebar } from './components/Sidebar';
import { TooltipLayer } from './components/TooltipLayer';
import { NyrPlayProvider, useNyrPlay, type InitialAuthContext } from './context/NyrPlayContext';
import { api, waitForBridge } from './lib/api';
import { restoreUnifiedSession } from './lib/authLifecycle';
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
import type { AppView } from './types/nyrplay';
import logo from './assets/images/nyrplay-logo.png';

type BootPhase = 'checking' | 'offline' | 'setup' | 'update' | 'ready' | 'auth';

const NyrPlayShell: React.FC = () => {
  const { activeView, appearance, sidebarCollapsed, splashVisible, setCommandPaletteOpen, setGlobalSearchQuery } = useNyrPlay();
  const transitionSec = Math.max(0.1, appearance.pageTransitionMs / 1000);
  const reduced = appearance.motionProfile === 'reduced' || !appearance.adaptiveLiquidMotion;

  const isAuth = activeView === 'auth-signin' || activeView === 'auth-signin-otp' || activeView === 'auth-register';
  const isLyrics = activeView === 'lyrics';

  // Preserve the active standard view and scroll position while Lyrics opens/closes on top.
  const [standardView, setStandardView] = useState<AppView>(() =>
    isAuth || isLyrics ? 'home' : activeView
  );
  const [lyricsMounted, setLyricsMounted] = useState<boolean>(isLyrics);
  const [lyricsPhase, setLyricsPhase] = useState<LyricsTransitionPhase>(
    isLyrics ? 'entering' : 'open'
  );

  useEffect(() => {
    if (!isAuth && !isLyrics) {
      setStandardView(activeView);
    }
  }, [activeView, isAuth, isLyrics]);

  useEffect(() => {
    if (isAuth) {
      setLyricsMounted(false);
      return;
    }
    if (isLyrics) {
      setLyricsMounted(true);
      setLyricsPhase('entering');
    } else if (lyricsMounted) {
      setLyricsPhase('exiting');
    }
  }, [isAuth, isLyrics, lyricsMounted]);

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

  const renderStandardPage = (view: AppView) => {
    switch (view) {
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
                  key={standardView}
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={
                    reduced
                      ? undefined
                      : {
                          opacity: 0,
                          transition: { duration: Math.min(0.14, transitionSec * 0.55), ease: [0.4, 0, 1, 1] },
                        }
                  }
                  transition={{ duration: Math.max(0.16, transitionSec), ease: [0.22, 1, 0.36, 1] }}
                  className="flex-1 flex flex-col min-w-0"
                >
                  {renderStandardPage(standardView)}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          <FloatingPlayer />

          {lyricsMounted && (
            <LyricsCollabStage
              phase={lyricsPhase}
              reduced={reduced}
              onEnterComplete={() =>
                setLyricsPhase((prev) => (prev === 'entering' ? 'open' : prev))
              }
              onExitComplete={() => setLyricsMounted(false)}
            >
              <LyricsPage />
            </LyricsCollabStage>
          )}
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
            <span
              className="font-mono text-[10.5px] uppercase tracking-[0.2em]"
              style={{ color: 'var(--nyr-accent-soft, rgba(221, 214, 254, 0.8))' }}
            >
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
  const [appVersion, setAppVersion] = useState('0.1.0');
  const [initialAuth, setInitialAuth] = useState<InitialAuthContext | null>(null);
  const [setupNotice, setSetupNotice] = useState('');
  const [setupDefaultEmail, setSetupDefaultEmail] = useState('');
  const [bootError, setBootError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setPhase('checking');
    setBootError('');
    setSetupNotice('');
    setSetupDefaultEmail('');
    const params = new URLSearchParams(window.location.search);
    const forcedSetup = params.get('setup') === '1';
    const isMain = params.get('main') === '1';

    const boot = async () => {
      const health = await waitForBridge(40, 500);
      if (cancelled) return;
      setAppVersion(health.version || '0.1.0');
      notifyBackendReady().catch(() => {});

      const isAuthWindow = params.get('auth') === '1';
      if (isAuthWindow) {
        const restored = await restoreUnifiedSession();
        if (cancelled) return;
        if (restored.status === 'authenticated' || restored.status === 'offline') {
          setInitialAuth({
            mode: restored.status === 'authenticated' ? 'online' : 'offline',
            profile: restored.profile,
            hasUnlinkedLegacyAccount:
              restored.status === 'authenticated' ? restored.hasUnlinkedLegacyAccount : false,
          });
        }
        setPhase('auth');
        return;
      }

      const restored = await restoreUnifiedSession();
      if (cancelled) return;

      if (
        forcedSetup ||
        restored.status === 'unauthenticated' ||
        restored.status === 'revoked' ||
        restored.status === 'profile_missing'
      ) {
        if (restored.status === 'revoked') {
          setSetupNotice(restored.message);
        } else if (restored.status === 'profile_missing') {
          setSetupNotice('Verify your email once to initialize your local NyrPlay profile.');
          setSetupDefaultEmail(restored.email);
        }
        setPhase('setup');
        return;
      }

      const authState: InitialAuthContext = {
        mode: restored.status === 'authenticated' ? 'online' : 'offline',
        profile: restored.profile,
        hasUnlinkedLegacyAccount:
          restored.status === 'authenticated' ? restored.hasUnlinkedLegacyAccount : false,
      };
      setInitialAuth(authState);

      if (!isMain && isTauri()) {
        const opened = await openMainWindow(false);
        if (opened) return;
      }

      let savedFresh = false;
      try {
        savedFresh = window.sessionStorage.getItem('nyrplay:fresh-launch') === '1';
      } catch {
        savedFresh = false;
      }
      const fresh = params.get('fresh') === '1' || savedFresh;
      if (fresh) {
        try {
          window.sessionStorage.removeItem('nyrplay:fresh-launch');
        } catch {
          // ignore restricted session storage
        }
        setPhase('ready');
        return;
      }
      if (authState.mode === 'online') {
        try {
          const update = await api.updateCheck(health.version || '0.1.0');
          if (!cancelled && update?.updateAvailable) {
            setPhase('update');
            return;
          }
        } catch {
          // Do not block a saved login session if optional update check fails.
        }
      }
      if (!cancelled) {
        setPhase('ready');
      }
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

  const cleanLaunchUrl = useCallback(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      params.delete('fresh');
      const search = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${search ? `?${search}` : ''}`
      );
    } catch {
      // history replacement is cosmetic; do not block setup completion
    }
  }, []);

  const handleSetupComplete = useCallback((nextAuth: InitialAuthContext) => {
    try {
      window.sessionStorage.setItem('nyrplay:fresh-launch', '1');
    } catch {
      // session storage can be unavailable in restricted webviews
    }
    cleanLaunchUrl();
    setInitialAuth(nextAuth);
    setPhase('ready');
  }, [cleanLaunchUrl]);

  const handleContinue = useCallback(() => {
    cleanLaunchUrl();
    setPhase('ready');
  }, [cleanLaunchUrl]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return (
    <div className="min-h-screen w-full bg-obsidian-deep text-white">
      {phase === 'checking' || phase === 'offline' ? (
        <BootScreen phase={phase} error={bootError} onRetry={retry} />
      ) : phase === 'setup' ? (
        <SetupFlow
          defaultEmail={setupDefaultEmail}
          initialNotice={setupNotice}
          onComplete={handleSetupComplete}
        />
      ) : phase === 'update' ? (
        <UpdateGate
          installedVersion={appVersion}
          onContinue={handleContinue}
        />
      ) : phase === 'auth' ? (
        <NyrPlayProvider initialAuth={initialAuth}>
          <AuthView />
        </NyrPlayProvider>
      ) : (
        <NyrPlayProvider initialAuth={initialAuth}>
          <NyrPlayShell />
        </NyrPlayProvider>
      )}
      <TooltipLayer />
    </div>
  );
}
