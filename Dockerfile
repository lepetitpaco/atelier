# syntax=docker/dockerfile:1
# ─── Atelier — ONE container: Ollama (GPU) + web interface + SQLite database ─────
# No other service required. The NVIDIA GPU is mandatory (see docker/entrypoint.sh).

FROM node:24-bookworm-slim AS node

# Common base: the official Ollama image (Ubuntu + CUDA libraries) + Node 24.
FROM ollama/ollama:latest AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends libstdc++6 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# ── Build: dependencies (better-sqlite3 compiled against the final image's glibc) + Next.js
FROM base AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
RUN npm run build

# ── Final image
FROM base AS run
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/config ./config
# Native SQLite module: copied explicitly (standalone tracing can miss it)
COPY --from=build /app/node_modules/better-sqlite3 ./node_modules/better-sqlite3
COPY --from=build /app/node_modules/bindings ./node_modules/bindings
COPY --from=build /app/node_modules/file-uri-to-path ./node_modules/file-uri-to-path
COPY docker/entrypoint.sh /usr/local/bin/atelier-entrypoint
RUN chmod +x /usr/local/bin/atelier-entrypoint && mkdir -p /data

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    ATELIER_DATA_DIR=/data \
    OLLAMA_URL=http://127.0.0.1:11434 \
    OLLAMA_HOST=0.0.0.0:11434 \
    OLLAMA_MODELS=/root/.ollama/models \
    OLLAMA_FLASH_ATTENTION=1 \
    OLLAMA_KV_CACHE_TYPE=q8_0 \
    OLLAMA_KEEP_ALIVE=60m \
    OLLAMA_MAX_LOADED_MODELS=2 \
    OLLAMA_NUM_PARALLEL=1 \
    # CUDA kernel compilation cache in the persistent volume: otherwise it's lost each time the
    # container is recreated and the first load of each model takes ~20 s longer (#5)
    CUDA_CACHE_PATH=/root/.ollama/cuda-cache \
    CUDA_CACHE_MAXSIZE=1073741824 \
    NVIDIA_VISIBLE_DEVICES=all \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility \
    TZ=Europe/Paris

VOLUME ["/data", "/root/.ollama"]
EXPOSE 3000 11434

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health?light=1 || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/atelier-entrypoint"]
