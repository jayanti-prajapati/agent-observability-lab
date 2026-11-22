/**
 * Traffic generator (Node, no dependencies). Same behaviour as loadgen/k6-script.js.
 *   npm run load                       # 2 req/s for 10 minutes
 *   RPS=4 DURATION_S=120 npm run load
 *
 * After each answer it sends simulated user feedback: users mostly vote "down" on answers
 * that were not grounded in retrieved documents or tools. That feeds the Correctness panel.
 */
import { QUESTIONS, simulatedVote } from '../shared/questions';

const AGENT_URL = process.env.AGENT_URL ?? 'http://localhost:8080';
const RPS = Number(process.env.RPS ?? 2);
const DURATION_S = Number(process.env.DURATION_S ?? 600);


const stats = { sent: 0, ok: 0, failed: 0, down: 0, latencyMs: 0 };

async function one() {
  const question = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];
  const started = Date.now();
  stats.sent++;
  try {
    const res = await fetch(`${AGENT_URL}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, conversation_id: `conv-${Math.floor(Math.random() * 500)}` }),
      signal: AbortSignal.timeout(60_000),
    });
    stats.latencyMs += Date.now() - started;
    if (!res.ok) {
      stats.failed++;
      return;
    }
    stats.ok++;
    const body = (await res.json()) as { grounded?: boolean; outcome?: string; trace_id?: string };
    const vote = simulatedVote(Boolean(body.grounded), body.outcome === 'answered');
    if (vote === 'down') stats.down++;
    if (Math.random() < 0.5) {
      await fetch(`${AGENT_URL}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vote, trace_id: body.trace_id }),
      }).catch(() => undefined);
    }
  } catch {
    stats.failed++;
  }
}

async function main() {
  console.log(`Sending ~${RPS} req/s to ${AGENT_URL} for ${DURATION_S}s (Ctrl+C to stop)`);
  const end = Date.now() + DURATION_S * 1000;
  const timer = setInterval(() => {
    const avg = stats.ok ? Math.round(stats.latencyMs / stats.ok) : 0;
    console.log(`sent=${stats.sent} ok=${stats.ok} failed=${stats.failed} thumbs_down=${stats.down} avg_latency=${avg}ms`);
  }, 10_000);
  while (Date.now() < end) {
    void one();
    await new Promise((r) => setTimeout(r, 1000 / RPS));
  }
  clearInterval(timer);
}

if (require.main === module) void main();
