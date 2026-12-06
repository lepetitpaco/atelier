/** Client Ollama (API native) : chat en stream, embeddings, modèles, téléchargement, GPU. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { config } from "./config";

export type ToolCall = { function: { name: string; arguments: Record<string, unknown> | string } };

export type OllamaMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  thinking?: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
  images?: string[];
};

export type ToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatChunk = {
  message?: { role: string; content?: string; thinking?: string; tool_calls?: ToolCall[] };
  done: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  eval_duration?: number;
  load_duration?: number;
  total_duration?: number;
  error?: string;
};

async function* ndjson<T>(res: Response): AsyncGenerator<T> {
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
      if (line) yield JSON.parse(line) as T;
    }
  }
  if (buf.trim()) yield JSON.parse(buf) as T;
}

export function parseOllamaError(txt: string): string {
  try {
    return (JSON.parse(txt) as { error?: string }).error ?? txt;
  } catch {
    return txt;
  }
}

export async function* chatStream(opts: {
  model: string;
  messages: OllamaMessage[];
  tools?: ToolSpec[];
  think?: boolean;
  numCtx?: number;
  temperature?: number;
  signal?: AbortSignal;
}): AsyncGenerator<ChatChunk> {
  const res = await fetch(`${config.ollamaUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      tools: opts.tools?.length ? opts.tools : undefined,
      think: opts.think,
      stream: true,
      keep_alive: config.keepAlive,
      options: { num_ctx: opts.numCtx ?? config.contextTokens, temperature: opts.temperature },
    }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) throw new Error(parseOllamaError(await res.text().catch(() => "")) || `Ollama ${res.status}`);
  for await (const chunk of ndjson<ChatChunk>(res)) {
    if (chunk.error) throw new Error(chunk.error);
    yield chunk;
  }
}

/** Appel non streamé (titres, mémoire, compactage). */
export async function chatOnce(opts: {
  model: string;
  messages: OllamaMessage[];
  format?: "json" | Record<string, unknown>;
  numCtx?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const res = await fetch(`${config.ollamaUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      stream: false,
      think: false,
      format: opts.format,
      keep_alive: config.keepAlive,
      options: { temperature: 0.2, num_ctx: opts.numCtx ?? config.contextTokens },
    }),
    signal: opts.signal ?? AbortSignal.timeout(300_000),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(parseOllamaError(txt) || `Ollama ${res.status}`);
  return (JSON.parse(txt) as { message?: { content?: string } }).message?.content ?? "";
}

export async function embed(inputs: string[]): Promise<number[][]> {
  if (!inputs.length) return [];
  const res = await fetch(`${config.ollamaUrl}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: config.embedModel, input: inputs, truncate: true, keep_alive: config.keepAlive }),
    signal: AbortSignal.timeout(120_000),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(parseOllamaError(txt) || `Ollama embed ${res.status}`);
  return (JSON.parse(txt) as { embeddings: number[][] }).embeddings;
}

// ── Modèles ──────────────────────────────────────────────────────────────────

export type InstalledModel = {
  name: string;
  size: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
};

export type LoadedModel = { name: string; size: number; sizeVram: number; gpuPercent: number; contextLength?: number; expiresAt?: string };

export async function listInstalled(): Promise<InstalledModel[]> {
  const r = await fetch(`${config.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
  const data = (await r.json()) as { models?: Array<{ name: string; size: number; details?: Record<string, string> }> };
  return (data.models ?? []).map((m) => ({
    name: m.name,
    size: m.size,
    parameterSize: m.details?.parameter_size,
    quantization: m.details?.quantization_level,
    family: m.details?.family,
  }));
}

export async function listLoaded(): Promise<LoadedModel[]> {
  const r = await fetch(`${config.ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(5000) });
  const data = (await r.json()) as {
    models?: Array<{ name: string; size: number; size_vram: number; context_length?: number; expires_at?: string }>;
  };
  return (data.models ?? []).map((m) => ({
    name: m.name,
    size: m.size,
    sizeVram: m.size_vram,
    gpuPercent: m.size ? Math.round((m.size_vram / m.size) * 100) : 0,
    contextLength: m.context_length,
    expiresAt: m.expires_at,
  }));
}

/** `qwen3.5:9b` et `qwen3.5:9b` installé sous `qwen3.5:9b` ; `embeddinggemma` = `embeddinggemma:latest`. Pur, testé. */
export function sameModel(a: string, b: string): boolean {
  const norm = (s: string) => (s.includes(":") ? s : `${s}:latest`).toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Le modèle voit-il les images (#28) ? Demandé à Ollama (`capabilities` de /api/show), gardé en cache.
 * Modèle absent ou Ollama injoignable : false (on annonce les images en texte plutôt que d'échouer).
 */
const visionCache = new Map<string, boolean>();
export async function modelSeesImages(model: string): Promise<boolean> {
  const key = model.includes(":") ? model : `${model}:latest`;
  const known = visionCache.get(key);
  if (known !== undefined) return known;
  try {
    const res = await fetch(`${config.ollamaUrl}/api/show`, { method: "POST", body: JSON.stringify({ model }) });
    if (!res.ok) return false;
    const info = (await res.json()) as { capabilities?: string[] };
    const sees = !!info.capabilities?.includes("vision");
    visionCache.set(key, sees);
    return sees;
  } catch {
    return false;
  }
}

export type PullProgress ={ status: string; total?: number; completed?: number; digest?: string; error?: string };

export async function* pullModel(name: string, signal?: AbortSignal): AsyncGenerator<PullProgress> {
  const res = await fetch(`${config.ollamaUrl}/api/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: name, stream: true }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(parseOllamaError(await res.text().catch(() => "")) || `Ollama ${res.status}`);
  yield* ndjson<PullProgress>(res);
}

export async function deleteModel(name: string): Promise<void> {
  const res = await fetch(`${config.ollamaUrl}/api/delete`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: name }),
  });
  if (!res.ok) throw new Error(parseOllamaError(await res.text()) || `Ollama ${res.status}`);
}

/** Charge un modèle en mémoire sans rien générer (réponse instantanée au premier message). */
export async function preload(name: string, numCtx = config.contextTokens, signal?: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(300_000);
  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: name, prompt: "", keep_alive: config.keepAlive, options: { num_ctx: numCtx } }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(parseOllamaError(await res.text()) || `Ollama ${res.status}`);
  await res.text();
}

/** Libère la VRAM occupée par un modèle (keep_alive: 0). Les modèles d'embeddings passent par /api/embed. */
export async function unload(name: string): Promise<void> {
  const post = (path: string, payload: object) =>
    fetch(`${config.ollamaUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: name, keep_alive: 0, ...payload }),
    });
  let res = await post("/api/generate", { prompt: "" });
  if (!res.ok) res = await post("/api/embed", { input: [] });
  if (!res.ok) throw new Error(parseOllamaError(await res.text()) || `Ollama ${res.status}`);
  await res.text();
}

// ── GPU ──────────────────────────────────────────────────────────────────────

export type GpuInfo = { name: string; vramTotalMb: number; vramUsedMb: number; utilization: number; temperature: number; driver: string };

const run = promisify(execFile);

/** Lit nvidia-smi (présent dans le container quand le GPU est passé). null = pas de GPU visible. */
export async function gpuInfo(): Promise<GpuInfo | null> {
  try {
    const { stdout } = await run(
      "nvidia-smi",
      ["--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version", "--format=csv,noheader,nounits"],
      { timeout: 4000 },
    );
    return parseNvidiaSmi(stdout);
  } catch {
    return appleGpuInfo();
  }
}

/**
 * Mac (#20) : pas de nvidia-smi. Puce et mémoire unifiée notées par make setup (.env) ; part
 * utilisable par le GPU ~70 % ; mémoire utilisée = ce qu'occupent les modèles chargés (/api/ps).
 */
async function appleGpuInfo(): Promise<GpuInfo | null> {
  if (process.env.ATELIER_GPU !== "apple") return null;
  const unifiedMb = Number(process.env.ATELIER_HW_VRAM_MB) || 0;
  const loaded = await listLoaded().catch(() => []);
  return {
    name: process.env.ATELIER_HW_GPU_NAME || "Apple Silicon",
    vramTotalMb: Math.round(unifiedMb * 0.7),
    vramUsedMb: Math.round(loaded.reduce((n, m) => n + m.sizeVram, 0) / 1024 / 1024),
    utilization: 0,
    temperature: 0,
    driver: "Metal",
  };
}

export function parseNvidiaSmi(stdout: string): GpuInfo | null {
  const line = stdout.split("\n").map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  const [name, total, used, util, temp, driver] = line.split(",").map((s) => s.trim());
  const n = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
  return { name, vramTotalMb: n(total), vramUsedMb: n(used), utilization: n(util), temperature: n(temp), driver: driver ?? "" };
}
