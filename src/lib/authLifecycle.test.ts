import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BridgeUserProfile } from '../types/nyrplay';
import * as otpModule from './otp';

const mocks = vi.hoisted(() => ({
  verifyRegisterOtp: vi.fn(),
  verifyLoginOtp: vi.fn(),
  syncProfile: vi.fn(),
  getProfileMe: vi.fn(),
  logout: vi.fn(),
  setSessionToken: vi.fn(),
  clearForeignFirebaseSession: vi.fn(),
  firebaseRegisterWithEmailOutcome: vi.fn(),
  firebaseSignInWithEmailOutcome: vi.fn(),
  firebaseSignOut: vi.fn(),
  getFirebaseCurrentUser: vi.fn(),
  getFirebaseTokenStatus: vi.fn(),
  restoreFirebaseAuthState: vi.fn(),
}));

vi.mock('./api', () => {
  class MockApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status = 0, code?: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    ApiError: MockApiError,
    api: {
      verifyRegisterOtp: mocks.verifyRegisterOtp,
      verifyLoginOtp: mocks.verifyLoginOtp,
      syncProfile: mocks.syncProfile,
      getProfileMe: mocks.getProfileMe,
      logout: mocks.logout,
    },
    setSessionToken: mocks.setSessionToken,
  };
});

vi.mock('./firebaseAuth', () => ({
  clearForeignFirebaseSession: mocks.clearForeignFirebaseSession,
  firebaseRegisterWithEmailOutcome: mocks.firebaseRegisterWithEmailOutcome,
  firebaseSignInWithEmailOutcome: mocks.firebaseSignInWithEmailOutcome,
  firebaseSignOut: mocks.firebaseSignOut,
  getFirebaseCurrentUser: mocks.getFirebaseCurrentUser,
  getFirebaseTokenStatus: mocks.getFirebaseTokenStatus,
  restoreFirebaseAuthState: mocks.restoreFirebaseAuthState,
}));

import { ApiError } from './api';
import {
  loadOfflineProfileCache,
  loginWithFirebaseAndOtp,
  registerWithFirebaseAndOtp,
  restoreUnifiedSession,
  retryProfileSync,
  revalidateActiveSession,
  saveOfflineProfileCache,
  signOutUnifiedSession,
} from './authLifecycle';

const bridgeProfile: BridgeUserProfile = {
  firebaseUid: 'fb-uid-1',
  email: 'listener@example.com',
  displayName: 'Listener',
  avatarUrl: null,
  emailVerified: true,
  legacyAccountId: null,
  createdAt: 1700000000,
  updatedAt: 1700000000,
  lastSeenAt: 1700000000,
};

const makeMockUser = (uid = 'fb-uid-1', email = 'listener@example.com') => ({
  uid,
  email,
  displayName: 'Listener',
  photoURL: null,
  emailVerified: true,
  getIdToken: vi.fn().mockResolvedValue('fresh-firebase-id-token'),
});

const store = new Map<string, string>();

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });

  mocks.clearForeignFirebaseSession.mockResolvedValue(undefined);
  mocks.firebaseSignOut.mockResolvedValue(undefined);
  mocks.logout.mockResolvedValue({ ok: true });
  mocks.verifyRegisterOtp.mockResolvedValue({
    ok: true,
    otpProof: 'proof-reg-1',
    email: 'listener@example.com',
    purpose: 'register',
    expiresInSec: 180,
    expiresAt: Math.floor(Date.now() / 1000) + 180,
  });
  mocks.verifyLoginOtp.mockResolvedValue({
    ok: true,
    otpProof: 'proof-login-1',
    email: 'listener@example.com',
    purpose: 'login',
    expiresInSec: 180,
    expiresAt: Math.floor(Date.now() / 1000) + 180,
  });
  mocks.syncProfile.mockResolvedValue({
    ok: true,
    created: true,
    profile: bridgeProfile,
  });
  mocks.getProfileMe.mockResolvedValue({
    ok: true,
    authenticated: true,
    profileExists: true,
    hasUnlinkedLegacyAccount: false,
    profile: bridgeProfile,
  });
});

describe('OTP client boundary', () => {
  it('does not expose direct client-side OTP verification', () => {
    expect('verifyOtpCode' in otpModule).toBe(false);
  });
});

describe('unified Firebase registration lifecycle', () => {
  it('verifies OTP proof -> creates Firebase user -> syncs SQLite profile without legacy sessions', async () => {
    const order: string[] = [];
    const user = makeMockUser();
    mocks.verifyRegisterOtp.mockImplementation(async () => {
      order.push('otp-verify');
      return {
        ok: true,
        otpProof: 'proof-reg-1',
        email: 'listener@example.com',
        purpose: 'register',
        expiresInSec: 180,
        expiresAt: 1999999999,
      };
    });
    mocks.firebaseRegisterWithEmailOutcome.mockImplementation(async () => {
      order.push('firebase-register');
      return {
        status: 'registered',
        user,
        idTokenAvailable: true,
        verificationEmailSent: true,
      };
    });
    mocks.syncProfile.mockImplementation(async () => {
      order.push('sqlite-sync');
      return { ok: true, created: true, profile: bridgeProfile };
    });

    const result = await registerWithFirebaseAndOtp({
      name: 'Listener',
      email: 'listener@example.com',
      password: 'correct-horse-battery',
      otpCode: '123456',
    });

    expect(order).toEqual(['otp-verify', 'firebase-register', 'sqlite-sync']);
    expect(result).toEqual({
      status: 'authenticated',
      profile: bridgeProfile,
      created: true,
      hasUnlinkedLegacyAccount: false,
      verificationEmailSent: true,
    });
    expect(mocks.setSessionToken).toHaveBeenCalledWith(null);
    expect(loadOfflineProfileCache('fb-uid-1')).toEqual(bridgeProfile);
    expect(store.get('nyrplay_offline_profile')).not.toContain('proof-reg-1');
    expect(store.get('nyrplay_offline_profile')).not.toContain('fresh-firebase-id-token');
  });

  it('aborts before touching Firebase when Bridge rejects OTP', async () => {
    mocks.verifyRegisterOtp.mockRejectedValue(new Error('Incorrect code. Try again.'));

    await expect(
      registerWithFirebaseAndOtp({
        name: 'Listener',
        email: 'listener@example.com',
        password: 'correct-horse-battery',
        otpCode: '000000',
      }),
    ).rejects.toThrow('Incorrect code. Try again.');

    expect(mocks.firebaseRegisterWithEmailOutcome).not.toHaveBeenCalled();
    expect(mocks.syncProfile).not.toHaveBeenCalled();
  });

  it('recovers partial registration when SQLite sync fails without resending OTP or duplicating Firebase account', async () => {
    const user = makeMockUser();
    mocks.firebaseRegisterWithEmailOutcome.mockResolvedValue({
      status: 'registered',
      user,
      idTokenAvailable: true,
      verificationEmailSent: false,
    });
    mocks.syncProfile.mockRejectedValueOnce(new Error('Bridge temporarily busy'));

    const partial = await registerWithFirebaseAndOtp({
      name: 'Listener',
      email: 'listener@example.com',
      password: 'correct-horse-battery',
      otpCode: '123456',
    });

    expect(partial.status).toBe('sync_retry_required');
    if (partial.status !== 'sync_retry_required') throw new Error('expected sync_retry_required');

    mocks.getFirebaseCurrentUser.mockReturnValue(user);
    mocks.syncProfile.mockResolvedValueOnce({
      ok: true,
      created: true,
      profile: bridgeProfile,
    });

    const recovered = await retryProfileSync(partial.pendingSync);
    expect(recovered).toEqual({
      status: 'authenticated',
      profile: bridgeProfile,
      created: true,
      hasUnlinkedLegacyAccount: false,
    });
    expect(mocks.verifyRegisterOtp).toHaveBeenCalledTimes(1);
    expect(mocks.firebaseRegisterWithEmailOutcome).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate Firebase email cleanly without creating local session', async () => {
    mocks.firebaseRegisterWithEmailOutcome.mockResolvedValue({
      status: 'email_already_in_use',
    });

    await expect(
      registerWithFirebaseAndOtp({
        name: 'Listener',
        email: 'listener@example.com',
        password: 'correct-horse-battery',
        otpCode: '123456',
      }),
    ).rejects.toThrow('Sign in instead');
    expect(mocks.syncProfile).not.toHaveBeenCalled();
  });
});

describe('unified Firebase login lifecycle', () => {
  it('verifies OTP -> signs in to Firebase -> syncs SQLite profile', async () => {
    const user = makeMockUser();
    mocks.firebaseSignInWithEmailOutcome.mockResolvedValue({
      status: 'signed_in',
      user,
      idTokenAvailable: true,
    });

    const result = await loginWithFirebaseAndOtp({
      email: 'listener@example.com',
      password: 'correct-horse-battery',
      otpCode: '654321',
    });

    expect(result.status).toBe('authenticated');
    expect(mocks.verifyLoginOtp).toHaveBeenCalledWith({
      email: 'listener@example.com',
      otpCode: '654321',
    });
    expect(mocks.syncProfile).toHaveBeenCalledWith('fresh-firebase-id-token', {
      otpProof: 'proof-login-1',
      purpose: 'login',
      displayName: 'Listener',
    });
  });

  it('fails closed on invalid Firebase credentials without calling profile sync', async () => {
    mocks.firebaseSignInWithEmailOutcome.mockResolvedValue({
      status: 'invalid_credentials',
    });

    await expect(
      loginWithFirebaseAndOtp({
        email: 'listener@example.com',
        password: 'wrong-password',
        otpCode: '654321',
      }),
    ).rejects.toThrow('Invalid email or password.');

    expect(mocks.syncProfile).not.toHaveBeenCalled();
  });
});

describe('session restoration & offline fallback', () => {
  it('restores valid persisted Firebase session without requesting OTP', async () => {
    const user = makeMockUser();
    mocks.restoreFirebaseAuthState.mockResolvedValue(user);
    mocks.getFirebaseTokenStatus.mockResolvedValue({
      status: 'valid',
      token: 'cached-valid-token',
      user,
    });

    const restored = await restoreUnifiedSession();

    expect(restored).toEqual({
      status: 'authenticated',
      profile: bridgeProfile,
      hasUnlinkedLegacyAccount: false,
    });
    expect(mocks.verifyLoginOtp).not.toHaveBeenCalled();
    expect(mocks.verifyRegisterOtp).not.toHaveBeenCalled();
  });

  it('allows offline local playback fallback ONLY when matching offline profile cache exists', async () => {
    const user = makeMockUser();
    mocks.restoreFirebaseAuthState.mockResolvedValue(user);
    mocks.getFirebaseTokenStatus.mockResolvedValue({ status: 'offline', user });

    // Missing offline cache must fail closed (unauthenticated), never invent a profile.
    expect(await restoreUnifiedSession()).toEqual({ status: 'unauthenticated' });

    // Cache belonging to another UID must also fail closed.
    saveOfflineProfileCache({ ...bridgeProfile, firebaseUid: 'other-uid' });
    expect(await restoreUnifiedSession()).toEqual({ status: 'unauthenticated' });

    // Matching UID cache permits offline local playback fallback.
    saveOfflineProfileCache(bridgeProfile);
    const restored = await restoreUnifiedSession();
    expect(restored.status).toBe('offline');
    if (restored.status === 'offline') {
      expect(restored.profile.firebaseUid).toBe('fb-uid-1');
    }

    // Also handles Bridge returning 503 jwks_unavailable with matching cache.
    mocks.getFirebaseTokenStatus.mockResolvedValue({
      status: 'valid',
      token: 'stale-but-decoded-client-token',
      user,
    });
    mocks.getProfileMe.mockRejectedValueOnce(
      new ApiError('Could not reach Firebase key verification service.', 503, 'jwks_unavailable'),
    );
    const jwksOffline = await restoreUnifiedSession();
    expect(jwksOffline.status).toBe('offline');
  });

  it('fails closed when Firebase token status reports config/internal/unknown error', async () => {
    const user = makeMockUser();
    mocks.restoreFirebaseAuthState.mockResolvedValue(user);
    saveOfflineProfileCache(bridgeProfile);

    for (const code of ['auth/internal-error', 'auth/configuration-not-found', 'auth/too-many-requests', 'unknown']) {
      mocks.getFirebaseTokenStatus.mockResolvedValueOnce({ status: 'error', code });
      expect(await restoreUnifiedSession()).toEqual({ status: 'unauthenticated' });
    }
  });

  it('propagates hasUnlinkedLegacyAccount from profile sync on login', async () => {
    const user = makeMockUser();
    mocks.firebaseSignInWithEmailOutcome.mockResolvedValue({
      status: 'signed_in',
      user,
      idTokenAvailable: true,
    });
    mocks.syncProfile.mockResolvedValueOnce({
      ok: true,
      created: false,
      hasUnlinkedLegacyAccount: true,
      profile: bridgeProfile,
    });

    const result = await loginWithFirebaseAndOtp({
      email: 'listener@example.com',
      password: 'correct-horse-battery',
      otpCode: '654321',
    });
    expect(result).toMatchObject({
      status: 'authenticated',
      hasUnlinkedLegacyAccount: true,
    });
  });

  it('revalidates online/offline transitions, UID switches, and sign-out triggers safely', async () => {
    const user = makeMockUser();

    mocks.getFirebaseTokenStatus.mockResolvedValueOnce({ status: 'unauthenticated' });
    expect(await revalidateActiveSession('fb-uid-1')).toMatchObject({ action: 'sign_out' });

    mocks.getFirebaseTokenStatus.mockResolvedValueOnce({ status: 'offline', user });
    expect(await revalidateActiveSession('fb-uid-1')).toEqual({ action: 'offline' });

    mocks.getFirebaseTokenStatus.mockResolvedValueOnce({ status: 'valid', token: 'tok', user });
    mocks.getProfileMe.mockRejectedValueOnce(
      new ApiError('User profile not found.', 404, 'profile_not_found'),
    );
    expect(await revalidateActiveSession('fb-uid-1')).toMatchObject({ action: 'sign_out' });

    const uid2Profile: BridgeUserProfile = {
      ...bridgeProfile,
      firebaseUid: 'fb-uid-2',
      email: 'second@example.com',
      displayName: 'Second User',
    };
    mocks.getFirebaseTokenStatus.mockResolvedValueOnce({
      status: 'valid',
      token: 'tok-2',
      user: makeMockUser('fb-uid-2', 'second@example.com'),
    });
    mocks.getProfileMe.mockResolvedValueOnce({
      ok: true,
      authenticated: true,
      profileExists: true,
      hasUnlinkedLegacyAccount: true,
      profile: uid2Profile,
    });
    expect(await revalidateActiveSession('fb-uid-1')).toEqual({
      action: 'online',
      profile: uid2Profile,
      hasUnlinkedLegacyAccount: true,
      switchedUser: true,
    });
  });

  it('forces sign-out when Firebase reports disabled or revoked session', async () => {
    const user = makeMockUser();
    mocks.restoreFirebaseAuthState.mockResolvedValue(user);
    mocks.getFirebaseTokenStatus.mockResolvedValue({
      status: 'revoked',
      code: 'auth/user-disabled',
    });

    const restored = await restoreUnifiedSession();

    expect(restored.status).toBe('revoked');
    expect(mocks.firebaseSignOut).toHaveBeenCalledTimes(1);
    expect(mocks.setSessionToken).toHaveBeenCalledWith(null);
  });

  it('returns profile_missing when Firebase user exists but SQLite user_profiles row does not', async () => {
    const user = makeMockUser();
    mocks.restoreFirebaseAuthState.mockResolvedValue(user);
    mocks.getFirebaseTokenStatus.mockResolvedValue({
      status: 'valid',
      token: 'valid-token',
      user,
    });
    mocks.getProfileMe.mockRejectedValueOnce(
      new ApiError('User profile not found.', 404, 'profile_not_found'),
    );

    const restored = await restoreUnifiedSession();
    expect(restored).toEqual({
      status: 'profile_missing',
      email: 'listener@example.com',
    });
  });

  it('signOutUnifiedSession clears caches and signs out cleanly', async () => {
    store.set('nyrplay_offline_profile', '{"firebaseUid":"fb-uid-1"}');
    await signOutUnifiedSession();
    expect(store.has('nyrplay_offline_profile')).toBe(false);
    expect(mocks.setSessionToken).toHaveBeenCalledWith(null);
    expect(mocks.firebaseSignOut).toHaveBeenCalledTimes(1);
    expect(mocks.logout).toHaveBeenCalledTimes(1);
  });
});
