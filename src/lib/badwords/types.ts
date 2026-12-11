export const BADWORD_CATEGORIES = [
  'profanity',
  'hate_speech',
  'sexual',
  'violence',
  'harassment',
  'spam',
  'reserved',
] as const;

export type BadWordCategory = (typeof BADWORD_CATEGORIES)[number];

export const BADWORD_CATEGORY_LABELS: Record<BadWordCategory, string> = {
  profanity: 'kata kasar',
  hate_speech: 'ujaran kebencian',
  sexual: 'konten seksual',
  violence: 'kekerasan',
  harassment: 'pelecehan',
  spam: 'spam',
  reserved: 'kata terlarang/terreservasi',
};
