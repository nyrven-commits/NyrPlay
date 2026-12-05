import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { api, ApiError } from '../lib/api';
import { openExternal } from '../lib/desktop';
import type { UpdateCheck } from '../types/nyrplay';
import logo from '../assets/images/nyrplay-logo.png';

interface UpdateGateProps {
  installedVersion: string;
  onContinue: () => void;
}

const relativeCheck = (timestamp: number) => {
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - timestamp));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
};

export const UpdateGate: React.FC<UpdateGateProps> = ({ installedVersion, onContinue }) => {
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);

  const runCheck = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api.updateCheck(installedVersion);
      setCheck(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Update check failed.');
    } finally {
      setBusy(false);
    }
  }, [installedVersion]);

  useEffect(() => {
    runCheck();
  }, [runCheck]);

  const platformUrl = (() => {
    if (!check?.platforms) return check?.releaseUrl || '';
    const platform = navigator.platform.toLowerCase();
    const key = platform.includes('mac')
      ? navigator.userAgent.includes('ARM')
        ? 'darwin-aarch64'
        : 'darwin-x86_64'
      : 'windows-x86_64';
    const entry = check.platforms[key] as { url?: string } | string | undefined;
    if (typeof entry === 'string') return entry;
    return entry?.url || check.releaseUrl || '';
  })();

  const install = async () => {
    if (!platformUrl) return;
    setOpening(true);
    await openExternal(platformUrl);
    window.setTimeout(() => setOpening(false), 900);
  };

  return (
    <div className="update-stage relative flex min-h-screen w-full flex-col overflow-hidden text-white">
      <div className="update-beam" aria-hidden="true" />
      <div className="update-glow" aria-hidden="true" />

      <header className="relative z-10 flex items-center justify-between px-10 pt-8">
        <div className="flex items-center gap-3">
          <img src={logo} alt="NyrPlay" className="h-9 w-9" />
          <div>
            <p className="text-[13px] font-semibold tracking-tight">NyrPlay</p>
            <p className="text-[10.5px] text-white/40">Music intelligence for your desktop</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onContinue}
          className="rounded-full border border-white/10 bg-white/[0.05] px-4 py-2 text-[11.5px] text-white/60 transition hover:bg-white/10 hover:text-white"
        >
          Skip to library
        </button>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-10 py-8">
        <div className="grid w-full max-w-[1080px] grid-cols-1 items-center gap-10 lg:grid-cols-[1.02fr_1fr]">
          <motion.section
            initial={{ opacity: 0, x: -18 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[10px] uppercase tracking-[0.24em] text-violet-200/70">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Installation healthy
            </div>
            <h1 className="mt-5 text-[44px] font-semibold leading-[1.05] tracking-[-0.04em]">
              Your library is
              <br />
              ready to <span className="text-violet-300">play.</span>
            </h1>
            <p className="mt-4 max-w-[460px] text-[13.5px] leading-relaxed text-white/45">
              NyrPlay checks for a new build every launch. Your indexed tracks, accounts and the
              local library stays untouched during updates.
            </p>

            <div className="mt-7 grid max-w-[460px] grid-cols-3 gap-2.5">
              {[
                ['ytmusicapi', 'Metadata'],
                ['yt-dlp', 'Audio'],
                ['SQLite WAL', 'Library'],
              ].map(([name, label]) => (
                <div key={name} className="rounded-xl border border-white/10 bg-white/[0.035] px-3.5 py-3">
                  <p className="text-[11.5px] font-medium text-white/75">{name}</p>
                  <p className="mt-0.5 text-[10px] uppercase tracking-[0.14em] text-white/30">{label}</p>
                </div>
              ))}
            </div>

            <div className="mt-8 flex items-center gap-3">
              <button
                type="button"
                onClick={onContinue}
                disabled={busy || (check?.updateAvailable && check?.mandatory)}
                className="update-continue flex h-11 items-center gap-2 rounded-xl px-6 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                Continue to NyrPlay
                <span className="material-symbols-outlined text-[17px]">arrow_forward</span>
              </button>
              <button
                type="button"
                onClick={runCheck}
                disabled={busy}
                className="flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-[12px] text-white/60 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
              >
                <span className={`material-symbols-outlined text-[16px] ${busy ? 'animate-spin' : ''}`}>
                  sync
                </span>
                Check again
              </button>
            </div>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="update-card relative overflow-hidden rounded-2xl border border-white/10 p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-white/35">
                  Update station
                </p>
                <h2 className="mt-2 text-[22px] font-semibold tracking-tight">
                  {busy
                    ? 'Checking for a new build…'
                    : check?.updateAvailable
                      ? `Version ${check.latest} is ready`
                      : 'You are up to date'}
                </h2>
              </div>
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-2xl border ${
                  check?.updateAvailable
                    ? 'border-violet-400/30 bg-violet-500/15 text-violet-200'
                    : 'border-emerald-400/20 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                <span className="material-symbols-outlined text-[21px]">
                  {busy ? 'progress_activity' : check?.updateAvailable ? 'system_update' : 'verified'}
                </span>
              </div>
            </div>

            <div className="mt-6 space-y-2.5">
              <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-black/20 px-3.5 py-3 text-[11.5px]">
                <span className="text-white/35">Installed build</span>
                <span className="font-mono text-white/75">{check?.current || installedVersion}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-black/20 px-3.5 py-3 text-[11.5px]">
                <span className="text-white/35">Latest build</span>
                <span className="font-mono text-white/75">{busy ? '—' : check?.latest || installedVersion}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-black/20 px-3.5 py-3 text-[11.5px]">
                <span className="text-white/35">Channel</span>
                <span className="text-white/70">{check?.source?.startsWith('local') ? 'Bundled manifest' : 'Stable'}</span>
              </div>
            </div>

            {check?.notes && check.notes.length > 0 && (
              <div className="mt-5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/30">
                  What changed
                </p>
                <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-white/50">
                  {check.notes.slice(0, 5).map((note) => (
                    <li key={note} className="flex gap-2">
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-violet-300/70" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {check?.updateAvailable && (
              <button
                type="button"
                onClick={install}
                disabled={!platformUrl || opening}
                className="mt-6 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-violet-500 text-[12.5px] font-semibold text-white transition hover:bg-violet-400 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                {opening ? 'Opening download…' : 'Get the update'}
              </button>
            )}

            <div className="mt-4 flex items-center justify-between text-[10px] text-white/25">
              <span>{busy ? 'Contacting update manifest' : check ? `Checked ${relativeCheck(check.checkedAt)}` : 'Offline'}</span>
              <span className="font-mono">{check?.source || 'bundled'}</span>
            </div>

            {error && (
              <p className="mt-4 rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/80">
                {error} You can still open your library.
              </p>
            )}
          </motion.section>
        </div>
      </main>

      <footer className="relative z-10 flex items-center justify-between px-10 pb-7 text-[10px] text-white/25">
        <span>NyrPlay · local-first desktop music</span>
        <span>Full-screen landscape shell · setup complete</span>
      </footer>
    </div>
  );
};
