/**
 * Fault injection for the three incidents. Works against Compose, `npm run local`,
 * or Kubernetes (via `make kind-forward`).
 *
 *   npm run fault -- loop       incident 1: tool returns HTTP 200 "please try again" -> agent loops
 *   npm run fault -- fix-loop   the fix: tool returns a structured, non-retryable 503
 *   npm run fault -- cost       incident 2: prompt v12 + top_k 40 -> tokens and cost explode
 *   npm run fault -- index      incident 3: switch to index v7 (different embedding model) -> empty retrieval
 *   npm run fault -- reset      everything back to normal
 *   npm run fault -- status     show current settings
 */
const AGENT_URL = process.env.AGENT_URL ?? 'http://localhost:8080';
const TOOL_URL = process.env.TOOL_URL ?? 'http://localhost:8081';

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}
async function get(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

const actions: Record<string, () => Promise<unknown>> = {
  loop: () => post(`${TOOL_URL}/admin/fault`, { mode: 'retry-string' }),
  'fix-loop': () => post(`${TOOL_URL}/admin/fault`, { mode: 'structured-error' }),
  slow: () => post(`${TOOL_URL}/admin/fault`, { mode: 'slow' }),
  cost: () => post(`${AGENT_URL}/admin/config`, { promptVersion: 'v12', topK: 40 }),
  index: () => post(`${AGENT_URL}/admin/config`, { indexVersion: 'v7' }),
  reset: async () => ({
    tool: await post(`${TOOL_URL}/admin/fault`, { mode: 'none' }),
    agent: await post(`${AGENT_URL}/admin/reset`, {}),
  }),
  status: async () => ({ tool: await get(`${TOOL_URL}/admin/fault`), agent: await get(`${AGENT_URL}/admin/config`) }),
};

async function main() {
  const name = process.argv[2] ?? 'status';
  const action = actions[name];
  if (!action) {
    console.error(`Unknown action "${name}". Use one of: ${Object.keys(actions).join(', ')}`);
    process.exit(1);
  }
  console.log(JSON.stringify(await action(), null, 2));
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
