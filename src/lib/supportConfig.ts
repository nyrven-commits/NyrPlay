export const SUPPORT_CONFIG = {
  qris: {
    name: 'QRIS',
    accountName: 'NYRVEN, FAWNID, Makanan',
    nmid: 'ID1025463457420',
  },
  sociabuzz: {
    name: 'SociaBuzz',
    url:
      (import.meta.env.VITE_SOCIABUZZ_URL as string | undefined)?.trim() ||
      'https://sociabuzz.com/nyrven/tribe',
  },
  paypal: {
    name: 'PayPal',
    accountName: 'MUHAMMAD SHEVA RADITYA',
    url:
      (import.meta.env.VITE_PAYPAL_URL as string | undefined)?.trim() ||
      'https://paypal.me/nyrven',
  },
  websiteUrl: 'https://nyrven.dev',
} as const;

/**
 * Appends `/<amount>USD` when using a standard `paypal.me/<handle>` link.
 * Hosted PayPal Donate URLs are returned as-is.
 */
export function buildPayPalDonationUrl(baseUrl: string, amountUsd?: number): string {
  const trimmed = baseUrl.trim();
  const cleanBase = trimmed.replace(/\/+$/, '');
  const isPayPalMeRoot = /^https?:\/\/(?:www\.)?paypal\.me\/[^/?#]+$/i.test(cleanBase);

  if (
    isPayPalMeRoot &&
    typeof amountUsd === 'number' &&
    Number.isFinite(amountUsd) &&
    amountUsd > 0
  ) {
    const normalized = Number.isInteger(amountUsd)
      ? String(amountUsd)
      : amountUsd.toFixed(2).replace(/\.?0+$/, '');
    return `${cleanBase}/${normalized}USD`;
  }

  return trimmed;
}

export function formatDisplayUrl(url: string): string {
  return url.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}
