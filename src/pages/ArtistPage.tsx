import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FixedPageHeader } from '../components/FixedPageHeader';
import { LiquidImage } from '../components/Shimmer';
import { WindowHeaderControls } from '../components/WindowHeaderControls';
import { useNyrPlay } from '../context/NyrPlayContext';
import { api, ApiError } from '../lib/api';
import type {
  AlbumSummary,
  ArtistSummary,
  HarvestHandle,
  HarvestJob,
  Track,
} from '../types/nyrplay';

interface ArtistResponse {
  artist: ArtistSummary;
  tracks: Track[];
  albums: AlbumSummary[];
  harvest: HarvestHandle | null;
}

const isSingleRelease = (album: AlbumSummary) => /single|ep/i.test(album.albumType || '');

export const ArtistPage: React.FC = () => {
  const {
    tracks,
    selectedArtistId,
    navigate,
    playTrackEntity,
    addToQueue,
    shuffle,
    toggleShuffle,
    globalSearchQuery,
    setGlobalSearchQuery,
    setCommandPaletteOpen,
    pushToast,
    appearance,
    registerCatalogTracks,
    refreshLibrary,
  } = useNyrPlay();

  const [data, setData] = useState<ArtistResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [releaseFilter, setReleaseFilter] = useState<'all' | 'Albums' | 'Singles & EPs'>('all');
  const [selectedAlbumId, setSelectedAlbumId] = useState('');
  const [harvestJobId, setHarvestJobId] = useState('');
  const [harvestJob, setHarvestJob] = useState<HarvestJob | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const artistId = useMemo(() => {
    if (selectedArtistId) return selectedArtistId;
    return tracks.find((track) => track.artistId)?.artistId || '';
  }, [selectedArtistId, tracks]);

  const loadArtist = useCallback(
    async (id: string, ensure: boolean) => {
      const response = await api.artist(id, ensure);
      setData(response);
      registerCatalogTracks([
        ...response.tracks,
        ...response.albums.flatMap((album) => album.tracks ?? []),
      ]);
      if (response.harvest?.jobId) {
        setHarvestJobId(response.harvest.jobId);
      }
      if (response.harvest?.status === 'fresh') {
        setHarvestJob((current) =>
          current && current.status === 'running' ? current : null
        );
      }
      return response;
    },
    [registerCatalogTracks]
  );

  useEffect(() => {
    if (!artistId) {
      setLoading(false);
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    loadArtist(artistId, true)
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'The artist could not be loaded.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artistId, loadArtist]);

  useEffect(() => {
    if (!harvestJobId) return;
    let cancelled = false;
    let timer = 0;

    const poll = async () => {
      try {
        const job = await api.job(harvestJobId);
        if (cancelled) return;
        setHarvestJob(job);
        if (job.status === 'completed' || job.status === 'failed') {
          setHarvestJobId('');
          if (job.status === 'completed') {
            await refreshLibrary();
            if (artistId) await loadArtist(artistId, false);
            pushToast(
              'Discography updated',
              `${job.artistName || 'Artist'} • ${job.newTracks} new tracks`,
              'success'
            );
          } else {
            pushToast('Discography harvest failed', job.error || 'Try again.', 'warning');
          }
          return;
        }
        timer = window.setTimeout(poll, 1200);
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 2400);
      }
    };

    poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [harvestJobId, artistId, loadArtist, refreshLibrary, pushToast]);

  const visibleAlbums = useMemo(() => {
    const albums = data?.albums ?? [];
    const query = globalSearchQuery.trim().toLowerCase();
    return albums.filter((album) => {
      const categoryOk =
        releaseFilter === 'all' ||
        (releaseFilter === 'Albums' ? !isSingleRelease(album) : isSingleRelease(album));
      const queryOk =
        !query ||
        album.title.toLowerCase().includes(query) ||
        (album.tracks ?? []).some((track) => track.title.toLowerCase().includes(query));
      return categoryOk && queryOk;
    });
  }, [data, releaseFilter, globalSearchQuery]);

  const spotlightAlbum = useMemo(() => {
    const albums = data?.albums ?? [];
    return (
      albums.find((album) => album.id === selectedAlbumId) ??
      visibleAlbums[0] ??
      albums[0] ??
      null
    );
  }, [data, selectedAlbumId, visibleAlbums]);

  useEffect(() => {
    if (selectedAlbumId) return;
    const first = data?.albums?.[0];
    if (first) setSelectedAlbumId(first.id);
  }, [data, selectedAlbumId]);

  const spotlightTracks = useMemo(() => {
    if (!spotlightAlbum) return (data?.tracks ?? []).slice(0, 20);
    if (spotlightAlbum.tracks?.length) return spotlightAlbum.tracks;
    return (data?.tracks ?? []).filter((track) => track.albumId === spotlightAlbum.id);
  }, [spotlightAlbum, data]);

  const otherArtists = useMemo(() => {
    const map = new Map<string, { id: string; name: string; cover: string; count: number }>();
    tracks.forEach((track) => {
      if (!track.artistId || track.artistId === artistId) return;
      const current = map.get(track.artistId);
      if (current) current.count += 1;
      else map.set(track.artistId, { id: track.artistId, name: track.artist, cover: track.cover, count: 1 });
    });
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 4);
  }, [tracks, artistId]);

  const runHarvest = async () => {
    if (!artistId || refreshing) return;
    setRefreshing(true);
    try {
      const handle = await api.harvest(artistId, true);
      if (handle.jobId) {
        setHarvestJobId(handle.jobId);
        pushToast('Discography rescan queued', 'Every release is checked again; duplicates are skipped.', 'info');
      }
    } catch (err) {
      pushToast(
        'Could not rescan artist',
        err instanceof ApiError ? err.message : 'Try again in a moment.',
        'warning'
      );
    } finally {
      setRefreshing(false);
    }
  };

  const artist = data?.artist;
  const heroCover = artist?.cover || data?.tracks[0]?.cover || '';
  const harvestLive =
    harvestJob?.status === 'queued' ||
    harvestJob?.status === 'running' ||
    (Boolean(harvestJobId) && !harvestJob);

  const noArtist = !artistId && !loading;
  const missingArtist = Boolean(artistId) && !loading && !artist;

  return (
    <main className="flex-1 min-w-0 px-8 lg:px-10 pt-[6.25rem] pb-10 flex flex-col gap-7">
      <FixedPageHeader className="flex items-center justify-between gap-gutter-lg">
        <div className="flex items-center gap-gutter-md flex-1 min-w-0">
          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.95 }}
            type="button"
            aria-label="Back to Home"
            onClick={() => navigate('home')}
            className="inline-flex items-center gap-gutter-xs px-3 py-2 rounded-full bg-light-surface-container/80 dark:bg-dark-surface-container/65 backdrop-blur-xl border border-black/10 dark:border-white/15 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors shrink-0"
          >
            <span className="material-symbols-outlined text-title-md">arrow_back</span>
            <span className="font-label text-label-md">Back</span>
          </motion.button>
          <div className="relative flex-1 max-w-md">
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
              placeholder="Filter this discography..."
              className="w-full pl-11 pr-20 py-2 rounded-full bg-light-surface-container/80 dark:bg-dark-surface-container/60 backdrop-blur-xl border border-black/10 dark:border-white/15 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-dark-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 z-10 px-2.5 py-0.5 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high/80 border border-black/10 dark:border-dark-outline-variant/40 text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-mono-sm"
            >
              Ctrl + K
            </button>
          </div>
        </div>

        <WindowHeaderControls />
      </FixedPageHeader>

      {loading ? (
        <section className="relative rounded-xl overflow-hidden border border-white/15 min-h-72 flex items-end bg-dark-surface-container-low">
          <div className="w-full p-gutter-xl flex flex-col gap-3">
            <div className="h-4 w-40 rounded shimmer-surface" />
            <div className="h-12 w-80 max-w-full rounded shimmer-surface" />
            <div className="h-4 w-64 max-w-full rounded shimmer-surface" />
          </div>
        </section>
      ) : noArtist || missingArtist ? (
        <section className="rounded-xl liquid-glass border border-white/15 p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[44px] text-dark-primary">artist</span>
          <h1 className="font-headline text-headline-lg text-dark-on-surface">
            {missingArtist ? 'Artist could not be loaded' : 'Pick an artist'}
          </h1>
          <p className="font-body text-body-md text-dark-on-surface-variant max-w-md">
            {error ||
              'Search for an artist. NyrPlay then fetches every album, single and music video before ranking the catalog locally.'}
          </p>
          <button
            type="button"
            onClick={() => navigate('search')}
            className="mt-1 px-5 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg hover:brightness-110"
          >
            Search for Artist
          </button>
          {otherArtists.length > 0 && (
            <div className="mt-4 grid grid-cols-2 gap-2 w-full max-w-lg">
              {otherArtists.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate('artist', { artistId: item.id })}
                  className="flex items-center gap-2 rounded-lg border border-white/10 p-2 text-left hover:border-dark-primary/50"
                >
                  <LiquidImage
                    src={item.cover}
                    alt={item.name}
                    wrapperClassName="w-9 h-9 rounded-full shrink-0"
                    className="w-full h-full object-cover"
                  />
                  <span className="font-title text-label-md text-dark-on-surface truncate">{item.name}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="relative rounded-xl overflow-hidden border border-white/15 min-h-72 flex items-end bg-dark-surface-container-low shadow-2xl"
          >
            <LiquidImage
              src={heroCover}
              alt={artist?.name || 'Artist'}
              wrapperClassName="absolute inset-0 z-0 w-full h-full"
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 z-[2] bg-gradient-to-r from-obsidian-deep via-obsidian-deep/80 to-obsidian-deep/25" />
            <div className="absolute inset-0 z-[2] bg-gradient-to-t from-obsidian-deep/95 via-transparent to-transparent" />

            <div className="relative z-10 w-full p-gutter-xl flex flex-wrap items-end justify-between gap-gutter-lg">
              <div className="flex flex-col gap-gutter-sm max-w-2xl">
                <div className="inline-flex items-center gap-gutter-xs w-fit px-3 py-1 rounded-full bg-dark-primary-container/30 backdrop-blur-md border border-dark-primary/40">
                  <span className="material-symbols-outlined text-title-md text-dark-primary material-symbols-filled">
                    verified
                  </span>
                  <span className="font-label text-label-md text-dark-on-surface">Verified artist</span>
                </div>
                <h1 className="font-display text-display-lg text-dark-on-surface">{artist?.name}</h1>
                <div className="flex flex-wrap items-center gap-gutter-md text-dark-on-surface-variant">
                  <span className="font-mono text-mono-md text-dark-on-surface tabular-nums">
                    {(artist?.trackCount ?? data?.tracks.length ?? 0).toLocaleString()} tracks in library
                  </span>
                  {artist?.monthlyListeners && (
                    <>
                      <span aria-hidden="true">•</span>
                      <span className="font-body text-body-md">{artist.monthlyListeners} monthly listeners</span>
                    </>
                  )}
                  {!artist?.monthlyListeners && artist?.subscribers && (
                    <>
                      <span aria-hidden="true">•</span>
                      <span className="font-body text-body-md">{artist.subscribers} subscribers</span>
                    </>
                  )}
                </div>
                {artist?.description && (
                  <p className="font-body text-label-md text-dark-on-surface-variant line-clamp-2 max-w-xl">
                    {artist.description}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-gutter-md shrink-0">
                <motion.button
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  disabled={!data?.tracks.length}
                  onClick={() => {
                    const list = data?.tracks ?? [];
                    if (list.length === 0) return;
                    playTrackEntity(list[0]);
                    list.slice(1, 25).forEach((tr) => addToQueue(tr.id));
                  }}
                  className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg shadow-lg hover:brightness-110 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                  <span>Play Artist</span>
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  disabled={!data?.tracks.length}
                  onClick={() => {
                    const pool = data?.tracks ?? [];
                    if (pool.length > 0) {
                      if (!shuffle) toggleShuffle();
                      const firstIdx = Math.floor(Math.random() * pool.length);
                      playTrackEntity(pool[firstIdx]);
                      pool
                        .filter((_, idx) => idx !== firstIdx)
                        .slice(0, 20)
                        .forEach((tr) => addToQueue(tr.id));
                    }
                  }}
                  className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded-full bg-dark-surface-container-high/80 backdrop-blur-md text-dark-on-surface border border-white/15 font-label text-label-lg hover:bg-dark-surface-bright disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-title-md">shuffle</span>
                  <span>Shuffle</span>
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  onClick={runHarvest}
                  disabled={refreshing || harvestLive}
                  className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2.5 rounded-full border bg-dark-surface-container-high/70 border-white/15 text-dark-on-surface font-label text-label-lg transition-colors disabled:opacity-60"
                >
                  <span className={`material-symbols-outlined text-title-md ${refreshing || harvestLive ? 'animate-spin' : ''}`}>
                    sync
                  </span>
                  <span>{harvestLive ? 'Scanning' : 'Rescan'}</span>
                </motion.button>
              </div>
            </div>
          </motion.section>

          {harvestLive && (
            <section className="rounded-xl liquid-glass border border-dark-primary/35 p-4 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-title text-title-md text-dark-on-surface">
                  {harvestJob?.stage === 'songs'
                    ? 'Scanning popular songs'
                    : harvestJob?.stage === 'videos'
                      ? 'Checking music videos'
                      : `Reading ${harvestJob?.currentAlbum || 'the full discography'}`}
                </p>
                <span className="font-mono text-mono-sm text-dark-on-surface-variant tabular-nums">
                  {harvestJob?.albumsDone ?? 0}/{harvestJob?.albumsTotal ?? '—'} releases •{' '}
                  {harvestJob?.newTracks ?? 0} new • {harvestJob?.existingTracks ?? 0} known
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <motion.div
                  animate={{
                    width:
                      harvestJob && harvestJob.albumsTotal > 0
                        ? `${Math.max(6, Math.round((harvestJob.albumsDone / harvestJob.albumsTotal) * 100))}%`
                        : '12%',
                  }}
                  transition={{ duration: 0.4 }}
                  className="h-full rounded-full bg-gradient-to-r from-dark-primary-container to-lavender-glow"
                />
              </div>
            </section>
          )}

          <div className="grid grid-cols-12 gap-gutter-lg items-start">
            <section className="col-span-12 lg:col-span-7 flex flex-col gap-gutter-md">
              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <div className="flex items-center gap-gutter-sm">
                  <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                  <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                    Albums &amp; Discography
                  </h2>
                </div>

                <div className="flex items-center gap-gutter-xs p-1 rounded-full bg-dark-surface-container-lowest/55 border border-white/10">
                  {(['all', 'Albums', 'Singles & EPs'] as const).map((filter) => {
                    const active = releaseFilter === filter;
                    return (
                      <motion.button
                        key={filter}
                        type="button"
                        whileTap={{ scale: 0.95 }}
                        onClick={() => setReleaseFilter(filter)}
                        className={`relative px-3 py-1 rounded-full font-label text-label-md transition-colors ${
                          active
                            ? 'text-dark-on-primary-container'
                            : 'text-dark-on-surface-variant hover:text-dark-on-surface'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="artistReleasePill"
                            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                            className="absolute inset-0 rounded-full bg-dark-primary-container"
                          />
                        )}
                        <span className="relative z-10">{filter === 'all' ? 'All' : filter}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {visibleAlbums.length === 0 ? (
                <div className="rounded-xl liquid-glass border border-white/15 p-8 text-center">
                  <p className="font-title text-title-md text-dark-on-surface">No releases match this filter</p>
                  <p className="mt-1 font-body text-label-md text-dark-on-surface-variant">
                    Album dan single akan dimuat saat profil artis dibuka.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-md items-stretch">
                  <AnimatePresence mode="popLayout">
                    {visibleAlbums.map((album, index) => {
                      const selected = album.id === spotlightAlbum?.id;
                      return (
                        <motion.button
                          key={album.id}
                          layout
                          initial={{ opacity: 0, y: 10, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.94 }}
                          transition={{ duration: 0.22, delay: index * 0.03 }}
                          whileHover={appearance.coverHoverLift ? { y: -4 } : undefined}
                          whileTap={{ scale: 0.98 }}
                          type="button"
                          onClick={() => setSelectedAlbumId(album.id)}
                          className={`group text-left p-4 rounded-xl liquid-glass border flex flex-col gap-3 transition-colors ${
                            selected ? 'border-dark-primary/70' : 'border-white/10 hover:border-dark-primary/40'
                          }`}
                        >
                          <div className="relative aspect-square w-full rounded-md overflow-hidden bg-dark-surface-container">
                            <LiquidImage
                              src={album.cover}
                              alt={album.title}
                              wrapperClassName="w-full h-full"
                              className="w-full h-full object-cover transition-transform duration-shared-element"
                            />
                            {selected && (
                              <span className="absolute top-2 left-2 z-20 px-2 py-0.5 rounded-sm bg-obsidian-deep/80 backdrop-blur-md border border-dark-primary/40 font-mono text-mono-sm text-dark-primary">
                                SELECTED
                              </span>
                            )}
                            <span
                              className={`absolute bottom-2 right-2 z-20 w-9 h-9 rounded-full flex items-center justify-center shadow-lg transition-colors ${
                                selected
                                  ? 'bg-dark-primary-container text-dark-on-primary-container'
                                  : 'bg-obsidian-deep/80 backdrop-blur-md border border-white/15 text-dark-on-surface group-hover:bg-dark-primary-container group-hover:text-dark-on-primary-container'
                              }`}
                            >
                              <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5 min-w-0 px-1 pb-1">
                            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                              {album.title}
                            </h3>
                            <p className="font-mono text-mono-sm text-dark-on-surface-variant tabular-nums truncate">
                              {album.year || '—'} • {isSingleRelease(album) ? 'Single / EP' : 'Album'} •{' '}
                              {album.trackCount || album.tracks?.length || 0} tracks
                            </p>
                          </div>
                        </motion.button>
                      );
                    })}
                  </AnimatePresence>
                </div>
              )}
            </section>

            <section className="col-span-12 lg:col-span-5 p-gutter-lg rounded-xl liquid-glass border border-white/15">
              <AnimatePresence mode="wait">
                <motion.div
                  key={spotlightAlbum?.id ?? 'artist-tracks'}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.22 }}
                  className="flex flex-col gap-gutter-md"
                >
                  <div className="flex items-center gap-gutter-md pb-gutter-md border-b border-white/10">
                    <LiquidImage
                      src={spotlightAlbum?.cover || heroCover}
                      alt={spotlightAlbum?.title || artist?.name || 'Artist'}
                      wrapperClassName="w-20 h-20 rounded-md border border-dark-primary/40 shadow-lg shrink-0"
                      className="w-full h-full object-cover"
                    />
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-sm bg-dark-primary-container/25 border border-dark-primary/35 font-mono text-mono-sm text-dark-primary">
                          {spotlightAlbum ? (isSingleRelease(spotlightAlbum) ? 'SINGLE / EP' : 'ALBUM') : 'TOP TRACKS'}
                        </span>
                        <span className="font-mono text-mono-sm text-dark-on-surface-variant tabular-nums">
                          {spotlightAlbum?.year || artist?.name} • {spotlightTracks.length} tracks
                        </span>
                      </div>
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {spotlightAlbum?.title || artist?.name}
                      </h2>
                      <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                        {spotlightAlbum ? 'Select any album to inspect its tracklist' : 'Most played artist tracks in your library'}
                      </p>
                    </div>
                  </div>

                  {spotlightTracks.length === 0 ? (
                    <p className="py-6 text-center font-body text-label-md text-dark-on-surface-variant">
                      No tracks are linked to this release yet. A rescan will fetch them.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {spotlightTracks.map((row, index) => (
                        <motion.button
                          key={row.id}
                          whileHover={{ x: 2 }}
                          whileTap={{ scale: 0.99 }}
                          type="button"
                          onClick={() => playTrackEntity(row)}
                          className="w-full px-4 py-3 rounded-lg border border-transparent flex items-center justify-between gap-3 text-left transition-colors hover:bg-white/5"
                        >
                          <div className="flex items-center gap-gutter-md min-w-0">
                            <span className="font-mono text-mono-md w-5 text-center tabular-nums text-dark-on-surface-variant">
                              {String(index + 1).padStart(2, '0')}
                            </span>
                            <div className="min-w-0">
                              <p className="font-title text-body-md truncate text-light-on-surface dark:text-dark-on-surface">
                                {row.title}
                              </p>
                              <p className="font-body text-label-sm text-dark-on-surface-variant truncate">
                                {row.artist}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-gutter-md shrink-0">
                            <span className="font-mono text-mono-sm text-dark-on-surface-variant tabular-nums">
                              {row.bpm} BPM
                            </span>
                            <span className="font-mono text-mono-sm text-dark-on-surface tabular-nums">{row.durationLabel}</span>
                          </div>
                        </motion.button>
                      ))}
                    </div>
                  )}

                  <div className="pt-gutter-sm border-t border-white/10 flex items-center justify-between">
                    <motion.button
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      disabled={spotlightTracks.length === 0}
                      onClick={() => {
                        if (spotlightTracks.length === 0) return;
                        playTrackEntity(spotlightTracks[0]);
                        spotlightTracks.slice(1).forEach((tr) => addToQueue(tr.id));
                      }}
                      className="inline-flex items-center gap-gutter-xs px-4 py-2 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md hover:brightness-110 disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-title-md material-symbols-filled">play_arrow</span>
                      <span>Play {spotlightAlbum ? 'Album' : 'Artist'}</span>
                    </motion.button>
                    <motion.button
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => navigate('lyrics')}
                      className="inline-flex items-center gap-gutter-xs px-4 py-2 rounded-full bg-dark-surface-container-high/70 border border-white/10 text-dark-on-surface font-label text-label-md hover:bg-dark-surface-bright"
                    >
                      <span className="material-symbols-outlined text-title-md">lyrics</span>
                      <span>Open Lyrics</span>
                    </motion.button>
                  </div>
                </motion.div>
              </AnimatePresence>
            </section>
          </div>

          {otherArtists.length > 0 && (
            <section className="flex flex-col gap-gutter-md">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-1 h-5 rounded-full bg-dark-primary-container" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  More In Your Library
                </h2>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">
                {otherArtists.map((item) => (
                  <motion.button
                    key={item.id}
                    whileHover={{ y: -3, scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    type="button"
                    onClick={() => navigate('artist', { artistId: item.id })}
                    className="p-4 rounded-xl liquid-glass border border-white/10 hover:border-dark-primary/50 flex items-center gap-4 text-left transition-colors"
                  >
                    <LiquidImage
                      src={item.cover}
                      alt={item.name}
                      wrapperClassName="w-12 h-12 rounded-full border border-dark-primary/40 shrink-0"
                      className="w-full h-full object-cover"
                    />
                    <div className="min-w-0">
                      <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {item.name}
                      </h3>
                      <p className="font-body text-label-md text-dark-on-surface-variant truncate">
                        {item.count} tracks in library
                      </p>
                    </div>
                  </motion.button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
};
