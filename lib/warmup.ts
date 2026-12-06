/**
 * Préchargement au démarrage : le modèle le plus utilisé + le modèle d'embeddings chargés sur le GPU,
 * pour que le premier message parte tout de suite. Un message pour un autre modèle annule le
 * préchargement en cours (sinon il attend derrière, jusqu'à une minute : voir #5).
 */
import { config } from "./config";
import { db } from "./db";
import { listInstalled, listLoaded, preload, sameModel } from "./ollama";
import { getMode, getModes } from "./modes";
import { currentProfile } from "./hardware";

export type WarmupState = {
  state: "idle" | "loading" | "ready" | "missing" | "error" | "cancelled";
  model: string;
  gpuPercent?: number;
  error?: string;
  at?: string;
};

const g = globalThis as unknown as { __atelierWarmup?: WarmupState; __atelierWarmupRun?: Promise<WarmupState>; __atelierWarmupAbort?: AbortController };

/** Modèle le plus utilisé ces 7 derniers jours (journal d'utilisation), s'il y en a un. */
function mostUsedModel(): string | null {
  try {
    const rows = db()
      .prepare(
        `SELECT model FROM usage_log WHERE status = 'ok' AND at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')
         GROUP BY model ORDER BY count(*) DESC, max(id) DESC`,
      )
      .all() as { model: string }[];
    // Seulement un modèle encore utilisé par un mode (le profil a pu changer la gamme)
    const inUse = new Set(getModes().map((m) => m.model));
    return rows.find((r) => inUse.has(r.model))?.model ?? null;
  } catch {
    return null;
  }
}

/**
 * WARMUP_MODEL, sinon le modèle du quotidien du profil (il sert Rapide, Polyvalent, Code, Web et la
 * plupart des messages en Auto), sinon le plus utilisé, sinon celui du mode Polyvalent.
 */
export const defaultModel = () => config.warmupModel || currentProfile()?.daily || mostUsedModel() || getMode("polyvalent").model;

export const warmupState = (): WarmupState => g.__atelierWarmup ?? { state: "idle", model: defaultModel() };

/** Annule le préchargement en cours s'il concerne un autre modèle que celui demandé. */
export function cancelWarmup(except?: string) {
  const w = g.__atelierWarmup;
  if (w?.state !== "loading" || (except && sameModel(w.model, except))) return;
  g.__atelierWarmupAbort?.abort();
}

export function warmup(model = defaultModel()): Promise<WarmupState> {
  if (g.__atelierWarmupRun && g.__atelierWarmup?.model === model && g.__atelierWarmup.state === "loading") return g.__atelierWarmupRun;
  const ctrl = new AbortController();
  g.__atelierWarmupAbort = ctrl;
  g.__atelierWarmup = { state: "loading", model };
  g.__atelierWarmupRun = (async (): Promise<WarmupState> => {
    try {
      const installed = await listInstalled();
      if (!installed.some((m) => sameModel(m.name, model))) {
        return (g.__atelierWarmup = { state: "missing", model, at: new Date().toISOString() });
      }
      const t0 = Date.now();
      await preload(model, config.contextTokens, ctrl.signal);
      if (installed.some((m) => sameModel(m.name, config.embedModel))) {
        await fetch(`${config.ollamaUrl}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: config.embedModel, input: ["warmup"], keep_alive: config.keepAlive }),
          signal: ctrl.signal,
        }).catch(() => {});
      }
      const loaded = (await listLoaded()).find((l) => sameModel(l.name, model));
      if (!loaded) {
        // Déchargé entre-temps (un autre modèle a pris sa place) : rien à voir avec le CPU
        console.log(`[atelier] ${model} chargé en ${Date.now() - t0} ms, puis déchargé au profit d'un autre modèle`);
        return (g.__atelierWarmup = { state: "ready", model, at: new Date().toISOString() });
      }
      console.log(`[atelier] ${model} chargé en ${Date.now() - t0} ms · ${loaded.gpuPercent} % en VRAM`);
      if (loaded.gpuPercent === 0) console.warn(`[atelier] ⚠ ${model} tourne sur le CPU !`);
      return (g.__atelierWarmup = { state: "ready", model, gpuPercent: loaded.gpuPercent, at: new Date().toISOString() });
    } catch (err) {
      if (ctrl.signal.aborted) {
        console.log(`[atelier] préchargement de ${model} annulé : un message attend un autre modèle`);
        return (g.__atelierWarmup = { state: "cancelled", model, at: new Date().toISOString() });
      }
      return (g.__atelierWarmup = { state: "error", model, error: (err as Error).message, at: new Date().toISOString() });
    }
  })();
  return g.__atelierWarmupRun;
}
