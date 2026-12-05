import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DateTimePicker } from '../components/DateTimePickers';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { GlassCheckbox } from '../components/GlassCheckbox';
import { GlassSelect } from '../components/GlassSelect';
import { LiquidImage } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { INITIAL_FAQS } from '../data/catalog';
import type { ChatMessage } from '../types/nyrplay';

export const CommunityPage: React.FC = () => {
  const {
    tracks,
    currentTrack,
    chatMessages,
    sendChatMessage,
    playTrack,
    sidebarCollapsed,
    pushToast,
  } = useNyrPlay();

  const [channel, setChannel] = useState<ChatMessage['channel']>('general');
  const [msgText, setMsgText] = useState('');
  const [attachTrack, setAttachTrack] = useState(false);
  const chatFeedRef = useRef<HTMLDivElement | null>(null);

  const [faqSearch, setFaqSearch] = useState('');
  const [bugCategory, setBugCategory] = useState('Audio Engine / EQ');
  const [bugSeverity, setBugSeverity] = useState<'Low' | 'Medium' | 'Critical'>('Medium');
  const [bugTitle, setBugTitle] = useState('');
  const [bugSteps, setBugSteps] = useState('');
  const [incidentAt, setIncidentAt] = useState<Date>(() => new Date());
  const [attachLogs, setAttachLogs] = useState(true);

  const visibleMessages = useMemo(
    () => chatMessages.filter((m) => m.channel === channel),
    [chatMessages, channel]
  );

  useEffect(() => {
    const el = chatFeedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visibleMessages.length, channel]);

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

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgText.trim() && !attachTrack) return;
    sendChatMessage(channel, msgText, attachTrack ? currentTrack.id : undefined);
    setMsgText('');
    setAttachTrack(false);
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

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[7.5rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex items-center justify-between gap-gutter-lg">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h1 className="font-display text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Community &amp; Support
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Connect in Global Chat, browse answers in FAQ, or report a bug to Nyrven.
          </p>
        </div>
        <WindowHeaderControls />
      </FixedPageHeader>

      <div className="flex flex-col gap-gutter-lg min-w-0">
        {/* LEFT COLUMN: FIXED GLOBAL CHAT (Header & Composer never scroll; only message feed scrolls) */}
        <section
          className={`xl:fixed xl:top-[7.5rem] xl:bottom-32 xl:z-10 max-h-[75vh] xl:max-h-none p-gutter-lg rounded-xl liquid-glass border border-white/15 flex flex-col justify-between gap-gutter-md transition-[left,width] duration-page-transition ease-page-transition ${
            sidebarCollapsed
              ? 'xl:left-[9.25rem] xl:w-[calc((100vw-13.25rem)/2)]'
              : 'xl:left-[20.25rem] xl:w-[calc((100vw-24.25rem)/2)]'
          }`}
        >
          <div className="flex-1 min-h-0 flex flex-col gap-gutter-md">
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-black/10 dark:border-dark-outline-variant/30">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Global Chat
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-dark-primary-container/25 border border-dark-primary/40 font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                <span className="w-2 h-2 rounded-full bg-success" />
                1,284 online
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
                const active = channel === ch.id;
                return (
                  <motion.button
                    key={ch.id}
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setChannel(ch.id)}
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
            <div ref={chatFeedRef} className="flex-1 min-h-0 flex flex-col gap-gutter-sm overflow-y-auto pr-1">
              <AnimatePresence initial={false} mode="popLayout">
                {visibleMessages.map((msg) => {
                  const attached = msg.attachedTrackId
                    ? tracks.find((t) => t.id === msg.attachedTrackId)
                    : undefined;
                  const isCreator = msg.author === 'Nyrven';
                  return (
                    <motion.div
                      key={msg.id}
                      layout
                      initial={{ opacity: 0, y: 10, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8, scale: 0.97 }}
                      transition={{ duration: 0.2 }}
                      className={`p-4 rounded-lg border flex items-start gap-3.5 ${
                        isCreator
                          ? 'bg-dark-primary-container/15 border-dark-primary/35'
                          : 'bg-black/5 dark:bg-dark-surface-container-low/70 border-black/10 dark:border-white/10'
                      }`}
                    >
                      <LiquidImage
                        src={msg.avatar}
                        alt={msg.author}
                        wrapperClassName="w-9 h-9 rounded-full border border-dark-primary/40 shrink-0"
                        className="w-full h-full object-cover"
                      />
                      <div className="flex-1 min-w-0 flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-label text-label-md text-light-primary dark:text-dark-primary">
                              {msg.author}
                            </span>
                            {msg.badge && (
                              <span className="px-1.5 py-0.5 rounded-sm bg-dark-primary-container/25 text-dark-primary font-mono text-mono-sm">
                                {msg.badge}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-mono-sm text-dark-outline tabular-nums">{msg.time}</span>
                        </div>
                        <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                          {msg.text}
                        </p>
                        {attached && (
                          <motion.button
                            whileHover={{ scale: 1.02 }}
                            whileTap={{ scale: 0.97 }}
                            type="button"
                            onClick={() => playTrack(attached.id)}
                            className="inline-flex items-center gap-1.5 w-fit px-2.5 py-1 rounded bg-black/10 dark:bg-dark-surface-container-high/80 border border-white/10 hover:border-dark-primary/60 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary transition-colors"
                          >
                            <span className="material-symbols-outlined text-label-md text-dark-primary">play_arrow</span>
                            <span>
                              {attached.artist} — {attached.title}
                            </span>
                          </motion.button>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>

          {/* Pinned Chat Composer */}
          <form onSubmit={handleSendChat} className="shrink-0 pt-gutter-sm border-t border-black/10 dark:border-dark-outline-variant/30 flex flex-col gap-2">
            {attachTrack && (
              <div className="px-3 py-1.5 rounded-lg bg-dark-primary-container/20 border border-dark-primary/35 flex items-center justify-between text-label-sm">
                <span className="font-mono text-mono-sm text-dark-primary truncate">
                  Attached: {currentTrack.title} — {currentTrack.artist}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachTrack(false)}
                  className="text-dark-on-surface-variant hover:text-dark-on-surface"
                >
                  Remove
                </button>
              </div>
            )}
            <div className="flex items-center gap-gutter-sm">
              <button
                type="button"
                title="Attach current track"
                aria-label="Attach current track"
                onClick={() => setAttachTrack((v) => !v)}
                className={`p-2.5 rounded-full border shrink-0 transition-colors ${
                  attachTrack
                    ? 'bg-dark-primary-container text-dark-on-primary-container border-dark-primary'
                    : 'bg-black/5 dark:bg-dark-surface-container-high/80 border-black/10 dark:border-white/15 text-dark-primary hover:bg-dark-surface-bright'
                }`}
              >
                <span className="material-symbols-outlined text-title-md">music_note</span>
              </button>
              <input
                type="text"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder={`Message #${channel}...`}
                className="flex-1 px-4 py-2.5 rounded-full bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:outline-none"
              />
              <motion.button
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                type="submit"
                className="px-4 py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 inline-flex items-center gap-1.5 shrink-0"
              >
                <span>Send</span>
                <span className="material-symbols-outlined text-title-md">send</span>
              </motion.button>
            </div>
          </form>
        </section>

        {/* RIGHT COLUMN: SCROLLABLE FAQ + REPORT BUG */}
        <div className="xl:pl-[calc(50%+0.75rem)] flex flex-col gap-gutter-lg min-w-0">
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
