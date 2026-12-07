/**
 * Monitoring of the machine and the replies: state of RAM (as seen by the container, so by the
 * WSL VM), swap and VRAM, and detection of abnormal slowness compared with each model's usual
 * behavior. The computation functions are pure and tested (lib/pure.test.ts).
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

/** /proc/meminfo → MB. Pure, tested. */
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

/** A model's usual behavior, computed from its latest successful replies. */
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

/** Thresholds: wide enough to only flag what is truly out of the ordinary. */
export const WATCH = {
  minSamples: 5,
  slowRatio: 0.6, // generation < 60 % of usual
  slowLoadRatio: 2.5, // load > 2.5 × usual
  minLoadMs: 3000,
  gpuDropPoints: 15, // VRAM share dropping by more than 15 points
  firstTokenMs: 45_000, // first token after 45 s (excluding load) for a short prompt
  shortPromptTokens: 8000,
  lowRamMb: 2048,
  swapMb: 1024,
  hotGpuC: 85,
};

/** Warnings for a reply. Pure, tested. */
export function detectAnomalies(run: RunFacts, base: Baseline, sys?: SystemSample): string[] {
  const out: string[] = [];
  const enough = base.samples >= WATCH.minSamples;
  // Generation: on a reply long enough for the measurement to be meaningful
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

// Without the g flag: .test() keeps no state between calls
const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const CJK_ALL = new RegExp(CJK.source, "g");

/**
 * Chinese/Japanese/Korean characters slipped into a reply while the question has none
 * (known flaw of some Chinese models in French). Pure, tested.
 */
export function scriptLeak(question: string, answer: string): string | null {
  if (CJK.test(question)) return null;
  const found = answer.match(CJK_ALL);
  if (!found?.length) return null;
  const i = answer.search(CJK);
  return `${found.length} caractère(s) chinois/japonais/coréens dans la réponse : « …${answer.slice(Math.max(0, i - 25), i + 10).replace(/\s+/g, " ")}… »`;
}

/** Warnings about the machine's state. Pure, tested. */
export function systemWarnings(sys: SystemSample): string[] {
  const out: string[] = [];
  if (sys.ramTotalMb && sys.ramAvailableMb < WATCH.lowRamMb) out.push(`RAM presque pleine dans WSL : ${sys.ramAvailableMb} Mo disponibles`);
  if (sys.swapUsedMb > WATCH.swapMb) out.push(`WSL utilise le swap (${sys.swapUsedMb} Mo) : tout ralentit`);
  if ((sys.gpuTemp ?? 0) >= WATCH.hotGpuC) out.push(`GPU chaud : ${sys.gpuTemp} °C`);
  return out;
}
