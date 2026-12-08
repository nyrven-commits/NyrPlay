import { describe, expect, it } from 'vitest';
import {
  AVATAR_COOLDOWN_MS,
  CHAT_COOLDOWN_MS,
  DISPLAY_NAME_COOLDOWN_MS,
  USERNAME_COOLDOWN_MS,
  formatCountdownMMSS,
  formatRemainingDurationId,
  getCooldownStatus,
  sanitizeHttpsUrl,
  sanitizeSafeText,
} from './profileCooldowns';
import { sanitizeListeningTier } from './listeningTiers';

describe('profileCooldowns & security sanitizers', () => {
  it('allows immediate action when no prior timestamp exists', () => {
    const now = 1_700_000_000_000;
    expect(getCooldownStatus(null, CHAT_COOLDOWN_MS, now)).toEqual({
      allowed: true,
      remainingMs: 0,
      unlockAtMs: now,
    });
    expect(getCooldownStatus(undefined, AVATAR_COOLDOWN_MS, now).allowed).toBe(true);
    expect(getCooldownStatus('', USERNAME_COOLDOWN_MS, now).allowed).toBe(true);
  });

  it('enforces exact 120s global chat cooldown boundaries', () => {
    const lastSent = 1_700_000_000_000;
    const mid = getCooldownStatus(lastSent, CHAT_COOLDOWN_MS, lastSent + 45_000);
    expect(mid.allowed).toBe(false);
    expect(mid.remainingMs).toBe(75_000);
    expect(formatCountdownMMSS(mid.remainingMs)).toBe('01:15');

    const unlocked = getCooldownStatus(lastSent, CHAT_COOLDOWN_MS, lastSent + 120_000);
    expect(unlocked.allowed).toBe(true);
    expect(unlocked.remainingMs).toBe(0);
    expect(formatCountdownMMSS(unlocked.remainingMs)).toBe('00:00');
  });

  it('enforces 7d photo, 14d display name, and 30d username cooldowns', () => {
    const baseIso = '2026-01-01T00:00:00.000Z';
    const baseMs = Date.parse(baseIso);

    // Avatar: 7 days
    expect(getCooldownStatus(baseIso, AVATAR_COOLDOWN_MS, baseMs + 6 * 86_400_000).allowed).toBe(false);
    expect(getCooldownStatus(baseIso, AVATAR_COOLDOWN_MS, baseMs + 7 * 86_400_000).allowed).toBe(true);

    // Display Name: 14 days
    const nameBlocked = getCooldownStatus(baseIso, DISPLAY_NAME_COOLDOWN_MS, baseMs + 10 * 86_400_000);
    expect(nameBlocked.allowed).toBe(false);
    expect(formatRemainingDurationId(nameBlocked.remainingMs)).toBe('4 hari');
    expect(getCooldownStatus(baseIso, DISPLAY_NAME_COOLDOWN_MS, baseMs + 14 * 86_400_000).allowed).toBe(true);

    // Username: 30 days
    expect(getCooldownStatus(baseIso, USERNAME_COOLDOWN_MS, baseMs + 29 * 86_400_000).allowed).toBe(false);
    expect(getCooldownStatus(baseIso, USERNAME_COOLDOWN_MS, baseMs + 30 * 86_400_000).allowed).toBe(true);
  });

  it('strips HTML brackets, script payloads, and control characters', () => {
    expect(sanitizeSafeText('<script>alert(1)</script>Hello', 100)).toBe('scriptalert(1)/scriptHello');
    expect(sanitizeSafeText('javascript:alert(1) test', 100)).toBe('alert(1) test');
    expect(sanitizeSafeText('data:text/html,<svg>', 100)).toBe(',svg');
    expect(sanitizeSafeText('  Valid_Name\u0007  ', 8)).toBe('Valid_Na');
  });

  it('accepts only safe https:// URLs and drops relative/unsafe URIs', () => {
    expect(sanitizeHttpsUrl('https://ik.imagekit.io/nyrplay/avatar.png?v=1')).toBe(
      'https://ik.imagekit.io/nyrplay/avatar.png?v=1'
    );
    expect(sanitizeHttpsUrl('http://example.com/a.png')).toBe('');
    expect(sanitizeHttpsUrl('/assets/logo.png')).toBe('');
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeHttpsUrl('data:image/png;base64,AAAA')).toBe('');
    expect(sanitizeHttpsUrl('https://example.com/<script>')).toBe('');
  });

  it('whitelists listening tiers and blocks ADMIN spoofing unless authorized', () => {
    expect(sanitizeListeningTier('Diamond', false)).toBe('Diamond');
    expect(sanitizeListeningTier('ADMIN', false)).toBe('Bronze');
    expect(sanitizeListeningTier('ADMIN', true)).toBe('ADMIN');
    expect(sanitizeListeningTier('<script>GOD</script>', false)).toBe('Bronze');
  });
});
