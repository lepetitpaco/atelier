/**
 * Détection du matériel au démarrage (#18), pour choisir le profil de modèles (lib/profiles.ts).
 * Priorité aux valeurs écrites par `make setup` dans .env (ATELIER_GPU, ATELIER_HW_*) : sur Mac,
 * le container ne voit ni la puce ni la mémoire de la machine (Ollama tourne à côté, #20).
 * Sinon : nvidia-smi pour la VRAM, /proc/meminfo pour la RAM vue du container (limite WSL/Docker).
 */
import { readFile } from "node:fs/promises";
import { gpuInfo } from "./ollama";
import { parseMeminfo } from "./watch";
import { chooseProfile, type Hardware, type Profile } from "./profiles";

const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);

export async function detectHardware(): Promise<Hardware> {
  const env = process.env;
  const ramFromEnv = num(env.ATELIER_HW_RAM_MB);
  const mem = await readFile("/proc/meminfo", "utf8").then(parseMeminfo).catch(() => null);
  const ramGb = (ramFromEnv ?? mem?.ramTotalMb ?? 16_000) / 1024;

  const forced = env.ATELIER_GPU;
  if (forced === "apple") {
    return { gpu: "apple", gpuName: env.ATELIER_HW_GPU_NAME || "Apple Silicon", vramGb: (num(env.ATELIER_HW_VRAM_MB) ?? ramGb * 1024) / 1024, ramGb };
  }
  if (forced === "none") return { gpu: "none", vramGb: 0, ramGb };
  const gpu = await gpuInfo();
  if (gpu && gpu.vramTotalMb > 0) return { gpu: "nvidia", gpuName: gpu.name, vramGb: gpu.vramTotalMb / 1024, ramGb };
  const vramEnv = num(env.ATELIER_HW_VRAM_MB);
  if (forced === "nvidia" && vramEnv) return { gpu: "nvidia", gpuName: env.ATELIER_HW_GPU_NAME, vramGb: vramEnv / 1024, ramGb };
  return { gpu: "none", vramGb: 0, ramGb };
}

const g = globalThis as unknown as { __atelierProfile?: Profile };

/** Profil calculé au démarrage (instrumentation.ts) ; null tant qu'il ne l'est pas. */
export const currentProfile = (): Profile | null => g.__atelierProfile ?? null;

export async function initProfile(): Promise<Profile> {
  const p = chooseProfile(await detectHardware());
  g.__atelierProfile = p;
  console.log(`[atelier] profil ${p.tier} (${p.hardware.gpuName ?? p.hardware.gpu}, ${p.hardware.ramGb.toFixed(0)} Go de RAM) : quotidien ${p.daily}` +
    `${p.reasoner ? `, réflexion ${p.reasoner}` : ""}${p.coder ? `, code ${p.coder}` : ""}${p.deep ? `, recherche ${p.deep}` : ""}`);
  return p;
}
