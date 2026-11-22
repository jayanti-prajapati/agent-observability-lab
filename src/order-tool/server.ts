/**
 * order-tool: a separate service the agent calls as a tool. Runs in its own pod with its own
 * NetworkPolicy. Its spans join the agent's trace through the W3C traceparent header.
 *
 *   POST /tools/lookup_order   { order_id }
 *   POST /admin/fault          { mode: "none" | "retry-string" | "structured-error" | "slow" }
 *   GET  /healthz
 *
 * Fault modes:
 *   retry-string     HTTP 200 + "Service temporarily unavailable, please try again."  (incident 1)
 *   structured-error HTTP 503 + {"error":"unavailable","retryable":false}             (the fix)
 *   slow             normal answers, but 2.5s slower
 */
import Fastify from 'fastify';
import { SpanKind, trace } from '@opentelemetry/api';
import { tracer } from '../otel';
import { envInt, jitter, sleep } from '../shared/util';
import { nameServerSpansByRoute } from '../shared/http';

type FaultMode = 'none' | 'retry-string' | 'structured-error' | 'slow';
const MODES: FaultMode[] = ['none', 'retry-string', 'structured-error', 'slow'];
let mode: FaultMode = (process.env.TOOL_FAULT_MODE as FaultMode) ?? 'none';
if (!MODES.includes(mode)) mode = 'none';

const STATUSES = ['processing', 'packed', 'shipped', 'out for delivery', 'delivered'];

/** Simulated orders-db query, with a database client span */
async function queryOrder(orderId: string) {
  return tracer.startActiveSpan(
    'SELECT orders',
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system.name': 'postgresql',
        'db.operation.name': 'SELECT',
        'db.collection.name': 'orders',
        'db.query.summary': 'SELECT orders',
      },
    },
    async (span) => {
      await sleep(jitter(35, 0.4));
      span.end();
      const n = Number.parseInt(orderId.replace(/\D/g, ''), 10) || 0;
      if (n === 0) return null;
      const status = STATUSES[n % STATUSES.length];
      return {
        order_id: String(n),
        status,
        shipped_at: status === 'processing' || status === 'packed' ? null : '2026-11-28',
        estimated_delivery: status === 'delivered' ? 'delivered 2026-11-30' : '2026-12-02',
        carrier: 'Aramex',
      };
    },
  );
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
nameServerSpansByRoute(app);

app.get('/healthz', async () => ({ status: 'ok', mode }));

app.post<{ Body: { order_id?: string } }>('/tools/lookup_order', async (req, reply) => {
  const orderId = String(req.body?.order_id ?? '').trim();
  trace.getActiveSpan()?.setAttributes({ 'app.order.id': orderId, 'app.tool.fault_mode': mode });

  if (mode === 'retry-string') {
    await sleep(jitter(1500));
    // Looks like success to every HTTP dashboard...
    return reply.code(200).type('text/plain').send('Service temporarily unavailable, please try again.');
  }
  if (mode === 'structured-error') {
    await sleep(jitter(80));
    return reply.code(503).send({ error: 'unavailable', retryable: false, message: 'Order system is down for maintenance' });
  }
  if (mode === 'slow') await sleep(jitter(2500));

  const order = await queryOrder(orderId);
  if (!order) return reply.code(404).send({ error: 'order_not_found', retryable: false });
  return order;
});

app.get('/admin/fault', async () => ({ mode }));
app.post<{ Body: { mode?: string } }>('/admin/fault', async (req, reply) => {
  const next = req.body?.mode as FaultMode;
  if (!MODES.includes(next)) return reply.code(400).send({ error: `mode must be one of ${MODES.join(', ')}` });
  mode = next;
  req.log.warn({ mode }, 'tool fault mode changed');
  return { mode };
});

app.listen({ host: '0.0.0.0', port: envInt('PORT', 8081) }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
