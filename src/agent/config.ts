/**
 * Runtime configuration for the agent.
 *
 * Defaults come from env vars (in Kubernetes: the agent-config ConfigMap). The demo UI and the
 * fault targets change them live through the /admin endpoints, so incidents switch instantly on
 * stage without a redeploy. In a real system these would be deploys: new prompt version, new
 * index version, changed retrieval settings, a different model.
 */
import { envFloat, envInt, envStr } from '../shared/util';

export type LlmMode = 'mock' | 'real';

export interface AgentConfig {
  /** Which LLM backend: the offline mock, or a real model (Ollama/any OpenAI-compatible API) */
  llm: LlmMode;
  /** Prompt template version: v11 (lean) or v12 (verbose, the "expensive" release) */
  promptVersion: string;
  /** Retrieval top_k */
  topK: number;
  /** Which vector index to query: v6 (good) or v7 (re-embedded with a different model) */
  indexVersion: string;
  /** Similarity threshold for retrieval results */
  minScore: number;
  /** Hard cap on LLM calls per run (the fix for looping agents) */
  maxSteps: number;
}

const defaults: AgentConfig = {
  llm: envStr('LLM_MODE', 'mock') === 'real' ? 'real' : 'mock',
  promptVersion: envStr('PROMPT_VERSION', 'v11'),
  topK: envInt('RETRIEVAL_TOP_K', 5),
  indexVersion: envStr('INDEX_VERSION', 'v6'),
  minScore: envFloat('RETRIEVAL_MIN_SCORE', 0.12),
  maxSteps: envInt('MAX_STEPS', 10),
};

let current: AgentConfig = { ...defaults };

export const getConfig = (): AgentConfig => current;

export function updateConfig(patch: Partial<AgentConfig>): AgentConfig {
  const next = { ...current };
  if (patch.llm === 'mock' || patch.llm === 'real') next.llm = patch.llm;
  if (typeof patch.promptVersion === 'string') next.promptVersion = patch.promptVersion;
  if (typeof patch.topK === 'number' && patch.topK > 0) next.topK = Math.min(patch.topK, 100);
  if (typeof patch.indexVersion === 'string') next.indexVersion = patch.indexVersion;
  if (typeof patch.minScore === 'number') next.minScore = patch.minScore;
  if (typeof patch.maxSteps === 'number' && patch.maxSteps > 0) next.maxSteps = Math.min(patch.maxSteps, 50);
  current = next;
  return current;
}

/** Restore incident-related defaults. The LLM choice is kept: it is not an incident. */
export function resetConfig(): AgentConfig {
  current = { ...defaults, llm: current.llm };
  return current;
}

export interface LlmBackend {
  mode: LlmMode;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** gen_ai.provider.name for manual spans and run attributes */
  provider: string;
  /** Human label for the UI */
  label: string;
}

/** Static service settings (not changed at runtime) */
export const settings = {
  port: envInt('PORT', 8080),
  llmSpans: envStr('LLM_SPANS', 'auto').toLowerCase(),
  orderToolUrl: envStr('ORDER_TOOL_URL', 'http://localhost:8081'),
  vectorStore: envStr('VECTOR_STORE', 'memory'),
  qdrantUrl: envStr('QDRANT_URL', 'http://localhost:6333'),
  /** The embedding model the QUERY side uses. Index v7 was built with a different one. */
  queryEmbedModel: envStr('QUERY_EMBED_MODEL', 'hash-embed-a'),
  /** Demo prices per 1M tokens (USD) */
  priceInputPerM: envFloat('PRICE_INPUT_PER_M', 0.6),
  priceOutputPerM: envFloat('PRICE_OUTPUT_PER_M', 2.4),
  /** Browser-facing Grafana URL, for "open trace" links in the UI */
  grafanaUrl: envStr('GRAFANA_URL', 'http://localhost:3000'),
  backends: {
    mock: {
      mode: 'mock',
      baseUrl: envStr('LLM_BASE_URL', 'http://localhost:8082/v1'),
      apiKey: envStr('LLM_API_KEY', 'not-needed'),
      model: envStr('LLM_MODEL', 'qwen2.5:3b'),
      provider: envStr('GENAI_PROVIDER', 'ollama'),
      label: 'Mock LLM (offline)',
    },
    real: {
      mode: 'real',
      // Ollama on the host by default; any OpenAI-compatible endpoint works
      baseUrl: envStr('REAL_LLM_BASE_URL', 'http://localhost:11434/v1'),
      apiKey: envStr('REAL_LLM_API_KEY', 'ollama'),
      model: envStr('REAL_LLM_MODEL', 'llama3.1:latest'),
      provider: envStr('REAL_GENAI_PROVIDER', 'ollama'),
      label: envStr('REAL_LLM_LABEL', 'llama3.1 8B (local, Ollama)'),
    },
  } satisfies Record<LlmMode, LlmBackend>,
};

export const backendFor = (mode: LlmMode): LlmBackend => settings.backends[mode];
