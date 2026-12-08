import type { AppLanguage } from '../types/nyrplay';

export const ADMIN_EMAIL = 'nyrven.project@gmail.com';

export interface ListeningTierMeta {
  id:
    | 'bronze'
    | 'silver'
    | 'gold'
    | 'platinum'
    | 'diamond'
    | 'master'
    | 'pro'
    | 'grandmaster'
    | 'god';
  label:
    | 'Bronze'
    | 'Silver'
    | 'Gold'
    | 'Platinum'
    | 'Diamond'
    | 'Master'
    | 'Pro'
    | 'GrandMaster'
    | 'GOD';
  minHours: number;
  minSec: number;
  colorHex: string;
  bgTint: string;
  borderTint: string;
  glowTint: string;
  taglineId: string;
  taglineEn: string;
}

export const LISTENING_TIERS: ListeningTierMeta[] = [
  {
    id: 'bronze',
    label: 'Bronze',
    minHours: 0,
    minSec: 0,
    colorHex: '#D98A4E',
    bgTint: 'rgba(217, 138, 78, 0.16)',
    borderTint: 'rgba(217, 138, 78, 0.45)',
    glowTint: 'rgba(217, 138, 78, 0.25)',
    taglineId: 'Langkah pertama menikmati musik di NyrPlay',
    taglineEn: 'First step into the NyrPlay soundscape',
  },
  {
    id: 'silver',
    label: 'Silver',
    minHours: 5,
    minSec: 5 * 3600,
    colorHex: '#CBD5E1',
    bgTint: 'rgba(203, 213, 225, 0.16)',
    borderTint: 'rgba(203, 213, 225, 0.45)',
    glowTint: 'rgba(203, 213, 225, 0.24)',
    taglineId: 'Pendengar aktif yang mulai menemukan ritme favorit',
    taglineEn: 'Regular listener finding your groove',
  },
  {
    id: 'gold',
    label: 'Gold',
    minHours: 15,
    minSec: 15 * 3600,
    colorHex: '#FACC15',
    bgTint: 'rgba(250, 204, 21, 0.16)',
    borderTint: 'rgba(250, 204, 21, 0.48)',
    glowTint: 'rgba(250, 204, 21, 0.28)',
    taglineId: 'Penikmat musik setia dengan jam dengar solid',
    taglineEn: 'Dedicated listener with golden listening hours',
  },
  {
    id: 'platinum',
    label: 'Platinum',
    minHours: 35,
    minSec: 35 * 3600,
    colorHex: '#38BDF8',
    bgTint: 'rgba(56, 189, 248, 0.16)',
    borderTint: 'rgba(56, 189, 248, 0.48)',
    glowTint: 'rgba(56, 189, 248, 0.28)',
    taglineId: 'Eksplorasi musik lintas genre dengan kualitas tajam',
    taglineEn: 'Cross-genre explorer with crystal clarity',
  },
  {
    id: 'diamond',
    label: 'Diamond',
    minHours: 75,
    minSec: 75 * 3600,
    colorHex: '#60A5FA',
    bgTint: 'rgba(96, 165, 250, 0.18)',
    borderTint: 'rgba(96, 165, 250, 0.52)',
    glowTint: 'rgba(96, 165, 250, 0.34)',
    taglineId: 'Audio enthusiast dengan konsistensi luar biasa',
    taglineEn: 'Committed audiophile with sparkling consistency',
  },
  {
    id: 'master',
    label: 'Master',
    minHours: 150,
    minSec: 150 * 3600,
    colorHex: '#C084FC',
    bgTint: 'rgba(192, 132, 252, 0.18)',
    borderTint: 'rgba(192, 132, 252, 0.55)',
    glowTint: 'rgba(192, 132, 252, 0.34)',
    taglineId: 'Kurator suara berpengalaman di NyrPlay',
    taglineEn: 'Seasoned sonic curator across NyrPlay',
  },
  {
    id: 'pro',
    label: 'Pro',
    minHours: 300,
    minSec: 300 * 3600,
    colorHex: '#34D399',
    bgTint: 'rgba(52, 211, 153, 0.18)',
    borderTint: 'rgba(52, 211, 153, 0.55)',
    glowTint: 'rgba(52, 211, 153, 0.34)',
    taglineId: 'Pendengar pro yang hidup berdampingan dengan musik',
    taglineEn: 'Pro listener living inside every beat',
  },
  {
    id: 'grandmaster',
    label: 'GrandMaster',
    minHours: 600,
    minSec: 600 * 3600,
    colorHex: '#FB7185',
    bgTint: 'rgba(251, 113, 133, 0.18)',
    borderTint: 'rgba(251, 113, 133, 0.55)',
    glowTint: 'rgba(251, 113, 133, 0.35)',
    taglineId: 'Legenda komunitas dengan ratusan jam playback aktif',
    taglineEn: 'Community legend with hundreds of active hours',
  },
  {
    id: 'god',
    label: 'GOD',
    minHours: 1200,
    minSec: 1200 * 3600,
    colorHex: '#FDE047',
    bgTint: 'rgba(253, 224, 71, 0.2)',
    borderTint: 'rgba(253, 224, 71, 0.65)',
    glowTint: 'rgba(253, 224, 71, 0.42)',
    taglineId: 'Puncak tertinggi keabadian audiophile NyrPlay',
    taglineEn: 'The mythical apex of NyrPlay audiophiles',
  },
];

export const ADMIN_TIER_STYLE = {
  label: 'ADMIN',
  colorHex: '#FCD34D',
  bgTint: 'linear-gradient(135deg, rgba(28, 20, 8, 0.96), rgba(45, 30, 10, 0.96))',
  borderTint: 'rgba(245, 158, 11, 0.72)',
  glowTint: 'rgba(245, 158, 11, 0.32)',
};

export function isAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === ADMIN_EMAIL;
}

export interface ResolvedListeningTier {
  tier: ListeningTierMeta;
  isAdmin: boolean;
  displayLabel: string;
  nextTier: ListeningTierMeta | null;
  progressPct: number;
  remainingSec: number;
  totalSec: number;
  totalHours: number;
}

export function resolveListeningTier(
  totalListeningSec: number,
  email?: string | null
): ResolvedListeningTier {
  const safeSec = Math.max(0, Number.isFinite(totalListeningSec) ? Math.floor(totalListeningSec) : 0);
  const admin = isAdminEmail(email);

  let currentIndex = 0;
  for (let i = LISTENING_TIERS.length - 1; i >= 0; i -= 1) {
    if (safeSec >= LISTENING_TIERS[i].minSec) {
      currentIndex = i;
      break;
    }
  }

  const tier = LISTENING_TIERS[currentIndex];
  const nextTier = currentIndex < LISTENING_TIERS.length - 1 ? LISTENING_TIERS[currentIndex + 1] : null;
  const remainingSec = nextTier ? Math.max(0, nextTier.minSec - safeSec) : 0;
  const span = nextTier ? Math.max(1, nextTier.minSec - tier.minSec) : 1;
  const progressPct = nextTier
    ? Math.max(0, Math.min(100, ((safeSec - tier.minSec) / span) * 100))
    : 100;

  return {
    tier,
    isAdmin: admin,
    displayLabel: admin ? 'ADMIN' : tier.label,
    nextTier,
    progressPct,
    remainingSec,
    totalSec: safeSec,
    totalHours: safeSec / 3600,
  };
}

export function getTierMetaByName(name?: string | null): ListeningTierMeta {
  const normalized = (name || '').trim().toLowerCase();
  return (
    LISTENING_TIERS.find((item) => item.id === normalized || item.label.toLowerCase() === normalized) ??
    LISTENING_TIERS[0]
  );
}

export function sanitizeListeningTier(name?: string | null, allowAdmin = false): string {
  const normalized = (name || '').trim().toLowerCase();
  if (allowAdmin && normalized === 'admin') {
    return 'ADMIN';
  }
  const found = LISTENING_TIERS.find(
    (item) => item.id === normalized || item.label.toLowerCase() === normalized
  );
  return found ? found.label : LISTENING_TIERS[0].label;
}

export function localDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeStreakDays(dailyListeningSec: Record<string, number>): number {
  const map = dailyListeningSec || {};
  const today = new Date();
  const todayKey = localDateKey(today);
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (!((map[todayKey] ?? 0) > 0)) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streak = 0;
  for (let i = 0; i < 365; i += 1) {
    const k = localDateKey(cursor);
    if ((map[k] ?? 0) > 0) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export function formatListeningDuration(sec: number, lang: AppLanguage = 'id'): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const hUnit = lang === 'id' ? 'j' : 'h';

  if (hours > 0) {
    return `${hours}${hUnit} ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}
