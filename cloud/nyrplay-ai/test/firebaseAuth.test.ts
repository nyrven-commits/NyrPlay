import { describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { requireFirebaseAuth, verifyFirebaseIdToken } from "../src/middleware/firebaseAuth";

const env = { FIREBASE_PROJECT_ID: "demo-project" };

async function fixture() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "test-key";
  jwk.alg = "RS256";
  jwk.use = "sig";
  const key = createLocalJWKSet({ keys: [jwk] });
  const sign = async (claims: { issuer?: string; audience?: string; subject?: string; exp?: number; iat?: number } = {}, signingKey = privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(claims.issuer ?? `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`)
      .setAudience(claims.audience ?? env.FIREBASE_PROJECT_ID)
      .setSubject(claims.subject ?? "firebase-uid-123")
      .setIssuedAt(claims.iat ?? now - 5)
      .setExpirationTime(claims.exp ?? now + 300)
      .sign(signingKey);
  };
  return { key, sign, privateKey };
}

describe("Firebase authentication", () => {
  it("accepts a valid RS256 Firebase token", async () => {
    const { key, sign } = await fixture();
    const token = await sign();
    const user = await verifyFirebaseIdToken(token, env, key);
    expect(user.uid).toBe("firebase-uid-123");
  });

  it("rejects missing token", async () => {
    const { key } = await fixture();
    await expect(requireFirebaseAuth(new Request("https://worker.local", { method: "POST" }), env, key)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects invalid token", async () => {
    const { key } = await fixture();
    await expect(verifyFirebaseIdToken("not-a-jwt", env, key)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects invalid signature", async () => {
    const { key, sign } = await fixture();
    const other = await generateKeyPair("RS256");
    const token = await sign({}, other.privateKey);
    await expect(verifyFirebaseIdToken(token, env, key)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects expired token", async () => {
    const { key, sign } = await fixture();
    const now = Math.floor(Date.now() / 1000);
    const token = await sign({ iat: now - 3600, exp: now - 60 });
    await expect(verifyFirebaseIdToken(token, env, key)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects wrong issuer", async () => {
    const { key, sign } = await fixture();
    const token = await sign({ issuer: "https://securetoken.google.com/evil-project" });
    await expect(verifyFirebaseIdToken(token, env, key)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects wrong audience", async () => {
    const { key, sign } = await fixture();
    const token = await sign({ audience: "evil-project" });
    await expect(verifyFirebaseIdToken(token, env, key)).rejects.toMatchObject({ status: 401 });
  });

  it("does not trust UID in request body", async () => {
    const { key, sign } = await fixture();
    const token = await sign({ subject: "real-uid" });
    const request = new Request("https://worker.local/v1/ai/classify", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ uid: "admin", user_id: "admin", subject: "admin" }),
    });
    const user = await requireFirebaseAuth(request, env, key);
    expect(user.uid).toBe("real-uid");
  });
});
