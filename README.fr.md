# Atelier

Assistant IA **100 % local** avec une interface web sur mesure. Il tourne dans **un seul container Docker**, sur Windows, Linux ou macOS : avec une carte NVIDIA, sur la puce d'un Mac (Apple Silicon), ou même sans carte graphique, avec des modèles plus petits.

*[English](README.md) · Français*

## Installation

**1. Installe les prérequis de ton système** : Docker et `make`, plus quelques éléments selon ta machine (voir [Prérequis](#prérequis) juste en dessous).

**2. Récupère Atelier et lance-le** (Git Bash ou WSL sous Windows, un terminal ailleurs) :

```bash
git clone https://github.com/lepetitpaco/atelier.git
cd atelier
make setup
```

`make setup` détecte ta machine, règle tout, construit et démarre Atelier, puis ouvre **http://localhost:3333**. S'il manque quelque chose, il s'arrête et dit exactement quoi faire ; corrige, puis relance `make setup`.

**3. Télécharge les modèles** : au premier lancement, Atelier montre les modèles adaptés à ta machine. Clique sur **Tout télécharger** (de quelques Go à quelques dizaines de Go) et attends. C'est fini : tout le reste se règle dans l'interface.

Pour un usage normal, tu n'as jamais à modifier `.env`.

### Prérequis

| Système | Ce que tu installes toi-même |
|---|---|
| **Windows** | **Docker Desktop** (backend WSL2) · un **pilote NVIDIA à jour** si tu as une carte NVIDIA · `make` : dans **Git Bash**, `winget install ezwinports.make` puis rouvre Git Bash (ou dans **WSL**, `sudo apt install make`) |
| **Linux** (Ubuntu, Arch, CachyOS…) | **Docker Engine** avec le plugin compose, ton utilisateur dans le groupe `docker` · `make` · avec une carte NVIDIA : le pilote et le **NVIDIA Container Toolkit** (ci-dessous) |
| **macOS** (Apple Silicon, M1 à M5) | **Docker Desktop** · l'**app Ollama** ([ollama.com/download](https://ollama.com/download)), ouverte · `make` (`xcode-select --install`) |
| **Sans carte graphique** | Seulement Docker et `make` : Atelier tourne sur le processeur avec des modèles plus petits (réponses plus lentes). |

`make setup` n'installe rien de tout ça : il vérifie que c'est là.

<details>
<summary><b>Windows : plus de mémoire pour les gros modèles</b></summary>

Par défaut, WSL a la moitié de ta RAM ; `make setup` prévient si c'est trop peu pour les modèles recommandés. Crée `C:\Users\<toi>\.wslconfig` :

```ini
[wsl2]
memory=40GB

[experimental]
autoMemoryReclaim=gradual
```

puis lance `wsl --shutdown` et relance Docker Desktop. `autoMemoryReclaim` rend à Windows la mémoire que WSL n'utilise plus.
</details>

<details>
<summary><b>Linux : que Docker voie la carte NVIDIA</b></summary>

```bash
# Arch / CachyOS
sudo pacman -S nvidia-container-toolkit
# Ubuntu / Debian (après avoir ajouté le dépôt NVIDIA, voir la doc du Container Toolkit)
sudo apt install nvidia-container-toolkit
# puis, partout :
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
```

`make check-gpu` vérifie que Docker voit la carte.
</details>

<details>
<summary><b>macOS : pourquoi l'app Ollama</b></summary>

Docker n'a pas accès à la puce graphique du Mac : les modèles tournent donc dans l'app Ollama, sur le Mac, et Atelier (dans Docker) s'y connecte. `make setup` règle ça tout seul.
</details>

## Depuis ton téléphone

Par défaut, Atelier ne répond que sur la machine elle-même.

1. Lance `make network-open` : il ouvre l'interface au réseau local, redémarre et affiche l'adresse à utiliser (`make network-close` revient à la machine seule).
2. Optionnel : dans **Réglages → Général**, mets un mot de passe ; chaque appareil le demande une fois par an. Sans mot de passe, n'importe qui sur ton Wi-Fi peut ouvrir Atelier.
3. Sur le téléphone (même Wi-Fi) : ouvre l'adresse affichée par `make network-open`, par exemple `http://192.168.x.x:3333`.

Sous Windows, si la page ne s'ouvre pas, autorise le port dans le pare-feu (PowerShell en administrateur) :
`New-NetFirewallRule -DisplayName "Atelier" -Direction Inbound -LocalPort 3333 -Protocol TCP -Action Allow -Profile Private`

Mot de passe oublié : `make password-reset` le retire.

## Ce que fait Atelier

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
- **Pièces jointes** : coller une capture (Ctrl+V), glisser-déposer ou trombone. Images (vues par les modèles qui voient les images, sinon Atelier propose un mode qui les voit), PDF (texte, ou pages en images s'il est scanné), Word, Excel, texte et code. Tout est lu sur ta machine.
- **Gestionnaire de modèles** intégré :
  - téléchargement en un clic avec barre de progression ;
  - indicateur « 100 % GPU » ou « GPU + RAM » ;
  - choix du modèle de chaque mode.
- **Pas de bascule silencieuse sur le CPU** : avec une carte NVIDIA, le container refuse de démarrer s'il ne la voit pas, et précharge le modèle du quotidien en VRAM. L'interface signale si un modèle se retrouve sur le CPU. Sans carte NVIDIA (Mac, processeur seul), c'est `make setup` qui l'autorise, explicitement.
- **Réglages** (`/settings`) : ta machine, le modèle de chaque mode, la bibliothèque de modèles, la langue (français ou anglais) et le mot de passe. La puce GPU en haut à droite ouvre un coup d'œil (mémoire graphique, modèles chargés, téléchargements).

## Commandes

`make help` les affiche par catégorie. Les plus utiles :

| Catégorie | Commande | Effet |
|---|---|---|
| Démarrer | `make setup` | Première installation : détecte la machine, remplit `.env`, construit et démarre |
| | `make up` / `make down` / `make restart` | Démarrer, arrêter, redémarrer (conversations et modèles gardés) |
| | `make open` | Ouvre l'interface |
| | `make update` | Récupère la dernière version et reconstruit |
| | `make network-open` / `make network-close` | Ouvre Atelier au réseau local (téléphone), ou le remet sur la machine seule |
| Voir ce qui se passe | `make status` | Carte graphique, modèles chargés, part en mémoire graphique |
| | `make logs` | Journal en direct |
| | `make models` | Modèles installés et chargés |
| | `make usage` | Résumé de l'utilisation (modes, vitesses, alertes) |
| Modèles | `make pack` / `make pull MODEL=…` / `make rm-model MODEL=…` | Comme Réglages → Modèles, en ligne de commande |
| | `make warmup` | Précharge le modèle du quotidien |
| Données | `make backup` / `make restore FILE=…` | Sauvegarde ou restauration de la base |
| | `make password-reset` | Mot de passe oublié : le retire |
| | `make reindex` | Recalcule l'indexation (après un changement d'`EMBED_MODEL`) |
| Avancé | `make check-gpu`, `make rebuild`, `make shell`, `make db`… | Voir `make help` |
| | `make clean` | Libère la place des vieilles images (fait aussi après chaque build ; jamais les conversations ni les modèles) |

Il n'y a volontairement pas de commande qui efface tout.

## Configuration (`.env`)

| Variable | Défaut | Rôle |
|---|---|---|
| `ATELIER_PORT` | `3333` | Port de l'interface |
| `ATELIER_BIND` | `127.0.0.1` | `0.0.0.0` ouvre l'interface au réseau local (voir « Depuis ton téléphone »). Ollama reste limité à la machine |
| `OLLAMA_PORT` | `11434` | API Ollama exposée à la machine (VS Code, Continue, OpenCode…) |
| `ATELIER_REQUIRE_GPU` | `true` | Refuse de démarrer sans GPU NVIDIA (`make setup` le passe à `false` sur une machine sans carte NVIDIA) |
| `WARMUP_MODEL` | *(modèle du quotidien)* | Modèle préchargé au démarrage. Vide = le modèle du quotidien du profil matériel. Un message pour un autre modèle annule le préchargement |
| `EMBED_MODEL` | `embeddinggemma` | Modèle d'embeddings |
| `SEARXNG_URL` | *(vide)* | Vide = le SearXNG du compose ; sinon l'URL d'un autre SearXNG (format json activé). DuckDuckGo reste le repli |
| `SEARXNG_SECRET` | *(générée)* | Clé du SearXNG du compose, créée par `make init` / `make up` |
| `CONTEXT_TOKENS` | `32768` | Fenêtre de contexte envoyée au modèle |
| `AUTO_COMPACT_PERCENT` | `75` | Seuil de compactage automatique |
| `OLLAMA_KEEP_ALIVE` | `60m` | Durée pendant laquelle un modèle reste en VRAM |
| `AUTO_MEMORY` | `true` | Extraction automatique des faits durables |
| `ATELIER_MOUNTS` | *(vide)* | Disques ou dossiers accessibles aux chemins liés, séparés par `;` (ex. `C:\;D:\`, ou `/home/moi` sous Linux et macOS), montés en lecture seule |
| `ATELIER_HOST_OS` | *(détecté)* | `windows`, `linux` ou `macos` : sert à convertir les chemins liés |
| `ATELIER_GPU` | *(détecté)* | `nvidia`, `apple` ou `none` |
| `ATELIER_HW_GPU_NAME`, `ATELIER_HW_VRAM_MB`, `ATELIER_HW_RAM_MB` | *(détectés)* | Nom de la carte, mémoire graphique et RAM, en Mo. Sur Mac, le container ne voit pas la machine : ce sont ces valeurs qui choisissent les modèles |
| `ATELIER_OLLAMA` | *(vide)* | `external` = utiliser l'Ollama de la machine au lieu de celui du container (Mac) |
| `ATELIER_OLLAMA_URL` | *(vide)* | Adresse de cet Ollama, ex. `http://host.docker.internal:11434` |

Les valeurs *détectées* sont écrites par `make setup`. Si une détection est fausse, corrige-la puis lance `make restart`.

Le prompt système de base est dans `config/system.md`. Il est monté en lecture seule et relu à chaque message : tu peux le modifier puis lancer `make restart`.

## Dossiers et fichiers liés

Pour qu'Atelier lise un dossier de code ou de notes sans rien téléverser :

1. Dans `.env`, liste les disques qu'il peut atteindre : `ATELIER_MOUNTS=C:\;D:\`, puis `make up`. Ils sont montés **en lecture seule** sous `/host` (`D:\projets` → `/host/d/projets`). Docker fixe les montages au démarrage du container : monter des disques entiers évite de redémarrer à chaque nouveau chemin.
2. Dans une conversation : bouton 🔗 à côté du trombone, colle un chemin (`D:\projets\monprojet`). Dans un projet : section « Dossiers et fichiers liés » du panneau, valable pour toutes ses conversations.

Le modèle reçoit alors trois outils, `list_files`, `read_file` (numéros de ligne) et `search_files`, ainsi que les passages pertinents pour chaque message. Les dossiers liés sont indexés en fond ; seuls les fichiers modifiés sont relus.

Garde-fous :
- le modèle ne lit **que ce qui est lié**, jamais le reste des disques montés (liens symboliques et `..` vérifiés) ;
- les emplacements sensibles sont **toujours refusés**, même dans un dossier lié : `.ssh`, `.gnupg`, `.aws`, `AppData`, `.git`, `.env` (sauf `.env.example`), clés (`*.pem`, `id_rsa`…), `.npmrc`, `.netrc`… Le modèle a aussi le web : une page piégée pourrait lui demander de lire une clé puis de l'envoyer dans une recherche ;
- ignorés : `node_modules`, `.git`, `dist`, `build`, binaires, fichiers de plus d'1 Mo, et ce que liste le `.gitignore` du dossier lié ;
- pas de disque entier : il faut au moins un dossier (`D:\projets`, pas `D:\`).

Les lecteurs virtuels (Google Drive) apparaissent vides dans Docker.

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

Le profil est visible dans Réglages → Ta machine, avec un bouton pour télécharger tous ses modèles. Dans Réglages → Modèles, chaque modèle porte une étiquette pour ta machine : *tient dans ta carte*, *déborde en RAM, plus lent* (MoE), *déborde, très lent* (dense) ou *trop gros*. L'onglet Modèles montre ce qui sert (et à quels modes), ce qui manque, et ce qui est installé sans servir, avec la place qu'on libère en le supprimant. Le modèle d'indexation (EmbeddingGemma, mémoire et dossiers liés) n'y figure pas : il est dans Ta machine, toujours nécessaire. Les autres modèles sont repliés sous « Essayer d'autres modèles », qui ne montre par défaut que les vraies alternatives pour ta machine. Chaque modèle dit à quels modes on le suggère et pour quelle machine il est fait, avec un avertissement s'il irait mal sur la tienne : ce sont des recommandations, le choix reste libre (onglet Modes : recommandé, aussi suggérés, autres). En plus des réglages par machine, la liste propose en option MiMo v2.6 9B, GLM 4.7 Flash, Inkling 2 mini et Nemotron 3.5 Lightning (ajoutés en décembre 2026, pas encore mesurés ici). Un modèle choisi à la main pour un mode reste prioritaire. Les vitesses ne sont mesurées que sur une RTX 4070 Super ; les autres paliers sont estimés.

## Raccourcis

- `Ctrl K` : rechercher dans l'historique
- `Ctrl Maj O` : nouvelle conversation
- `Ctrl 1…8` : changer de mode (`Ctrl 1` = Auto)
- `Entrée` : envoyer · `Maj Entrée` : nouvelle ligne
- Pendant une réponse : `Entrée` met le message en file (il partira à la fin, avec les autres) · `Ctrl Entrée` (ou `Entrée` sur un champ vide) arrête la réponse et repart avec tout
- Glisser-déposer ou coller des fichiers texte/code : ils sont joints au message

## Utiliser les modèles depuis ton éditeur

L'API Ollama est exposée sur `http://localhost:11434`, en local uniquement. Dans Continue, Cline ou OpenCode, choisis le fournisseur « Ollama » avec cette URL. Les modèles téléchargés dans Atelier y sont directement disponibles.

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

## Développement

```bash
npm install
npm test                                    # tests des fonctions pures
node test/fake-ollama.mjs 11555 &           # faux Ollama, sans GPU
OLLAMA_URL=http://127.0.0.1:11555 ATELIER_DATA_DIR=.data npm run dev
```

## Sécurité

- Tout écoute sur `127.0.0.1` seulement, sauf l'interface si tu l'ouvres au réseau local (`ATELIER_BIND`) : elle est alors protégée par le mot de passe (empreinte scrypt en base, jamais le mot de passe lui-même ; session par cookie httpOnly, invalidée quand le mot de passe change ; essais ratés freinés). Le réseau local n'est pas chiffré (http) : à réserver à un Wi-Fi de confiance.
- `fetch_url` refuse les adresses privées et locales (anti-SSRF, redirections revérifiées).
- Les données ne quittent la machine que pour les recherches web que le modèle décide de faire.
- Les disques liés sont montés en lecture seule ; le modèle ne lit que les chemins liés, jamais les fichiers sensibles (voir « Dossiers et fichiers liés »).
