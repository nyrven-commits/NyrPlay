/**
 * Shuffles a playlist's track IDs using Fisher-Yates.
 * Guarantees a visible order change whenever at least 2 tracks exist.
 */
export function shuffleTrackIds(
  trackIds: readonly string[],
  rng: () => number = Math.random
): string[] {
  const copy = [...trackIds];
  if (copy.length < 2) {
    return copy;
  }

  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.max(0, Math.min(0.999999999, rng())) * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }

  const unchanged = copy.every((id, idx) => id === trackIds[idx]);
  if (unchanged) {
    const firstDifferentIdx = copy.findIndex((id) => id !== copy[0]);
    if (firstDifferentIdx > 0) {
      const tmp = copy[0];
      copy[0] = copy[firstDifferentIdx];
      copy[firstDifferentIdx] = tmp;
    } else {
      const tmp = copy[0];
      copy[0] = copy[1];
      copy[1] = tmp;
    }
  }

  return copy;
}
