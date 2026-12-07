/**
 * Auto mode (#8): picks the best-suited mode for each message.
 * 1. Simple rules (code, news, investigation): instant, no model.
 * 2. Otherwise, the already loaded model decides (constrained JSON answer), with the same context size
 *    as the conversation so it does not get reloaded.
 * 3. Switching models costs 3 to 20 s: within a conversation, Auto does not step down the lineup on
 *    a mere opinion of the model, it keeps the conversation's one.
 * Deep research (slow) is never chosen: only suggested.
 * ruleRoute, parseRoute and keepPrevious are pure and tested.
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
  /** Big request on a linked folder: a small model explores first (scout, #14). */
  scout?: boolean;
  ms?: number;
};

const ROUTABLE: Routable[] = ["rapide", "polyvalent", "reflechi", "code", "code_plus", "web"];
/** Lineup rank: the higher, the bigger the model (and the longer to load). */
const RANK: Record<Routable, number> = { rapide: 0, polyvalent: 1, code: 1, web: 1, reflechi: 2, code_plus: 2 };

const DEEP_HINT = "Pour une enquête complète avec des dizaines de sources, passe en Recherche approfondie.";

const RE = {
  codeBlock: /```|<(?:fichier nom|file name)="[^"]+\.(?:ts|tsx|js|jsx|mjs|py|rs|go|java|kt|cs|cpp|c|h|php|rb|sh|ps1|sql|vue|svelte)"/i,
  trace: /Traceback \(most recent call last\)|\b(?:Type|Syntax|Reference|Value|Key|Attribute|Index|Runtime)Error\b|Exception in thread|at [\w$.<>]+ \(.+:\d+:\d+\)|\berror TS\d{4}\b|segmentation fault|panicked at/i,
  // Keywords in French and English (English added for the public release, same meaning)
  codeWords: /\b(?:code|fonction|function|script|regex|requête sql|sql|typescript|javascript|python|rust|bash|powershell|dockerfile|compose|api|endpoint|composant|component|refactor\w*|bug|debug\w*|compile\w*|stack trace|classe|class|méthode|method)\b/i,
  bigCode: /\b(?:architecture|refactor\w*|revue de code|code review|tout le projet|l'ensemble du projet|the whole project|the entire project|migration|optimis\w+ le code|optimi[sz]\w* the code)\b/i,
  fresh: /\b(?:aujourd'hui|today|actualités?|en ce moment|right now|cette semaine|this week|ce mois-ci|this month|dernières? (?:version|nouvelles|news|infos?|sortie)|prix|prices?|pricing|tarifs?|cours (?:du|de la|de l')|stock price|exchange rate|météo|weather|forecast|score|résultats? (?:du|des|de la)|results? of the|news|latest|current version|release notes?|vient de sortir|just (?:released|came out))\b/i,
  deep: /\b(?:recherche approfondie|enquête|investigation|état de l'art|state of the art|compare(?:r|z)? en détail|compare in detail|detailed comparison|rapport complet|full report|comprehensive report|synthèse complète|comprehensive overview|toutes les sources|all (?:the )?sources|deep research)\b/i,
  /** Request for an overall analysis: worth a scouting pass. */
  survey: /\b(?:analys\w*|analyz\w*|revue|review|audit\w*|passe en revue|go through|regarde (?:le|tout le) code|look at (?:the|all the) code|ce que t'en penses|what do you think|architecture|tout le projet|l'ensemble du (?:projet|code)|the (?:whole|entire) (?:project|code(?:base)?)|codebase)\b/i,
  smallTalk: /^(?:salut|bonjour|bonsoir|merci|ok|okay|d'accord|cool|super|top|yo|hello|hi|hey|thanks?|thank you|thx|great|nice|good (?:morning|evening))\b[\s!.,?]*$/i,
};

/** Rule-based decision, or null if nothing clear. Pure, tested. */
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

/** JSON output of the router model → Route, or null if unreadable. Pure, tested. */
export function parseRoute(raw: string): Route | null {
  try {
    const d = JSON.parse(raw) as { mode?: string; reason?: string; raison?: string }; // raison: older French key
    const mode = ROUTABLE.find((m) => m === d.mode);
    if (!mode) return null;
    return { mode, reason: (d.reason ?? d.raison ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "choix du modèle", by: "modèle" };
  } catch {
    return null;
  }
}

/**
 * Should the conversation's previous mode be kept? Yes if the new choice steps down the lineup and
 * comes from the model (not a clear rule), or targets Rapide (a "thanks" is not worth two reloads).
 * Pure, tested.
 */
export function keepPrevious(route: Route, previous: Routable | null): boolean {
  if (!previous || RANK[route.mode] >= RANK[previous]) return false;
  return route.by === "modèle" || route.mode === "rapide";
}

const ROUTER_SCHEMA = {
  type: "object",
  properties: { mode: { type: "string", enum: ROUTABLE }, reason: { type: "string" } },
  required: ["mode", "reason"],
};

const ROUTER_PROMPT = [
  "You route the user's message to the best-suited mode. Modes:",
  "- rapide: simple or short question, light conversation, rewording, short translation;",
  "- polyvalent: general use, explanation, writing, advice;",
  "- reflechi: a problem that needs reasoning (maths, logic, decision, plan, detailed analysis);",
  "- code: writing, explaining or fixing a short piece of code;",
  "- code_plus: large code, architecture, review of a project, hard bug;",
  "- web: recent or changing information (news, prices, versions, weather, events).",
  'Do not answer the message: only pick its mode.',
  'Answer in JSON: {"mode": "...", "reason": "why this mode, 5 to 10 words, in the language of the user\'s message"}.',
].join("\n");

/** Mode of a model (to find a conversation's previous mode). */
function modeOfModel(model: string | null | undefined): Routable | null {
  if (!model) return null;
  const m = getModes().find((x) => x.id !== "deep" && sameModel(x.model, model));
  return (m?.id as Routable | undefined) ?? null;
}

/** Picks a message's mode in Auto. Never throws: falls back to Polyvalent. */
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
    // The model already in memory (the lightest), else the Rapide mode's model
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
    console.warn("[atelier] Auto mode: routing failed:", (err as Error).message);
  }
  return { mode: previous ?? "polyvalent", reason: previous ? "suite de la conversation" : "par défaut", by: previous ? "suite" : "défaut", ms: Date.now() - t0 };
}

/** All routable modes do exist in the catalog (safeguard for the tests). */
export const ROUTABLE_MODES = ROUTABLE.filter((m) => DEFAULT_MODES.some((d) => d.id === m));
