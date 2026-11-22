/**
 * The agent loop: retrieve -> chat -> (execute_tool -> chat)* -> answer.
 *
 * The `invoke_agent` span carries the attributes only YOU can add, which make incidents
 * solvable in seconds: prompt version, index version, steps, total tokens, cost.
 *
 * `onEvent` streams each step to the demo UI as it happens (same information as the trace,
 * just live).
 */
import { SpanStatusCode } from '@opentelemetry/api';
import { inflightRuns, malformedToolCalls, runCost, runSteps, tracer } from '../otel';
import { backendFor, getConfig, settings } from './config';
import { callLLM, type Message } from './llm';
import { systemPrompt } from './prompts';
import { retrieve } from './retrieval';
import { recordRun, type RunSource } from './stats';
import { executeTool, toolsFor } from './tools';
import type { Hit } from './vectorstore';

export interface AgentResult {
  answer: string;
  outcome: 'answered' | 'max_steps' | 'malformed_tool_call';
  steps: number;
  toolCalls: number;
  retrievalHits: number;
  /** Correctness proxy: answer backed by retrieved docs, or by a tool call that returned real data */
  grounded: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  promptVersion: string;
  indexVersion: string;
  llm: string;
  traceId: string;
}

export type AgentEvent = Record<string, unknown> & { type: string; t: number };

export interface RunOptions {
  conversationId?: string;
  source?: RunSource;
  /** Ask the collector to keep this trace regardless of sampling (interactive debugging) */
  forceSample?: boolean;
  onEvent?: (event: AgentEvent) => void;
}

/** e.g. `{"name": "lookup_order", "parameters": {...}}` written as the answer text */
const looksLikeToolCallText = (text: string) => /\{\s*"name"\s*:\s*"[^"]+"\s*,\s*"(parameters|arguments)"\s*:/.test(text);

const price = (inputTokens: number, outputTokens: number) =>
  (inputTokens * settings.priceInputPerM + outputTokens * settings.priceOutputPerM) / 1_000_000;

function buildMessages(promptVersion: string, question: string, docs: Hit[]): Message[] {
  const context = docs.length
    ? docs.map((d) => `### ${d.title}\n${d.text}`).join('\n---\n')
    : '(no documents found)';
  return [
    { role: 'system', content: `${systemPrompt(promptVersion)}\n\nCONTEXT:\n${context}` },
    { role: 'user', content: question },
  ];
}

export async function runAgent(question: string, opts: RunOptions = {}): Promise<AgentResult> {
  // Snapshot the config so one run is consistent even if an incident is toggled mid-run
  const cfg = { ...getConfig() };
  const backend = backendFor(cfg.llm);
  const source = opts.source ?? 'api';
  const t0 = performance.now();
  const emit = (type: string, data: Record<string, unknown> = {}) =>
    opts.onEvent?.({ type, t: Math.round(performance.now() - t0), ...data });

  return tracer.startActiveSpan('invoke_agent support-agent', async (run) => {
    const traceId = run.spanContext().traceId;
    run.setAttributes({
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.agent.name': 'support-agent',
      'gen_ai.provider.name': backend.provider,
      'gen_ai.request.model': backend.model,
      'app.prompt.version': cfg.promptVersion, // <- solves incident 2
      'app.index.version': cfg.indexVersion, // <- solves incident 3
      'app.retrieval.top_k': cfg.topK,
      'app.agent.max_steps': cfg.maxSteps,
      'app.llm.mode': cfg.llm,
      'app.request.source': source,
    });
    if (opts.forceSample) run.setAttribute('app.sampling.force', true);
    // Only set when a real conversation id exists (semconv: never invent one)
    if (opts.conversationId) run.setAttribute('gen_ai.conversation.id', opts.conversationId);

    emit('run_start', {
      traceId,
      question,
      config: { ...cfg, model: backend.model, llmLabel: backend.label },
    });

    const metricAttrs = { 'app.prompt.version': cfg.promptVersion, 'gen_ai.request.model': backend.model };
    inflightRuns.add(1);

    let steps = 0;
    let toolCalls = 0;
    let toolErrors = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let retrievalHits = 0;
    let lastToolGood: boolean | undefined; // undefined = no tool called
    let outcome: AgentResult['outcome'] = 'max_steps';
    let answer = 'Sorry, I could not complete that request. A support specialist will follow up.';
    let failed = false;

    try {
      // ---- retrieval -------------------------------------------------------------------------
      emit('retrieval_start', { topK: cfg.topK, indexVersion: cfg.indexVersion });
      const rt = performance.now();
      const docs = await retrieve(question, cfg.topK, cfg.indexVersion, cfg.minScore);
      retrievalHits = docs.length;
      emit('retrieval_end', {
        durationMs: Math.round(performance.now() - rt),
        hits: docs.length,
        docs: docs.slice(0, 6).map((d) => ({ title: d.title, score: Number(d.score.toFixed(3)) })),
      });
      const messages = buildMessages(cfg.promptVersion, question, docs);
      // Tool gating: only offer tools the question can actually use. Small models call any
      // tool they are given; fewer tools = fewer wrong calls, fewer tokens, smaller blast radius.
      const tools = toolsFor(question);
      run.setAttribute('app.tools.offered', tools?.map((t) => (t.type === 'function' ? t.function.name : t.type)).join(',') ?? '');

      // ---- reasoning loop ----------------------------------------------------------------------
      while (steps < cfg.maxSteps) { // <- the fix for incident 1: a hard step limit
        steps++;
        emit('llm_start', { step: steps, model: backend.model });
        const lt = performance.now();
        const resp = await callLLM(backend, messages, tools);
        const inTok = resp.usage?.prompt_tokens ?? 0;
        const outTok = resp.usage?.completion_tokens ?? 0;
        inputTokens += inTok;
        outputTokens += outTok;

        const msg = resp.choices[0]?.message;
        const calls = msg?.tool_calls ?? [];
        emit('llm_end', {
          step: steps,
          durationMs: Math.round(performance.now() - lt),
          inputTokens: inTok,
          outputTokens: outTok,
          finishReason: resp.choices[0]?.finish_reason,
          decision: calls.length ? 'tool_call' : 'answer',
          toolCalls: calls.map((c) => (c.type === 'function' ? { name: c.function.name, args: c.function.arguments } : { name: c.type })),
        });
        if (!msg) break;
        messages.push(msg);

        if (!calls.length) {
          answer = msg.content ?? '';
          // Schema error: the model *meant* to call a tool but wrote the call as text.
          // HTTP 200, no exception: only this check (and the trace) shows it.
          if (looksLikeToolCallText(answer)) {
            outcome = 'malformed_tool_call';
            malformedToolCalls.add(1, metricAttrs);
            run.addEvent('malformed_tool_call', { 'app.llm.output.preview': answer.slice(0, 200) });
            emit('malformed_tool_call', { step: steps, preview: answer.slice(0, 200) });
          } else {
            outcome = 'answered';
          }
          break;
        }
        for (const call of calls) {
          toolCalls++;
          const name = call.type === 'function' ? call.function.name : call.type;
          const args = call.type === 'function' ? call.function.arguments : '';
          emit('tool_start', { step: steps, name, args });
          const tt = performance.now();
          const result = await executeTool(call);
          if (!result.ok) toolErrors++;
          lastToolGood = result.ok && !/try again|"error"/i.test(result.preview);
          emit('tool_end', {
            step: steps,
            name,
            durationMs: Math.round(performance.now() - tt),
            status: result.status,
            ok: result.ok,
            preview: result.preview,
          });
          messages.push(result.message);
        }
      }
    } catch (err) {
      failed = true;
      run.recordException(err as Error);
      run.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      run.setAttribute('error.type', (err as Error).name);
      emit('error', { message: (err as Error).message });
      throw err;
    } finally {
      const costUsd = price(inputTokens, outputTokens);
      const durationMs = Math.round(performance.now() - t0);
      run.setAttributes({
        'agent.run.steps': steps,
        'agent.run.tool_calls': toolCalls,
        'agent.run.total_tokens': inputTokens + outputTokens,
        'agent.run.input_tokens': inputTokens,
        'agent.run.output_tokens': outputTokens,
        'agent.run.cost_usd': Number(costUsd.toFixed(6)),
        'agent.run.outcome': failed ? 'error' : outcome,
        'app.retrieval.result_count': retrievalHits,
      });
      runSteps.record(steps, metricAttrs);
      runCost.add(costUsd, metricAttrs);
      inflightRuns.add(-1);
      recordRun({
        at: Date.now(),
        traceId,
        question,
        source,
        outcome: failed ? 'error' : outcome,
        durationMs,
        steps,
        toolCalls,
        toolErrors,
        retrievalHits,
        inputTokens,
        outputTokens,
        costUsd,
        promptVersion: cfg.promptVersion,
        indexVersion: cfg.indexVersion,
        llm: cfg.llm,
        answer,
      });
      run.end();
    }

    const result: AgentResult = {
      answer,
      outcome,
      steps,
      toolCalls,
      retrievalHits,
      // A proxy, not truth: tool questions need real tool data; others need retrieved docs.
      grounded: outcome === 'answered' && (lastToolGood === undefined ? retrievalHits > 0 : lastToolGood),
      inputTokens,
      outputTokens,
      costUsd: price(inputTokens, outputTokens),
      durationMs: Math.round(performance.now() - t0),
      promptVersion: cfg.promptVersion,
      indexVersion: cfg.indexVersion,
      llm: cfg.llm,
      traceId,
    };
    emit('run_end', { ...result });
    return result;
  });
}
