# Atelier

Assistant IA **100 % local** avec une interface web sur mesure. Il tourne dans **un seul container Docker** sur Windows, avec le GPU NVIDIA.

- **Chat** en streaming, avec rendu markdown, coloration du code et blocs « copier ».
- **Réponses en fond** : changer de conversation, recharger ou fermer la page n'arrête pas une réponse ; en revenant, on la retrouve qui continue. Seul Stop l'arrête.
- **File d'attente** : ce qu'on écrit pendant une réponse attend et part en un seul message à la fin ; Ctrl+Entrée arrête la réponse et repart avec tout.
- **Modes de réponse** : Auto · Rapide · Polyvalent · Réfléchi · Code · Code+ · Web · Recherche approfondie. Chaque mode a son modèle et ses réglages.
- **Mode Auto** (par défaut) : choisit le mode de chaque message (règles simples, sinon le modèle déjà chargé tranche). Il évite de changer de modèle sans raison (3 à 20 s de chargement) et ne redescend pas en gamme au milieu d'une conversation. La Recherche approfondie est seulement proposée. Le choix et sa raison s'affichent sur la réponse.
- **Outils** à la disposition du modèle :
  - recherche web (SearXNG local, DuckDuckGo en repli) ;
  - lecture de pages ;
  - recherche dans l'historique ;
  - mémoire.
- **Mémoire long terme** stockée dans la base : faits durables, globaux ou par projet, retrouvés par le sens à chaque message. Elle ne dépend pas du modèle utilisé.
- **Projets** (façon Claude Projects) : instructions personnalisées, fichiers de référence, mémoire propre et conversations regroupées.
- **Dossiers et fichiers liés** : donne un chemin de ta machine à une conversation ou à un projet. Il est lu sur place, jamais copié ni modifié ; le modèle peut lister, lire et chercher dedans.
- **Mémoire de travail** : chaque conversation a un bloc-notes (objectif, décisions, faits, questions ouvertes) tenu à jour après chaque réponse et envoyé au modèle ; visible depuis la jauge de contexte.
- **Notes de lecture et éclaireur** : quand une réponse lit beaucoup de fichiers, les plus anciens sont remplacés par des notes (6 lectures au plus par étape). Pour une analyse d'ensemble d'un dossier lié, le petit modèle explore et prend des notes d'abord, puis le gros modèle part de ces notes (mesuré : 1 min 36 au lieu de 3 min 22, contexte à 15 % au lieu de 83 %).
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
└───────────────────────┬───────────────────────────────┘
   volumes : atelier_data (/data) · atelier_models (/root/.ollama)
                           │ recherche web (réseau interne)
┌──── container « atelier-searxng » ────┐
│  SearXNG :8080 (aucun port publié)    │  → Google, Bing, Brave, Startpage…
└───────────────────────────────────────┘
```

Ollama et l'interface sont lancés par `docker/entrypoint.sh`. Si l'un des deux s'arrête, le container s'arrête et Docker le relance.

SearXNG est le seul service en plus, et seulement pour la recherche web : seul, DuckDuckGo bloque les recherches automatiques dès la deuxième (mesuré : 1 recherche sur 20 réussie, contre 20 sur 20 via SearXNG). Il n'est joignable que par Atelier. Sa clé secrète est générée dans `.env` par `make init` ou `make up`. Wikipédia et Wikidata y sont désactivés tant que `general.contact_url` n'est pas renseigné dans `docker/searxng/settings.yml` (Wikimedia l'exige).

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

Tout se règle ensuite dans l'interface, page **Réglages** (`/settings`) : ta machine, le modèle de chaque mode, la bibliothèque de modèles et la langue. La puce GPU en haut à droite ouvre un coup d'œil (mémoire graphique, modèles chargés, téléchargements) avec un lien vers cette page.

## Modèles choisis pour une RTX 4070 Super (12 Go, profil automatique)

Un modèle qui tient **entièrement en VRAM** (poids + cache de contexte) est le plus rapide. Au-delà, Ollama répartit le modèle entre le GPU et la RAM. Les modèles MoE (seule une petite partie travaille à chaque jeton) restent pourtant rapides : un 26B MoE va presque aussi vite qu'un 12B classique.

Vitesses mesurées sur la machine (contexte 32k, décembre 2026) :

| Mode | Modèle | Taille | Où | Génération |
|---|---|---|---|---|
| Auto | *(choisit l'un des modes ci-dessous)* | — | — | — |
| Rapide | `qwen3.5:9b` | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Polyvalent | `qwen3.5:9b` | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Code | `qwen3.5:9b`, température 0,2 | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Web | `qwen3.5:9b`, cherche toujours avant de répondre | 6,6 Go | 100 % GPU | ~73 jetons/s |
| Réfléchi | `gemma4:26b-a4b-it-qat` (MoE, 4B actifs) + réflexion | 16 Go | GPU + RAM | ~49 jetons/s |
| Code+ | `qwen3.6:35b-a3b-coding` (MoE, 3B actifs) | 23 Go | GPU + RAM | ~48 jetons/s |
| Recherche approfondie | `qwen4:35b-a3b` (MoE, 3B actifs) + réflexion, jusqu'à 18 étapes d'outils | 37 Go | surtout RAM | ~23 jetons/s |
| Embeddings | `embeddinggemma` (300M) | 0,6 Go | 100 % GPU | — |

Changer de mode charge un autre modèle : de 5 s (petits) à 15–20 s (gros) la première fois. Tous sont gratuits (Apache 2.0 ou licence Gemma).

## Profils matériels : quels modèles pour quelle machine

Au démarrage, Atelier mesure la machine (VRAM avec `nvidia-smi`, RAM vue par Docker ; sur Mac, les valeurs notées par `make setup`) et choisit ses modèles dans une liste fixe, faite à la main (`lib/profiles.ts`) :

- **modèle du quotidien** : le meilleur qui tient **entier** en VRAM avec 32k de contexte et les embeddings. Il sert Rapide, Polyvalent, Code, Web, l'éclaireur et l'aiguillage d'Auto ;
- **gros modèles** (MoE, qui peuvent déborder en RAM) : un pour le raisonnement, un pour le code, un pour la recherche approfondie, seulement si la machine les porte.

| Réglage | Exemples | Quotidien | Réfléchir | Code (gros) | Recherches longues |
|---|---|---|---|---|---|
| NVIDIA 6 Go | RTX 2060, 3050, 4050 portable | Qwen 3.5 4B | Gemma 4 26B* | Qwen 3.6 Coding* | Qwen 4* |
| NVIDIA 8 Go | RTX 3060 Ti, 3070, 4060, 5060 | Qwen 3.5 9B (16k) | Gemma 4 26B* | Qwen 3.6 Coding* | Qwen 4* |
| NVIDIA 12 Go | RTX 3060 12 Go, 3080, 4070 (Super), 5070 | Qwen 3.5 9B | Gemma 4 26B | Qwen 3.6 Coding | Qwen 4* |
| NVIDIA 16 Go | RTX 4060 Ti 16 Go, 4070 Ti Super, 4080, 5070 Ti, 5080 | Gemma 4 12B | gpt-oss 20B | Qwen 3.6 Coding | Qwen 4* |
| NVIDIA 24 Go | RTX 3090, 4090 | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | Qwen 4 |
| NVIDIA 32 Go | RTX 5090 | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | Qwen 4 |
| Mac 8 Go | MacBook Air M1–M3 | Qwen 3.5 4B | — | — | — |
| Mac 16–18 Go | M3/M4/M5, M3 Pro 18 Go | Qwen 3.5 9B | Gemma 4 12B | — | — |
| Mac 24 Go | M3/M4/M5, M4 Pro 24 Go | Qwen 3.5 9B | gpt-oss 20B | Devstral Small 2 | — |
| Mac 32–36 Go | M4/M5 32 Go, M3/M4 Max 36 Go | Qwen 3.5 9B | Gemma 4 26B | Qwen 3.6 Coding | — |
| Mac 48 Go | M4 Pro / M5 Pro 48 Go | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | — |
| Mac 64 Go+ | M3/M4/M5 Max, Mac Studio | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | Qwen 4 |
| Sans GPU < 16 Go | portable | Qwen 3.5 2B | — | — | — |
| Sans GPU 16–48 Go | bureau | Qwen 3.5 4B | Gemma 4 26B | Qwen 3.6 Coding | — |
| Sans GPU 48 Go+ | serveur | Qwen 3.5 4B | Gemma 4 26B | Qwen 3.6 Coding | Qwen 4 |

\* seulement si la RAM suffit (le modèle déborde de la carte graphique vers la RAM ; Qwen 4 demande ~40 Go). Un mode sans gros modèle utilise le modèle du quotidien. Il y a toujours au moins un modèle (repli : Qwen 3.5 0.8B).

Modèles et tailles vérifiés sur le registre Ollama, capacités lues sur [ollama.com/library](https://ollama.com/library) (décembre 2026). Dans Réglages → Ta machine, on peut **choisir un autre réglage** : il est alors calculé pour une machine type de ce palier. Ceux de la même famille de machine sont proposés d'abord ; un réglage d'une autre famille (Mac sur un PC NVIDIA…) affiche un avertissement et un bouton pour revenir au réglage recommandé.

Le profil est visible dans Réglages → Ta machine, avec un bouton pour télécharger tous ses modèles. Dans Réglages → Modèles, chaque modèle porte une étiquette pour ta machine : *tient dans ta carte*, *déborde en RAM, plus lent* (MoE), *déborde, très lent* (dense) ou *trop gros* ; les modèles qui ne sont pas choisis pour ta machine sont repliés sous « Autres modèles ». Un modèle choisi à la main pour un mode reste prioritaire. Les vitesses ne sont mesurées que sur une RTX 4070 Super ; les autres paliers sont estimés.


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
| `make clean` | Supprime les images orphelines et plafonne le cache de build à 3 Go (fait aussi après chaque build ; jamais les volumes) |
| `make update` | `git pull` + rebuild |
| `make nuke` | Supprime tout (base et modèles) |

## Configuration (`.env`)

| Variable | Défaut | Rôle |
|---|---|---|
| `ATELIER_PORT` | `3333` | Port de l'interface |
| `OLLAMA_PORT` | `11434` | API Ollama exposée à Windows (VS Code, Continue, OpenCode…) |
| `ATELIER_REQUIRE_GPU` | `true` | Refuse de démarrer sans GPU |
| `WARMUP_MODEL` | *(modèle du quotidien)* | Modèle préchargé au démarrage. Vide = le modèle du quotidien du profil matériel. Un message pour un autre modèle annule le préchargement |
| `EMBED_MODEL` | `embeddinggemma` | Modèle d'embeddings |
| `SEARXNG_URL` | *(vide)* | Vide = le SearXNG du compose ; sinon l'URL d'un autre SearXNG (format json activé). DuckDuckGo reste le repli |
| `SEARXNG_SECRET` | *(générée)* | Clé du SearXNG du compose, créée par `make init` / `make up` |
| `CONTEXT_TOKENS` | `32768` | Fenêtre de contexte envoyée au modèle |
| `AUTO_COMPACT_PERCENT` | `75` | Seuil de compactage automatique |
| `OLLAMA_KEEP_ALIVE` | `60m` | Durée pendant laquelle un modèle reste en VRAM |
| `AUTO_MEMORY` | `true` | Extraction automatique des faits durables |
| `ATELIER_MOUNTS` | *(vide)* | Disques accessibles aux chemins liés, séparés par `;` (ex. `C:\;F:\`), montés en lecture seule |

Le prompt système de base est dans `config/system.md`. Il est monté en lecture seule et relu à chaque message : tu peux le modifier puis lancer `make restart`.

## Dossiers et fichiers liés

Pour qu'Atelier lise un dossier de code ou de notes sans rien téléverser :

1. Dans `.env`, liste les disques qu'il peut atteindre : `ATELIER_MOUNTS=C:\;F:\`, puis `make up`. Ils sont montés **en lecture seule** sous `/host` (`F:\dev` → `/host/f/dev`). Docker fixe les montages au démarrage du container : monter des disques entiers évite de redémarrer à chaque nouveau chemin.
2. Dans une conversation : bouton 🔗 à côté du trombone, colle un chemin (`F:\dev\monprojet`). Dans un projet : section « Dossiers et fichiers liés » du panneau, valable pour toutes ses conversations.

Le modèle reçoit alors trois outils, `list_files`, `read_file` (numéros de ligne) et `search_files`, ainsi que les passages pertinents pour chaque message. Les dossiers liés sont indexés en fond ; seuls les fichiers modifiés sont relus.

Garde-fous :
- le modèle ne lit **que ce qui est lié**, jamais le reste des disques montés (liens symboliques et `..` vérifiés) ;
- les emplacements sensibles sont **toujours refusés**, même dans un dossier lié : `.ssh`, `.gnupg`, `.aws`, `AppData`, `.git`, `.env` (sauf `.env.example`), clés (`*.pem`, `id_rsa`…), `.npmrc`, `.netrc`… Le modèle a aussi le web : une page piégée pourrait lui demander de lire une clé puis de l'envoyer dans une recherche ;
- ignorés : `node_modules`, `.git`, `dist`, `build`, binaires, fichiers de plus d'1 Mo, et ce que liste le `.gitignore` du dossier lié ;
- pas de disque entier : il faut au moins un dossier (`F:\dev`, pas `F:\`).

Les lecteurs virtuels (Google Drive) apparaissent vides dans Docker.

## Raccourcis

- `Ctrl K` : rechercher dans l'historique
- `Ctrl Maj O` : nouvelle conversation
- `Ctrl 1…8` : changer de mode (`Ctrl 1` = Auto)
- `Entrée` : envoyer · `Maj Entrée` : nouvelle ligne
- Pendant une réponse : `Entrée` met le message en file (il partira à la fin, avec les autres) · `Ctrl Entrée` (ou `Entrée` sur un champ vide) arrête la réponse et repart avec tout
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
- Les disques liés sont montés en lecture seule ; le modèle ne lit que les chemins liés, jamais les fichiers sensibles (voir « Dossiers et fichiers liés »).
