/**
 * Préchargement au démarrage : modèle par défaut + modèle d'embeddings chargés sur le GPU, pour que
 * le premier message parte tout de suite. Vérifie ensuite la part en VRAM (alerte si sur le CPU).
 */
import { config } from "./config";
import { listInstalled, listLoaded, preload, sameModel } from "./ollama";
import { getMode } from "./modes";

export type WarmupState = {
  state: "idle" | "loading" | "ready" | "missing" | "error";
  model: string;
  gpuPercent?: number;
  error?: string;
  at?: string;
};

const g = globalThis as unknown as { __atelierWarmup?: WarmupState; __atelierWarmupRun?: Promise<WarmupState> };

export const warmupState = (): WarmupState => g.__atelierWarmup ?? { state: "idle", model: defaultModel() };

export const defaultModel = () => config.warmupModel || getMode("polyvalent").model;

export function warmup(model = defaultModel()): Promise<WarmupState> {
  if (g.__atelierWarmupRun && g.__atelierWarmup?.model === model && g.__atelierWarmup.state === "loading") return g.__atelierWarmupRun;
  g.__atelierWarmup = { state: "loading", model };
  g.__atelierWarmupRun = (async (): Promise<WarmupState> => {
    try {
      const installed = await listInstalled();
      if (!installed.some((m) => sameModel(m.name, model))) {
        return (g.__atelierWarmup = { state: "missing", model, at: new Date().toISOString() });
      }
      const t0 = Date.now();
      await preload(model);
      if (installed.some((m) => sameModel(m.name, config.embedModel))) {
        await fetch(`${config.ollamaUrl}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: config.embedModel, input: ["warmup"], keep_alive: config.keepAlive }),
        }).catch(() => {});
      }
      const loaded = (await listLoaded()).find((l) => sameModel(l.name, model));
      const gpuPercent = loaded?.gpuPercent ?? 0;
      console.log(`[atelier] ${model} chargé en ${Date.now() - t0} ms · ${gpuPercent} % en VRAM`);
      if (gpuPercent === 0) console.warn(`[atelier] ⚠ ${model} tourne sur le CPU !`);
      return (g.__atelierWarmup = { state: "ready", model, gpuPercent, at: new Date().toISOString() });
    } catch (err) {
      return (g.__atelierWarmup = { state: "error", model, error: (err as Error).message, at: new Date().toISOString() });
    }
  })();
  return g.__atelierWarmupRun;
}
