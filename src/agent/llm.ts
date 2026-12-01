/**
 * LLM client. Any OpenAI-compatible endpoint works: the bundled mock LLM, Ollama (/v1), vLLM,
 * or a hosted provider. Two backends ("mock" and "real") can be switched at runtime.
 *
 * LLM_SPANS=auto (default): @opentelemetry/instrumentation-openai creates the `chat` span and
 *   the gen_ai.client.* metrics automatically (see src/telemetry.ts).
 * LLM_SPANS=manual: the hand-written span below is used instead (one LLM call, instrumented by hand).
 */
import OpenAI from 'openai';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { genAiOperationDuration, genAiTokenUsage, tracer } from '../otel';
import { settings, type LlmBackend, type LlmMode } from './config';

export type Message = OpenAI.Chat.ChatCompletionMessageParam;
export type Tool = OpenAI.Chat.ChatCompletionTool;
export type Completion = OpenAI.Chat.ChatCompletion;

const clients = new Map<LlmMode, OpenAI>();
function clientFor(backend: LlmBackend): OpenAI {
  let client = clients.get(backend.mode);
  if (!client) {
    client = new OpenAI({ baseURL: backend.baseUrl, apiKey: backend.apiKey, maxRetries: 1, timeout: 120_000 });
    clients.set(backend.mode, client);
  }
  return client;
}

export function callLLM(backend: LlmBackend, messages: Message[], tools?: Tool[]): Promise<Completion> {
  if (settings.llmSpans !== 'manual') {
    // Auto-instrumented: the OpenAI instrumentation wraps this call in a `chat` span.
    return clientFor(backend).chat.completions.create({ model: backend.model, messages, tools });
  }
  return callLLMManual(backend, messages, tools);
}

// ---- One LLM call, instrumented by hand ----------------------------------------------------
async function callLLMManual(backend: LlmBackend, messages: Message[], tools?: Tool[]): Promise<Completion> {
  const model = backend.model;
  const endpoint = new URL(backend.baseUrl);
  return tracer.startActiveSpan(`chat ${model}`, { kind: SpanKind.CLIENT }, async (span) => {
    const started = performance.now();
    const baseAttrs = {
      'gen_ai.operation.name': 'chat',
      'gen_ai.provider.name': backend.provider,
      'gen_ai.request.model': model,
    };
    span.setAttributes({
      ...baseAttrs,
      'server.address': endpoint.hostname,
      'server.port': Number(endpoint.port || (endpoint.protocol === 'https:' ? 443 : 80)),
    });
    let errorType: string | undefined;
    let responseModel = model;
    try {
      const resp = await clientFor(backend).chat.completions.create({ model, messages, tools });
      responseModel = resp.model;
      const inputTokens = resp.usage?.prompt_tokens ?? 0;
      const outputTokens = resp.usage?.completion_tokens ?? 0;
      span.setAttributes({
        'gen_ai.response.id': resp.id,
        'gen_ai.response.model': resp.model,
        'gen_ai.usage.input_tokens': inputTokens,
        'gen_ai.usage.output_tokens': outputTokens,
        'gen_ai.response.finish_reasons': resp.choices.map((c) => c.finish_reason),
      });
      const tokenAttrs = { ...baseAttrs, 'gen_ai.response.model': resp.model };
      genAiTokenUsage.record(inputTokens, { ...tokenAttrs, 'gen_ai.token.type': 'input' });
      genAiTokenUsage.record(outputTokens, { ...tokenAttrs, 'gen_ai.token.type': 'output' });
      return resp;
    } catch (err) {
      errorType = (err as Error).name || 'Error';
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      span.setAttribute('error.type', errorType);
      throw err;
    } finally {
      genAiOperationDuration.record((performance.now() - started) / 1000, {
        ...baseAttrs,
        'gen_ai.response.model': responseModel,
        ...(errorType ? { 'error.type': errorType } : {}),
      });
      span.end();
    }
  });
}
