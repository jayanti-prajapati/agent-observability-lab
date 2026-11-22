/**
 * Retrieval, instrumented with the GenAI semconv `retrieval` span
 * (span name = operation name, kind INTERNAL, gen_ai.retrieval.top_k).
 * Result count and index version are not in the spec, so they are app.* attributes.
 */
import { SpanStatusCode } from '@opentelemetry/api';
import { retrievalDuration, retrievalResults, tracer } from '../otel';
import { embed } from './embed';
import { settings } from './config';
import { createVectorStore, type Hit } from './vectorstore';

const store = createVectorStore();
export const initRetrieval = () => store.init();

export async function retrieve(query: string, topK: number, indexVersion: string, minScore: number): Promise<Hit[]> {
  return tracer.startActiveSpan('retrieval', async (span) => {
    const started = performance.now();
    span.setAttributes({
      'gen_ai.operation.name': 'retrieval',
      'gen_ai.retrieval.top_k': topK,
      'db.system.name': store.system,
      'db.collection.name': `kb_${indexVersion}`,
      'app.index.version': indexVersion,
      'app.retrieval.min_score': minScore,
    });
    try {
      const hits = await store.search(indexVersion, embed(query, settings.queryEmbedModel), topK, minScore);
      span.setAttribute('app.retrieval.result_count', hits.length);
      if (hits.length > 0) span.setAttribute('app.retrieval.top_score', Number(hits[0].score.toFixed(3)));
      retrievalResults.record(hits.length, { 'app.index.version': indexVersion });
      return hits;
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      span.setAttribute('error.type', (err as Error).name);
      throw err;
    } finally {
      retrievalDuration.record((performance.now() - started) / 1000, {
        'gen_ai.operation.name': 'retrieval',
        'app.index.version': indexVersion,
      });
      span.end();
    }
  });
}
