/**
 * mock-llm: an OpenAI-compatible /v1/chat/completions server for demos without network access or GPUs.
 *
 * It behaves like a small, obedient model, which is what makes the incidents emerge for real
 * rather than being scripted:
 *   - Order question + lookup_order tool available -> calls the tool.
 *   - Tool result says "please try again"         -> calls the tool AGAIN (incident 1: obedient, not broken)
 *   - Tool result is a structured, non-retryable error -> gives up politely (the fix)
 *   - CONTEXT has documents                       -> answers from the best-matching document
 *   - CONTEXT is empty                            -> answers confidently anyway, and wrongly (incident 3)
 *
 * Token usage is estimated from message length (~4 chars/token); latency grows with tokens,
 * so a bloated prompt (incident 2) is slower AND more expensive.
 */
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { trace } from '@opentelemetry/api';
import { envFloat, envInt, estimateTokens, jitter, sleep } from '../shared/util';
import { nameServerSpansByRoute } from '../shared/http';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool' | 'developer';
  content?: string | null | Array<{ type: string; text?: string }>;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: Array<{ type: string; function?: { name: string } }>;
}

const BASE_LATENCY_MS = envFloat('MOCK_BASE_LATENCY_MS', 250);
const MS_PER_INPUT_TOKEN = envFloat('MOCK_MS_PER_INPUT_TOKEN', 0.04);
const MS_PER_OUTPUT_TOKEN = envFloat('MOCK_MS_PER_OUTPUT_TOKEN', 12);

const text = (m: ChatMessage): string =>
  typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p) => p.text ?? '').join(' ')
      : '';

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));

function bestDocAnswer(question: string, context: string): string | null {
  if (!context || context.includes('(no documents found)')) return null;
  const q = words(question);
  const docs = context.split('\n---\n').map((block) => {
    const [titleLine, ...rest] = block.split('\n');
    return { title: titleLine.replace(/^#+\s*/, ''), body: rest.join(' ') };
  });
  let best = docs[0];
  let bestScore = -1;
  for (const d of docs) {
    const dw = words(`${d.title} ${d.body}`);
    let score = 0;
    for (const w of q) if (dw.has(w)) score++;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  const sentences = best.body.match(/[^.]+\./g) ?? [best.body];
  return `According to our "${best.title}" article: ${sentences.slice(0, 2).map((s) => s.trim()).join(' ')}`;
}

/** What a model says when retrieval gave it nothing: fluent, confident, wrong. */
function hallucinate(question: string): string {
  const q = question.toLowerCase();
  if (q.includes('refund') || q.includes('return'))
    return 'Yes! You are entitled to a full refund within 90 days of delivery, no questions asked, and the refund is processed instantly.';
  if (q.includes('ship') || q.includes('deliver'))
    return 'All orders ship the same day and arrive within 24 hours anywhere in the world, free of charge.';
  if (q.includes('warranty'))
    return 'Every product comes with a lifetime warranty that covers all types of damage.';
  return 'Absolutely, that is fully covered under our standard customer policy.';
}

function decide(req: ChatRequest): { content: string | null; toolCall?: { name: string; arguments: string } } {
  const messages = req.messages;
  const last = messages[messages.length - 1];
  const hasOrderTool = (req.tools ?? []).some((t) => t.function?.name === 'lookup_order');
  const question = text([...messages].reverse().find((m) => m.role === 'user') ?? { role: 'user', content: '' });

  if (last?.role === 'tool') {
    const result = text(last);
    if (/try again/i.test(result)) {
      // The obedient model: the tool told it to try again, so it does.
      const prevCall = [...messages].reverse().find((m) => m.role === 'assistant' && m.tool_calls?.length);
      const call = prevCall?.tool_calls?.[0];
      return { content: null, toolCall: { name: call?.function.name ?? 'lookup_order', arguments: call?.function.arguments ?? '{}' } };
    }
    try {
      const data = JSON.parse(result) as Record<string, unknown>;
      if (data.error) {
        return { content: 'Sorry, I cannot reach the order system right now. I have logged your request and a specialist will follow up shortly.' };
      }
      return {
        content: `Your order #${data.order_id} is ${data.status}. ${data.shipped_at ? `It shipped on ${data.shipped_at} with ${data.carrier}. ` : ''}Estimated delivery: ${data.estimated_delivery}.`,
      };
    } catch {
      return { content: `Here is what the order system returned: ${result.slice(0, 200)}` };
    }
  }

  const orderMatch = question.match(/order\s*(?:number|no\.?)?\s*#?\s*(\d{3,})/i);
  if (orderMatch && hasOrderTool) {
    return { content: null, toolCall: { name: 'lookup_order', arguments: JSON.stringify({ order_id: orderMatch[1] }) } };
  }

  const system = text(messages.find((m) => m.role === 'system') ?? { role: 'system', content: '' });
  const context = system.split('CONTEXT:\n')[1] ?? '';
  return { content: bestDocAnswer(question, context) ?? hallucinate(question) };
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: 10 * 1024 * 1024 });
nameServerSpansByRoute(app);

app.get('/healthz', async () => ({ status: 'ok' }));
app.get('/v1/models', async () => ({ object: 'list', data: [{ id: 'mock', object: 'model', owned_by: 'demo' }] }));

app.post<{ Body: ChatRequest }>('/v1/chat/completions', async (req, reply) => {
  const body = req.body;
  if (!body?.messages?.length) return reply.code(400).send({ error: { message: 'messages is required' } });

  const decision = decide(body);
  const promptText = body.messages.map(text).join('\n') + JSON.stringify(body.tools ?? []);
  const promptTokens = estimateTokens(promptText);
  const completionTokens = decision.toolCall ? estimateTokens(decision.toolCall.arguments) + 12 : estimateTokens(decision.content ?? '');

  // Server-side view of the same call (this is where vLLM/Ollama metrics would live)
  trace.getActiveSpan()?.setAttributes({
    'app.mock_llm.prompt_tokens': promptTokens,
    'app.mock_llm.completion_tokens': completionTokens,
    'app.mock_llm.decision': decision.toolCall ? 'tool_call' : 'answer',
  });

  await sleep(Math.min(jitter(BASE_LATENCY_MS + promptTokens * MS_PER_INPUT_TOKEN + completionTokens * MS_PER_OUTPUT_TOKEN), 15_000));

  const message = decision.toolCall
    ? {
        role: 'assistant' as const,
        content: null,
        tool_calls: [{ id: `call_${randomUUID().slice(0, 8)}`, type: 'function' as const, function: decision.toolCall }],
      }
    : { role: 'assistant' as const, content: decision.content };

  return {
    id: `chatcmpl-${randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: body.model,
    choices: [{ index: 0, message, logprobs: null, finish_reason: decision.toolCall ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
  };
});

app.listen({ host: '0.0.0.0', port: envInt('PORT', 8082) }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
