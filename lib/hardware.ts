/**
 * Hardware detection at startup (#18), to pick the model profile (lib/profiles.ts).
 * Values written by `make setup` in .env (ATELIER_GPU, ATELIER_HW_*) take priority: on Mac,
 * the container sees neither the machine's chip nor its memory (Ollama runs alongside, #20).
 * Otherwise: nvidia-smi for VRAM, /proc/meminfo for RAM as seen by the container (WSL/Docker limit).
 * The user can force another preset from the settings (settings.profilePreset).
 */
import { readFile } from "node:fs/promises";
import { getSetting, setSetting } from "./db";
import { gpuInfo } from "./ollama";
import { parseMeminfo } from "./watch";
import { chooseProfile, PRESETS, type Hardware, type Profile } from "./profiles";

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

const g = globalThis as unknown as { __atelierProfile?: Profile; __atelierHardware?: Hardware };

/** Current profile (computed at startup); null until it is. */
export const currentProfile = (): Profile | null => g.__atelierProfile ?? null;

/** Preset forced in the settings (null = the machine's own). */
export const forcedPreset = (): string | null => {
  const id = getSetting<string | null>("profilePreset", null);
  return id && PRESETS.some((p) => p.id === id) ? id : null;
};

/** (Re)computes the profile: hardware detected once, optional forced preset. */
export async function initProfile(): Promise<Profile> {
  g.__atelierHardware ??= await detectHardware();
  const p = chooseProfile(g.__atelierHardware, forcedPreset() ?? undefined);
  g.__atelierProfile = p;
  console.log(`[atelier] profil ${p.tier}${p.forced ? " (imposé)" : ""} (${p.hardware.gpuName ?? p.hardware.gpu}, ${p.hardware.ramGb.toFixed(0)} Go de RAM) : quotidien ${p.daily}` +
    `${p.reasoner ? `, réflexion ${p.reasoner}` : ""}${p.coder ? `, code ${p.coder}` : ""}${p.deep ? `, recherche ${p.deep}` : ""}`);
  return p;
}

/** Forces a preset (or goes back to the machine's with null), then recomputes. */
export async function setPreset(id: string | null): Promise<Profile> {
  if (id && !PRESETS.some((p) => p.id === id)) throw new Error("Unknown preset");
  setSetting("profilePreset", id);
  return initProfile();
}
