import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import type { FirebaseUser, WorkerEnv } from "../types";

const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let remoteJwkSet: ReturnType<typeof createRemoteJWKSet> | null = null;

export class AuthenticationError extends Error {
  status = 401;
  constructor(message = "Invalid or missing Firebase ID token") {
    super(message);
    this.name = "AuthenticationError";
  }
}

function firebaseJwkSet(): ReturnType<typeof createRemoteJWKSet> {
  remoteJwkSet ??= createRemoteJWKSet(new URL(FIREBASE_JWKS_URL), {
    cooldownDuration: 60_000,
    timeoutDuration: 10_000,
  });
  return remoteJwkSet;
}

function extractBearerToken(request: Request): string {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim() ?? "";
  if (!token) throw new AuthenticationError("Missing Firebase ID token");
  return token;
}

export async function verifyFirebaseIdToken(
  token: string,
  env: WorkerEnv,
  key?: JWTVerifyGetKey,
): Promise<FirebaseUser> {
  const projectId = (env.FIREBASE_PROJECT_ID ?? "").trim();
  if (!projectId) throw new AuthenticationError("Firebase project is not configured");
  if (!token) throw new AuthenticationError("Missing Firebase ID token");

  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(token, key ?? firebaseJwkSet(), {
      algorithms: ["RS256"],
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      clockTolerance: 60,
      maxTokenAge: 3600,
      requiredClaims: ["iss", "aud", "sub", "exp", "iat"],
      subject: undefined,
    });
    payload = verified.payload;
  } catch {
    throw new AuthenticationError("Invalid, expired, or incorrectly signed Firebase ID token");
  }

  const uid = typeof payload.sub === "string" ? payload.sub.trim() : "";
  if (!uid) throw new AuthenticationError("Firebase ID token has no subject");
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new AuthenticationError("Invalid token issuer");
  if (payload.aud !== projectId) throw new AuthenticationError("Invalid token audience");
  if (typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) throw new AuthenticationError("Expired token");
  if (typeof payload.iat !== "number" || payload.iat * 1000 > Date.now() + 60_000) throw new AuthenticationError("Invalid token issued-at");

  return {
    uid,
    email: typeof payload.email === "string" ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
  };
}

export async function requireFirebaseAuth(request: Request, env: WorkerEnv, key?: JWTVerifyGetKey): Promise<FirebaseUser> {
  const token = extractBearerToken(request);
  return verifyFirebaseIdToken(token, env, key);
}
