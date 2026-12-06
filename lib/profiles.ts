/**
 * Profil matériel (#18) : quels modèles pour quelle machine. Liste choisie à la main (catalogue),
 * pas de découverte dynamique : la taille d'un modèle ne dit rien de sa qualité (outils, français).
 *
 * Deux niveaux :
 * - modèle du quotidien : doit tenir ENTIER en VRAM (avec son contexte et les embeddings), sinon
 *   tout devient lent ; sert Rapide, Polyvalent, Code, Web, l'éclaireur et l'aiguillage ;
 * - gros modèles : MoE seulement (une petite partie travaille à chaque jeton), ils peuvent déborder
 *   en RAM ; un par usage (raisonnement, code, recherche approfondie) si la machine les porte.
 * Apple Silicon : mémoire unifiée, ~70 % utilisable par le GPU, rien ne « déborde » (#20).
 * Toutes les fonctions sont pures et testées.
 */
import type { ModeId } from "./catalog";

export type Hardware = {
  gpu: "nvidia" | "apple" | "none";
  gpuName?: string;
  /** VRAM totale (NVIDIA) ou mémoire unifiée (Apple), en Go. */
  vramGb: number;
  /** RAM utilisable par Ollama (vue du container : limite WSL / Docker), en Go. */
  ramGb: number;
};

type Need = {
  id: string;
  /** Mémoire occupée avec 32k de contexte (cache KV q8_0), en Go — mesurée avec `ollama ps` sur RTX 4070 Super. */
  gb32k: number;
  /** Idem avec 16k de contexte (cartes de 8 Go). */
  gb16k?: number;
  /** MoE : peut tourner en partie en RAM, à condition d'avoir au moins `minVramGb` sur le GPU. */
  moe?: { minVramGb: number };
};

/** Besoins des modèles du catalogue (tailles mémoire réelles, pas les fichiers seuls). */
export const NEEDS: Record<string, Need> = {
  "qwen3.5:4b": { id: "qwen3.5:4b", gb32k: 3.8, gb16k: 3.4 },
  "qwen3.5:9b": { id: "qwen3.5:9b", gb32k: 6.2, gb16k: 5.6 },
  "gemma4:26b-a4b-it-qat": { id: "gemma4:26b-a4b-it-qat", gb32k: 17.5, moe: { minVramGb: 6 } },
  "qwen3.6:35b-a3b-coding": { id: "qwen3.6:35b-a3b-coding", gb32k: 24, moe: { minVramGb: 8 } },
  "qwen4:35b-a3b": { id: "qwen4:35b-a3b", gb32k: 38, moe: { minVramGb: 8 } },
};

export const EMBED_GB = 0.7;
/** VRAM gardée pour le système et l'affichage (Windows, navigateur…). */
export const VRAM_RESERVE_GB = 1.4;
/** RAM gardée pour le système, l'interface et le cache disque. */
export const RAM_RESERVE_GB = 6;
/** Part de la mémoire unifiée d'un Mac que le GPU peut utiliser. */
export const APPLE_GPU_SHARE = 0.7;

export type Profile = {
  /** Palier affiché (ex. « NVIDIA 12 Go »). */
  tier: string;
  /** Cartes de ce palier, pour l'affichage et la doc. */
  cards: string[];
  hardware: Hardware;
  contextTokens: 16384 | 32768;
  daily: string;
  reasoner?: string;
  coder?: string;
  deep?: string;
  /** Modèle choisi pour chaque mode (le reste du réglage du mode ne change pas). */
  modes: Record<Exclude<ModeId, "auto">, string>;
  /** Pack à télécharger : un modèle par usage + embeddings. */
  pack: string[];
  notes: string[];
};

/** Cartes NVIDIA par palier de VRAM (affichage). */
export function cardsFor(hw: Hardware): { tier: string; cards: string[] } {
  if (hw.gpu === "apple") return { tier: `Apple Silicon ${Math.round(hw.vramGb)} Go unifiés`, cards: [hw.gpuName ?? "Mac Apple Silicon"] };
  if (hw.gpu === "none") return { tier: "Sans GPU", cards: [] };
  const v = hw.vramGb;
  if (v < 7) return { tier: "NVIDIA 6 Go", cards: ["RTX 2060", "RTX 3050", "GTX 1660"] };
  if (v < 9.5) return { tier: "NVIDIA 8 Go", cards: ["RTX 3060 Ti", "RTX 3070", "RTX 4060", "RTX 5060"] };
  if (v < 14) return { tier: "NVIDIA 12 Go", cards: ["RTX 3060 12 Go", "RTX 3080", "RTX 4070", "RTX 4070 Super", "RTX 5070"] };
  if (v < 20) return { tier: "NVIDIA 16 Go", cards: ["RTX 4060 Ti 16 Go", "RTX 4070 Ti Super", "RTX 4080", "RTX 5060 Ti", "RTX 5070 Ti", "RTX 5080"] };
  if (v < 28) return { tier: "NVIDIA 24 Go", cards: ["RTX 3090", "RTX 4090"] };
  return { tier: "NVIDIA 32 Go+", cards: ["RTX 5090"] };
}

/** Un modèle tient-il ENTIER sur le GPU (avec les embeddings) ? */
function fitsGpu(hw: Hardware, gb: number): boolean {
  if (hw.gpu === "none") return false;
  const budget = hw.gpu === "apple" ? hw.vramGb * APPLE_GPU_SHARE : hw.vramGb - VRAM_RESERVE_GB;
  return gb + EMBED_GB <= budget;
}

/** Un gros modèle MoE peut-il tourner (GPU + RAM sur NVIDIA, mémoire unifiée sur Mac) ? */
function fitsBig(hw: Hardware, need: Need): boolean {
  if (hw.gpu === "apple") return need.gb32k + EMBED_GB <= hw.vramGb * APPLE_GPU_SHARE;
  if (hw.gpu !== "nvidia" || !need.moe) return false;
  const vram = hw.vramGb - VRAM_RESERVE_GB;
  if (vram < need.moe.minVramGb) return false;
  return need.gb32k + EMBED_GB <= vram + Math.max(0, hw.ramGb - RAM_RESERVE_GB);
}

/** Choisit les modèles d'une machine. Pure, testée. */
export function chooseProfile(hw: Hardware): Profile {
  const notes: string[] = [];
  const { tier, cards } = cardsFor(hw);
  let contextTokens: 16384 | 32768 = 32768;

  // Modèle du quotidien : le meilleur qui tient entier sur le GPU
  let daily: string;
  const big26 = NEEDS["gemma4:26b-a4b-it-qat"];
  if (fitsGpu(hw, big26.gb32k)) daily = big26.id;
  else if (fitsGpu(hw, NEEDS["qwen3.5:9b"].gb32k)) daily = "qwen3.5:9b";
  else if (fitsGpu(hw, NEEDS["qwen3.5:9b"].gb16k!)) {
    daily = "qwen3.5:9b";
    contextTokens = 16384;
    notes.push("Contexte réduit à 16k jetons pour que le 9B tienne entier sur le GPU.");
  } else if (fitsGpu(hw, NEEDS["qwen3.5:4b"].gb32k)) daily = "qwen3.5:4b";
  else {
    daily = "qwen3.5:4b";
    contextTokens = 16384;
    notes.push(hw.gpu === "none" ? "Pas de GPU : tout tourne sur le CPU, les réponses seront lentes." : "VRAM très limitée : petit modèle et contexte réduit.");
  }

  // Gros modèles : un par usage, s'ils tiennent
  const reasoner = big26.id !== daily && fitsBig(hw, big26) ? big26.id : undefined;
  const coder = fitsBig(hw, NEEDS["qwen3.6:35b-a3b-coding"]) ? "qwen3.6:35b-a3b-coding" : undefined;
  const deep = fitsBig(hw, NEEDS["qwen4:35b-a3b"]) ? "qwen4:35b-a3b" : undefined;
  if (!deep && hw.gpu === "nvidia" && hw.vramGb >= 8) notes.push("Recherche approfondie sans qwen4 : il faut ~40 Go de RAM accessible (WSL : voir .wslconfig).");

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
  return { tier, cards, hardware: hw, contextTokens, daily, reasoner, coder, deep, modes, pack, notes };
}
