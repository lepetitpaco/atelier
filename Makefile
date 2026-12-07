# ─── Atelier — Makefile ───────────────────────────────────────────────────────
# Windows (Git Bash, make : `winget install ezwinports.make`), WSL, Linux ou macOS, avec Docker.
# Première fois :  make setup   (Docker déjà installé ; les modèles se téléchargent ensuite dans l'interface)
# Usage :          make <cible> [MODEL=nom] [FILE=chemin] [PACK="m1 m2"]
#
# Les recettes ne font qu'appeler scripts/atelier.sh : voir l'en-tête de ce script.
# `make help` affiche les titres « ##@ » et le texte après « ## ».

SHELL := /bin/bash
RUN   := @bash scripts/atelier.sh
export BACKUP_DIR ?= backups

.DEFAULT_GOAL := help
.PHONY: help setup install up down restart open update \
	status logs ps models gpu usage usage-export \
	pack pull rm-model warmup \
	backup restore password-reset reindex db \
	init check-docker check-gpu build rebuild shell clean

help: ## Affiche cette aide
	$(RUN) help

##@ Démarrer

setup: ## Première installation : détecte la machine, configure, construit, démarre
	$(RUN) setup

up: ## Démarre Atelier
	$(RUN) up

down: ## Arrête Atelier (conversations et modèles gardés)
	$(RUN) down

restart: ## Redémarre (après une modif de .env ou de config/system.md)
	$(RUN) restart

open: ## Ouvre l'interface dans le navigateur
	$(RUN) open

update: ## Met à jour : récupère la dernière version et reconstruit
	$(RUN) update

##@ Voir ce qui se passe

status: ## État : carte graphique, modèles chargés, part en mémoire graphique
	$(RUN) status

logs: ## Journal en direct (Ctrl+C pour quitter)
	$(RUN) logs

ps: ## Le container tourne-t-il ?
	$(RUN) ps

models: ## Modèles installés et chargés
	$(RUN) models

gpu: ## nvidia-smi dans le container
	$(RUN) gpu

usage: ## Résumé de l'utilisation : modes, vitesses, alertes (DAYS=30)
	$(RUN) usage $(DAYS)

usage-export: ## Exporte le journal d'utilisation → logs/usage_….json
	$(RUN) usage-export

##@ Modèles (plus simple dans Réglages → Modèles)

pack: ## Télécharge les modèles recommandés pour cette machine
	$(RUN) pack $(PACK)

pull: ## Télécharge un modèle : make pull MODEL=qwen3.5:9b
	$(RUN) pull "$(MODEL)"

rm-model: ## Supprime un modèle : make rm-model MODEL=…
	$(RUN) rm-model "$(MODEL)"

warmup: ## Précharge le modèle du quotidien
	$(RUN) warmup

##@ Données

backup: ## Sauvegarde la base → backups/atelier_AAAAMMJJ_HHMMSS.db
	$(RUN) backup

restore: ## Restaure une sauvegarde : make restore FILE=backups/atelier_xxx.db (remplace tout)
	$(RUN) restore "$(FILE)"

password-reset: ## Mot de passe oublié : le retire (à remettre dans Réglages → Général)
	$(RUN) password_reset

reindex: ## Recalcule l'indexation (après un changement d'EMBED_MODEL)
	$(RUN) reindex

db: ## Console SQLite
	$(RUN) db

##@ Avancé

install: ## Comme make setup
	$(RUN) install

init: ## Crée .env depuis .env.example (ne touche pas un .env existant)
	$(RUN) init

check-docker: ## Vérifie que Docker répond
	$(RUN) check-docker

check-gpu: ## Vérifie que Docker voit la carte NVIDIA
	$(RUN) check-gpu

build: ## Construit l'image
	$(RUN) build

rebuild: ## Reconstruit sans cache et relance
	$(RUN) rebuild

shell: ## Terminal dans le container
	$(RUN) shell

clean: ## Libère la place des vieilles images (jamais les conversations ni les modèles)
	$(RUN) clean
