# One image, three services (support-agent, order-tool, mock-llm); the command picks which.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY evals ./evals
COPY ui ./ui
COPY package.json ./
# Versions baked into the image are visible to `docker inspect` and match span attributes
LABEL org.opencontainers.image.title="agent-observability-lab" \
      ai.prompt.version.default="v11" \
      ai.index.version.default="v6"
USER node
EXPOSE 8080 8081 8082
CMD ["node", "--require", "./dist/telemetry.js", "dist/agent/server.js"]
