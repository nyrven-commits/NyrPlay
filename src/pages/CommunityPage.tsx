import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DateTimePicker } from '../components/DateTimePickers';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { GlassCheckbox } from '../components/GlassCheckbox';
import { GlassSelect } from '../components/GlassSelect';
import { LiquidImage } from '../components/Shimmer';
import { TierBadge } from '../components/TierBadge';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { INITIAL_FAQS, IMAGES } from '../data/catalog';
import { formatCountdownMMSS } from '../utils/profileCooldowns';

export const CommunityPage: React.FC = () => {
  const {
    chatMessages,
    activeChatChannel,
    setActiveChatChannel,
    chatConnectionStatus,
    chatCooldownUntilMs,
    sendChatMessage,
    firebaseUid,
    profile,
    sidebarCollapsed,
    pushToast,
    t,
  } = useNyrPlay();

  const [msgText, setMsgText] = useState('');
  const [sending, setSending] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const chatFeedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!chatCooldownUntilMs || chatCooldownUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= chatCooldownUntilMs) {
        window.clearInterval(id);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [chatCooldownUntilMs]);

  const cooldownRemainingMs = Math.max(0, chatCooldownUntilMs - nowMs);
  const isCoolingDown = cooldownRemainingMs > 0;

  const [faqSearch, setFaqSearch] = useState('');
  const [bugCategory, setBugCategory] = useState('Audio Engine / EQ');
  const [bugSeverity, setBugSeverity] = useState<'Low' | 'Medium' | 'Critical'>('Medium');
  const [bugTitle, setBugTitle] = useState('');
  const [bugSteps, setBugSteps] = useState('');
  const [incidentAt, setIncidentAt] = useState<Date>(() => new Date());
  const [attachLogs, setAttachLogs] = useState(true);

  const visibleMessages = useMemo(
    () => chatMessages.filter((m) => m.channel === activeChatChannel),
    [chatMessages, activeChatChannel]
  );

  useEffect(() => {
    const el = chatFeedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visibleMessages.length, activeChatChannel]);

  const filteredFaqs = useMemo(() => {
    const q = faqSearch.trim().toLowerCase();
    if (!q) return INITIAL_FAQS;
    return INITIAL_FAQS.filter(
      (f) =>
        f.question.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
    );
  }, [faqSearch]);

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = msgText.trim();
    if (!clean || sending || isCoolingDown) return;
    setSending(true);
    try {
      const ok = await sendChatMessage(activeChatChannel, clean);
      if (ok) {
        setMsgText('');
      }
    } finally {
      setSending(false);
    }
  };

  const handleBugSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bugTitle.trim()) return;
    const ticketId = `NYR-${Math.floor(1000 + Math.random() * 9000)}`;
    pushToast(
      `Bug Report Submitted (${ticketId})`,
      `${bugSeverity} • ${bugCategory} logged for Nyrven review.`,
      'success'
    );
    setBugTitle('');
    setBugSteps('');
  };

  const statusBadge =
    chatConnectionStatus === 'connected'
      ? { label: t('chat.live'), dot: 'bg-success', cls: 'border-emerald-400/35 text-emerald-300 bg-emerald-500/10' }
      : chatConnectionStatus === 'connecting'
        ? { label: t('chat.connecting'), dot: 'bg-warning animate-pulse', cls: 'border-amber-400/35 text-amber-200 bg-amber-500/10' }
        : { label: t('chat.offline'), dot: 'bg-dark-outline', cls: 'border-white/15 text-dark-on-surface-variant bg-white/5' };

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[7.5rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex items-center justify-between gap-gutter-lg">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h1 className="font-display text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {t('nav.community')} &amp; Support
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Real-time Global Chat powered by Firebase, FAQ, and bug reports.
          </p>
        </div>
        <WindowHeaderControls />
      </FixedPageHeader>

      <div className="flex flex-col gap-gutter-lg min-w-0">
        {/* LEFT COLUMN: FIXED GLOBAL CHAT (Firebase RTDB: Avatar, Name, Tier, Content only) */}
        <section
          className={`lg:fixed lg:top-[7.5rem] lg:bottom-32 lg:z-10 max-h-[75vh] lg:max-h-none p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md transition-[left,width] duration-page-transition ease-page-transition min-w-0 ${
            sidebarCollapsed
              ? 'lg:left-[9.25rem] lg:w-[calc((100vw-13.25rem)/2)]'
              : 'lg:left-[20.25rem] lg:w-[calc((100vw-24.25rem)/2)]'
          }`}
        >
          <div className="flex-1 min-h-0 flex flex-col gap-gutter-md">
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-black/10 dark:border-dark-outline-variant/30">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  {t('chat.title')}
                </h2>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-mono text-mono-sm ${statusBadge.cls}`}>
                <span className={`w-2 h-2 rounded-full ${statusBadge.dot}`} />
                {statusBadge.label}
              </span>
            </div>

            <div className="shrink-0 flex flex-wrap items-center gap-gutter-xs">
              {(
                [
                  { id: 'general', label: '#general' },
                  { id: 'synthwave-room', label: '#synthwave-room' },
                  { id: 'audio-gear', label: '#audio-gear' },
                ] as const
              ).map((ch) => {
                const active = activeChatChannel === ch.id;
                return (
                  <motion.button
                    key={ch.id}
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setActiveChatChannel(ch.id)}
                    className={`relative px-3 py-1.5 rounded-full font-mono text-mono-sm transition-colors ${
                      active
                        ? 'text-dark-on-primary-container'
                        : 'bg-black/5 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-on-surface'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="communityChannelPill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-full bg-dark-primary-container"
                      />
                    )}
                    <span className="relative z-10">{ch.label}</span>
                  </motion.button>
                );
              })}
            </div>

            {/* Scrollable Message Feed */}
            <div ref={chatFeedRef} className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto px-1 py-1">
              {visibleMessages.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center py-10 gap-2 opacity-75">
                  <span className="material-symbols-outlined text-display-sm text-dark-primary">forum</span>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-xs">
                    {t('chat.empty')}
                  </p>
                </div>
              ) : (
                <AnimatePresence initial={false} mode="popLayout">
                  {visibleMessages.map((msg) => {
                    const isOwn =
                      (Boolean(firebaseUid) && msg.uid === firebaseUid) ||
                      (!msg.uid && msg.author === profile.name);
                    const isAdminMsg = Boolean(msg.isAdmin || msg.tier === 'ADMIN');

                    // Admin bubble has fixed luxury obsidian-gold design regardless of side or user accent!
                    const bubbleStyle: React.CSSProperties | undefined = isAdminMsg
                      ? {
                          background: 'linear-gradient(135deg, #1b1409 0%, #2d200b 55%, #161007 100%)',
                          borderColor: 'rgba(245, 197, 66, 0.62)',
                          boxShadow: '0 10px 28px -12px rgba(245, 158, 11, 0.42), inset 0 1px 0 rgba(254, 243, 199, 0.16)',
                        }
                      : undefined;

                    const bubbleCornerCls = isOwn ? 'rounded-2xl rounded-tr-sm' : 'rounded-2xl rounded-tl-sm';
                    const bubbleColorCls = isAdminMsg
                      ? 'text-[#FFF7E2]'
                      : isOwn
                        ? 'bg-dark-primary-container/25 border-dark-primary/45 text-light-on-surface dark:text-dark-on-surface shadow-md'
                        : 'bg-black/10 dark:bg-dark-surface-container-high/80 border-black/10 dark:border-white/12 text-light-on-surface dark:text-dark-on-surface';

                    return (
                      <motion.div
                        key={msg.id}
                        layout
                        initial={{ opacity: 0, y: 10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={{ duration: 0.18 }}
                        className={`flex items-end gap-2.5 ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}
                      >
                        <LiquidImage
                          src={msg.avatar || IMAGES.avatarNyrven}
                          alt={msg.author}
                          wrapperClassName={`w-9 h-9 rounded-full shrink-0 border ${
                            isAdminMsg ? 'border-[#F59E0B]' : 'border-dark-primary/45'
                          }`}
                          className="w-full h-full object-cover"
                        />

                        <div
                          className={`flex flex-col gap-1 max-w-[78%] min-w-0 ${
                            isOwn ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`flex flex-wrap items-center gap-1.5 px-1 ${
                              isOwn ? 'flex-row-reverse' : 'flex-row'
                            }`}
                          >
                            <span
                              className={`font-label text-label-sm truncate max-w-[160px] ${
                                isAdminMsg ? 'text-[#FDE68A] font-semibold' : 'text-light-on-surface dark:text-dark-on-surface'
                              }`}
                            >
                              {msg.author}
                            </span>
                            <TierBadge tier={msg.tier} isAdmin={isAdminMsg} size="xs" />
                          </div>

                          <div
                            style={bubbleStyle}
                            className={`px-4 py-2.5 border text-body-md leading-relaxed break-words ${bubbleCornerCls} ${bubbleColorCls}`}
                          >
                            {msg.text}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              )}
            </div>
          </div>

          {/* Pinned Chat Composer */}
          <form onSubmit={handleSendChat} className="shrink-0 pt-gutter-sm border-t border-black/10 dark:border-dark-outline-variant/30 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-400/25 text-amber-200/90 text-label-sm">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="material-symbols-outlined text-label-lg text-amber-300 shrink-0">shield_lock</span>
                <span className="truncate">
                  Aturan Chat: Jeda kirim 120 detik (2 menit) antar pesan · Tag HTML/script diblokir.
                </span>
              </span>
              {isCoolingDown && (
                <span className="font-mono text-mono-sm font-semibold text-amber-300 shrink-0">
                  {formatCountdownMMSS(cooldownRemainingMs)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-gutter-sm">
              <input
                type="text"
                maxLength={800}
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder={
                  isCoolingDown
                    ? `Jeda aktif — tunggu ${formatCountdownMMSS(cooldownRemainingMs)}…`
                    : `${t('chat.placeholder')} (#${activeChatChannel})`
                }
                className="flex-1 px-4 py-2.5 rounded-full bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:outline-none"
              />
              <motion.button
                whileHover={{ scale: isCoolingDown ? 1 : 1.03 }}
                whileTap={{ scale: isCoolingDown ? 1 : 0.95 }}
                type="submit"
                disabled={sending || !msgText.trim() || isCoolingDown}
                title={isCoolingDown ? `Jeda kirim tersisa ${formatCountdownMMSS(cooldownRemainingMs)}` : 'Kirim pesan'}
                className="px-4 py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 shrink-0"
              >
                {isCoolingDown ? (
                  <span className="font-mono text-mono-sm">{formatCountdownMMSS(cooldownRemainingMs)}</span>
                ) : (
                  <span className="material-symbols-outlined text-title-md">send</span>
                )}
              </motion.button>
            </div>
          </form>
        </section>

        {/* RIGHT COLUMN: SCROLLABLE FAQ + REPORT BUG */}
        <div className="lg:pl-[calc(50%+0.75rem)] flex flex-col gap-gutter-lg min-w-0">
          {/* FAQ Card */}
          <section className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Frequently Asked Questions
                </h2>
              </div>
              <span className="font-mono text-mono-sm text-dark-primary">{filteredFaqs.length} topics</span>
            </div>

            <div className="relative flex items-center">
              <span className="material-symbols-outlined absolute left-3.5 text-title-md text-dark-on-surface-variant pointer-events-none">
                search
              </span>
              <input
                type="search"
                value={faqSearch}
                onChange={(e) => setFaqSearch(e.target.value)}
                placeholder="Filter FAQ questions..."
                className="w-full pl-10 pr-4 py-2 rounded-full bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-2.5">
              <AnimatePresence mode="popLayout">
                {filteredFaqs.map((faq, idx) => (
                  <motion.details
                    key={faq.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.97 }}
                    transition={{ duration: 0.18 }}
                    open={idx === 0}
                    className="px-4 py-3.5 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10"
                  >
                    <summary className="cursor-pointer font-title text-title-md text-light-on-surface dark:text-dark-on-surface flex items-center justify-between list-none">
                      <span>{faq.question}</span>
                      <span className="material-symbols-outlined text-title-md text-dark-primary">expand_more</span>
                    </summary>
                    <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant pt-2">
                      {faq.answer}
                    </p>
                  </motion.details>
                ))}
              </AnimatePresence>
            </div>
          </section>

          {/* Report Bug Card */}
          <section className="p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col gap-gutter-md">
            <form onSubmit={handleBugSubmit} className="flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-gutter-sm">
                  <span className="w-1 h-5 rounded-full bg-dark-error" aria-hidden="true" />
                  <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                    Report a Bug
                  </h2>
                </div>
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  V1.0-win64
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
                <GlassSelect
                  label="Category"
                  value={bugCategory}
                  onChange={setBugCategory}
                  options={[
                    { value: 'Audio Engine / EQ', label: 'Audio Engine / EQ', icon: 'equalizer' },
                    { value: 'UI / Liquid Glass', label: 'UI / Liquid Glass', icon: 'blur_on' },
                    { value: 'Playlist Import', label: 'Playlist Import', icon: 'playlist_add' },
                    { value: 'Crash / Freeze', label: 'Crash / Freeze', icon: 'warning' },
                  ]}
                />

                <div className="flex flex-col gap-1">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Severity
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {(['Low', 'Medium', 'Critical'] as const).map((sev) => (
                      <button
                        key={sev}
                        type="button"
                        onClick={() => setBugSeverity(sev)}
                        className={`flex-1 min-w-[76px] px-3 py-2.5 rounded-md font-label text-label-sm whitespace-nowrap transition-colors ${
                          bugSeverity === sev
                            ? 'bg-dark-primary-container text-dark-on-primary-container shadow-sm'
                            : 'bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                        }`}
                      >
                        {sev}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Summary
                </span>
                <input
                  type="text"
                  required
                  value={bugTitle}
                  onChange={(e) => setBugTitle(e.target.value)}
                  placeholder="Short description of the issue..."
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-outline focus:border-dark-primary focus:outline-none"
                />
              </label>

              <DateTimePicker label="Incident Timestamp" value={incidentAt} onChange={setIncidentAt} />

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Steps to Reproduce
                </span>
                <textarea
                  rows={2}
                  value={bugSteps}
                  onChange={(e) => setBugSteps(e.target.value)}
                  placeholder="1. Open Equalizer... 2. Toggle Slowed + Reverb..."
                  className="w-full px-3 py-2 rounded-md bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-outline focus:border-dark-primary focus:outline-none resize-none"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <GlassCheckbox
                  checked={attachLogs}
                  onChange={setAttachLogs}
                  label="Attach NyrPlay diagnostic log"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 inline-flex items-center gap-1.5 shrink-0"
                >
                  <span className="material-symbols-outlined text-title-md">bug_report</span>
                  <span>Submit Bug Report</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
};
