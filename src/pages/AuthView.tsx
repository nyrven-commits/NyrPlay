import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { GlassCheckbox } from '../components/GlassCheckbox';
import { useNyrPlay } from '../context/NyrPlayContext';
import { closeAuthWindow, isTauri } from '../lib/desktop';
import { isOtpConfigured, sendOtpCode } from '../lib/otp';
import { sendFirebasePasswordReset } from '../lib/firebaseAuth';
import { inspectDisplayName, inspectPassword } from '../lib/badwords';
import {
  registerWithFirebaseAndOtp,
  retryProfileSync,
  type PendingProfileSync,
} from '../lib/authLifecycle';
import { IMAGES } from '../data/catalog';

const emailLooksValid = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

export const AuthView: React.FC = () => {
  const { activeView, navigate, updateProfile, pushToast, minimizeWindow, login } = useNyrPlay();
  const isRegister = activeView === 'auth-register';
  const isSignInOtp = activeView === 'auth-signin-otp';
  const isAuthWindow = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('auth') === '1';

  // Sign In state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPwd, setLoginPwd] = useState('');
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  // Sign In + 6-Digit OTP state
  const [loginOtpDigits, setLoginOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [loginOtpSeconds, setLoginOtpSeconds] = useState(0);
  const [loginOtpStatus, setLoginOtpStatus] = useState('');
  const loginOtpRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Register + 6-Digit OTP state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPwd, setRegPwd] = useState('');
  const [showRegPwd, setShowRegPwd] = useState(false);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpSeconds, setOtpSeconds] = useState(0);
  const [otpStatus, setOtpStatus] = useState('');
  const [regOtpSent, setRegOtpSent] = useState(false);
  const [regBusy, setRegBusy] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [pendingLoginSync, setPendingLoginSync] = useState<PendingProfileSync | null>(null);
  const [pendingRegSync, setPendingRegSync] = useState<PendingProfileSync | null>(null);
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (!isRegister || otpSeconds <= 0) return;
    const t = window.setInterval(() => {
      setOtpSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [isRegister, otpSeconds]);

  useEffect(() => {
    if (!isSignInOtp || loginOtpSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLoginOtpSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [isSignInOtp, loginOtpSeconds]);

  const requestLoginOtp = async (): Promise<boolean> => {
    if (loginBusy) return false;
    if (!isOtpConfigured()) {
      pushToast(
        'Verification Unavailable',
        'Email verification is not configured. Set VITE_NYRPLAY_OTP_URL in .env.',
        'error'
      );
      return false;
    }
    if (!emailLooksValid(loginEmail)) {
      pushToast('Invalid Email', 'Enter a valid email address.', 'warning');
      return false;
    }
    if (!loginPwd) {
      pushToast('Password Required', 'Enter your Firebase password.', 'warning');
      return false;
    }
    setLoginBusy(true);
    setLoginError('');
    setPendingLoginSync(null);
    try {
      await sendOtpCode(loginEmail.trim(), 'login');
      setLoginOtpDigits(['', '', '', '', '', '']);
      setLoginOtpSeconds(60);
      setLoginOtpStatus(`Code sent to ${loginEmail.trim()}`);
      pushToast(
        '6-Digit OTP Dispatched',
        `Check ${loginEmail.trim()} for your verification code.`,
        'info'
      );
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not send the verification code.';
      setLoginError(message);
      setLoginOtpStatus(message);
      pushToast('Sign In Blocked', message, 'error');
      return false;
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLoginOtpChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, "").slice(0, 1);
    setLoginOtpDigits((prev) => {
      const copy = [...prev];
      copy[idx] = clean;
      return copy;
    });
    if (clean && idx < 5) {
      loginOtpRefs.current[idx + 1]?.focus();
    }
  };

  const handleLoginOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !loginOtpDigits[idx] && idx > 0) {
      loginOtpRefs.current[idx - 1]?.focus();
    }
  };

  const handleLoginOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!text) return;
    e.preventDefault();
    const padded = Array.from({ length: 6 }, (_, i) => text[i] ?? "");
    setLoginOtpDigits(padded);
    const focusIdx = Math.min(5, text.length);
    loginOtpRefs.current[focusIdx]?.focus();
  };

  const finishAuth = (name: string, email: string, created: boolean) => {
    setLoginPwd('');
    setRegPwd('');
    setPendingLoginSync(null);
    setPendingRegSync(null);
    updateProfile({
      name,
      email,
      username: email ? `@${email.split('@')[0]}` : undefined,
    });
    pushToast(
      created ? 'Account Verified & Created' : 'Account Verified',
      created
        ? `Welcome to NyrPlay, ${name}!`
        : 'Welcome back to NyrPlay!',
      'success'
    );
    if (isAuthWindow && isTauri()) {
      closeAuthWindow().catch(() => {});
    } else {
      navigate('home');
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await requestLoginOtp()) navigate('auth-signin-otp');
  };

  const handlePasswordReset = async () => {
    if (resetBusy) return;
    if (!emailLooksValid(loginEmail)) {
      pushToast('Email Required', 'Enter your account email first, then request a reset.', 'warning');
      return;
    }
    setResetBusy(true);
    try {
      // Firebase reset only covers accounts that completed Firebase registration.
      // Local-only SQLite accounts have no Firebase identity to reset.
      await sendFirebasePasswordReset(loginEmail.trim());
      pushToast(
        'Reset Requested',
        'If a Firebase account exists for this email, recovery instructions were sent.',
        'info'
      );
    } finally {
      setResetBusy(false);
    }
  };

  const handleVerifyLoginOtp = async () => {
    if (loginBusy) return;
    if (pendingLoginSync) {
      setLoginBusy(true);
      try {
        const retried = await retryProfileSync(pendingLoginSync);
        if (retried.status === 'authenticated') {
          setLoginOtpStatus('');
          finishAuth(
            retried.profile.displayName || 'Listener',
            retried.profile.email || loginEmail.trim(),
            false
          );
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Profile sync retry failed.';
        setLoginOtpStatus(msg);
        pushToast('Sync Failed', msg, 'error');
      } finally {
        setLoginBusy(false);
      }
      return;
    }
    const code = loginOtpDigits.join('');
    if (code.length < 6) {
      setLoginOtpStatus('Please enter all 6 OTP digits to continue.');
      const firstEmpty = loginOtpDigits.findIndex((d) => !d);
      if (firstEmpty >= 0) loginOtpRefs.current[firstEmpty]?.focus();
      pushToast('Incomplete OTP', 'Enter all 6 verification digits.', 'warning');
      return;
    }
    setLoginBusy(true);
    setLoginOtpStatus('Verifying code…');
    try {
      const result = await login(loginEmail.trim(), loginPwd, code);
      if (!result.success) {
        if (result.pendingSync) {
          setPendingLoginSync(result.pendingSync);
        }
        const message = result.error || 'Sign in failed.';
        setLoginOtpStatus(message);
        pushToast('Sign In Failed', message, 'error');
        return;
      }
      setLoginOtpStatus('');
      finishAuth(result.name || 'Listener', result.email || loginEmail.trim(), false);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Verification failed.';
      setLoginOtpStatus(message);
      pushToast('Verification Failed', message, 'error');
    } finally {
      setLoginBusy(false);
    }
  };

  const requestRegisterOtp = async () => {
    if (regBusy) return;
    if (!isOtpConfigured()) {
      pushToast(
        'Verification Unavailable',
        'Email verification is not configured. Set VITE_NYRPLAY_OTP_URL in .env.',
        'error'
      );
      return;
    }
    if (!emailLooksValid(regEmail)) {
      pushToast('Invalid Email', 'Enter a valid email address.', 'warning');
      return;
    }
    if (regName.trim().length < 2) {
      pushToast('Name Required', 'Tell us what to call you.', 'warning');
      return;
    }
    const nameViolation = inspectDisplayName(regName);
    if (nameViolation) {
      pushToast('Name Not Allowed', nameViolation.message, 'warning');
      return;
    }
    if (regPwd.length < 8) {
      pushToast('Weak Password', 'Use at least 8 characters for your password.', 'warning');
      return;
    }
    const passwordViolation = inspectPassword(regPwd);
    if (passwordViolation) {
      pushToast('Password Rejected', passwordViolation.message, 'warning');
      return;
    }
    if (!agreeTerms) {
      pushToast('Terms Required', 'Please agree to NyrPlay Terms & Privacy Policy.', 'warning');
      return;
    }
    setRegBusy(true);
    setPendingRegSync(null);
    try {
      await sendOtpCode(regEmail.trim(), 'register');
      setOtpDigits(['', '', '', '', '', '']);
      setOtpSeconds(60);
      setOtpStatus(`Code sent to ${regEmail.trim()}`);
      setRegOtpSent(true);
      pushToast(
        '6-Digit OTP Dispatched',
        `Check ${regEmail.trim()} for your verification code.`,
        'info'
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not send the verification code.';
      setRegOtpSent(false);
      setOtpStatus(message);
      pushToast('Could Not Send OTP', message, 'error');
    } finally {
      setRegBusy(false);
    }
  };

  const handleOtpChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '').slice(0, 1);
    setOtpDigits((prev) => {
      const copy = [...prev];
      copy[idx] = clean;
      return copy;
    });
    if (clean && idx < 5) {
      otpRefs.current[idx + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!text) return;
    e.preventDefault();
    const padded = Array.from({ length: 6 }, (_, i) => text[i] ?? '');
    setOtpDigits(padded);
    const focusIdx = Math.min(5, text.length);
    otpRefs.current[focusIdx]?.focus();
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regBusy) return;
    if (!regOtpSent) {
      setOtpStatus('Send a verification code to your email first.');
      pushToast('OTP Required', 'Send a verification code to your email first.', 'warning');
      return;
    }
    if (!emailLooksValid(regEmail)) {
      pushToast('Invalid Email', 'Enter a valid email address.', 'warning');
      return;
    }
    if (regName.trim().length < 2) {
      pushToast('Name Required', 'Tell us what to call you.', 'warning');
      return;
    }
    const nameViolation = inspectDisplayName(regName);
    if (nameViolation) {
      pushToast('Name Not Allowed', nameViolation.message, 'warning');
      return;
    }
    if (regPwd.length < 8) {
      pushToast('Weak Password', 'Use at least 8 characters for your password.', 'warning');
      return;
    }
    const passwordViolation = inspectPassword(regPwd);
    if (passwordViolation) {
      pushToast('Password Rejected', passwordViolation.message, 'warning');
      return;
    }
    const code = otpDigits.join('');
    if (code.length < 6) {
      setOtpStatus('Please enter all 6 OTP digits to continue.');
      const firstEmpty = otpDigits.findIndex((d) => !d);
      if (firstEmpty >= 0) otpRefs.current[firstEmpty]?.focus();
      pushToast('Incomplete OTP', 'Enter all 6 verification digits.', 'warning');
      return;
    }
    if (!agreeTerms) {
      pushToast('Terms Required', 'Please agree to NyrPlay Terms & Privacy Policy.', 'warning');
      return;
    }
    setRegBusy(true);
    if (pendingRegSync) {
      try {
        const retried = await retryProfileSync(pendingRegSync);
        if (retried.status === 'authenticated') {
          setOtpStatus('');
          finishAuth(
            retried.profile.displayName || regName.trim(),
            retried.profile.email || regEmail.trim(),
            true
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Profile sync retry failed.';
        setOtpStatus(message);
        pushToast('Sync Failed', message, 'error');
      } finally {
        setRegBusy(false);
      }
      return;
    }
    setOtpStatus('Verifying code…');
    try {
      const result = await registerWithFirebaseAndOtp({
        name: regName.trim(),
        email: regEmail.trim(),
        password: regPwd,
        otpCode: code,
      });
      if (result.status === 'sync_retry_required') {
        setPendingRegSync(result.pendingSync);
        setOtpStatus(result.message);
        pushToast('Sync Pending', result.message, 'warning');
        return;
      }

      setOtpStatus('');
      finishAuth(
        result.profile.displayName || regName.trim(),
        result.profile.email || regEmail.trim(),
        true
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not create the account.';
      setOtpStatus(message);
      pushToast('Registration Failed', message, 'error');
    } finally {
      setRegBusy(false);
    }
  };

  return (
    <div className="relative z-10 min-h-screen w-full flex flex-col justify-between overflow-hidden">
      {/* Windows Titlebar Chrome */}
      <header className="relative z-10 flex items-center justify-between px-gutter-md py-2.5 border-b border-white/10 liquid-glass">
        <div className="flex items-center gap-gutter-sm">
          <img src={IMAGES.logo} alt="NyrPlay logo" referrerPolicy="no-referrer" className="w-5 h-5 object-contain" />
          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            NyrPlay
          </span>
        </div>
        <div className="flex items-center gap-1" aria-label="Window controls">
          <button
            type="button"
            aria-label="Minimize"
            onClick={minimizeWindow}
            className="w-8 h-7 rounded-sm flex items-center justify-center text-dark-on-surface-variant hover:bg-dark-surface-container-high transition-colors"
          >
            <span className="material-symbols-outlined text-title-md">remove</span>
          </button>
          <button
            type="button"
            aria-label={isAuthWindow ? 'Close Window' : 'Return to App'}
            onClick={() => {
              if (isAuthWindow && isTauri()) {
                closeAuthWindow().catch(() => {});
              } else {
                navigate('home');
              }
            }}
            className="w-8 h-7 rounded-sm flex items-center justify-center text-dark-on-surface-variant hover:bg-dark-error-container hover:text-dark-on-error-container transition-colors"
          >
            <span className="material-symbols-outlined text-title-md">close</span>
          </button>
        </div>
      </header>

      {/* Centered Auth Card */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-gutter-xl py-gutter-lg">
        <AnimatePresence mode="wait">
          {isSignInOtp ? (
            <motion.div
              key="auth-signin-otp"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.98 }}
              transition={{ duration: 0.24 }}
              className="w-full max-w-md flex flex-col gap-gutter-lg"
            >
              <div className="flex flex-col items-center text-center gap-gutter-sm">
                <div className="w-16 h-16 rounded-xl liquid-glass border border-white/15 flex items-center justify-center shadow-lg">
                  <img src={IMAGES.logo} alt="NyrPlay logo" referrerPolicy="no-referrer" className="w-10 h-10 object-contain" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="font-label text-label-md text-dark-primary">
                    Your Music. Your Atmosphere. Your Control.
                  </p>
                  <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    Verify Your Identity
                  </h1>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {`Enter the 6-digit code sent to ${loginEmail || "your email"}.`}
                  </p>
                </div>
              </div>

                <>
              <form
                className="flex flex-col gap-gutter-md liquid-glass border border-white/15 rounded-xl p-gutter-lg"
              >
                <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/75 border border-dark-primary/35 flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-dark-primary">
                        mark_email_read
                      </span>
                      <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                        6-Digit Verification OTP
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-dark-primary tabular-nums">
                      00:{String(loginOtpSeconds).padStart(2, "0")}
                    </span>
                  </div>

                  <div className="grid grid-cols-6 gap-gutter-sm" role="group" aria-label="6-digit verification code">
                    {loginOtpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          loginOtpRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        placeholder="•"
                        aria-label={`OTP digit ${idx + 1}`}
                        onChange={(e) => handleLoginOtpChange(idx, e.target.value)}
                        onKeyDown={(e) => handleLoginOtpKeyDown(idx, e)}
                        onPaste={handleLoginOtpPaste}
                        className={`h-12 text-center rounded-md bg-black/10 dark:bg-dark-surface-container-lowest/85 border font-mono text-title-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-outline tabular-nums focus:border-dark-primary focus:outline-none ${
                          digit ? 'border-dark-primary/60' : 'border-black/15 dark:border-white/15'
                        }`}
                      />
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {loginOtpStatus}
                    </span>
                    <button
                      type="button"
                      onClick={requestLoginOtp}
                      disabled={loginBusy || loginOtpSeconds > 0}
                      className="font-label text-label-sm text-dark-primary hover:underline shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Resend OTP
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleVerifyLoginOtp}
                  disabled={loginBusy}
                  className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 active:scale-95 transition-transform disabled:cursor-wait disabled:opacity-70"
                >
                  <span className="material-symbols-outlined text-title-md">verified_user</span>
                  <span>{loginBusy ? 'Verifying…' : pendingLoginSync ? 'Retry Profile Sync' : 'Verify & Sign In'}</span>
                </button>
              </form>

              <p className="text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <button
                  type="button"
                  onClick={() => navigate("auth-signin")}
                  className="font-label text-label-lg text-dark-primary hover:underline ml-1"
                >
                  Back to Sign In
                </button>
              </p>
                </>
            </motion.div>
          ) : !isRegister ? (
            <motion.div
              key="auth-signin"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.98 }}
              transition={{ duration: 0.24 }}
              className="w-full max-w-md flex flex-col gap-gutter-lg"
            >
              <div className="flex flex-col items-center text-center gap-gutter-sm">
                <div className="w-16 h-16 rounded-xl liquid-glass border border-white/15 flex items-center justify-center shadow-lg">
                  <img src={IMAGES.logo} alt="NyrPlay logo" referrerPolicy="no-referrer" className="w-10 h-10 object-contain" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="font-label text-label-md text-dark-primary">
                    Your Music. Your Atmosphere. Your Control.
                  </p>
                  <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    Welcome Back
                  </h1>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Sign in to continue your music experience.
                  </p>
                </div>
              </div>

              <form
                onSubmit={handleSignInSubmit}
                className="flex flex-col gap-gutter-md liquid-glass border border-white/15 rounded-xl p-gutter-lg"
              >
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Email Address
                  </span>
                  <div className="relative flex items-center">
                    <span className="material-symbols-outlined absolute left-3 z-10 text-dark-primary text-title-md pointer-events-none">
                      mail
                    </span>
                    <input
                      type="email"
                      required
                      value={loginEmail}
                      onChange={(e) => {
                        setLoginEmail(e.target.value);
                        setLoginError('');
                      }}
                      placeholder="you@nyrven.dev"
                      className="w-full pl-10 pr-gutter-md py-2.5 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-outline focus:border-dark-primary focus:outline-none"
                    />
                  </div>
                </label>

                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Password
                  </span>
                  <div className="relative flex items-center">
                    <span className="material-symbols-outlined absolute left-3 z-10 text-dark-primary text-title-md pointer-events-none">
                      lock
                    </span>
                    <input
                      type={showLoginPwd ? 'text' : 'password'}
                      required
                      value={loginPwd}
                      onChange={(e) => {
                        setLoginPwd(e.target.value);
                        setLoginError('');
                      }}
                      placeholder="Enter your password"
                      className="w-full pl-10 pr-10 py-2.5 rounded bg-black/5 dark:bg-dark-surface-container-low border border-black/10 dark:border-dark-outline-variant text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Toggle password visibility"
                      onClick={() => setShowLoginPwd((v) => !v)}
                      className="absolute right-2.5 p-1 rounded text-dark-outline hover:text-dark-on-surface"
                    >
                      <span className="material-symbols-outlined text-title-md">
                        {showLoginPwd ? 'visibility' : 'visibility_off'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <GlassCheckbox checked={rememberMe} onChange={setRememberMe} label="Remember me" />
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={handlePasswordReset}
                    className="font-label text-label-md text-dark-primary hover:underline disabled:cursor-wait disabled:opacity-70"
                  >
                    {resetBusy ? 'Sending…' : 'Forgot password?'}
                  </button>
                </div>

                {loginError && (
                  <div
                    role="alert"
                    className="flex items-start gap-gutter-xs rounded-md border border-dark-error/30 bg-dark-error-container/25 px-gutter-sm py-2 font-body text-label-sm text-dark-on-error-container"
                  >
                    <span className="material-symbols-outlined text-title-md">error</span>
                    <span>{loginError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loginBusy}
                  className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 active:scale-95 transition-transform disabled:cursor-wait disabled:opacity-70"
                >
                  <span>{loginBusy ? 'Checking account…' : 'Sign In'}</span>
                </button>
              </form>

              <p className="text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Don't have an account?
                <button
                  type="button"
                  onClick={() => navigate('auth-register')}
                  className="font-label text-label-lg text-dark-primary hover:underline ml-1"
                >
                  Create Account
                </button>
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="auth-register"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.98 }}
              transition={{ duration: 0.24 }}
              className="w-full max-w-md flex flex-col gap-gutter-md"
            >
              <div className="flex flex-col items-center text-center gap-gutter-sm">
                <div className="w-14 h-14 rounded-xl liquid-glass border border-white/15 flex items-center justify-center shadow-lg">
                  <img src={IMAGES.logo} alt="NyrPlay logo" referrerPolicy="no-referrer" className="w-9 h-9 object-contain" />
                </div>
                <div className="flex flex-col gap-0.5">
                  <p className="font-label text-label-md text-dark-primary">Join NyrPlay by Nyrven</p>
                  <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    Create Account
                  </h1>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Set up your profile and verify with your 6-digit OTP.
                  </p>
                </div>
              </div>

                <>
              <form
                onSubmit={handleRegisterSubmit}
                className="flex flex-col gap-gutter-md liquid-glass border border-white/15 rounded-xl p-gutter-lg"
              >
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Display Name
                  </span>
                  <div className="relative flex items-center">
                    <span className="material-symbols-outlined absolute left-3 z-10 text-dark-primary text-title-md pointer-events-none">
                      person
                    </span>
                    <input
                      type="text"
                      required
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="Your display name"
                      className="w-full pl-10 pr-gutter-md py-2.5 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                    />
                  </div>
                </label>

                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Email Address
                  </span>
                  <div className="flex items-center gap-gutter-sm">
                    <div className="relative flex-1 flex items-center">
                      <span className="material-symbols-outlined absolute left-3 z-10 text-dark-primary text-title-md pointer-events-none">
                        mail
                      </span>
                      <input
                        type="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="you@nyrven.dev"
                        className="w-full pl-10 pr-3 py-2.5 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={requestRegisterOtp}
                      disabled={regBusy}
                      className="px-3.5 py-2.5 rounded-md bg-dark-primary-container/25 border border-dark-primary/45 text-dark-primary font-label text-label-md hover:bg-dark-primary-container/40 shrink-0 transition-colors disabled:cursor-wait disabled:opacity-60"
                    >
                      {regBusy ? 'Sending…' : 'Send OTP'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Password
                  </span>
                  <div className="relative flex items-center">
                    <span className="material-symbols-outlined absolute left-3 z-10 text-dark-primary text-title-md pointer-events-none">
                      lock
                    </span>
                    <input
                      type={showRegPwd ? 'text' : 'password'}
                      required
                      value={regPwd}
                      onChange={(e) => setRegPwd(e.target.value)}
                      placeholder="Create a strong password"
                      className="w-full pl-10 pr-10 py-2.5 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Toggle password visibility"
                      onClick={() => setShowRegPwd((v) => !v)}
                      className="absolute right-2.5 p-1 rounded text-dark-outline hover:text-dark-on-surface"
                    >
                      <span className="material-symbols-outlined text-title-md">
                        {showRegPwd ? 'visibility' : 'visibility_off'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* 6-Digit OTP Verification */}
                <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/75 border border-dark-primary/35 flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-dark-primary">
                        mark_email_read
                      </span>
                      <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                        6-Digit Verification OTP
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-dark-primary tabular-nums">
                      00:{String(otpSeconds).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="grid grid-cols-6 gap-gutter-sm" role="group" aria-label="6-digit verification code">
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          otpRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        placeholder="•"
                        aria-label={`OTP digit ${idx + 1}`}
                        onChange={(e) => handleOtpChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        onPaste={handleOtpPaste}
                        className={`h-12 text-center rounded-md bg-black/10 dark:bg-dark-surface-container-lowest/85 border font-mono text-title-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-outline tabular-nums focus:border-dark-primary focus:outline-none ${
                          digit ? 'border-dark-primary/60' : 'border-black/15 dark:border-white/15'
                        }`}
                      />
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {otpStatus || 'Send a code to verify your email.'}
                    </span>
                    <button
                      type="button"
                      onClick={requestRegisterOtp}
                      disabled={regBusy || otpSeconds > 0}
                      className="font-label text-label-sm text-dark-primary hover:underline shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Resend OTP
                    </button>
                  </div>
                </div>

                <GlassCheckbox
                  checked={agreeTerms}
                  onChange={setAgreeTerms}
                  label="I agree to NyrPlay Terms & Privacy Policy"
                />

                <button
                  type="submit"
                  disabled={regBusy}
                  className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 active:scale-95 transition-transform disabled:cursor-wait disabled:opacity-70"
                >
                  <span className="material-symbols-outlined text-title-md">verified_user</span>
                  <span>{regBusy ? 'Verifying…' : pendingRegSync ? 'Retry Profile Sync' : 'Verify & Create Account'}</span>
                </button>
              </form>

              <p className="text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Already have an account?
                <button
                  type="button"
                  onClick={() => navigate('auth-signin')}
                  className="font-label text-label-lg text-dark-primary hover:underline ml-1"
                >
                  Sign In
                </button>
              </p>
                </>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <footer className="relative z-10 px-gutter-md py-3 flex items-center justify-between text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <span className="font-mono text-mono-sm">Nyrven Desktop V1.0</span>
        <span className="font-label text-label-md">
          {isRegister ? '256-bit OTP verification' : 'Offline-ready session'}
        </span>
      </footer>
    </div>
  );
};
