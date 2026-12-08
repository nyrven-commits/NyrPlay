import { beforeEach, describe, expect, it, vi } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  getFirebaseDb: vi.fn(),
  doc: vi.fn((_db: unknown, col: string, id: string) => ({ col, id })),
  getDoc: vi.fn(),
  setDoc: vi.fn(),
  deleteDoc: vi.fn(),
  collection: vi.fn(),
  getDocs: vi.fn(),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
}));

vi.mock('./firebase', () => ({
  getFirebaseDb: fsMocks.getFirebaseDb,
}));

vi.mock('firebase/firestore', () => ({
  collection: fsMocks.collection,
  deleteDoc: fsMocks.deleteDoc,
  doc: fsMocks.doc,
  getDoc: fsMocks.getDoc,
  getDocs: fsMocks.getDocs,
  limit: fsMocks.limit,
  query: fsMocks.query,
  serverTimestamp: fsMocks.serverTimestamp,
  setDoc: fsMocks.setDoc,
}));

import {
  fetchProfileFromFirebase,
  fetchUserDataFromFirebase,
  saveProfileToFirebase,
  saveUserDataToFirebase,
} from './firebaseService';

describe('firebaseService UID-scoped cloud sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fsMocks.getFirebaseDb.mockReturnValue({ mockedDb: true });
  });

  it('rejects empty userId without falling back to default_user', async () => {
    expect(await fetchProfileFromFirebase('')).toBeNull();
    expect(await fetchUserDataFromFirebase('   ')).toBeNull();
    expect(
      await saveProfileToFirebase('', {
        name: 'A',
        username: '@a',
        email: 'a@example.com',
        bio: '',
        avatar: '',
        streakDays: 0,
        tier: 'FREE LISTENER',
        vibe: 'Late Night Synth',
        publicProfile: true,
        shareActivity: false,
        weeklyRecap: false,
      })
    ).toBe(false);
    expect(await saveUserDataToFirebase('', ['t1'], ['t2'])).toBe(false);
    expect(fsMocks.doc).not.toHaveBeenCalled();
  });

  it('persists and hydrates profile photo, bio, playlists, and taste_profile per UID', async () => {
    fsMocks.setDoc.mockResolvedValue(undefined);
    const saved = await saveProfileToFirebase('uid-abc', {
      name: 'Nyrven',
      username: '@nyrven',
      email: 'nyrven@example.com',
      bio: 'Midnight listener',
      avatar: 'https://ik.imagekit.io/nyrplay/avatar.png?v=1',
      avatarFileId: 'ik_file_99',
      streakDays: 5,
      tier: 'PRO LISTENER',
      vibe: 'Focus Flow',
      publicProfile: true,
      shareActivity: true,
      weeklyRecap: true,
    });
    expect(saved).toBe(true);
    expect(fsMocks.setDoc).toHaveBeenCalledWith(
      { col: 'profiles', id: 'uid-abc' },
      expect.objectContaining({
        name: 'Nyrven',
        username: '@nyrven',
        bio: 'Midnight listener',
        avatar: 'https://ik.imagekit.io/nyrplay/avatar.png?v=1',
        avatarFileId: 'ik_file_99',
        vibe: 'Focus Flow',
      }),
      { merge: true }
    );

    const savedUser = await saveUserDataToFirebase(
      'uid-abc',
      ['t1'],
      ['t1', 't2'],
      [
        {
          id: 'pl-1',
          name: 'Night Drive',
          description: 'Synth',
          cover: 'https://img.example/1.jpg',
          trackIds: ['t1'],
          updatedLabel: 'now',
        },
        {
          id: 'curated-1',
          name: 'Curated',
          description: 'Skip curated',
          cover: '',
          trackIds: ['t2'],
          updatedLabel: 'now',
          curated: true,
        },
      ],
      {
        topGenres: ['Synthwave', 'Indie Pop'],
        topArtists: ['The Midnight'],
        topTokens: ['midnight', 'neon'],
        vibe: 'Focus Flow',
      }
    );
    expect(savedUser).toBe(true);
    expect(fsMocks.setDoc).toHaveBeenLastCalledWith(
      { col: 'user_data', id: 'uid-abc' },
      expect.objectContaining({
        user_id: 'uid-abc',
        favorite_ids: ['t1'],
        play_history: ['t1', 't2'],
        playlists: [expect.objectContaining({ id: 'pl-1', name: 'Night Drive' })],
        taste_profile: expect.objectContaining({
          topGenres: ['Synthwave', 'Indie Pop'],
          topArtists: ['The Midnight'],
          topTokens: ['midnight', 'neon'],
        }),
      }),
      { merge: true }
    );

    fsMocks.getDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          name: 'Nyrven Cloud',
          username: '@nyrven',
          bio: 'Synced bio',
          avatar: 'https://ik.imagekit.io/nyrplay/avatar.png?v=2',
          avatarFileId: 'ik_file_100',
          vibe: 'Focus Flow',
        }),
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          user_id: 'uid-abc',
          favorite_ids: ['t1', 't3'],
          play_history: ['t1'],
          playlists: [
            {
              id: 'pl-1',
              name: 'Night Drive',
              description: 'Synth',
              cover: 'https://img.example/1.jpg',
              trackIds: ['t1'],
              updatedLabel: 'Synced',
            },
          ],
          taste_profile: {
            topGenres: ['Pop'],
            topArtists: ['Tulus'],
            topTokens: ['pop'],
          },
        }),
      });

    const profile = await fetchProfileFromFirebase('uid-abc');
    const userData = await fetchUserDataFromFirebase('uid-abc');
    expect(profile).toMatchObject({
      name: 'Nyrven Cloud',
      bio: 'Synced bio',
      avatarFileId: 'ik_file_100',
    });
    expect(userData).toMatchObject({
      user_id: 'uid-abc',
      favorite_ids: ['t1', 't3'],
      playlists: [expect.objectContaining({ id: 'pl-1', name: 'Night Drive' })],
      taste_profile: expect.objectContaining({ topGenres: ['Pop'], topArtists: ['Tulus'] }),
    });
  });
});
