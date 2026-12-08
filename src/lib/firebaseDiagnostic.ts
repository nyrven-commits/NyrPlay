/**
 * Firebase runtime diagnostics for NyrPlay.
 *
 * Provides boolean-status diagnostics so developers can verify Firebase
 * Authentication initialization without printing secrets, UIDs, ID tokens,
 * or API keys to the console or UI.
 *
 * All functions are safe to call in production builds. They never expose
 * sensitive values.
 */

import { getApps } from 'firebase/app';
import { getFirebaseApp, isFirebaseConfigured } from './firebase';
import {
  getFirebaseAuth,
  getFirebaseCurrentUser,
  getFirebaseIdToken,
  onFirebaseAuthStateChanged,
} from './firebaseAuth';

/** Sanitized error category for diagnostics. */
export type FirebaseDiagnosticError =
  | 'not_configured'
  | 'sdk_not_loaded'
  | 'app_not_initialized'
  | 'auth_not_available'
  | 'auth_state_unknown'
  | 'user_not_available'
  | 'token_unavailable'
  | 'unknown_error';

/** Full Firebase runtime diagnostic snapshot. */
export interface FirebaseDiagnosticSnapshot {
  sdkLoaded: boolean;
  appCount: number;
  appInitialized: boolean;
  authAvailable: boolean;
  authStateObservable: boolean;
  userAvailable: boolean;
  emailVerified: boolean;
  idTokenAvailable: boolean;
  error?: FirebaseDiagnosticError;
}

declare global {
  interface Window {
    __nyrplayFirebaseDiagnostic?: () => Promise<FirebaseDiagnosticSnapshot>;
  }
}

/**
 * Check whether the Firebase SDK module is loaded.
 * Returns false if firebase/app or firebase/auth cannot be imported.
 */
export function isFirebaseSdkLoaded(): boolean {
  try {
    // Static imports already loaded the SDK; verifying the export keeps this
    // safe in browser/WebView2 where CommonJS `require` does not exist.
    return typeof getApps === 'function';
  } catch {
    return false;
  }
}

/**
 * Check whether the Firebase App has been initialized.
 * Returns false if .env variables are missing or initialization failed.
 */
export function isFirebaseAppInitialized(): boolean {
  try {
    return getFirebaseApp() !== null;
  } catch {
    return false;
  }
}

/**
 * Check whether the Firebase Auth instance is available.
 */
export function isFirebaseAuthAvailable(): boolean {
  try {
    return getFirebaseAuth() !== null;
  } catch {
    return false;
  }
}

/**
 * Check whether the Firebase Auth state listener can be registered.
 * This verifies that onAuthStateChanged is callable.
 */
export function isFirebaseAuthStateObservable(): boolean {
  try {
    const auth = getFirebaseAuth();
    if (!auth) return false;
    const unsubscribe = onFirebaseAuthStateChanged(() => {
      // no-op: just verifying the listener can be registered
    });
    unsubscribe();
    return true;
  } catch {
    return false;
  }
}

/**
 * Check whether a Firebase user is currently available.
 * Does not expose UID, email, or any user data.
 */
export function isFirebaseUserAvailable(): boolean {
  try {
    return getFirebaseCurrentUser() !== null;
  } catch {
    return false;
  }
}

/**
 * Check whether a Firebase ID token can be obtained.
 * Does not expose the token value.
 */
export async function isFirebaseIdTokenAvailable(): Promise<boolean> {
  try {
    const token = await getFirebaseIdToken(true);
    return token !== null && token.length > 0;
  } catch {
    return false;
  }
}

/**
 * Run the full Firebase diagnostic snapshot.
 * Use this for developer diagnostics only. Never expose the raw error
 * object to end users; map it to a generic message instead.
 */
export async function runFirebaseDiagnostic(): Promise<FirebaseDiagnosticSnapshot> {
  const result: FirebaseDiagnosticSnapshot = {
    sdkLoaded: false,
    appCount: 0,
    appInitialized: false,
    authAvailable: false,
    authStateObservable: false,
    userAvailable: false,
    emailVerified: false,
    idTokenAvailable: false,
  };

  try {
    result.sdkLoaded = isFirebaseSdkLoaded();
    if (!result.sdkLoaded) {
      result.error = 'sdk_not_loaded';
      return result;
    }

    if (!isFirebaseConfigured()) {
      result.error = 'not_configured';
      return result;
    }

    result.appInitialized = isFirebaseAppInitialized();
    if (!result.appInitialized) {
      result.error = 'app_not_initialized';
      return result;
    }

    // Count after initialization so a fresh page reports the real app count.
    result.appCount = getApps().length;

    result.authAvailable = isFirebaseAuthAvailable();
    if (!result.authAvailable) {
      result.error = 'auth_not_available';
      return result;
    }

    result.authStateObservable = isFirebaseAuthStateObservable();
    if (!result.authStateObservable) {
      result.error = 'auth_state_unknown';
      return result;
    }

    const user = getFirebaseCurrentUser();
    if (!user) {
      result.userAvailable = false;
      result.error = 'user_not_available';
      return result;
    }

    result.userAvailable = true;
    // Boolean only: never expose the email address or UID.
    result.emailVerified = user.emailVerified;

    result.idTokenAvailable = await isFirebaseIdTokenAvailable();
    if (!result.idTokenAvailable) {
      result.error = 'token_unavailable';
      return result;
    }

    return result;
  } catch {
    result.error = 'unknown_error';
    return result;
  }
}

/**
 * Install a dev-only console hook for manual verification:
 *   await window.__nyrplayFirebaseDiagnostic()
 *
 * Production builds never expose this hook. The result contains booleans only;
 * no UID, email, token, password, OTP, or API key is returned.
 */
export function installFirebaseDiagnosticDevHook(): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  window.__nyrplayFirebaseDiagnostic = runFirebaseDiagnostic;
}

/**
 * Human-readable, sanitized message for a diagnostic error.
 * Never includes UIDs, tokens, API keys, or other secrets.
 */
export function firebaseDiagnosticMessage(
  error: FirebaseDiagnosticError | undefined,
): string {
  switch (error) {
    case 'not_configured':
      return 'Firebase is not configured. Check VITE_FIREBASE_* environment variables.';
    case 'sdk_not_loaded':
      return 'Firebase SDK could not be loaded.';
    case 'app_not_initialized':
      return 'Firebase App could not be initialized. Check your Firebase project configuration.';
    case 'auth_not_available':
      return 'Firebase Authentication instance is not available.';
    case 'auth_state_unknown':
      return 'Firebase Authentication state could not be observed.';
    case 'user_not_available':
      return 'No Firebase user is currently signed in.';
    case 'token_unavailable':
      return 'Firebase ID token could not be obtained.';
    case 'unknown_error':
      return 'An unexpected Firebase error occurred.';
    default:
      return 'Firebase status is unknown.';
  }
}
