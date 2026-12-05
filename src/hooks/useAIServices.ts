import { useCallback, useState } from 'react';
import {
  classifyTrack,
  getAIRecommendations,
  type TrackCategory,
  type UserTrackSummary,
  type RecommendationResult,
} from '../lib/desktop';

/**
 * Hook for AI-powered music services using Gemini
 */
export function useAIServices() {
  const [isClassifying, setIsClassifying] = useState(false);
  const [isGettingRecommendations, setIsGettingRecommendations] = useState(false);

  /**
   * Classify a track into category (official, slowed_reverb, speedrun, trending_tiktok, other)
   */
  const classifyTrackCategory = useCallback(
    async (title: string, artist: string, album?: string, durationSec?: number): Promise<TrackCategory | null> => {
      setIsClassifying(true);
      try {
        const result = await classifyTrack(title, artist, album, durationSec);
        return result;
      } catch (error) {
        console.error('Track classification failed:', error);
        return null;
      } finally {
        setIsClassifying(false);
      }
    },
    []
  );

  /**
   * Get AI-powered music recommendations based on user's library
   */
  const getRecommendations = useCallback(
    async (
      userTracks: UserTrackSummary[],
      favoriteGenres: string[],
      favoriteArtists: string[],
      recentPlays: string[],
      limit = 10
    ): Promise<RecommendationResult[] | null> => {
      setIsGettingRecommendations(true);
      try {
        const results = await getAIRecommendations(
          userTracks,
          favoriteGenres,
          favoriteArtists,
          recentPlays,
          limit
        );
        return results;
      } catch (error) {
        console.error('AI recommendations failed:', error);
        return null;
      } finally {
        setIsGettingRecommendations(false);
      }
    },
    []
  );

  /**
   * Filter tracks to only include official releases
   */
  const filterOfficialTracks = useCallback(
    async (tracks: Array<{ title: string; artist: string; album?: string; durationSec?: number }>): Promise<
      Array<{ title: string; artist: string; album?: string; durationSec?: number; category: 'official' | 'slowed_reverb' | 'speedrun' | 'trending_tiktok' | 'other' }>
    > => {
      const results = await Promise.all(
        tracks.map(async (track) => {
          const catResult = await classifyTrack(track.title, track.artist, track.album, track.durationSec);
          return { ...track, category: catResult?.category ?? 'other' };
        })
      );
      return results.filter((track) => track.category === 'official');
    },
    []
  );

  return {
    classifyTrackCategory,
    getRecommendations,
    filterOfficialTracks,
    isClassifying,
    isGettingRecommendations,
  };
}

/**
 * Hook for ImageKit profile photo management
 */
export function useProfilePhoto() {
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const upload = useCallback(
    async (username: string, imageBase64: string, oldFileId?: string) => {
      setIsUploading(true);
      try {
        const { uploadProfilePhoto } = await import('../lib/desktop');
        return await uploadProfilePhoto(username, imageBase64, oldFileId);
      } finally {
        setIsUploading(false);
      }
    },
    []
  );

  const remove = useCallback(
    async (fileId: string) => {
      setIsDeleting(true);
      try {
        const { deleteProfilePhoto } = await import('../lib/desktop');
        await deleteProfilePhoto(fileId);
      } finally {
        setIsDeleting(false);
      }
    },
    []
  );

  return { upload, remove, isUploading, isDeleting };
}

/**
 * Hook for username management
 */
export function useUsername() {
  const [isChecking, setIsChecking] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);

  const checkAvailability = useCallback(async (username: string): Promise<boolean | null> => {
    setIsChecking(true);
    try {
      const { checkUsernameAvailability } = await import('../lib/desktop');
      return await checkUsernameAvailability(username);
    } finally {
      setIsChecking(false);
    }
  }, []);

  const claim = useCallback(async (username: string) => {
    setIsClaiming(true);
    try {
      const { claimUsername } = await import('../lib/desktop');
      await claimUsername(username);
    } finally {
      setIsClaiming(false);
    }
  }, []);

  const release = useCallback(async (username: string) => {
    const { releaseUsername } = await import('../lib/desktop');
    await releaseUsername(username);
  }, []);

  return { checkAvailability, claim, release, isChecking, isClaiming };
}