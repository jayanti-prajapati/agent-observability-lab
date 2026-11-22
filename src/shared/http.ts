import type { FastifyInstance } from 'fastify';
import { trace } from '@opentelemetry/api';

/**
 * Name HTTP server spans after the route ("POST /ask" instead of just "POST") and set
 * `http.route`. Fastify's own OTel plugin can do this too; a hook keeps the demo dependency-free.
 */
export function nameServerSpansByRoute(app: FastifyInstance): void {
  app.addHook('onRequest', async (req) => {
    const route = req.routeOptions?.url;
    if (!route) return;
    const span = trace.getActiveSpan();
    span?.updateName(`${req.method} ${route}`);
    span?.setAttribute('http.route', route);
  });
}
