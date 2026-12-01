/**
 * Vector store: Qdrant (the real thing, for Compose/Kubernetes) or in-memory (zero-dependency
 * fallback for `npm run local`, or if Qdrant is unavailable).
 *
 * Both build two indexes from the same knowledge base:
 *   kb_v6: documents embedded with hash-embed-a (matches the query side)
 *   kb_v7: documents embedded with hash-embed-b (the broken migration)
 */
import { QdrantClient } from '@qdrant/js-client-rest';
import { KNOWLEDGE_BASE, type KbDoc } from './kb';
import { EMBED_DIM, INDEX_EMBED_MODEL, cosine, embed } from './embed';
import { settings } from './config';

export interface Hit {
  id: string;
  title: string;
  text: string;
  score: number;
}

export interface VectorStore {
  readonly system: string;
  init(): Promise<void>;
  search(indexVersion: string, vector: number[], topK: number, minScore: number): Promise<Hit[]>;
}

const collectionName = (indexVersion: string) => `kb_${indexVersion}`;

class MemoryStore implements VectorStore {
  readonly system = 'memory';
  private indexes = new Map<string, { doc: KbDoc; vector: number[] }[]>();

  async init(): Promise<void> {
    for (const [version, model] of Object.entries(INDEX_EMBED_MODEL)) {
      this.indexes.set(
        version,
        KNOWLEDGE_BASE.map((doc) => ({ doc, vector: embed(`${doc.title}. ${doc.text}`, model) })),
      );
    }
  }

  async search(indexVersion: string, vector: number[], topK: number, minScore: number): Promise<Hit[]> {
    const index = this.indexes.get(indexVersion) ?? [];
    return index
      .map(({ doc, vector: v }) => ({ ...doc, score: cosine(vector, v) }))
      .filter((hit) => hit.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}

class QdrantStore implements VectorStore {
  readonly system = 'qdrant';
  private client = new QdrantClient({ url: settings.qdrantUrl, checkCompatibility: false });

  async init(): Promise<void> {
    for (const [version, model] of Object.entries(INDEX_EMBED_MODEL)) {
      const name = collectionName(version);
      const { exists } = await this.client.collectionExists(name);
      if (exists) continue;
      await this.client.createCollection(name, { vectors: { size: EMBED_DIM, distance: 'Cosine' } });
      await this.client.upsert(name, {
        wait: true,
        points: KNOWLEDGE_BASE.map((doc, i) => ({
          id: i + 1,
          vector: embed(`${doc.title}. ${doc.text}`, model),
          payload: { doc_id: doc.id, title: doc.title, text: doc.text },
        })),
      });
    }
  }

  async search(indexVersion: string, vector: number[], topK: number, minScore: number): Promise<Hit[]> {
    const result = await this.client.query(collectionName(indexVersion), {
      query: vector,
      limit: topK,
      score_threshold: minScore,
      with_payload: true,
    });
    return result.points.map((p) => ({
      id: String(p.payload?.doc_id ?? p.id),
      title: String(p.payload?.title ?? ''),
      text: String(p.payload?.text ?? ''),
      score: p.score,
    }));
  }
}

export function createVectorStore(): VectorStore {
  return settings.vectorStore === 'qdrant' ? new QdrantStore() : new MemoryStore();
}
