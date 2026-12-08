import type { BridgeUserProfile } from '../types/nyrplay';
import { ApiError, api, setSessionToken } from './api';
import {
  clearForeignFirebaseSession,
  firebaseRegisterWithEmailOutcome,
  firebaseSignInWithEmailOutcome,
  firebaseSignOut,
  getFirebaseCurrentUser,
  getFirebaseTokenStatus,
  restoreFirebaseAuthState,
  type FirebaseAuthErrorCode,
} from './firebaseAuth';

const OFFLINE_PROFILE_KEY = 'nyrplay_offline_profile';
const LEGACY_IDENTITY_STATUS_KEY = 'nyrplay_firebase_identity_status';

export interface OfflineProfileCache extends BridgeUserProfile {
  cachedAt: number;
}

export interface PendingProfileSync {
  otpProof: string;
  purpose: 'register' | 'login';
  email: string;
  firebaseUid: string;
  displayName?: string;
  expiresAt: number;
}

export type UnifiedAuthResult =
  | {
      status: 'authenticated';
      profile: BridgeUserProfile;
      created: boolean;
      hasUnlinkedLegacyAccount: boolean;
      verificationEmailSent?: boolean;
    }
  | {
      status: 'sync_retry_required';
      pendingSync: PendingProfileSync;
      message: string;
    };

export type RevalidateSessionResult =
  | {
      action: 'online';
      profile: BridgeUserProfile;
      hasUnlinkedLegacyAccount: boolean;
      switchedUser: boolean;
    }
  | { action: 'offline' }
  | { action: 'sign_out'; reason: string }
  | { action: 'keep' };

export type SessionRestoreResult =
  | {
      status: 'authenticated';
      profile: BridgeUserProfile;
      hasUnlinkedLegacyAccount: boolean;
    }
  | {
      status: 'offline';
      profile: BridgeUserProfile;
    }
  | {
      status: 'profile_missing';
      email: string;
    }
  | {
      status: 'revoked';
      message: string;
    }
  | {
      status: 'unauthenticated';
    };

export interface RegisterWithOtpInput {
  name: string;
  email: string;
  password: string;
  otpCode: string;
}

export interface LoginWithOtpInput {
  email: string;
  password: string;
  otpCode: string;
}

function verifiedOtpCode(code: string): string {
  const value = (code || '').trim();
  if (!/^\d{6}$/.test(value)) {
    throw new Error('Enter all 6 digits of the verification code.');
  }
  return value;
}

function normalizedEmail(email: string): string {
  const cleaned = (email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    throw new Error('Enter a valid email address.');
  }
  return cleaned;
}

function mapFirebaseFailure(code: FirebaseAuthErrorCode, context: 'register' | 'login'): string {
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Use at least 8 characters with letters and numbers.';
  }
  if (code === 'auth/user-disabled') {
    return 'This Firebase account has been disabled.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Wait a moment and try again.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/password sign-in is not enabled on Firebase.';
  }
  return context === 'register'
    ? 'Could not create your Firebase account. Please try again.'
    : 'Sign in failed. Please try again.';
}

/** Persist non-secret profile metadata for offline playback startup fallback. Never stores tokens. */
export function saveOfflineProfileCache(profile: BridgeUserProfile): void {
  try {
    const payload: OfflineProfileCache = {
      firebaseUid: profile.firebaseUid,
      email: profile.email,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
      emailVerified: profile.emailVerified,
      legacyAccountId: profile.legacyAccountId,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      lastSeenAt: profile.lastSeenAt,
      cachedAt: Math.floor(Date.now() / 1000),
    };
    localStorage.setItem(OFFLINE_PROFILE_KEY, JSON.stringify(payload));
  } catch {
    // Restricted storage must not block authentication.
  }
}

export function loadOfflineProfileCache(expectedUid: string): BridgeUserProfile | null {
  try {
    const raw = localStorage.getItem(OFFLINE_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineProfileCache>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.firebaseUid !== 'string' || parsed.firebaseUid !== expectedUid) return null;
    if (typeof parsed.email !== 'string' || !parsed.email) return null;
    return {
      firebaseUid: parsed.firebaseUid,
      email: parsed.email,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
      avatarUrl: typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : null,
      emailVerified: Boolean(parsed.emailVerified),
      legacyAccountId: typeof parsed.legacyAccountId === 'string' ? parsed.legacyAccountId : null,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      lastSeenAt: typeof parsed.lastSeenAt === 'number' ? parsed.lastSeenAt : null,
    };
  } catch {
    return null;
  }
}

export function clearOfflineProfileCache(): void {
  try {
    localStorage.removeItem(OFFLINE_PROFILE_KEY);
    localStorage.removeItem(LEGACY_IDENTITY_STATUS_KEY);
  } catch {
    // ignore
  }
}

export function offlineFallbackOrUnauthenticated(uid: string): SessionRestoreResult {
  const cached = loadOfflineProfileCache(uid);
  if (!cached) {
    return { status: 'unauthenticated' };
  }
  return { status: 'offline', profile: cached };
}

/**
 * Unified registration:
 *   1. Verify 6-digit OTP on Python Bridge -> obtain single-use HMAC proof.
 *   2. Create user in Firebase Authentication (sole identity authority).
 *   3. Sync Firebase UID + profile to SQLite with ID token + OTP proof.
 * If step 3 fails after step 2 succeeded, returns `sync_retry_required` with
 * the proof so recovery never creates a duplicate Firebase identity.
 */
export async function registerWithFirebaseAndOtp(
  input: RegisterWithOtpInput,
): Promise<UnifiedAuthResult> {
  const displayName = (input.name || '').trim();
  if (displayName.length < 2) {
    throw new Error('Tell us what to call you.');
  }
  const email = normalizedEmail(input.email);
  if ((input.password || '').length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  const otpCode = verifiedOtpCode(input.otpCode);

  const otpProofResp = await api.verifyRegisterOtp({ email, otpCode });
  await clearForeignFirebaseSession(email);

  const regOutcome = await firebaseRegisterWithEmailOutcome(email, input.password, displayName);
  if (regOutcome.status === 'email_already_in_use') {
    throw new Error('This email already has a NyrPlay account. Sign in instead.');
  }
  if (regOutcome.status === 'firebase_unavailable') {
    throw new Error('Cannot reach Firebase Authentication. Check your connection and try again.');
  }
  if (regOutcome.status === 'failed') {
    throw new Error(mapFirebaseFailure(regOutcome.code, 'register'));
  }

  const pendingSync: PendingProfileSync = {
    otpProof: otpProofResp.otpProof,
    purpose: 'register',
    email,
    firebaseUid: regOutcome.user.uid,
    displayName,
    expiresAt: otpProofResp.expiresAt,
  };

  let idToken: string | null = null;
  try {
    idToken = await regOutcome.user.getIdToken(true);
  } catch {
    idToken = null;
  }
  if (!idToken) {
    return {
      status: 'sync_retry_required',
      pendingSync,
      message:
        'Firebase account created, but a verification token could not be fetched. Retry local sync.',
    };
  }

  try {
    const synced = await api.syncProfile(idToken, {
      otpProof: otpProofResp.otpProof,
      purpose: 'register',
      displayName,
    });
    setSessionToken(null);
    saveOfflineProfileCache(synced.profile);
    return {
      status: 'authenticated',
      profile: synced.profile,
      created: synced.created,
      hasUnlinkedLegacyAccount: Boolean(synced.hasUnlinkedLegacyAccount),
      verificationEmailSent: regOutcome.verificationEmailSent,
    };
  } catch (error) {
    return {
      status: 'sync_retry_required',
      pendingSync,
      message:
        error instanceof Error
          ? error.message
          : 'Firebase account created, but local profile sync failed. Retry without resending OTP.',
    };
  }
}

/**
 * Unified login:
 *   1. Verify 6-digit OTP on Python Bridge -> obtain single-use HMAC proof.
 *   2. Sign in with email/password on Firebase Authentication.
 *   3. Sync/create local SQLite user_profiles row using ID token + OTP proof.
 */
export async function loginWithFirebaseAndOtp(
  input: LoginWithOtpInput,
): Promise<UnifiedAuthResult> {
  const email = normalizedEmail(input.email);
  if (!input.password) {
    throw new Error('Enter your password.');
  }
  const otpCode = verifiedOtpCode(input.otpCode);

  const otpProofResp = await api.verifyLoginOtp({ email, otpCode });
  await clearForeignFirebaseSession(email);

  const signInOutcome = await firebaseSignInWithEmailOutcome(email, input.password);
  if (signInOutcome.status === 'invalid_credentials') {
    throw new Error('Invalid email or password.');
  }
  if (signInOutcome.status === 'firebase_unavailable') {
    throw new Error('Cannot reach Firebase Authentication. Check your connection and try again.');
  }
  if (signInOutcome.status === 'failed') {
    throw new Error(mapFirebaseFailure(signInOutcome.code, 'login'));
  }

  const pendingSync: PendingProfileSync = {
    otpProof: otpProofResp.otpProof,
    purpose: 'login',
    email,
    firebaseUid: signInOutcome.user.uid,
    displayName: signInOutcome.user.displayName || undefined,
    expiresAt: otpProofResp.expiresAt,
  };

  let idToken: string | null = null;
  try {
    idToken = await signInOutcome.user.getIdToken(true);
  } catch {
    idToken = null;
  }
  if (!idToken) {
    return {
      status: 'sync_retry_required',
      pendingSync,
      message: 'Signed in to Firebase, but local profile sync failed. Retry sync.',
    };
  }

  try {
    const synced = await api.syncProfile(idToken, {
      otpProof: otpProofResp.otpProof,
      purpose: 'login',
      ...(signInOutcome.user.displayName ? { displayName: signInOutcome.user.displayName } : {}),
    });
    setSessionToken(null);
    saveOfflineProfileCache(synced.profile);
    return {
      status: 'authenticated',
      profile: synced.profile,
      created: synced.created,
      hasUnlinkedLegacyAccount: Boolean(synced.hasUnlinkedLegacyAccount),
    };
  } catch (error) {
    return {
      status: 'sync_retry_required',
      pendingSync,
      message:
        error instanceof Error
          ? error.message
          : 'Signed in to Firebase, but local profile sync failed. Retry sync.',
    };
  }
}

/** Retry SQLite profile synchronization after Firebase registration/login already succeeded. */
export async function retryProfileSync(pendingSync: PendingProfileSync): Promise<UnifiedAuthResult> {
  const user = getFirebaseCurrentUser();
  if (!user || user.uid !== pendingSync.firebaseUid) {
    throw new Error('Active Firebase session no longer matches. Please sign in again.');
  }
  const idToken = await user.getIdToken(true);
  if (!idToken) {
    throw new Error('Could not obtain a fresh Firebase ID token. Check your connection.');
  }
  const synced = await api.syncProfile(idToken, {
    otpProof: pendingSync.otpProof,
    purpose: pendingSync.purpose,
    ...(pendingSync.displayName ? { displayName: pendingSync.displayName } : {}),
  });
  setSessionToken(null);
  saveOfflineProfileCache(synced.profile);
  return {
    status: 'authenticated',
    profile: synced.profile,
    created: synced.created,
    hasUnlinkedLegacyAccount: Boolean(synced.hasUnlinkedLegacyAccount),
  };
}

/**
 * Restore an existing persistent Firebase session on startup without requesting OTP.
 * Falls back to offline local-only playback when cached Firebase session cannot reach
 * network/JWKS, and forces re-authentication if Firebase confirms session revocation.
 */
export async function restoreUnifiedSession(): Promise<SessionRestoreResult> {
  const user = await restoreFirebaseAuthState();
  if (!user) {
    return { status: 'unauthenticated' };
  }

  const handleGetProfileMe = async (token: string): Promise<SessionRestoreResult | 'retry_refresh'> => {
    try {
      const resp = await api.getProfileMe(token);
      saveOfflineProfileCache(resp.profile);
      return {
        status: 'authenticated',
        profile: resp.profile,
        hasUnlinkedLegacyAccount: Boolean(resp.hasUnlinkedLegacyAccount),
      };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 && error.code === 'profile_not_found') {
          return { status: 'profile_missing', email: user.email || '' };
        }
        if (error.status === 503 && error.code === 'jwks_unavailable') {
          return offlineFallbackOrUnauthenticated(user.uid);
        }
        if (error.status === 401) {
          return 'retry_refresh';
        }
      }
      throw error;
    }
  };

  const initialToken = await getFirebaseTokenStatus(false);
  if (initialToken.status === 'unauthenticated' || initialToken.status === 'error') {
    return { status: 'unauthenticated' };
  }
  if (initialToken.status === 'revoked') {
    await signOutUnifiedSession();
    return {
      status: 'revoked',
      message: 'Your session is no longer active. Please sign in again.',
    };
  }
  if (initialToken.status === 'offline') {
    return offlineFallbackOrUnauthenticated(user.uid);
  }

  const firstAttempt = await handleGetProfileMe(initialToken.token);
  if (firstAttempt !== 'retry_refresh') {
    return firstAttempt;
  }

  const refreshed = await getFirebaseTokenStatus(true);
  if (refreshed.status === 'revoked') {
    await signOutUnifiedSession();
    return {
      status: 'revoked',
      message: 'Your session expired or was revoked. Please sign in again.',
    };
  }
  if (refreshed.status === 'offline') {
    return offlineFallbackOrUnauthenticated(user.uid);
  }
  if (refreshed.status === 'unauthenticated' || refreshed.status === 'error') {
    return { status: 'unauthenticated' };
  }

  const retryAttempt = await handleGetProfileMe(refreshed.token);
  if (retryAttempt === 'retry_refresh') {
    return { status: 'unauthenticated' };
  }
  return retryAttempt;
}

/**
 * Revalidate an active or previously offline Firebase session after connectivity
 * returns or when Firebase Auth emits an identity change.
 */
export async function revalidateActiveSession(
  currentUid: string | null,
): Promise<RevalidateSessionResult> {
  const tokenState = await getFirebaseTokenStatus(true);
  if (tokenState.status === 'revoked') {
    return { action: 'sign_out', reason: 'revoked' };
  }
  if (tokenState.status === 'unauthenticated') {
    return { action: 'sign_out', reason: 'unauthenticated' };
  }
  if (tokenState.status === 'offline') {
    return { action: 'offline' };
  }
  if (tokenState.status === 'error') {
    return { action: 'keep' };
  }

  try {
    const restored = await api.getProfileMe(tokenState.token);
    saveOfflineProfileCache(restored.profile);
    return {
      action: 'online',
      profile: restored.profile,
      hasUnlinkedLegacyAccount: Boolean(restored.hasUnlinkedLegacyAccount),
      switchedUser: Boolean(currentUid && currentUid !== restored.profile.firebaseUid),
    };
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401 || (err.status === 404 && err.code === 'profile_not_found')) {
        return { action: 'sign_out', reason: err.code || String(err.status) };
      }
      if (err.status === 503 && err.code === 'jwks_unavailable') {
        return { action: 'offline' };
      }
    }
    return { action: 'keep' };
  }
}

/** Clear Firebase persistence, local profile caches, and any stale legacy session token. */
export async function signOutUnifiedSession(): Promise<void> {
  setSessionToken(null);
  clearOfflineProfileCache();
  await Promise.allSettled([firebaseSignOut(), api.logout()]);
}
