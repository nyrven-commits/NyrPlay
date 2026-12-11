import type { BadWordCategory } from './types';

const LEET: Record<string, string> = {
  '4': 'a',
  '1': 'i',
  '3': 'e',
  '0': 'o',
  '5': 's',
  '7': 't',
};
const LEET_RE = /[401357]/g;
const VOWELS = new Set('aiueo');

// Pairs of consonants that sound similar (voiced/unvoiced, nasal, etc.).
const SIMILAR_CONS = new Set([
  'g-k',
  'k-g',
  'd-t',
  't-d',
  'b-p',
  'p-b',
  'c-j',
  'j-c',
  'n-m',
  'm-n',
  's-z',
  'z-s',
  'f-v',
  'v-f',
]);

export interface BadWordEntry {
  word: string;
  category: BadWordCategory;
}

export interface BadwordsFilterOptions {
  entries: readonly BadWordEntry[];
  whitelist?: readonly string[];
  simThreshold?: number;
  consonantThreshold?: number;
}

export interface BadWordMatch {
  word: string;
  category: BadWordCategory;
  index: number;
}

export interface BadwordsAnalysis {
  text: string;
  words: number;
  badwords: string[];
  count: number;
  censored: string;
  locations: number[];
  matches: BadWordMatch[];
}

interface PreparedEntry {
  norm: string;
  cons: string;
  category: BadWordCategory;
  word: string;
}

/**
 * TypeScript port of badwords-main/index.js.
 *
 * Keeps the original normalize/leet/collapse/weighted-Levenshtein/consonant
 * matching and multi-word whitelist behavior. Adds a category tag per entry,
 * length buckets and a per-word cache so it is fast enough to run on every
 * chat message inside the browser.
 */
export class BadwordsFilter {
  private readonly simThreshold: number;
  private readonly consonantThreshold: number;
  private readonly exactSet = new Map<string, PreparedEntry>();
  private readonly entries: PreparedEntry[] = [];
  private readonly entriesByLength = new Map<number, PreparedEntry[]>();
  private readonly whitelistWords = new Set<string>();
  private readonly whitelistPhrases: string[][] = [];
  private readonly matchCache = new Map<string, PreparedEntry | null>();
  private readonly maxCacheSize = 6000;

  constructor(options: BadwordsFilterOptions) {
    this.simThreshold = options.simThreshold ?? 0.85;
    this.consonantThreshold = options.consonantThreshold ?? 0.85;

    const byNorm = new Map<string, PreparedEntry>();
    for (const entry of options.entries) {
      if (!entry?.word) continue;
      const norm = this.normalize(entry.word);
      if (!norm || norm.length <= 1 || byNorm.has(norm)) continue;
      const prepared: PreparedEntry = {
        norm,
        cons: this.consonants(norm),
        category: entry.category,
        word: entry.word,
      };
      byNorm.set(norm, prepared);
      this.entries.push(prepared);
      const bucket = this.entriesByLength.get(norm.length);
      if (bucket) bucket.push(prepared);
      else this.entriesByLength.set(norm.length, [prepared]);
    }
    this.exactSet = byNorm;

    for (const entry of options.whitelist ?? []) {
      const parts = entry
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (parts.length === 0) continue;
      if (parts.length > 1) {
        this.whitelistPhrases.push(parts);
      } else {
        this.whitelistWords.add(this.normalize(parts[0]));
      }
    }
  }

  normalize(value: string): string {
    if (!value) return '';
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .replace(LEET_RE, (character) => LEET[character] ?? character)
      .replace(/(.)\1+/g, '$1');
  }

  private consonants(value: string): string {
    return value.replace(/[aiueo]/g, '');
  }

  private substitutionCost(a: string, b: string): number {
    if (a === b) return 0;
    const aVowel = VOWELS.has(a);
    const bVowel = VOWELS.has(b);
    if (aVowel && bVowel) return 0.8;
    if (aVowel !== bVowel) return 1.2;
    if (SIMILAR_CONS.has(`${a}-${b}`)) return 0.5;
    return 1.2;
  }

  private similarity(a: string, b: string): number {
    const lengthA = a.length;
    const lengthB = b.length;
    if (!lengthA || !lengthB) return 0;

    let previous: number[] = [0];
    for (let j = 1; j <= lengthB; j += 1) {
      previous[j] = previous[j - 1] + (VOWELS.has(b[j - 1]) ? 0.6 : 1);
    }

    for (let i = 1; i <= lengthA; i += 1) {
      const deletionCost = VOWELS.has(a[i - 1]) ? 0.6 : 1;
      const current: number[] = [previous[0] + deletionCost];
      for (let j = 1; j <= lengthB; j += 1) {
        current[j] = Math.min(
          previous[j] + deletionCost,
          current[j - 1] + (VOWELS.has(b[j - 1]) ? 0.6 : 1),
          previous[j - 1] + this.substitutionCost(a[i - 1], b[j - 1])
        );
      }
      previous = current;
    }

    return 1 - previous[lengthB] / Math.max(lengthA, lengthB);
  }

  private whitelistedPositions(words: string[]): Set<number> {
    const positions = new Set<number>();
    const lower = words.map((word) => word.toLowerCase());
    for (const phrase of this.whitelistPhrases) {
      const phraseLength = phrase.length;
      for (let i = 0; i <= lower.length - phraseLength; i += 1) {
        if (phrase.every((phraseWord, offset) => lower[i + offset] === phraseWord)) {
          for (let offset = 0; offset < phraseLength; offset += 1) positions.add(i + offset);
        }
      }
    }
    return positions;
  }

  private findMatch(norm: string): PreparedEntry | null {
    if (!norm || norm.length <= 1) return null;
    if (this.whitelistWords.has(norm)) return null;

    const exact = this.exactSet.get(norm);
    if (exact) return exact;

    // Two-letter words are too short for fuzzy matching.
    if (norm.length <= 2) return null;

    const short = norm.length <= 4;
    const simThreshold = short ? 0.9 : this.simThreshold;
    const consonantThreshold = short ? 0.9 : this.consonantThreshold;
    const consonants = this.consonants(norm);

    // Only consider entries whose length is within 2 characters (same quick
    // reject as the original engine), instead of scanning the whole dictionary.
    for (let length = norm.length - 2; length <= norm.length + 2; length += 1) {
      const bucket = this.entriesByLength.get(length);
      if (!bucket) continue;
      for (const entry of bucket) {
        const sim = this.similarity(norm, entry.norm);
        if (consonants.length >= 3 && consonants === entry.cons && sim >= consonantThreshold) {
          return entry;
        }
        if (sim >= simThreshold) return entry;
      }
    }
    return null;
  }

  private matchWord(word: string): PreparedEntry | null {
    const norm = this.normalize(word);
    if (!norm) return null;
    if (this.matchCache.has(norm)) return this.matchCache.get(norm) ?? null;

    const match = this.findMatch(norm);
    if (this.matchCache.size >= this.maxCacheSize) this.matchCache.clear();
    this.matchCache.set(norm, match);
    return match;
  }

  private detect(text: string): { words: string[]; matches: BadWordMatch[] } {
    if (!text) return { words: [], matches: [] };
    const words = text.split(/\s+/).filter(Boolean);
    const whitelisted = this.whitelistedPositions(words);
    const matches: BadWordMatch[] = [];

    for (let index = 0; index < words.length; index += 1) {
      if (whitelisted.has(index)) continue;
      const match = this.matchWord(words[index]);
      if (match) {
        matches.push({ word: words[index], category: match.category, index });
      }
    }

    return { words, matches };
  }

  badwords(text: string): string[] {
    return this.detect(text).matches.map((match) => match.word);
  }

  matches(text: string): BadWordMatch[] {
    return this.detect(text).matches;
  }

  flag(text: string): boolean {
    return this.detect(text).matches.length > 0;
  }

  censor(text: string, replacement = '***'): string {
    if (!text) return text;
    const { matches } = this.detect(text);
    if (matches.length === 0) return text;

    const bad = new Set(matches.map((match) => match.index));
    const parts = text.split(/(\s+)/);
    let wordIndex = 0;
    return parts
      .map((part) => {
        if (!part || /^\s+$/.test(part)) return part;
        const next = bad.has(wordIndex) ? replacement : part;
        wordIndex += 1;
        return next;
      })
      .join('');
  }

  analyze(text: string): BadwordsAnalysis {
    if (!text) {
      return { text: '', words: 0, badwords: [], count: 0, censored: '', locations: [], matches: [] };
    }
    const { words, matches } = this.detect(text);
    return {
      text,
      words: words.length,
      badwords: matches.map((match) => match.word),
      count: matches.length,
      censored: this.censor(text),
      locations: matches.map((match) => match.index),
      matches,
    };
  }
}
