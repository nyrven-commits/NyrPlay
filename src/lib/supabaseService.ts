import { supabase } from './supabase';
import type { Track, Playlist, UserProfile } from '../types/nyrplay';
import { INITIAL_TRACKS, INITIAL_PLAYLISTS, IMAGES } from '../data/catalog';

const FALLBACK_PROFILE: UserProfile = {
  name: 'Nyrven',
  username: '@nyrven.dev',
  email: 'alex.rivera@nyrven.dev',
  bio: 'Late-night synthwave listener & audiophile.',
  avatar: IMAGES.avatarNyrven,
  streakDays: 28,
  tier: 'PRO LISTENER',
  vibe: 'Late Night Synth',
  publicProfile: true,
  shareActivity: true,
  weeklyRecap: true,
};

/**
 * Supabase Data Service - Fetches and syncs real data from Supabase tables
 */

export async function fetchSupabaseTracks(): Promise<Track[]> {
  try {
    const { data, error } = await supabase.from('tracks').select('*');
    if (error || !data || data.length === 0) {
      return INITIAL_TRACKS;
    }
    return data as Track[];
  } catch {
    return INITIAL_TRACKS;
  }
}

export async function fetchSupabasePlaylists(): Promise<Playlist[]> {
  try {
    const { data, error } = await supabase.from('playlists').select('*');
    if (error || !data || data.length === 0) {
      return INITIAL_PLAYLISTS;
    }
    return data as Playlist[];
  } catch {
    return INITIAL_PLAYLISTS;
  }
}

export async function fetchSupabaseProfile(): Promise<UserProfile> {
  try {
    const { data, error } = await supabase.from('profiles').select('*').limit(1).single();
    if (error || !data) {
      return FALLBACK_PROFILE;
    }
    return data as UserProfile;
  } catch {
    return FALLBACK_PROFILE;
  }
}

export async function saveUserDataToSupabase(userId: string, favorites: string[], history: string[]) {
  try {
    await supabase.from('user_data').upsert({
      user_id: userId || 'default_user',
      favorite_ids: favorites,
      play_history: history,
      updated_at: new Date().toISOString(),
    });
  } catch {
    // Non-blocking fallback
  }
}

export async function fetchUserDataFromSupabase(userId: string) {
  try {
    const { data, error } = await supabase
      .from('user_data')
      .select('*')
      .eq('user_id', userId || 'default_user')
      .single();
    if (error || !data) return null;
    return data;
  } catch {
    return null;
  }
}
