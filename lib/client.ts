/** Appels API côté navigateur + regroupement des messages pour l'affichage. Aucun import serveur. */
import type { CatalogModel, Mode } from "./catalog";
import type { Suits } from "./profiles";
import type { ChatRequest, ContextInfo, RunStats, StreamEvent, UiToolEvent } from "./types";
import { LOCALE, translate, type Lang } from "./i18n";

export type Conversation = {
  id: string;
  project_id: string | null;
  title: string;
  mode: string | null;
  model: string | null;
  pinned: number;
  summary: string | null;
  summary_upto: number;
  created_at: string;
  updated_at: string;
  /** Une réponse s'écrit en fond (liste seulement). */
  running?: boolean;
};

export type MessageRow = {
  id: number;
  conversation_id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  thinking: string | null;
  tool_calls: Array<{ function: { name: string; arguments: unknown } }> | null;
  tool_name: string | null;
  model: string | null;
  status: string;
  stats: (RunStats & { summary?: string; error?: boolean; args?: Record<string, unknown>; data?: unknown }) | null;
  created_at: string;
  /** Images jointes (#28) : `id` une fois enregistrées (image servie par /api/attachments/:id), `url` = aperçu avant. */
  attachments?: { id?: number; name: string; mime: string; url?: string }[];
};

export type Memory = { id: number; project_id: string | null; content: string; source: string; conversation_id: string | null; created_at: string; updated_at: string; score?: number };
export type Project = { id: string; name: string; description: string; instructions: string; color: string; created_at: string; updated_at: string; conversation_count?: number; file_count?: number };
export type ProjectFile = { id: number; project_id: string; name: string; size: number; created_at: string };
export type HistoryHit = { message_id: number; conversation_id: string; conversation_title: string; project_id: string | null; role: string; content: string; created_at: string };
/** Chemin lié (lib/linkstore.ts, sans import serveur ici). */
export type LinkInfo = {
  id: number;
  kind: "file" | "dir";
  status: "pending" | "indexing" | "ready" | "error";
  error: string | null;
  file_count: number;
  skipped: number;
  display: string;
};
export type GpuInfo = { name: string; vramTotalMb: number; vramUsedMb: number; utilization: number; temperature: number; driver: string };
export type LoadedModel = { name: string; size: number; sizeVram: number; gpuPercent: number; contextLength?: number };
export type InstalledModel = { name: string; size: number; parameterSize?: string; quantization?: string; family?: string };
export type MachineFit = "whole" | "spill" | "slow" | "too-big";
export type CatalogEntry = CatalogModel & { installed: boolean; fit: "gpu" | "hybrid"; machineFit: MachineFit | null; suits: Suits };
export type ProfileNote = { key: "ctx16k" | "tiny" | "cpu" | "forcedOther" | "noDeep"; vars?: Record<string, string | number> };
export type PresetInfo = { id: string; label: string; labelEn: string; gpu: "nvidia" | "apple" | "none"; examples: string[] };
export type WarmupState = { state: "idle" | "loading" | "ready" | "missing" | "error" | "cancelled"; model: string; gpuPercent?: number; error?: string };
export type ModelsInfo = {
  ollama: boolean;
  installed: InstalledModel[];
  loaded: LoadedModel[];
  catalog: CatalogEntry[];
  gpu: GpuInfo | null;
  vramGb: number;
  modes: Mode[];
  embedModel: string;
  contextTokens: number;
  warmup: WarmupState;
  /** Profil matériel (#18) : palier et cartes, modèles choisis. */
  profile: {
    preset: string;
    tier: string;
    tierEn: string;
    cards: string[];
    forced: boolean;
    hardware: { gpu: "nvidia" | "apple" | "none"; gpuName?: string; vramGb: number; ramGb: number };
    daily: string;
    modes: Record<"rapide" | "polyvalent" | "reflechi" | "code" | "code_plus" | "web" | "deep", string>;
    notes: ProfileNote[];
    pack: string[];
  } | null;
};
export type Health = {
  ok: boolean;
  db: boolean;
  ollama: boolean;
  gpu: GpuInfo | null;
  loaded: LoadedModel[];
  onCpu: Array<{ name: string; gpuPercent: number }>;
  web: string;
  warmup: WarmupState;
};

async function json<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as T;
}
const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  conversations: () => fetch("/api/conversations").then((r) => json<{ conversations: Conversation[] }>(r)),
  conversation: (id: string) =>
    fetch(`/api/conversations/${id}`).then((r) => json<{ conversation: Conversation; messages: MessageRow[]; context: ContextInfo; running: boolean }>(r)),
  patchConversation: (id: string, patch: { title?: string; pinned?: boolean; projectId?: string | null; mode?: string }) =>
    fetch(`/api/conversations/${id}`, send("PATCH", patch)).then((r) => json<{ conversation: Conversation }>(r)),
  deleteConversation: (id: string) => fetch(`/api/conversations/${id}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  compact: (id: string, lang: Lang = "fr") =>
    fetch(`/api/conversations/${id}/compact`, send("POST", { lang })).then((r) => json<{ compacted: number; context: ContextInfo; message?: string }>(r)),
  search: (q: string) => fetch(`/api/search?q=${encodeURIComponent(q)}`).then((r) => json<{ hits: HistoryHit[] }>(r)),
  health: () => fetch("/api/health").then((r) => r.json() as Promise<Health>),
  models: () => fetch("/api/models").then((r) => json<ModelsInfo>(r)),
  deleteModel: (name: string) => fetch(`/api/models?name=${encodeURIComponent(name)}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  warmup: (model?: string) => fetch("/api/models/warmup", send("POST", { model, wait: true })).then((r) => json<WarmupState>(r)),
  unload: (model: string) => fetch(`/api/models/warmup?model=${encodeURIComponent(model)}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  links: (owner: { conversationId?: string; projectId?: string }) =>
    fetch(`/api/links?${new URLSearchParams(owner as Record<string, string>)}`).then((r) => json<{ links: LinkInfo[] }>(r)),
  checkLink: (path: string) => fetch("/api/links", send("POST", { path, check: true })).then((r) => json<{ path: string; kind: "file" | "dir"; display: string }>(r)),
  addLink: (path: string, owner: { conversationId?: string; projectId?: string }) =>
    fetch("/api/links", send("POST", { path, ...owner })).then((r) => json<{ link: LinkInfo }>(r)),
  syncLink: (id: number) => fetch("/api/links", send("PATCH", { id })).then((r) => json<{ link: LinkInfo }>(r)),
  removeLink: (id: number) => fetch(`/api/links?id=${id}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  memo: (id: string) => fetch(`/api/conversations/${id}/memo`).then((r) => json<{ work: string; files: Record<string, string> }>(r)),
  pulls: () => fetch("/api/models/pull").then((r) => json<{ pulls: { name: string; state: "running" | "done" | "error" }[] }>(r)),
  setMode: (id: string, patch: { model?: string; think?: boolean }) => fetch("/api/modes", send("PUT", { id, ...patch })).then((r) => json<{ modes: Mode[] }>(r)),
  resetModes: () => fetch("/api/modes", send("DELETE")).then((r) => json<{ modes: Mode[] }>(r)),
  memories: (opts: { q?: string; project?: string } = {}) => {
    const sp = new URLSearchParams();
    if (opts.q) sp.set("q", opts.q);
    if (opts.project) sp.set("project", opts.project);
    return fetch(`/api/memories?${sp}`).then((r) => json<{ memories: Memory[] }>(r));
  },
  addMemory: (content: string, projectId: string | null = null) =>
    fetch("/api/memories", send("POST", { content, projectId })).then((r) => json<{ memory: Memory; duplicate: boolean }>(r)),
  updateMemory: (id: number, content: string) => fetch(`/api/memories/${id}`, send("PATCH", { content })).then((r) => json<{ memory: Memory }>(r)),
  deleteMemory: (id: number) => fetch(`/api/memories/${id}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  projects: () => fetch("/api/projects").then((r) => json<{ projects: Project[] }>(r)),
  project: (id: string) => fetch(`/api/projects/${id}`).then((r) => json<{ project: Project; files: ProjectFile[] }>(r)),
  createProject: (p: { name: string; description?: string; instructions?: string; color?: string }) =>
    fetch("/api/projects", send("POST", p)).then((r) => json<{ project: Project }>(r)),
  updateProject: (id: string, p: Partial<Project>) => fetch(`/api/projects/${id}`, send("PATCH", p)).then((r) => json<{ project: Project }>(r)),
  deleteProject: (id: string) => fetch(`/api/projects/${id}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  addFile: (projectId: string, name: string, content: string) =>
    fetch(`/api/projects/${projectId}/files`, send("POST", { name, content })).then((r) => json<{ file: ProjectFile }>(r)),
  deleteFile: (projectId: string, fileId: number) => fetch(`/api/projects/${projectId}/files/${fileId}`, send("DELETE")).then((r) => json<{ ok: true }>(r)),
  stop: (conversationId: string) => fetch("/api/chat/stop", send("POST", { conversationId })),
};

async function readNdjson<T>(res: Response, onEvent: (e: T) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line) as T);
    }
  }
}

/** Se rattache à la réponse en cours d'une conversation ; false s'il n'y en a pas. */
export async function followChat(conversationId: string, onEvent: (e: StreamEvent) => void, signal: AbortSignal): Promise<boolean> {
  const res = await fetch(`/api/chat?conversationId=${encodeURIComponent(conversationId)}`, { signal });
  if (res.status === 204 || !res.body) return false;
  await readNdjson(res, onEvent);
  return true;
}

export async function streamChat(req: ChatRequest, onEvent: (e: StreamEvent) => void, signal: AbortSignal) {
  const res = await fetch("/api/chat", { ...send("POST", req), signal });
  if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${res.status}`);
  await readNdjson(res, onEvent);
}

export type PullEvent = { type: "progress"; status: string; total?: number; completed?: number; percent?: number } | { type: "done" } | { type: "error"; message: string };

export async function pullModel(name: string, onEvent: (e: PullEvent) => void, signal?: AbortSignal) {
  const res = await fetch("/api/models/pull", { ...send("POST", { name }), signal });
  if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${res.status}`);
  await readNdjson(res, onEvent);
}

// ── Regroupement pour l'affichage ────────────────────────────────────────────

export type Part = { type: "text"; text: string } | { type: "thinking"; text: string } | { type: "tool"; tool: UiToolEvent };

export type Turn =
  | { kind: "user"; id: number; content: string; created_at: string; attachments?: MessageRow["attachments"] }
  | { kind: "assistant"; key: string; parts: Part[]; status: string; stats: RunStats | null; model: string | null; userId: number | null; lastId: number }
  | { kind: "compacted"; key: string; count: number };

/** Message utilisateur, puis un seul bloc assistant (pensée, outils, texte). Marque l'endroit compacté. Pure, testée. */
export function groupTurns(rows: MessageRow[], summaryUpto = 0): Turn[] {
  const turns: Turn[] = [];
  let current: Extract<Turn, { kind: "assistant" }> | null = null;
  let lastUser: number | null = null;
  let markerDone = summaryUpto === 0;
  let compactedCount = 0;
  for (const r of rows) {
    if (!markerDone && r.id > summaryUpto) {
      turns.push({ kind: "compacted", key: `c${summaryUpto}`, count: compactedCount });
      markerDone = true;
      current = null;
    }
    if (r.id <= summaryUpto && r.role !== "tool") compactedCount++;
    if (r.role === "user") {
      current = null;
      lastUser = r.id;
      turns.push({ kind: "user", id: r.id, content: r.content, created_at: r.created_at, attachments: r.attachments });
      continue;
    }
    if (!current) {
      current = { kind: "assistant", key: `a${r.id}`, parts: [], status: "done", stats: null, model: r.model, userId: lastUser, lastId: r.id };
      turns.push(current);
    }
    current.lastId = r.id;
    if (r.role === "assistant") {
      if (r.thinking) current.parts.push({ type: "thinking", text: r.thinking });
      if (r.content) current.parts.push({ type: "text", text: r.content });
      if (r.status !== "done") current.status = r.status;
      if (r.stats && "model" in r.stats) current.stats = r.stats;
      current.model = r.model ?? current.model;
    } else {
      current.parts.push({
        type: "tool",
        tool: { id: String(r.id), name: r.tool_name ?? "outil", args: r.stats?.args ?? {}, summary: r.stats?.summary, error: r.stats?.error, data: r.stats?.data },
      });
    }
  }
  if (!markerDone && compactedCount) turns.push({ kind: "compacted", key: `c${summaryUpto}`, count: compactedCount });
  return turns;
}

/** Libellé de groupe de date pour la barre latérale. Pure, testée. */
export function dateBucket(iso: string, now = new Date(), lang: Lang = "fr"): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return translate(lang, "date.today");
  if (diff === 1) return translate(lang, "date.yesterday");
  if (diff < 7) return translate(lang, "date.last7");
  if (diff < 30) return translate(lang, "date.last30");
  return d.toLocaleDateString(LOCALE[lang], { month: "long", year: "numeric" });
}

/** Taille lisible (Go / GB…). Pure, testée. */
export const formatBytes = (n: number, lang: Lang = "fr") =>
  n >= 1e9
    ? translate(lang, "unit.gb", { n: (n / 1e9).toFixed(1) })
    : n >= 1e6
      ? translate(lang, "unit.mb", { n: Math.round(n / 1e6) })
      : n >= 1e3
        ? translate(lang, "unit.kb", { n: Math.round(n / 1e3) })
        : translate(lang, "unit.b", { n });
export const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** Lit un fichier texte côté navigateur (refuse les binaires). */
export async function readTextFile(file: File, maxBytes = 2_000_000, lang: Lang = "fr"): Promise<string> {
  if (file.size > maxBytes) throw new Error(translate(lang, "file.tooBig", { name: file.name, size: formatBytes(file.size, lang), max: formatBytes(maxBytes, lang) }));
  const text = await file.text();
  if (/\u0000/.test(text.slice(0, 4000))) throw new Error(translate(lang, "file.binary", { name: file.name }));
  return text;
}

/** Langage d'un bloc de code d'après l'extension. Pure. */
export function langFromName(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = { ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", py: "python", rs: "rust", go: "go", php: "php", rb: "ruby", sh: "bash", ps1: "powershell", yml: "yaml", yaml: "yaml", md: "markdown", json: "json", css: "css", html: "html", sql: "sql", java: "java", kt: "kotlin", swift: "swift", c: "c", cpp: "cpp", cs: "csharp", dart: "dart", toml: "toml" };
  return map[ext] ?? "";
}
