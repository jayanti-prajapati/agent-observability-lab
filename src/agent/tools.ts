/**
 * Tools the agent can call. Each call gets a GenAI semconv `execute_tool` span.
 * The HTTP call uses fetch(), which is auto-instrumented (undici): the W3C `traceparent`
 * header is injected, so the order-tool service's spans join the SAME trace.
 */
import { SpanStatusCode } from '@opentelemetry/api';
import type OpenAI from 'openai';
import { tracer } from '../otel';
import { settings } from './config';
import type { Message, Tool } from './llm';

export const TOOLS: Tool[] = [
  {
    type: 'function',
    function: {
      name: 'lookup_order',
      description: 'Look up the status, shipping date and delivery estimate of a customer order by order number.',
      parameters: {
        type: 'object',
        properties: { order_id: { type: 'string', description: 'The order number, e.g. 1042' } },
        required: ['order_id'],
        additionalProperties: false,
      },
    },
  },
];

/** Tool gating: offer lookup_order only when the question contains something like an order number. */
export function toolsFor(question: string): Tool[] | undefined {
  return /\b\d{3,}\b/.test(question) ? TOOLS : undefined;
}

const TOOL_URLS: Record<string, string> = {
  lookup_order: `${settings.orderToolUrl}/tools/lookup_order`,
};

export type ToolCall = OpenAI.Chat.ChatCompletionMessageToolCall;

export interface ToolResult {
  message: Message;
  name: string;
  args: string;
  /** HTTP status, or 0 if the tool could not be reached */
  status: number;
  /** false only when the failure is VISIBLE (non-2xx, network error). A 200 with an error text is "ok". */
  ok: boolean;
  preview: string;
}

export async function executeTool(call: ToolCall): Promise<ToolResult> {
  if (call.type !== 'function') {
    const content = JSON.stringify({ error: 'unsupported_tool_type' });
    return { message: { role: 'tool', tool_call_id: call.id, content }, name: call.type, args: '', status: 0, ok: false, preview: content };
  }
  const name = call.function.name;
  const args = call.function.arguments || '{}';

  return tracer.startActiveSpan(`execute_tool ${name}`, async (span): Promise<ToolResult> => {
    span.setAttributes({
      'gen_ai.operation.name': 'execute_tool',
      'gen_ai.tool.name': name,
      'gen_ai.tool.call.id': call.id,
      'gen_ai.tool.type': 'function',
    });
    const done = (content: string, status: number, ok: boolean): ToolResult => ({
      message: { role: 'tool', tool_call_id: call.id, content },
      name,
      args,
      status,
      ok,
      preview: content.slice(0, 240),
    });
    try {
      const url = TOOL_URLS[name];
      if (!url) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: `unknown tool ${name}` });
        span.setAttribute('error.type', 'unknown_tool');
        return done(JSON.stringify({ error: 'unknown_tool', retryable: false }), 0, false);
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: args,
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.text();
      span.setAttribute('app.tool.response_bytes', body.length);
      if (!res.ok) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${res.status}` });
        span.setAttribute('error.type', String(res.status));
      }
      // NOTE: a tool that returns HTTP 200 with an error *message* in the body looks
      // perfectly healthy here. That is incident 1.
      return done(body, res.status, res.ok);
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      span.setAttribute('error.type', (err as Error).name);
      return done(JSON.stringify({ error: 'tool_unreachable', retryable: false }), 0, false);
    } finally {
      span.end();
    }
  });
}
