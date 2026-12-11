import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { InitialAuthContext } from '../context/NyrPlayContext';
import { closeDesktopWindow, finishDesktopSetup, minimizeDesktopWindow } from '../lib/desktop';
import { sendFirebasePasswordReset } from '../lib/firebaseAuth';
import { inspectDisplayName, inspectPassword } from '../lib/badwords';
import { isOtpConfigured, sendOtpCode } from '../lib/otp';
import {
  loginWithFirebaseAndOtp,
  registerWithFirebaseAndOtp,
  retryProfileSync,
  type PendingProfileSync,
} from '../lib/authLifecycle';
import logo from '../assets/images/nyrplay-logo.png';
import nyrvenLogo from '../assets/images/nyrven-logo.png';

interface SetupFlowProps {
  mode?: 'first-run' | 'login';
  defaultEmail?: string;
  initialNotice?: string;
  onComplete: (auth: InitialAuthContext) => void;
}

type Tab = 'signin' | 'register';

const emptyDigits = (): string[] => ['', '', '', '', '', ''];

const passwordStrength = (password: string) => {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^\w\s]/.test(password)) score += 1;
  return Math.min(4, score);
};

const strengthLabel = ['Too short', 'Weak', 'Fair', 'Good', 'Excellent'];

const StepBadge: React.FC<{ index: number; label: string; active: boolean; done: boolean }> = ({
  index,
  label,
  active,
  done,
}) => (
  <div className="flex items-center gap-1.5">
    <span
      className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-semibold transition-colors ${
        done
          ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-300'
          : active
            ? 'border-violet-400/70 bg-violet-500/20 text-white'
            : 'border-white/15 bg-white/[0.03] text-white/40'
      }`}
    >
      {done ? <span className="material-symbols-outlined text-[13px]">check</span> : index}
    </span>
    <span className={`text-[10.5px] font-medium ${active || done ? 'text-white/80' : 'text-white/35'}`}>
      {label}
    </span>
  </div>
);

export const SetupFlow: React.FC<SetupFlowProps> = ({
  mode = 'login',
  defaultEmail = '',
  initialNotice = '',
  onComplete,
}) => {
  const [tab, setTab] = useState<Tab>(defaultEmail || mode === 'login' ? 'signin' : 'register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState(initialNotice);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpDigits, setOtpDigits] = useState<string[]>(emptyDigits);
  const [otpBusy, setOtpBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [pendingSync, setPendingSync] = useState<PendingProfileSync | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  const isRegister = tab === 'register';
  const otpCode = otpDigits.join('');
  const resendLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));

  useEffect(() => {
    if (otpSent) return;
    const timer = window.setTimeout(() => emailRef.current?.focus(), 420);
    return () => window.clearTimeout(timer);
  }, [tab, otpSent]);

  useEffect(() => {
    if (!otpSent) return;
    const timer = window.setTimeout(() => otpRefs.current[0]?.focus(), 90);
    return () => window.clearTimeout(timer);
  }, [otpSent]);

  useEffect(() => {
    if (!otpSent || resendAt <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [otpSent, resendAt]);

  const switchTab = (next: Tab) => {
    setTab(next);
    setError('');
    setNotice('');
    setOtpSent(false);
    setOtpDigits(emptyDigits());
    setPendingSync(null);
  };

  const resetOtp = () => {
    setOtpSent(false);
    setOtpDigits(emptyDigits());
    setPendingSync(null);
    setError('');
    setNotice('');
  };

  const validateCredentials = () => {
    setError('');
    setNotice('');
    if (isRegister && name.trim().length < 2) {
      setError('Tell us what to call you.');
      return false;
    }
    if (isRegister) {
      const nameViolation = inspectDisplayName(name);
      if (nameViolation) {
        setError(nameViolation.message);
        return false;
      }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      return false;
    }
    if (!isRegister && !password) {
      setError('Enter your password.');
      return false;
    }
    if (isRegister && password.length < 8) {
      setError('Use at least 8 characters for your password.');
      return false;
    }
    if (isRegister) {
      const passwordViolation = inspectPassword(password);
      if (passwordViolation) {
        setError(passwordViolation.message);
        return false;
      }
    }
    if (isRegister && password !== confirm) {
      setError('The passwords do not match.');
      return false;
    }
    if (isRegister && !agree) {
      setError('Please accept the terms to continue.');
      return false;
    }
    return true;
  };

  const requestCode = async () => {
    if (otpBusy || busy) return;
    if (!isOtpConfigured()) {
      setError('Email verification is not configured. Set VITE_NYRPLAY_OTP_URL in .env.');
      return;
    }
    if (!validateCredentials()) return;
    setOtpBusy(true);
    try {
      const purpose = isRegister ? 'register' : 'login';
      await sendOtpCode(email.trim(), purpose);
      setOtpDigits(emptyDigits());
      setOtpSent(true);
      setPendingSync(null);
      setResendAt(Date.now() + 45_000);
      setNow(Date.now());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the verification code.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    if (resetBusy || busy || otpBusy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter your email address first, then request a password reset.');
      return;
    }
    setResetBusy(true);
    setError('');
    try {
      await sendFirebasePasswordReset(email.trim());
      setNotice('If a Firebase account exists for that email, reset instructions were sent.');
    } finally {
      setResetBusy(false);
    }
  };

  const finalizeUnifiedLogin = async (authResult: Extract<Awaited<ReturnType<typeof loginWithFirebaseAndOtp>>, { status: 'authenticated' }>) => {
    await finishDesktopSetup();
    setPassword('');
    setConfirm('');
    setPendingSync(null);
    onComplete({
      mode: 'online',
      profile: authResult.profile,
      hasUnlinkedLegacyAccount: authResult.hasUnlinkedLegacyAccount,
    });
  };

  const handleRetrySync = async () => {
    if (!pendingSync || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await retryProfileSync(pendingSync);
      if (result.status === 'authenticated') {
        await finalizeUnifiedLogin(result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Profile sync retry failed.');
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || otpBusy) return;

    if (pendingSync) {
      await handleRetrySync();
      return;
    }

    if (!otpSent) {
      await requestCode();
      return;
    }

    setError('');
    setNotice('');
    if (!/^\d{6}$/.test(otpCode)) {
      setError('Enter all 6 digits of the verification code.');
      return;
    }

    setBusy(true);
    try {
      const result = isRegister
        ? await registerWithFirebaseAndOtp({
            name: name.trim(),
            email: email.trim(),
            password,
            otpCode,
          })
        : await loginWithFirebaseAndOtp({
            email: email.trim(),
            password,
            otpCode,
          });

      if (result.status === 'sync_retry_required') {
        setPendingSync(result.pendingSync);
        setError(result.message);
        return;
      }

      await finalizeUnifiedLogin(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not complete authentication. Check that the local music bridge is running.'
      );
    } finally {
      setBusy(false);
    }
  };

  const setDigit = (index: number, value: string) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    setOtpDigits((previous) => {
      const next = [...previous];
      next[index] = digit;
      return next;
    });
    setError('');
    if (digit && index < 5) {
      window.setTimeout(() => otpRefs.current[index + 1]?.focus(), 0);
    }
  };

  const handleOtpKeys = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowRight' && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const digits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!digits) return;
    event.preventDefault();
    const next = Array.from({ length: 6 }, (_, index) => digits[index] || '');
    setOtpDigits(next);
    setError('');
    otpRefs.current[Math.min(digits.length, 5)]?.focus();
  };

  const strength = passwordStrength(password);

  return (
    <div className="setup-stage relative flex h-screen w-full flex-col overflow-hidden text-white">
      <div className="setup-aurora setup-aurora-one" aria-hidden="true" />
      <div className="setup-aurora setup-aurora-two" aria-hidden="true" />
      <div className="setup-grid" aria-hidden="true" />

      <header
        data-tauri-drag-region
        className="relative z-20 flex shrink-0 items-center justify-between px-4 py-2 select-none"
      >
        <div data-tauri-drag-region className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05]">
            <img src={logo} alt="NyrPlay" className="h-5 w-5" />
          </div>
          <div className="flex flex-col leading-none">
            <span data-tauri-drag-region className="text-[12.5px] font-semibold tracking-wide text-white/85">
              NyrPlay
            </span>
            <span className="mt-0.5 text-[8px] font-semibold uppercase tracking-[0.22em] text-white/35">
              by Nyrven
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Minimize"
            onClick={() => minimizeDesktopWindow()}
            className="flex h-7 w-8 items-center justify-center rounded-md text-white/55 transition hover:bg-white/10 hover:text-white"
          >
            <span className="material-symbols-outlined text-[16px]">remove</span>
          </button>
          <button
            type="button"
            aria-label="Close setup"
            onClick={() => closeDesktopWindow()}
            className="flex h-7 w-8 items-center justify-center rounded-md text-white/55 transition hover:bg-red-500/25 hover:text-white"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      </header>

      <main className="relative z-10 flex w-full flex-1 overflow-y-auto px-6 pb-3 pt-1">
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="m-auto flex w-full max-w-[410px] flex-col gap-3"
        >
          <div className="flex flex-col items-center text-center">
            <div className="setup-logo-frame relative flex h-14 w-14 items-center justify-center rounded-[17px] border border-white/15">
              <img src={logo} alt="NyrPlay" className="h-9 w-9 drop-shadow-[0_8px_20px_rgba(124,58,237,.6)]" />
              <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-white/15 bg-[#151021]">
                <img src={nyrvenLogo} alt="Nyrven" className="h-2.5 w-2.5 object-contain" />
              </span>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <span className="h-px w-7 bg-white/12" />
              <p className="text-[9px] font-semibold uppercase tracking-[0.34em] text-violet-200/80">
                Private · Local-first
              </p>
              <span className="h-px w-7 bg-white/12" />
            </div>
            <h1 className="mt-1.5 text-[24px] font-semibold leading-tight tracking-[-0.035em]">
              {pendingSync
                ? 'Sync local profile'
                : otpSent
                  ? 'Verify it’s you'
                  : isRegister
                    ? 'Create your account'
                    : 'Welcome back'}
            </h1>
            <p className="mt-1 max-w-[300px] text-[11.5px] leading-relaxed text-white/50">
              {pendingSync
                ? 'Your Firebase sign-in succeeded. Retry saving your local profile without resending OTP.'
                : otpSent
                  ? 'Enter the 6-digit code we sent to your email.'
                  : isRegister
                    ? 'One Firebase identity synced safely with your device library.'
                    : 'Sign in with Firebase and verify your email OTP.'}
            </p>
          </div>

          <div className="flex items-center gap-2.5" aria-label="Setup progress">
            <StepBadge index={1} label="Account" active={!otpSent && !pendingSync} done={otpSent || Boolean(pendingSync)} />
            <span className={`h-px flex-1 transition-colors ${otpSent || pendingSync ? 'bg-violet-400/60' : 'bg-white/10'}`} />
            <StepBadge index={2} label="Verify" active={otpSent && !pendingSync} done={Boolean(pendingSync)} />
          </div>

          <form onSubmit={submit} noValidate className="flex flex-col gap-2.5">
            <AnimatePresence mode="wait" initial={false}>
              {!otpSent ? (
              <motion.div
                key="credentials"
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 8 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col gap-2.5"
              >
                <div className="setup-tabs grid grid-cols-2 gap-1 p-1">
                  {(['signin', 'register'] as Tab[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => switchTab(item)}
                      className={`relative rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                        tab === item ? 'text-white' : 'text-white/45 hover:text-white/70'
                      }`}
                    >
                      {tab === item && (
                        <motion.span
                          layoutId="setup-tab"
                          className="absolute inset-0 rounded-lg bg-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,.12)]"
                          transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                        />
                      )}
                      <span className="relative z-10">{item === 'signin' ? 'Sign in' : 'Register'}</span>
                    </button>
                  ))}
                </div>

                <AnimatePresence mode="popLayout" initial={false}>
                  {isRegister && (
                    <motion.label
                      key="name-field"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="block overflow-hidden"
                    >
                      <span className="mb-1 block text-[11px] font-medium text-white/55">Display name</span>
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        autoComplete="name"
                        placeholder="Alex Rivera"
                        className="setup-input"
                      />
                    </motion.label>
                  )}
                </AnimatePresence>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-white/55">Email</span>
                  <input
                    ref={emailRef}
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    placeholder="you@example.com"
                    className="setup-input"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-white/55">Password</span>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete={isRegister ? 'new-password' : 'current-password'}
                      placeholder={isRegister ? 'At least 8 characters' : 'Your password'}
                      className="setup-input pr-11"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-white/40 transition hover:bg-white/10 hover:text-white/80"
                    >
                      <span className="material-symbols-outlined text-[17px]">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                  {isRegister && password.length > 0 && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex flex-1 gap-1">
                        {[0, 1, 2, 3].map((index) => (
                          <span
                            key={index}
                            className={`h-1 flex-1 rounded-full transition-colors ${
                              index < strength
                                ? strength >= 3
                                  ? 'bg-emerald-400'
                                  : strength === 2
                                    ? 'bg-amber-400'
                                    : 'bg-rose-400'
                                : 'bg-white/10'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-[10px] tabular-nums text-white/40">{strengthLabel[strength]}</span>
                    </div>
                  )}
                </label>

                <AnimatePresence mode="popLayout" initial={false}>
                  {isRegister && (
                    <motion.label
                      key="confirm-field"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="block overflow-hidden"
                    >
                      <span className="mb-1 block text-[11px] font-medium text-white/55">Confirm password</span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirm}
                        onChange={(event) => setConfirm(event.target.value)}
                        autoComplete="new-password"
                        placeholder="Repeat your password"
                        className="setup-input"
                      />
                    </motion.label>
                  )}
                </AnimatePresence>

                {!isRegister && (
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[10.5px] text-white/40">Persistent Firebase session</span>
                    <button
                      type="button"
                      disabled={resetBusy}
                      onClick={handlePasswordReset}
                      className="text-[10.5px] font-medium text-violet-200/80 transition hover:text-white disabled:opacity-50"
                    >
                      {resetBusy ? 'Sending reset…' : 'Forgot password?'}
                    </button>
                  </div>
                )}

                {isRegister && (
                  <label className="flex cursor-pointer items-start gap-2.5 px-0.5 text-[10px] leading-relaxed text-white/50">
                    <input
                      type="checkbox"
                      checked={agree}
                      onChange={(event) => setAgree(event.target.checked)}
                      className="setup-checkbox mt-[1px]"
                    />
                    <span>
                      I understand my Firebase identity authenticates this app while my music library
                      and local profile cache stay on this device.
                    </span>
                  </label>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="otp"
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-400/20 bg-violet-500/[0.08] px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet-500/20">
                      <span className="material-symbols-outlined text-[14px] text-violet-200">mail</span>
                    </span>
                    <span className="truncate text-[11px] text-white/65">{email.trim()}</span>
                  </div>
                  <button
                    type="button"
                    onClick={resetOtp}
                    className="shrink-0 text-[10.5px] font-medium text-violet-200/80 transition hover:text-white"
                  >
                    Change
                  </button>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] font-medium text-white/55">Verification code</span>
                  <div className="flex items-center gap-1.5" onPaste={handleOtpPaste}>
                    {otpDigits.map((digit, index) => (
                      <input
                        key={index}
                        ref={(element) => {
                          otpRefs.current[index] = element;
                        }}
                        value={digit}
                        onChange={(event) => setDigit(index, event.target.value)}
                        onKeyDown={(event) => handleOtpKeys(index, event)}
                        onPaste={handleOtpPaste}
                        inputMode="numeric"
                        autoComplete={index === 0 ? 'one-time-code' : 'off'}
                        maxLength={1}
                        aria-label={`Verification digit ${index + 1}`}
                        className="setup-otp-box"
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between px-0.5 text-[10.5px] text-white/45">
                  <span>Didn’t get it? Check your spam folder.</span>
                  <button
                    type="button"
                    disabled={resendLeft > 0 || otpBusy}
                    onClick={requestCode}
                    className={`font-medium transition ${
                      resendLeft > 0 || otpBusy ? 'cursor-not-allowed text-white/25' : 'text-violet-200 hover:text-white'
                    }`}
                  >
                    {resendLeft > 0 ? `Resend in ${resendLeft}s` : 'Resend code'}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <button
            type="submit"
            name="setup-submit"
            aria-label={pendingSync ? 'Retry profile sync' : otpSent ? 'Verify code and enter' : 'Send verification code'}
            disabled={busy || otpBusy}
            className="setup-submit flex h-10 w-full items-center justify-center gap-2 rounded-xl text-[13px] font-semibold disabled:cursor-wait disabled:opacity-70"
          >
            {busy || otpBusy ? (
              <>
                <span className="setup-spinner" />
                {otpBusy ? 'Sending code…' : 'Authenticating…'}
              </>
            ) : pendingSync ? (
              <>
                Retry profile sync
                <span className="material-symbols-outlined text-[17px]">sync</span>
              </>
            ) : (
              <>
                {otpSent ? 'Verify & enter' : 'Send verification code'}
                <span className="material-symbols-outlined text-[17px]">arrow_forward</span>
              </>
            )}
          </button>
          </form>

          {notice && (
            <div className="rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-2 text-[11px] text-violet-100">
              {notice}
            </div>
          )}

          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200"
              >
                <span className="material-symbols-outlined mt-[1px] text-[14px]">error</span>
                <span className="leading-relaxed">{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex justify-center">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[10px] text-white/45">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Local-first · {mode === 'first-run' ? 'Portrait setup' : 'Secure session'}
              <img src={nyrvenLogo} alt="Nyrven" className="ml-0.5 h-3.5 w-3.5 shrink-0 object-contain" />
            </div>
          </div>
        </motion.div>
      </main>
    </div>
  );
};
