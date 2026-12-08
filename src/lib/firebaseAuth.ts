import {
  EmailAuthProvider,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  type Auth,
  type Unsubscribe,
  type User,
  type UserCredential,
} from "firebase/auth";
import { getFirebaseApp } from "./firebase";

/** Sanitized Firebase failure categories. Never contains credentials or tokens. */
export type FirebaseAuthErrorCode =
  | "auth/email-already-in-use"
  | "auth/invalid-credential"
  | "auth/invalid-login-credentials"
  | "auth/user-not-found"
  | "auth/wrong-password"
  | "auth/network-request-failed"
  | "auth/too-many-requests"
  | "auth/operation-not-allowed"
  | "auth/weak-password"
  | "auth/user-disabled"
  | "auth/user-token-expired"
  | "auth/invalid-user-token"
  | "auth/requires-recent-login"
  | "auth/configuration-not-found"
  | "auth/internal-error"
  | "unknown";

export type FirebaseSignInOutcome =
  | { status: "signed_in"; user: User; idTokenAvailable: boolean }
  | { status: "invalid_credentials" }
  | { status: "firebase_unavailable" }
  | { status: "failed"; code: FirebaseAuthErrorCode };

export type FirebaseRegistrationOutcome =
  | {
      status: "registered";
      user: User;
      idTokenAvailable: boolean;
      verificationEmailSent: boolean;
    }
  | { status: "email_already_in_use" }
  | { status: "firebase_unavailable" }
  | { status: "failed"; code: FirebaseAuthErrorCode };

export type FirebaseMigrationOutcome =
  | {
      status: "migrated";
      user: User;
      idTokenAvailable: boolean;
      verificationEmailSent: boolean;
    }
  | { status: "email_already_in_use" }
  | { status: "firebase_unavailable" }
  | { status: "proof_missing" }
  | { status: "failed"; code: FirebaseAuthErrorCode };

/**
 * Proof contract for migration. The caller may only set both flags after
 * `api.checkCredentials` (local PBKDF2) and the existing OTP flow both succeed.
 * Firebase itself never verifies the local password; this flag is the boundary.
 */
export interface LocalAccountVerificationProof {
  localPbkdf2Verified: boolean;
  otpVerified: boolean;
}

const KNOWN_FIREBASE_AUTH_CODES = new Set<string>([
  "auth/email-already-in-use",
  "auth/invalid-credential",
  "auth/invalid-login-credentials",
  "auth/user-not-found",
  "auth/wrong-password",
  "auth/network-request-failed",
  "auth/too-many-requests",
  "auth/operation-not-allowed",
  "auth/weak-password",
  "auth/user-disabled",
  "auth/user-token-expired",
  "auth/invalid-user-token",
  "auth/requires-recent-login",
  "auth/configuration-not-found",
  "auth/internal-error",
]);

const REVOKED_SESSION_CODES = new Set<string>([
  "auth/user-disabled",
  "auth/user-token-expired",
  "auth/invalid-user-token",
  "auth/user-not-found",
]);

export type FirebaseTokenStatus =
  | { status: "valid"; token: string; user: User }
  | { status: "offline"; user: User }
  | { status: "revoked"; code: FirebaseAuthErrorCode }
  | { status: "error"; code: FirebaseAuthErrorCode }
  | { status: "unauthenticated" };

export function isFirebaseSessionRevokedCode(code: string): boolean {
  return REVOKED_SESSION_CODES.has(code);
}

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

const sameEmail = (left: string | null | undefined, right: string): boolean =>
  Boolean(left) && normalizeEmail(left as string) === normalizeEmail(right);

function firebaseErrorCode(error: unknown): FirebaseAuthErrorCode {
  const raw = (error as { code?: unknown } | null)?.code;
  return typeof raw === "string" && KNOWN_FIREBASE_AUTH_CODES.has(raw)
    ? (raw as FirebaseAuthErrorCode)
    : "unknown";
}

function logFirebaseCode(scope: string, code: FirebaseAuthErrorCode): void {
  // Codes only: never log emails, passwords, OTPs, UIDs, or tokens.
  console.error(`[NyrPlay Firebase ${scope}]`, code);
}

/** Firebase Auth is separate from NyrPlay local SQLite `nyrplay_session_token`. */
export function getFirebaseAuth(): Auth | null {
  try {
    const app = getFirebaseApp();
    return app ? getAuth(app) : null;
  } catch {
    // Broken or unavailable Firebase config must never break local NyrPlay auth.
    return null;
  }
}

/** True when Firebase configuration produced an Auth instance. */
export function isFirebaseAuthReady(): boolean {
  try {
    return getFirebaseAuth() !== null;
  } catch {
    return false;
  }
}

/** Firebase owns its own session persistence; no Firebase ID token is stored here. */
export async function configureFirebasePersistence(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch {
    // Restricted WebView storage must not lock out local NyrPlay authentication.
    await setPersistence(auth, inMemoryPersistence).catch(() => {});
  }
}

export function onFirebaseAuthStateChanged(listener: (user: User | null) => void): Unsubscribe {
  const auth = getFirebaseAuth();
  if (!auth) {
    listener(null);
    return () => {};
  }
  return onAuthStateChanged(auth, listener);
}

/** Restore current session and wait for Firebase to finish reading persisted state. */
export async function restoreFirebaseAuthState(): Promise<User | null> {
  const auth = getFirebaseAuth();
  if (!auth) return null;
  await configureFirebasePersistence();
  return new Promise((resolve) => {
    let unsubscribe: Unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
  });
}

export function getFirebaseCurrentUser(): User | null {
  return getFirebaseAuth()?.currentUser ?? null;
}

/** True only when the active Firebase session belongs to this email. */
export function hasFirebaseUserForEmail(email: string): boolean {
  const user = getFirebaseCurrentUser();
  return Boolean(user && sameEmail(user.email, email));
}

/** Fresh Firebase ID token. Never persisted; `nyrplay_session_token` is not accepted. */
export async function getFirebaseIdToken(forceRefresh = true): Promise<string | null> {
  const user = getFirebaseCurrentUser();
  if (!user) return null;
  try {
    if (forceRefresh) await reload(user);
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

/**
 * Inspect the current Firebase user token while distinguishing network/offline
 * failures from server-confirmed revoked or disabled accounts.
 */
export async function getFirebaseTokenStatus(forceRefresh = false): Promise<FirebaseTokenStatus> {
  const user = getFirebaseCurrentUser();
  if (!user) return { status: "unauthenticated" };
  try {
    if (forceRefresh) {
      await reload(user);
    }
    const token = await user.getIdToken(forceRefresh);
    if (!token) {
      return { status: "error", code: "unknown" };
    }
    return { status: "valid", token, user };
  } catch (error: unknown) {
    const code = firebaseErrorCode(error);
    if (isFirebaseSessionRevokedCode(code)) {
      logFirebaseCode("token-status", code);
      return { status: "revoked", code };
    }
    if (code === "auth/network-request-failed") {
      return { status: "offline", user };
    }
    logFirebaseCode("token-status", code);
    return { status: "error", code };
  }
}

async function hasUsableIdToken(): Promise<boolean> {
  const token = await getFirebaseIdToken(true);
  return Boolean(token);
}

/** Return null rather than falling back to local NyrPlay session tokens. */
export async function getWorkerBearerToken(): Promise<string | null> {
  const token = await getFirebaseIdToken(true);
  return token ? `Bearer ${token}` : null;
}

/**
 * Explicit Firebase sign-in. Used by the migration panel when the email already
 * has a Firebase identity; the user must provide that Firebase password.
 */
export async function firebaseSignInWithEmailOutcome(
  email: string,
  password: string,
): Promise<FirebaseSignInOutcome> {
  const auth = getFirebaseAuth();
  if (!auth) return { status: "firebase_unavailable" };
  try {
    await configureFirebasePersistence();
    const credential: UserCredential = await signInWithEmailAndPassword(
      auth,
      normalizeEmail(email),
      password,
    );
    const idTokenAvailable = await hasUsableIdToken();
    return { status: "signed_in", user: credential.user, idTokenAvailable };
  } catch (error: unknown) {
    const code = firebaseErrorCode(error);
    if (
      code === "auth/user-not-found" ||
      code === "auth/wrong-password" ||
      code === "auth/invalid-credential" ||
      code === "auth/invalid-login-credentials"
    ) {
      return { status: "invalid_credentials" };
    }
    if (code === "auth/network-request-failed") {
      return { status: "firebase_unavailable" };
    }
    logFirebaseCode("sign-in", code);
    return { status: "failed", code };
  }
}

/** Backward-compatible wrapper for callers that only need the user. */
export async function firebaseSignInWithEmail(email: string, password: string): Promise<User | null> {
  const outcome = await firebaseSignInWithEmailOutcome(email, password);
  return outcome.status === "signed_in" ? outcome.user : null;
}

/**
 * Explicit Firebase registration. Caller must already have OTP-verified the email
 * and verified local credentials before invoking. Never uses a client-provided UID
 * and never uses Firebase Admin credentials.
 */
export async function firebaseRegisterWithEmailOutcome(
  email: string,
  password: string,
  displayName?: string,
): Promise<FirebaseRegistrationOutcome> {
  const auth = getFirebaseAuth();
  if (!auth) return { status: "firebase_unavailable" };

  let credential: UserCredential;
  try {
    await configureFirebasePersistence();
    credential = await createUserWithEmailAndPassword(auth, normalizeEmail(email), password);
  } catch (error: unknown) {
    const code = firebaseErrorCode(error);
    if (code === "auth/email-already-in-use") {
      // Never sign in or link automatically. The UI must ask for the Firebase
      // password explicitly before accepting an existing identity.
      return { status: "email_already_in_use" };
    }
    if (code === "auth/network-request-failed") {
      return { status: "firebase_unavailable" };
    }
    logFirebaseCode("register", code);
    return { status: "failed", code };
  }

  // From this point the Firebase account exists and Firebase signed it in.
  // Profile/verification failures must not turn a created account into a
  // misleading "registration failed" result.
  if (displayName?.trim()) {
    await updateProfile(credential.user, { displayName: displayName.trim() }).catch(() => {});
  }
  const verificationEmailSent = await sendEmailVerification(credential.user)
    .then(() => true)
    .catch(() => false);
  const idTokenAvailable = await hasUsableIdToken();
  return {
    status: "registered",
    user: credential.user,
    idTokenAvailable,
    verificationEmailSent,
  };
}

/** Backward-compatible wrapper for callers that only need the user. */
export async function firebaseRegisterWithEmail(
  email: string,
  password: string,
  displayName?: string,
): Promise<User | null> {
  const outcome = await firebaseRegisterWithEmailOutcome(email, password, displayName);
  return outcome.status === "registered" ? outcome.user : null;
}

/**
 * Explicit migration for an existing local SQLite account after local PBKDF2 and
 * OTP verification. This never creates a second local account and never modifies
 * the SQLite row. `auth/email-already-in-use` is returned as a distinct outcome so
 * the UI can require an explicit Firebase sign-in with the Firebase password.
 */
export async function migrateExistingLocalAccountToFirebase(
  email: string,
  password: string,
  displayName: string | undefined,
  proof: LocalAccountVerificationProof,
): Promise<FirebaseMigrationOutcome> {
  if (!proof?.localPbkdf2Verified || !proof?.otpVerified) {
    return { status: "proof_missing" };
  }

  const auth = getFirebaseAuth();
  if (!auth) return { status: "firebase_unavailable" };

  // Retry after a partial attempt: an active Firebase session for this email
  // already proves Firebase ownership; reuse it instead of registering again.
  const current = auth.currentUser;
  if (current && sameEmail(current.email, email)) {
    const idTokenAvailable = await hasUsableIdToken();
    return {
      status: "migrated",
      user: current,
      idTokenAvailable,
      verificationEmailSent: false,
    };
  }

  const registration = await firebaseRegisterWithEmailOutcome(email, password, displayName);
  if (registration.status === "registered") {
    return {
      status: "migrated",
      user: registration.user,
      idTokenAvailable: registration.idTokenAvailable,
      verificationEmailSent: registration.verificationEmailSent,
    };
  }
  if (registration.status === "email_already_in_use") {
    return { status: "email_already_in_use" };
  }
  if (registration.status === "firebase_unavailable") {
    return { status: "firebase_unavailable" };
  }
  return { status: "failed", code: registration.code };
}

/** Best-effort Firebase sign-out; caller must also clear local session. */
export async function firebaseSignOut(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  await signOut(auth).catch(() => {});
}

/** Clear any active Firebase session that does not match the target email. */
export async function clearForeignFirebaseSession(email: string): Promise<void> {
  if (getFirebaseCurrentUser() && !hasFirebaseUserForEmail(email)) {
    await firebaseSignOut();
  }
}

/** Re-authenticate with current Firebase password and update to a new password. */
export async function changeFirebasePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: true } | { ok: false; code: FirebaseAuthErrorCode; message: string }> {
  const user = getFirebaseCurrentUser();
  if (!user || !user.email) {
    return {
      ok: false,
      code: "unknown",
      message: "Sign in with your Firebase account before changing your password.",
    };
  }
  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
    return { ok: true };
  } catch (error: unknown) {
    const code = firebaseErrorCode(error);
    if (
      code === "auth/wrong-password" ||
      code === "auth/invalid-credential" ||
      code === "auth/invalid-login-credentials"
    ) {
      return { ok: false, code, message: "Your current password is incorrect." };
    }
    if (code === "auth/weak-password") {
      return { ok: false, code, message: "Choose a stronger password (at least 8 characters)." };
    }
    if (code === "auth/network-request-failed") {
      return {
        ok: false,
        code,
        message: "You appear to be offline. Connect to the internet to update your password.",
      };
    }
    if (code === "auth/requires-recent-login") {
      return {
        ok: false,
        code,
        message: "Please sign in again before changing your password.",
      };
    }
    logFirebaseCode("change-password", code);
    return { ok: false, code, message: "Could not update password. Try again." };
  }
}

/** Firebase password reset is separate; local SQLite PBKDF2 recovery is separate. */
export async function sendFirebasePasswordReset(email: string): Promise<boolean> {
  const auth = getFirebaseAuth();
  if (!auth) return false;
  try {
    await sendPasswordResetEmail(auth, normalizeEmail(email));
    return true;
  } catch (error: unknown) {
    const code = firebaseErrorCode(error);
    logFirebaseCode("reset", code);
    return false;
  }
}
