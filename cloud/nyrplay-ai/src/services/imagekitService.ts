import type { AvatarUploadRequest, AvatarUploadResponse, WorkerEnv } from "../types";

const UPLOAD_URL = "https://upload.imagekit.io/api/v1/files/upload";
const FILE_API_BASE = "https://api.imagekit.io/v1/files";
const PROFILE_FOLDER = "/NyrPlay/Photo_Profile";
const UPLOAD_TIMEOUT_MS = 25_000;
const DELETE_TIMEOUT_MS = 8_000;

const MIME_EXT_MAP: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export class ImageKitServiceError extends Error {
  readonly status: number;
  readonly code: "IMAGEKIT_NOT_CONFIGURED" | "IMAGEKIT_UPLOAD_ERROR";

  constructor(
    message: string,
    status = 502,
    code: "IMAGEKIT_NOT_CONFIGURED" | "IMAGEKIT_UPLOAD_ERROR" = "IMAGEKIT_UPLOAD_ERROR",
  ) {
    super(message);
    this.name = "ImageKitServiceError";
    this.status = status;
    this.code = code;
  }
}

function safeOwnerSegment(uid: string): string {
  const cleaned = uid.trim().replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  if (!cleaned) {
    throw new ImageKitServiceError("Authenticated UID is required", 400);
  }
  return cleaned;
}

function basicAuthHeader(privateKey: string): string {
  return `Basic ${btoa(`${privateKey}:`)}`;
}

function decodeBase64DataUrl(dataUrl: string): { buffer: ArrayBuffer; mime: string; ext: string } {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) {
    throw new ImageKitServiceError("Invalid image payload", 400);
  }
  const header = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1).replace(/\s+/g, "");
  const mime = header.split(";")[0]?.replace(/^data:/i, "").trim().toLowerCase() ?? "";
  const ext = MIME_EXT_MAP[mime];
  if (!ext) {
    throw new ImageKitServiceError("Unsupported image format", 400);
  }
  let binary: string;
  try {
    binary = atob(payload);
  } catch {
    throw new ImageKitServiceError("Invalid base64 image data", 400);
  }
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { buffer, mime, ext };
}

function isOwnedAvatarPath(filePath: string, safeUid: string): boolean {
  if (filePath.startsWith(`${PROFILE_FOLDER}/avatar_`)) {
    return filePath.startsWith(`${PROFILE_FOLDER}/avatar_${safeUid}.`);
  }
  return filePath.startsWith("/nyrplay/avatars/");
}

async function deleteOldAvatarIfOwned(
  privateKey: string,
  oldFileId: string,
  safeUid: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DELETE_TIMEOUT_MS);
  const auth = basicAuthHeader(privateKey);
  try {
    const detailsResp = await fetchImpl(`${FILE_API_BASE}/${encodeURIComponent(oldFileId)}/details`, {
      method: "GET",
      headers: { Authorization: auth, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!detailsResp.ok) return;
    const details = (await detailsResp.json().catch(() => null)) as { filePath?: unknown } | null;
    const filePath = typeof details?.filePath === "string" ? details.filePath : "";
    if (!isOwnedAvatarPath(filePath, safeUid)) return;

    await fetchImpl(`${FILE_API_BASE}/${encodeURIComponent(oldFileId)}`, {
      method: "DELETE",
      headers: { Authorization: auth, Accept: "application/json" },
      signal: controller.signal,
    });
  } catch {
    // Cleanup is best-effort; never fail an already succeeded upload.
  } finally {
    clearTimeout(timer);
  }
}

export async function uploadAvatarWithImageKit(
  env: WorkerEnv,
  ownerUid: string,
  request: AvatarUploadRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<AvatarUploadResponse> {
  const publicKey = (env.IMAGEKIT_PUBLIC_KEY ?? "").trim();
  const privateKey = (env.IMAGEKIT_PRIVATE_KEY ?? "").trim();
  if (!publicKey || !privateKey) {
    throw new ImageKitServiceError(
      "ImageKit is not configured on Cloudflare Worker.",
      503,
      "IMAGEKIT_NOT_CONFIGURED",
    );
  }

  const safeUid = safeOwnerSegment(ownerUid);
  const { buffer, mime, ext } = decodeBase64DataUrl(request.image);
  const targetName = `avatar_${safeUid}.${ext}`;

  const form = new FormData();
  form.append("publicKey", publicKey);
  form.append("fileName", targetName);
  form.append("folder", PROFILE_FOLDER);
  form.append("useUniqueFileName", "false");
  form.append("overwriteFile", "true");
  form.append("file", new Blob([buffer], { type: mime }), targetName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  let uploadData: Record<string, unknown>;
  try {
    const response = await fetchImpl(UPLOAD_URL, {
      method: "POST",
      headers: {
        Authorization: basicAuthHeader(privateKey),
        Accept: "application/json",
      },
      body: form,
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ImageKitServiceError(
        `ImageKit upload rejected (HTTP ${response.status})`,
        response.status >= 400 && response.status < 500 ? 400 : 502,
      );
    }
    try {
      uploadData = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ImageKitServiceError("ImageKit returned malformed JSON", 502);
    }
  } catch (error) {
    if (error instanceof ImageKitServiceError) throw error;
    if ((error as Error)?.name === "AbortError") {
      throw new ImageKitServiceError("ImageKit upload timed out", 504);
    }
    throw new ImageKitServiceError("Could not reach ImageKit", 502);
  } finally {
    clearTimeout(timer);
  }

  const rawUrl = typeof uploadData.url === "string" ? uploadData.url.trim() : "";
  if (!rawUrl) {
    throw new ImageKitServiceError("ImageKit did not return an image URL", 502);
  }
  const newFileId = typeof uploadData.fileId === "string" ? uploadData.fileId.trim() : "";
  const oldFileId = (request.oldFileId ?? "").trim();
  if (oldFileId && oldFileId !== newFileId) {
    await deleteOldAvatarIfOwned(privateKey, oldFileId, safeUid, fetchImpl);
  }

  const sep = rawUrl.includes("?") ? "&" : "?";
  const versionedUrl = `${rawUrl}${sep}v=${Math.floor(Date.now() / 1000)}`;
  return {
    url: versionedUrl,
    fileId: newFileId,
    ...(typeof uploadData.width === "number" ? { width: uploadData.width } : {}),
    ...(typeof uploadData.height === "number" ? { height: uploadData.height } : {}),
  };
}
