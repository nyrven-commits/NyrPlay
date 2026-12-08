import { describe, expect, it, vi, beforeEach, afterEach, type Mock } from "vitest";

type ResetFn = () => Promise<void>;
type GetIdTokenFn = (forceRefresh?: boolean) => Promise<string>;

const firebaseApp = {
  _isInitialized: false,
  name: "[DEFAULT]",
  options: {
    apiKey: "test-api-key",
    authDomain: "test-project.firebaseapp.com",
    projectId: "test-project",
  },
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
};

const auth = {
  currentUser: null as {
    uid: string;
    email: string;
    emailVerified?: boolean;
    reload?: ResetFn;
    getIdToken?: GetIdTokenFn;
  } | null,
  ...authMethods,
};

vi.mock("firebase/app", () => ({
  getApps: () => (firebaseApp._isInitialized ? [firebaseApp] : []),
  initializeApp: () => {
    firebaseApp._isInitialized = true;
    return firebaseApp;
  },
  getFirebaseApp: () => (firebaseApp._isInitialized ? firebaseApp : null),
}));

vi.mock("firebase/auth", () => ({
  getAuth: (_app: unknown) => (firebaseApp._isInitialized ? auth : null),
  createUserWithEmailAndPassword: (...args: unknown[]) => authMethods.createUserWithEmailAndPassword(...args),
  updateProfile: (...args: unknown[]) => authMethods.updateProfile(...args),
  sendEmailVerification: (...args: unknown[]) => authMethods.sendEmailVerification(...args),
  signOut: (...args: unknown[]) => authMethods.signOut(...args),
  sendPasswordResetEmail: (...args: unknown[]) => authMethods.sendPasswordResetEmail(...args),
  signInWithEmailAndPassword: (...args: unknown[]) => authMethods.signInWithEmailAndPassword(...args),
  reload: (...args: unknown[]) => authMethods.reload(...args),
  getIdToken: (...args: unknown[]) => authMethods.getIdToken(...args),
  setPersistence: vi.fn(),
  browserLocalPersistence: "local",
  inMemoryPersistence: "memory",
  onAuthStateChanged: vi.fn((_auth: unknown, listener: (user: unknown) => void) => {
    listener(null);
    return () => {};
  }),
}));

vi.mock("./firebase", () => ({
  getFirebaseApp: () => (firebaseApp._isInitialized ? firebaseApp : null),
  isFirebaseConfigured: () => true,
}));

import {
  isFirebaseSdkLoaded,
  isFirebaseAppInitialized,
  isFirebaseAuthAvailable,
  isFirebaseAuthStateObservable,
  isFirebaseUserAvailable,
  isFirebaseIdTokenAvailable,
  runFirebaseDiagnostic,
  firebaseDiagnosticMessage,
  type FirebaseDiagnosticError,
} from "./firebaseDiagnostic";

beforeEach(() => {
  vi.clearAllMocks();
  firebaseApp._isInitialized = false;
  auth.currentUser = null;
  (authMethods.reload as Mock).mockResolvedValue(undefined);
  (authMethods.getIdToken as Mock).mockResolvedValue("fake-id-token");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("firebaseDiagnostic", () => {
  describe("isFirebaseSdkLoaded", () => {
    it("returns true when firebase modules are available", () => {
      expect(isFirebaseSdkLoaded()).toBe(true);
    });
  });

  describe("isFirebaseAppInitialized", () => {
    it("returns false when app is not initialized", () => {
      expect(isFirebaseAppInitialized()).toBe(false);
    });

    it("returns true when app is initialized", () => {
      firebaseApp._isInitialized = true;
      expect(isFirebaseAppInitialized()).toBe(true);
    });
  });

  describe("isFirebaseAuthAvailable", () => {
    it("returns false when app is not initialized", () => {
      expect(isFirebaseAuthAvailable()).toBe(false);
    });

    it("returns true when app is initialized", () => {
      firebaseApp._isInitialized = true;
      expect(isFirebaseAuthAvailable()).toBe(true);
    });
  });

  describe("isFirebaseAuthStateObservable", () => {
    it("returns false when app is not initialized", () => {
      expect(isFirebaseAuthStateObservable()).toBe(false);
    });

    it("returns true when app is initialized", () => {
      firebaseApp._isInitialized = true;
      expect(isFirebaseAuthStateObservable()).toBe(true);
    });
  });

  describe("isFirebaseUserAvailable", () => {
    it("returns false when no user", () => {
      firebaseApp._isInitialized = true;
      expect(isFirebaseUserAvailable()).toBe(false);
    });

    it("returns true when user is available", () => {
      firebaseApp._isInitialized = true;
      auth.currentUser = { uid: "firebase-uid", email: "a@b.com" };
      expect(isFirebaseUserAvailable()).toBe(true);
    });  });

  describe("isFirebaseIdTokenAvailable", () => {
    it("returns false when no user", async () => {
      firebaseApp._isInitialized = true;
      expect(await isFirebaseIdTokenAvailable()).toBe(false);
    });

    it("returns true when user has token", async () => {
      firebaseApp._isInitialized = true;
      auth.currentUser = {
        uid: "firebase-uid",
        email: "a@b.com",
        reload: authMethods.reload,
        getIdToken: authMethods.getIdToken,
      };
      expect(await isFirebaseIdTokenAvailable()).toBe(true);
    });
  });

  describe("runFirebaseDiagnostic", () => {
    it("reports the SDK as loaded in the test environment", async () => {
      const result = await runFirebaseDiagnostic();
      expect(result.sdkLoaded).toBe(true);
    });

    it("returns app_not_initialized when app is not initialized", async () => {
      const result = await runFirebaseDiagnostic();
      expect(result.appCount).toBe(0);
      expect(result.appInitialized).toBe(false);
      expect(result.error).toBe("app_not_initialized");
    });

    it("returns full success when everything is configured", async () => {
      firebaseApp._isInitialized = true;
      auth.currentUser = {
        uid: "firebase-uid",
        email: "a@b.com",
        emailVerified: true,
        reload: authMethods.reload,
        getIdToken: authMethods.getIdToken,
      };
      const result = await runFirebaseDiagnostic();
      expect(result.sdkLoaded).toBe(true);
      expect(result.appCount).toBe(1);
      expect(result.appInitialized).toBe(true);
      expect(result.authAvailable).toBe(true);
      expect(result.authStateObservable).toBe(true);
      expect(result.userAvailable).toBe(true);
      expect(result.emailVerified).toBe(true);
      expect(result.idTokenAvailable).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it("reports emailVerified false for an unverified user", async () => {
      firebaseApp._isInitialized = true;
      auth.currentUser = {
        uid: "firebase-uid",
        email: "a@b.com",
        emailVerified: false,
        reload: authMethods.reload,
        getIdToken: authMethods.getIdToken,
      };
      const result = await runFirebaseDiagnostic();
      expect(result.userAvailable).toBe(true);
      expect(result.emailVerified).toBe(false);
      expect(result.idTokenAvailable).toBe(true);
    });
  });

  describe("firebaseDiagnosticMessage", () => {
    it("returns message for not_configured", () => {
      expect(firebaseDiagnosticMessage("not_configured")).toContain("Firebase");
    });

    it("returns message for sdk_not_loaded", () => {
      expect(firebaseDiagnosticMessage("sdk_not_loaded")).toContain("SDK");
    });

    it("returns message for app_not_initialized", () => {
      expect(firebaseDiagnosticMessage("app_not_initialized")).toContain("initialized");
    });

    it("returns message for auth_not_available", () => {
      expect(firebaseDiagnosticMessage("auth_not_available")).toContain("Authentication");
    });

    it("returns message for auth_state_unknown", () => {
      expect(firebaseDiagnosticMessage("auth_state_unknown")).toContain("observed");
    });

    it("returns message for user_not_available", () => {
      expect(firebaseDiagnosticMessage("user_not_available")).toContain("signed in");
    });

    it("returns message for token_unavailable", () => {
      expect(firebaseDiagnosticMessage("token_unavailable")).toContain("token");
    });

    it("returns message for unknown_error", () => {
      expect(firebaseDiagnosticMessage("unknown_error")).toContain("Firebase");
    });

    it("returns generic message for undefined", () => {
      expect(firebaseDiagnosticMessage(undefined as unknown as FirebaseDiagnosticError)).toContain("unknown");
    });
  });
});
