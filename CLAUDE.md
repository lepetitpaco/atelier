# CLAUDE.md — repères pour les agents

- **Un container principal** (Ollama + Next.js + SQLite), c'est voulu : ne pas ajouter de service (Postgres, Redis…) au compose. **Seule exception : SearXNG** (`atelier-searxng`, sans port publié), décidée avec l'utilisateur le 6 décembre 2026 : seul, DuckDuckGo bloque les recherches automatiques dès la 2e (1/20 recherches réussies, contre 20/20 via SearXNG). Réglages : `docker/searxng/settings.yml` ; clé `SEARXNG_SECRET` générée dans `.env` par le script, jamais affichée.
- **GPU obligatoire** : `docker/entrypoint.sh` refuse de démarrer sans GPU NVIDIA (`ATELIER_REQUIRE_GPU`). Ne jamais faire retomber silencieusement sur le CPU.
- **Toute donnée persistante va dans SQLite** (`lib/db.ts`, migrations en tableau `MIGRATIONS` + `PRAGMA user_version` : ajouter une entrée, ne jamais modifier une migration existante). La mémoire et le contexte ne dépendent jamais du modèle.
- Vecteurs en BLOB Float32 et similarité en JS (`lib/vector.ts`), sans extension native.
- Modèles et modes : `lib/catalog.ts` (catalogue + modes par défaut, tailles d'ollama.com), réglages de l'utilisateur dans la table `settings` (`lib/modes.ts`).
- Les tâches de fond (titre, mémoire auto, compactage) utilisent **le modèle déjà chargé** de la conversation, pour éviter un rechargement en VRAM.
- Logique testable = fonction pure dans `lib/`, testée dans `lib/*.test.ts` (`npm test`).
- Faux Ollama pour tester sans GPU : `node test/fake-ollama.mjs 11555`.
- Téléchargements de modèles : `lib/pulls.ts`, gérés côté serveur. Ceux en cours sont notés dans `settings.pendingPulls` et repris au démarrage (`instrumentation.ts`).
- Journaux pour analyser l'usage : `usage_log` (une ligne par réponse, sans contenu de message) et `system_log` (machine toutes les 5 min), écrits par `lib/usage.ts` ; alertes calculées dans `lib/watch.ts` (fonctions pures). Lire avec `make usage` / `make usage-export`.
- Chemins liés : règles pures dans `lib/links.ts` (conversion Windows ↔ `/host`, fichiers sensibles, dossiers ignorés), base et disque dans `lib/linkstore.ts`, outils `list_files`/`read_file`/`search_files` dans `lib/tools.ts`. Disques montés en lecture seule via `ATELIER_MOUNTS` → `docker-compose.override.yml` (généré, ignoré par git). **Ne jamais relâcher les deux garde-fous** : lecture limitée aux chemins liés, emplacements sensibles toujours refusés (le modèle a aussi le web).
- Réponses : tâches du serveur dans `lib/runs.ts` (indépendantes de la requête HTTP, rattachement par `GET /api/chat?conversationId=`), seul `/api/chat/stop` arrête. File d'attente et envoi forcé côté interface (`Atelier.tsx`), `origin` queued/merged dans le journal.
- Mode Auto : `lib/router.ts` (règles pures testées, puis le modèle déjà chargé en JSON, même `num_ctx`). Ne jamais lui faire choisir seul la Recherche approfondie, ni redescendre en gamme au milieu d'une conversation. `AUTO_MODE` (catalog) n'est pas un vrai mode : la conversation garde `mode = "auto"`, le mode choisi est dans `stats.auto` et `usage_log.route`.
- Mode Web : la première recherche est faite par le serveur (`agent.ts`), la consigne du prompt ne suffit pas aux petits modèles.
- Le `Makefile` ne fait qu'appeler `scripts/atelier.sh` : la logique va dans le script (sous Windows, make abîme les accents et les guillemets des recettes). Doit marcher dans Git Bash, WSL et Linux.
- Interface en français. Commits atomiques, sans mention d'IA dans les messages.
