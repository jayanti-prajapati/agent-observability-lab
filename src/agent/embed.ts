/**
 * Offline "embedding models" for the demo: signed feature hashing of words into 1024 dims.
 *
 * Two models exist, `hash-embed-a` and `hash-embed-b`. They hash words differently, so vectors
 * from one model are meaningless to the other. Exactly like re-embedding an index with a new
 * embedding model but forgetting to update the query side (incident 3: "wrong but green").
 *
 * No network, no GPU, deterministic: safe for a conference stage.
 */
export const EMBED_DIM = 1024;

const STOPWORDS = new Set(
  'a an and are as at be by can could do does for from had has have how i if in is it its my of on or our so that the their them then there these this to was we what when where which who why will with you your after before about into than any all not no may must also'.split(' '),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
}

/** FNV-1a 32-bit hash */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function embed(text: string, model: string): number[] {
  const vector = new Array<number>(EMBED_DIM).fill(0);
  for (const token of tokenize(text)) {
    const h = fnv1a(`${model}:${token}`);
    const index = h % EMBED_DIM;
    const sign = (h >>> 16) & 1 ? 1 : -1;
    vector[index] += sign;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // vectors are already L2-normalised
}

/** Which embedding model each index version was built with */
export const INDEX_EMBED_MODEL: Record<string, string> = {
  v6: 'hash-embed-a',
  v7: 'hash-embed-b', // the migration: re-embedded with a "new" model
};
