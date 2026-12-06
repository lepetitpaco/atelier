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

# Montages en lecture seule pour les chemins liés (ATELIER_MOUNTS dans .env, séparés par « ; »).
# Docker fixe les montages à la création du container : ce fichier est régénéré à chaque démarrage.
OVERRIDE=docker-compose.override.yml
gen_mounts() {
  local list; list=$(env_get ATELIER_MOUNTS)
  if [ -z "$list" ]; then rm -f "$OVERRIDE"; return 0; fi
  {
    echo "# Généré par scripts/atelier.sh depuis ATELIER_MOUNTS (.env) : ne pas modifier à la main."
    echo "services:"
    echo "  atelier:"
    echo "    volumes:"
    local IFS=';' entry
    for entry in $list; do
      entry=$(echo "$entry" | sed 's/^ *//; s/ *$//')
      [ -z "$entry" ] && continue
      entry=${entry//\\//}   # F:\dev\x → F:/dev/x
      local re='^([A-Za-z]):/?(.*)$'
      if [[ ! "$entry" =~ $re ]]; then warn "ATELIER_MOUNTS : « $entry » ignoré (chemin Windows complet attendu, ex. F:/)" >&2; continue; fi
      local letter=${BASH_REMATCH[1],,} rest=${BASH_REMATCH[2]}
      rest=${rest%/}
      echo "      - type: bind"
      echo "        source: \"${BASH_REMATCH[1]^^}:/${rest}\""
      echo "        target: /host/${letter}${rest:+/$rest}"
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

cmd_install() {
  cmd_init && cmd_check-docker && cmd_check-gpu && cmd_build && cmd_up || exit 1
  wait_ready
  cmd_pack "$@" && ok "Atelier prêt → $URL"
}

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
  cnode <<'JS' || die "L'interface ne répond pas (make logs)"
const d = await (await fetch("http://127.0.0.1:3000/api/health")).json();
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

cmd_pack() {
  need_running
  local models=("$@")
  if [ ${#models[@]} -eq 0 ]; then
    # Pack du profil matériel de cette machine (lib/profiles.ts)
    local pack
    pack=$(compose exec -T "$SVC" node -e 'fetch("http://127.0.0.1:3000/api/profile").then(r=>r.json()).then(d=>console.log(d.profile.tier+"|"+d.profile.pack.join(" "))).catch(()=>{})' 2>/dev/null)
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
    compose exec -T "$SVC" ollama pull "$m" || die "Échec du téléchargement de $m"
  done
  cmd_warmup
  ok "Modèles prêts"
}

cmd_pull() {
  [ -n "${1:-}" ] || die "Précise MODEL=…  (ex. make pull MODEL=qwen3.5:9b)"
  need_running; cexec ollama pull "$1"
}

cmd_rm-model() {
  [ -n "${1:-}" ] || die "Précise MODEL=…"
  need_running; cexec ollama rm "$1"
}

cmd_models() {
  need_running
  title "Installés";  compose exec -T "$SVC" ollama list
  echo; printf '\033[1mEn mémoire\033[0m (colonne PROCESSOR : doit dire 100%% GPU)\n'
  compose exec -T "$SVC" ollama ps
}

cmd_gpu()   { need_running; compose exec -T "$SVC" nvidia-smi; }
cmd_shell() { need_running; cexec bash; }

cmd_warmup() {
  cnode <<'JS' || die "Préchargement impossible (make logs)"
const r = await fetch("http://127.0.0.1:3000/api/models/warmup", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wait: true }),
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

# ── Point d'entrée ───────────────────────────────────────────────────────────
cmd=${1:-help}; shift || true
declare -F "cmd_$cmd" >/dev/null || die "Commande inconnue : $cmd (make help)"
"cmd_$cmd" "$@"
