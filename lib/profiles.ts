/**
 * Profils matériels et presets (#18) : quels modèles pour quelle machine.
 *
 * Liste fixe, choisie à la main d'après la bibliothèque Ollama (tailles vérifiées sur le registre,
 * capacités lues sur ollama.com/library, décembre 2026) : la taille d'un modèle ne dit rien de sa
 * qualité, on ne choisit donc pas au hasard. Chaque preset (palier de VRAM, de mémoire unifiée ou de
 * RAM) donne, par rôle, des candidats par ordre de préférence ; le premier qui tient est pris.
 *
 * Rôles :
 * - quotidien : doit tenir ENTIER sur le GPU (avec son contexte et les embeddings), sinon tout est
 *   lent ; sert Rapide, Polyvalent, Code, Web, l'éclaireur et l'aiguillage d'Auto ;
 * - réflexion, code, recherche approfondie : gros modèles ; sur NVIDIA, seuls les MoE (une petite
 *   partie travaille à chaque jeton) peuvent déborder en RAM ;
 * - Mac : mémoire unifiée, ~70 % utilisable par le GPU, rien ne déborde ;
 * - sans GPU : tout sur le CPU ; les MoE y restent les plus rapides.
 * Il y a toujours au moins un modèle (repli : qwen3.5:0.8b). Fonctions pures et testées.
 */
import type { ModeId } from "./catalog";

export type Hardware = {
  gpu: "nvidia" | "apple" | "none";
  gpuName?: string;
  /** VRAM (NVIDIA) ou mémoire unifiée (Apple), en Go ; 0 sans GPU. */
  vramGb: number;
  /** RAM utilisable par Ollama (vue du container : limite WSL / Docker), en Go. */
  ramGb: number;
};

type Need = {
  /** Mémoire occupée avec 32k de contexte (cache KV q8_0), en Go ; mesurée avec `ollama ps` quand c'est noté. */
  gb32k: number;
  /** Idem avec 16k (petites cartes). */
  gb16k?: number;
  /** Mixture-of-Experts : peut tourner en partie en RAM (NVIDIA) et reste rapide sur CPU. */
  moe?: boolean;
};

/** Besoins mémoire. Fichiers vérifiés sur le registre Ollama ; + cache de contexte estimé. */
export const NEEDS: Record<string, Need> = {
  "qwen3.5:0.8b": { gb32k: 1.7, gb16k: 1.5 },
  "qwen3.5:2b": { gb32k: 3.1, gb16k: 2.9 },
  "qwen3.5:4b": { gb32k: 3.8, gb16k: 3.4 }, // mesuré
  "qwen3.5:9b": { gb32k: 6.2, gb16k: 5.6 }, // mesuré
  "gemma4:12b-it-qat": { gb32k: 7.6, gb16k: 7.3 }, // mesuré
  "gpt-oss:20b": { gb32k: 14.6, moe: true },
  "gemma4:26b-a4b-it-qat": { gb32k: 17.5, moe: true },
  "devstral-small-2:24b": { gb32k: 17.2 },
  "qwen3.8:27b": { gb32k: 19.5 },
  "qwen3.6:35b-a3b-coding": { gb32k: 24, moe: true },
  "qwen4:35b-a3b": { gb32k: 38, moe: true },
  // Estimés (#27), à mesurer avec `ollama ps` une fois installés : poids + cache de contexte.
  "mimo-v2.6:9b": { gb32k: 6.2, gb16k: 5.6 }, // même base que qwen3.5:9b
  "glm-4.7-flash": { gb32k: 21.5, moe: true },
  "inkling-2-mini:26b-a5b": { gb32k: 21, moe: true },
  "nemotron-3.5-lightning:30b": { gb32k: 20.5, moe: true },
};

export const EMBED_GB = 0.7;
/** VRAM gardée pour le système et l'affichage (Windows, navigateur…). */
export const VRAM_RESERVE_GB = 1.4;
/** RAM gardée pour le système, l'interface et le cache disque. */
export const RAM_RESERVE_GB = 6;
/** Part de la mémoire unifiée d'un Mac que le GPU peut utiliser. */
export const APPLE_GPU_SHARE = 0.7;
/** RAM gardée pour le système : 35 % sur les petites machines, au plus RAM_RESERVE_GB. */
const ramReserve = (ramGb: number) => Math.min(RAM_RESERVE_GB, ramGb * 0.35);
/** VRAM minimale pour faire tourner un MoE à cheval GPU + RAM. */
const MOE_MIN_VRAM_GB = 5;

export type Role = "daily" | "reasoner" | "coder" | "deep";

export type Preset = {
  id: string;
  label: string;
  /** Nom affiché en anglais (#23). */
  labelEn: string;
  gpu: Hardware["gpu"];
  /** Bornes [min, max[ en Go : VRAM (NVIDIA), mémoire unifiée (Apple) ou RAM (sans GPU). */
  range: [number, number];
  /** Exemples de machines, pour l'affichage et la doc. */
  examples: string[];
  /** Mémoire type du palier (Go) : utilisée quand l'utilisateur impose ce preset. */
  nominal: number;
  /** Candidats par rôle, du meilleur au plus modeste. */
  pick: Record<Role, string[]>;
};

const DAILY_SMALL = ["qwen3.5:9b", "qwen3.5:4b", "qwen3.5:2b", "qwen3.5:0.8b"];
const BIG_REASON = ["qwen3.8:27b", "gemma4:26b-a4b-it-qat", "gpt-oss:20b", "gemma4:12b-it-qat"];
const BIG_CODE = ["qwen3.6:35b-a3b-coding", "devstral-small-2:24b", "gpt-oss:20b"];
const DEEP = ["qwen4:35b-a3b", "qwen3.6:35b-a3b-coding", "gemma4:26b-a4b-it-qat", "gpt-oss:20b"];

export const PRESETS: Preset[] = [
  // ── NVIDIA (Windows et Linux) : palier = VRAM ──────────────────────────────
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

  // ── Mac Apple Silicon (M1 à M5, Pro / Max ou non) : palier = mémoire unifiée ──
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

  // ── Sans GPU (CPU seul) : palier = RAM ─────────────────────────────────────
  { id: "cpu-small", nominal: 8, label: "Sans GPU, moins de 16 Go de RAM", labelEn: "No GPU, less than 16 GB of RAM", gpu: "none", range: [0, 16], examples: ["PC portable sans carte graphique"],
    pick: { daily: ["qwen3.5:2b", "qwen3.5:0.8b"], reasoner: [], coder: [], deep: [] } },
  { id: "cpu-32", nominal: 32, label: "Sans GPU, 16 à 48 Go de RAM", labelEn: "No GPU, 16 to 48 GB of RAM", gpu: "none", range: [16, 48], examples: ["PC de bureau sans carte graphique"],
    pick: { daily: ["qwen3.5:4b", "qwen3.5:2b"], reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding", "gpt-oss:20b"], deep: [] } },
  { id: "cpu-64", nominal: 64, label: "Sans GPU, 48 Go de RAM et plus", labelEn: "No GPU, 48 GB of RAM and more", gpu: "none", range: [48, 99999], examples: ["Serveur, station de travail"],
    pick: { daily: ["qwen3.5:4b", "qwen3.5:2b"], reasoner: ["gemma4:26b-a4b-it-qat", "gpt-oss:20b"], coder: ["qwen3.6:35b-a3b-coding"], deep: ["qwen4:35b-a3b"] } },
];

/** Grandeur qui situe la machine dans les paliers de son type. */
const measure = (hw: Hardware) => (hw.gpu === "none" ? hw.ramGb : hw.vramGb);

/** Preset de la machine (le palier de son type de GPU). Pure, testée. */
export function presetFor(hw: Hardware): Preset {
  const list = PRESETS.filter((p) => p.gpu === hw.gpu);
  const v = measure(hw);
  return list.find((p) => v >= p.range[0] && v < p.range[1]) ?? list[list.length - 1];
}

/** Le modèle du quotidien tient-il ENTIER (GPU, mémoire unifiée, ou RAM sans GPU) ? */
function fitsWhole(hw: Hardware, gb: number): boolean {
  const budget =
    hw.gpu === "nvidia" ? hw.vramGb - VRAM_RESERVE_GB : hw.gpu === "apple" ? hw.vramGb * APPLE_GPU_SHARE : hw.ramGb - ramReserve(hw.ramGb);
  return gb + EMBED_GB <= budget;
}

/** Un gros modèle peut-il tourner ? NVIDIA : MoE en VRAM + RAM ; Mac : dans la mémoire unifiée ; CPU : dans la RAM. */
function fitsBig(hw: Hardware, id: string): boolean {
  const need = NEEDS[id];
  if (!need) return false;
  if (hw.gpu === "nvidia") {
    const vram = hw.vramGb - VRAM_RESERVE_GB;
    if (need.gb32k + EMBED_GB <= vram) return true; // tient entier
    return !!need.moe && vram >= MOE_MIN_VRAM_GB && need.gb32k + EMBED_GB <= vram + Math.max(0, hw.ramGb - ramReserve(hw.ramGb));
  }
  return fitsWhole(hw, need.gb32k);
}

/**
 * Comment un modèle tourne sur cette machine, pour l'étiquette de la bibliothèque. Pure, testée.
 * - whole : tient entier (carte graphique, mémoire du Mac, ou RAM sans GPU) ;
 * - spill : MoE qui déborde en RAM sur NVIDIA, correct ;
 * - slow : modèle dense qui déborde en RAM, très lent ;
 * - too-big : ne tient pas.
 * Hors de NEEDS, `fallbackGb` (taille du fichier) donne une estimation.
 */
export type Fit = "whole" | "spill" | "slow" | "too-big";
export function fitFor(hw: Hardware, id: string, fallbackGb?: number, fallbackMoe = false): Fit | undefined {
  const known = NEEDS[id];
  // Sans mesure : poids du fichier + ~20 % (cache de contexte, tampons)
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
 * Pour quelle machine un modèle est fait (#27), calculé à partir des presets : la plus petite carte NVIDIA et
 * le plus petit Mac où il tient ENTIER, et pour un MoE la plus petite carte NVIDIA où il tourne en débordant
 * en RAM (avec 32 Go de RAM). Mémoire en Go, nominale du preset ; absent = aucun preset de la famille.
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
  /** Palier affiché (ex. « NVIDIA 12 Go »), et en anglais. */
  tier: string;
  tierEn: string;
  /** Exemples de machines du palier. */
  cards: string[];
  hardware: Hardware;
  /** Preset imposé par l'utilisateur au lieu du palier détecté. */
  forced: boolean;
  contextTokens: 16384 | 32768;
  daily: string;
  reasoner?: string;
  coder?: string;
  deep?: string;
  /** Modèle choisi pour chaque mode. */
  modes: Record<Exclude<ModeId, "auto">, string>;
  /** Pack à télécharger : un modèle par rôle + embeddings. */
  pack: string[];
  /** Remarques à afficher, en clés traduites par l'interface (lib/i18n.ts, « note.* »). */
  notes: ProfileNote[];
};

export type ProfileNote = { key: "ctx16k" | "tiny" | "cpu" | "forcedOther" | "noDeep"; vars?: Record<string, string | number> };

/** Choisit les modèles d'une machine (preset du palier, ou preset imposé). Pure, testée. */
export function chooseProfile(real: Hardware, forcedPreset?: string): Profile {
  const forcedP = forcedPreset ? PRESETS.find((p) => p.id === forcedPreset) : undefined;
  // Preset imposé : on calcule pour une machine type de ce palier (la vraie reste affichée)
  const hw: Hardware = forcedP
    ? forcedP.gpu === "none"
      ? { gpu: "none", vramGb: 0, ramGb: forcedP.nominal }
      : { gpu: forcedP.gpu, gpuName: real.gpuName, vramGb: forcedP.nominal, ramGb: forcedP.gpu === "apple" ? forcedP.nominal : real.ramGb }
    : real;
  const preset = forcedP ?? presetFor(hw);
  const notes: ProfileNote[] = [];
  let contextTokens: 16384 | 32768 = 32768;

  // Quotidien : chaque candidat dans l'ordre, à 32k puis à 16k (un 9B à 16k vaut mieux qu'un 4B à 32k) ;
  // repli garanti sur le plus petit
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

/** Exemples de machines du palier (affichage). Pure. */
export function cardsFor(hw: Hardware): { tier: string; cards: string[] } {
  const p = presetFor(hw);
  return { tier: p.label, cards: p.examples };
}

/**
 * Les rôles regroupés par modèle, dans l'ordre (quotidien d'abord) : un modèle qui sert trois rôles
 * n'apparaît qu'une fois à l'écran (« Gemma 4 12B : réfléchir, gros code, recherches »). Pure, testée.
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
