import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

interface SentEmail {
  to: string;
  subject: string;
  body: string;
  htmlBody: string;
}

interface OtpContext {
  otpEmailHtml(code: string, email: string, purpose: string): string;
  sendCode(email: string, purpose: string): { getContent(): string };
  verifyCode(email: string, purpose: string, code: string): { getContent(): string };
  doPost(e: { postData?: { contents?: string } }): { getContent(): string };
  recipientName(email: string): string;
  expirationMinutes(): number;
  productVersion(): string;
}

interface LockState {
  locked: boolean;
  tryLockCalls: number;
  releaseCalls: number;
  tryLockShouldSucceed: boolean;
  sentWhileLocked: boolean[];
}

interface LoadedOtp {
  context: OtpContext;
  sent: SentEmail[];
  properties: Map<string, string>;
  lockState: LockState;
  setMailError(err: Error | null): void;
}

function loadOtp(
  version: string | null = "9.9.9",
  random?: () => number,
): LoadedOtp {
  const source = readFileSync(resolve(process.cwd(), "scripts/google-otp/Code.gs"), "utf8");
  const properties = new Map<string, string>([["OTP_SECRET", "test-secret"]]);
  if (version !== null) properties.set("NYRPLAY_APP_VERSION", version);
  const sent: SentEmail[] = [];
  let mailError: Error | null = null;
  const lockState: LockState = {
    locked: false,
    tryLockCalls: 0,
    releaseCalls: 0,
    tryLockShouldSucceed: true,
    sentWhileLocked: [],
  };
  const math = Object.create(Math) as Math;
  if (random) math.random = random;

  const sandbox = {
    Math: math,
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          lockState.tryLockCalls += 1;
          if (!lockState.tryLockShouldSucceed || lockState.locked) {
            return false;
          }
          lockState.locked = true;
          return true;
        },
        releaseLock: () => {
          lockState.releaseCalls += 1;
          lockState.locked = false;
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => properties.get(key) ?? null,
        setProperty: (key: string, value: string) => {
          properties.set(key, value);
        },
        deleteProperty: (key: string) => {
          properties.delete(key);
        },
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest: (_algorithm: string, value: string) =>
        createHash("sha256").update(String(value)).digest(),
      base64Encode: (bytes: Uint8Array) => Buffer.from(bytes).toString("base64"),
    },
    MailApp: {
      sendEmail: (payload: SentEmail) => {
        lockState.sentWhileLocked.push(lockState.locked);
        if (mailError) throw mailError;
        sent.push(payload);
      },
    },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (text: string) => {
        const output = {
          getContent: () => text,
          setMimeType: () => output,
        };
        return output;
      },
    },
  };

  runInNewContext(source, sandbox, { filename: "Code.gs" });
  return {
    context: sandbox as unknown as OtpContext,
    sent,
    properties,
    lockState,
    setMailError: (err: Error | null) => {
      mailError = err;
    },
  };
}

function digitsFromHtml(html: string): string {
  return [...html.matchAll(/font-size:24px; font-weight:700; color:#FEF7FF;">(\d)<\/div>/g)]
    .map((match) => match[1])
    .join("");
}

function otpKey(email: string, purpose: string): string {
  const digest = createHash("sha256").update(`${email}|${purpose}`).digest();
  return `otp_${digest.toString("base64")}`;
}

function resultOf(response: { getContent(): string }): { ok: boolean; message: string } {
  return JSON.parse(response.getContent()) as { ok: boolean; message: string };
}

describe("NyrPlay OTP email", () => {
  it("renders the real six-digit code, recipient name, expiration and version", () => {
    const { context } = loadOtp();
    const html = context.otpEmailHtml("135790", "jane.doe+tag@example.com", "register");

    expect(digitsFromHtml(html)).toBe("135790");
    expect(html).toContain("Halo, Jane Doe Tag");
    expect(html).toContain("Berlaku selama <strong style=\"color:#F59E0B;\">5 menit</strong>");
    expect(html).toContain("v9.9.9 Desktop");
    expect(html).not.toContain("482910");
  });

  it("uses the configured expiration duration instead of a hardcoded value", () => {
    const { context } = loadOtp();
    expect(context.expirationMinutes()).toBe(5);
    expect(context.otpEmailHtml("000001", "a@example.com", "register")).toContain("5 menit");
  });

  it("sends the exact subject and a plain-text body with the same code", () => {
    const { context, sent } = loadOtp();
    const response = context.sendCode("jane.doe@example.com", "register");
    const result = JSON.parse(response.getContent()) as { ok: boolean; message: string };

    expect(result.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe("Kode Verifikasi OTP NyrPlay");
    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    expect(code).toMatch(/^\d{6}$/);
    expect(sent[0]?.body).toContain(code);
    expect(sent[0]?.body).toContain("5 menit");
    expect(sent[0]?.body).toContain("Jane Doe");
  });

  it("falls back to the product version when Apps Script has no override", () => {
    const { context } = loadOtp(null);
    expect(context.productVersion()).toBe("0.1.0");
    expect(context.otpEmailHtml("123456", "a@example.com", "register")).toContain("v0.1.0 Desktop");
  });

  it("escapes recipient input and keeps the email client-safe layout", () => {
    const { context } = loadOtp();
    const html = context.otpEmailHtml("123456", "<script>@example.com", "register");

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('role="presentation"');
    expect(html).toContain('width="560"');
    expect(html).toContain("max-width:560px");
    expect(html).not.toContain("@import");
    expect(html).not.toContain('rel="stylesheet"');
    expect(html.toLowerCase()).not.toContain("<script");
  });

  it("keeps purpose-specific Indonesian copy", () => {
    const { context } = loadOtp();
    expect(context.otpEmailHtml("123456", "a@example.com", "register")).toContain(
      "pada halaman registrasi",
    );
    expect(context.otpEmailHtml("123456", "a@example.com", "login")).toContain(
      "pada halaman masuk",
    );
  });
});

describe("NyrPlay OTP verification", () => {
  it("accepts the emailed code exactly once", () => {
    const { context, sent, properties } = loadOtp();
    context.sendCode("jane.doe@example.com", "register");
    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    expect(code).toMatch(/^\d{6}$/);

    const accepted = resultOf(
      context.verifyCode("jane.doe@example.com", "register", code),
    );
    expect(accepted).toEqual({ ok: true, message: "Code verified." });
    expect(properties.has(otpKey("jane.doe@example.com", "register"))).toBe(false);

    const reused = resultOf(
      context.verifyCode("jane.doe@example.com", "register", code),
    );
    expect(reused.ok).toBe(false);
    expect(reused.message).toBe("No code was requested for this email.");
  });

  it("rejects an incorrect code without creating an account or clearing the request", () => {
    const { context, sent, properties } = loadOtp();
    context.sendCode("jane.doe@example.com", "register");
    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    const wrong = code === "000000" ? "111111" : "000000";

    const rejected = resultOf(
      context.verifyCode("jane.doe@example.com", "register", wrong),
    );

    expect(rejected.ok).toBe(false);
    expect(rejected.message).toBe("Incorrect code. Try again.");
    const stored = JSON.parse(
      properties.get(otpKey("jane.doe@example.com", "register")) ?? "{}",
    ) as { attempts?: number };
    expect(stored.attempts).toBe(1);
  });

  it("rejects and clears an expired code even when the digits are correct", () => {
    const { context, sent, properties } = loadOtp();
    context.sendCode("jane.doe@example.com", "register");
    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    const key = otpKey("jane.doe@example.com", "register");
    const record = JSON.parse(properties.get(key) ?? "{}") as { expiresAt: number };
    record.expiresAt = Date.now() - 1;
    properties.set(key, JSON.stringify(record));

    const expired = resultOf(
      context.verifyCode("jane.doe@example.com", "register", code),
    );

    expect(expired.ok).toBe(false);
    expect(expired.message).toBe("Code expired. Request a new one.");
    expect(properties.has(key)).toBe(false);
  });

  it("rejects a malformed code before touching the stored request", () => {
    const { context, sent, properties } = loadOtp();
    context.sendCode("jane.doe@example.com", "register");
    const key = otpKey("jane.doe@example.com", "register");
    const before = properties.get(key);

    const malformed = resultOf(context.verifyCode("jane.doe@example.com", "register", "12ab"));

    expect(malformed.ok).toBe(false);
    expect(malformed.message).toBe("Enter the 6-digit code.");
    expect(properties.get(key)).toBe(before);
  });

  it("keeps register and login codes independent", () => {
    const codes = [111111, 222222];
    let next = 0;
    const { context, sent } = loadOtp("9.9.9", () => (codes[next++] + 0.5) / 1_000_000);
    context.sendCode("jane.doe@example.com", "register");
    const registerCode = digitsFromHtml(sent[0]?.htmlBody ?? "");
    context.sendCode("jane.doe@example.com", "login");
    const loginCode = digitsFromHtml(sent[1]?.htmlBody ?? "");

    expect(registerCode).toBe("111111");
    expect(loginCode).toBe("222222");

    const wrongPurpose = resultOf(
      context.verifyCode("jane.doe@example.com", "login", registerCode),
    );
    expect(wrongPurpose.ok).toBe(false);
    expect(wrongPurpose.message).toBe("Incorrect code. Try again.");

    const correct = resultOf(
      context.verifyCode("jane.doe@example.com", "login", loginCode),
    );
    expect(correct).toEqual({ ok: true, message: "Code verified." });
  });

  it("rejects invalid OTP purposes explicitly without defaulting to login", () => {
    const { context, properties, lockState } = loadOtp();
    context.sendCode("jane.doe@example.com", "login");
    const loginKey = otpKey("jane.doe@example.com", "login");
    const before = properties.get(loginKey);

    for (const badPurpose of ["", "reset", "admin", "REGISTER_ADMIN"]) {
      const postRes = resultOf(
        context.doPost({
          postData: {
            contents: JSON.stringify({
              action: "verify",
              email: "jane.doe@example.com",
              purpose: badPurpose,
              code: "123456",
            }),
          },
        }),
      );
      expect(postRes.ok).toBe(false);
      expect(postRes.message).toBe("Invalid verification purpose.");

      const sendRes = resultOf(context.sendCode("jane.doe@example.com", badPurpose));
      expect(sendRes.ok).toBe(false);
      expect(sendRes.message).toBe("Invalid verification purpose.");
    }

    expect(properties.get(loginKey)).toBe(before);
    expect(lockState.locked).toBe(false);
  });

  it("acquires and releases ScriptLock and does not hold the lock while sending email", () => {
    const { context, sent, lockState } = loadOtp();
    const sentRes = resultOf(context.sendCode("jane.doe@example.com", "register"));
    expect(sentRes.ok).toBe(true);
    expect(lockState.sentWhileLocked).toEqual([false]);
    expect(lockState.tryLockCalls).toBe(1);
    expect(lockState.releaseCalls).toBe(1);
    expect(lockState.locked).toBe(false);

    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    const verifyRes = resultOf(context.verifyCode("jane.doe@example.com", "register", code));
    expect(verifyRes.ok).toBe(true);
    expect(lockState.tryLockCalls).toBe(2);
    expect(lockState.releaseCalls).toBe(2);
    expect(lockState.locked).toBe(false);
  });

  it("cleans up stored OTP record when MailApp fails outside the lock", () => {
    const { context, properties, lockState, setMailError } = loadOtp();
    setMailError(new Error("SMTP quota exceeded"));

    const res = resultOf(context.sendCode("jane.doe@example.com", "register"));
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Could not send verification email.");
    expect(properties.has(otpKey("jane.doe@example.com", "register"))).toBe(false);
    expect(lockState.locked).toBe(false);
  });

  it("deletes the OTP record after exceeding MAX_OTP_ATTEMPTS", () => {
    const { context, sent, properties, lockState } = loadOtp();
    context.sendCode("jane.doe@example.com", "login");
    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    const wrong = code === "000000" ? "111111" : "000000";
    const key = otpKey("jane.doe@example.com", "login");

    for (let i = 0; i < 5; i += 1) {
      const attempt = resultOf(context.verifyCode("jane.doe@example.com", "login", wrong));
      expect(attempt.ok).toBe(false);
      expect(attempt.message).toBe("Incorrect code. Try again.");
    }

    const sixth = resultOf(context.verifyCode("jane.doe@example.com", "login", code));
    expect(sixth.ok).toBe(false);
    expect(sixth.message).toBe("Too many attempts. Request a new code.");
    expect(properties.has(key)).toBe(false);
    expect(lockState.locked).toBe(false);
  });

  it("fails safely when concurrent verification cannot acquire ScriptLock", () => {
    const { context, sent, properties, lockState } = loadOtp();
    context.sendCode("jane.doe@example.com", "register");
    const code = digitsFromHtml(sent[0]?.htmlBody ?? "");
    const key = otpKey("jane.doe@example.com", "register");

    // Simulate another request currently holding the script lock.
    lockState.locked = true;
    const busy = resultOf(context.verifyCode("jane.doe@example.com", "register", code));
    expect(busy.ok).toBe(false);
    expect(busy.message).toBe("Verification service is busy. Try again.");
    expect(properties.has(key)).toBe(true);

    // Once the first request finishes and releases the lock, verification proceeds once.
    lockState.locked = false;
    const firstWin = resultOf(context.verifyCode("jane.doe@example.com", "register", code));
    expect(firstWin).toEqual({ ok: true, message: "Code verified." });

    const secondReplay = resultOf(context.verifyCode("jane.doe@example.com", "register", code));
    expect(secondReplay.ok).toBe(false);
    expect(secondReplay.message).toBe("No code was requested for this email.");
    expect(lockState.locked).toBe(false);
  });
});
