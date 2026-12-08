export const CHAT_COOLDOWN_MS = 120_000;
export const AVATAR_COOLDOWN_MS = 7 * 86_400_000;
export const DISPLAY_NAME_COOLDOWN_MS = 14 * 86_400_000;
export const USERNAME_COOLDOWN_MS = 30 * 86_400_000;

export interface CooldownStatus {
  allowed: boolean;
  remainingMs: number;
  unlockAtMs: number;
}

export function getCooldownStatus(
  lastChangedAt: string | number | null | undefined,
  cooldownMs: number,
  nowMs: number = Date.now()
): CooldownStatus {
  if (lastChangedAt === null || lastChangedAt === undefined || lastChangedAt === '') {
    return { allowed: true, remainingMs: 0, unlockAtMs: nowMs };
  }

  const parsedMs =
    typeof lastChangedAt === 'number'
      ? lastChangedAt
      : Date.parse(String(lastChangedAt));

  if (!Number.isFinite(parsedMs) || parsedMs <= 0) {
    return { allowed: true, remainingMs: 0, unlockAtMs: nowMs };
  }

  const unlockAtMs = parsedMs + cooldownMs;
  const remainingMs = Math.max(0, unlockAtMs - nowMs);
  return {
    allowed: remainingMs === 0,
    remainingMs,
    unlockAtMs,
  };
}

export function formatCountdownMMSS(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatRemainingDurationId(remainingMs: number): string {
  const safeMs = Math.max(0, remainingMs);
  if (safeMs <= 0) return '0 menit';
  const totalMinutes = Math.ceil(safeMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} jam ${minutes} menit` : `${hours} jam`;
  }
  return `${minutes} menit`;
}

/**
 * Strips HTML angle brackets, control characters, and dangerous URI schemes
 * to prevent stored XSS and script/HTML injection.
 */
export function sanitizeSafeText(value: string, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Accepts only valid https:// URLs up to 2048 chars and rejects local asset paths,
 * javascript: URIs, data: URIs, or angle brackets so Firestore/RTDB rules match cleanly.
 */
export function sanitizeHttpsUrl(value: string | null | undefined, maxLen = 2048): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return '';
  if (/[<>]/.test(trimmed)) return '';
  if (!/^https:\/\/[^\s"'<>]+$/i.test(trimmed)) return '';
  return trimmed;
}
