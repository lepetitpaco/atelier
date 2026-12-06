# Atelier

Assistant IA **100 % local** avec une interface web sur mesure. Il tourne dans **un seul container Docker** sur Windows, avec le GPU NVIDIA.

- **Chat** en streaming, avec rendu markdown, coloration du code et blocs « copier ».
- **Modes de réponse** : Rapide · Polyvalent · Réfléchi · Code · Code+ · Web · Recherche approfondie. Chaque mode a son modèle et ses réglages.
- **Outils** à la disposition du modèle :
  - recherche web (DuckDuckGo, ou ton SearXNG) ;
  - lecture de pages ;
  - recherche dans l'historique ;
  - mémoire.
- **Mémoire long terme** stockée dans la base : faits durables, globaux ou par projet, retrouvés par le sens à chaque message. Elle ne dépend pas du modèle utilisé.
- **Projets** (façon Claude Projects) : instructions personnalisées, fichiers de référence, mémoire propre et conversations regroupées.
- **Contexte et compactage** : une jauge montre la part de la fenêtre utilisée. Au-delà de 75 %, les anciens messages sont résumés en base. Ils restent visibles à l'écran, mais le modèle ne voit plus que le résumé et la suite.
- **Recherche dans tout l'historique**, plein texte et par le sens à la fois.
- **Gestionnaire de modèles** intégré :
  - téléchargement en un clic avec barre de progression ;
  - indicateur « 100 % GPU » ou « GPU + RAM » ;
  - choix du modèle de chaque mode.
- **GPU obligatoire** : le container refuse de démarrer sans GPU NVIDIA et précharge le modèle par défaut en VRAM. L'interface signale si un modèle se retrouve sur le CPU.

## Architecture

```
┌──────────────── container « atelier » ────────────────┐
│  Ollama (CUDA)  ◄──  Next.js 16 (interface + API)     │
│     :11434            :3000                           │
│                        │                              │
│                        └── SQLite /data/atelier.db    │
│                            (conversations, messages,  │
│                             mémoire, projets, fichiers,│
│                             embeddings, réglages)     │
└───────────────────────────────────────────────────────┘
   volumes : atelier_data (/data) · atelier_models (/root/.ollama)
```

Aucun autre service n'est nécessaire, et c'est voulu : Ollama et l'interface sont lancés par `docker/entrypoint.sh`. Si l'un des deux s'arrête, le container s'arrête et Docker le relance.

## Prérequis

- Windows 11 avec un **pilote NVIDIA à jour**.
- **Docker Desktop** avec le backend WSL2.
- `make`, au choix :
  - **Git Bash** (sans distro WSL) : `winget install ezwinports.make`, puis rouvrir Git Bash ;
  - **WSL** : `sudo apt install make`, avec l'intégration WSL de Docker Desktop activée pour ta distribution.

- **Au moins 40 Go de RAM pour WSL**, pour les gros modèles (le défaut est la moitié de la RAM). Dans `C:\Users\<toi>\.wslconfig` :
  ```ini
  [wsl2]
  memory=40GB

  [experimental]
  autoMemoryReclaim=gradual
  ```
  puis `wsl --shutdown` et relancer Docker Desktop. `autoMemoryReclaim` rend à Windows la mémoire que WSL n'utilise plus.

Pour vérifier que Docker voit le GPU : `make check-gpu`.

## Installation

Depuis Git Bash ou WSL, dans le dossier du projet :

```bash
make install
```

Cette commande crée `.env`, construit l'image, démarre le container et télécharge le pack recommandé, un modèle par mode (environ 87 Go). Ouvre ensuite **http://localhost:3333**.

Les modèles se gèrent aussi depuis l'interface : clique sur la puce GPU en haut à droite.

## Modèles choisis pour une RTX 4070 Super (12 Go)

Un modèle qui tient **entièrement en VRAM** (poids + cache de contexte) est le plus rapide. Au-delà, Ollama répartit le modèle entre le GPU et la RAM. Les modèles MoE (seule une petite partie travaille à chaque jeton) restent pourtant rapides : un 26B MoE va presque aussi vite qu'un 12B classique.

Vitesses mesurées sur la machine (contexte 32k, décembre 2026) :

| Mode | Modèle | Taille | Où | Génération |
|---|---|---|---|---|
| Rapide | `qwen3.5:4b` | 3,3 Go | 100 % GPU | ~119 jetons/s |
| Polyvalent | `qwen3.5:9b` | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Code | `qwen3.5:9b`, température 0,2 | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Web | `qwen3.5:9b`, cherche toujours avant de répondre | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Réfléchi | `gemma4:26b-a4b-it-qat` (MoE, 4B actifs) + réflexion | 16 Go | GPU + RAM | ~49 jetons/s |
| Code+ | `qwen3.6:35b-a3b-coding` (MoE, 3B actifs) | 23 Go | GPU + RAM | ~48 jetons/s |
| Recherche approfondie | `qwen4:35b-a3b` (MoE, 3B actifs) + réflexion, jusqu'à 18 étapes d'outils | 37 Go | surtout RAM | ~23 jetons/s |
| Embeddings | `embeddinggemma` (300M) | 0,6 Go | 100 % GPU | — |

Changer de mode charge un autre modèle : de 5 s (petits) à 15–20 s (gros) la première fois. Tous sont gratuits (Apache 2.0 ou licence Gemma).

## Commandes

| Commande | Effet |
|---|---|
| `make install` | Installation complète |
| `make up` / `make down` / `make restart` | Démarrer, arrêter, redémarrer |
| `make logs` | Logs en direct |
| `make status` | GPU, modèles chargés, part en VRAM |
| `make pack` | Télécharge le pack recommandé |
| `make pull MODEL=…` | Télécharge un modèle |
| `make models` | Modèles installés et en mémoire |
| `make gpu` | `nvidia-smi` dans le container |
| `make warmup` | Précharge le modèle par défaut |
| `make backup` / `make restore FILE=…` | Sauvegarde ou restauration de la base |
| `make reindex` | Recalcule les embeddings (après un changement d'`EMBED_MODEL`) |
| `make update` | `git pull` + rebuild |
| `make nuke` | Supprime tout (base et modèles) |

## Configuration (`.env`)

| Variable | Défaut | Rôle |
|---|---|---|
| `ATELIER_PORT` | `3333` | Port de l'interface |
| `OLLAMA_PORT` | `11434` | API Ollama exposée à Windows (VS Code, Continue, OpenCode…) |
| `ATELIER_REQUIRE_GPU` | `true` | Refuse de démarrer sans GPU |
| `WARMUP_MODEL` | *(mode Polyvalent)* | Modèle préchargé au démarrage |
| `EMBED_MODEL` | `embeddinggemma` | Modèle d'embeddings |
| `SEARXNG_URL` | *(vide)* | Ton SearXNG ; vide = DuckDuckGo |
| `CONTEXT_TOKENS` | `32768` | Fenêtre de contexte envoyée au modèle |
| `AUTO_COMPACT_PERCENT` | `75` | Seuil de compactage automatique |
| `OLLAMA_KEEP_ALIVE` | `60m` | Durée pendant laquelle un modèle reste en VRAM |
| `AUTO_MEMORY` | `true` | Extraction automatique des faits durables |

Le prompt système de base est dans `config/system.md`. Il est monté en lecture seule et relu à chaque message : tu peux le modifier puis lancer `make restart`.

## Raccourcis

- `Ctrl K` : rechercher dans l'historique
- `Ctrl Maj O` : nouvelle conversation
- `Ctrl 1…7` : changer de mode
- `Entrée` : envoyer · `Maj Entrée` : nouvelle ligne
- Glisser-déposer ou coller des fichiers texte/code : ils sont joints au message

## Utiliser les modèles depuis ton éditeur

L'API Ollama est exposée sur `http://localhost:11434`, en local uniquement. Dans Continue, Cline ou OpenCode, choisis le fournisseur « Ollama » avec cette URL. Les modèles téléchargés dans Atelier y sont directement disponibles.

## Développement

```bash
npm install
npm test                                    # tests des fonctions pures
node test/fake-ollama.mjs 11555 &           # faux Ollama, sans GPU
OLLAMA_URL=http://127.0.0.1:11555 ATELIER_DATA_DIR=.data npm run dev
```

## Sécurité

- Tout écoute sur `127.0.0.1` seulement.
- `fetch_url` refuse les adresses privées et locales (anti-SSRF, redirections revérifiées).
- Les données ne quittent la machine que pour les recherches web que le modèle décide de faire.
