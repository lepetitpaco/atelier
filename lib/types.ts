/** Types shared by client and server (no server imports here). */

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
  /** Auto mode (#8): why this mode was chosen, and an optional suggestion. */
  auto?: { reason: string; by: string; suggest?: string };
  /** Scout (#14): small model that explored before the mode's model. */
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
  /** One-off override of the mode's model. */
  model?: string;
  web?: boolean;
  regenerateFrom?: number;
  editMessageId?: number;
  /** Paths to link to the conversation before answering (new conversation). */
  links?: string[];
  /** Message coming from the queue ("queued") or from a merged forced send ("merged"), for the log. */
  origin?: "queued" | "merged";
  /** UI language (#23) for displayed statuses and errors; the instructions stay in French. */
  lang?: "fr" | "en";
  /** Attached images (#28), downscaled by the browser: base64 without prefix. */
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
