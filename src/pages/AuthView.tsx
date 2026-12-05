import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { GlassCheckbox } from '../components/GlassCheckbox';
import { useNyrPlay } from '../context/NyrPlayContext';
import { closeAuthWindow, isTauri } from '../lib/desktop';
import { IMAGES } from '../data/catalog';

export const AuthView: React.FC = () => {
  const { activeView, navigate, updateProfile, pushToast, minimizeWindow } = useNyrPlay();
  const isRegister = activeView === 'auth-register';
  const isAuthWindow = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('auth') === '1';

  // Sign In state
  const [loginEmail, setLoginEmail] = useState('alex.rivera@nyrven.dev');
  const [loginPwd, setLoginPwd] = useState('••••••••••••');
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Register + 6-Digit OTP state
  const [regName, setRegName] = useState('Alex Rivera');
  const [regEmail, setRegEmail] = useState('alex.rivera@nyrven.dev');
  const [regPwd, setRegPwd] = useState('••••••••••••');
  const [showRegPwd, setShowRegPwd] = useState(false);
  const [otpDigits, setOtpDigits] = useState<string[]>(['4', '8', '2', '9', '', '']);
  const [otpSeconds, setOtpSeconds] = useState(42);
  const [otpStatus, setOtpStatus] = useState('Code sent to alex.rivera@nyrven.dev');
  const [agreeTerms, setAgreeTerms] = useState(true);
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (!isRegister || otpSeconds <= 0) return;
    const t = window.setInterval(() => {
      setOtpSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [isRegister, otpSeconds]);

  const handleSignInSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfile({ email: loginEmail.trim() || 'alex.rivera@nyrven.dev' });
    pushToast('Welcome Back to NyrPlay', `Signed in as ${loginEmail}`, 'success');
    if (isAuthWindow && isTauri()) {
      closeAuthWindow().catch(() => {});
      window.location.reload();
    } else {
      navigate('home');
    }
  };

  const handleSocialSignIn = (provider: string) => {
    pushToast(`Connected via ${provider}`, 'Session verified in NyrPlay Desktop.', 'success');
    navigate('home');
  };

  const triggerOtpSend = () => {
    setOtpSeconds(60);
    setOtpStatus(`New 6-digit OTP sent to ${regEmail || 'your email'}`);
    pushToast('6-Digit OTP Dispatched', `Check ${regEmail || 'your inbox'} for your verification code.`, 'info');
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

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    updateProfile({
      name: regName.trim() || 'Alex Rivera',
      email: regEmail.trim() || 'alex.rivera@nyrven.dev',
    });
    pushToast('Account Verified & Created', `Welcome to NyrPlay, ${regName || 'Listener'}!`, 'success');
    if (isAuthWindow && isTauri()) {
      closeAuthWindow().catch(() => {});
      window.location.reload();
    } else {
      navigate('home');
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
          {!isRegister ? (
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
                      onChange={(e) => setLoginEmail(e.target.value)}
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
                      onChange={(e) => setLoginPwd(e.target.value)}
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
                    onClick={() =>
                      pushToast('Password Reset Sent', `Recovery instructions sent to ${loginEmail}.`, 'info')
                    }
                    className="font-label text-label-md text-dark-primary hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 active:scale-95 transition-transform"
                >
                  <span>Sign In</span>
                </button>

                <div className="flex items-center gap-gutter-sm my-1">
                  <div className="h-px flex-1 bg-dark-outline-variant/40" />
                  <span className="font-label text-label-md text-dark-outline">or continue with</span>
                  <div className="h-px flex-1 bg-dark-outline-variant/40" />
                </div>

                <div className="grid grid-cols-3 gap-gutter-sm">
                  {(['Google', 'GitHub', 'Apple'] as const).map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => handleSocialSignIn(prov)}
                      className="py-2 rounded bg-black/5 dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface border border-black/10 dark:border-dark-outline-variant hover:bg-dark-surface-bright flex items-center justify-center gap-1.5 font-label text-label-md transition-colors"
                    >
                      <span>{prov}</span>
                    </button>
                  ))}
                </div>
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
                      onClick={triggerOtpSend}
                      className="px-3.5 py-2.5 rounded-md bg-dark-primary-container/25 border border-dark-primary/45 text-dark-primary font-label text-label-md hover:bg-dark-primary-container/40 shrink-0 transition-colors"
                    >
                      Send OTP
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
                      {otpStatus}
                    </span>
                    <button
                      type="button"
                      onClick={triggerOtpSend}
                      className="font-label text-label-sm text-dark-primary hover:underline shrink-0"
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
                  className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110 active:scale-95 transition-transform"
                >
                  <span className="material-symbols-outlined text-title-md">verified_user</span>
                  <span>Verify & Create Account</span>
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
