import { describe, expect, it, vi, beforeEach, afterEach, type Mock } from "vitest";

type ResetFn = () => Promise<void>;
type GetIdTokenFn = (forceRefresh?: boolean) => Promise<string>;

const mockState = {
  authAvailable: true,
};

const authMethods = {
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  updateProfile: vi.fn(),
  sendEmailVerification: vi.fn(),
  signOut: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  reload: vi.fn(),
  getIdToken: vi.fn(),
  reauthenticateWithCredential: vi.fn(),
  updatePassword: vi.fn(),
};

const makeUser = (email = "a@b.com", uid = "firebase-uid") => ({
  uid,
  email,
  emailVerified: false,
  reload: authMethods.reload,
  getIdToken: authMethods.getIdToken,
});

const auth = {
  currentUser: null as ReturnType<typeof makeUser> | null,
  ...authMethods,
};

const firebaseApp = {};

vi.mock("firebase/app", () => ({
  getApps: () => [firebaseApp],
  initializeApp: () => firebaseApp,
}));

vi.mock("firebase/auth", () => ({
  getAuth: () => (mockState.authAvailable ? auth : null),
  createUserWithEmailAndPassword: async (...args: unknown[]) => {
    const credential = await authMethods.createUserWithEmailAndPassword(...args);
    auth.currentUser = credential?.user ?? null;
    return credential;
  },
  signInWithEmailAndPassword: async (...args: unknown[]) => {
    const credential = await authMethods.signInWithEmailAndPassword(...args);
    auth.currentUser = credential?.user ?? null;
    return credential;
  },
  updateProfile: (...args: unknown[]) => authMethods.updateProfile(...args),
  sendEmailVerification: (...args: unknown[]) => authMethods.sendEmailVerification(...args),
  signOut: (...args: unknown[]) => authMethods.signOut(...args),
  sendPasswordResetEmail: (...args: unknown[]) => authMethods.sendPasswordResetEmail(...args),
  reload: (...args: unknown[]) => authMethods.reload(...args),
  reauthenticateWithCredential: (...args: unknown[]) =>
    authMethods.reauthenticateWithCredential(...args),
  updatePassword: (...args: unknown[]) => authMethods.updatePassword(...args),
  EmailAuthProvider: {
    credential: (email: string, password: string) => ({ email, password }),
  },
  setPersistence: vi.fn(),
  browserLocalPersistence: "local",
  inMemoryPersistence: "memory",
  onAuthStateChanged: vi.fn((_auth: unknown, listener: (user: unknown) => void) => {
    listener(null);
    return () => {};
  }),
}));

vi.mock("./firebase", () => ({
  getFirebaseApp: vi.fn(() => firebaseApp),
}));

import {
  getFirebaseAuth,
  isFirebaseAuthReady,
  configureFirebasePersistence,
  restoreFirebaseAuthState,
  getFirebaseCurrentUser,
  hasFirebaseUserForEmail,
  getFirebaseIdToken,
  getWorkerBearerToken,
  firebaseSignInWithEmail,
  firebaseSignInWithEmailOutcome,
  firebaseRegisterWithEmail,
  firebaseRegisterWithEmailOutcome,
  migrateExistingLocalAccountToFirebase,
  firebaseSignOut,
  sendFirebasePasswordReset,
  getFirebaseTokenStatus,
  changeFirebasePassword,
  isFirebaseSessionRevokedCode,
} from "./firebaseAuth";
import { getFirebaseApp } from "./firebase";

beforeEach(() => {
  vi.clearAllMocks();
  mockState.authAvailable = true;
  auth.currentUser = null;
  (authMethods.reload as Mock).mockResolvedValue(undefined);
  (authMethods.getIdToken as Mock).mockResolvedValue("fake-id-token");
  (authMethods.signInWithEmailAndPassword as Mock).mockResolvedValue({
    user: makeUser(),
  });
  (authMethods.createUserWithEmailAndPassword as Mock).mockResolvedValue({
    user: makeUser("c@d.com", "firebase-uid-2"),
  });
  (authMethods.updateProfile as Mock).mockResolvedValue(undefined);
  (authMethods.sendEmailVerification as Mock).mockResolvedValue(undefined);
  (authMethods.signOut as Mock).mockResolvedValue(undefined);
  (authMethods.sendPasswordResetEmail as Mock).mockResolvedValue(undefined);
  (authMethods.reauthenticateWithCredential as Mock).mockResolvedValue(undefined);
  (authMethods.updatePassword as Mock).mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("firebaseAuth", () => {
  it("getFirebaseAuth returns auth instance", () => {
    expect(getFirebaseAuth()).toBe(auth);
    expect(isFirebaseAuthReady()).toBe(true);
  });

  it("reports Firebase as unavailable when Auth cannot be created", () => {
    mockState.authAvailable = false;
    expect(getFirebaseAuth()).toBeNull();
    expect(isFirebaseAuthReady()).toBe(false);
  });

  it("returns null instead of throwing when Firebase initialization fails", () => {
    vi.mocked(getFirebaseApp)
      .mockImplementationOnce(() => {
        throw new Error("bad config");
      })
      .mockImplementationOnce(() => {
        throw new Error("bad config");
      });
    expect(getFirebaseAuth()).toBeNull();
    expect(isFirebaseAuthReady()).toBe(false);
  });

  it("getFirebaseCurrentUser returns null when no user", () => {
    expect(getFirebaseCurrentUser()).toBeNull();
  });

  it("hasFirebaseUserForEmail matches only the active session email", () => {
    auth.currentUser = makeUser("a@b.com");
    expect(hasFirebaseUserForEmail("A@B.COM")).toBe(true);
    expect(hasFirebaseUserForEmail("c@d.com")).toBe(false);
  });

  it("getFirebaseIdToken returns null when no user", async () => {
    expect(await getFirebaseIdToken()).toBeNull();
  });

  it("getFirebaseIdToken returns token for signed-in user", async () => {
    auth.currentUser = makeUser();
    expect(await getFirebaseIdToken()).toBe("fake-id-token");
    expect(authMethods.reload).toHaveBeenCalled();
  });

  it("getFirebaseIdToken returns null on reload failure", async () => {
    (authMethods.reload as Mock).mockRejectedValueOnce(new Error("boom"));
    auth.currentUser = makeUser();
    expect(await getFirebaseIdToken()).toBeNull();
  });

  it("getFirebaseIdToken returns null on getIdToken failure", async () => {
    auth.currentUser = {
      ...makeUser(),
      getIdToken: vi.fn().mockRejectedValue(new Error("boom")),
    };
    expect(await getFirebaseIdToken()).toBeNull();
  });

  it("getWorkerBearerToken returns Bearer token", async () => {
    auth.currentUser = makeUser();
    expect(await getWorkerBearerToken()).toBe("Bearer fake-id-token");
  });

  it("getWorkerBearerToken returns null when no user", async () => {
    expect(await getWorkerBearerToken()).toBeNull();
  });

  it("firebaseSignInWithEmailOutcome returns signed_in with a token", async () => {
    const outcome = await firebaseSignInWithEmailOutcome("A@B.COM", "password");
    expect(outcome.status).toBe("signed_in");
    if (outcome.status === "signed_in") {
      expect(outcome.user.uid).toBe("firebase-uid");
      expect(outcome.idTokenAvailable).toBe(true);
    }
    expect(authMethods.signInWithEmailAndPassword).toHaveBeenCalledWith(auth, "a@b.com", "password");
  });

  it("firebaseSignInWithEmailOutcome maps invalid credentials", async () => {
    (authMethods.signInWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/invalid-credential",
    });
    const outcome = await firebaseSignInWithEmailOutcome("a@b.com", "wrong");
    expect(outcome.status).toBe("invalid_credentials");
  });

  it("firebaseSignInWithEmailOutcome maps network failure to unavailable", async () => {
    (authMethods.signInWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/network-request-failed",
    });
    const outcome = await firebaseSignInWithEmailOutcome("a@b.com", "password");
    expect(outcome.status).toBe("firebase_unavailable");
  });

  it("firebaseSignInWithEmailOutcome returns firebase_unavailable without Auth", async () => {
    mockState.authAvailable = false;
    const outcome = await firebaseSignInWithEmailOutcome("a@b.com", "password");
    expect(outcome.status).toBe("firebase_unavailable");
  });

  it("firebaseSignInWithEmail returns user on success", async () => {
    const user = await firebaseSignInWithEmail("a@b.com", "password");
    expect(user?.uid).toBe("firebase-uid");
  });

  it("firebaseSignInWithEmail returns null on failure", async () => {
    (authMethods.signInWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/invalid-credential",
    });
    expect(await firebaseSignInWithEmail("a@b.com", "password")).toBeNull();
  });

  it("firebaseRegisterWithEmailOutcome registers and reports token + verification email", async () => {
    const outcome = await firebaseRegisterWithEmailOutcome("c@d.com", "password", "Name");
    expect(outcome.status).toBe("registered");
    if (outcome.status === "registered") {
      expect(outcome.user.uid).toBe("firebase-uid-2");
      expect(outcome.idTokenAvailable).toBe(true);
      expect(outcome.verificationEmailSent).toBe(true);
    }
    expect(authMethods.createUserWithEmailAndPassword).toHaveBeenCalledWith(auth, "c@d.com", "password");
    expect(authMethods.updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ uid: "firebase-uid-2" }),
      { displayName: "Name" },
    );
    expect(authMethods.sendEmailVerification).toHaveBeenCalled();
  });

  it("firebaseRegisterWithEmailOutcome reports email already in use without linking", async () => {
    (authMethods.createUserWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/email-already-in-use",
    });
    const outcome = await firebaseRegisterWithEmailOutcome("c@d.com", "password");
    expect(outcome.status).toBe("email_already_in_use");
    expect(authMethods.signInWithEmailAndPassword).not.toHaveBeenCalled();
    expect(authMethods.updateProfile).not.toHaveBeenCalled();
  });

  it("firebaseRegisterWithEmailOutcome reports Firebase unavailable without Auth", async () => {
    mockState.authAvailable = false;
    const outcome = await firebaseRegisterWithEmailOutcome("c@d.com", "password");
    expect(outcome.status).toBe("firebase_unavailable");
  });

  it("firebaseRegisterWithEmailOutcome reports weak-password failures", async () => {
    (authMethods.createUserWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/weak-password",
    });
    const outcome = await firebaseRegisterWithEmailOutcome("c@d.com", "short");
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") {
      expect(outcome.code).toBe("auth/weak-password");
    }
  });

  it("firebaseRegisterWithEmail keeps the legacy user-or-null contract", async () => {
    const user = await firebaseRegisterWithEmail("c@d.com", "password", "Name");
    expect(user?.uid).toBe("firebase-uid-2");
  });

  it("migrateExistingLocalAccountToFirebase rejects missing local proof", async () => {
    const outcome = await migrateExistingLocalAccountToFirebase("a@b.com", "password", "Name", {
      localPbkdf2Verified: false,
      otpVerified: true,
    });
    expect(outcome.status).toBe("proof_missing");
    expect(authMethods.createUserWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("migrateExistingLocalAccountToFirebase rejects missing OTP proof", async () => {
    const outcome = await migrateExistingLocalAccountToFirebase("a@b.com", "password", "Name", {
      localPbkdf2Verified: true,
      otpVerified: false,
    });
    expect(outcome.status).toBe("proof_missing");
    expect(authMethods.createUserWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("an existing local account has no Firebase identity until migration", () => {
    auth.currentUser = null;
    expect(hasFirebaseUserForEmail("legacy@example.com")).toBe(false);
    expect(getFirebaseCurrentUser()).toBeNull();
  });

  it("migrateExistingLocalAccountToFirebase creates the Firebase identity for a legacy local account", async () => {
    const outcome = await migrateExistingLocalAccountToFirebase("a@b.com", "password", "Name", {
      localPbkdf2Verified: true,
      otpVerified: true,
    });
    expect(outcome.status).toBe("migrated");
    if (outcome.status === "migrated") {
      expect(outcome.user.uid).toBe("firebase-uid-2");
      expect(outcome.idTokenAvailable).toBe(true);
      expect(outcome.verificationEmailSent).toBe(true);
    }
    expect(authMethods.createUserWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expect(authMethods.signInWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("migrateExistingLocalAccountToFirebase reports registration failures without linking", async () => {
    (authMethods.createUserWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/weak-password",
    });
    const outcome = await migrateExistingLocalAccountToFirebase("a@b.com", "short", "Name", {
      localPbkdf2Verified: true,
      otpVerified: true,
    });
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") {
      expect(outcome.code).toBe("auth/weak-password");
    }
    expect(authMethods.signInWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("migrateExistingLocalAccountToFirebase reports an existing Firebase account without auto-linking", async () => {
    (authMethods.createUserWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/email-already-in-use",
    });
    const outcome = await migrateExistingLocalAccountToFirebase("a@b.com", "password", "Name", {
      localPbkdf2Verified: true,
      otpVerified: true,
    });
    expect(outcome.status).toBe("email_already_in_use");
    expect(authMethods.signInWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("migrateExistingLocalAccountToFirebase reuses an active session after a partial registration", async () => {
    auth.currentUser = makeUser("a@b.com");
    const outcome = await migrateExistingLocalAccountToFirebase("A@B.COM", "password", "Name", {
      localPbkdf2Verified: true,
      otpVerified: true,
    });
    expect(outcome.status).toBe("migrated");
    expect(authMethods.createUserWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("migrateExistingLocalAccountToFirebase returns firebase_unavailable without Auth", async () => {
    mockState.authAvailable = false;
    const outcome = await migrateExistingLocalAccountToFirebase("a@b.com", "password", "Name", {
      localPbkdf2Verified: true,
      otpVerified: true,
    });
    expect(outcome.status).toBe("firebase_unavailable");
  });

  it("existing Firebase identity requires an explicit Firebase sign-in after email-already-in-use", async () => {
    (authMethods.createUserWithEmailAndPassword as Mock).mockRejectedValueOnce({
      code: "auth/email-already-in-use",
    });
    const migration = await migrateExistingLocalAccountToFirebase("a@b.com", "local-password", "Name", {
      localPbkdf2Verified: true,
      otpVerified: true,
    });
    expect(migration.status).toBe("email_already_in_use");

    const signIn = await firebaseSignInWithEmailOutcome("a@b.com", "firebase-password");
    expect(signIn.status).toBe("signed_in");
    expect(authMethods.signInWithEmailAndPassword).toHaveBeenCalledWith(
      auth,
      "a@b.com",
      "firebase-password",
    );
  });

  it("local login helper stays non-throwing when Firebase is unavailable", async () => {
    mockState.authAvailable = false;
    await expect(firebaseSignInWithEmail("a@b.com", "password")).resolves.toBeNull();
    expect(isFirebaseAuthReady()).toBe(false);
    expect(hasFirebaseUserForEmail("a@b.com")).toBe(false);
  });

  it("firebaseSignOut signs out", async () => {
    await firebaseSignOut();
    expect(authMethods.signOut).toHaveBeenCalled();
  });

  it("sendFirebasePasswordReset returns true on success", async () => {
    expect(await sendFirebasePasswordReset("A@B.COM")).toBe(true);
    expect(authMethods.sendPasswordResetEmail).toHaveBeenCalledWith(auth, "a@b.com");
  });

  it("sendFirebasePasswordReset returns false on failure", async () => {
    (authMethods.sendPasswordResetEmail as Mock).mockRejectedValueOnce(new Error("boom"));
    expect(await sendFirebasePasswordReset("a@b.com")).toBe(false);
  });

  it("restoreFirebaseAuthState resolves null", async () => {
    const user = await restoreFirebaseAuthState();
    expect(user).toBeNull();
  });

  it("configureFirebasePersistence does not throw", async () => {
    await expect(configureFirebasePersistence()).resolves.toBeUndefined();
  });

  it("getFirebaseTokenStatus distinguishes valid, offline, revoked, error, and unauthenticated", async () => {
    expect(await getFirebaseTokenStatus()).toEqual({ status: "unauthenticated" });

    auth.currentUser = makeUser();
    expect(await getFirebaseTokenStatus(false)).toMatchObject({
      status: "valid",
      token: "fake-id-token",
    });

    // Empty token must fail closed as error rather than offline.
    auth.currentUser = {
      ...makeUser(),
      getIdToken: vi.fn().mockResolvedValue(""),
    };
    expect(await getFirebaseTokenStatus(false)).toEqual({
      status: "error",
      code: "unknown",
    });

    // Only recognized network failure maps to offline.
    auth.currentUser = {
      ...makeUser(),
      getIdToken: vi.fn().mockRejectedValue({ code: "auth/network-request-failed" }),
    };
    expect(await getFirebaseTokenStatus(false)).toMatchObject({ status: "offline" });

    // Config, internal, rate-limit, and unknown errors must fail closed as error.
    for (const errCode of [
      "auth/internal-error",
      "auth/configuration-not-found",
      "auth/too-many-requests",
      "auth/unexpected-failure",
    ]) {
      auth.currentUser = {
        ...makeUser(),
        getIdToken: vi.fn().mockRejectedValue({ code: errCode }),
      };
      const expectedCode =
        errCode === "auth/unexpected-failure" ? "unknown" : errCode;
      expect(await getFirebaseTokenStatus(false)).toEqual({
        status: "error",
        code: expectedCode,
      });
    }

    auth.currentUser = makeUser();
    (authMethods.reload as Mock).mockRejectedValueOnce({ code: "auth/user-disabled" });
    expect(await getFirebaseTokenStatus(true)).toEqual({
      status: "revoked",
      code: "auth/user-disabled",
    });
    expect(isFirebaseSessionRevokedCode("auth/user-disabled")).toBe(true);
    expect(isFirebaseSessionRevokedCode("auth/network-request-failed")).toBe(false);
  });

  it("changeFirebasePassword reauthenticates and updates password safely", async () => {
    expect(await changeFirebasePassword("old", "new-password-123")).toMatchObject({
      ok: false,
    });

    auth.currentUser = makeUser();
    expect(await changeFirebasePassword("old", "new-password-123")).toEqual({ ok: true });
    expect(authMethods.reauthenticateWithCredential).toHaveBeenCalled();
    expect(authMethods.updatePassword).toHaveBeenCalledWith(auth.currentUser, "new-password-123");

    (authMethods.reauthenticateWithCredential as Mock).mockRejectedValueOnce({
      code: "auth/wrong-password",
    });
    expect(await changeFirebasePassword("wrong", "new-password-123")).toEqual({
      ok: false,
      code: "auth/wrong-password",
      message: "Your current password is incorrect.",
    });
  });
});
