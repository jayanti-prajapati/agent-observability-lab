/**
 * Background traffic, switchable from the demo UI, so the dashboards have something to show
 * while you talk. It calls this service's own POST /ask over HTTP so the traces look exactly
 * like real user traffic.
 */
import { feedback } from '../otel';
import { randomQuestion, simulatedVote } from '../shared/questions';
import { envInt } from '../shared/util';
import { getConfig, settings } from './config';
import { recordVote } from './stats';

const MAX_INFLIGHT = envInt('TRAFFIC_MAX_INFLIGHT', 6);

let timer: NodeJS.Timeout | undefined;
let rps = 1;
let inflight = 0;
let sent = 0;
let skipped = 0;

async function fireOne(): Promise<void> {
  // Back-pressure: a slow local model cannot absorb unlimited load; don't pile up requests
  if (inflight >= MAX_INFLIGHT) {
    skipped++;
    return;
  }
  inflight++;
  sent++;
  try {
    const res = await fetch(`http://127.0.0.1:${settings.port}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: randomQuestion(), conversation_id: `traffic-${sent % 200}`, source: 'traffic' }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) return;
    const body = (await res.json()) as { grounded?: boolean; outcome?: string };
    if (Math.random() < 0.5) {
      const vote = simulatedVote(Boolean(body.grounded), body.outcome === 'answered');
      feedback.add(1, { vote, 'app.prompt.version': getConfig().promptVersion });
      recordVote(vote);
    }
  } catch {
    // ignore: failures are visible in traces and metrics
  } finally {
    inflight--;
  }
}

export function setTraffic(on: boolean, requestsPerSecond?: number) {
  if (typeof requestsPerSecond === 'number' && requestsPerSecond > 0) rps = Math.min(requestsPerSecond, 20);
  if (timer) clearInterval(timer);
  timer = undefined;
  if (on) timer = setInterval(() => void fireOne(), 1000 / rps);
  return trafficState();
}

export const trafficState = () => ({ on: Boolean(timer), rps, inflight, sent, skipped, maxInflight: MAX_INFLIGHT });
