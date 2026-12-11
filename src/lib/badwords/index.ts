import { BadwordsFilter, type BadWordEntry } from './engine';
import { BADWORD_WHITELIST, BADWORDS_BY_CATEGORY } from './generatedDictionary';
import {
  BADWORD_CATEGORIES,
  BADWORD_CATEGORY_LABELS,
  type BadWordCategory,
} from './types';

export type { BadWordCategory } from './types';
export type { BadWordMatch } from './engine';

function buildEntries(categories: readonly BadWordCategory[]): BadWordEntry[] {
  const entries: BadWordEntry[] = [];
  for (const category of categories) {
    for (const word of BADWORDS_BY_CATEGORY[category]) {
      entries.push({ word, category });
    }
  }
  return entries;
}

let identityFilter: BadwordsFilter | null = null;
let chatFilter: BadwordsFilter | null = null;

/** Names, usernames and passwords: every category, including reserved words. */
function getIdentityFilter(): BadwordsFilter {
  if (!identityFilter) {
    identityFilter = new BadwordsFilter({
      entries: buildEntries(BADWORD_CATEGORIES),
      whitelist: BADWORD_WHITELIST,
    });
  }
  return identityFilter;
}

/** Global chat: every category except reserved (admin/support remain usable). */
function getChatFilter(): BadwordsFilter {
  if (!chatFilter) {
    chatFilter = new BadwordsFilter({
      entries: buildEntries(BADWORD_CATEGORIES.filter((category) => category !== 'reserved')),
      whitelist: BADWORD_WHITELIST,
    });
  }
  return chatFilter;
}

export interface BadWordViolation {
  category: BadWordCategory;
  categoryLabel: string;
  matchCount: number;
  message: string;
}

function inspect(
  value: string,
  subject: 'display name' | 'username' | 'password',
  suggestion: string
): BadWordViolation | null {
  const text = typeof value === 'string' ? value : '';
  if (!text.trim()) return null;

  const matches = getIdentityFilter().matches(text);
  if (matches.length === 0) return null;

  const category = matches[0].category;
  const categoryLabel = BADWORD_CATEGORY_LABELS[category];
  return {
    category,
    categoryLabel,
    matchCount: matches.length,
    message: `${subject} mengandung ${categoryLabel} yang tidak diperbolehkan. ${suggestion}`,
  };
}

export function inspectDisplayName(value: string): BadWordViolation | null {
  return inspect(value, 'display name', 'Silakan pilih nama lain.');
}

export function inspectUsername(value: string): BadWordViolation | null {
  return inspect(value, 'username', 'Silakan pilih username lain.');
}

export function inspectPassword(value: string): BadWordViolation | null {
  return inspect(value, 'password', 'Gunakan password yang lebih aman.');
}

export interface ChatCensorResult {
  text: string;
  censoredCount: number;
  categories: BadWordCategory[];
}

export function censorChatMessage(value: string): ChatCensorResult {
  const text = typeof value === 'string' ? value : '';
  if (!text) return { text, censoredCount: 0, categories: [] };

  const analysis = getChatFilter().analyze(text);
  const categories = [...new Set(analysis.matches.map((match) => match.category))];
  return {
    text: analysis.censored,
    censoredCount: analysis.count,
    categories,
  };
}

export function containsChatBadWords(value: string): boolean {
  return getChatFilter().flag(value);
}
