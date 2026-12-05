import React, { useRef, useState } from 'react';
import { DatePicker } from '../components/DateTimePickers';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { LiquidImage } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { IMAGES } from '../data/catalog';
import { isTauri, uploadProfilePhoto, checkUsernameAvailability, claimUsername, releaseUsername } from '../lib/desktop';

const CHART_DATA = {
  '7d': {
    subtitle: 'Daily listening hours • Peak 6.4 hrs on Friday',
    area: 'M0,136 L75,108 L160,64 L250,96 L340,34 L430,22 L515,72 L600,48 L600,156 L0,156 Z',
    line: 'M0,136 L75,108 L160,64 L250,96 L340,34 L430,22 L515,72 L600,48',
    peak: { cx: 430, cy: 22 },
    labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri (6.4h)', 'Sat', 'Sun'],
    peakIndex: 4,
  },
  '30d': {
    subtitle: 'Weekly listening totals • Peak 36.2 hrs in Week 3',
    area: 'M0,124 L90,94 L185,78 L280,44 L375,20 L480,58 L600,38 L600,156 L0,156 Z',
    line: 'M0,124 L90,94 L185,78 L280,44 L375,20 L480,58 L600,38',
    peak: { cx: 375, cy: 20 },
    labels: ['Wk 1', 'Wk 2', 'Wk 3 (36.2h)', 'Wk 4', 'Current'],
    peakIndex: 2,
  },
  '1y': {
    subtitle: 'Monthly audio journey • 1,420 total hours streamed',
    area: 'M0,140 L80,118 L170,92 L265,68 L350,82 L445,28 L535,52 L600,32 L600,156 L0,156 Z',
    line: 'M0,140 L80,118 L170,92 L265,68 L350,82 L445,28 L535,52 L600,32',
    peak: { cx: 445, cy: 28 },
    labels: ['Jan', 'Mar', 'May', 'Jul', 'Sep (Peak)', 'Nov', 'Dec'],
    peakIndex: 4,
  },
} as const;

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
    navigate,
    setCommandPaletteOpen,
    pushToast,
    switchAccount,
  } = useNyrPlay();

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState('');

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setAvatarError('Choose an image file.');
      return;
    }
    setAvatarError('');
    setUploadingAvatar(true);
    try {
      // Convert file to base64
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const username = profile.username.startsWith('@') ? profile.username.slice(1) : profile.username;
      const oldFileId = (profile as any).avatarFileId; // Store file_id in profile for replacement

      const result = await uploadProfilePhoto(username, base64, oldFileId);
      if (result) {
        // Update profile with new avatar URL and file_id
        updateProfile({ avatar: result.url, avatarFileId: result.file_id });
        pushToast('Profile Photo Updated', 'Your new photo is ready.', 'success');
      } else if (isTauri()) {
        throw new Error('ImageKit upload failed');
      }
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : 'Could not upload the photo.');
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

  const [oldPwd, setOldPwd] = useState('••••••••••••');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');

  const chart = CHART_DATA[chartRange];

  const handleCycleAvatar = () => {
    const idx = AVATAR_CHOICES.indexOf(profile.avatar);
    const next = AVATAR_CHOICES[(idx + 1) % AVATAR_CHOICES.length];
    updateProfile({ avatar: next });
    pushToast('Avatar Updated', 'Your profile image has been refreshed.', 'info');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const newUsername = usernameInput.trim() || '@nyrven.dev';
    const normalizedNew = newUsername.startsWith('@') ? newUsername.slice(1) : newUsername;
    const currentUsername = profile.username.startsWith('@') ? profile.username.slice(1) : profile.username;

    // Check username availability if changed
    if (normalizedNew !== currentUsername) {
      const available = await checkUsernameAvailability(normalizedNew);
      if (available === false) {
        pushToast('Username Taken', 'This username is already in use. Please choose another.', 'error');
        return;
      }
      // Release old username and claim new one
      await releaseUsername(currentUsername);
      await claimUsername(normalizedNew);
    }

    updateProfile({
      name: nameInput.trim() || 'Nyrven',
      username: newUsername,
      bio: bioInput.trim(),
    });
    pushToast('Profile Saved', 'Display identity updated across NyrPlay.', 'success');
  };

  const handleUpdatePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!oldPwd || newPwd.length < 6) {
      pushToast('Password Too Short', 'Enter at least 6 characters for your new password.', 'warning');
      return;
    }
    if (newPwd !== confirmPwd) {
      pushToast('Passwords Do Not Match', 'Confirm password must match your new password.', 'error');
      return;
    }
    setNewPwd('');
    setConfirmPwd('');
    pushToast('Password Updated', 'Your NyrPlay account security credentials are saved.', 'success');
  };

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[6.5rem] pb-10 flex flex-col gap-7">
      {/* Fixed Top Header Bar */}
      <FixedPageHeader className="flex flex-wrap items-center justify-between gap-gutter-lg">
        <div className="relative flex-1 max-w-lg min-w-[200px]">
          <span
            className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 z-10 text-dark-primary text-title-md pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            readOnly
            onClick={() => setCommandPaletteOpen(true)}
            placeholder="Search profile stats, taste, or settings..."
            className="w-full pl-11 pr-24 py-2 rounded-full bg-light-surface-container/80 dark:bg-dark-surface-container/60 backdrop-blur-xl border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-on-surface-variant focus:outline-none cursor-pointer"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 z-10 px-2.5 py-0.5 rounded bg-dark-surface-container-high/80 border border-dark-outline-variant/40 text-dark-on-surface-variant font-mono text-mono-sm"
          >
            Ctrl + K
          </button>
        </div>

        <div className="flex items-center gap-gutter-md">
          <button
            type="button"
            onClick={switchAccount}
            className="px-3.5 py-1.5 rounded-full liquid-glass border border-white/15 font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary inline-flex items-center gap-1.5"
          >
            <span className="material-symbols-outlined text-title-md">logout</span>
            <span>Switch Account</span>
          </button>
          <WindowHeaderControls />
        </div>
      </FixedPageHeader>

      {/* Profile Hero Identity + Fire Streak + Listening Hours */}
      <section className="p-gutter-xl rounded-xl liquid-glass border border-white/15 grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-center">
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
              <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/30 border border-dark-primary/45 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                {profile.tier}
              </span>
            </div>
            <p className="font-mono text-mono-md text-light-primary dark:text-dark-primary truncate">
              {profile.username}
            </p>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty max-w-lg">
              {profile.bio}
            </p>
          </div>
        </div>

        <div className="xl:col-span-5 grid grid-cols-2 gap-gutter-md">
          <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border border-dark-tertiary/40 flex flex-col gap-gutter-sm">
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
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                <span
                  key={`${d}-${i}`}
                  className={`w-5 h-5 rounded-full font-mono text-mono-sm flex items-center justify-center ${
                    i === 6
                      ? 'bg-dark-tertiary-container text-dark-on-tertiary-container border border-warning'
                      : 'bg-dark-primary-container text-dark-on-primary-container'
                  }`}
                >
                  {d}
                </span>
              ))}
            </div>
          </div>

          <div className="p-gutter-md rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border border-dark-primary/35 flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Listening Time
              </span>
              <span className="material-symbols-outlined text-title-lg text-dark-primary material-symbols-filled">
                schedule
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-headline-lg text-light-on-surface dark:text-dark-on-surface tabular-nums">
                148.5
              </span>
              <span className="font-label text-label-md text-dark-primary">hrs</span>
            </div>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
              All-time: 1,420 hrs • Peak 23:00
            </p>
          </div>
        </div>
      </section>

      {/* Row 2: Mountain Chart + Music Taste Profile */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch">
        <section className="xl:col-span-7 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Listening Activity Curve
                </h2>
              </div>
              <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant pl-3">
                {chart.subtitle}
              </p>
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
                {(['7d', '30d', '1y'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setChartRange(r)}
                    className={`px-3 py-1 rounded-full font-mono text-mono-sm transition-colors ${
                      chartRange === r
                        ? 'bg-dark-primary-container text-dark-on-primary-container'
                        : 'text-dark-on-surface-variant hover:text-dark-on-surface'
                    }`}
                  >
                    {r.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="relative w-full h-56 rounded-lg bg-black/10 dark:bg-dark-surface-container-low/60 border border-black/10 dark:border-white/10 p-5 flex flex-col justify-between">
            <svg viewBox="0 0 600 160" className="w-full h-36 overflow-visible" aria-label="Mountain chart of listening hours">
              <defs>
                <linearGradient id="mountainFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.65" />
                  <stop offset="65%" stopColor="#A476FF" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#100D16" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <line x1="0" y1="32" x2="600" y2="32" stroke="rgba(232,223,238,0.1)" strokeDasharray="4 4" />
              <line x1="0" y1="80" x2="600" y2="80" stroke="rgba(232,223,238,0.1)" strokeDasharray="4 4" />
              <line x1="0" y1="128" x2="600" y2="128" stroke="rgba(232,223,238,0.1)" strokeDasharray="4 4" />
              <path d={chart.area} fill="url(#mountainFill)" />
              <path
                d={chart.line}
                fill="none"
                stroke="#D2BBFF"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx={chart.peak.cx} cy={chart.peak.cy} r="5" fill="#EDE0FF" stroke="#7C3AED" strokeWidth="3" />
            </svg>
            <div className="flex items-center justify-between font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums pt-1">
              {chart.labels.map((lbl, idx) => (
                <span key={lbl} className={idx === chart.peakIndex ? 'text-dark-primary font-semibold' : ''}>
                  {lbl}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Taste Profile */}
        <section className="xl:col-span-5 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Music Taste Profile
              </h2>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/25 border border-dark-primary/35 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              108 BPM AVG
            </span>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            {[
              { name: 'Synthwave & Retrowave', pct: 44, cls: 'bg-dark-primary-container' },
              { name: 'Lo-Fi Chill & Beats', pct: 26, cls: 'bg-lavender-glow' },
              { name: 'Dream Pop & Indie', pct: 18, cls: 'bg-dark-secondary-container' },
              { name: 'Ambient & Slowed Reverb', pct: 12, cls: 'bg-dark-outline' },
            ].map((g) => (
              <div key={g.name} className="flex flex-col gap-1">
                <div className="flex items-center justify-between font-label text-label-md">
                  <span className="text-light-on-surface dark:text-dark-on-surface">{g.name}</span>
                  <span className="font-mono text-mono-sm text-dark-primary tabular-nums">{g.pct}%</span>
                </div>
                <div className="h-2 rounded-full bg-black/10 dark:bg-dark-surface-container-high overflow-hidden">
                  <div className={`h-full rounded-full ${g.cls}`} style={{ width: `${g.pct * 2}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <LiquidImage
                src={IMAGES.artistTheMidnight}
                alt="The Midnight"
                wrapperClassName="w-10 h-10 rounded-md shrink-0"
                className="w-full h-full object-cover"
              />
              <div className="min-w-0">
                <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Top Artist This Month
                </p>
                <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                  The Midnight • 342 plays
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('artist')}
              className="px-3 py-1.5 rounded-full bg-black/10 dark:bg-dark-surface-container-high border border-white/10 font-label text-label-sm text-dark-primary hover:bg-dark-surface-bright shrink-0"
            >
              View Artist
            </button>
          </div>
        </section>
      </div>

      {/* Row 3: Personalize + Edit Profile + Account Security */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch">
        {/* Personalize */}
        <section className="xl:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md">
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
        </section>

        {/* Edit Profile */}
        <section className="xl:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md">
          <form onSubmit={handleSaveProfile} className="flex flex-col gap-gutter-md h-full justify-between">
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Edit Profile
                </h2>
              </div>

              <div
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  void handleAvatarFile(event.dataTransfer.files?.[0]);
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
                      Profile Photo
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {uploadingAvatar ? 'Uploading…' : 'Drop an image or pick a file'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={uploadingAvatar}
                  onClick={() => avatarInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-full bg-black/10 dark:bg-dark-surface-container-high border border-white/15 font-label text-label-sm text-dark-primary hover:bg-dark-surface-bright shrink-0 disabled:opacity-60"
                >
                  {uploadingAvatar ? 'Uploading…' : 'Choose file'}
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => void handleAvatarFile(event.target.files?.[0])}
                />
              </div>
              {avatarError && (
                <p role="alert" className="text-label-sm text-rose-400">{avatarError}</p>
              )}

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Display Name
                </span>
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Username
                </span>
                <input
                  type="text"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Bio
                </span>
                <textarea
                  rows={2}
                  value={bioInput}
                  onChange={(e) => setBioInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-dark-primary focus:outline-none resize-none"
                />
              </label>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="submit"
                className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
              >
                Save Profile
              </button>
            </div>
          </form>
        </section>

        {/* Account Security */}
        <section className="xl:col-span-4 p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md">
          <form onSubmit={handleUpdatePassword} className="flex flex-col gap-gutter-md h-full justify-between">
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Account Security
                </h2>
              </div>
              <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Update your NyrPlay password to keep your account protected.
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

            <div className="flex items-center justify-end">
              <button
                type="submit"
                className="px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
              >
                Update Password
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
};
