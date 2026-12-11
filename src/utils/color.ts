export function normalizeHex(hex: string): string {
  const clean = String(hex ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase()}`;
  }
  return '#7C3AED';
}

export function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const a = normalizeHex(hexA).slice(1);
  const b = normalizeHex(hexB).slice(1);
  const rA = parseInt(a.slice(0, 2), 16);
  const gA = parseInt(a.slice(2, 4), 16);
  const bA = parseInt(a.slice(4, 6), 16);
  const rB = parseInt(b.slice(0, 2), 16);
  const gB = parseInt(b.slice(2, 4), 16);
  const bB = parseInt(b.slice(4, 6), 16);

  const mix = (c1: number, c2: number) =>
    Math.round(c1 * (1 - ratioB) + c2 * ratioB)
      .toString(16)
      .padStart(2, '0');
  return `#${mix(rA, rB)}${mix(gA, gB)}${mix(bA, bB)}`.toUpperCase();
}

export function getRelativeLuminance(hex: string): number {
  const clean = normalizeHex(hex).slice(1);
  const [r, g, b] = [0, 2, 4].map((idx) => {
    const channel = parseInt(clean.slice(idx, idx + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : Math.pow((channel + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isLightAccent(hex: string): boolean {
  return getRelativeLuminance(hex) > 0.21;
}

export function getOnAccentColor(hex: string): '#10091E' | '#FFFFFF' {
  return isLightAccent(hex) ? '#10091E' : '#FFFFFF';
}
