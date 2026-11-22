# Agent Observability Lab. Run `make help`.
AGENT_URL ?= http://localhost:8080
TOOL_URL  ?= http://localhost:8081
APP_IMAGE ?= agent-observability-lab:dev
CLUSTER   ?= agentops
NS        ?= agentops
Q         ?= Where is my order \#1042?

FAULT = AGENT_URL=$(AGENT_URL) TOOL_URL=$(TOOL_URL) node dist/scripts/fault.js
SRC   = $(shell find src -name '*.ts')

.DEFAULT_GOAL := help
.PHONY: help build local up up-observability down logs load load-k6 ask status real-llm \
        fault-loop fix-loop fault-slow fault-cost fault-index reset evals ollama \
        kind-up kind-deploy kind-forward kind-fault-cost kind-fault-index kind-reset kind-down

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

node_modules: package.json package-lock.json
	npm ci --no-audit --no-fund
	@touch node_modules

dist: node_modules $(SRC)
	npm run build
	@touch dist

build: dist ## Install deps and compile TypeScript

# ---------------------------------------------------------------- run
local: dist ## Run agent + tool + mock LLM as local Node processes (no Docker; telemetry -> localhost:4318)
	npm run local

up: ## Start the full stack with Docker Compose (Grafana: http://localhost:3000)
	docker compose up -d --build
	@echo ""
	@echo "  Agent UI:          http://localhost:8080   <- start here"
	@echo "  Grafana dashboard: http://localhost:3000/d/agentops-golden-signals"
	@echo "  Traces & metrics:  http://localhost:3000/explore  (pick the Tempo or Prometheus data source)"
	@echo "  Agent API:         $(AGENT_URL)/ask"
	@echo "  Next:              make load   (then make fault-loop / fault-cost / fault-index)"

up-observability: ## Start only Grafana/LGTM + Collector (pair with `make local`)
	docker compose up -d lgtm otel-collector

down: ## Stop the Compose stack
	docker compose down

logs: ## Follow app logs (Compose)
	docker compose logs -f support-agent order-tool mock-llm

# ---------------------------------------------------------------- traffic
load: dist ## Generate traffic: RPS=2 DURATION_S=600 by default
	AGENT_URL=$(AGENT_URL) npm run load

load-k6: ## Generate traffic with k6 inside Compose
	docker compose --profile load run --rm k6

ask: ## Ask one question: make ask Q="Can I get a refund 20 days after delivery?"
	@curl -s -X POST $(AGENT_URL)/ask -H 'content-type: application/json' -d '{"question":"$(Q)"}' | python3 -m json.tool

# ---------------------------------------------------------------- incidents
status: dist ## Show current fault settings
	@$(FAULT) status

fault-loop: dist ## Incident 1: tool answers HTTP 200 "please try again" -> agent loops
	@$(FAULT) loop

fix-loop: dist ## The fix: tool returns a structured, non-retryable 503 -> agent stops politely
	@$(FAULT) fix-loop

fault-slow: dist ## Extra: tool gets 2.5s slower
	@$(FAULT) slow

fault-cost: dist ## Incident 2: prompt v12 + top_k 40 -> tokens and cost explode
	@$(FAULT) cost

fault-index: dist ## Incident 3: index v7 (different embedding model) -> empty retrieval, wrong answers, 0 errors
	@$(FAULT) index

reset: dist ## Turn all faults off
	@$(FAULT) reset

evals: dist ## Regression evals built from incidents (exits non-zero on failure)
	AGENT_URL=$(AGENT_URL) npm run evals

real-llm: ## Real model on the host: Ollama natively (Metal GPU) for the UI's "Real" switch
	@command -v ollama >/dev/null || { echo "Install Ollama first: brew install ollama"; exit 1; }
	@echo "Ollama on localhost:11434, 16k context. Pull the model once: ollama pull llama3.1"
	OLLAMA_CONTEXT_LENGTH=16384 OLLAMA_KEEP_ALIVE=1h ollama serve

ollama: ## Optional: run Ollama in Docker instead (CPU only on macOS, much slower)
	docker compose --profile ollama up -d ollama
	docker compose exec ollama ollama pull qwen2.5:3b
	@echo "Then: LLM_BASE_URL=http://ollama:11434/v1 docker compose up -d support-agent"

# ---------------------------------------------------------------- kubernetes (kind)
kind-up: ## Create a local kind cluster
	kind create cluster --config k8s/kind/cluster.yaml

kind-deploy: ## Build the image, load it into kind and deploy everything
	docker build -t $(APP_IMAGE) .
	kind load docker-image $(APP_IMAGE) --name $(CLUSTER)
	kubectl apply -f k8s/00-namespace.yaml
	kubectl -n $(NS) create configmap agentops-dashboards --from-file=grafana/dashboards --dry-run=client -o yaml | kubectl apply -f -
	kubectl apply -f k8s/
	kubectl -n $(NS) rollout status deploy/support-agent --timeout=300s

kind-forward: ## Port-forward Grafana :3000, agent :8080, tool :8081 (Ctrl+C to stop)
	@echo "Grafana http://localhost:3000   agent http://localhost:8080   tool http://localhost:8081"
	kubectl -n $(NS) port-forward svc/lgtm 3000:3000 & \
	kubectl -n $(NS) port-forward svc/support-agent 8080:8080 & \
	kubectl -n $(NS) port-forward svc/order-tool 8081:8081 & \
	wait

kind-fault-cost: ## Incident 2 the Kubernetes way: change the ConfigMap and roll out
	kubectl -n $(NS) patch configmap agent-config --type merge -p '{"data":{"prompt_version":"v12","top_k":"40"}}'
	kubectl -n $(NS) rollout restart deploy/support-agent

kind-fault-index: ## Incident 3 the Kubernetes way
	kubectl -n $(NS) patch configmap agent-config --type merge -p '{"data":{"index_version":"v7"}}'
	kubectl -n $(NS) rollout restart deploy/support-agent

kind-reset: ## Restore the agent ConfigMap and roll out
	kubectl -n $(NS) patch configmap agent-config --type merge -p '{"data":{"prompt_version":"v11","top_k":"5","index_version":"v6"}}'
	kubectl -n $(NS) rollout restart deploy/support-agent

kind-down: ## Delete the kind cluster
	kind delete cluster --name $(CLUSTER)
