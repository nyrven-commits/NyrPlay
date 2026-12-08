import { describe, expect, it } from 'vitest';
import {
  ADMIN_EMAIL,
  LISTENING_TIERS,
  computeStreakDays,
  formatListeningDuration,
  isAdminEmail,
  localDateKey,
  resolveListeningTier,
} from './listeningTiers';

describe('listeningTiers', () => {
  it('progresses cleanly across all 9 tiers in order', () => {
    expect(LISTENING_TIERS.map((t) => t.label)).toEqual([
      'Bronze',
      'Silver',
      'Gold',
      'Platinum',
      'Diamond',
      'Master',
      'Pro',
      'GrandMaster',
      'GOD',
    ]);

    expect(resolveListeningTier(0).tier.label).toBe('Bronze');
    expect(resolveListeningTier(5 * 3600).tier.label).toBe('Silver');
    expect(resolveListeningTier(15 * 3600).tier.label).toBe('Gold');
    expect(resolveListeningTier(35 * 3600).tier.label).toBe('Platinum');
    expect(resolveListeningTier(75 * 3600).tier.label).toBe('Diamond');
    expect(resolveListeningTier(150 * 3600).tier.label).toBe('Master');
    expect(resolveListeningTier(300 * 3600).tier.label).toBe('Pro');
    expect(resolveListeningTier(600 * 3600).tier.label).toBe('GrandMaster');

    const god = resolveListeningTier(1200 * 3600);
    expect(god.tier.label).toBe('GOD');
    expect(god.nextTier).toBeNull();
    expect(god.progressPct).toBe(100);
  });

  it('assigns ADMIN crown status exclusively for nyrven.project@gmail.com', () => {
    expect(isAdminEmail(ADMIN_EMAIL)).toBe(true);
    expect(isAdminEmail('  NYRVEN.PROJECT@gmail.com ')).toBe(true);
    expect(isAdminEmail('user@example.com')).toBe(false);

    const adminRes = resolveListeningTier(120, 'nyrven.project@gmail.com');
    expect(adminRes.isAdmin).toBe(true);
    expect(adminRes.displayLabel).toBe('ADMIN');
    expect(adminRes.tier.label).toBe('Bronze');
  });

  it('computes consecutive daily streak and formats duration accurately', () => {
    const today = new Date();
    const d1 = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const d2 = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2);
    const map = {
      [localDateKey(today)]: 120,
      [localDateKey(d1)]: 300,
      [localDateKey(d2)]: 600,
    };
    expect(computeStreakDays(map)).toBe(3);

    expect(formatListeningDuration(7265, 'id')).toBe('2j 1m');
    expect(formatListeningDuration(7265, 'en')).toBe('2h 1m');
    expect(formatListeningDuration(185, 'id')).toBe('3m 5s');
  });
});
