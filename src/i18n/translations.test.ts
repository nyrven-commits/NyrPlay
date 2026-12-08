import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_OPTIONS,
  TRANSLATIONS,
  getSavedLanguage,
  normalizeLanguage,
  translate,
} from './translations';

describe('translations & i18n', () => {
  it('defaults to Bahasa Indonesia and validates language codes', () => {
    expect(normalizeLanguage(undefined)).toBe('id');
    expect(normalizeLanguage('unknown-lang')).toBe('id');
    expect(normalizeLanguage('en')).toBe('en');
    expect(getSavedLanguage()).toBe('id');
  });

  it('defines complete translation tables for all 10 supported languages', () => {
    expect(LANGUAGE_OPTIONS.length).toBe(10);
    const baseKeys = Object.keys(TRANSLATIONS.id);
    for (const opt of LANGUAGE_OPTIONS) {
      const table = TRANSLATIONS[opt.code];
      expect(table).toBeDefined();
      for (const k of baseKeys) {
        expect(typeof (table as Record<string, string>)[k]).toBe('string');
        expect((table as Record<string, string>)[k].length).toBeGreaterThan(0);
      }
    }
  });

  it('interpolates template variables cleanly', () => {
    const text = translate('en', 'lang.confirmDesc', { language: 'Japanese' });
    expect(text).toContain('Japanese');
    const badge = translate('id', 'home.topPlayedBadge', { rank: 1, plays: 12 });
    expect(badge).toContain('#1');
    expect(badge).toContain('12x');
  });
});
