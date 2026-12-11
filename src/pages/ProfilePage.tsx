import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DatePicker } from '../components/DateTimePickers';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { LiquidImage } from '../components/Shimmer';
import { TierBadge } from '../components/TierBadge';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { IMAGES } from '../data/catalog';
import { uploadAvatar } from '../lib/api';
import { formatListeningDuration, localDateKey } from '../utils/listeningTiers';
import {
  AVATAR_COOLDOWN_MS,
  DISPLAY_NAME_COOLDOWN_MS,
  USERNAME_COOLDOWN_MS,
  formatRemainingDurationId,
  getCooldownStatus,
  sanitizeSafeText,
} from '../utils/profileCooldowns';
import {
  checkCloudUsernameAvailable,
  claimCloudUsername,
  releaseCloudUsername,
} from '../lib/firebaseService';
import { checkUsernameAvailability, claimUsername, releaseUsername } from '../lib/desktop';
import { changeFirebasePassword } from '../lib/firebaseAuth';
import { inspectDisplayName, inspectPassword, inspectUsername } from '../lib/badwords';

function buildListeningCurve(
  range: '7d' | '30d' | '1y',
  dailyMap: Record<string, number>,
  anchorDate: Date
) {
  const buckets: { label: string; hours: number }[] = [];

  if (range === '7d') {
    for (let offset = 6; offset >= 0; offset -= 1) {
      const d = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() - offset);
      const key = localDateKey(d);
      const sec = dailyMap[key] ?? 0;
      const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });
      buckets.push({ label: dayLabel, hours: Number((sec / 3600).toFixed(2)) });
    }
  } else if (range === '30d') {
    for (let wk = 4; wk >= 0; wk -= 1) {
      let sumSec = 0;
      for (let dIdx = 0; dIdx < 6; dIdx += 1) {
        const d = new Date(
          anchorDate.getFullYear(),
          anchorDate.getMonth(),
          anchorDate.getDate() - (wk * 6 + dIdx)
        );
        sumSec += dailyMap[localDateKey(d)] ?? 0;
      }
      buckets.push({
        label: wk === 0 ? 'Current' : `W-${wk}`,
        hours: Number((sumSec / 3600).toFixed(2)),
      });
    }
  } else {
    for (let mOff = 5; mOff >= 0; mOff -= 1) {
      const target = new Date(anchorDate.getFullYear(), anchorDate.getMonth() - mOff, 1);
      const prefix = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
      let sumSec = 0;
      for (const [k, v] of Object.entries(dailyMap)) {
        if (k.startsWith(prefix)) sumSec += v;
      }
      buckets.push({
        label: target.toLocaleDateString('en-US', { month: 'short' }),
        hours: Number((sumSec / 3600).toFixed(2)),
      });
    }
  }

  const maxH = Math.max(0.25, ...buckets.map((b) => b.hours));
  let peakIndex = 0;
  buckets.forEach((b, idx) => {
    if (b.hours >= buckets[peakIndex].hours) peakIndex = idx;
  });

  const width = 600;
  const baseline = 148;
  const topPad = 24;
  const usableH = baseline - topPad;

  const pts = buckets.map((b, idx) => {
    const x = buckets.length > 1 ? Math.round((idx / (buckets.length - 1)) * width) : 0;
    const ratio = b.hours / maxH;
    const y = Math.round(baseline - ratio * usableH);
    return { x, y, hours: b.hours, label: b.label };
  });

  const line = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const area = `${line} L${width},156 L0,156 Z`;
  const peakHours = buckets[peakIndex]?.hours ?? 0;
  const peakLabel = buckets[peakIndex]?.label ?? '';
  const totalRangeHours = buckets.reduce((acc, b) => acc + b.hours, 0);

  return {
    subtitle:
      totalRangeHours > 0
        ? `Active playback • Peak ${peakHours.toFixed(1)}h (${peakLabel})`
        : 'Active playback curve fills automatically as you listen',
    area,
    line,
    points: pts,
    peak: { cx: pts[peakIndex]?.x ?? 0, cy: pts[peakIndex]?.y ?? baseline },
    labels: buckets.map((b, idx) =>
      idx === peakIndex && b.hours > 0 ? `${b.label} (${b.hours.toFixed(1)}h)` : b.label
    ),
    peakIndex,
  };
}

const AVATAR_CHOICES = [
  IMAGES.avatarNyrven,
  IMAGES.albumLostInDreams,
  IMAGES.albumNeonLights,
  IMAGES.albumEclipse,
  IMAGES.heroAnime,
];

const VIBES: ('Late Night Synth' | 'Focus Flow' | 'Morning Coffee' | 'Audiophile Pure')[] = [
  'Late Night Synth',
  'Focus Flow',
  'Morning Coffee',
  'Audiophile Pure',
];

export const ProfilePage: React.FC = () => {
  const {
    profile,
    updateProfile,
    tracks,
    favoriteIds,
    playHistory,
    cloudTaste,
    recommendationInsights,
    navigate,
    totalListeningSec,
    dailyListeningSec,
    resolvedTier,
    setActiveModal,
    appearance,
    t,
    pushToast,
    logout,
    authMode,
    firebaseUid,
    hasUnlinkedLegacyAccount,
    linkLegacyAccount,
  } = useNyrPlay();

  const tasteSummary = useMemo(() => {
    const trackMap = new Map(tracks.map((tr) => [tr.id, tr]));
    const bucketCounts = new Map<string, number>();
    const artistCounts = new Map<string, { name: string; score: number; cover: string; artistId: string }>();

    const recordItem = (tr: (typeof tracks)[number] | undefined, weight: number) => {
      if (!tr) return;
      const bucket = (tr.genre || tr.category || 'Official Musik').trim();
      bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + weight);
      const aName = (tr.artist || '').trim();
      if (aName) {
        const key = aName.toLowerCase();
        const curr = artistCounts.get(key);
        if (curr) {
          curr.score += weight;
          if (!curr.cover && tr.cover) curr.cover = tr.cover;
        } else {
          artistCounts.set(key, {
            name: aName,
            score: weight,
            cover: tr.cover || '',
            artistId: tr.artistId || '',
          });
        }
      }
    };

    for (const id of favoriteIds) recordItem(trackMap.get(id), 3);
    for (const id of playHistory) recordItem(trackMap.get(id), 2);
    for (const tr of tracks) {
      if (tr.plays > 0) recordItem(tr, Math.min(5, tr.plays));
    }

    if (bucketCounts.size === 0 && cloudTaste?.genreWeights) {
      for (const [g, w] of Object.entries(cloudTaste.genreWeights)) {
        bucketCounts.set(g, w);
      }
    }
    if (bucketCounts.size === 0 && cloudTaste?.topGenres) {
      cloudTaste.topGenres.forEach((g, idx) => bucketCounts.set(g, Math.max(1, 5 - idx)));
    }
    if (artistCounts.size === 0 && recommendationInsights?.topArtists?.length) {
      for (const art of recommendationInsights.topArtists) {
        artistCounts.set(art.name.toLowerCase(), {
          name: art.name,
          score: art.weight,
          cover: art.cover || '',
          artistId: art.id,
        });
      }
    }
    if (artistCounts.size === 0 && cloudTaste?.topArtists?.length) {
      cloudTaste.topArtists.forEach((name, idx) => {
        artistCounts.set(name.toLowerCase(), {
          name,
          score: Math.max(1, 5 - idx),
          cover: '',
          artistId: '',
        });
      });
    }

    const totalScore = Array.from(bucketCounts.values()).reduce((sum, val) => sum + val, 0);
    const barClasses = ['bg-dark-primary-container', 'bg-lavender-glow', 'bg-dark-secondary-container', 'bg-dark-outline'];
    const bars = Array.from(bucketCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name, val], idx) => ({
        name,
        pct: totalScore > 0 ? Math.max(4, Math.round((val / totalScore) * 100)) : 0,
        cls: barClasses[idx % barClasses.length],
      }));

    const topArtist = Array.from(artistCounts.values()).sort((a, b) => b.score - a.score)[0] ?? null;
    const avgBpmTracks = playHistory
      .map((id) => trackMap.get(id)?.bpm ?? 0)
      .filter((bpm) => bpm > 0);
    const avgBpm =
      avgBpmTracks.length > 0
        ? Math.round(avgBpmTracks.reduce((a, b) => a + b, 0) / avgBpmTracks.length)
        : 0;

    return { bars, topArtist, avgBpm };
  }, [tracks, favoriteIds, playHistory, cloudTaste, recommendationInsights]);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isOffline = authMode === 'offline';

  const avatarCooldown = useMemo(
    () => getCooldownStatus(profile.avatarUpdatedAt, AVATAR_COOLDOWN_MS, nowMs),
    [profile.avatarUpdatedAt, nowMs]
  );
  const nameCooldown = useMemo(
    () => getCooldownStatus(profile.nameUpdatedAt, DISPLAY_NAME_COOLDOWN_MS, nowMs),
    [profile.nameUpdatedAt, nowMs]
  );
  const usernameCooldown = useMemo(
    () => getCooldownStatus(profile.usernameUpdatedAt, USERNAME_COOLDOWN_MS, nowMs),
    [profile.usernameUpdatedAt, nowMs]
  );

  useEffect(() => {
    if (avatarCooldown.allowed && nameCooldown.allowed && usernameCooldown.allowed) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [avatarCooldown.allowed, nameCooldown.allowed, usernameCooldown.allowed]);

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    if (isOffline) {
      pushToast('Offline Mode', 'Connect to the internet to update your profile photo.', 'warning');
      return;
    }
    if (!avatarCooldown.allowed) {
      const waitMsg = `Foto profil hanya dapat diganti 1x per 7 hari. Tunggu ${formatRemainingDurationId(avatarCooldown.remainingMs)}.`;
      setAvatarError(waitMsg);
      pushToast('Batas Ganti Foto Profil', waitMsg, 'warning');
      return;
    }
    if (!file.type.startsWith('image/')) {
      setAvatarError('Choose an image file.');
      return;
    }
    setAvatarError('');
    setUploadingAvatar(true);
    try {
      const result = await uploadAvatar(file, profile.avatarFileId);
      updateProfile({
        avatar: result.url,
        ...(result.fileId ? { avatarFileId: result.fileId } : {}),
      });
      pushToast('Profile Photo Updated', 'Foto profil diperbarui dan tersinkron ke cloud.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not upload the photo.';
      setAvatarError(message);
      pushToast('Upload Foto Gagal', message, 'error');
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const [chartRange, setChartRange] = useState<'7d' | '30d' | '1y'>('7d');
  const [inspectDate, setInspectDate] = useState<Date>(() => new Date());

  const [nameInput, setNameInput] = useState(profile.name);
  const [usernameInput, setUsernameInput] = useState(profile.username);
  const [bioInput, setBioInput] = useState(profile.bio);

  useEffect(() => {
    setNameInput(profile.name);
    setUsernameInput(profile.username);
    setBioInput(profile.bio);
  }, [profile.name, profile.username, profile.bio]);

  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [legacyPwd, setLegacyPwd] = useState('');
  const [legacyBusy, setLegacyBusy] = useState(false);

  const chart = useMemo(
    () => buildListeningCurve(chartRange, dailyListeningSec, inspectDate),
    [chartRange, dailyListeningSec, inspectDate]
  );

  const todaySec = dailyListeningSec[localDateKey()] ?? 0;

  const weekActivityDots = useMemo(() => {
    const now = new Date();
    // Monday=0..Sunday=6
    const dayIdx = (now.getDay() + 6) % 7;
    const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    return labels.map((letter, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dayIdx - i));
      const active = (dailyListeningSec[localDateKey(d)] ?? 0) > 0;
      const isToday = i === dayIdx;
      return { letter, active, isToday };
    });
  }, [dailyListeningSec]);

  const handleCycleAvatar = () => {
    if (isOffline) {
      pushToast('Offline Mode', 'Profile editing is unavailable while offline.', 'warning');
      return;
    }
    if (!avatarCooldown.allowed) {
      pushToast(
        'Batas Ganti Foto Profil',
        `Foto profil hanya dapat diganti 1x per 7 hari. Tunggu ${formatRemainingDurationId(avatarCooldown.remainingMs)}.`,
        'warning'
      );
      return;
    }
    const idx = AVATAR_CHOICES.indexOf(profile.avatar);
    const next = AVATAR_CHOICES[(idx + 1) % AVATAR_CHOICES.length];
    updateProfile({ avatar: next });
    pushToast('Avatar Updated', 'Your profile image has been refreshed.', 'info');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline) {
      pushToast('Offline Mode', 'Profile editing is unavailable while offline.', 'warning');
      return;
    }
    if (/[<>]|javascript\s*:/i.test(`${nameInput} ${usernameInput} ${bioInput}`)) {
      pushToast('Karakter Tidak Diizinkan', 'Karakter < > atau skrip berbahaya dilarang.', 'error');
      return;
    }
    const cleanName = sanitizeSafeText(nameInput, 120) || profile.name;
    const cleanBio = sanitizeSafeText(bioInput, 500);
    const rawUsername = sanitizeSafeText(usernameInput, 64) || profile.username || '@nyrven.dev';
    const newUsername = rawUsername.startsWith('@') ? rawUsername : `@${rawUsername}`;
    const normalizedNew = newUsername.startsWith('@') ? newUsername.slice(1) : newUsername;
    const currentUsername = profile.username.startsWith('@') ? profile.username.slice(1) : profile.username;

    const nameChanged = cleanName !== sanitizeSafeText(profile.name, 120);
    const usernameChanged = newUsername !== profile.username;

    if (nameChanged) {
      const violation = inspectDisplayName(cleanName);
      if (violation) {
        pushToast('Display Name Ditolak', violation.message, 'warning');
        return;
      }
    }
    if (usernameChanged) {
      const violation = inspectUsername(normalizedNew);
      if (violation) {
        pushToast('Username Ditolak', violation.message, 'warning');
        return;
      }
    }

    if (nameChanged && !nameCooldown.allowed) {
      pushToast(
        'Batas Ganti Display Name',
        `Display name hanya bisa diganti 1x per 14 hari. Tunggu ${formatRemainingDurationId(nameCooldown.remainingMs)}.`,
        'warning'
      );
      return;
    }
    if (usernameChanged && !usernameCooldown.allowed) {
      pushToast(
        'Batas Ganti Username',
        `Username hanya bisa diganti 1x per 30 hari. Tunggu ${formatRemainingDurationId(usernameCooldown.remainingMs)}.`,
        'warning'
      );
      return;
    }

    // Check username availability if changed (cloud Firestore first, then local guard)
    if (normalizedNew !== currentUsername) {
      if (firebaseUid && !isOffline) {
        const cloudAvailable = await checkCloudUsernameAvailable(normalizedNew, firebaseUid);
        if (cloudAvailable === false) {
          pushToast('Username Taken', 'Username sudah dipakai atau format tidak valid.', 'error');
          return;
        }
      }
      const available = await checkUsernameAvailability(normalizedNew);
      if (available === false) {
        pushToast('Username Taken', 'This username is already in use. Please choose another.', 'error');
        return;
      }
      if (firebaseUid && !isOffline) {
        const claimed = await claimCloudUsername(normalizedNew, firebaseUid, newUsername);
        if (!claimed) {
          pushToast('Username Unavailable', 'Could not claim username in cloud.', 'warning');
          return;
        }
        await releaseCloudUsername(currentUsername, firebaseUid);
      }
      await releaseUsername(currentUsername);
      await claimUsername(normalizedNew);
    }

    updateProfile({
      ...(nameChanged ? { name: cleanName } : {}),
      ...(usernameChanged ? { username: newUsername } : {}),
      bio: cleanBio,
    });
    pushToast('Profile Saved', 'Display identity updated across NyrPlay.', 'success');
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdBusy) return;
    if (authMode === 'offline') {
      pushToast('Offline Mode', 'Connect to the internet to update your Firebase password.', 'warning');
      return;
    }
    if (!oldPwd) {
      pushToast('Current Password Required', 'Enter your current Firebase password.', 'warning');
      return;
    }
    if (newPwd.length < 8) {
      pushToast('Password Too Short', 'Enter at least 8 characters for your new password.', 'warning');
      return;
    }
    const passwordViolation = inspectPassword(newPwd);
    if (passwordViolation) {
      pushToast('Password Ditolak', passwordViolation.message, 'warning');
      return;
    }
    if (newPwd !== confirmPwd) {
      pushToast('Passwords Do Not Match', 'Confirm password must match your new password.', 'error');
      return;
    }
    setPwdBusy(true);
    try {
      const result = await changeFirebasePassword(oldPwd, newPwd);
      if (!result.ok) {
        pushToast('Password Update Failed', result.message, 'error');
        return;
      }
      setOldPwd('');
      setNewPwd('');
      setConfirmPwd('');
      pushToast('Password Updated', 'Your Firebase account password has been changed.', 'success');
    } finally {
      setPwdBusy(false);
    }
  };

  const handleLinkLegacy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (legacyBusy || !legacyPwd) return;
    setLegacyBusy(true);
    try {
      const res = await linkLegacyAccount(legacyPwd);
      if (!res.ok) {
        pushToast('Legacy Link Failed', res.error || 'Could not link legacy local account.', 'error');
        return;
      }
      setLegacyPwd('');
      pushToast('Legacy Account Linked', 'Your prior local NyrPlay account is now linked to your Firebase profile.', 'success');
    } finally {
      setLegacyBusy(false);
    }
  };

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[6.5rem] pb-10 flex flex-col gap-7">
      {/* Fixed Top Header Bar */}
      <FixedPageHeader className="flex flex-wrap items-center justify-between gap-gutter-lg">
        <div className="min-w-0">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {t('nav.profile')}
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
            {profile.username} • {t('profile.tierGuideHint')}
          </p>
        </div>

        <div className="flex items-center gap-gutter-md">
          <WindowHeaderControls />
        </div>
      </FixedPageHeader>

      {/* Profile Hero Identity + Fire Streak + Listening Hours */}
      <motion.section
        initial={{ opacity: 0, y: 18, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        className="p-gutter-xl rounded-xl liquid-glass border border-white/15 grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-center"
      >
        <div className="xl:col-span-7 flex items-center gap-gutter-lg min-w-0">
          <div className="relative shrink-0">
            <LiquidImage
              src={profile.avatar}
              alt={profile.name}
              wrapperClassName="w-24 h-24 rounded-full border-2 border-dark-primary shadow-xl"
              className="w-full h-full object-cover"
            />
            <span className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-dark-primary-container border-2 border-obsidian-deep flex items-center justify-center text-dark-on-primary-container">
              <span className="material-symbols-outlined text-title-md material-symbols-filled">verified</span>
            </span>
          </div>
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h1 className="font-display text-display-lg text-light-on-surface dark:text-dark-on-surface truncate">
                {profile.name}
              </h1>
              <TierBadge
                tier={resolvedTier.tier.label}
                isAdmin={resolvedTier.isAdmin}
                size="md"
                onClick={() => setActiveModal({ type: 'tier-guide' })}
                title={t('profile.tierGuideHint')}
              />
            </div>
            <p className="font-mono text-mono-md text-light-primary dark:text-dark-primary truncate">
              {profile.username}
            </p>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty max-w-lg">
              {profile.bio}
            </p>
            <button
              type="button"
              onClick={() => setActiveModal({ type: 'tier-guide' })}
              className="w-fit mt-1 inline-flex items-center gap-1.5 font-mono text-[11px] text-dark-on-surface-variant hover:text-dark-primary transition-colors"
            >
              <span className="material-symbols-outlined text-label-md">military_tech</span>
              <span>
                {resolvedTier.nextTier
                  ? `${resolvedTier.tier.label} • ${Math.round(resolvedTier.progressPct)}% → ${resolvedTier.nextTier.label}`
                  : resolvedTier.isAdmin
                    ? t('profile.adminStatusDesc')
                    : `${resolvedTier.tier.label} • MAX RANK`}
              </span>
            </button>
          </div>
        </div>

        <div className="xl:col-span-5 grid grid-cols-2 gap-gutter-md">
          <motion.div
            initial={{ opacity: 0, y: 22, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.45, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border border-dark-tertiary/40 flex flex-col gap-gutter-sm"
          >
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Listening Streak
              </span>
              <span className="material-symbols-outlined text-title-lg text-warning material-symbols-filled">
                local_fire_department
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-headline-lg text-light-on-surface dark:text-dark-on-surface tabular-nums">
                {profile.streakDays}
              </span>
              <span className="font-label text-label-md text-warning">Days</span>
            </div>
            <div className="flex items-center justify-between gap-1 pt-1" aria-label="Weekly streak days">
              {weekActivityDots.map((dot, i) => (
                <motion.span
                  key={`${dot.letter}-${i}`}
                  initial={{ opacity: 0, scale: 0.5, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: 0.18 + i * 0.035, ease: [0.22, 1, 0.36, 1] }}
                  className={`w-5 h-5 rounded-full font-mono text-mono-sm flex items-center justify-center ${
                    dot.isToday && dot.active
                      ? 'bg-dark-tertiary-container text-dark-on-tertiary-container border border-warning'
                      : dot.active
                        ? 'bg-dark-primary-container text-dark-on-primary-container'
                        : 'bg-black/15 dark:bg-white/5 text-dark-outline border border-white/10'
                  }`}
                >
                  {dot.letter}
                </motion.span>
              ))}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 22, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.45, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border border-dark-primary/35 flex flex-col gap-gutter-sm"
          >
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t('profile.listeningTime')}
              </span>
              <span className="material-symbols-outlined text-title-lg text-dark-primary material-symbols-filled">
                schedule
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-headline-lg text-light-on-surface dark:text-dark-on-surface tabular-nums">
                {formatListeningDuration(totalListeningSec, appearance.language)}
              </span>
            </div>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
              Hari ini: {formatListeningDuration(todaySec, appearance.language)} • {t('profile.allTimeLabel')}
            </p>
          </motion.div>
        </div>
      </motion.section>

      {/* Row 2: Mountain Chart + Music Taste Profile */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch">
        <motion.section
          initial={{ opacity: 0, y: 24, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.46, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="xl:col-span-7 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Listening Activity Curve
                </h2>
              </div>
              <AnimatePresence mode="wait">
                <motion.p
                  key={`sub-${chartRange}-${inspectDate.toDateString()}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                  className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant pl-3"
                >
                  {chart.subtitle}
                </motion.p>
              </AnimatePresence>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <div className="w-44">
                <DatePicker
                  value={inspectDate}
                  onChange={(d) => {
                    setInspectDate(d);
                    pushToast(
                      'History Date Selected',
                      `Showing activity up to ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`,
                      'info'
                    );
                  }}
                />
              </div>
              <div className="flex items-center gap-gutter-xs p-1 rounded-full bg-black/5 dark:bg-dark-surface-container-low/80 border border-white/10">
                {(['7d', '30d', '1y'] as const).map((r) => {
                  const active = chartRange === r;
                  return (
                    <motion.button
                      key={r}
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      onClick={() => setChartRange(r)}
                      className={`relative px-3 py-1 rounded-full font-mono text-mono-sm transition-colors ${
                        active
                          ? 'text-dark-on-primary-container'
                          : 'text-dark-on-surface-variant hover:text-dark-on-surface'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="profileChartRangePill"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 rounded-full bg-dark-primary-container shadow-sm"
                        />
                      )}
                      <span className="relative z-10">{r.toUpperCase()}</span>
                    </motion.button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="relative w-full h-56 rounded-lg bg-black/10 dark:bg-dark-surface-container-low/60 border border-black/10 dark:border-white/10 p-5 flex flex-col justify-between overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.svg
                key={`chart-svg-${chartRange}-${inspectDate.toDateString()}`}
                viewBox="0 0 600 160"
                className="w-full h-36 overflow-visible"
                aria-label="Mountain chart of listening hours"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                <defs>
                  <linearGradient id="mountainFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--nyr-accent, #7C3AED)" stopOpacity="0.58" />
                    <stop offset="65%" stopColor="var(--nyr-accent-glow, #A476FF)" stopOpacity="0.20" />
                    <stop offset="100%" stopColor="#100D16" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="barPillarFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--nyr-accent-soft, #EDE0FF)" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="var(--nyr-accent, #7C3AED)" stopOpacity="0.04" />
                  </linearGradient>
                </defs>
                <line x1="0" y1="32" x2="600" y2="32" stroke="rgba(232,223,238,0.1)" strokeDasharray="4 4" />
                <line x1="0" y1="80" x2="600" y2="80" stroke="rgba(232,223,238,0.1)" strokeDasharray="4 4" />
                <line x1="0" y1="128" x2="600" y2="128" stroke="rgba(232,223,238,0.1)" strokeDasharray="4 4" />

                {/* Rising vertical pillars ("animasi berdiri") under each data point */}
                {chart.points.map((pt, idx) => {
                  const barHeight = Math.max(6, 156 - pt.y);
                  return (
                    <motion.rect
                      key={`bar-${idx}`}
                      x={pt.x - 10}
                      y={pt.y}
                      width={20}
                      height={barHeight}
                      rx={6}
                      fill="url(#barPillarFill)"
                      style={{ transformOrigin: `${pt.x}px 156px` }}
                      initial={{ scaleY: 0, opacity: 0 }}
                      animate={{ scaleY: 1, opacity: idx === chart.peakIndex ? 0.95 : 0.6 }}
                      transition={{
                        duration: 0.45,
                        delay: idx * 0.045,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                    />
                  );
                })}

                <motion.path
                  d={chart.area}
                  fill="url(#mountainFill)"
                  style={{ transformOrigin: '300px 156px' }}
                  initial={{ scaleY: 0, opacity: 0 }}
                  animate={{ scaleY: 1, opacity: 1 }}
                  transition={{ duration: 0.52, ease: [0.16, 1, 0.3, 1] }}
                />
                <motion.path
                  d={chart.line}
                  fill="none"
                  stroke="var(--nyr-accent-soft, #D2BBFF)"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0.2 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.62, ease: [0.22, 1, 0.36, 1] }}
                />

                {chart.points.map((pt, idx) => {
                  const isPeak = idx === chart.peakIndex;
                  return (
                    <motion.circle
                      key={`pt-${idx}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={isPeak ? 5 : 3}
                      fill={isPeak ? '#EDE0FF' : 'var(--nyr-accent-soft, #D2BBFF)'}
                      stroke={isPeak ? 'var(--nyr-accent, #7C3AED)' : 'rgba(16,13,22,0.75)'}
                      strokeWidth={isPeak ? 3 : 1.5}
                      style={{ transformOrigin: `${pt.x}px ${pt.y}px` }}
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{
                        duration: 0.28,
                        delay: 0.16 + idx * 0.045,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                    />
                  );
                })}
              </motion.svg>
            </AnimatePresence>

            <AnimatePresence mode="wait">
              <motion.div
                key={`chart-lbl-${chartRange}-${inspectDate.toDateString()}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22 }}
                className="flex items-center justify-between font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums pt-1"
              >
                {chart.labels.map((lbl, idx) => (
                  <span key={`${lbl}-${idx}`} className={idx === chart.peakIndex ? 'text-dark-primary font-semibold' : ''}>
                    {lbl}
                  </span>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.section>

        {/* Taste Profile */}
        <motion.section
          initial={{ opacity: 0, y: 24, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.46, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="xl:col-span-5 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Music Taste Profile
              </h2>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/35 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              {tasteSummary.avgBpm > 0 ? `${tasteSummary.avgBpm} BPM AVG` : profile.vibe}
            </span>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            {tasteSummary.bars.length === 0 ? (
              <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant py-4">
                Putar atau sukai beberapa lagu di akun ini untuk membentuk profil selera musik pribadimu.
              </p>
            ) : (
              tasteSummary.bars.map((g, idx) => (
                <motion.div
                  key={g.name}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.32, delay: 0.14 + idx * 0.06, ease: [0.22, 1, 0.36, 1] }}
                  className="flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between font-label text-label-md">
                    <span className="text-light-on-surface dark:text-dark-on-surface">{g.name}</span>
                    <span className="font-mono text-mono-sm text-dark-primary tabular-nums">{g.pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-black/10 dark:bg-dark-surface-container-high overflow-hidden">
                    <motion.div
                      className={`h-full rounded-full ${g.cls}`}
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min(100, g.pct)}%` }}
                      transition={{ duration: 0.65, delay: 0.2 + idx * 0.07, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </div>
                </motion.div>
              ))
            )}
          </div>

          <div className="p-4 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <LiquidImage
                src={tasteSummary.topArtist?.cover || profile.avatar}
                alt={tasteSummary.topArtist?.name || 'Top Artist'}
                wrapperClassName="w-10 h-10 rounded-md shrink-0"
                className="w-full h-full object-cover"
              />
              <div className="min-w-0">
                <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Top Artist on This Account
                </p>
                <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {tasteSummary.topArtist
                    ? tasteSummary.topArtist.name
                    : 'Belum ada artis dominan'}
                </p>
              </div>
            </div>
            {tasteSummary.topArtist?.artistId && !tasteSummary.topArtist.artistId.startsWith('name:') ? (
              <button
                type="button"
                onClick={() => navigate('artist', { artistId: tasteSummary.topArtist!.artistId })}
                className="px-3 py-1.5 rounded-full bg-black/10 dark:bg-dark-surface-container-high border border-white/10 font-label text-label-sm text-dark-primary hover:bg-dark-surface-bright shrink-0"
              >
                View Artist
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('search')}
                className="px-3 py-1.5 rounded-full bg-black/10 dark:bg-dark-surface-container-high border border-white/10 font-label text-label-sm text-dark-primary hover:bg-dark-surface-bright shrink-0"
              >
                Explore
              </button>
            )}
          </div>
        </motion.section>
      </div>

      {/* Row 3: Personalize + Edit Profile + Account Security */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch">
        {/* Personalize */}
        <motion.section
          initial={{ opacity: 0, y: 24, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.46, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="xl:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-md">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Personalize
              </h2>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Preferred Discovery Vibe
              </span>
              <div className="flex flex-wrap gap-gutter-sm">
                {VIBES.map((vibe) => (
                  <button
                    key={vibe}
                    type="button"
                    onClick={() => {
                      updateProfile({ vibe });
                      pushToast('Discovery Vibe Updated', vibe, 'info');
                    }}
                    className={`flex-1 min-w-[130px] px-3 py-2 rounded-md font-label text-label-sm text-left whitespace-nowrap transition-colors ${
                      profile.vibe === vibe
                        ? 'bg-dark-primary-container text-dark-on-primary-container'
                        : 'bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    {vibe}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-gutter-sm">
              {[
                {
                  key: 'publicProfile' as const,
                  title: 'Public Listener Profile',
                  sub: 'Visible in Global Chat & Community',
                },
                {
                  key: 'shareActivity' as const,
                  title: 'Share Active Track Status',
                  sub: 'Let friends see current playback',
                },
                {
                  key: 'weeklyRecap' as const,
                  title: 'Weekly Soundscape Recap',
                  sub: 'Sunday digest of top artists',
                },
              ].map((sw) => {
                const checked = profile[sw.key];
                return (
                  <div
                    key={sw.key}
                    className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {sw.title}
                      </p>
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {sw.sub}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() => updateProfile({ [sw.key]: !checked })}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-white/20 transition-colors ${
                        checked ? 'bg-dark-primary-container' : 'bg-black/20 dark:bg-dark-surface-container-high'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full shadow-sm transition-transform ${
                          checked
                            ? 'translate-x-6 bg-dark-on-primary-container'
                            : 'translate-x-1 bg-white dark:bg-dark-on-surface'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </motion.section>

        {/* Edit Profile */}
        <motion.section
          initial={{ opacity: 0, y: 24, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.46, delay: 0.27, ease: [0.22, 1, 0.36, 1] }}
          className="xl:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md"
        >
          <form onSubmit={handleSaveProfile} className="flex flex-col gap-gutter-md h-full justify-between">
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                  <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                    Edit Profile
                  </h2>
                </div>
                {isOffline && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-0.5 font-label text-label-sm text-amber-200">
                    Offline · Read-only
                  </span>
                )}
              </div>
              {isOffline && (
                <p className="font-body text-label-sm text-amber-200/80">
                  Profile editing is unavailable while offline.
                </p>
              )}

              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-400/25 flex items-start gap-2.5">
                <span className="material-symbols-outlined text-title-md text-amber-300 shrink-0 mt-0.5">
                  policy
                </span>
                <div className="text-label-sm text-amber-100/90 leading-relaxed space-y-0.5">
                  <p className="font-label font-semibold text-amber-200">
                    Peraturan Keamanan &amp; Batas Perubahan Profil
                  </p>
                  <p className="text-amber-100/80">
                    Foto Profil: <strong className="text-amber-200">7 hari</strong> · Display Name:{' '}
                    <strong className="text-amber-200">14 hari</strong> · Username:{' '}
                    <strong className="text-amber-200">30 hari</strong> · Email:{' '}
                    <strong className="text-amber-200">Permanen (tidak dapat diubah)</strong>.
                  </p>
                </div>
              </div>

              <div
                onDragOver={(event) => {
                  if (!isOffline && avatarCooldown.allowed) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!isOffline && avatarCooldown.allowed) {
                    void handleAvatarFile(event.dataTransfer.files?.[0]);
                  }
                }}
                className="flex items-center justify-between gap-3 p-4 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/70 border border-dashed border-dark-primary/35"
              >
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <LiquidImage
                    src={profile.avatar}
                    alt="Profile preview"
                    wrapperClassName="w-11 h-11 rounded-full border border-dark-primary/50 shrink-0"
                    className="w-full h-full object-cover"
                  />
                  <div className="min-w-0">
                    <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                      Profile Photo (Maks 1x / 7 hari)
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {isOffline
                        ? 'Reconnect to upload a new photo'
                        : !avatarCooldown.allowed
                          ? `Terkunci · Bisa diganti lagi dalam ${formatRemainingDurationId(avatarCooldown.remainingMs)}`
                          : uploadingAvatar
                            ? 'Uploading…'
                            : 'Drop an image or pick a file'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={uploadingAvatar || isOffline || !avatarCooldown.allowed}
                  onClick={() => avatarInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-full bg-black/10 dark:bg-dark-surface-container-high border border-white/15 font-label text-label-sm text-dark-primary hover:bg-dark-surface-bright shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploadingAvatar ? 'Uploading…' : !avatarCooldown.allowed ? 'Terkunci' : 'Choose file'}
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  disabled={uploadingAvatar || isOffline || !avatarCooldown.allowed}
                  className="hidden"
                  onChange={(event) => void handleAvatarFile(event.target.files?.[0])}
                />
              </div>
              {avatarError && (
                <p role="alert" className="text-label-sm text-rose-400">{avatarError}</p>
              )}

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Display Name
                  </span>
                  <span className="font-mono text-label-sm text-dark-on-surface-variant">
                    {!nameCooldown.allowed
                      ? `Terkunci ${formatRemainingDurationId(nameCooldown.remainingMs)}`
                      : 'Maks 1x / 14 hari'}
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={120}
                  disabled={isOffline || !nameCooldown.allowed}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Username
                  </span>
                  <span className="font-mono text-label-sm text-dark-on-surface-variant">
                    {!usernameCooldown.allowed
                      ? `Terkunci ${formatRemainingDurationId(usernameCooldown.remainingMs)}`
                      : 'Maks 1x / 30 hari'}
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={64}
                  disabled={isOffline || !usernameCooldown.allowed}
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Email Akun
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-label-sm text-amber-300">
                    <span className="material-symbols-outlined text-label-sm">lock</span>
                    Permanen
                  </span>
                </div>
                <input
                  type="email"
                  disabled
                  readOnly
                  value={profile.email || '—'}
                  className="w-full px-3 py-2 rounded-md bg-black/10 dark:bg-dark-surface-container-lowest/80 border border-black/10 dark:border-white/10 font-mono text-mono-md text-light-on-surface-variant dark:text-dark-on-surface-variant cursor-not-allowed opacity-75"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Bio
                </span>
                <textarea
                  rows={2}
                  maxLength={500}
                  disabled={isOffline}
                  value={bioInput}
                  onChange={(e) => setBioInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none resize-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </label>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="submit"
                disabled={isOffline}
                className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Save Profile
              </button>
            </div>
          </form>
        </motion.section>

        {/* Account Security */}
        <motion.section
          initial={{ opacity: 0, y: 24, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.46, delay: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="xl:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md"
        >
          <form onSubmit={handleUpdatePassword} className="flex flex-col gap-gutter-md h-full justify-between">
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Account Security
                </h2>
              </div>
              <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {authMode === 'offline'
                  ? 'Offline local playback mode active. Cloud sync and password updates resume when online.'
                  : 'Update your Firebase Authentication password.'}
              </p>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Old Password
                </span>
                <input
                  type="password"
                  value={oldPwd}
                  onChange={(e) => setOldPwd(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  New Password
                </span>
                <input
                  type="password"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Confirm New Password
                </span>
                <input
                  type="password"
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-gutter-sm">
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-dark-error/40 text-dark-error font-label text-label-md hover:bg-dark-error-container/25 transition-colors"
              >
                <span className="material-symbols-outlined text-title-md">logout</span>
                <span>Sign Out</span>
              </button>
              <button
                type="submit"
                disabled={pwdBusy || authMode === 'offline'}
                className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 disabled:opacity-50"
              >
                {pwdBusy ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>

          {hasUnlinkedLegacyAccount && authMode === 'online' && (
            <form
              onSubmit={handleLinkLegacy}
              className="mt-4 pt-4 border-t border-white/10 flex flex-col gap-2.5"
            >
              <p className="font-label text-label-md text-dark-primary">
                Legacy Local Account Found
              </p>
              <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                An older local account uses this email. Enter its old local password to link it safely.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={legacyPwd}
                  onChange={(e) => setLegacyPwd(e.target.value)}
                  placeholder="Old local password"
                  className="flex-1 px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={legacyBusy || !legacyPwd}
                  className="px-4 py-2 rounded-full bg-dark-primary-container/25 border border-dark-primary/45 text-dark-primary font-label text-label-sm hover:bg-dark-primary-container/40 disabled:opacity-50"
                >
                  {legacyBusy ? 'Linking…' : 'Link Legacy'}
                </button>
              </div>
            </form>
          )}
        </motion.section>
      </div>
    </main>
  );
};
