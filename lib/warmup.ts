/**
 * Preload at startup: the most used model + the embedding model loaded on the GPU,
 * so the first message goes out right away. A message for another model cancels the
 * preload in progress (otherwise it waits behind it, up to a minute: see #5).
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

/** Most used model over the last 7 days (usage log), if any. */
function mostUsedModel(): string | null {
  try {
    const rows = db()
      .prepare(
        `SELECT model FROM usage_log WHERE status = 'ok' AND at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')
         GROUP BY model ORDER BY count(*) DESC, max(id) DESC`,
      )
      .all() as { model: string }[];
    // Only a model still used by a mode (the profile may have changed the lineup)
    const inUse = new Set(getModes().map((m) => m.model));
    return rows.find((r) => inUse.has(r.model))?.model ?? null;
  } catch {
    return null;
  }
}

/**
 * WARMUP_MODEL, else the profile's daily model (it serves Rapide, Polyvalent, Code, Web and most
 * messages in Auto), else the most used one, else the Polyvalent mode's model.
 */
export const defaultModel = () => config.warmupModel || currentProfile()?.daily || mostUsedModel() || getMode("polyvalent").model;

export const warmupState = (): WarmupState => g.__atelierWarmup ?? { state: "idle", model: defaultModel() };

/** Cancels the preload in progress if it is for a model other than the requested one. */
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
        // Unloaded in the meantime (another model took its place): nothing to do with the CPU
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
