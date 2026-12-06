#!/usr/bin/env bash
# ─── Atelier — démarrage du container ────────────────────────────────────────
# 1. Vérifie le GPU NVIDIA (refuse de démarrer sans, sauf ATELIER_REQUIRE_GPU=false)
# 2. Lance Ollama et attend qu'il réponde ; vérifie qu'il a bien détecté CUDA
#    (ATELIER_OLLAMA=external, Mac : Ollama tourne sur la machine, on l'attend à OLLAMA_URL)
# 3. Lance l'interface (Next.js) qui précharge le modèle par défaut sur le GPU
# Si l'un des process s'arrête, le container s'arrête (Docker le relance).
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

# ── Ollama externe (Mac, #20) : il tourne sur la machine (Metal), pas dans le container ──
if [ "${ATELIER_OLLAMA:-internal}" = "external" ]; then
  log "Ollama externe : ${OLLAMA_URL}"
  for i in $(seq 1 300); do
    curl -fsS "${OLLAMA_URL}/api/version" >/dev/null 2>&1 && break
    [ $((i % 15)) -eq 1 ] && warn "Ollama ne répond pas sur ${OLLAMA_URL} : lance l'application Ollama sur la machine (ollama.com/download)."
    sleep 2
  done
  curl -fsS "${OLLAMA_URL}/api/version" >/dev/null 2>&1 || die "Ollama introuvable sur ${OLLAMA_URL}"
  ok "Ollama $(curl -fsS "${OLLAMA_URL}/api/version" | sed -E 's/.*"version":"([^"]+)".*/\1/') (sur la machine)"
else
  # ── 1. GPU ──────────────────────────────────────────────────────────────────
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then
    while IFS= read -r line; do ok "GPU : $line"; done < <(nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader)
  elif [ "${ATELIER_REQUIRE_GPU:-true}" = "true" ]; then
    die "Aucun GPU NVIDIA visible dans le container. Atelier refuse de tourner sur le CPU.
       → Windows : Docker Desktop (WSL2) et pilote NVIDIA à jour. Linux : nvidia-container-toolkit.
       → Test : docker run --rm --gpus all ubuntu nvidia-smi
       → Sans carte graphique : make setup (ou ATELIER_REQUIRE_GPU=false dans .env)"
  else
    warn "Pas de GPU : démarrage sur CPU (ATELIER_REQUIRE_GPU=false). Ce sera plus lent."
  fi

  # ── 2. Ollama ───────────────────────────────────────────────────────────────
  # Un arrêt brutal pendant un téléchargement peut laisser des fichiers d'avancement vides
  # (blobs/*-partial-N) : Ollama échoue alors avec « EOF » à la reprise. Sans eux, il
  # retélécharge seulement les morceaux concernés.
  find "${OLLAMA_MODELS:-/root/.ollama/models}/blobs" -name '*-partial-*' -size 0 -delete 2>/dev/null

  log "Démarrage d'Ollama…"
  ollama serve > >(tee -a "$OLLAMA_LOG") 2>&1 &
  OLLAMA_PID=$!

  for _ in $(seq 1 60); do
    curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1 && break
    kill -0 "$OLLAMA_PID" 2>/dev/null || die "Ollama s'est arrêté au démarrage (voir $OLLAMA_LOG)"
    sleep 0.5
  done
  curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1 || die "Ollama ne répond pas"
  ok "Ollama $(curl -fsS http://127.0.0.1:11434/api/version | sed -E 's/.*"version":"([^"]+)".*/\1/')"

  # Ollama écrit « inference compute … library=cuda » quand il a trouvé le GPU.
  sleep 1
  if grep -qiE 'library=cuda|"library":"cuda"|compute=.*cuda' "$OLLAMA_LOG"; then
    ok "Ollama utilise CUDA"
  elif grep -qiE 'library=cpu|no compatible gpus|entering low vram mode' "$OLLAMA_LOG"; then
    if [ "${ATELIER_REQUIRE_GPU:-true}" = "true" ]; then
      die "Ollama ne trouve pas le GPU (il partirait sur le CPU). Voir $OLLAMA_LOG"
    fi
    warn "Ollama tourne sur le CPU"
  else
    warn "Impossible de confirmer CUDA dans les logs d'Ollama : l'interface vérifiera au chargement du modèle"
  fi
fi

# ── 3. Interface ──────────────────────────────────────────────────────────────
log "Démarrage de l'interface sur le port ${PORT:-3000}…"
node /app/server.js &
APP_PID=$!

shutdown() {
  log "Arrêt…"
  kill -TERM "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"} 2>/dev/null
  wait "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"} 2>/dev/null
  exit 0
}
trap shutdown SIGTERM SIGINT

# Préchargement du modèle par défaut (l'interface le fait aussi, ceci réveille juste l'API)
( sleep 3; curl -fsS -X POST http://127.0.0.1:3000/api/models/warmup >/dev/null 2>&1 || true ) &

wait -n "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"}
CODE=$?
warn "Un process s'est arrêté (code $CODE) : arrêt du container"
kill -TERM "$APP_PID" ${OLLAMA_PID:+"$OLLAMA_PID"} 2>/dev/null
exit "$CODE"
