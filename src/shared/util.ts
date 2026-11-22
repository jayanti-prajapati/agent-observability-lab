export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined ? NaN : Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function envFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined ? NaN : Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function envStr(name: string, fallback: string): string {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? fallback : raw;
}

/** Rough token estimate (~4 characters per token), good enough for a demo. */
export const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

/** Small random jitter around a value, e.g. jitter(100, 0.2) -> 80..120 */
export const jitter = (value: number, ratio = 0.15) => value * (1 - ratio + Math.random() * 2 * ratio);
