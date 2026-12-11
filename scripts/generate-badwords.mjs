// Generates src/lib/badwords/generatedDictionary.ts from the local
// bad-words-main (en/id categories) and badwords-main whitelist sources.
// Run: node scripts/generate-badwords.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const badWordsRoot = path.join(
  root,
  'bad-words-main (httpsgithub.comabaronbad-wordstreemain)',
  'bad-words-main'
);
const engineRoot = path.join(
  root,
  'badwords-main (httpsgithub.comkavionnbadwordstreemain)',
  'badwords-main'
);

const categories = [
  'profanity',
  'hate_speech',
  'sexual',
  'violence',
  'harassment',
  'spam',
  'reserved',
];

function cleanLine(line) {
  return line
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function readWords(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing dictionary file: ${filePath}`);
  }
  const words = [];
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const word = cleanLine(line);
    if (!word || word.startsWith('#')) continue;
    words.push(word);
  }
  return words;
}

function uniqueSorted(words) {
  return [...new Set(words)].sort((a, b) => a.localeCompare(b, 'en'));
}

const byCategory = {};
const stats = {};

for (const category of categories) {
  const merged = [];
  for (const lang of ['en', 'id']) {
    const file = path.join(badWordsRoot, lang, `${lang}.${category}.txt`);
    const words = readWords(file);
    stats[`${lang}.${category}`] = words.length;
    merged.push(...words);
  }
  byCategory[category] = uniqueSorted(merged);
  stats[`merged.${category}`] = byCategory[category].length;
}

const whitelistPath = path.join(engineRoot, 'whitelist.json');
const whitelist = JSON.parse(fs.readFileSync(whitelistPath, 'utf8'))
  .map(cleanLine)
  .filter(Boolean);
const uniqueWhitelist = [...new Set(whitelist)];

function formatArray(words, indent = '  ') {
  if (words.length === 0) return '[]';
  return `[\n${words.map((word) => `${indent}${JSON.stringify(word)},`).join('\n')}\n${indent.slice(2)}]`;
}

const lines = [
  '// AUTO-GENERATED FILE — do not edit by hand.',
  '// Regenerate with: node scripts/generate-badwords.mjs',
  '// Sources:',
  '//   bad-words-main/en/*.txt + id/*.txt (categorized word lists)',
  '//   badwords-main/whitelist.json (allowed words and multi-word phrases)',
  '',
  "import type { BadWordCategory } from './types';",
  '',
  'export const BADWORDS_BY_CATEGORY: Record<BadWordCategory, readonly string[]> = {',
];

for (const category of categories) {
  lines.push(`  ${category}: ${formatArray(byCategory[category], '    ')},`);
}

lines.push('};', '');
lines.push(`export const BADWORD_WHITELIST: readonly string[] = ${formatArray(uniqueWhitelist)};`, '');
lines.push(
  `export const BADWORD_DICTIONARY_STATS = ${JSON.stringify(stats, null, 2)} as const;`,
  ''
);

const outFile = path.join(root, 'src', 'lib', 'badwords', 'generatedDictionary.ts');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, lines.join('\n'), 'utf8');

const total = categories.reduce((sum, category) => sum + byCategory[category].length, 0);
console.log(`Wrote ${path.relative(root, outFile)} (${total} unique words, whitelist ${uniqueWhitelist.length}).`);
