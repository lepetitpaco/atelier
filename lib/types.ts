/** Types partagés client / serveur (aucun import serveur ici). */

export type RunStats = {
  model: string;
  mode?: string;
  promptTokens?: number;
  outputTokens?: number;
  tokensPerSecond?: number;
  firstTokenMs?: number;
  loadMs?: number;
  durationMs?: number;
  memoriesUsed?: number;
  knowledge?: string[];
  gpuPercent?: number;
  /** Mode Auto (#8) : pourquoi ce mode a été choisi, et une suggestion éventuelle. */
  auto?: { reason: string; by: string; suggest?: string };
  /** Éclaireur (#14) : petit modèle qui a exploré avant le modèle du mode. */
  scout?: string;
};

export type ContextInfo = { tokens: number; limit: number; percent: number; summarized: number; hasSummary: boolean };

export type StreamEvent =
  | { type: "start"; conversationId: string; userMessageId: number | null; model: string; mode: string }
  | { type: "status"; text: string }
  | { type: "compacted"; count: number }
  | { type: "thinking"; text: string }
  | { type: "token"; text: string }
  | { type: "tool_call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; summary: string; error?: boolean; data?: unknown }
  | { type: "step"; messageId: number }
  | { type: "done"; messageId: number | null; stats?: RunStats; interrupted?: boolean; context?: ContextInfo }
  | { type: "error"; message: string };

export type ChatRequest = {
  conversationId?: string;
  projectId?: string | null;
  content: string;
  mode?: string;
  /** Surcharge ponctuelle du modèle du mode. */
  model?: string;
  web?: boolean;
  regenerateFrom?: number;
  editMessageId?: number;
  /** Chemins à lier à la conversation avant de répondre (nouvelle conversation). */
  links?: string[];
  /** Message issu de la file d'attente (« queued ») ou d'un envoi forcé fusionné (« merged »), pour le journal. */
  origin?: "queued" | "merged";
  /** Langue de l'interface (#23) pour les statuts et erreurs affichés ; les consignes restent en français. */
  lang?: "fr" | "en";
  /** Images jointes (#28), réduites par le navigateur : base64 sans préfixe. */
  images?: { name: string; mime: string; data: string }[];
};

export type UiToolEvent = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  summary?: string;
  error?: boolean;
  data?: unknown;
  pending?: boolean;
};
