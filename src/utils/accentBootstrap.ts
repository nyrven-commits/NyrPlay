export const ACCENT_STORAGE_KEY = 'nyrplay:accent';
const DEFAULT_ACCENT = '#7C3AED';

export function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '124, 58, 237';
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

export function tintHex(hex: string, mixWhite = 0.58): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '#D2BBFF';
  const r = Math.round(parseInt(full.slice(0, 2), 16) * (1 - mixWhite) + 255 * mixWhite);
  const g = Math.round(parseInt(full.slice(2, 4), 16) * (1 - mixWhite) + 255 * mixWhite);
  const b = Math.round(parseInt(full.slice(4, 6), 16) * (1 - mixWhite) + 255 * mixWhite);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function readSavedAccentHex(): string {
  try {
    const direct = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (direct && /^#[0-9a-fA-F]{3,6}$/.test(direct.trim())) {
      return direct.trim();
    }
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('nyrplay_v24_state')) continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { appearance?: { accentColor?: string } };
      const acc = parsed?.appearance?.accentColor;
      if (typeof acc === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(acc.trim())) {
        return acc.trim();
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ACCENT;
}

export function persistAccentHex(hex: string): void {
  if (!/^#[0-9a-fA-F]{3,6}$/.test(hex.trim())) return;
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, hex.trim());
  } catch {
    // ignore
  }
}

export function applyAccentCssVars(hex: string): void {
  if (typeof document === 'undefined') return;
  const raw = typeof hex === 'string' ? hex.trim() : '';
  const safeHex = /^#[0-9a-fA-F]{3}$|^#[0-9a-fA-F]{6}$/.test(raw) ? raw : DEFAULT_ACCENT;
  const rgb = hexToRgbTriplet(safeHex);
  const lightTint = tintHex(safeHex, 0.56);
  const root = document.documentElement;
  root.style.setProperty('--nyr-accent', safeHex);
  root.style.setProperty('--nyr-accent-rgb', rgb);
  root.style.setProperty('--nyr-accent-soft', lightTint);
  root.style.setProperty('--color-dark-primary-container', safeHex);
  root.style.setProperty('--color-dark-primary', lightTint);
}

export function applySavedAccentBeforeBoot(): void {
  const accent = readSavedAccentHex();
  applyAccentCssVars(accent);
}
