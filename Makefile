# ─── Atelier — Makefile ───────────────────────────────────────────────────────
# Windows (Git Bash, make : `winget install ezwinports.make`), WSL, Linux ou macOS, avec Docker.
# Première fois :  make setup   (Docker déjà installé ; les modèles se téléchargent ensuite dans l'interface)
# Usage :          make <cible> [MODEL=nom] [FILE=chemin] [PACK="m1 m2"]
#
# Les recettes ne font qu'appeler scripts/atelier.sh : voir l'en-tête de ce script.
# Le texte après « ## » sert à `make help`.

SHELL := /bin/bash
RUN   := @bash scripts/atelier.sh
export BACKUP_DIR ?= backups

.DEFAULT_GOAL := help
.PHONY: help setup install init check-docker check-gpu build rebuild up down restart logs ps status \
	pack pull rm-model models gpu warmup open shell db usage usage-export backup restore password-reset reindex clean update nuke

help: ## Affiche cette aide
	$(RUN) help

# ── Installation ──────────────────────────────────────────────────────────────

setup: ## Installe tout sur cette machine : détecte le système et le matériel, configure, construit, démarre
	$(RUN) setup

install: ## Comme make setup
	$(RUN) install

init: ## Crée .env depuis .env.example (ne touche pas un .env existant)
	$(RUN) init

check-docker: ## Vérifie que Docker répond
	$(RUN) check-docker

check-gpu: ## Vérifie que Docker voit le GPU NVIDIA
	$(RUN) check-gpu

# ── Cycle de vie ──────────────────────────────────────────────────────────────

build: ## Construit l'image
	$(RUN) build

rebuild: ## Reconstruit sans cache et relance
	$(RUN) rebuild

up: ## Démarre le container
	$(RUN) up

down: ## Arrête le container (données et modèles gardés)
	$(RUN) down

restart: ## Redémarre (après modif de .env ou de config/system.md)
	$(RUN) restart

logs: ## Logs en direct (Ctrl+C pour quitter)
	$(RUN) logs

ps: ## État du container
	$(RUN) ps

status: ## État détaillé : GPU, modèles en mémoire, part en VRAM
	$(RUN) status

# ── Modèles ───────────────────────────────────────────────────────────────────

pack: ## Télécharge le pack recommandé (PACK="m1 m2" pour changer la liste)
	$(RUN) pack $(PACK)

pull: ## Télécharge un modèle : make pull MODEL=qwen3.6:35b-a3b-coding
	$(RUN) pull "$(MODEL)"

rm-model: ## Supprime un modèle : make rm-model MODEL=…
	$(RUN) rm-model "$(MODEL)"

models: ## Modèles installés et en mémoire (avec part GPU/CPU)
	$(RUN) models

gpu: ## nvidia-smi dans le container
	$(RUN) gpu

warmup: ## Précharge le modèle par défaut sur le GPU
	$(RUN) warmup

# ── Outils ────────────────────────────────────────────────────────────────────

open: ## Ouvre l'interface dans le navigateur
	$(RUN) open

shell: ## Shell dans le container
	$(RUN) shell

db: ## Console SQLite (conversations, mémoire, projets)
	$(RUN) db

reindex: ## Recalcule les embeddings (après un changement d'EMBED_MODEL)
	$(RUN) reindex

usage: ## Résumé de l'utilisation : modes, vitesses, alertes, RAM (DAYS=30)
	$(RUN) usage $(DAYS)

usage-export: ## Exporte tout le journal d'utilisation → logs/usage_….json
	$(RUN) usage-export

# ── Données ───────────────────────────────────────────────────────────────────

backup: ## Sauvegarde la base → backups/atelier_AAAAMMJJ_HHMMSS.db
	$(RUN) backup

restore: ## Restaure : make restore FILE=backups/atelier_xxx.db (remplace tout)
	$(RUN) restore "$(FILE)"

password-reset: ## Mot de passe oublié : le retire (à remettre dans Réglages → Général)
	$(RUN) password_reset

clean: ## Supprime images orphelines et vieux cache de build (jamais les volumes)
	$(RUN) clean

update: ## Met à jour : git pull + rebuild (nouvelle version d'Ollama comprise)
	$(RUN) update

nuke: ## ⚠ Supprime TOUT : container, base ET modèles téléchargés
	$(RUN) nuke
