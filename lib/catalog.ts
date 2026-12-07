/**
 * Catalog of recommended models and usage modes. Pure data, shared by client and server.
 *
 * Picks for an RTX 4070 Super (12 GB of VRAM), December 2026, free models (Apache 2.0 / Gemma):
 * speed comes from a model that fits ENTIRELY in VRAM (weights + context cache). Beyond that, Ollama
 * splits between GPU and RAM: smarter, but much slower. Sizes are those
 * from ollama.com (default quantization).
 */

export type Capability = "tools" | "thinking" | "vision" | "code" | "embed";

export type CatalogModel = {
  id: string; // exact Ollama tag
  label: string;
  vendor: string;
  sizeGb: number; // download size ≈ weight in memory
  params: string;
  context: string;
  caps: Capability[];
  blurb: string;
  /** The same text in English (#23), shown when the interface is in English. */
  blurbEn: string;
  /** Modes it's suggested for (#27): a recommendation, not a truth; everyone chooses. */
  suggested?: ModeId[];
  /** Highlighted in the manager (installed by "the whole recommended pack"). */
  recommended?: boolean;
};

export const CATALOG: CatalogModel[] = [
  {
    id: "qwen3.5:9b",
    label: "Qwen 3.5 9B",
    vendor: "Alibaba",
    sizeGb: 6.6,
    params: "9B dense",
    context: "256k",
    caps: ["tools", "thinking", "vision", "code"],
    suggested: ["rapide", "polyvalent", "code", "web"],
    blurb: "Le meilleur rapport qualité/vitesse sur 12 Go : code, web, outils, réflexion activable. Modèle par défaut.",
    blurbEn: "The best quality/speed balance on 12 GB: code, web, tools, optional thinking. Default model.",
    recommended: true,
  },
  {
    id: "qwen3.5:4b",
    label: "Qwen 3.5 4B",
    vendor: "Alibaba",
    sizeGb: 3.3,
    params: "4B dense",
    context: "256k",
    caps: ["tools", "thinking", "vision"],
    suggested: ["rapide", "polyvalent"],
    blurb: "Le plus léger : modèle du quotidien des cartes de 6 Go et des machines sans GPU. Sait appeler les outils.",
    blurbEn: "The lightest: everyday model for 6 GB cards and machines without a GPU. Can use tools.",
  },
  {
    id: "embeddinggemma",
    label: "EmbeddingGemma",
    vendor: "Google",
    sizeGb: 0.6,
    params: "300M",
    context: "2k",
    caps: ["embed"],
    blurb: "Embeddings pour la mémoire et la recherche sémantique dans l'historique. Indispensable, minuscule.",
    blurbEn: "Embeddings for memory and for searching your history by meaning. Essential, tiny.",
    recommended: true,
  },
  {
    id: "qwen3.6:35b-a3b-coding",
    label: "Qwen 3.6 35B-A3B Coding",
    vendor: "Alibaba",
    sizeGb: 23,
    params: "35B MoE · 3B actifs",
    context: "256k",
    caps: ["tools", "thinking", "code"],
    suggested: ["code_plus", "code"],
    blurb: "Spécialiste code, bien plus fort que les 9B. MoE : seuls 3B travaillent par jeton, donc rapide malgré la taille (~48 jetons/s mesurés). Mode Code+.",
    blurbEn: "Code specialist, much stronger than the 9B models. MoE: only 3B work per token, so it's fast despite its size (~48 tokens/s measured). Code+ mode.",
    recommended: true,
  },
  {
    id: "gemma4:26b-a4b-it-qat",
    label: "Gemma 4 26B-A4B (QAT)",
    vendor: "Google",
    sizeGb: 16,
    params: "26B MoE · 4B actifs",
    context: "256k",
    caps: ["tools", "thinking", "vision"],
    suggested: ["reflechi", "polyvalent"],
    blurb: "Raisonnement et synthèse de haut niveau. MoE : presque aussi rapide qu'un 12B (~49 jetons/s mesurés) pour un modèle bien plus gros. Mode Réfléchi.",
    blurbEn: "High-level reasoning and synthesis. MoE: almost as fast as a 12B (~49 tokens/s measured) for a much bigger model. Reasoning mode.",
    recommended: true,
  },
  {
    id: "qwen4:35b-a3b",
    label: "Qwen 4 35B-A3B",
    vendor: "Alibaba",
    sizeGb: 37,
    params: "35B MoE · 3B actifs",
    context: "1M",
    caps: ["tools", "thinking", "vision", "code"],
    suggested: ["deep", "reflechi"],
    blurb: "Le plus fort de la liste (sorti en décembre 2026). Surtout en RAM, donc plus lent (~23 jetons/s mesurés) : Docker/WSL doit disposer d'au moins 40 Go (.wslconfig). Mode Recherche approfondie.",
    blurbEn: "The strongest on the list (released December 2026). Mostly in RAM, so slower (~23 tokens/s measured): Docker/WSL needs at least 40 GB (.wslconfig). Deep research mode.",
    recommended: true,
  },
  {
    id: "qwen3.5:2b",
    label: "Qwen 3.5 2B",
    vendor: "Alibaba",
    sizeGb: 2.7,
    params: "2B dense",
    context: "256k",
    caps: ["tools", "thinking", "vision"],
    suggested: ["rapide"],
    blurb: "Très léger : pour les machines sans carte graphique ou avec peu de mémoire. Questions simples, résumés.",
    blurbEn: "Very light: for machines without a graphics card or with little memory. Simple questions, summaries.",
  },
  {
    id: "qwen3.5:0.8b",
    label: "Qwen 3.5 0.8B",
    vendor: "Alibaba",
    sizeGb: 1.3,
    params: "0.8B dense",
    context: "256k",
    caps: ["tools", "vision"],
    suggested: ["rapide"],
    blurb: "Le plus petit : dernier recours quand rien d'autre ne tient. Réponses simples uniquement.",
    blurbEn: "The smallest: last resort when nothing else fits. Simple answers only.",
  },
  {
    id: "gemma4:12b-it-qat",
    label: "Gemma 4 12B",
    vendor: "Google",
    sizeGb: 7.2,
    params: "12B dense",
    context: "256k",
    caps: ["tools", "thinking", "vision"],
    suggested: ["polyvalent", "rapide", "web"],
    blurb: "Modèle du quotidien des cartes de 16 Go : plus solide que le 9B, tient entier en mémoire graphique.",
    blurbEn: "Everyday model for 16 GB cards: sturdier than the 9B, fits entirely in graphics memory.",
  },
  {
    id: "gpt-oss:20b",
    label: "gpt-oss 20B",
    vendor: "OpenAI",
    sizeGb: 13.8,
    params: "21B MoE",
    context: "128k",
    caps: ["tools", "thinking", "code"],
    suggested: ["reflechi", "code"],
    blurb: "Raisonnement et outils, rapide pour sa taille. Pour réfléchir sur les cartes de 16 Go et les Mac de 24 Go.",
    blurbEn: "Reasoning and tools, fast for its size. For thinking on 16 GB cards and 24 GB Macs.",
  },
  {
    id: "devstral-small-2:24b",
    label: "Devstral Small 2 24B",
    vendor: "Mistral",
    sizeGb: 15.2,
    params: "24B dense",
    context: "384k",
    caps: ["tools", "vision", "code"],
    suggested: ["code_plus", "code"],
    blurb: "Spécialiste des projets de code : explorer, modifier plusieurs fichiers. Pour coder sur les Mac de 24-32 Go.",
    blurbEn: "Specialist for code projects: exploring, editing several files. For coding on 24-32 GB Macs.",
  },
  {
    id: "qwen3.8:27b",
    label: "Qwen 3.8 27B",
    vendor: "Alibaba",
    sizeGb: 17.7,
    params: "27B dense",
    context: "256k",
    caps: ["tools", "thinking", "vision", "code"],
    suggested: ["reflechi", "code_plus", "deep"],
    blurb: "Très bon en raisonnement, code et tâches longues. Pour réfléchir sur les cartes de 24 Go et plus, et les Mac de 48 Go et plus.",
    blurbEn: "Very good at reasoning, code and long tasks. For thinking on 24 GB cards and up, and 48 GB Macs and up.",
  },
  // ── Optional, added on 6 December 2026 (#27): not in the per-machine setups. Sizes and capabilities
  //    checked on ollama.com; scores announced by the vendors, not yet measured on our machines.
  {
    id: "mimo-v2.6:9b",
    label: "MiMo v2.6 9B",
    vendor: "Xiaomi",
    sizeGb: 6.6,
    params: "9B dense",
    context: "256k",
    caps: ["tools", "thinking", "vision", "code"],
    suggested: ["rapide", "polyvalent", "code", "web"],
    blurb: "Qwen 3.5 9B retravaillé par Xiaomi pour les outils et le code (meilleur selon Xiaomi). Même taille, même vitesse : à essayer à la place du 9B.",
    blurbEn: "Qwen 3.5 9B reworked by Xiaomi for tools and code (better according to Xiaomi). Same size, same speed: worth trying instead of the 9B.",
  },
  {
    id: "glm-4.7-flash",
    label: "GLM 4.7 Flash",
    vendor: "Z.ai",
    sizeGb: 19,
    params: "30B MoE · 3B actifs",
    context: "198k",
    caps: ["tools", "thinking", "code"],
    suggested: ["code_plus", "reflechi", "web"],
    blurb: "MoE rapide pour sa taille, très bon avec les outils (selon Z.ai, nettement devant gpt-oss 20B). Pour réfléchir ou coder.",
    blurbEn: "Fast MoE for its size, very good with tools (well ahead of gpt-oss 20B according to Z.ai). For reasoning or coding.",
  },
  {
    id: "inkling-2-mini:26b-a5b",
    label: "Inkling 2 mini",
    vendor: "Thinking Machines",
    sizeGb: 19,
    params: "26B MoE · 5B actifs",
    context: "1M",
    caps: ["tools", "thinking", "vision", "code"],
    suggested: ["deep", "code_plus", "reflechi"],
    blurb: "Récent, fort en outils et en code, voit les images, très long contexte. Une alternative plus légère aux gros modèles de recherche.",
    blurbEn: "Recent, strong at tools and code, sees images, very long context. A lighter alternative to the big research models.",
  },
  {
    id: "nemotron-3.5-lightning:30b",
    label: "Nemotron 3.5 Lightning",
    vendor: "NVIDIA",
    sizeGb: 19,
    params: "30B MoE · 3B actifs",
    context: "256k",
    caps: ["tools", "thinking"],
    suggested: ["web", "deep"],
    blurb: "Conçu par NVIDIA pour les agents (enchaîner les outils). Qualité pas encore vérifiée de notre côté.",
    blurbEn: "Built by NVIDIA for agents (chaining tools). Quality not checked on our side yet.",
  },
];


export type ModeId = "auto" | "rapide" | "polyvalent" | "reflechi" | "code" | "code_plus" | "web" | "deep";

export type Mode = {
  id: ModeId;
  label: string;
  hint: string;
  /** Name and description in English (#23): display only, the id and the instructions stay. */
  labelEn: string;
  hintEn: string;
  icon: "wand" | "zap" | "sparkles" | "brain" | "code" | "cpu" | "globe" | "telescope";
  model: string;
  think: boolean;
  /** Web tools allowed; "force" = the model must search before answering. */
  web: boolean | "force";
  temperature: number;
  maxToolSteps: number;
  /** Added to the system prompt for this mode. */
  addendum?: string;
};

/**
 * Auto mode (#8): not a real mode, it picks one of the modes below for each message
 * (lib/router.ts). Shown at the top of the list; never in the model settings.
 */
export const AUTO_MODE: Mode = {
  id: "auto",
  label: "Auto",
  hint: "Choisit le mode selon le message",
  labelEn: "Auto",
  hintEn: "Picks the mode based on the message",
  icon: "wand",
  model: "auto",
  think: false,
  web: true,
  temperature: 0.6,
  maxToolSteps: 6,
};

export const DEFAULT_MODES: Mode[] = [
  {
    id: "rapide",
    label: "Rapide",
    hint: "Réponse courte et directe",
    labelEn: "Quick",
    hintEn: "Short, direct answer",
    icon: "zap",
    model: "qwen3.5:9b",
    think: false,
    web: true,
    temperature: 0.6,
    maxToolSteps: 3,
    addendum: "Answer briefly and directly.",
  },
  {
    id: "polyvalent",
    label: "Polyvalent",
    hint: "Le bon équilibre pour tout",
    labelEn: "All-round",
    hintEn: "The right balance for everything",
    icon: "sparkles",
    model: "qwen3.5:9b",
    think: false,
    web: true,
    temperature: 0.6,
    maxToolSteps: 6,
  },
  {
    id: "reflechi",
    label: "Réfléchi",
    hint: "Gros modèle qui raisonne, GPU + RAM",
    labelEn: "Reasoning",
    hintEn: "Big model that reasons, GPU + RAM",
    icon: "brain",
    model: "gemma4:26b-a4b-it-qat",
    think: true,
    web: true,
    temperature: 0.6,
    maxToolSteps: 8,
    addendum: "Reason carefully, check your conclusions, point out your uncertainties.",
  },
  {
    id: "code",
    label: "Code",
    hint: "Code rapide, tout en VRAM",
    labelEn: "Code",
    hintEn: "Fast code, all in VRAM",
    icon: "code",
    model: "qwen3.5:9b",
    think: false,
    web: true,
    temperature: 0.2,
    maxToolSteps: 6,
    addendum:
      "You are a senior developer. Complete, runnable code in markdown blocks tagged with the language, no pseudo-code. Briefly explain the important choices. For a recent API or library, check its docs with web_search/fetch_url.",
  },
  {
    id: "code_plus",
    label: "Code+",
    hint: "Gros modèle code, GPU + RAM",
    labelEn: "Code+",
    hintEn: "Big code model, GPU + RAM",
    icon: "cpu",
    model: "qwen3.6:35b-a3b-coding",
    think: false,
    web: true,
    temperature: 0.2,
    maxToolSteps: 8,
    addendum:
      "You are a senior developer. Complete, runnable code in markdown blocks tagged with the language. Clean architecture, edge cases handled, explain the trade-offs.",
  },
  {
    id: "web",
    label: "Web",
    hint: "Cherche avant de répondre",
    labelEn: "Web",
    hintEn: "Searches before answering",
    icon: "globe",
    model: "qwen3.5:9b",
    think: false,
    web: "force",
    temperature: 0.4,
    maxToolSteps: 6,
    addendum:
      "ALWAYS start with web_search (several queries if useful), read the best sources with fetch_url, then answer citing your sources as [title](url).",
  },
  {
    id: "deep",
    label: "Recherche approfondie",
    hint: "Plan, dizaines de sources, rapport (le plus fort, plus lent)",
    labelEn: "Deep research",
    hintEn: "Plan, dozens of sources, report (strongest, slower)",
    icon: "telescope",
    model: "qwen4:35b-a3b",
    think: true,
    web: "force",
    temperature: 0.4,
    maxToolSteps: 18,
    addendum: [
      "DEEP RESEARCH mode. Required method:",
      "1. Break the question down into 3 to 6 sub-questions.",
      "2. For each one, run at least one web_search with varied wordings (in English AND in the user's language).",
      "3. Read at least 4 primary or high-quality sources with fetch_url; cross-check them, discard weak sources.",
      "4. If sources contradict each other, look for one more source to settle it.",
      "5. Write a structured report: summary first, one section per sub-question, points of uncertainty, then a \"Sources\" section with the links.",
      "Do not conclude before you have enough material.",
    ].join("\n"),
  },
];

/** Estimated context cache memory (GB) for a model, KV cache in q8_0. Rough but cautious. */
export function kvCacheGb(model: CatalogModel | undefined, contextTokens: number): number {
  if (!model || model.caps.includes("embed")) return 0;
  const perThousand = model.sizeGb > 15 ? 0.05 : model.sizeGb > 5 ? 0.045 : 0.03; // GB per 1k tokens
  return Math.round(((contextTokens / 1000) * perThousand + 0.4) * 10) / 10;
}

/** Does it fit entirely in VRAM (weights + cache + margin)? Pure, tested. */
export function fitsInVram(sizeGb: number, vramGb: number, cacheGb: number, reserveGb = 1.2): "gpu" | "hybrid" {
  return sizeGb + cacheGb + reserveGb <= vramGb ? "gpu" : "hybrid";
}
