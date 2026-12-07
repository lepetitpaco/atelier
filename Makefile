# ─── Atelier — Makefile ───────────────────────────────────────────────────────
# Windows (Git Bash, make: `winget install ezwinports.make`), WSL, Linux or macOS, with Docker.
# First time:  make setup   (Docker already installed; models are then downloaded in the interface)
# Usage:       make <target> [MODEL=name] [FILE=path] [PACK="m1 m2"]
#
# Recipes only call scripts/atelier.sh: see the header of that script.
# `make help` shows the "##@" titles and the text after "##".

SHELL := /bin/bash
RUN   := @bash scripts/atelier.sh
export BACKUP_DIR ?= backups

.DEFAULT_GOAL := help
.PHONY: help setup install up down restart open update network-open network-close \
	status logs ps models gpu usage usage-export \
	pack pull rm-model warmup \
	backup restore password-reset reindex db \
	init check-docker check-gpu build rebuild shell clean

help: ## Shows this help
	$(RUN) help

##@ Start

setup: ## First install: detects the machine, configures, builds, starts
	$(RUN) setup

up: ## Starts Atelier
	$(RUN) up

down: ## Stops Atelier (conversations and models are kept)
	$(RUN) down

restart: ## Restarts (after changing .env or config/system.md)
	$(RUN) restart

open: ## Opens the interface in the browser
	$(RUN) open

update: ## Updates: gets the latest version and rebuilds
	$(RUN) update

network-open: ## Opens Atelier to your local network (phone) and restarts
	$(RUN) network_open

network-close: ## Back to this machine only, and restarts
	$(RUN) network_close

##@ See what's going on

status: ## Status: graphics card, loaded models, share in graphics memory
	$(RUN) status

logs: ## Live log (Ctrl+C to quit)
	$(RUN) logs

ps: ## Is the container running?
	$(RUN) ps

models: ## Installed and loaded models
	$(RUN) models

gpu: ## nvidia-smi in the container
	$(RUN) gpu

usage: ## Usage summary: modes, speeds, alerts (DAYS=30)
	$(RUN) usage $(DAYS)

usage-export: ## Exports the usage log → logs/usage_….json
	$(RUN) usage-export

##@ Models (easier in Settings → Models)

pack: ## Downloads the models recommended for this machine
	$(RUN) pack $(PACK)

pull: ## Downloads a model: make pull MODEL=qwen3.5:9b
	$(RUN) pull "$(MODEL)"

rm-model: ## Deletes a model: make rm-model MODEL=…
	$(RUN) rm-model "$(MODEL)"

warmup: ## Preloads the everyday model
	$(RUN) warmup

##@ Data

backup: ## Backs up the database → backups/atelier_YYYYMMDD_HHMMSS.db
	$(RUN) backup

restore: ## Restores a backup: make restore FILE=backups/atelier_xxx.db (replaces everything)
	$(RUN) restore "$(FILE)"

password-reset: ## Forgot the password: removes it (set a new one in Settings → General)
	$(RUN) password_reset

reindex: ## Rebuilds the index (after changing EMBED_MODEL)
	$(RUN) reindex

db: ## SQLite console
	$(RUN) db

##@ Advanced

install: ## Same as make setup
	$(RUN) install

init: ## Creates .env from .env.example (leaves an existing .env alone)
	$(RUN) init

check-docker: ## Checks that Docker answers
	$(RUN) check-docker

check-gpu: ## Checks that Docker sees the NVIDIA card
	$(RUN) check-gpu

build: ## Builds the image
	$(RUN) build

rebuild: ## Rebuilds without cache and restarts
	$(RUN) rebuild

shell: ## Shell in the container
	$(RUN) shell

clean: ## Frees the space of old images (never conversations or models)
	$(RUN) clean
