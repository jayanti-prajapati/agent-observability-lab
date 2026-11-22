# Agent Observability Lab

> **Build agents you can see.** Break an AI agent on purpose, then find out why with OpenTelemetry, Prometheus, Tempo and Grafana.

Companion repo for **"Beyond RAG: Operating Production-Grade AI Agents with Kubernetes, OpenTelemetry and Grafana"** (X-Ops Conference Dubai 2026).

A TypeScript support agent with retrieval and a tool. It is traced end to end with OpenTelemetry GenAI semantic conventions and shown in Grafana. Three production incidents can be injected and diagnosed live.

**Start here: the agent UI at http://localhost:8080.** Ask questions and watch every retrieval, model call and tool call happen live. You can switch between the offline mock and a real model, and toggle the three incidents with one click.

![Agent UI: the real model (llama3.1) in the stuck-agent incident; the tool says "please try again", the model retries, and then invents an order status](docs/agent-ui.jpg)

![AgentOps dashboard during the incident run: loop latency spike, tool-error bump after the fix, token surge, empty retrieval in red, HTTP error ratio at 0%](docs/dashboard.jpg)

```
 load ──► support-agent ──┬── retrieval ──────► Qdrant (index v6 | v7)
          (invoke_agent)  ├── chat ───────────► LLM (mock-llm | Ollama | any OpenAI-compatible API)
                          └── execute_tool ───► order-tool (separate service, same trace)
              │ OTLP
              ▼
       OTel Collector  (redaction · semconv fix-up · span metrics · tail sampling)
              │
              ▼
   Grafana · Tempo · Prometheus · Loki   (grafana/otel-lgtm)
```

## Quick start (Docker Compose)

```bash
make up          # builds and starts everything; Grafana on http://localhost:3000
make load        # ~2 requests/s of realistic support traffic (needs Node 22+)
```

Open **AgentOps → "AgentOps · 4 + 2 Golden Signals"** in Grafana.

| What | Where |
|---|---|
| **Agent UI** (start here) | http://localhost:8080 |
| Dashboard | http://localhost:3000/d/agentops-golden-signals |
| Traces (Tempo, TraceQL) | http://localhost:3000/explore → data source **Tempo** (Tempo has no UI of its own) |
| Metrics in Grafana | http://localhost:3000/explore → data source **Prometheus** |
| Agent API | http://localhost:8080/ask |

No Docker? Run the three services as local Node processes with `make local`. That mode uses an in-memory vector store, and telemetry goes to `localhost:4318`. Set `OTEL_TRACES_EXPORTER=console` to print spans to the terminal instead.

## The demo UI

| Area | What it does |
|---|---|
| **Ask the agent** | Chat. Every answer shows duration, steps, tokens, cost, a grounded/not-grounded badge, thumbs up/down (feeds `agent.feedback`), and links to its **trace** and **logs** in Grafana |
| **What the agent is doing** | Live architecture diagram (nodes light up per step) and a **run timeline**, which is the trace drawn as it happens: retrieval -> chat -> execute_tool -> chat. Click a row for the details (retrieved documents and scores, the model's decision, the raw tool response) |
| **LLM switch** (top bar) | **Mock**: offline, deterministic, so every incident reproduces exactly. **Real**: `llama3.1` via Ollama on your Mac's GPU (or any OpenAI-compatible API). Switches live, no restart |
| **Incident control room** | One toggle per incident (stuck / the fix / expensive / wrong-but-green), each with a "Find traces" TraceQL link |
| **Live signals** | The 4 + 2 signals over the last 2 minutes, computed in the agent. The dashed "HTTP errors" tile is the classic view that stays green |
| **Background traffic** | 0.5-3 req/s of realistic questions with simulated thumbs up/down, so the Grafana panels fill while you talk |

Runs started from the UI set `app.sampling.force=true`, and the Collector's `keep-forced` tail-sampling rule always keeps them, so "Open trace" never points at a sampled-away trace. It's the "debug header" pattern. Traces show up about 15 s after a run, because the sampler waits 10 s to see the whole trace.

### Real model (optional)

```bash
brew install ollama          # once
ollama pull llama3.1         # once, ~4.9 GB (any tool-calling model works: set REAL_LLM_MODEL)
make real-llm                # Ollama on localhost:11434, Metal GPU, 16k context
```

Then click **Real** in the UI. In Compose, the agent reaches the host's Ollama through `host.docker.internal`. Any OpenAI-compatible endpoint works through `REAL_LLM_BASE_URL`, `REAL_LLM_MODEL` and `REAL_LLM_API_KEY`.

What the real model taught us (tested with `llama3.1` 8B on an M2 Pro):

- **Tool gating matters.** Offered `lookup_order` on every question, the 8B model called it for refund and shipping questions too, then answered wrongly. The agent now offers tools only when the question contains an order number (`toolsFor()` in `src/agent/tools.ts`; the span attribute `app.tools.offered` shows which tools were offered).
- **The same incident produces different failure shapes.** With "please try again" from the tool, three runs gave three outcomes: (1) the model wrote the tool call as text, a **schema error**, now detected as outcome `malformed_tool_call` with metric `agent.llm.malformed_tool_calls`; (2) it looped 7 times and then called a garbled tool name with a **hallucinated order ID**; (3) it retried 3 times and gave up. In another run it **invented an order status**. The mock gives the deterministic version for the stage; the real model shows why you trace.
- **Wrong but green becomes useless but green.** With an empty index, `llama3.1` honestly answers "I don't know" to everything, where the mock answers confidently wrong. Empty retrieval and thumbs-down catch both.
- **Grounding is a proxy.** "A tool was called" isn't grounding: the model invented data after a failed tool call. Now an answer only counts as grounded when the last tool call returned real data, or, for non-tool questions, when documents were retrieved.
- **Expensive also means slow.** The v12 + top_k 40 release took input tokens from ~700 to ~4,900 and latency from ~3 s to ~27 s on a laptop GPU.
- **Laptop limits:** `llama3.1` 8B with a 16k context uses ~8.6 GB on top of Docker's VM, so on a 16 GB Mac some calls take 10-20 s. On stage, use the mock for the guaranteed incidents and the real model for one live "watch it think" moment, or pick a smaller model (`REAL_LLM_MODEL=qwen2.5:3b`).

## The three incidents

| Command | What happens | What you see |
|---|---|---|
| `make fault-loop` | The order tool returns **HTTP 200** with the text "Service temporarily unavailable, please try again." | The obedient model calls the tool again and again: 10 `chat` spans per trace, steps/run p95 goes from ~2 to ~9.5, run p95 from ~1.9s to ~26s. **Errors stay at 0.** |
| `make fix-loop` | The tool now returns a structured `503 {"retryable": false}` | The agent stops after 1 tool call and apologises. Tool error ratio becomes visible instead. |
| `make fault-cost` | "Quality release": prompt `v12` + `top_k=40` | Avg input tokens per LLM call go from ~830 to ~4,800, and cost per run from ~$0.0008 to ~$0.0036 (~4.5×). Split by `app_prompt_version` to find the release. |
| `make fault-index` | Retrieval switches to index `v7`, re-embedded with a **different embedding model** | Empty retrieval goes from 0% to ~80%, and answers are confidently wrong ("90-day refund"). Thumbs-down goes from ~6% to ~30%. **Errors on every span: 0.** |
| `make reset` | Back to normal | |

Ask one question at a time with `make ask Q="Can I get a refund 20 days after delivery?"`. The response includes the `trace_id`, so you can paste it into Tempo.

### Finding them in Grafana

- **Exemplars:** on the latency panel, click a dot to open that exact trace in Tempo.
- **TraceQL** (Explore → Tempo):
  ```
  { span.gen_ai.operation.name = "chat" } | count() > 6                     // looping runs
  { span.gen_ai.operation.name = "execute_tool" && status = error }          // tool failures
  { span.agent.run.total_tokens > 5000 }                                     // expensive runs
  { span.app.retrieval.result_count = 0 }                                    // empty retrieval
  { span.gen_ai.operation.name = "invoke_agent" } >> { span.gen_ai.operation.name = "retrieval" && duration > 500ms }
  ```

## Traces become tests

`evals/cases.json` holds regression cases taken from the incidents above. `make evals` runs them against the agent and exits non-zero on failure:

```bash
make evals                 # all pass
make fault-index && make evals   # refund/shipping cases fail
make reset
```

## What is instrumented

| Span | Source | Key attributes |
|---|---|---|
| `invoke_agent support-agent` | `src/agent/agent.ts` (manual) | `gen_ai.agent.name`, `app.prompt.version`, `app.index.version`, `agent.run.steps`, `agent.run.total_tokens`, `agent.run.cost_usd` |
| `retrieval` | `src/agent/retrieval.ts` (manual, semconv) | `gen_ai.retrieval.top_k`, `app.retrieval.result_count`, `app.index.version` |
| `chat <model>` | `@opentelemetry/instrumentation-openai` (auto) or `src/agent/llm.ts` with `LLM_SPANS=manual` | `gen_ai.request.model`, `gen_ai.usage.input_tokens/output_tokens`, `gen_ai.response.finish_reasons` |
| `execute_tool lookup_order` | `src/agent/tools.ts` (manual, semconv) | `gen_ai.tool.name`, `gen_ai.tool.call.id` |
| `POST /tools/lookup_order`, `SELECT orders` | order-tool (auto + manual) | same trace via W3C `traceparent` |

Metrics: `gen_ai.client.token.usage`, `gen_ai.client.operation.duration`, `gen_ai.retrieval.duration`, `agent.run.steps`, `agent.retrieval.results`, `agent.cost.usd`, `agent.feedback`, `agent.inflight.runs`, plus RED metrics generated from spans by the Collector.

### Notes from building it (good Q&A material)

- **Semconv drift is real.** `@opentelemetry/instrumentation-openai` 0.23 implements semconv 1.36 and emits `gen_ai.system`, not `gen_ai.provider.name` (1.37+). The Collector's `transform/genai_semconv` processor normalises it in one place.
- **Collector component names changed.** Recent Collector versions use `span_metrics`, `k8s_attributes`, `otlp_grpc` and `otlp_http`; the old names (`spanmetrics`, `k8sattributes`, `otlp`, `otlphttp`) are deprecated aliases.
- **The OpenAI instrumentation is bundled** in `@opentelemetry/auto-instrumentations-node`, so don't add it twice. `LLM_SPANS=manual` turns it off and uses the hand-written span.
- **CommonJS on purpose.** Auto-instrumentation patches modules at `require` time, which is why the services start with `node --require ./dist/telemetry.js`.
- **Span metrics before sampling.** The Collector computes metrics from 100% of spans, then tail-samples traces: it keeps errors, slow runs, expensive runs, loops and empty retrievals, plus 25% of everything else. In the test run it kept ~37% of traces.
- **Tail-sampling gotcha:** `numeric_attribute` treats a bound of `0` as "not set". `min_value: 0, max_value: 0` crashed the Collector, and `max_value: 0` silently became "no upper limit", which kept 100% of traces. "Exactly zero results" is written as an `ottl_condition` instead. The Collector's own metrics (`otelcol_processor_tail_sampling_count_traces_sampled{policy=...}` on port 8888) are how this was found: monitor the monitor.
- **Exemplars vs sampling:** exemplars are taken from 100% of spans, so during normal traffic about 3 in 4 exemplar dots point at traces that were sampled away. Incident runs are always kept, so on stage, click the dots on the spike.
- **Cost per run, not per hour:** cost per hour scales with traffic. The headline stat is cost per run, which matches the "95% of runs cost less than X" SLO from the talk.

## Kubernetes (kind)

Requires `kind` and Docker.

```bash
make kind-up
make kind-deploy          # builds the image, loads it into kind, applies k8s/
make kind-forward         # Grafana :3000, agent :8080, tool :8081
make load                 # in another terminal
make kind-fault-cost      # the realistic way: change the ConfigMap and roll out
make kind-reset
```

`k8s/` shows the platform patterns from the talk:
- the tool in its own pod with a `NetworkPolicy` (ingress only from the agent; egress only to DNS and the Collector);
- readiness probes that never depend on the LLM provider;
- a Collector with `k8s_attributes` and RBAC.

`k8s/optional/keda-scaledobject.yaml` scales the agent on `agent_inflight_runs` instead of CPU (requires KEDA).

## Real model (optional)

```bash
make ollama                                   # starts Ollama and pulls qwen2.5:3b
LLM_BASE_URL=http://ollama:11434/v1 docker compose up -d support-agent
```

Any OpenAI-compatible endpoint works through `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY`. The bundled mock LLM is the default because it works offline, is deterministic, and makes all three incidents happen on their own rather than being scripted.

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `LLM_BASE_URL` | `http://localhost:8082/v1` | OpenAI-compatible endpoint |
| `LLM_MODEL` | `qwen2.5:3b` | Model name |
| `LLM_SPANS` | `auto` | `auto` (official instrumentation) or `manual` (slide-14 code) |
| `VECTOR_STORE` | `memory` | `memory` or `qdrant` |
| `PROMPT_VERSION` / `RETRIEVAL_TOP_K` / `INDEX_VERSION` | `v11` / `5` / `v6` | Defaults; changed live via `/admin/config` |
| `MAX_STEPS` | `10` | Hard cap on LLM calls per run |
| `OTEL_*` | standard | Exporter endpoint, protocol, service name, resource attributes |

## Security note

The `/admin/*` endpoints (incident toggles, LLM switch, traffic) are unauthenticated on purpose for the demo. Compose binds every port to `127.0.0.1`. Never expose them outside a local environment.

## License

[MIT](LICENSE)
