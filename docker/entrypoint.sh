#!/usr/bin/env bash
# ─── Atelier — container startup ─────────────────────────────────────────────
# 1. Checks the NVIDIA GPU (refuses to start without one, unless ATELIER_REQUIRE_GPU=false)
# 2. Starts Ollama and waits for it to answer; checks that it detected CUDA
#    (ATELIER_OLLAMA=external, Mac: Ollama runs on the machine, we wait for it at OLLAMA_URL)
# 3. Starts the interface (Next.js), which preloads the default model on the GPU
# If either process stops, the container stops (Docker restarts it).
set -uo pipefail

C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'; C_DIM=$'\033[2m'; C_0=$'\033[0m'
log()  { printf '%s[atelier]%s %s\n' "$C_DIM" "$C_0" "$*"; }
ok()   { printf '%s[atelier] ✓%s %s\n' "$C_OK" "$C_0" "$*"; }
warn() { printf '%s[atelier] ⚠%s %s\n' "$C_WARN" "$C_0" "$*"; }
die()  { printf '%s[atelier] ✗ %s%s\n' "$C_ERR" "$*" "$C_0"; exit 1; }

DATA_DIR="${ATELIER_DATA_DIR:-/data}"
mkdir -p "$DATA_DIR/logs"
OLLAMA_LOG="$DATA_DIR/logs/ollama.log"
: > "$OLLAMA_LOG"

OLLAMA_PID=""

# ── External Ollama (Mac, #20): it runs on the machine (Metal), not in the container ──
if [ "${ATELIER_OLLAMA:-internal}" = "external" ]; then
  log "External Ollama: ${OLLAMA_URL}"
  for i in $(seq 1 300); do
    curl -fsS "${OLLAMA_URL}/api/version" >/dev/null 2>&1 && break
    [ $((i % 15)) -eq 1 ] && warn "Ollama is not answering on ${OLLAMA_URL}: start the Ollama app on the machine (ollama.com/download)."
    sleep 2
  done
  curl -fsS "${OLLAMA_URL}/api/version" >/dev/null 2>&1 || die "Ollama not found on ${OLLAMA_URL}"
  ok "Ollama $(curl -fsS "${OLLAMA_URL}/api/version" | sed -E 's/.*"version":"([^"]+)".*/\1/') (on the machine)"
else
  # ── 1. GPU ──────────────────────────────────────────────────────────────────
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then
    while IFS= read -r line; do ok "GPU: $line"; done < <(nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader)
  elif [ "${ATELIER_REQUIRE_GPU:-true}" = "true" ]; then
    die "No NVIDIA GPU visible in the container. Atelier refuses to run on the CPU.
       → Windows: Docker Desktop (WSL2) and an up-to-date NVIDIA driver. Linux: nvidia-container-toolkit.
       → Test: docker run --rm --gpus all ubuntu nvidia-smi
       → No graphics card: make setup (or ATELIER_REQUIRE_GPU=false in .env)"
  else
    warn "No GPU: starting on the CPU (ATELIER_REQUIRE_GPU=false). It will be slower."
  fi

  # ── 2. Ollama ───────────────────────────────────────────────────────────────
  # A hard stop during a download can leave empty progress files (blobs/*-partial-N):
  # Ollama then fails with "EOF" when resuming. Without them, it only re-downloads
  # the affected chunks.
  find "${OLLAMA_MODELS:-/root/.ollama/models}/blobs" -name '*-partial-*' -size 0 -delete 2>/dev/null

  log "Starting Ollama…"
  ollama serve > >(tee -a "$OLLAMA_LOG") 2>&1 &
  OLLAMA_PID=$!

  for _ in $(seq 1 60); do
    curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1 && break
    kill -0 "$OLLAMA_PID" 2>/dev/null || die "Ollama stopped while starting (see $OLLAMA_LOG)"
    sleep 0.5
  done
  curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1 || die "Ollama is not answering"
  ok "Ollama $(curl -fsS http://127.0.0.1:11434/api/version | sed -E 's/.*"version":"([^"]+)".*/\1/')"

  # Ollama writes "inference compute … library=cuda" when it has found the GPU.
  sleep 1
  if grep -qiE 'library=cuda|"library":"cuda"|compute=.*cuda' "$OLLAMA_LOG"; then
    ok "Ollama is using CUDA"
  elif grep -qiE 'library=cpu|no compatible gpus|entering low vram mode' "$OLLAMA_LOG"; then
    if [ "${ATELIER_REQUIRE_GPU:-true}" = "true" ]; then
      die "Ollama cannot find the GPU (it would run on the CPU). See $OLLAMA_LOG"
    fi
    warn "Ollama is running on the CPU"
  else
    warn "Could not confirm CUDA in Ollama's log: the interface will check when the model loads"
  fi
fi

# ── 3. Interface ──────────────────────────────────────────────────────────────
log "Starting the interface on port ${PORT:-3000}…"
node /app/server.js &
APP_PID=$!

shutdown() {
  log "Stopping…"
  kill -TERM "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"} 2>/dev/null
  wait "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"} 2>/dev/null
  exit 0
}
trap shutdown SIGTERM SIGINT

# Preloads the default model (the interface does it too, this just wakes up the API)
( sleep 3; curl -fsS -X POST http://127.0.0.1:3000/api/models/warmup >/dev/null 2>&1 || true ) &

wait -n "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"}
CODE=$?
warn "A process stopped (code $CODE): stopping the container"
kill -TERM "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"} 2>/dev/null
exit "$CODE"
