import React, { useId } from 'react';
import { LiquidImage } from './Shimmer';
import { LIKED_PLAYLIST_COVER, LIKED_PLAYLIST_ID } from '../utils/likedPlaylist';

export const PlaylistCoverSkeleton: React.FC<{ iconSize?: string }> = ({
  iconSize = 'text-display-sm',
}) => (
  <div className="w-full h-full relative overflow-hidden bg-gradient-to-br from-dark-surface-container-high via-dark-surface-container to-obsidian-deep flex flex-col items-center justify-center gap-2 select-none">
    <div
      className="absolute inset-0 opacity-30"
      style={{
        background:
          'radial-gradient(circle at 25% 25%, rgba(var(--nyr-accent-rgb, 124, 58, 237), 0.35), transparent 60%)',
      }}
    />
    <span className={`relative z-10 material-symbols-outlined ${iconSize} text-dark-primary/80 animate-pulse`}>
      queue_music
    </span>
    <div className="relative z-10 flex items-center gap-1 opacity-60">
      <span className="w-6 h-1.5 rounded-full bg-white/20" />
      <span className="w-3 h-1.5 rounded-full bg-dark-primary/50" />
    </div>
  </div>
);

export const LikedSongsVectorCover: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const gradId = useId();
  return (
    <div
      className="w-full h-full relative overflow-hidden flex items-center justify-center select-none"
      style={{
        background: 'linear-gradient(145deg, #1a1924 0%, #121218 58%, #0c0c10 100%)',
      }}
    >
      {/* Subtle architectural accent wash in top-left corner */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 20% 18%, rgba(var(--nyr-accent-rgb, 124, 58, 237), 0.28), transparent 62%)',
        }}
      />
      {/* Delicate hairline geometric ring */}
      <div
        aria-hidden="true"
        className="absolute rounded-full border border-white/[0.06]"
        style={{
          width: compact ? '72%' : '62%',
          height: compact ? '72%' : '62%',
        }}
      />
      {/* Minimalist satin vector heart emblem */}
      <svg
        viewBox="0 0 64 64"
        aria-hidden="true"
        className="relative z-10"
        style={{
          width: compact ? '48%' : '42%',
          height: compact ? '48%' : '42%',
          filter: 'drop-shadow(0 6px 16px rgba(var(--nyr-accent-rgb, 124, 58, 237), 0.25))',
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="12%" y1="10%" x2="88%" y2="90%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
            <stop offset="55%" stopColor="var(--nyr-accent-soft, #DDD6FE)" stopOpacity="0.92" />
            <stop offset="100%" stopColor="var(--nyr-accent, #A855F7)" stopOpacity="0.88" />
          </linearGradient>
        </defs>
        <path
          d="M32 54.2C31.2 54.2 30.5 53.9 29.9 53.4C21.2 46 10 36.2 10 24.4C10 16.5 16.1 10.5 23.4 10.5C27.5 10.5 30.4 12.6 32 15.1C33.6 12.6 36.5 10.5 40.6 10.5C47.9 10.5 54 16.5 54 24.4C54 36.2 42.8 46 34.1 53.4C33.5 53.9 32.8 54.2 32 54.2Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    </div>
  );
};

interface PlaylistCoverArtworkProps {
  playlistId?: string;
  cover?: string;
  alt: string;
  wrapperClassName?: string;
  className?: string;
  iconSize?: string;
  compact?: boolean;
}

export const PlaylistCoverArtwork: React.FC<PlaylistCoverArtworkProps> = ({
  playlistId,
  cover,
  alt,
  wrapperClassName = 'w-full h-full',
  className = 'w-full h-full object-cover',
  iconSize,
  compact = false,
}) => {
  const isLikedCover =
    cover === LIKED_PLAYLIST_COVER || (playlistId === LIKED_PLAYLIST_ID && !cover);

  if (isLikedCover) {
    return (
      <div className={`relative overflow-hidden ${wrapperClassName}`} aria-label={alt}>
        <LikedSongsVectorCover compact={compact} />
      </div>
    );
  }

  if (!cover) {
    return (
      <div className={`relative overflow-hidden ${wrapperClassName}`} aria-label={alt}>
        <PlaylistCoverSkeleton iconSize={iconSize} />
      </div>
    );
  }

  return (
    <LiquidImage
      src={cover}
      alt={alt}
      wrapperClassName={wrapperClassName}
      className={className}
    />
  );
};
