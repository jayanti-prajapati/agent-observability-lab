/**
 * Run all three services as local Node processes (no Docker needed):
 *   npm run build && npm run local
 *
 * Uses the in-memory vector store. Telemetry goes to OTEL_EXPORTER_OTLP_ENDPOINT
 * (default http://localhost:4318). Start the Collector with `make up-observability`,
 * or set OTEL_TRACES_EXPORTER=console to print spans instead.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const telemetry = path.join(root, 'dist', 'telemetry.js');

const shared: NodeJS.ProcessEnv = {
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
  OTEL_METRIC_EXPORT_INTERVAL: '10000',
  OTEL_RESOURCE_ATTRIBUTES: 'service.namespace=agentops,service.version=1.4.2,deployment.environment.name=local',
  ...process.env,
};

const services = [
  { name: 'mock-llm', color: 35, entry: 'dist/mock-llm/server.js', env: { OTEL_SERVICE_NAME: 'mock-llm', PORT: '8082' } },
  { name: 'order-tool', color: 33, entry: 'dist/order-tool/server.js', env: { OTEL_SERVICE_NAME: 'order-tool', PORT: '8081' } },
  {
    name: 'support-agent',
    color: 36,
    entry: 'dist/agent/server.js',
    env: {
      OTEL_SERVICE_NAME: 'support-agent',
      PORT: '8080',
      LLM_BASE_URL: 'http://localhost:8082/v1',
      ORDER_TOOL_URL: 'http://localhost:8081',
      VECTOR_STORE: process.env.VECTOR_STORE ?? 'memory',
    },
  },
];

const children: ChildProcess[] = [];

for (const svc of services) {
  const child = spawn(process.execPath, ['--require', telemetry, path.join(root, svc.entry)], {
    cwd: root,
    env: { ...shared, ...svc.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const prefix = `\x1b[${svc.color}m${svc.name.padEnd(13)}\x1b[0m|`;
  const pipe = (stream: NodeJS.ReadableStream) =>
    stream.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) if (line.trim()) console.log(`${prefix} ${line}`);
    });
  pipe(child.stdout!);
  pipe(child.stderr!);
  child.on('exit', (code) => console.log(`${prefix} exited with code ${code}`));
  children.push(child);
}

const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

console.log('Starting mock-llm :8082, order-tool :8081, support-agent :8080 (Ctrl+C to stop)');
