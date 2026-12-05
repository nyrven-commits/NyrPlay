import type { Track } from '../types/nyrplay';

// --- TF-IDF and Cosine Similarity Recommendation Engine (CBF) ---

export interface TrackFeatureVector {
  trackId: string;
  vector: Record<string, number>;
}

/**
 * Tokenize and clean text for TF-IDF
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/gi, '')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

/**
 * Compute Term Frequency (TF) for a document
 */
export function computeTF(tokens: string[]): Record<string, number> {
  const tf: Record<string, number> = {};
  const total = tokens.length || 1;
  for (const token of tokens) {
    tf[token] = (tf[token] || 0) + 1 / total;
  }
  return tf;
}

/**
 * Compute Cosine Similarity between two sparse vectors
 */
export function cosineSimilarity(vecA: Record<string, number>, vecB: Record<string, number>): number {
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  const keys = new Set([...Object.keys(vecA), ...Object.keys(vecB)]);

  for (const key of keys) {
    const a = vecA[key] || 0;
    const b = vecB[key] || 0;
    dotProduct += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Build TF-IDF vectors for a catalog of tracks
 */
export function buildTrackVectors(tracks: Track[]): TrackFeatureVector[] {
  const documents = tracks.map((tr) => {
    const text = `${tr.title} ${tr.artist} ${tr.album} ${tr.genre || ''} ${tr.format} ${tr.sampleRate}`;
    return { trackId: tr.id, tokens: tokenize(text) };
  });

  // Compute IDF
  const N = documents.length;
  const df: Record<string, number> = {};
  for (const doc of documents) {
    const uniqueTokens = new Set(doc.tokens);
    for (const token of uniqueTokens) {
      df[token] = (df[token] || 0) + 1;
    }
  }

  const idf: Record<string, number> = {};
  for (const [token, count] of Object.entries(df)) {
    idf[token] = Math.log(1 + N / count);
  }

  // Compute TF-IDF vectors
  return documents.map((doc) => {
    const tf = computeTF(doc.tokens);
    const vector: Record<string, number> = {};
    for (const [token, freq] of Object.entries(tf)) {
      vector[token] = freq * (idf[token] || 1);
    }
    return { trackId: doc.trackId, vector };
  });
}

/**
 * Content-Based Filtering (CBF) Recommendation ranking
 * Recommends tracks based on user interaction history (liked tracks, recently played tracks)
 */
export function getCBFRecommendations(
  allTracks: Track[],
  userInteractionTrackIds: string[],
  limit: number = 10
): Track[] {
  if (!allTracks.length) return [];

  const currentYear = new Date().getFullYear();
  const staleGenres = ['dangdut', 'keroncong', 'campursari', 'koplo'];
  const eligible = allTracks.filter((track) => {
    const year = Number.parseInt(track.year || '', 10);
    if (Number.isFinite(year) && year < currentYear - 8) return false;
    const haystack = `${track.genre || ''} ${track.title || ''}`.toLowerCase();
    return !staleGenres.some((term) => haystack.includes(term));
  });
  if (!eligible.length) return [];
  if (!userInteractionTrackIds.length) return eligible.slice(0, limit);

  const vectors = buildTrackVectors(eligible);
  const vectorMap = new Map(vectors.map((v) => [v.trackId, v.vector]));

  // Build user profile vector by averaging interaction vectors
  const userProfile: Record<string, number> = {};
  let count = 0;
  for (const id of userInteractionTrackIds) {
    const vec = vectorMap.get(id);
    if (vec) {
      count++;
      for (const [token, weight] of Object.entries(vec)) {
        userProfile[token] = (userProfile[token] || 0) + weight;
      }
    }
  }

  if (count > 0) {
    for (const token of Object.keys(userProfile)) {
      userProfile[token] /= count;
    }
  }

  // Calculate similarity for each track not in user history
  const scoredTracks = eligible.map((tr) => {
    const trVec = vectorMap.get(tr.id) || {};
    const similarity = cosineSimilarity(userProfile, trVec);
    // Boost score slightly if track is already liked/interacted to keep relevance balanced
    const interactionBonus = userInteractionTrackIds.includes(tr.id) ? -1.0 : 0;
    return { track: tr, score: similarity + interactionBonus };
  });

  scoredTracks.sort((a, b) => b.score - a.score);

  return scoredTracks.slice(0, limit).map((item) => item.track);
}
