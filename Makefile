# ─── Atelier — Makefile ───────────────────────────────────────────────────────
# À lancer depuis WSL (Ubuntu) avec Docker Desktop (intégration WSL + GPU activés).
# Première fois :  make install
# Usage :          make <cible> [MODEL=nom] [FILE=chemin]

SHELL      := /bin/bash
COMPOSE    := docker compose
SVC        := atelier
BACKUP_DIR ?= backups

-include .env
ATELIER_PORT ?= 3333
OLLAMA_PORT  ?= 11434
# Pack recommandé pour une RTX 4070 Super (tout tient en VRAM)
PACK ?= qwen3.5:9b qwen3.5:4b gemma4:12b-it-qat embeddinggemma

OK   := \033[32m✓\033[0m
WARN := \033[33m⚠\033[0m
ERR  := \033[31m✗\033[0m

.DEFAULT_GOAL := help
.PHONY: help install init check-docker check-gpu build rebuild up down restart logs ps status \
	pack pull rm-model models gpu warmup open shell db backup restore reindex update nuke

help: ## Affiche cette aide
	@printf "\n\033[1;33m  ATELIER\033[0m — assistant IA 100 %% local, un seul container\n\n"
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'
	@printf "\n  Interface : \033[1mhttp://localhost:$(ATELIER_PORT)\033[0m   ·   API Ollama : http://localhost:$(OLLAMA_PORT)\n\n"

# ── Installation ──────────────────────────────────────────────────────────────

install: init check-docker check-gpu build up pack ## Tout installer : config, image, démarrage, modèles recommandés
	@printf "$(OK) Atelier prêt → http://localhost:$(ATELIER_PORT)\n"

init: ## Crée .env depuis .env.example (ne touche pas un .env existant)
	@if [ -f .env ]; then printf "$(OK) .env existe déjà\n"; else cp .env.example .env && printf "$(OK) .env créé\n"; fi

check-docker:
	@docker info >/dev/null 2>&1 || (printf "$(ERR) Docker ne répond pas : lance Docker Desktop (Settings → Resources → WSL integration).\n" && exit 1)
	@printf "$(OK) Docker OK\n"

check-gpu: ## Vérifie que Docker voit le GPU NVIDIA
	@docker run --rm --gpus all ubuntu:24.04 nvidia-smi -L >/dev/null 2>&1 \
	  && printf "$(OK) GPU visible par Docker : $$(docker run --rm --gpus all ubuntu:24.04 nvidia-smi --query-gpu=name --format=csv,noheader)\n" \
	  || (printf "$(ERR) Docker ne voit pas le GPU. Pilote NVIDIA Windows à jour + Docker Desktop backend WSL2.\n" && exit 1)

# ── Cycle de vie ──────────────────────────────────────────────────────────────

build: ## Construit l'image
	@$(COMPOSE) build

rebuild: ## Reconstruit sans cache et relance
	@$(COMPOSE) build --no-cache && $(COMPOSE) up -d

up: ## Démarre le container
	@$(COMPOSE) up -d
	@printf "$(OK) Démarré → http://localhost:$(ATELIER_PORT)  (make logs pour suivre)\n"

down: ## Arrête le container (données et modèles gardés)
	@$(COMPOSE) down

restart: ## Redémarre (après modif de .env ou de config/system.md)
	@$(COMPOSE) up -d --force-recreate

logs: ## Logs en direct (Ctrl+C pour quitter)
	@$(COMPOSE) logs -f --tail=150

ps: ## État du container
	@$(COMPOSE) ps

status: ## État détaillé : GPU, modèles en mémoire, part en VRAM
	@curl -fsS http://localhost:$(ATELIER_PORT)/api/health 2>/dev/null | python3 -c 'import sys,json; d=json.load(sys.stdin); g=d.get("gpu") or {}; \
print("  GPU      :", g.get("name","aucun"), f"· {g.get(\"vramUsedMb\",0)/1024:.1f}/{g.get(\"vramTotalMb\",0)/1024:.1f} Go" if g else ""); \
print("  Ollama   :", "OK" if d["ollama"] else "KO"); print("  Base     :", "OK" if d["db"] else "KO"); \
[print(f"  Chargé   : {m[\"name\"]} · {m[\"gpuPercent\"]} % en VRAM") for m in d.get("loaded",[])]; \
print("  Web      :", d.get("web"))' || printf "$(ERR) L'interface ne répond pas (make logs)\n"

# ── Modèles ───────────────────────────────────────────────────────────────────

pack: ## Télécharge le pack recommandé (PACK=… pour changer la liste)
	@for m in $(PACK); do printf "\033[36m→ $$m\033[0m\n"; $(COMPOSE) exec -T $(SVC) ollama pull $$m || exit 1; done
	@$(MAKE) --no-print-directory warmup
	@printf "$(OK) Modèles prêts\n"

pull: ## Télécharge un modèle : make pull MODEL=qwen3.6:35b-a3b-coding
	@[ -n "$(MODEL)" ] || (printf "$(ERR) Précise MODEL=…\n" && exit 1)
	@$(COMPOSE) exec $(SVC) ollama pull $(MODEL)

rm-model: ## Supprime un modèle : make rm-model MODEL=…
	@[ -n "$(MODEL)" ] || (printf "$(ERR) Précise MODEL=…\n" && exit 1)
	@$(COMPOSE) exec $(SVC) ollama rm $(MODEL)

models: ## Modèles installés et en mémoire (avec part GPU/CPU)
	@printf "\033[1mInstallés\033[0m\n"; $(COMPOSE) exec -T $(SVC) ollama list
	@printf "\n\033[1mEn mémoire\033[0m (colonne PROCESSOR : doit dire 100%% GPU)\n"; $(COMPOSE) exec -T $(SVC) ollama ps

gpu: ## nvidia-smi dans le container
	@$(COMPOSE) exec $(SVC) nvidia-smi

warmup: ## Précharge le modèle par défaut sur le GPU
	@curl -fsS -X POST http://localhost:$(ATELIER_PORT)/api/models/warmup -H 'content-type: application/json' -d '{"wait":true}' | python3 -c 'import sys,json; d=json.load(sys.stdin); print(f"  {d[\"model\"]} : {d[\"state\"]}", f"· {d.get(\"gpuPercent\")} % en VRAM" if d.get("gpuPercent") is not None else "")'

# ── Outils ────────────────────────────────────────────────────────────────────

open: ## Ouvre l'interface dans le navigateur Windows
	@cmd.exe /c start http://localhost:$(ATELIER_PORT) 2>/dev/null || xdg-open http://localhost:$(ATELIER_PORT)

shell: ## Shell dans le container
	@$(COMPOSE) exec $(SVC) bash

db: ## Console SQLite (conversations, mémoire, projets)
	@$(COMPOSE) exec $(SVC) node -e "const D=require('/app/node_modules/better-sqlite3');const d=new D('/data/atelier.db',{readonly:true});const rl=require('readline').createInterface({input:process.stdin,output:process.stdout,prompt:'sqlite> '});rl.prompt();rl.on('line',l=>{try{const s=d.prepare(l);console.table(s.reader?s.all():s.run())}catch(e){console.error(e.message)}rl.prompt()})"

reindex: ## Recalcule les embeddings (après un changement d'EMBED_MODEL)
	@curl -fsS -X POST "http://localhost:$(ATELIER_PORT)/api/maintenance/reindex?all=1"; echo

# ── Données ───────────────────────────────────────────────────────────────────

backup: ## Sauvegarde la base → backups/atelier_AAAAMMJJ_HHMMSS.db
	@mkdir -p $(BACKUP_DIR)
	@F="atelier_$$(date +%Y%m%d_%H%M%S).db"; \
	 $(COMPOSE) exec -T $(SVC) node -e "require('/app/node_modules/better-sqlite3')('/data/atelier.db').backup('/data/$$F').then(()=>console.log('ok'))" >/dev/null \
	 && docker cp atelier:/data/$$F $(BACKUP_DIR)/$$F && $(COMPOSE) exec -T $(SVC) rm -f /data/$$F \
	 && printf "$(OK) Sauvegarde : $(BACKUP_DIR)/$$F\n" || (printf "$(ERR) Sauvegarde échouée\n" && exit 1)

restore: ## Restaure : make restore FILE=backups/atelier_xxx.db (remplace tout)
	@[ -f "$(FILE)" ] || (printf "$(ERR) Fichier introuvable : FILE=$(FILE)\n" && exit 1)
	@printf "$(WARN) Remplace TOUTES les conversations, la mémoire et les projets. Entrée pour confirmer, Ctrl+C pour annuler : "; read _
	@$(COMPOSE) stop
	@docker run --rm -v atelier_atelier_data:/data -v "$$(pwd)/$(dir $(FILE))":/in alpine sh -c "rm -f /data/atelier.db-wal /data/atelier.db-shm && cp /in/$(notdir $(FILE)) /data/atelier.db"
	@$(COMPOSE) up -d
	@printf "$(OK) Restauré\n"

update: ## Met à jour : git pull + rebuild (nouvelle version d'Ollama comprise)
	@git pull --ff-only
	@$(COMPOSE) build --pull
	@$(COMPOSE) up -d
	@printf "$(OK) À jour\n"

nuke: ## ⚠ Supprime TOUT : container, base ET modèles téléchargés
	@printf "$(ERR) Supprime la base et les modèles (des dizaines de Go à retélécharger). Tape 'oui' : "; read r; [ "$$r" = "oui" ] || (echo "Annulé" && exit 1)
	@$(COMPOSE) down -v
	@printf "$(OK) Tout est supprimé\n"
