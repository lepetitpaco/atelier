/**
 * Mode Auto (#8) : choisit, pour chaque message, le mode le plus adapté.
 * 1. Règles simples (code, actualité, enquête) : instantané, sans modèle.
 * 2. Sinon, le modèle déjà chargé tranche (réponse JSON contrainte), avec la même taille de contexte
 *    que la conversation pour ne pas le faire recharger.
 * 3. Changer de modèle coûte 3 à 20 s : dans une conversation, Auto ne redescend pas en gamme sur
 *    un simple avis du modèle, il garde celui de la conversation.
 * La Recherche approfondie (lente) n'est jamais choisie : seulement proposée.
 * ruleRoute, parseRoute et keepPrevious sont pures et testées.
 */
import { config } from "./config";
import { DEFAULT_MODES, type ModeId } from "./catalog";
import { chatOnce, listLoaded, sameModel } from "./ollama";
import { getModes } from "./modes";

export type Routable = Exclude<ModeId, "auto" | "deep">;
export type Route = {
  mode: Routable;
  reason: string;
  by: "règles" | "modèle" | "suite" | "défaut";
  suggest?: string;
  /** Grosse demande sur un dossier lié : un petit modèle explore d'abord (éclaireur, #14). */
  scout?: boolean;
  ms?: number;
};

const ROUTABLE: Routable[] = ["rapide", "polyvalent", "reflechi", "code", "code_plus", "web"];
/** Gamme : plus c'est haut, plus le modèle est gros (et long à charger). */
const RANK: Record<Routable, number> = { rapide: 0, polyvalent: 1, code: 1, web: 1, reflechi: 2, code_plus: 2 };

const DEEP_HINT = "Pour une enquête complète avec des dizaines de sources, passe en Recherche approfondie.";

const RE = {
  codeBlock: /```|<fichier nom="[^"]+\.(?:ts|tsx|js|jsx|mjs|py|rs|go|java|kt|cs|cpp|c|h|php|rb|sh|ps1|sql|vue|svelte)"/i,
  trace: /Traceback \(most recent call last\)|\b(?:Type|Syntax|Reference|Value|Key|Attribute|Index|Runtime)Error\b|Exception in thread|at [\w$.<>]+ \(.+:\d+:\d+\)|\berror TS\d{4}\b|segmentation fault|panicked at/i,
  codeWords: /\b(?:code|fonction|function|script|regex|requête sql|sql|typescript|javascript|python|rust|bash|powershell|dockerfile|compose|api|endpoint|composant|component|refactor\w*|bug|debug\w*|compile\w*|stack trace|classe|méthode)\b/i,
  bigCode: /\b(?:architecture|refactor\w*|revue de code|code review|tout le projet|l'ensemble du projet|migration|optimis\w+ le code)\b/i,
  fresh: /\b(?:aujourd'hui|actualités?|en ce moment|cette semaine|ce mois-ci|dernières? (?:version|nouvelles|news|infos?|sortie)|prix|tarifs?|cours (?:du|de la|de l')|météo|score|résultats? (?:du|des|de la)|news|latest|current version|release notes?|vient de sortir)\b/i,
  deep: /\b(?:recherche approfondie|enquête|état de l'art|compare(?:r|z)? en détail|rapport complet|synthèse complète|toutes les sources|deep research)\b/i,
  /** Demande d'analyse d'ensemble : vaut un repérage par l'éclaireur. */
  survey: /\b(?:analys\w*|revue|audit\w*|passe en revue|regarde (?:le|tout le) code|ce que t'en penses|architecture|tout le projet|l'ensemble du (?:projet|code))\b/i,
  smallTalk: /^(?:salut|bonjour|bonsoir|merci|ok|d'accord|cool|super|top|yo|hello|hi|thanks?)\b[\s!.,?]*$/i,
};

/** Décision par règles, ou null si rien de net. Pure, testée. */
export function ruleRoute(text: string, opts: { hasLinks?: boolean } = {}): Route | null {
  const t = text.trim();
  const suggest = RE.deep.test(t) ? DEEP_HINT : undefined;
  if (RE.trace.test(t) || RE.codeBlock.test(t)) {
    const big = t.length > 4000 || RE.bigCode.test(t) || !!opts.hasLinks;
    return { mode: big ? "code_plus" : "code", reason: RE.trace.test(t) ? "erreur ou trace d'exécution" : "code dans le message", by: "règles", suggest };
  }
  if (opts.hasLinks && (RE.codeWords.test(t) || RE.bigCode.test(t) || RE.survey.test(t))) {
    const scout = RE.survey.test(t) || RE.bigCode.test(t);
    return { mode: "code_plus", reason: scout ? "analyse d'un dossier lié, avec repérage" : "code d'un dossier lié", by: "règles", suggest, ...(scout ? { scout } : {}) };
  }
  if (RE.fresh.test(t)) return { mode: "web", reason: "information récente", by: "règles", suggest };
  if (suggest) return { mode: "reflechi", reason: "demande d'enquête", by: "règles", suggest };
  if (RE.smallTalk.test(t)) return { mode: "rapide", reason: "message court", by: "règles" };
  return null;
}

/** Sortie JSON du modèle aiguilleur → Route, ou null si illisible. Pure, testée. */
export function parseRoute(raw: string): Route | null {
  try {
    const d = JSON.parse(raw) as { mode?: string; raison?: string };
    const mode = ROUTABLE.find((m) => m === d.mode);
    if (!mode) return null;
    return { mode, reason: (d.raison ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "choix du modèle", by: "modèle" };
  } catch {
    return null;
  }
}

/**
 * Faut-il garder le mode précédent de la conversation ? Oui si le nouveau choix redescend en gamme et
 * vient du modèle (pas d'une règle nette), ou vise Rapide (un « merci » ne vaut pas deux rechargements).
 * Pure, testée.
 */
export function keepPrevious(route: Route, previous: Routable | null): boolean {
  if (!previous || RANK[route.mode] >= RANK[previous]) return false;
  return route.by === "modèle" || route.mode === "rapide";
}

const ROUTER_SCHEMA = {
  type: "object",
  properties: { mode: { type: "string", enum: ROUTABLE }, raison: { type: "string" } },
  required: ["mode", "raison"],
};

const ROUTER_PROMPT = [
  "Tu aiguilles le message de l'utilisateur vers le mode le plus adapté. Modes :",
  "- rapide : question simple ou courte, conversation légère, reformulation, traduction courte ;",
  "- polyvalent : usage général, explication, rédaction, conseil ;",
  "- reflechi : problème qui demande de raisonner (maths, logique, décision, plan, analyse fine) ;",
  "- code : écrire, expliquer ou corriger un code court ;",
  "- code_plus : gros code, architecture, revue d'un projet, bug difficile ;",
  "- web : information récente ou qui change (actualité, prix, versions, météo, événements).",
  'Réponds en JSON : {"mode": "...", "raison": "5 à 10 mots, en français"}.',
].join("\n");

/** Mode d'un modèle (pour retrouver le mode précédent d'une conversation). */
function modeOfModel(model: string | null | undefined): Routable | null {
  if (!model) return null;
  const m = getModes().find((x) => x.id !== "deep" && sameModel(x.model, model));
  return (m?.id as Routable | undefined) ?? null;
}

/** Choisit le mode d'un message en Auto. Ne lève jamais : à défaut, Polyvalent. */
export async function routeMessage(text: string, opts: { previousModel?: string | null; hasLinks?: boolean }): Promise<Route> {
  const t0 = Date.now();
  const previous = modeOfModel(opts.previousModel);
  const byRule = ruleRoute(text, { hasLinks: opts.hasLinks });
  if (byRule) {
    if (keepPrevious(byRule, previous)) return { mode: previous!, reason: "suite de la conversation", by: "suite", suggest: byRule.suggest, ms: Date.now() - t0 };
    return { ...byRule, ms: Date.now() - t0 };
  }
  if (!text.trim()) return previous ? { mode: previous, reason: "suite de la conversation", by: "suite", ms: 0 } : { mode: "polyvalent", reason: "par défaut", by: "défaut", ms: 0 };
  try {
    // Le modèle déjà en mémoire (le plus léger), sinon celui du mode Rapide
    const loaded = (await listLoaded().catch(() => [])).filter((l) => !sameModel(l.name, config.embedModel)).sort((a, b) => a.size - b.size);
    const model = loaded[0]?.name ?? getModes().find((m) => m.id === "rapide")!.model;
    const raw = await chatOnce({
      model,
      format: ROUTER_SCHEMA,
      messages: [
        { role: "system", content: ROUTER_PROMPT },
        { role: "user", content: text.slice(0, 2000) },
      ],
      signal: AbortSignal.timeout(15_000),
    });
    const route = parseRoute(raw);
    if (route) {
      if (keepPrevious(route, previous)) return { mode: previous!, reason: "suite de la conversation", by: "suite", ms: Date.now() - t0 };
      return { ...route, ms: Date.now() - t0 };
    }
  } catch (err) {
    console.warn("[atelier] mode Auto : aiguillage impossible :", (err as Error).message);
  }
  return { mode: previous ?? "polyvalent", reason: previous ? "suite de la conversation" : "par défaut", by: previous ? "suite" : "défaut", ms: Date.now() - t0 };
}

/** Tous les modes routables existent bien dans le catalogue (garde-fou pour les tests). */
export const ROUTABLE_MODES = ROUTABLE.filter((m) => DEFAULT_MODES.some((d) => d.id === m));
