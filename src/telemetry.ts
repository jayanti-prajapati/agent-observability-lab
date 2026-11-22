/**
 * OpenTelemetry bootstrap. Loaded BEFORE the app with:
 *   node --require ./dist/telemetry.js dist/<service>/server.js
 *
 * Auto-instrumentation patches modules as they are required, so it must run first.
 * That is also why this project compiles to CommonJS: ESM would need `--import`
 * plus OTel's loader hook.
 *
 * Exporters are configured from standard env vars (no code changes per environment):
 *   OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES
 *   OTEL_EXPORTER_OTLP_ENDPOINT   (default http://localhost:4318, http/protobuf)
 *   OTEL_TRACES_EXPORTER / OTEL_METRICS_EXPORTER / OTEL_LOGS_EXPORTER  (otlp | console | none)
 *   OTEL_METRIC_EXPORT_INTERVAL   (ms; the demo uses 10000)
 */
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';

// LLM_SPANS=auto   -> official @opentelemetry/instrumentation-openai creates the `chat` spans (default)
// LLM_SPANS=manual -> it is switched off and src/agent/llm.ts creates the hand-written span from slide 14
const llmSpans = (process.env.LLM_SPANS ?? 'auto').toLowerCase();

const sdk = new NodeSDK({
  instrumentations: [
    getNodeAutoInstrumentations({
      // Noisy and irrelevant for this demo
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-dns': { enabled: false },
      '@opentelemetry/instrumentation-net': { enabled: false },
      // GenAI instrumentation for the `openai` npm client (bundled in auto-instrumentations-node)
      '@opentelemetry/instrumentation-openai': { enabled: llmSpans !== 'manual' },
    }),
  ],
});

sdk.start();

const shutdown = () => {
  sdk
    .shutdown()
    .catch((err: unknown) => console.error('OTel shutdown failed', err))
    .finally(() => process.exit(0));
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
