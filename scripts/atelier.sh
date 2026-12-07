#!/usr/bin/env bash
# ─── Atelier — commandes appelées par le Makefile ─────────────────────────────
# Toute la logique est ici plutôt que dans les recettes make : sous Windows, make
# passe chaque recette à bash par la ligne de commande, ce qui abîme les accents et
# réinterprète les guillemets. Un script lu directement par bash n'a pas ce problème.
# Fonctionne dans Git Bash (Windows), WSL et Linux.
set -uo pipefail
cd "$(dirname "$0")/.."

# Git Bash : ne pas réécrire les chemins /data/… passés à docker.exe
export MSYS_NO_PATHCONV=1

SVC=atelier
BACKUP_DIR=${BACKUP_DIR:-backups}
# Pack de secours si le profil matériel n'est pas joignable (normalement : /api/profile, #18)
DEFAULT_PACK="qwen3.5:9b embeddinggemma"

env_get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r"'; }
ATELIER_PORT=${ATELIER_PORT:-$(env_get ATELIER_PORT)}; ATELIER_PORT=${ATELIER_PORT:-3333}
OLLAMA_PORT=${OLLAMA_PORT:-$(env_get OLLAMA_PORT)};    OLLAMA_PORT=${OLLAMA_PORT:-11434}
URL="http://localhost:$ATELIER_PORT"

ok()   { printf '\033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[33m⚠\033[0m %s\n' "$*"; }
die()  { printf '\033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
title(){ printf '\033[1m%s\033[0m\n' "$*"; }

compose() { docker compose "$@"; }

# Clé secrète du SearXNG du compose : générée une fois dans .env si absente, jamais affichée.
ensure_secret() {
  [ -f .env ] || return 0
  [ -n "$(env_get SEARXNG_SECRET)" ] && return 0
  local key; key=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  if grep -q '^SEARXNG_SECRET=' .env; then
    awk -v k="$key" '/^SEARXNG_SECRET=/{print "SEARXNG_SECRET=" k; next} {print}' .env > .env.tmp && mv .env.tmp .env
  else
    printf '\n# Clé secrète du SearXNG du compose (générée)\nSEARXNG_SECRET=%s\n' "$key" >> .env
  fi
  ok "Clé SearXNG générée dans .env"
}

# Avant chaque démarrage : clé SearXNG et montages à jour
prepare() { ensure_secret && gen_mounts; }

# Override du compose, régénéré à chaque démarrage (Docker fixe les montages à la création du container) :
# montages en lecture seule des chemins liés (ATELIER_MOUNTS, séparés par « ; », Windows ou Linux/macOS),
# retrait de la réservation GPU sans carte NVIDIA, Ollama de la machine sur Mac.
OVERRIDE=docker-compose.override.yml
gen_mounts() {
  local list gpu ext
  list=$(env_get ATELIER_MOUNTS)
  gpu=$(env_get ATELIER_GPU)
  ext=$(env_get ATELIER_OLLAMA)
  # Rien à ajouter au compose de base (NVIDIA, Ollama dans le container, pas de montage)
  if [ -z "$list" ] && { [ -z "$gpu" ] || [ "$gpu" = nvidia ]; } && [ "$ext" != external ]; then rm -f "$OVERRIDE"; return 0; fi
  {
    echo "# Généré par scripts/atelier.sh depuis .env (ATELIER_MOUNTS, ATELIER_GPU, ATELIER_OLLAMA) : ne pas modifier à la main."
    echo "services:"
    echo "  atelier:"
    # Pas de carte NVIDIA (Mac, CPU) : la réservation GPU du compose de base est retirée
    if [ -n "$gpu" ] && [ "$gpu" != nvidia ]; then echo "    deploy: !reset {}"; fi
    # Ollama sur la machine (Mac) : le port 11434 est déjà le sien, on ne publie que l'interface
    if [ "$ext" = external ]; then
      echo "    ports: !override"
      echo "      - \"\${ATELIER_BIND:-127.0.0.1}:\${ATELIER_PORT:-3333}:3000\""
    fi
    [ -z "$list" ] && return 0
    echo "    volumes:"
    local IFS=';' entry letter rest source target
    for entry in $list; do
      entry=$(echo "$entry" | sed 's/^ *//; s/ *$//')
      [ -z "$entry" ] && continue
      entry=${entry//\\//}   # F:\dev\x → F:/dev/x
      case "$entry" in
        [A-Za-z]:*)          # Windows : F:/dev → /host/f/dev
          letter=$(printf '%s' "${entry%%:*}" | tr '[:upper:]' '[:lower:]')
          rest=${entry#*:}; rest=${rest#/}; rest=${rest%/}
          source="$(printf '%s' "${entry%%:*}" | tr '[:lower:]' '[:upper:]'):/${rest}"
          target="/host/${letter}${rest:+/$rest}" ;;
        /*)                  # Linux, macOS : /home/moi → /host/home/moi
          source=${entry%/}; [ -z "$source" ] && { warn "ATELIER_MOUNTS : « / » ignoré (trop large)" >&2; continue; }
          target="/host${source}" ;;
        *) warn "ATELIER_MOUNTS : « $entry » ignoré (chemin complet attendu, ex. F:\\ ou /home/moi)" >&2; continue ;;
      esac
      echo "      - type: bind"
      echo "        source: \"${source}\""
      echo "        target: ${target}"
      echo "        read_only: true"
    done
  } > "$OVERRIDE"
}

# exec dans le container. Avec un vrai terminal : mode interactif (la fenêtre Git Bash
# classique, mintty, n'est pas une console Windows : docker.exe a besoin de winpty).
# Sans terminal (redirection, script) : -T.
cexec() {
  if [ -t 0 ] && [ -t 1 ]; then
    if [ "${MSYSTEM:-}" ] && [ "${TERM_PROGRAM:-}" = mintty ] && command -v winpty >/dev/null; then
      winpty docker compose exec "$SVC" "$@"
    else
      compose exec "$SVC" "$@"
    fi
  else
    compose exec -T "$SVC" "$@"
  fi
}

running() { [ "$(docker inspect -f '{{.State.Running}}' "$SVC" 2>/dev/null)" = true ]; }
need_running() { running || die "Le container ne tourne pas : make up"; }

# Script Node exécuté dans le container (aucune dépendance côté Windows : ni python, ni jq)
cnode() { need_running; compose exec -T "$SVC" node --input-type=module -; }

# ── Commandes ────────────────────────────────────────────────────────────────

cmd_help() {
  printf '\n\033[1;33m  ATELIER\033[0m — assistant IA 100 %% local, un seul container\n\n'
  grep -hE '^[a-zA-Z_-]+:.*?## ' Makefile | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $1, $2}'
  printf '\n  Interface : \033[1m%s\033[0m   ·   API Ollama : http://localhost:%s\n\n' "$URL" "$OLLAMA_PORT"
}

cmd_init() {
  if [ -f .env ]; then ok ".env existe déjà"; else cp .env.example .env && ok ".env créé"; fi
  ensure_secret
}

cmd_check-docker() {
  command -v docker >/dev/null || die "docker introuvable : installe Docker Desktop (puis rouvre le terminal)."
  docker info >/dev/null 2>&1 || die "Docker ne répond pas : lance Docker Desktop."
  ok "Docker OK"
}

cmd_check-gpu() {
  local name
  name=$(docker run --rm --gpus all ubuntu:24.04 nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null) \
    || die "Docker ne voit pas le GPU. Pilote NVIDIA Windows à jour + Docker Desktop backend WSL2."
  ok "GPU visible par Docker : $name"
}

# Après un build : images orphelines supprimées et cache de build plafonné (les couches récentes
# restent pour reconstruire vite). Les volumes (modèles, base, SearXNG) ne sont jamais touchés.
BUILD_CACHE_MAX=${BUILD_CACHE_MAX:-3gb}
cleanup() {
  docker image prune -f >/dev/null 2>&1
  docker builder prune -f --max-used-space "$BUILD_CACHE_MAX" >/dev/null 2>&1
  return 0
}

cmd_clean() {
  local before after
  before=$(docker system df --format '{{.Type}} {{.Size}}' | sed -n 's/^Build Cache //p')
  cleanup
  after=$(docker system df --format '{{.Type}} {{.Size}}' | sed -n 's/^Build Cache //p')
  ok "Images orphelines supprimées · cache de build : $before → $after (plafond $BUILD_CACHE_MAX)"
}

cmd_build()   { prepare; compose build && cleanup; }
cmd_rebuild() { prepare; compose build --no-cache && cleanup && compose up -d; }
cmd_up()      { prepare; compose up -d && ok "Démarré → $URL  (make logs pour suivre)"; }
cmd_down()    { compose down; }
cmd_restart() { prepare; compose up -d --force-recreate; }
cmd_logs()    { compose logs -f --tail=150; }
cmd_ps()      { compose ps; }

# make install = make setup (#21)
cmd_install() { cmd_setup "$@"; }

# Attend que l'interface réponde (premier démarrage : Ollama + Next.js)
wait_ready() {
  printf 'Attente du démarrage'
  for _ in $(seq 1 90); do
    if compose exec -T "$SVC" curl -fsS http://127.0.0.1:3000/api/health?light=1 >/dev/null 2>&1; then echo; return 0; fi
    printf '.'; sleep 2
  done
  echo; die "L'interface ne répond pas (make logs)"
}

cmd_status() {
  running || die "Le container ne tourne pas (make up, puis make logs)"
  { echo "$AUTH_JS"; cat <<'JS'; } | cnode || die "L'interface ne répond pas (make logs)"
const d = await (await fetch("http://127.0.0.1:3000/api/health", { headers: H })).json();
const g = d.gpu;
const go = (mb) => (mb / 1024).toFixed(1);
console.log("  GPU      :", g ? `${g.name} · ${go(g.vramUsedMb)}/${go(g.vramTotalMb)} Go` : "aucun");
console.log("  Ollama   :", d.ollama ? "OK" : "KO");
console.log("  Base     :", d.db ? "OK" : "KO");
for (const m of d.loaded ?? []) console.log(`  Chargé   : ${m.name} · ${m.gpuPercent} % en VRAM`);
for (const m of d.onCpu ?? []) console.log(`  ⚠ Sur CPU : ${m.name ?? m}`);
if (d.warmup?.state === "missing") console.log(`  ⚠ Modèle par défaut absent : ${d.warmup.model} (make pack ou make pull MODEL=${d.warmup.model})`);
console.log("  Web      :", d.web);
JS
}

# Session pour les appels de l'API depuis le container quand un mot de passe est défini (#29) :
# calculée dans le container depuis la base, comme le fait l'appli (lib/auth.ts) ; rien ne passe par le shell.
AUTH_JS='const H=(()=>{try{const g=process.getBuiltinModule;const D=g("node:module").createRequire("/app/")("better-sqlite3");const r=new D("/data/atelier.db",{readonly:true}).prepare("SELECT value FROM settings WHERE key=?").get("authSecret");const s=r&&JSON.parse(r.value);return s?{cookie:"atelier_session="+g("node:crypto").createHmac("sha256",s).update("atelier-session-v1").digest("base64url")}:{}}catch{return{}}})();'

cmd_pack() {
  need_running
  local models=("$@")
  if [ ${#models[@]} -eq 0 ]; then
    # Pack du profil matériel de cette machine (lib/profiles.ts)
    local pack
    pack=$(compose exec -T "$SVC" node -e "$AUTH_JS"'fetch("http://127.0.0.1:3000/api/profile",{headers:H}).then(r=>r.json()).then(d=>console.log(d.profile.tier+"|"+d.profile.pack.join(" "))).catch(()=>{})' 2>/dev/null)
    if [ -n "$pack" ]; then
      ok "Profil ${pack%%|*} : ${pack#*|}"
      read -ra models <<<"${pack#*|}"
    else
      warn "Profil matériel indisponible : pack minimal"
      read -ra models <<<"$DEFAULT_PACK"
    fi
  fi
  for m in "${models[@]}"; do
    printf '\033[36m→ %s\033[0m\n' "$m"
    ollama_run pull "$m" || die "Échec du téléchargement de $m"
  done
  cmd_warmup
  ok "Modèles prêts"
}

cmd_pull() {
  [ -n "${1:-}" ] || die "Précise MODEL=…  (ex. make pull MODEL=qwen3.5:9b)"
  ollama_run pull "$1"
}

cmd_rm-model() {
  [ -n "${1:-}" ] || die "Précise MODEL=…"
  ollama_run rm "$1"
}

cmd_models() {
  title "Installés";  ollama_run list
  echo; printf '\033[1mEn mémoire\033[0m (colonne PROCESSOR : doit dire 100%% GPU)\n'
  ollama_run ps
}

cmd_gpu()   { if external_ollama; then echo "Mac : la mémoire et le GPU se voient dans les réglages d'Atelier."; else need_running; compose exec -T "$SVC" nvidia-smi; fi; }
cmd_shell() { need_running; cexec bash; }

cmd_warmup() {
  { echo "$AUTH_JS"; cat <<'JS'; } | cnode || die "Préchargement impossible (make logs)"
const r = await fetch("http://127.0.0.1:3000/api/models/warmup", {
  method: "POST", headers: { "content-type": "application/json", ...H }, body: JSON.stringify({ wait: true }),
});
const d = await r.json();
console.log(`  ${d.model} : ${d.state}` + (d.gpuPercent != null ? ` · ${d.gpuPercent} % en VRAM` : ""));
JS
}

cmd_open() {
  if command -v explorer.exe >/dev/null; then explorer.exe "$URL" || true    # Git Bash et WSL
  elif command -v xdg-open >/dev/null; then xdg-open "$URL"
  else echo "$URL"; fi
}

cmd_db() {
  need_running
  cexec node -e "const D=require('/app/node_modules/better-sqlite3');const d=new D('/data/atelier.db',{readonly:true});const rl=require('readline').createInterface({input:process.stdin,output:process.stdout,prompt:'sqlite> '});rl.prompt();rl.on('line',l=>{try{const s=d.prepare(l);console.table(s.reader?s.all():s.run())}catch(e){console.error(e.message)}rl.prompt()})"
}

cmd_reindex() { need_running; curl -fsS -X POST "$URL/api/maintenance/reindex?all=1" && echo; }

# Résumé du journal d'utilisation (usage_log + system_log) sur les DAYS derniers jours
cmd_usage() {
  need_running
  compose exec -T -e DAYS="${1:-30}" "$SVC" node --input-type=module - <<'JS' || die "Lecture du journal impossible"
import { createRequire } from "node:module";
const D = createRequire("/app/")("/app/node_modules/better-sqlite3");
const db = new D("/data/atelier.db", { readonly: true });
const days = Number(process.env.DAYS) || 30;
const since = `-${days} days`;
const W = `at >= strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)`;
const med = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
const s = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
const title = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);
const runs = db.prepare(`SELECT * FROM usage_log WHERE ${W} ORDER BY id`).all(since);
console.log(`\x1b[1;33mATELIER\x1b[0m — utilisation sur ${days} jours : ${runs.length} réponses`);
if (!runs.length) process.exit(0);

title("Par mode et modèle");
const groups = new Map();
for (const r of runs) { const k = `${r.mode} · ${r.model}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
console.table([...groups].map(([k, rs]) => ({
  "mode · modèle": k,
  réponses: rs.length,
  "tok/s": med(rs.map((r) => r.tokens_per_second)),
  "1er jeton": s(med(rs.map((r) => r.first_token_ms))),
  durée: s(med(rs.map((r) => r.duration_ms))),
  "% GPU": med(rs.map((r) => r.gpu_percent)),
  interrompues: rs.filter((r) => r.status === "interrupted").length,
  erreurs: rs.filter((r) => r.status === "error").length,
  alertes: rs.filter((r) => r.warnings).length,
})));

const tools = new Map();
for (const r of runs) for (const t of JSON.parse(r.tools ?? "[]")) tools.set(t, (tools.get(t) ?? 0) + 1);
if (tools.size) { title("Outils appelés"); console.table(Object.fromEntries([...tools].sort((a, b) => b[1] - a[1]))); }

const warned = runs.filter((r) => r.warnings).slice(-15);
if (warned.length) {
  title("Dernières alertes");
  for (const r of warned) console.log(`  ${r.at.slice(0, 16).replace("T", " ")}  ${r.model} (${r.mode}) : ${JSON.parse(r.warnings).join(" · ")}`);
}
const errors = runs.filter((r) => r.status === "error").slice(-10);
if (errors.length) {
  title("Dernières erreurs");
  for (const r of errors) console.log(`  ${r.at.slice(0, 16).replace("T", " ")}  ${r.model} (${r.mode}) : ${r.error}`);
}

const sys = db.prepare(`SELECT * FROM system_log WHERE ${W}`).all(since);
if (sys.length) {
  title(`Machine (${sys.length} relevés, RAM vue de WSL)`);
  const min = (k) => Math.min(...sys.map((r) => r[k] ?? Infinity));
  const max = (k) => Math.max(...sys.map((r) => r[k] ?? -Infinity));
  console.log(`  RAM disponible : min ${min("ram_available_mb")} Mo · médiane ${med(sys.map((r) => r.ram_available_mb))} Mo sur ${sys[0].ram_total_mb} Mo`);
  console.log(`  Swap utilisé max : ${max("swap_used_mb")} Mo · VRAM max : ${max("vram_used_mb")} / ${sys[0].vram_total_mb} Mo · GPU max : ${max("gpu_temp")} °C`);
  const sw = sys.filter((r) => r.warnings).length;
  if (sw) console.log(`  ⚠ ${sw} relevés avec alerte (make usage-export pour le détail)`);
}
JS
}

# Export complet du journal en JSON (pour l'analyser à part)
cmd_usage-export() {
  need_running
  mkdir -p logs
  local f; f="logs/usage_$(date +%Y%m%d_%H%M%S).json"
  compose exec -T "$SVC" node --input-type=module - > "$f" <<'JS' || die "Export impossible"
import { createRequire } from "node:module";
const D = createRequire("/app/")("/app/node_modules/better-sqlite3");
const db = new D("/data/atelier.db", { readonly: true });
const all = (t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all();
process.stdout.write(JSON.stringify({ exportedAt: new Date().toISOString(), usage: all("usage_log"), system: all("system_log") }, null, 1));
JS
  ok "Journal exporté : $f"
}

cmd_backup() {
  need_running
  local f; f="atelier_$(date +%Y%m%d_%H%M%S).db"
  mkdir -p "$BACKUP_DIR"
  compose exec -T "$SVC" node -e "require('/app/node_modules/better-sqlite3')('/data/atelier.db').backup('/data/$f').then(()=>{})" >/dev/null \
    && docker cp "$SVC:/data/$f" "$BACKUP_DIR/$f" >/dev/null
  local rc=$?
  compose exec -T "$SVC" rm -f "/data/$f"
  [ $rc -eq 0 ] || die "Sauvegarde échouée"
  ok "Sauvegarde : $BACKUP_DIR/$f"
}

cmd_password_reset() {
  need_running
  # Mot de passe oublié (#29) : retire l'empreinte et le secret de session ; Atelier s'ouvre de nouveau sans rien demander.
  compose exec -T "$SVC" node -e "const d=require('/app/node_modules/better-sqlite3')('/data/atelier.db');d.prepare(\"UPDATE settings SET value='null' WHERE key IN ('authHash','authSecret')\").run()" >/dev/null     || die "Impossible de retirer le mot de passe"
  ok "Mot de passe retiré : remets-en un dans Réglages → Général."
}

cmd_restore() {
  local file=${1:-}
  [ -n "$file" ] && [ -f "$file" ] || die "Fichier introuvable : FILE=$file"
  warn "Remplace TOUTES les conversations, la mémoire et les projets."
  read -rp "  Entrée pour confirmer, Ctrl+C pour annuler : " _
  compose stop
  # Le fichier passe par stdin : pas de montage d'un dossier Windows dans le container
  docker run --rm -i -v atelier_atelier_data:/data alpine \
    sh -c "rm -f /data/atelier.db-wal /data/atelier.db-shm && cat > /data/atelier.db" < "$file" \
    || die "Restauration échouée (le container est arrêté : make up)"
  prepare; compose up -d && ok "Restauré"
}

cmd_update() {
  git pull --ff-only && prepare && compose build --pull && cleanup && compose up -d && ok "À jour"
}

cmd_nuke() {
  printf '\033[31m✗\033[0m Supprime la base et les modèles (des dizaines de Go à retélécharger).\n'
  read -rp "  Tape 'oui' : " r
  [ "$r" = oui ] || { echo "Annulé"; exit 1; }
  compose down -v && ok "Tout est supprimé"
}

# ── Installation sur n'importe quelle machine (#21) ──────────────────────────────
# make setup : détecte le système et le matériel, vérifie les prérequis (sans rien installer :
# Docker doit déjà être là), remplit .env sans écraser, construit et démarre. Les modèles se
# choisissent et se téléchargent ensuite dans l'interface (réglages).

# Système : windows (Git Bash), wsl, linux, macos
detect_os() {
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) echo windows ;;
    Darwin) echo macos ;;
    Linux) if grep -qi microsoft /proc/version 2>/dev/null; then echo wsl; else echo linux; fi ;;
    *) echo linux ;;
  esac
}

# Matériel → HW_GPU (nvidia | apple | none), HW_GPU_NAME, HW_VRAM_MB, HW_RAM_MB
detect_hw() {
  local os=$1 line
  HW_GPU=none HW_GPU_NAME="" HW_VRAM_MB=0 HW_RAM_MB=0
  case "$os" in
    macos)
      HW_RAM_MB=$(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1048576 ))
      if [ "$(uname -m)" = arm64 ]; then
        HW_GPU=apple
        HW_GPU_NAME=$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo "Apple Silicon")
        HW_VRAM_MB=$HW_RAM_MB # mémoire unifiée
      fi
      return 0 ;;
    windows)
      HW_RAM_MB=$(powershell.exe -NoProfile -Command "[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1MB)" 2>/dev/null | tr -d '\r') ;;
    *)
      HW_RAM_MB=$(( $(sed -n 's/^MemTotal: *\([0-9]*\).*/\1/p' /proc/meminfo 2>/dev/null || echo 0) / 1024 )) ;;
  esac
  if command -v nvidia-smi >/dev/null 2>&1; then
    line=$(nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits 2>/dev/null | head -n 1 | tr -d '\r')
    if [ -n "$line" ]; then
      HW_GPU=nvidia
      HW_GPU_NAME=$(echo "${line%,*}" | sed 's/ *$//')
      HW_VRAM_MB=$(echo "${line##*,}" | tr -d ' ')
    fi
  fi
}

# Écrit KEY=valeur dans .env seulement si la clé est absente ou vide (jamais d'écrasement)
env_set() {
  local key=$1 value=$2 cur
  cur=$(env_get "$key")
  if [ -n "$cur" ]; then echo "  $key gardé ($cur)"; return 0; fi
  if grep -q "^$key=" .env; then
    awk -v k="$key" -v v="$value" 'index($0, k "=") == 1 {print k "=" v; next} {print}' .env > .env.tmp && mv .env.tmp .env
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
  echo "  $key=$value"
}

# Dossier personnel, au format de la machine (premier chemin accessible aux dossiers liés)
default_mount() {
  case "$1" in
    windows) printf '%s' "${USERPROFILE:-C:\\Users\\$USERNAME}" ;;
    *) printf '%s' "$HOME" ;;
  esac
}

cmd_setup() {
  printf '\n\033[1;33m  ATELIER\033[0m — installation\n\n'
  local os; os=$(detect_os)
  ok "Système : $os"

  # Docker : déjà installé, on ne l'installe pas
  if ! command -v docker >/dev/null; then
    case "$os" in
      macos | windows) die "Docker n'est pas installé : installe Docker Desktop (https://www.docker.com/products/docker-desktop/), lance-le, puis relance make setup." ;;
      *) die "Docker n'est pas installé : https://docs.docker.com/engine/install/ (puis relance make setup)." ;;
    esac
  fi
  docker info >/dev/null 2>&1 || die "Docker ne répond pas : lance Docker Desktop (ou « sudo systemctl start docker »), puis relance make setup."
  ok "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null)"

  detect_hw "$os"
  case "$HW_GPU" in
    nvidia) ok "Carte graphique : $HW_GPU_NAME ($((HW_VRAM_MB / 1024)) Go)" ;;
    apple) ok "Puce : $HW_GPU_NAME, $((HW_VRAM_MB / 1024)) Go de mémoire unifiée" ;;
    none) warn "Pas de carte graphique NVIDIA : Atelier tournera sur le processeur (plus lent, petits modèles)." ;;
  esac
  [ "${HW_RAM_MB:-0}" -gt 0 ] && ok "Mémoire vive : $((HW_RAM_MB / 1024)) Go"

  # Prérequis propres à chaque machine
  if [ "$HW_GPU" = nvidia ]; then
    if docker run --rm --gpus all ubuntu:24.04 nvidia-smi -L >/dev/null 2>&1; then
      ok "La carte NVIDIA est visible dans Docker"
    else
      case "$os" in
        linux) die "La carte NVIDIA n'est pas visible dans Docker : installe nvidia-container-toolkit (https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), puis « sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker »." ;;
        *) die "La carte NVIDIA n'est pas visible dans Docker : mets à jour le pilote NVIDIA et utilise Docker Desktop avec WSL2." ;;
      esac
    fi
  fi
  if [ "$HW_GPU" = apple ]; then
    # Docker n'a pas accès au GPU d'un Mac : Ollama tourne sur la machine
    if ! command -v ollama >/dev/null && [ ! -d /Applications/Ollama.app ]; then
      die "Sur Mac, Atelier utilise l'application Ollama (elle seule a accès au GPU) : installe-la depuis https://ollama.com/download, ouvre-la, puis relance make setup."
    fi
    curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1 && ok "Ollama tourne sur le Mac" || warn "Ollama n'est pas lancé : ouvre l'application Ollama (Atelier l'attendra)."
  fi

  # .env : complété, jamais écrasé
  cmd_init
  title "Réglages (.env)"
  case "$os" in macos) env_set ATELIER_HOST_OS macos ;; windows) env_set ATELIER_HOST_OS windows ;; *) env_set ATELIER_HOST_OS linux ;; esac
  env_set ATELIER_GPU "$HW_GPU"
  [ -n "$HW_GPU_NAME" ] && env_set ATELIER_HW_GPU_NAME "$HW_GPU_NAME"
  [ "$HW_GPU" != none ] && env_set ATELIER_HW_VRAM_MB "$HW_VRAM_MB"
  if [ "$HW_GPU" = apple ]; then
    env_set ATELIER_HW_RAM_MB "$HW_RAM_MB" # le container ne voit pas la mémoire du Mac
    env_set ATELIER_OLLAMA external
    env_set ATELIER_OLLAMA_URL http://host.docker.internal:11434
  fi
  if [ "$HW_GPU" != nvidia ] && [ "$(env_get ATELIER_REQUIRE_GPU)" = true ]; then
    awk '/^ATELIER_REQUIRE_GPU=/ {print "ATELIER_REQUIRE_GPU=false"; next} {print}' .env > .env.tmp && mv .env.tmp .env
    echo "  ATELIER_REQUIRE_GPU=false (pas de carte NVIDIA)"
  fi
  env_set ATELIER_MOUNTS "$(default_mount "$os")"

  # Windows : WSL limite la RAM de Docker à la moitié par défaut
  if [ "$os" = windows ] && [ "${HW_RAM_MB:-0}" -ge 49152 ]; then
    local docker_gb; docker_gb=$(( $(docker info --format '{{.MemTotal}}' 2>/dev/null || echo 0) / 1073741824 ))
    [ "$docker_gb" -lt 38 ] && warn "Docker n'a accès qu'à $docker_gb Go de RAM : pour les gros modèles, crée %USERPROFILE%\\.wslconfig avec « [wsl2] memory=40GB », puis « wsl --shutdown » (voir README)."
  fi

  title "Construction et démarrage"
  prepare
  compose build && cleanup || die "La construction a échoué (voir ci-dessus)."
  compose up -d || die "Le démarrage a échoué (make logs)."
  wait_ready

  # Profil choisi pour cette machine (les modèles se téléchargent dans l'interface)
  compose exec -T "$SVC" node -e "$AUTH_JS"'fetch("http://127.0.0.1:3000/api/profile",{headers:H}).then(r=>r.json()).then(({profile:p})=>{
    const s=[["Discuter, coder, web",p.daily],["Réfléchir",p.modes.reflechi],["Gros code",p.modes.code_plus],["Recherches longues",p.modes.deep]];
    console.log("\n  Réglage recommandé : "+p.tier);
    for (const [k,v] of s) console.log("   · "+k.padEnd(22)+v);
    for (const n of p.notes) console.log("   ⚠ "+n);
  }).catch(()=>{})' 2>/dev/null
  echo
  ok "Atelier est prêt → $URL"
  echo "  Ouvre-le : il propose de télécharger les modèles adaptés à ta machine (réglages : puce en haut à droite)."
  [ -t 1 ] && cmd_open
  return 0
}

# Ollama : dans le container, ou sur la machine (Mac, ATELIER_OLLAMA=external)
external_ollama() { [ "$(env_get ATELIER_OLLAMA)" = external ]; }
ollama_run() {
  if external_ollama; then
    command -v ollama >/dev/null || die "Commande ollama introuvable sur la machine (application Ollama)."
    ollama "$@"
  else
    need_running
    cexec ollama "$@"
  fi
}

# ── Point d'entrée ───────────────────────────────────────────────────────────
cmd=${1:-help}; shift || true
declare -F "cmd_$cmd" >/dev/null || die "Commande inconnue : $cmd (make help)"
"cmd_$cmd" "$@"
