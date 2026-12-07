/**
 * Hardware profiles and presets (#18): which models for which machine.
 *
 * Fixed list, hand-picked from the Ollama library (sizes checked on the registry,
 * capabilities read on ollama.com/library, December 2026): a model's size says nothing about its
 * quality, so we don't pick at random. Each preset (tier of VRAM, unified memory or
 * RAM) gives, per role, candidates in order of preference; the first one that fits is taken.
 *
 * Roles:
 * - everyday: must fit ENTIRELY on the GPU (with its context and the embeddings), otherwise everything is
 *   slow; serves Quick, All-round, Code, Web, the scout and Auto's routing;
 * - reasoning, code, deep research: big models; on NVIDIA, only MoE models (a small
 *   part works on each token) can spill into RAM;
 * - Mac: unified memory, ~70 % usable by the GPU, nothing spills;
 * - no GPU: everything on the CPU; MoE models stay the fastest there.
 * There is always at least one model (fallback: qwen3.5:0.8b). Pure, tested functions.
 */
import type { ModeId } from "./catalog";

export type Hardware = {
  gpu: "nvidia" | "apple" | "none";
  gpuName?: string;
  /** VRAM (NVIDIA) or unified memory (Apple), in GB; 0 without a GPU. */
  vramGb: number;
  /** RAM usable by Ollama (as seen from the container: WSL / Docker limit), in GB. */
  ramGb: number;
};

type Need = {
  /** Memory used with a 32k context (KV cache q8_0), in GB; measured with `ollama ps` when noted. */
  gb32k: number;
  /** Same with 16k (small cards). */
  gb16k?: number;
  /** Mixture-of-Experts: can run partly in RAM (NVIDIA) and stays fast on CPU. */
  moe?: boolean;
};

/** Memory needs. Files checked on the Ollama registry; + estimated context cache. */
export const NEEDS: Record<string, Need> = {
  "qwen3.5:0.8b": { gb32k: 1.7, gb16k: 1.5 },
  "qwen3.5:2b": { gb32k: 3.1, gb16k: 2.9 },
  "qwen3.5:4b": { gb32k: 3.8, gb16k: 3.4 }, // measured
  "qwen3.5:9b": { gb32k: 6.2, gb16k: 5.6 }, // measured
  "gemma4:12b-it-qat": { gb32k: 7.6, gb16k: 7.3 }, // measured
  "gpt-oss:20b": { gb32k: 14.6, moe: true },
  "gemma4:26b-a4b-it-qat": { gb32k: 17.5, moe: true },
  "devstral-small-2:24b": { gb32k: 17.2 },
  "qwen3.8:27b": { gb32k: 19.5 },
  "qwen3.6:35b-a3b-coding": { gb32k: 24, moe: true },
  "qwen4:35b-a3b": { gb32k: 38, moe: true },
  // Estimates (#27), to measure with `ollama ps` once installed: weights + context cache.
  "mimo-v2.6:9b": { gb32k: 6.2, gb16k: 5.6 }, // same base as qwen3.5:9b
  "glm-4.7-flash": { gb32k: 21.5, moe: true },
  "inkling-2-mini:26b-a5b": { gb32k: 21, moe: true },
  "nemotron-3.5-lightning:30b": { gb32k: 20.5, moe: true },
};

export const EMBED_GB = 0.7;
/** VRAM kept for the system and the display (Windows, browser…). */
export const VRAM_RESERVE_GB = 1.4;
/** RAM kept for the system, the interface and the disk cache. */
export const RAM_RESERVE_GB = 6;
/** Share of a Mac's unified memory that the GPU can use. */
export const APPLE_GPU_SHARE = 0.7;
/** RAM kept for the system: 35 % on small machines, at most RAM_RESERVE_GB. */
const ramReserve = (ramGb: number) => Math.min(RAM_RESERVE_GB, ramGb * 0.35);
/** Minimum VRAM to run a MoE split across GPU + RAM. */
const MOE_MIN_VRAM_GB = 5;

export type Role = "daily" | "reasoner" | "coder" | "deep";

export type Preset = {
  id: string;
  label: string;
  /** Name shown in English (#23). */
  labelEn: string;
  gpu: Hardware["gpu"];
  /** Bounds [min, max[ in GB: VRAM (NVIDIA), unified memory (Apple) or RAM (no GPU). */
  range: [number, number];
  /** Example machines, for display and docs. */
  examples: string[];
  /** Typical memory of the tier (GB): used when the user forces this preset. */
  nominal: number;
  /** Candidates per role, from best to most modest. */
  pick: Record<Role, string[]>;
};

const DAILY_SMALL = ["qwen3.5:9b", "qwen3.5:4b", "qwen3.5:2b", "qwen3.5:0.8b"];
const BIG_REASON = ["qwen3.8:27b", "gemma4:26b-a4b-it-qat", "gpt-oss:20b", "gemma4:12b-it-qat"];
const BIG_CODE = ["qwen3.6:35b-a3b-coding", "devstral-small-2:24b", "gpt-oss:20b"];
const DEEP = ["qwen4:35b-a3b", "qwen3.6:35b-a3b-coding", "gemma4:26b-a4b-it-qat", "gpt-oss:20b"];

export const PRESETS: Preset[] = [
  // ── NVIDIA (Windows and Linux): tier = VRAM ────────────────────────────────
  { id: "nvidia-6", nominal: 6, label: "NVIDIA 6 Go", labelEn: "NVIDIA 6 GB", gpu: "nvidia", range: [0, 7], examples: ["RTX 2060", "RTX 3050", "RTX 4050 portable", "RTX 3060 portable 6 Go"],
    pick: { daily: ["qwen3.5:4b", ...DAILY_SMALL.slice(2)], reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding", "gpt-oss:20b"], deep: ["qwen4:35b-a3b"] } },
  { id: "nvidia-8", nominal: 8, label: "NVIDIA 8 Go", labelEn: "NVIDIA 8 GB", gpu: "nvidia", range: [7, 9.5], examples: ["RTX 3060 Ti", "RTX 3070", "RTX 4060", "RTX 4060 Ti 8 Go", "RTX 5060", "RTX 5050", "RTX 4070 portable"],
    pick: { daily: DAILY_SMALL, reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding", "gpt-oss:20b"], deep: ["qwen4:35b-a3b"] } },
  { id: "nvidia-12", nominal: 12, label: "NVIDIA 12 Go", labelEn: "NVIDIA 12 GB", gpu: "nvidia", range: [9.5, 14], examples: ["RTX 3060 12 Go", "RTX 3080", "RTX 3080 Ti", "RTX 4070", "RTX 4070 Super", "RTX 5070", "RTX 4080 portable"],
    pick: { daily: DAILY_SMALL, reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding", "gpt-oss:20b"], deep: ["qwen4:35b-a3b"] } },
  { id: "nvidia-16", nominal: 16, label: "NVIDIA 16 Go", labelEn: "NVIDIA 16 GB", gpu: "nvidia", range: [14, 20], examples: ["RTX 4060 Ti 16 Go", "RTX 4070 Ti Super", "RTX 4080", "RTX 4080 Super", "RTX 5060 Ti 16 Go", "RTX 5070 Ti", "RTX 5080", "RTX 4090 portable"],
    pick: { daily: ["gemma4:12b-it-qat", ...DAILY_SMALL], reasoner: ["gpt-oss:20b", "gemma4:26b-a4b-it-qat"], coder: ["qwen3.6:35b-a3b-coding", "gpt-oss:20b"], deep: ["qwen4:35b-a3b"] } },
  { id: "nvidia-24", nominal: 24, label: "NVIDIA 24 Go", labelEn: "NVIDIA 24 GB", gpu: "nvidia", range: [20, 28], examples: ["RTX 3090", "RTX 3090 Ti", "RTX 4090", "RTX 5090 portable"],
    pick: { daily: ["gemma4:26b-a4b-it-qat", "gemma4:12b-it-qat", ...DAILY_SMALL], reasoner: BIG_REASON, coder: BIG_CODE, deep: DEEP } },
  { id: "nvidia-32", nominal: 32, label: "NVIDIA 32 Go et plus", labelEn: "NVIDIA 32 GB and more", gpu: "nvidia", range: [28, 999], examples: ["RTX 5090"],
    pick: { daily: ["gemma4:26b-a4b-it-qat", ...DAILY_SMALL], reasoner: BIG_REASON, coder: BIG_CODE, deep: DEEP } },

  // ── Apple Silicon Mac (M1 to M5, Pro / Max or not): tier = unified memory ──
  { id: "apple-8", nominal: 8, label: "Mac 8 Go", labelEn: "Mac 8 GB", gpu: "apple", range: [0, 12], examples: ["MacBook Air M1/M2/M3 8 Go"],
    pick: { daily: ["qwen3.5:4b", "qwen3.5:2b", "qwen3.5:0.8b"], reasoner: [], coder: [], deep: [] } },
  { id: "apple-16", nominal: 16, label: "Mac 16-18 Go", labelEn: "Mac 16-18 GB", gpu: "apple", range: [12, 20], examples: ["MacBook Air / Pro M3, M4, M5 16 Go", "MacBook Pro M3 Pro 18 Go"],
    pick: { daily: DAILY_SMALL, reasoner: ["gemma4:12b-it-qat"], coder: [], deep: [] } },
  { id: "apple-24", nominal: 24, label: "Mac 24 Go", labelEn: "Mac 24 GB", gpu: "apple", range: [20, 28], examples: ["MacBook Air / Pro M3, M4, M5 24 Go", "MacBook Pro M4 Pro 24 Go"],
    pick: { daily: DAILY_SMALL, reasoner: ["gpt-oss:20b", "gemma4:12b-it-qat"], coder: ["devstral-small-2:24b", "gpt-oss:20b"], deep: [] } },
  { id: "apple-32", nominal: 32, label: "Mac 32-36 Go", labelEn: "Mac 32-36 GB", gpu: "apple", range: [28, 40], examples: ["MacBook Pro M4/M5 32 Go", "MacBook Pro M3 Max / M4 Max 36 Go"],
    pick: { daily: DAILY_SMALL, reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding", "devstral-small-2:24b"], deep: [] } },
  { id: "apple-48", nominal: 48, label: "Mac 48 Go", labelEn: "Mac 48 GB", gpu: "apple", range: [40, 56], examples: ["MacBook Pro M4 Pro / M5 Pro 48 Go", "M4 Max 48 Go"],
    pick: { daily: ["gemma4:26b-a4b-it-qat", ...DAILY_SMALL], reasoner: ["qwen3.8:27b", "gemma4:26b-a4b-it-qat"], coder: ["qwen3.6:35b-a3b-coding", "devstral-small-2:24b"], deep: [] } },
  { id: "apple-64", nominal: 64, label: "Mac 64 Go et plus", labelEn: "Mac 64 GB and more", gpu: "apple", range: [56, 9999], examples: ["MacBook Pro M3/M4/M5 Max 64-128 Go", "Mac Studio"],
    pick: { daily: ["gemma4:26b-a4b-it-qat", ...DAILY_SMALL], reasoner: ["qwen3.8:27b", "gemma4:26b-a4b-it-qat"], coder: ["qwen3.6:35b-a3b-coding"], deep: DEEP } },

  // ── No GPU (CPU only): tier = RAM ──────────────────────────────────────────
  { id: "cpu-small", nominal: 8, label: "Sans GPU, moins de 16 Go de RAM", labelEn: "No GPU, less than 16 GB of RAM", gpu: "none", range: [0, 16], examples: ["PC portable sans carte graphique"],
    pick: { daily: ["qwen3.5:2b", "qwen3.5:0.8b"], reasoner: [], coder: [], deep: [] } },
  { id: "cpu-32", nominal: 32, label: "Sans GPU, 16 à 48 Go de RAM", labelEn: "No GPU, 16 to 48 GB of RAM", gpu: "none", range: [16, 48], examples: ["PC de bureau sans carte graphique"],
    pick: { daily: ["qwen3.5:4b", "qwen3.5:2b"], reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding", "gpt-oss:20b"], deep: [] } },
  { id: "cpu-64", nominal: 64, label: "Sans GPU, 48 Go de RAM et plus", labelEn: "No GPU, 48 GB of RAM and more", gpu: "none", range: [48, 99999], examples: ["Serveur, station de travail"],
    pick: { daily: ["qwen3.5:4b", "qwen3.5:2b"], reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding"], deep: ["qwen4:35b-a3b"] } },
];

/** Quantity that places the machine within the tiers of its type. */
const measure = (hw: Hardware) => (hw.gpu === "none" ? hw.ramGb : hw.vramGb);

/** The machine's preset (the tier for its GPU type). Pure, tested. */
export function presetFor(hw: Hardware): Preset {
  const list = PRESETS.filter((p) => p.gpu === hw.gpu);
  const v = measure(hw);
  return list.find((p) => v >= p.range[0] && v < p.range[1]) ?? list[list.length - 1];
}

/** Does the everyday model fit ENTIRELY (GPU, unified memory, or RAM without a GPU)? */
function fitsWhole(hw: Hardware, gb: number): boolean {
  const budget =
    hw.gpu === "nvidia" ? hw.vramGb - VRAM_RESERVE_GB : hw.gpu === "apple" ? hw.vramGb * APPLE_GPU_SHARE : hw.ramGb - ramReserve(hw.ramGb);
  return gb + EMBED_GB <= budget;
}

/** Can a big model run? NVIDIA: MoE in VRAM + RAM; Mac: in unified memory; CPU: in RAM. */
function fitsBig(hw: Hardware, id: string): boolean {
  const need = NEEDS[id];
  if (!need) return false;
  if (hw.gpu === "nvidia") {
    const vram = hw.vramGb - VRAM_RESERVE_GB;
    if (need.gb32k + EMBED_GB <= vram) return true; // fits entirely
    return !!need.moe && vram >= MOE_MIN_VRAM_GB && need.gb32k + EMBED_GB <= vram + Math.max(0, hw.ramGb - ramReserve(hw.ramGb));
  }
  return fitsWhole(hw, need.gb32k);
}

/**
 * How a model runs on this machine, for the library label. Pure, tested.
 * - whole: fits entirely (graphics card, Mac memory, or RAM without a GPU);
 * - spill: MoE spilling into RAM on NVIDIA, fine;
 * - slow: dense model spilling into RAM, very slow;
 * - too-big: doesn't fit.
 * Outside NEEDS, `fallbackGb` (file size) gives an estimate.
 */
export type Fit = "whole" | "spill" | "slow" | "too-big";
export function fitFor(hw: Hardware, id: string, fallbackGb?: number, fallbackMoe = false): Fit | undefined {
  const known = NEEDS[id];
  // Not measured: file weight + ~20 % (context cache, buffers)
  const need = known ?? (fallbackGb ? { gb32k: fallbackGb * 1.2, moe: fallbackMoe } : undefined);
  if (!need) return undefined;
  if (fitsWhole(hw, need.gb32k)) return "whole";
  if (hw.gpu !== "nvidia") return "too-big";
  const vram = hw.vramGb - VRAM_RESERVE_GB;
  const total = vram + Math.max(0, hw.ramGb - ramReserve(hw.ramGb));
  if (need.gb32k + EMBED_GB > total) return "too-big";
  return need.moe && vram >= MOE_MIN_VRAM_GB ? "spill" : "slow";
}

/**
 * Which machine a model is made for (#27), computed from the presets: the smallest NVIDIA card and
 * the smallest Mac where it fits ENTIRELY, and for a MoE the smallest NVIDIA card where it runs spilling
 * into RAM (with 32 GB of RAM). Memory in GB, the preset's nominal; missing = no preset in the family.
 */
export type Suits = { nvidia?: number; apple?: number; nvidiaSpill?: number };
export function suitsFor(id: string, fallbackGb?: number, fallbackMoe = false): Suits {
  const out: Suits = {};
  const sorted = [...PRESETS].sort((a, b) => a.nominal - b.nominal);
  for (const p of sorted) {
    if (p.gpu === "none") continue;
    const hw: Hardware = { gpu: p.gpu, vramGb: p.nominal, ramGb: p.gpu === "apple" ? p.nominal : 32 };
    const fit = fitFor(hw, id, fallbackGb, fallbackMoe);
    if (fit === "whole" && out[p.gpu] === undefined) out[p.gpu] = p.nominal;
    if (p.gpu === "nvidia" && fit === "spill" && out.nvidiaSpill === undefined) out.nvidiaSpill = p.nominal;
  }
  if (out.nvidiaSpill !== undefined && out.nvidia !== undefined && out.nvidiaSpill >= out.nvidia) delete out.nvidiaSpill;
  return out;
}

export type Profile = {
  preset: string;
  /** Tier shown (e.g. "NVIDIA 12 Go"), and in English. */
  tier: string;
  tierEn: string;
  /** Example machines of the tier. */
  cards: string[];
  hardware: Hardware;
  /** Preset forced by the user instead of the detected tier. */
  forced: boolean;
  contextTokens: 16384 | 32768;
  daily: string;
  reasoner?: string;
  coder?: string;
  deep?: string;
  /** Model chosen for each mode. */
  modes: Record<Exclude<ModeId, "auto">, string>;
  /** Pack to download: one model per role + embeddings. */
  pack: string[];
  /** Notes to show, as keys translated by the interface (lib/i18n.ts, "note.*"). */
  notes: ProfileNote[];
};

export type ProfileNote = { key: "ctx16k" | "tiny" | "cpu" | "forcedOther" | "noDeep"; vars?: Record<string, string | number> };

/** Picks a machine's models (the tier's preset, or a forced preset). Pure, tested. */
export function chooseProfile(real: Hardware, forcedPreset?: string): Profile {
  const forcedP = forcedPreset ? PRESETS.find((p) => p.id === forcedPreset) : undefined;
  // Forced preset: compute for a typical machine of that tier (the real one stays displayed)
  const hw: Hardware = forcedP
    ? forcedP.gpu === "none"
      ? { gpu: "none", vramGb: 0, ramGb: forcedP.nominal }
      : { gpu: forcedP.gpu, gpuName: real.gpuName, vramGb: forcedP.nominal, ramGb: forcedP.gpu === "apple" ? forcedP.nominal : real.ramGb }
    : real;
  const preset = forcedP ?? presetFor(hw);
  const notes: ProfileNote[] = [];
  let contextTokens: 16384 | 32768 = 32768;

  // Everyday: each candidate in order, at 32k then at 16k (a 9B at 16k beats a 4B at 32k);
  // guaranteed fallback to the smallest
  let daily: string | undefined;
  for (const id of preset.pick.daily) {
    const need = NEEDS[id];
    if (!need) continue;
    if (fitsWhole(hw, need.gb32k)) {
      daily = id;
      break;
    }
    if (need.gb16k && fitsWhole(hw, need.gb16k)) {
      daily = id;
      contextTokens = 16384;
      notes.push({ key: "ctx16k", vars: { model: id } });
      break;
    }
  }
  if (!daily) {
    daily = "qwen3.5:0.8b";
    contextTokens = 16384;
    notes.push({ key: "tiny" });
  }
  if (hw.gpu === "none") notes.push({ key: "cpu" });
  if (forcedP && forcedP.gpu !== real.gpu) notes.push({ key: "forcedOther", vars: { preset: forcedP.id } });

  const pick = (role: Exclude<Role, "daily">) => preset.pick[role].find((id) => id !== daily && fitsBig(hw, id));
  const reasoner = pick("reasoner");
  const coder = pick("coder");
  const deep = pick("deep");
  if (!deep && hw.gpu === "nvidia" && preset.pick.deep.length) notes.push({ key: "noDeep" });

  const modes: Profile["modes"] = {
    rapide: daily,
    polyvalent: daily,
    code: daily,
    web: daily,
    reflechi: reasoner ?? daily,
    code_plus: coder ?? reasoner ?? daily,
    deep: deep ?? reasoner ?? coder ?? daily,
  };
  const pack = [...new Set([...Object.values(modes), "embeddinggemma"])];
  return {
    preset: preset.id,
    tier: preset.label,
    tierEn: preset.labelEn,
    cards: preset.examples,
    hardware: real,
    forced: !!forcedP,
    contextTokens,
    daily,
    reasoner,
    coder,
    deep,
    modes,
    pack,
    notes,
  };
}

/** Example machines of the tier (display). Pure. */
export function cardsFor(hw: Hardware): { tier: string; cards: string[] } {
  const p = presetFor(hw);
  return { tier: p.label, cards: p.examples };
}

/**
 * Roles grouped by model, in order (everyday first): a model serving three roles
 * shows only once on screen ("Gemma 4 12B: reasoning, big code, research"). Pure, tested.
 */
export function rolesByModel(p: Pick<Profile, "daily" | "modes">): { id: string; roles: Role[] }[] {
  const order: [Role, string][] = [
    ["daily", p.daily],
    ["reasoner", p.modes.reflechi],
    ["coder", p.modes.code_plus],
    ["deep", p.modes.deep],
  ];
  const out: { id: string; roles: Role[] }[] = [];
  for (const [role, id] of order) {
    const found = out.find((o) => o.id === id);
    if (found) found.roles.push(role);
    else out.push({ id, roles: [role] });
  }
  return out;
}
