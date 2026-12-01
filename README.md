# Agent Observability Lab

> **Build agents you can see.** Break an AI agent on purpose, then find out why with OpenTelemetry, Prometheus, Tempo and Grafana.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-Node%2022%2B-3178c6)
![OpenTelemetry](https://img.shields.io/badge/OpenTelemetry-GenAI%20semconv-425cc7)
![Grafana](https://img.shields.io/badge/Grafana-Tempo%20%C2%B7%20Prometheus%20%C2%B7%20Loki-f46800)

![Building agents is the beginning. Operating them is the engineering: Kubernetes, OpenTelemetry and Grafana around an AI agent](docs/images/operating-agents.webp)

This lab gives you a working TypeScript support agent with retrieval and a tool. It is traced end to end with the **OpenTelemetry GenAI semantic conventions** and shown in **Grafana**. You can switch on three realistic production incidents with one click and diagnose each one from metrics to traces in about two minutes.

- **Runs on a laptop:** Docker Compose, offline by default (a deterministic mock LLM), with an optional real model via Ollama.
- **Shows the agent thinking:** a live UI draws every retrieval, model call and tool call as it happens.
- **Production patterns included:** Collector redaction, tail sampling, span metrics, Kubernetes manifests, KEDA scaling and eval-based regression tests.

**Contents**
- [Why agent observability is different](#why-agent-observability-is-different)
- [The observability stack](#the-observability-stack)
- [Quick start](#quick-start)
- [The agent UI](#the-agent-ui)
- [Understand the execution path](#understand-the-execution-path)
- [The 4 + 2 golden signals](#the-4--2-golden-signals)
- [The three incidents](#the-three-incidents)
- [Traces become tests](#traces-become-tests)
- [Real model (optional)](#real-model-optional)
- [Kubernetes](#kubernetes)
- [Notes from building it](#notes-from-building-it)
- [Configuration](#configuration)
- [Project layout](#project-layout)

---

## Why agent observability is different

In a microservice, **the developer writes the call graph**. In an agent, **the model writes it**, at runtime, differently on every request. One run retrieves once and answers. The next calls a tool, calls it again, and starts over.

That breaks classic monitoring in four ways:

| Failure | What happens | Does a classic dashboard notice? |
|---|---|---|
| **Slow** | A slow tool, retries, a huge prompt | Partly |
| **Expensive** | The prompt grows; every call carries thousands more tokens | No |
| **Stuck** | The model calls the same tool again and again | No: every call is `200 OK` |
| **Wrong** | A fluent, confident, incorrect answer | No: the request "succeeded" |

Errors also compound: ten steps that are each 95% reliable succeed only `0.95¹⁰ ≈ 60%` of the time. **HTTP 200 is no longer a success metric.** You have to trace the reasoning, not just the request.

---

## The observability stack

![The observability stack for AI agents: Kubernetes runs and scales agents, OpenTelemetry captures traces, metrics and logs, Grafana turns them into dashboards, alerts and trends](docs/images/observability-stack.webp)

| Layer | Role | In this lab |
|---|---|---|
| **Kubernetes** | Run, isolate and scale agents | `k8s/`: the tool in its own pod with a `NetworkPolicy`, safe probes, KEDA on in-flight runs (Docker Compose for local use) |
| **OpenTelemetry** | Capture what the agent does | Node SDK + GenAI semantic conventions; the Collector redacts, enriches, normalises and samples |
| **Grafana** | Turn telemetry into answers | One dashboard for the 4 + 2 signals; Tempo for traces, Prometheus for metrics, Loki for logs |

### The telemetry pipeline

![Telemetry collection pipeline: the agent, services, tools and database are instrumented with the OpenTelemetry SDK, sent to the OTel Collector to receive, process and enrich, then exported to Grafana, Prometheus and Tempo](docs/images/telemetry-pipeline.webp)

How it's wired in this repo:

```
 load ──► support-agent ──┬── retrieval ──────► Qdrant (index v6 | v7)
          (invoke_agent)  ├── chat ───────────► LLM (mock-llm | Ollama | any OpenAI-compatible API)
                          └── execute_tool ───► order-tool (separate service, same trace)
              │ OTLP (http :4318)
              ▼
       OTel Collector 0.165  (redaction · semconv fix-up · k8s metadata · span metrics · tail sampling)
              │
              ▼
   Tempo (traces) · Prometheus (metrics) · Loki (logs) ──► Grafana      (grafana/otel-lgtm)
```

**What the Collector does** (`collector/otel-collector.yaml`):

| Job | How |
|---|---|
| **Redact** | `attributes/redact_genai_content` deletes prompt and response text, so customer data never leaves the cluster |
| **Fix naming drift** | `transform/genai_semconv` copies the old `gen_ai.system` to `gen_ai.provider.name` in one place |
| **Enrich** | `k8s_attributes` adds pod, namespace and node on Kubernetes |
| **Metrics from traces** | The `span_metrics` connector produces RED metrics from **100%** of spans, **before** sampling |
| **Tail sampling** | Keeps every error, slow (>8 s), expensive (≥5,000 tokens), looping (≥6 steps), empty-retrieval and UI-started run, plus 25% of the rest |

---

## Quick start

Requirements: Docker. Node 22+ is needed only for `make load`, `make evals` and `make local`.

```bash
make up          # builds and starts everything; Grafana on http://localhost:3000
make load        # ~2 requests/s of realistic support traffic
```

| What | Where |
|---|---|
| **Agent UI** (start here) | http://localhost:8080 |
| Dashboard | http://localhost:3000/d/agentops-golden-signals ("AgentOps · 4 + 2 Golden Signals") |
| Traces (Tempo, TraceQL) | http://localhost:3000/explore → data source **Tempo** |
| Metrics | http://localhost:3000/explore → data source **Prometheus** |
| Logs | http://localhost:3000/explore → data source **Loki** (every line carries a `trace_id`) |
| Agent API | `POST http://localhost:8080/ask` |

Every port is bound to `127.0.0.1`. `make help` lists all targets, and `make down` stops everything.

No Docker? `make local` runs the three services as Node processes, with an in-memory vector store and telemetry sent to `localhost:4318`. Set `OTEL_TRACES_EXPORTER=console` to print spans to the terminal instead.

---

## The agent UI

![Agent UI: the real model (llama3.1) in the stuck-agent incident; the tool says "please try again", the model retries, and then invents an order status](docs/agent-ui.jpg)

| Area | What it does |
|---|---|
| **Ask the agent** | Chat. Every answer shows duration, steps, tokens, cost, a grounded / not-grounded badge, thumbs up/down (feeds `agent.feedback`), and links to its **trace** and **logs** in Grafana |
| **What the agent is doing** | A live architecture diagram (nodes light up per step) and a **run timeline**: the trace drawn as it happens, retrieval → chat → execute_tool → chat. Click a row to see retrieved documents and scores, the model's decision, or the raw tool response |
| **LLM switch** | **Mock**: offline and deterministic, so every incident reproduces exactly. **Real**: `llama3.1` via Ollama on your GPU, or any OpenAI-compatible API. Switches live, no restart |
| **Incident control room** | One toggle per incident (stuck / the fix / expensive / wrong but green), each with a "Find traces" TraceQL link |
| **Live signals** | The 4 + 2 signals over the last 2 minutes. The dashed "HTTP errors" tile is the classic view that stays green |
| **Background traffic** | 0.5–3 req/s of realistic questions with simulated thumbs up/down, so the Grafana panels always have data |

Runs started from the UI set `app.sampling.force=true`, and the Collector's `keep-forced` rule always keeps them, so "Open trace" never points at a sampled-away trace (the "debug header" pattern). Traces appear about 15 s after a run, because the sampler waits 10 s to see the whole trace.

---

## Understand the execution path

![Understand the execution path: one agent run as a trace waterfall, with LLM plan, tool calls and LLM response, showing the time spent in each step](docs/images/execution-path.webp)

*Illustration. In this lab a run is `invoke_agent` → `retrieval` → `chat` → `execute_tool lookup_order` → `chat`, about 1 s with the mock, and the trace continues into the order-tool service down to its `SELECT`.*

### What is instrumented

| Span | Source | Key attributes |
|---|---|---|
| `invoke_agent support-agent` | `src/agent/agent.ts` (manual) | `gen_ai.agent.name`, `app.prompt.version`, `app.index.version`, `agent.run.steps`, `agent.run.total_tokens`, `agent.run.cost_usd` |
| `retrieval` | `src/agent/retrieval.ts` (manual, semconv) | `gen_ai.retrieval.top_k`, `app.retrieval.result_count`, `app.index.version` |
| `chat <model>` | `@opentelemetry/instrumentation-openai` (auto), or `src/agent/llm.ts` with `LLM_SPANS=manual` | `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens` / `output_tokens`, `gen_ai.response.finish_reasons` |
| `execute_tool lookup_order` | `src/agent/tools.ts` (manual, semconv) | `gen_ai.tool.name`, `gen_ai.tool.call.id`, `app.tools.offered` |
| `POST /tools/lookup_order`, `SELECT orders` | order-tool (auto + manual) | Same trace via the W3C `traceparent` header |

**Metrics:**
- **GenAI semconv:** `gen_ai.client.token.usage`, `gen_ai.client.operation.duration`, `gen_ai.retrieval.duration`.
- **Agent:** `agent.run.steps`, `agent.retrieval.results`, `agent.cost.usd`, `agent.feedback`, `agent.inflight.runs`, `agent.llm.malformed_tool_calls`.
- **From the Collector:** RED metrics generated from spans.

**Three rules the code follows:**
1. **Propagate** `traceparent` to every tool, giving one trace instead of disconnected pieces.
2. **Protect** content: prompt and response capture is opt-in and off, and the Collector deletes it anyway.
3. **Gate tools:** `toolsFor()` offers `lookup_order` only when the question contains an order number.

---

## The 4 + 2 golden signals

Google's four golden signals still apply. Agents need two more: **cost** and **correctness**.

| Signal | For an agent, measure | Dashboard panel |
|---|---|---|
| **Latency** | Whole run and each step, at p95 | Run p50/p95 with exemplars → Tempo; p95 per step type |
| **Traffic** | Runs, **steps per run**, tool calls | Runs/min; steps (LLM calls) per run |
| **Errors** | Provider, tool and **schema** errors (a tool call written as plain text) | Error ratio by step type; the classic HTTP error ratio for contrast |
| **Saturation** | Token quota, concurrency, GPU memory | Tokens/min by model and type; in-flight runs |
| **+ Cost** | **Cost per run**, by model and prompt version | Cost per run; USD/hour by prompt version; input tokens per call |
| **+ Correctness** | Proxies: empty retrieval, thumbs-down, grounded rate | Empty retrieval; thumbs-down rate |

![Understanding P95: averages hide the tail. In the distribution the median is about 310 ms and the average about 420 ms, while the p95 is about 1,320 ms](docs/images/understanding-p95.webp)

*Why p95 and not the average: the slowest 5% of runs are the ones users remember, and an average hides them.*

![AgentOps dashboard during the incident run: loop latency spike, tool-error bump after the fix, token surge, empty retrieval in red, HTTP error ratio at 0%](docs/dashboard.jpg)

**Two rules for the metrics:**
- **Keep metrics low-cardinality:** labels are model, operation, tool and prompt version. Never put user IDs or prompt text in labels.
- **Keep the high-cardinality detail on spans.** Exemplars connect the two: click a dot on a latency spike and land on that exact trace.

---

## The three incidents

Toggle them in the UI, or use `make`. With the mock LLM, each one reproduces exactly.

| Command | What changes | Classic view | What the 4 + 2 view shows |
|---|---|---|---|
| `make fault-loop` | The order tool returns **HTTP 200** with "Service temporarily unavailable, please try again." | 0% errors | 10 `chat` spans per trace; steps/run p95 ~2 → ~9.5; run p95 ~1.9 s → ~26 s |
| `make fix-loop` | The tool returns a structured `503 {"retryable": false}` | Tool errors visible | The agent stops after one call and apologises |
| `make fault-cost` | "Quality release": prompt `v12` + `top_k=40` | 0% errors, latency barely moves | Input tokens per call ~830 → ~4,800; cost per run ~$0.0008 → ~$0.0036 (~4.5×) |
| `make fault-index` | Retrieval switches to index `v7`, re-embedded with a **different embedding model** | 0 errors on every span | Empty retrieval 0% → ~80%; thumbs-down ~6% → ~30%; answers say "90-day refund" (policy: 30) |
| `make reset` | Back to normal | | |

Ask one question at a time with `make ask Q="Can I get a refund 20 days after delivery?"`. The response includes the `trace_id`.

### 1 · The stuck agent

![The stuck agent: a circular retry loop where the agent keeps retrying the same failing tool; p95 latency rises from 1.9 s to 26 s](docs/images/stuck-agent.webp)

*Illustration. In this lab the failure is even quieter: the tool never times out or errors. It answers HTTP 200 with "please try again", and the obedient model does exactly that until `MAX_STEPS=10` stops it.*

- **Find it:**
  - steps per run jumps;
  - an exemplar on the latency spike opens a trace with 10 `chat` spans.
- **Fix it:**
  - tools return structured, machine-readable errors (`make fix-loop`);
  - cap steps;
  - alert on steps per run.

### 2 · The expensive agent

![The expensive agent: a small change makes every run cost about 4.5 times more](docs/images/expensive-agent.webp)

*Illustration; the dollar values are examples. In this lab the cause is a prompt release (`v12`) that retrieves 40 documents instead of 5. Cost per run goes from ~$0.0008 to ~$0.0036, the same ~4.5×.*

- **Find it:** split cost per run by `app_prompt_version`; the `v12` line is the jump.
- **Fix it:**
  - roll back;
  - gate releases on cost per run;
  - set a cost SLO, for example "95% of runs cost less than X".

### 3 · Wrong but green

![Wrong but green: system health looks good (uptime, p95 latency, CPU, memory, pods ready, 0% errors) while the AI's answer is incorrect and accuracy and grounding drop](docs/images/wrong-but-green.webp)

*Illustration. In this lab the index is rebuilt with a different embedding model, so retrieval finds nothing and the mock confidently answers "full refund within 90 days".*

- **Find it:**
  - empty retrieval and thumbs-down rise while errors stay at zero;
  - the trace shows `app.retrieval.result_count = 0` and `app.index.version = v7`.
- **Fix it:**
  - roll back the index;
  - add an eval case;
  - alert on the empty-retrieval rate.

### Finding them in Grafana

**Exemplars:** on the latency panel, click a dot to open that trace.

**TraceQL** (Explore → Tempo):
```
{ span.gen_ai.operation.name = "chat" } | count() > 6                     // looping runs
{ span.gen_ai.operation.name = "execute_tool" && status = error }          // tool failures
{ span.agent.run.total_tokens > 5000 }                                     // expensive runs
{ span.app.retrieval.result_count = 0 }                                    // empty retrieval
{ span.gen_ai.operation.name = "invoke_agent" } >> { span.gen_ai.operation.name = "retrieval" && duration > 500ms }
```

**The pattern every time:**
1. **Metric:** something changed.
2. **Exemplar:** a real example.
3. **Trace:** the reasoning.
4. **Attribute:** which change caused it (tool fault, prompt version, index version).

---

## Traces become tests

You can't write every test for a nondeterministic system in advance, but production writes them for you. `evals/cases.json` holds regression cases taken from the incidents. `make evals` runs them against the agent and exits non-zero on failure:

```bash
make evals                       # healthy: all 4 pass
make fault-index && make evals   # broken index: the refund and shipping cases fail
make reset
```

Run it in CI before a prompt, model or index change ships. **Prompts are config, models are dependencies, traces are test data.**

---

## Real model (optional)

The mock LLM is the default: it works offline, is deterministic, and makes the incidents happen without scripting. To watch a real model:

```bash
brew install ollama          # once
ollama pull llama3.1         # once, ~4.9 GB (any tool-calling model works: set REAL_LLM_MODEL)
make real-llm                # Ollama on localhost:11434, Metal GPU, 16k context
```

Then click **Real** in the UI. In Compose, the agent reaches the host's Ollama through `host.docker.internal`. Any OpenAI-compatible endpoint works through `REAL_LLM_BASE_URL`, `REAL_LLM_MODEL` and `REAL_LLM_API_KEY`.

To run Ollama inside Compose instead: `make ollama` (it pulls `qwen2.5:3b`), then `LLM_BASE_URL=http://ollama:11434/v1 docker compose up -d support-agent`.

**What the real model taught us** (`llama3.1` 8B on an M2 Pro):

- **The same incident produces different failure shapes.** With "please try again" from the tool:
  1. The model wrote the tool call as text: a **schema error**, now detected as outcome `malformed_tool_call`.
  2. It looped 7 times, then called a garbled tool name with a **made-up order ID**.
  3. It retried 3 times and gave up.
  4. It **invented an order status**.

  Alert on outcomes (steps, cost, grounding), not on error messages.
- **Tool gating matters.** Offered `lookup_order` on every question, the 8B model called it for refund and shipping questions too, then answered wrongly. Now tools are offered only when needed (`toolsFor()` in `src/agent/tools.ts`; see `app.tools.offered`).
- **Grounding is a proxy, so test it.** "A tool was called" isn't grounding: the model invented data after a failed call. An answer now counts as grounded only when the last tool returned real data, or, for non-tool questions, when documents were retrieved.
- **Wrong but green becomes useless but green.** With an empty index, `llama3.1` honestly says "I don't know" where the mock is confidently wrong. Empty retrieval and thumbs-down catch both.
- **Expensive also means slow:** the `v12` + `top_k 40` release took latency from ~3 s to ~27 s on a laptop GPU.
- **Laptop limits:** 8B with a 16k context uses ~8.6 GB on top of Docker's VM, so on a 16 GB Mac some calls take 10–20 s. Pick a smaller model (`REAL_LLM_MODEL=qwen2.5:3b`) if needed.

---

## Kubernetes

Requires [`kind`](https://kind.sigs.k8s.io/) and Docker.

```bash
make kind-up
make kind-deploy          # builds the image, loads it into kind, applies k8s/
make kind-forward         # Grafana :3000, agent :8080, tool :8081
make load                 # in another terminal
make kind-fault-cost      # the realistic way: change the ConfigMap and roll out
make kind-reset
make kind-down
```

The manifests in `k8s/` show the platform patterns for running agents:
- **Isolated tools:** the tool runs in its own pod with a `NetworkPolicy` (ingress only from the agent; egress only to DNS and the Collector). If a prompt injection misuses a tool, the network still says no.
- **Safe probes:** readiness never depends on the LLM provider, so a provider blip can't pull every pod out of service.
- **One image everywhere:** prompt version, top_k and index version come from a ConfigMap, so a prompt change is a rollout.
- **Collector:** runs with `k8s_attributes` and RBAC.
- **Scaling:** `k8s/optional/keda-scaledobject.yaml` scales on `agent_inflight_runs` instead of CPU (agents mostly wait on the model). Requires KEDA.

---

## Notes from building it

- **Semconv drift is real.** `@opentelemetry/instrumentation-openai` 0.23 implements semconv 1.36 and emits `gen_ai.system`, not `gen_ai.provider.name` (1.37+). The Collector normalises it in one place. Pin versions and read the changelog: the GenAI conventions are still in *Development*.
- **Collector component names changed.** Recent Collector versions use `span_metrics`, `k8s_attributes`, `otlp_grpc` and `otlp_http`; the old names are deprecated aliases.
- **The OpenAI instrumentation is bundled** in `@opentelemetry/auto-instrumentations-node`, so don't add it twice. `LLM_SPANS=manual` turns it off and uses the hand-written span.
- **CommonJS on purpose.** Auto-instrumentation patches modules at `require` time, so services start with `node --require ./dist/telemetry.js`.
- **Span metrics before sampling.** Metrics come from 100% of spans. The test run kept ~37% of traces.
- **Tail-sampling gotcha:** `numeric_attribute` treats a bound of `0` as "not set":
  - `min_value: 0, max_value: 0` crashed the Collector;
  - `max_value: 0` alone silently kept 100% of traces;
  - "exactly zero results" is now an `ottl_condition`.

  It was found through the Collector's own metrics (`otelcol_processor_tail_sampling_count_traces_sampled` on `:8888`). **Monitor the monitor.**
- **Exemplars vs sampling:** exemplars come from 100% of spans, so in normal traffic about 3 in 4 dots point at sampled-away traces. Incident runs are always kept, so click the dots on the spike.
- **Cost per run, not per hour:** cost per hour scales with traffic; cost per run matches an SLO like "95% of runs cost less than X".

---

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `LLM_BASE_URL` | `http://localhost:8082/v1` | OpenAI-compatible endpoint |
| `LLM_MODEL` | `qwen2.5:3b` | Model name |
| `REAL_LLM_BASE_URL` / `REAL_LLM_MODEL` / `REAL_LLM_API_KEY` | Ollama on the host / `llama3.1:latest` / `ollama` | Used when the UI switch is on **Real** |
| `LLM_SPANS` | `auto` | `auto` (official instrumentation) or `manual` (hand-written span in `src/agent/llm.ts`) |
| `VECTOR_STORE` | `memory` | `memory` or `qdrant` |
| `PROMPT_VERSION` / `RETRIEVAL_TOP_K` / `INDEX_VERSION` | `v11` / `5` / `v6` | Defaults; changed live via `/admin/config` |
| `MAX_STEPS` | `10` | Hard cap on LLM calls per run |
| `OTEL_*` | standard | Exporter endpoint, protocol, service name, resource attributes |

## Security note

The `/admin/*` endpoints (incident toggles, LLM switch, traffic) are unauthenticated on purpose, for local use. Compose binds every port to `127.0.0.1`. **Never expose them outside a local environment.**

## Project layout

```
src/agent/          the support agent: loop, retrieval, tools, prompts, UI server, live stats
src/order-tool/     the order lookup service (the tool)
src/mock-llm/       an offline, deterministic, OpenAI-compatible model server
src/scripts/        local runner, load generator, fault injection, evals
src/telemetry.ts    OpenTelemetry SDK setup (loaded with --require)
ui/                 the agent UI (vanilla JS, no build step, works offline)
collector/          OpenTelemetry Collector config
grafana/dashboards/ the AgentOps 4 + 2 dashboard
k8s/                Kubernetes manifests (kind, NetworkPolicy, probes, optional KEDA)
evals/              regression cases taken from incidents
docs/               screenshots and diagrams
```

## License

[MIT](LICENSE)
