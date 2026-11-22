/**
 * "Traces become tests": regression evals built from production incidents.
 *   npm run evals            (AGENT_URL defaults to http://localhost:8080)
 *
 * Each case in evals/cases.json came from a bad trace: the question, what a correct answer
 * must contain, and what it must never contain. Run this in CI before a prompt, model or
 * index change ships. It exits non-zero on failure.
 */
import fs from 'node:fs';
import path from 'node:path';

interface EvalCase {
  id: string;
  source: string;
  question: string;
  must_contain?: string[];
  must_not_contain?: string[];
  max_steps?: number;
  max_input_tokens?: number;
}

interface AskResponse {
  answer: string;
  steps: number;
  tokens: { input: number; output: number };
  trace_id: string;
}

const AGENT_URL = process.env.AGENT_URL ?? 'http://localhost:8080';
const casesFile = path.resolve(__dirname, '..', '..', 'evals', 'cases.json');

async function main() {
  const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8')) as EvalCase[];
  let failed = 0;

  for (const c of cases) {
    const res = await fetch(`${AGENT_URL}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: c.question }),
    });
    const body = (await res.json()) as AskResponse;
    const answer = (body.answer ?? '').toLowerCase();
    const problems: string[] = [];
    if (!res.ok) problems.push(`HTTP ${res.status}`);
    for (const s of c.must_contain ?? []) if (!answer.includes(s.toLowerCase())) problems.push(`missing "${s}"`);
    for (const s of c.must_not_contain ?? []) if (answer.includes(s.toLowerCase())) problems.push(`contains forbidden "${s}"`);
    if (c.max_steps && body.steps > c.max_steps) problems.push(`steps ${body.steps} > ${c.max_steps}`);
    if (c.max_input_tokens && body.tokens?.input > c.max_input_tokens)
      problems.push(`input tokens ${body.tokens.input} > ${c.max_input_tokens}`);

    if (problems.length) failed++;
    const mark = problems.length ? '\x1b[31mFAIL\x1b[0m' : '\x1b[32mPASS\x1b[0m';
    console.log(`${mark} ${c.id.padEnd(28)} steps=${body.steps ?? '-'} in_tokens=${body.tokens?.input ?? '-'} trace=${body.trace_id ?? '-'}`);
    for (const p of problems) console.log(`       - ${p}`);
  }

  console.log(`\n${cases.length - failed}/${cases.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
