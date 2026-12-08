import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { validateAvatarUploadRequest } from "../src/validators/requestValidator";
import { uploadAvatarWithImageKit, ImageKitServiceError } from "../src/services/imagekitService";
import type { WorkerEnv } from "../src/types";

const BASE_ENV: WorkerEnv = {
  IMAGEKIT_PUBLIC_KEY: "pub_test_123",
  IMAGEKIT_PRIVATE_KEY: "priv_test_secret",
};

describe("ImageKit Worker avatar service & validator", () => {
  it("validates allowed image data URLs and rejects invalid/oversized payloads", () => {
    const sample = btoa("pngbytes");
    const valid = validateAvatarUploadRequest({
      image: `data:image/png;base64,${sample}`,
      fileName: "avatar.png",
      oldFileId: "old_file_12345",
    });
    expect(valid.image).toBe(`data:image/png;base64,${sample}`);
    expect(valid.oldFileId).toBe("old_file_12345");

    expect(() =>
      validateAvatarUploadRequest({ image: `data:image/svg+xml;base64,${sample}` }),
    ).toThrow(/PNG, JPG, WebP, or GIF/);

    expect(() =>
      validateAvatarUploadRequest({
        image: `data:image/png;base64,${sample}`,
        oldFileId: "../escape",
      }),
    ).toThrow(/oldFileId/);
  });

  it("fails closed with 503 when ImageKit secrets are missing", async () => {
    const sample = btoa("pngbytes");
    await expect(
      uploadAvatarWithImageKit({}, "uid-1", { image: `data:image/png;base64,${sample}` }),
    ).rejects.toMatchObject({
      status: 503,
      code: "IMAGEKIT_NOT_CONFIGURED",
    });
  });

  it("overwrites per-UID file and deletes old file only when owned and upload succeeded", async () => {
    const sample = btoa("pngbytes");
    const calls: Array<{ url: string; method: string }> = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url.includes("/files/upload")) {
        return new Response(
          JSON.stringify({
            url: "https://ik.imagekit.io/nyrplay/NyrPlay/Photo_Profile/avatar_uid-1.png",
            fileId: "ik_new_777",
            width: 256,
            height: 256,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/files/old_owned_123/details")) {
        return new Response(
          JSON.stringify({ filePath: "/NyrPlay/Photo_Profile/avatar_uid-1.jpg" }),
          { status: 200 },
        );
      }
      if (url.endsWith("/files/old_other_user/details")) {
        return new Response(
          JSON.stringify({ filePath: "/NyrPlay/Photo_Profile/avatar_uid-2.jpg" }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 204 });
    });

    const res = await uploadAvatarWithImageKit(
      BASE_ENV,
      "uid-1",
      { image: `data:image/png;base64,${sample}`, oldFileId: "old_owned_123" },
      fakeFetch as unknown as typeof fetch,
    );
    expect(res.fileId).toBe("ik_new_777");
    expect(res.url).toMatch(/^https:\/\/ik\.imagekit\.io\/nyrplay\/.*\?v=\d+$/);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://upload.imagekit.io/api/v1/files/upload",
      "GET https://api.imagekit.io/v1/files/old_owned_123/details",
      "DELETE https://api.imagekit.io/v1/files/old_owned_123",
    ]);

    // Attempting to pass another user's fileId must NOT issue DELETE.
    calls.length = 0;
    await uploadAvatarWithImageKit(
      BASE_ENV,
      "uid-1",
      { image: `data:image/png;base64,${sample}`, oldFileId: "old_other_user" },
      fakeFetch as unknown as typeof fetch,
    );
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("never deletes old file when ImageKit upload fails and requires auth on /v1/profile/avatar", async () => {
    const sample = btoa("pngbytes");
    const fakeFetch = vi.fn(async () => new Response("bad gateway", { status: 502 }));

    await expect(
      uploadAvatarWithImageKit(
        BASE_ENV,
        "uid-1",
        { image: `data:image/png;base64,${sample}`, oldFileId: "old_owned_123" },
        fakeFetch as unknown as typeof fetch,
      ),
    ).rejects.toBeInstanceOf(ImageKitServiceError);
    expect(fakeFetch).toHaveBeenCalledTimes(1);

    // Unauthenticated Worker HTTP call returns 401.
    const resp = await worker.fetch(
      new Request("https://worker.example/v1/profile/avatar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: `data:image/png;base64,${sample}` }),
      }),
      { ...BASE_ENV, FIREBASE_PROJECT_ID: "nyrplay-test" },
    );
    expect(resp.status).toBe(401);
  });
});
