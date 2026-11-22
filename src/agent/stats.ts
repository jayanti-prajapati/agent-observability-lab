/**
 * In-memory rolling stats for the demo UI's "live signals" tiles. The real source of truth is
 * Prometheus; this just lets the UI show the same 4 + 2 signals without a Grafana round-trip.
 */
export type RunSource = 'api' | 'ui' | 'traffic';

export interface RunRecord {
  at: number;
  traceId: string;
  question: string;
  source: RunSource;
  outcome: 'answered' | 'max_steps' | 'malformed_tool_call' | 'error';
  durationMs: number;
  steps: number;
  toolCalls: number;
  toolErrors: number;
  retrievalHits: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  promptVersion: string;
  indexVersion: string;
  llm: string;
  answer: string;
}

const WINDOW_MS = 120_000;
const runs: RunRecord[] = [];
const votes: { at: number; vote: 'up' | 'down' }[] = [];

export function recordRun(run: RunRecord): void {
  runs.push(run);
  prune();
}

export function recordVote(vote: 'up' | 'down'): void {
  votes.push({ at: Date.now(), vote });
  prune();
}

function prune(): void {
  const cutoff = Date.now() - 10 * 60_000;
  while (runs.length && runs[0].at < cutoff) runs.shift();
  while (votes.length && votes[0].at < cutoff) votes.shift();
}

const percentile = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

export function snapshot() {
  const now = Date.now();
  const recent = runs.filter((r) => r.at >= now - WINDOW_MS);
  const recentVotes = votes.filter((v) => v.at >= now - WINDOW_MS);
  const n = recent.length;
  const sum = (f: (r: RunRecord) => number) => recent.reduce((s, r) => s + f(r), 0);
  const toolCalls = sum((r) => r.toolCalls);
  return {
    windowSeconds: WINDOW_MS / 1000,
    runsPerMin: n / (WINDOW_MS / 60_000),
    p95LatencyMs: percentile(recent.map((r) => r.durationMs), 95),
    avgSteps: n ? sum((r) => r.steps) / n : 0,
    p95Steps: percentile(recent.map((r) => r.steps), 95),
    httpErrorRate: n ? recent.filter((r) => r.outcome === 'error').length / n : 0,
    toolErrorRate: toolCalls ? sum((r) => r.toolErrors) / toolCalls : 0,
    costPerRun: n ? sum((r) => r.costUsd) / n : 0,
    avgInputTokens: n ? sum((r) => r.inputTokens) / n : 0,
    emptyRetrievalRate: n ? recent.filter((r) => r.retrievalHits === 0).length / n : 0,
    thumbsDownRate: recentVotes.length ? recentVotes.filter((v) => v.vote === 'down').length / recentVotes.length : 0,
    runs: n,
    recentRuns: runs.slice(-12).reverse().map(({ answer: _a, ...r }) => r),
  };
}
