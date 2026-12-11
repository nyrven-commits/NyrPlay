import { describe, expect, it } from 'vitest';
import { shuffleTrackIds } from './playlistShuffle';

describe('shuffleTrackIds', () => {
  it('returns identical IDs with different order for >= 2 items without mutating input', () => {
    const original = ['trk-1', 'trk-2', 'trk-3', 'trk-4', 'trk-5'];
    const snapshot = [...original];

    const shuffled = shuffleTrackIds(original, () => 0.37);
    expect(original).toEqual(snapshot);
    expect(shuffled).toHaveLength(original.length);
    expect(new Set(shuffled)).toEqual(new Set(original));
    expect(shuffled).not.toEqual(original);
  });

  it('guarantees order change even if RNG keeps all positions in place', () => {
    const original = ['a', 'b', 'c', 'd'];
    // rng returning 0.999 makes floor(rng * (i + 1)) === i on every step (identity permutation)
    const shuffled = shuffleTrackIds(original, () => 0.9999);
    expect(new Set(shuffled)).toEqual(new Set(original));
    expect(shuffled).not.toEqual(original);
  });

  it('handles 0 or 1 track safely', () => {
    expect(shuffleTrackIds([])).toEqual([]);
    expect(shuffleTrackIds(['solo'])).toEqual(['solo']);
  });
});
