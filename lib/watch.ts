/**
 * Surveillance de la machine et des réponses : état de la RAM (vue du container, donc de la VM
 * WSL), du swap et de la VRAM, et détection des lenteurs anormales par rapport aux habitudes de
 * chaque modèle. Les fonctions de calcul sont pures et testées (lib/pure.test.ts).
 */
import { readFile } from "node:fs/promises";
import { gpuInfo } from "./ollama";

export type SystemSample = {
  ramTotalMb: number;
  ramAvailableMb: number;
  swapUsedMb: number;
  vramUsedMb?: number;
  vramTotalMb?: number;
  gpuUtil?: number;
  gpuTemp?: number;
};

/** /proc/meminfo → Mo. Pur, testé. */
export function parseMeminfo(text: string): Pick<SystemSample, "ramTotalMb" | "ramAvailableMb" | "swapUsedMb"> {
  const kb = (key: string) => Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0);
  const mb = (v: number) => Math.round(v / 1024);
  return {
    ramTotalMb: mb(kb("MemTotal")),
    ramAvailableMb: mb(kb("MemAvailable")),
    swapUsedMb: mb(Math.max(0, kb("SwapTotal") - kb("SwapFree"))),
  };
}

export async function sampleSystem(): Promise<SystemSample> {
  const [mem, gpu] = await Promise.all([readFile("/proc/meminfo", "utf8").then(parseMeminfo).catch(() => null), gpuInfo()]);
  return {
    ramTotalMb: mem?.ramTotalMb ?? 0,
    ramAvailableMb: mem?.ramAvailableMb ?? 0,
    swapUsedMb: mem?.swapUsedMb ?? 0,
    vramUsedMb: gpu?.vramUsedMb,
    vramTotalMb: gpu?.vramTotalMb,
    gpuUtil: gpu?.utilization,
    gpuTemp: gpu?.temperature,
  };
}

export const median = (xs: number[]): number | undefined => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return undefined;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};

/** Habitudes d'un modèle, calculées sur ses dernières réponses réussies. */
export type Baseline = { samples: number; tokensPerSecond?: number; gpuPercent?: number; loadMs?: number };

export type RunFacts = {
  model: string;
  status: "ok" | "interrupted" | "error";
  tokensPerSecond?: number;
  outputTokens?: number;
  loadMs?: number;
  firstTokenMs?: number;
  promptTokens?: number;
  gpuPercent?: number;
};

/** Seuils : assez larges pour ne signaler que ce qui sort vraiment de l'ordinaire. */
export const WATCH = {
  minSamples: 5,
  slowRatio: 0.6, // génération < 60 % de l'habitude
  slowLoadRatio: 2.5, // chargement > 2,5 × l'habitude
  minLoadMs: 3000,
  gpuDropPoints: 15, // part en VRAM qui baisse de plus de 15 points
  firstTokenMs: 45_000, // premier jeton après 45 s (hors chargement) pour un prompt court
  shortPromptTokens: 8000,
  lowRamMb: 2048,
  swapMb: 1024,
  hotGpuC: 85,
};

/** Avertissements pour une réponse. Pur, testé. */
export function detectAnomalies(run: RunFacts, base: Baseline, sys?: SystemSample): string[] {
  const out: string[] = [];
  const enough = base.samples >= WATCH.minSamples;
  // Génération : sur une réponse assez longue pour que la mesure ait un sens
  if (enough && base.tokensPerSecond && run.tokensPerSecond && (run.outputTokens ?? 0) >= 50 && run.tokensPerSecond < base.tokensPerSecond * WATCH.slowRatio) {
    out.push(`génération lente : ${run.tokensPerSecond} tok/s au lieu de ~${Math.round(base.tokensPerSecond)} d'habitude`);
  }
  if (enough && base.loadMs && run.loadMs && run.loadMs > WATCH.minLoadMs && run.loadMs > base.loadMs * WATCH.slowLoadRatio) {
    out.push(`chargement lent : ${(run.loadMs / 1000).toFixed(1)} s au lieu de ~${(base.loadMs / 1000).toFixed(1)} s`);
  }
  if (enough && base.gpuPercent !== undefined && run.gpuPercent !== undefined && run.gpuPercent < base.gpuPercent - WATCH.gpuDropPoints) {
    out.push(`moins en VRAM que d'habitude : ${run.gpuPercent} % au lieu de ~${Math.round(base.gpuPercent)} % (VRAM occupée par autre chose ?)`);
  }
  const waited = (run.firstTokenMs ?? 0) - (run.loadMs ?? 0);
  if (run.firstTokenMs && waited > WATCH.firstTokenMs && (run.promptTokens ?? 0) < WATCH.shortPromptTokens) {
    out.push(`premier jeton après ${Math.round(waited / 1000)} s hors chargement, pour un prompt court`);
  }
  if (run.gpuPercent === 0) out.push("le modèle tourne entièrement sur le CPU");
  if (sys) out.push(...systemWarnings(sys));
  return out;
}

// Sans drapeau g : .test() ne garde pas d'état entre deux appels
const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const CJK_ALL = new RegExp(CJK.source, "g");

/**
 * Caractères chinois/japonais/coréens glissés dans une réponse alors que la question n'en a pas
 * (défaut connu de certains modèles chinois en français). Pur, testé.
 */
export function scriptLeak(question: string, answer: string): string | null {
  if (CJK.test(question)) return null;
  const found = answer.match(CJK_ALL);
  if (!found?.length) return null;
  const i = answer.search(CJK);
  return `${found.length} caractère(s) chinois/japonais/coréens dans la réponse : « …${answer.slice(Math.max(0, i - 25), i + 10).replace(/\s+/g, " ")}… »`;
}

/** Avertissements sur l'état de la machine. Pur, testé. */
export function systemWarnings(sys: SystemSample): string[] {
  const out: string[] = [];
  if (sys.ramTotalMb && sys.ramAvailableMb < WATCH.lowRamMb) out.push(`RAM presque pleine dans WSL : ${sys.ramAvailableMb} Mo disponibles`);
  if (sys.swapUsedMb > WATCH.swapMb) out.push(`WSL utilise le swap (${sys.swapUsedMb} Mo) : tout ralentit`);
  if ((sys.gpuTemp ?? 0) >= WATCH.hotGpuC) out.push(`GPU chaud : ${sys.gpuTemp} °C`);
  return out;
}
