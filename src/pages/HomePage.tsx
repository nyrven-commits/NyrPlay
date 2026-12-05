import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { LiquidImage, ShimmerCard } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { IMAGES } from '../data/catalog';
import { api } from '../lib/api';
import { useAIServices } from '../hooks/useAIServices';
import type { Track } from '../types/nyrplay';

interface HeroSlide {
  id: string;
  title: string;
  artist: string;
  subtitle: string;
  image: string;
  track: Track | null;
}

export const HomePage: React.FC = () => {
  const {
    tracks,
    recommendedTracks,
    playlists,
    profile,
    currentTrack,
    playTrackEntity,
    playPlaylist,
    navigate,
    globalSearchQuery,
    setGlobalSearchQuery,
    setCommandPaletteOpen,
    setActiveModal,
    appearance,
    splashVisible,
    libraryLoading,
    favoriteIds,
  } = useNyrPlay();

  const { getRecommendations, isGettingRecommendations } = useAIServices();
  const [aiRecommendations, setAiRecommendations] = useState<import('../lib/desktop').RecommendationResult[]>([]);
  const [aiRecsLoaded, setAiRecsLoaded] = useState(false);

  const [heroIdx, setHeroIdx] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [hits, setHits] = useState<Track[]>([]);
  const [hitsLoading, setHitsLoading] = useState(true);
  const [showWelcomeSlide, setShowWelcomeSlide] = useState(false);

  // Check if welcome slide was already shown
  useEffect(() => {
    const shown = localStorage.getItem('nyrplay:library-welcome-shown') === 'true';
    // Show welcome only if library is empty and hasn't been shown before
    if (!shown && tracks.length === 0 && !libraryLoading && !splashVisible) {
      setShowWelcomeSlide(true);
    }
  }, [tracks.length, libraryLoading, splashVisible]);

  // Mark welcome as shown when library loads with tracks
  useEffect(() => {
    if (tracks.length > 0) {
      localStorage.setItem('nyrplay:library-welcome-shown', 'true');
      setShowWelcomeSlide(false);
    }
  }, [tracks.length]);

  useEffect(() => {
    let cancelled = false;
    api
      .hits('ID', 12)
      .then((result) => {
        if (!cancelled) setHits(result.tracks || []);
      })
      .catch(() => {
        if (!cancelled) setHits([]);
      })
      .finally(() => {
        if (!cancelled) setHitsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load AI-powered recommendations
  useEffect(() => {
    if (tracks.length === 0 && !aiRecsLoaded) {
      let cancelled = false;
      const userTracks = tracks
        .filter((t) => favoriteIds.includes(t.id))
        .slice(0, 20)
        .map((t) => ({
          title: t.title,
          artist: t.artist,
          genre: t.genre,
          plays: t.plays,
        }));

      const favoriteGenres = [...new Set(tracks.map((t) => t.genre).filter(Boolean))].slice(0, 5);
      const favoriteArtists = [...new Set(tracks.map((t) => t.artist).filter(Boolean))].slice(0, 5);
      const recentPlays = tracks.slice(0, 10).map((t) => `${t.title} - ${t.artist}`);

      getRecommendations(userTracks, favoriteGenres, favoriteArtists, recentPlays, 10)
        .then((results) => {
          if (!cancelled && results) {
            setAiRecommendations(results);
            setAiRecsLoaded(true);
          }
        })
        .catch(() => {
          if (!cancelled) setAiRecsLoaded(true);
        });

      return () => {
        cancelled = true;
      };
    }
  }, [tracks.length, favoriteIds, getRecommendations, aiRecsLoaded]);

  const hydrating = splashVisible || (libraryLoading && tracks.length === 0);

  const slides = useMemo<HeroSlide[]>(() => {
    const featured = recommendedTracks.length > 0 ? recommendedTracks : tracks;
    if (featured.length === 0 && showWelcomeSlide) {
      return [
        {
          id: 'empty-library',
          title: 'Your library is ready',
          artist: 'NyrPlay',
          subtitle: 'Search any song or artist. NyrPlay fetches the real catalog straight to this device.',
          image: IMAGES.heroAnime,
          track: null,
        },
      ];
    }
    if (featured.length === 0) {
      // Library empty but welcome already shown - show a different empty state
      return [
        {
          id: 'empty-library-no-welcome',
          title: 'Your library is empty',
          artist: 'Add music to get started',
          subtitle: 'Search for music or import local files to build your collection.',
          image: IMAGES.heroAnime,
          track: null,
        },
      ];
    }
    return featured.slice(0, 3).map((track) => ({
      id: track.id,
      title: track.title,
      artist: track.artist,
      subtitle: track.album ? `${track.album}${track.year ? ` • ${track.year}` : ''}` : 'From your local library',
      image: track.cover || IMAGES.heroAnime,
      track,
    }));
  }, [recommendedTracks, tracks, showWelcomeSlide]);

  const safeHeroIdx = Math.min(heroIdx, slides.length - 1);
  const activeSlide = slides[safeHeroIdx];

  useEffect(() => {
    setHeroIdx(0);
  }, [slides.length]);

  useEffect(() => {
    if (isHovered || slides.length < 2) return;
    const interval = window.setInterval(() => {
      setHeroIdx((index) => (index + 1) % slides.length);
    }, 6000);
    return () => window.clearInterval(interval);
  }, [isHovered, slides.length]);

  const recentTracks = tracks.slice(0, 6);
  const recommendations = recommendedTracks.slice(0, 5);
  const madeForYou = playlists.slice(0, 4);

  const recommendedAlbums = useMemo(() => {
    const source = recommendedTracks.length > 0 ? recommendedTracks : tracks;
    const map = new Map<string, { id: string; title: string; artist: string; cover: string; track: Track }>();
    source.forEach((track) => {
      if (!track.album) return;
      const key = track.albumId || `${track.album}::${track.artist}`;
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          title: track.album,
          artist: track.artist,
          cover: track.cover,
          track,
        });
      }
    });
    return [...map.values()].slice(0, 6);
  }, [recommendedTracks, tracks]);

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[6.25rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex items-center justify-between gap-gutter-lg">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            navigate('search');
          }}
          className="relative flex-1 max-w-lg"
        >
          <span
            className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 z-10 text-dark-primary text-title-md pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            value={globalSearchQuery}
            onChange={(event) => setGlobalSearchQuery(event.target.value)}
            placeholder="Search for music..."
            className="w-full pl-11 pr-24 py-2 rounded-full bg-light-surface-container/80 dark:bg-dark-surface-container/60 backdrop-blur-xl border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:ring-1 focus:ring-dark-primary focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-3 top-1/2 -translate-y-1/2 z-10 px-2.5 py-0.5 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high/80 border border-black/10 dark:border-dark-outline-variant/40 text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-mono-sm hover:border-dark-primary"
          >
            Ctrl + K
          </button>
        </form>

        <WindowHeaderControls />
      </FixedPageHeader>

      {/* Hero built from the actual recommendation feed. */}
      <section
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className="relative rounded-xl overflow-hidden border border-white/15 min-h-72 flex items-center bg-dark-surface-container-low shadow-2xl"
      >
        <AnimatePresence mode="wait">
          <motion.img
            key={activeSlide.id}
            src={activeSlide.image}
            alt={activeSlide.title}
            referrerPolicy="no-referrer"
            initial={{ opacity: 0, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
            style={{ willChange: 'transform, opacity', backfaceVisibility: 'hidden' }}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
        </AnimatePresence>
        <div className="absolute inset-0 bg-gradient-to-r from-obsidian-deep via-obsidian-deep/85 to-obsidian-deep/20" />
        <div className="absolute inset-0 bg-gradient-to-t from-obsidian-deep/80 via-transparent to-transparent" />

        <div className="relative z-10 p-gutter-xl max-w-2xl flex flex-col gap-gutter-md">
          <div className="flex flex-col gap-1.5">
            <p className="font-label text-label-md uppercase tracking-[0.22em] text-violet-200/70">
              Good evening, {profile.name}
            </p>
            <h1 className="font-display text-display-lg text-dark-on-surface leading-tight">
              {activeSlide.title}
              <br />
              <span className="text-dark-primary">{activeSlide.artist}</span>
            </h1>
            <p className="font-body text-body-lg text-dark-on-surface-variant pt-1 max-w-lg">
              {activeSlide.subtitle}
            </p>
          </div>
          <div className="flex items-center gap-gutter-md pt-1">
            <button
              type="button"
              onClick={() => {
                if (activeSlide.track) playTrackEntity(activeSlide.track);
                else navigate('search');
              }}
              className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg shadow-lg hover:brightness-110 active:scale-95 transition-transform"
            >
              <span className="material-symbols-outlined text-title-md material-symbols-filled" aria-hidden="true">
                play_arrow
              </span>
              <span>{activeSlide.track ? 'Play now' : 'Search music'}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('search')}
              className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded-full bg-dark-surface-container-high/90 text-dark-on-surface border border-white/15 font-label text-label-lg hover:bg-dark-surface-bright active:scale-95 transition-colors"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                explore
              </span>
              <span>Explore</span>
            </button>
          </div>
        </div>

        {slides.length > 1 && (
          <div className="absolute bottom-4 right-5 z-10 flex items-center gap-gutter-sm">
            <div className="flex items-center gap-1.5 mr-1">
              {slides.map((slide, index) => (
                <button
                  key={slide.id}
                  type="button"
                  aria-label={`Featured track ${index + 1}`}
                  onClick={() => setHeroIdx(index)}
                  className={`rounded-full transition-all ${
                    index === safeHeroIdx
                      ? 'w-4 h-2 bg-dark-on-surface'
                      : 'w-1.5 h-1.5 bg-dark-outline hover:bg-dark-primary'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              aria-label="Previous featured"
              onClick={() => setHeroIdx((index) => (index - 1 + slides.length) % slides.length)}
              className="w-7 h-7 rounded-full bg-obsidian-deep/60 backdrop-blur-md border border-white/15 flex items-center justify-center text-dark-on-surface hover:bg-dark-surface-container-high"
            >
              <span className="material-symbols-outlined text-title-md">chevron_left</span>
            </button>
            <button
              type="button"
              aria-label="Next featured"
              onClick={() => setHeroIdx((index) => (index + 1) % slides.length)}
              className="w-7 h-7 rounded-full bg-obsidian-deep/60 backdrop-blur-md border border-white/15 flex items-center justify-center text-dark-on-surface hover:bg-dark-surface-container-high"
            >
              <span className="material-symbols-outlined text-title-md">chevron_right</span>
            </button>
          </div>
        )}
      </section>

      {/* Hits Right Now */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-gutter-sm">
            <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Hits Right Now
            </h2>
            <span className="rounded-full bg-dark-primary-container/20 px-2 py-0.5 font-mono text-[10px] text-dark-primary">
              Chart · ID
            </span>
          </div>
        </div>
        {hitsLoading ? (
            <motion.div
              key="hits-shimmer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-gutter-md"
            >
              {Array.from({ length: 6 }, (_, index) => (
                <ShimmerCard key={index} className="p-2.5" />
              ))}
            </motion.div>
          ) : hits.length === 0 ? (
            <p className="rounded-xl liquid-glass border border-white/15 px-5 py-4 text-center font-body text-label-md text-dark-on-surface-variant">
              Charts are unavailable right now. Your library is still ready to play.
            </p>
          ) : (
            <motion.div
              key="hits-loaded"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-gutter-md"
            >
              {hits.map((track, index) => (
                <motion.button
                  key={`hit-${track.id}`}
                  type="button"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: index * 0.035 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => playTrackEntity(track)}
                  className="group flex flex-col gap-gutter-sm text-left focus:outline-none"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-black/10 dark:border-dark-outline-variant/30 bg-dark-surface-container">
                    <LiquidImage
                      src={track.cover}
                      alt={track.title}
                      wrapperClassName="w-full h-full"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute left-2 top-2 rounded-full bg-obsidian-deep/75 px-2 py-0.5 font-mono text-[10px] text-white">
                      #{index + 1}
                    </span>
                  </div>
                  <p className="font-title text-title-md text-dark-on-surface truncate">{track.title}</p>
                  <p className="font-body text-label-sm text-dark-on-surface-variant truncate">{track.artist}</p>
                </motion.button>
              ))}
            </motion.div>
          )}
      </section>

      {/* Recently Played */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-gutter-sm">
            <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Recently Added
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('collection')}
            className="inline-flex items-center gap-1 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary"
          >
            <span>See all</span>
            <span className="material-symbols-outlined text-label-lg">arrow_forward</span>
          </button>
        </div>

        {hydrating ? (
            <motion.div
              key="recent-shimmer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-gutter-md items-stretch"
            >
              {Array.from({ length: 6 }, (_, index) => (
                <ShimmerCard key={index} className="p-2.5" />
              ))}
            </motion.div>
          ) : recentTracks.length === 0 ? (
            <motion.button
              key="recent-empty"
              type="button"
              onClick={() => navigate('search')}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="rounded-xl liquid-glass border border-white/15 px-6 py-8 text-center flex flex-col items-center gap-2"
            >
              <span className="material-symbols-outlined text-headline-lg text-dark-primary">library_music</span>
              <p className="font-title text-title-md text-dark-on-surface">Your library is empty</p>
              <p className="font-body text-label-md text-dark-on-surface-variant max-w-md">
                Search for a song or artist. The bridge stores real tracks, album art and
                metadata locally.
              </p>
            </motion.button>
          ) : (
            <motion.div
              key="recent-loaded"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-gutter-md items-stretch"
            >
              {recentTracks.map((track, index) => {
                const isCurrent = track.id === currentTrack.id;
                return (
                  <motion.button
                    key={track.id}
                    type="button"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3, delay: index * 0.04, ease: [0.16, 1, 0.3, 1] }}
                    whileHover={appearance.coverHoverLift ? { y: -4, scale: 1.015 } : { scale: 1.01 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={() => playTrackEntity(track)}
                    className="group flex flex-col gap-gutter-sm text-left focus:outline-none"
                  >
                    <div
                      className={`relative aspect-[4/3] w-full rounded-md overflow-hidden bg-dark-surface-container border transition-colors ${
                        isCurrent ? 'border-dark-primary shadow-lg' : 'border-black/10 dark:border-dark-outline-variant/30'
                      }`}
                    >
                      <LiquidImage
                        src={track.cover}
                        alt={track.title}
                        wrapperClassName="w-full h-full"
                        className="w-full h-full object-cover transition-transform duration-shared-element"
                      />
                      <span
                        className={`absolute bottom-2 right-2 z-20 w-8 h-8 rounded-full backdrop-blur-md border border-white/20 flex items-center justify-center transition-colors ${
                          isCurrent
                            ? 'bg-dark-primary-container text-dark-on-primary-container'
                            : 'bg-obsidian-deep/75 text-dark-on-surface group-hover:bg-dark-primary-container'
                        }`}
                      >
                        <span className="material-symbols-outlined text-title-md material-symbols-filled">
                          play_arrow
                        </span>
                      </span>
                    </div>
                    <div className="flex flex-col min-w-0">
                      <h3 className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {track.title}
                      </h3>
                      <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {track.artist}
                      </p>
                    </div>
                  </motion.button>
                );
              })}
            </motion.div>
          )}
      </section>

      {/* Recommendation feed from the live CBF engine. */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Recommended For You
              </h2>
            </div>
            <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant pl-3">
              Fresh picks from your library, chosen for the moment you’re in.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('collection')}
            className="inline-flex items-center gap-1 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary"
          >
            <span>See all</span>
            <span className="material-symbols-outlined text-label-lg">arrow_forward</span>
          </button>
        </div>

        {recommendations.length === 0 ? (
          <div className="rounded-xl liquid-glass border border-white/15 px-6 py-7 text-center">
            <p className="font-title text-title-md text-dark-on-surface">The model is waiting for music</p>
            <p className="mt-1 font-body text-label-md text-dark-on-surface-variant">
              Recommendations appear after the first search or discography harvest.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-gutter-md items-stretch">
            {recommendations.map((track, index) => {
              const isCurrent = track.id === currentTrack.id;
              return (
                <motion.button
                  key={track.id}
                  type="button"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.05, ease: [0.16, 1, 0.3, 1] }}
                  whileHover={appearance.coverHoverLift ? { y: -4, scale: 1.015 } : { scale: 1.01 }}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => playTrackEntity(track)}
                  className="group flex flex-col gap-gutter-sm text-left focus:outline-none p-3 rounded-lg bg-light-surface-container/50 dark:bg-dark-surface-container/40 border border-black/10 dark:border-white/10"
                >
                  <div
                    className={`relative aspect-square w-full rounded-md overflow-hidden bg-dark-surface-container border transition-colors ${
                      isCurrent ? 'border-dark-primary shadow-lg' : 'border-black/10 dark:border-dark-outline-variant/30'
                    }`}
                  >
                    <LiquidImage
                      src={track.cover}
                      alt={track.title}
                      wrapperClassName="w-full h-full"
                      className="w-full h-full object-cover transition-transform duration-shared-element"
                    />
                    <span
                      className={`absolute bottom-2 right-2 z-20 w-8 h-8 rounded-full backdrop-blur-md border border-white/20 flex items-center justify-center transition-colors ${
                        isCurrent
                          ? 'bg-dark-primary-container text-dark-on-primary-container'
                          : 'bg-obsidian-deep/75 text-dark-on-surface group-hover:bg-dark-primary-container'
                      }`}
                    >
                      <span className="material-symbols-outlined text-title-md material-symbols-filled">
                        play_arrow
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <h3 className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                      {track.title}
                    </h3>
                    <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {track.artist}
                    </p>
                  </div>
                </motion.button>
              );
            })}
          </div>
        )}
      </section>

      {/* AI-Powered Recommendations: Personalized suggestions from Gemini */}
      {aiRecommendations.length > 0 && (
        <section className="flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-lavender-glow" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  AI Picks for You
                </h2>
              </div>
              <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant pl-3">
                Personalized recommendations based on your taste profile
              </p>
            </div>
            {isGettingRecommendations && (
              <span className="material-symbols-outlined animate-spin text-lavender-glow text-title-md">
                progress_activity
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-gutter-md items-stretch">
            {aiRecommendations.map((rec, index) => (
              <motion.button
                key={`${rec.artist}-${rec.title}-${index}`}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: index * 0.05, ease: [0.16, 1, 0.3, 1] }}
                whileHover={appearance.coverHoverLift ? { y: -4, scale: 1.015 } : { scale: 1.01 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => {
                  // Search for this track to add/play
                  setGlobalSearchQuery(`${rec.title} ${rec.artist}`);
                  navigate('search');
                }}
                className="group flex flex-col gap-gutter-sm text-left focus:outline-none p-3 rounded-lg bg-light-surface-container/50 dark:bg-dark-surface-container/40 border border-black/10 dark:border-white/10 hover:border-lavender-glow/50"
              >
                <div className="relative aspect-square w-full rounded-md overflow-hidden bg-dark-surface-container border border-lavender-glow/30">
                  <div className="absolute inset-0 flex items-center justify-center text-lavender-glow/50">
                    <span className="material-symbols-outlined text-display-lg">auto_awesome</span>
                  </div>
                  <span className="absolute bottom-2 right-2 z-20 w-8 h-8 rounded-full backdrop-blur-md border border-white/20 bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center">
                    <span className="material-symbols-outlined text-title-md material-symbols-filled">search</span>
                  </span>
                </div>
                <div className="flex flex-col min-w-0">
                  <h3 className="font-title text-body-md text-light-on-surface dark:text-dark-on-surface truncate">
                    {rec.title}
                  </h3>
                  <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {rec.artist}
                  </p>
                  <p className="font-body text-label-sm text-lavender-glow truncate" title={rec.reason}>
                    {rec.reason}
                  </p>
                </div>
              </motion.button>
            ))}
          </div>
        </section>
      )}

      {/* Made for You: local playlists only. */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Made for You
              </h2>
            </div>
            <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant pl-3">
              Your playlists, synced to the local library.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('playlists')}
            className="inline-flex items-center gap-1 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary"
          >
            <span>See all</span>
            <span className="material-symbols-outlined text-label-lg">arrow_forward</span>
          </button>
        </div>

        {madeForYou.length === 0 ? (
          <div className="rounded-xl liquid-glass border border-white/15 px-6 py-7 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-title text-title-md text-dark-on-surface">No playlists yet</p>
              <p className="mt-1 font-body text-label-md text-dark-on-surface-variant">
                Build a mix from your library, or import a public playlist.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveModal({ type: 'create-playlist' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110"
            >
              <span className="material-symbols-outlined text-title-md">add</span>
              Create playlist
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">
            {madeForYou.map((playlist, index) => (
              <motion.button
                key={playlist.id}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, delay: index * 0.05, ease: [0.16, 1, 0.3, 1] }}
                whileHover={{ y: -3, scale: 1.015 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => playPlaylist(playlist.id)}
                className="group relative min-h-[104px] rounded-md overflow-hidden border border-white/15 flex items-center justify-between p-5 gap-4 text-left"
              >
                <LiquidImage
                  src={playlist.cover}
                  alt={playlist.name}
                  wrapperClassName="absolute inset-0 w-full h-full"
                  className="w-full h-full object-cover transition-transform duration-shared-element"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-obsidian-deep/90 via-obsidian-deep/65 to-obsidian-deep/30 z-10" />
                <div className="relative z-20 flex flex-col min-w-0 pr-2">
                  <h3 className="font-title text-title-md text-dark-on-surface truncate">{playlist.name}</h3>
                  <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                    {playlist.trackIds.length} tracks • {playlist.updatedLabel}
                  </p>
                </div>
                <span className="relative z-20 w-8 h-8 rounded-full bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center shrink-0 shadow-lg group-hover:scale-110 transition-transform">
                  <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                </span>
              </motion.button>
            ))}
          </div>
        )}
      </section>

      {/* Albums derived from real tracks. */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-gutter-sm">
            <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Recommended Albums
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('collection')}
            className="inline-flex items-center gap-1 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-dark-primary"
          >
            <span>See all</span>
            <span className="material-symbols-outlined text-label-lg">arrow_forward</span>
          </button>
        </div>

        {recommendedAlbums.length === 0 ? (
          <div className="rounded-xl liquid-glass border border-white/15 px-6 py-7 text-center">
            <p className="font-title text-title-md text-dark-on-surface">No album metadata yet</p>
            <p className="mt-1 font-body text-label-md text-dark-on-surface-variant">
              Album covers and release details arrive automatically with each harvest.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-gutter-md items-stretch">
            {recommendedAlbums.map((album, index) => (
              <motion.button
                key={album.id}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: index * 0.04, ease: [0.16, 1, 0.3, 1] }}
                whileHover={appearance.coverHoverLift ? { y: -4, scale: 1.02 } : { scale: 1.015 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => playTrackEntity(album.track)}
                className="group aspect-[4/3] rounded-md overflow-hidden border border-black/10 dark:border-dark-outline-variant/30 relative text-left"
                title={`${album.title} — ${album.artist}`}
              >
                <LiquidImage
                  src={album.cover}
                  alt={album.title}
                  wrapperClassName="w-full h-full"
                  className="w-full h-full object-cover transition-transform duration-shared-element"
                />
                <div className="absolute inset-x-0 bottom-0 z-20 p-3 bg-gradient-to-t from-obsidian-deep/90 to-transparent">
                  <span className="font-label text-label-sm text-dark-on-surface truncate block">{album.title}</span>
                  <span className="font-body text-label-sm text-dark-on-surface-variant truncate block">{album.artist}</span>
                </div>
              </motion.button>
            ))}
          </div>
        )}
      </section>
    </main>
  );
};
