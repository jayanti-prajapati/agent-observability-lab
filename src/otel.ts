/**
 * Tracer, meter and the AgentOps metrics ("4 + 2 golden signals").
 *
 * Metric names as they appear in Prometheus (OTLP translation: dots -> underscores, + suffixes):
 *   agent.run.steps          -> agent_run_steps_bucket / _sum / _count     (Traffic: steps per run)
 *   agent.retrieval.results  -> agent_retrieval_results_bucket ...         (Correctness: empty retrieval)
 *   agent.cost.usd           -> agent_cost_usd_total                       (Cost)
 *   agent.feedback           -> agent_feedback_total{vote="up|down"}       (Correctness: user feedback)
 *   agent.inflight.runs      -> agent_inflight_runs                        (Saturation / KEDA trigger)
 *   gen_ai.client.*          -> recorded here only when LLM_SPANS=manual (otherwise by the OpenAI instrumentation)
 */
import { metrics, trace } from '@opentelemetry/api';

export const tracer = trace.getTracer('agent-observability-lab', '1.0.0');
const meter = metrics.getMeter('agent-observability-lab', '1.0.0');

export const runSteps = meter.createHistogram('agent.run.steps', {
  description: 'LLM calls (steps) per agent run',
  advice: { explicitBucketBoundaries: [1, 2, 3, 4, 5, 6, 8, 10, 13, 21] },
});

export const retrievalResults = meter.createHistogram('agent.retrieval.results', {
  description: 'Documents returned per retrieval',
  advice: { explicitBucketBoundaries: [0, 1, 3, 5, 10, 20, 40, 50] },
});

export const retrievalDuration = meter.createHistogram('gen_ai.retrieval.duration', {
  description: 'GenAI retrieval duration (semconv)',
  unit: 's',
  advice: { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] },
});

export const runCost = meter.createCounter('agent.cost.usd', {
  description: 'Estimated LLM cost in USD',
});

export const feedback = meter.createCounter('agent.feedback', {
  description: 'User feedback votes',
});

export const malformedToolCalls = meter.createCounter('agent.llm.malformed_tool_calls', {
  description: 'Model wrote a tool call as plain text instead of a structured tool call (schema error)',
});

export const inflightRuns = meter.createUpDownCounter('agent.inflight.runs', {
  description: 'Agent runs currently in progress',
});

// GenAI semconv client metrics, used only by the manual LLM span (LLM_SPANS=manual)
export const genAiTokenUsage = meter.createHistogram('gen_ai.client.token.usage', {
  description: 'Measures number of input and output tokens used',
  unit: '{token}',
  advice: { explicitBucketBoundaries: [1, 4, 16, 64, 256, 1024, 4096, 16384, 65536, 262144, 1048576] },
});

export const genAiOperationDuration = meter.createHistogram('gen_ai.client.operation.duration', {
  description: 'GenAI operation duration',
  unit: 's',
  advice: {
    explicitBucketBoundaries: [0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56, 5.12, 10.24, 20.48, 40.96, 81.92],
  },
});
