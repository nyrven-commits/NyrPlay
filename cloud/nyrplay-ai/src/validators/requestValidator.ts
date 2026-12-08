import type {
  AvatarUploadRequest,
  ClassifyRequest,
  RecommendationAssistRequest,
  RecommendationCandidate,
} from "../types";

export class InvalidRequest extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "InvalidRequest";
  }
}

export class PayloadTooLarge extends Error {
  status = 413;
  constructor(message = "Request payload too large") {
    super(message);
    this.name = "PayloadTooLarge";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, name: string, max = 300): string {
  if (typeof value !== "string") throw new InvalidRequest(`${name} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) throw new InvalidRequest(`${name} is required`);
  if (trimmed.length > max) throw new InvalidRequest(`${name} is too long`);
  return trimmed;
}

function optionalString(value: unknown, name: string, max = 300): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new InvalidRequest(`${name} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new InvalidRequest(`${name} is too long`);
  return trimmed || undefined;
}

function optionalNumber(value: unknown, name: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new InvalidRequest(`${name} must be a finite number`);
  if (value < min || value > max) throw new InvalidRequest(`${name} is out of range`);
  return value;
}

function stringArray(value: unknown, name: string, maxItems = 20, maxLen = 200): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new InvalidRequest(`${name} must be an array`);
  if (value.length > maxItems) throw new InvalidRequest(`${name} has too many items`);
  return value.map((item, i) => requiredString(item, `${name}[${i}]`, maxLen));
}

function candidate(value: unknown, name: string): RecommendationCandidate {
  if (!isRecord(value)) throw new InvalidRequest(`${name} must be an object`);
  return {
    trackId: requiredString(value.trackId, `${name}.trackId`, 200),
    title: requiredString(value.title, `${name}.title`, 300),
    artist: requiredString(value.artist, `${name}.artist`, 200),
    album: optionalString(value.album, `${name}.album`, 300),
    genre: optionalString(value.genre, `${name}.genre`, 100),
    plays: optionalNumber(value.plays, `${name}.plays`, 0, 10_000_000),
  };
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && Number(contentLength) > maxBytes) throw new PayloadTooLarge();
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) throw new InvalidRequest("Content-Type must be application/json");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new PayloadTooLarge();
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidRequest("Body must be valid JSON");
  }
}

export function validateClassifyRequest(value: unknown): ClassifyRequest {
  if (!isRecord(value)) throw new InvalidRequest("Body must be an object");
  return {
    title: requiredString(value.title, "title", 300),
    artist: requiredString(value.artist, "artist", 200),
    album: optionalString(value.album, "album", 300),
    durationSec: optionalNumber(value.durationSec, "durationSec", 0, 36_000),
    genre: optionalString(value.genre, "genre", 100),
    tags: optionalString(value.tags, "tags", 300),
    explicit: value.explicit === undefined
      ? undefined
      : typeof value.explicit === "boolean"
        ? value.explicit
        : (() => { throw new InvalidRequest("explicit must be a boolean"); })(),
    source: optionalString(value.source, "source", 100),
    year: optionalString(value.year, "year", 20),
  };
}

export function validateRecommendationAssistRequest(value: unknown): RecommendationAssistRequest {
  if (!isRecord(value)) throw new InvalidRequest("Body must be an object");
  if (!Array.isArray(value.candidates)) throw new InvalidRequest("candidates must be an array");
  if (value.candidates.length === 0) throw new InvalidRequest("candidates must not be empty");
  if (value.candidates.length > 100) throw new InvalidRequest("candidates has too many items");
  const candidates = value.candidates.map((item, i) => candidate(item, `candidates[${i}]`));
  if (value.userTracks !== undefined && value.userTracks !== null && !Array.isArray(value.userTracks)) {
    throw new InvalidRequest("userTracks must be an array");
  }
  const userTracks = Array.isArray(value.userTracks)
    ? value.userTracks.map((item, i) => candidate(item, `userTracks[${i}]`))
    : [];
  if (userTracks.length > 100) throw new InvalidRequest("userTracks has too many items");
  return {
    userTracks,
    candidates,
    favoriteGenres: stringArray(value.favoriteGenres, "favoriteGenres"),
    favoriteArtists: stringArray(value.favoriteArtists, "favoriteArtists"),
    recentPlays: stringArray(value.recentPlays, "recentPlays", 20, 200),
    limit: optionalNumber(value.limit, "limit", 1, 50) ?? 10,
  };
}

const DATA_URL_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i;
const IMAGEKIT_FILE_ID_RE = /^[A-Za-z0-9_-]{6,128}$/;
const MAX_AVATAR_DECODED_BYTES = 5 * 1024 * 1024;

export function validateAvatarUploadRequest(value: unknown): AvatarUploadRequest {
  if (!isRecord(value)) throw new InvalidRequest("Body must be an object");
  if (typeof value.image !== "string") throw new InvalidRequest("image must be a string");
  const rawImage = value.image.trim();
  const match = DATA_URL_IMAGE_RE.exec(rawImage);
  if (!match) {
    throw new InvalidRequest("image must be a base64 PNG, JPG, WebP, or GIF data URL");
  }
  const rawMime = match[1];
  const rawPayload = match[2];
  if (!rawMime || !rawPayload) {
    throw new InvalidRequest("image must be a base64 PNG, JPG, WebP, or GIF data URL");
  }
  const base64Clean = rawPayload.replace(/\s+/g, "");
  if (!base64Clean) {
    throw new InvalidRequest("image payload is empty");
  }
  // Reject non-canonical base64 payloads early and cap decoded byte size at 5 MB.
  let decodedLen = 0;
  try {
    decodedLen = atob(base64Clean).length;
  } catch {
    throw new InvalidRequest("image payload is not valid base64");
  }
  if (decodedLen === 0) throw new InvalidRequest("image payload is empty");
  if (decodedLen > MAX_AVATAR_DECODED_BYTES) {
    throw new InvalidRequest("image exceeds maximum size of 5 MB");
  }

  const fileName = optionalString(value.fileName, "fileName", 120);
  const oldFileId = optionalString(value.oldFileId, "oldFileId", 128);
  if (oldFileId && !IMAGEKIT_FILE_ID_RE.test(oldFileId)) {
    throw new InvalidRequest("oldFileId has an invalid format");
  }

  return {
    image: `data:image/${rawMime.toLowerCase()};base64,${base64Clean}`,
    fileName,
    oldFileId,
  };
}
