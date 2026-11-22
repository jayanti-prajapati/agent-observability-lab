/**
 * support-agent HTTP API + demo UI
 *
 *   GET  /                    demo UI (agent flow, incidents, live signals)
 *   POST /ask                 { question, conversation_id? } -> answer + run stats + trace_id
 *   POST /ask/stream          same, but streams each agent step as Server-Sent Events (used by the UI)
 *   POST /feedback            { vote: "up" | "down", trace_id? }
 *   GET  /healthz             liveness/readiness: checks THIS process only, never the LLM provider
 *
 *   GET  /ui/state            everything the UI shows: config, incidents, traffic, live stats
 *   POST /admin/incident      { name: "loop" | "fix-loop" | "cost" | "index", on: boolean }
 *   POST /admin/llm           { mode: "mock" | "real" }
 *   POST /admin/traffic       { on: boolean, rps?: number }
 *   GET|POST /admin/config    raw runtime config; POST /admin/reset restores defaults
 *
 * The /admin endpoints are unauthenticated on purpose (local demo). Compose publishes ports on
 * 127.0.0.1 only, so nobody else on the conference Wi-Fi can flip your incidents.
 */
import Fastify from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { trace } from '@opentelemetry/api';
import { feedback } from '../otel';
import { nameServerSpansByRoute } from '../shared/http';
import { sleep } from '../shared/util';
import { runAgent, type AgentEvent } from './agent';
import { backendFor, getConfig, resetConfig, settings, updateConfig, type AgentConfig, type LlmMode } from './config';
import { initRetrieval } from './retrieval';
import { recordVote, snapshot, type RunSource } from './stats';
import { setTraffic, trafficState } from './traffic';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
nameServerSpansByRoute(app);

const UI_DIR = path.resolve(__dirname, '..', '..', 'ui');
const DEFAULTS = { promptVersion: 'v11', topK: 5, indexVersion: 'v6' };

// ---------------------------------------------------------------- agent API
app.get('/healthz', async () => ({ status: 'ok' }));

type AskBody = { question?: string; conversation_id?: string; source?: string };
const sourceOf = (s?: string): RunSource => (s === 'traffic' || s === 'ui' ? s : 'api');

app.post<{ Body: AskBody }>('/ask', async (req, reply) => {
  const question = req.body?.question?.trim();
  if (!question) return reply.code(400).send({ error: 'question is required' });
  try {
    const result = await runAgent(question, { conversationId: req.body.conversation_id, source: sourceOf(req.body.source) });
    req.log.info(
      { steps: result.steps, tokens: result.inputTokens + result.outputTokens, hits: result.retrievalHits, prompt: result.promptVersion },
      'agent run finished',
    );
    return {
      answer: result.answer,
      outcome: result.outcome,
      grounded: result.grounded,
      steps: result.steps,
      tool_calls: result.toolCalls,
      retrieval_hits: result.retrievalHits,
      tokens: { input: result.inputTokens, output: result.outputTokens },
      cost_usd: Number(result.costUsd.toFixed(6)),
      duration_ms: result.durationMs,
      prompt_version: result.promptVersion,
      index_version: result.indexVersion,
      llm: result.llm,
      trace_id: result.traceId,
    };
  } catch (err) {
    req.log.error({ err }, 'agent run failed');
    return reply.code(502).send({ error: 'agent_failed', message: (err as Error).message });
  }
});

// Server-Sent Events: one `data:` line per agent step, so the UI can draw the flow live
app.post<{ Body: AskBody }>('/ask/stream', async (req, reply) => {
  const question = req.body?.question?.trim();
  if (!question) return reply.code(400).send({ error: 'question is required' });
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const send = (event: AgentEvent) => raw.write(`data: ${JSON.stringify(event)}\n\n`);
  try {
    const result = await runAgent(question, {
      conversationId: req.body.conversation_id,
      source: 'ui',
      forceSample: true, // keep every trace you trigger from the UI, so "open trace" always works
      onEvent: send,
    });
    req.log.info({ steps: result.steps, tokens: result.inputTokens + result.outputTokens, hits: result.retrievalHits }, 'agent run finished');
  } catch (err) {
    req.log.error({ err }, 'agent run failed');
  } finally {
    raw.end();
  }
});

app.post<{ Body: { vote?: string; trace_id?: string } }>('/feedback', async (req, reply) => {
  const vote = req.body?.vote;
  if (vote !== 'up' && vote !== 'down') return reply.code(400).send({ error: 'vote must be "up" or "down"' });
  feedback.add(1, { vote, 'app.prompt.version': getConfig().promptVersion });
  recordVote(vote);
  if (req.body.trace_id) trace.getActiveSpan()?.setAttribute('app.feedback.trace_id', req.body.trace_id);
  return { ok: true };
});

// ---------------------------------------------------------------- incidents & controls
async function toolFault(mode?: string): Promise<string> {
  const url = `${settings.orderToolUrl}/admin/fault`;
  try {
    const res = mode
      ? await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }), signal: AbortSignal.timeout(3000) })
      : await fetch(url, { signal: AbortSignal.timeout(3000) });
    return ((await res.json()) as { mode: string }).mode;
  } catch {
    return 'unreachable';
  }
}

let realProbe = { at: 0, ok: false, error: '' };
async function probeReal() {
  if (Date.now() - realProbe.at < 10_000) return realProbe;
  const backend = backendFor('real');
  try {
    const res = await fetch(`${backend.baseUrl.replace(/\/$/, '')}/models`, {
      headers: { authorization: `Bearer ${backend.apiKey}` },
      signal: AbortSignal.timeout(1500),
    });
    realProbe = { at: Date.now(), ok: res.ok, error: res.ok ? '' : `HTTP ${res.status}` };
  } catch (err) {
    realProbe = { at: Date.now(), ok: false, error: (err as Error).message };
  }
  return realProbe;
}

async function incidentState() {
  const cfg = getConfig();
  const tool = await toolFault();
  return {
    toolMode: tool,
    loop: tool === 'retry-string',
    fixLoop: tool === 'structured-error',
    cost: cfg.promptVersion !== DEFAULTS.promptVersion || cfg.topK !== DEFAULTS.topK,
    index: cfg.indexVersion !== DEFAULTS.indexVersion,
  };
}

app.get('/ui/state', async () => {
  const cfg = getConfig();
  const real = await probeReal();
  return {
    config: cfg,
    llm: {
      active: backendFor(cfg.llm),
      mock: { label: backendFor('mock').label, model: backendFor('mock').model },
      real: { label: backendFor('real').label, model: backendFor('real').model, reachable: real.ok, error: real.error },
    },
    incidents: await incidentState(),
    traffic: trafficState(),
    stats: snapshot(),
    grafanaUrl: settings.grafanaUrl,
  };
});

app.post<{ Body: { name?: string; on?: boolean } }>('/admin/incident', async (req, reply) => {
  const { name, on } = req.body ?? {};
  switch (name) {
    case 'loop':
      await toolFault(on ? 'retry-string' : 'none');
      break;
    case 'fix-loop':
      await toolFault(on ? 'structured-error' : 'none');
      break;
    case 'cost':
      updateConfig(on ? { promptVersion: 'v12', topK: 40 } : { promptVersion: DEFAULTS.promptVersion, topK: DEFAULTS.topK });
      break;
    case 'index':
      updateConfig({ indexVersion: on ? 'v7' : DEFAULTS.indexVersion });
      break;
    case 'reset':
      await toolFault('none');
      resetConfig();
      break;
    default:
      return reply.code(400).send({ error: 'name must be loop | fix-loop | cost | index | reset' });
  }
  req.log.warn({ incident: name, on }, 'incident toggled');
  return incidentState();
});

app.post<{ Body: { mode?: LlmMode } }>('/admin/llm', async (req, reply) => {
  const mode = req.body?.mode;
  if (mode !== 'mock' && mode !== 'real') return reply.code(400).send({ error: 'mode must be mock | real' });
  const cfg = updateConfig({ llm: mode });
  req.log.warn({ llm: mode, model: backendFor(mode).model }, 'LLM backend switched');
  return cfg;
});

app.post<{ Body: { on?: boolean; rps?: number } }>('/admin/traffic', async (req) => setTraffic(Boolean(req.body?.on), req.body?.rps));

app.get('/admin/config', async () => getConfig());
app.post<{ Body: Partial<AgentConfig> }>('/admin/config', async (req) => {
  const cfg = updateConfig(req.body ?? {});
  req.log.warn({ cfg }, 'runtime config changed');
  return cfg;
});
app.post('/admin/reset', async (req) => {
  const cfg = resetConfig();
  req.log.warn({ cfg }, 'runtime config reset');
  return cfg;
});

// ---------------------------------------------------------------- static UI
const UI_FILES: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'styles.css': 'text/css; charset=utf-8',
};
const sendUi = (file: string, reply: { type: (t: string) => { send: (b: Buffer) => unknown } }) =>
  reply.type(UI_FILES[file]).send(fs.readFileSync(path.join(UI_DIR, file)));

app.get('/', async (_req, reply) => sendUi('index.html', reply));
app.get<{ Params: { file: string } }>('/ui/:file', async (req, reply) => {
  if (!UI_FILES[req.params.file]) return reply.code(404).send({ error: 'not found' });
  return sendUi(req.params.file, reply);
});

// ---------------------------------------------------------------- start
async function main() {
  // Qdrant may still be starting (Compose/Kubernetes): retry index setup for ~60s
  for (let attempt = 1; ; attempt++) {
    try {
      await initRetrieval();
      break;
    } catch (err) {
      if (attempt >= 30) throw err;
      app.log.warn({ attempt, err: (err as Error).message }, `vector store (${settings.vectorStore}) not ready, retrying`);
      await sleep(2000);
    }
  }
  await app.listen({ host: '0.0.0.0', port: settings.port });
}

main().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
