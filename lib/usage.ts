/**
 * Logs to analyse usage afterwards (see `make usage` and `make usage-export`):
 * - usage_log: one row per answer (mode, model, speed, tools, machine state,
 *   warnings). No message content, only sizes, durations and tool names.
 * - system_log: machine state every 5 minutes, kept 90 days.
 * Warnings also go to the container logs (`make logs`).
 */
import { db } from "./db";
import { listLoaded } from "./ollama";
import { detectAnomalies, median, sampleSystem, scriptLeak, systemWarnings, type Baseline } from "./watch";

export type UsageEntry = {
  conversationId: string | null;
  projectId: string | null;
  kind: "message" | "regenerate" | "edit" | "queued" | "merged";
  mode: string;
  model: string;
  modelOverridden: boolean;
  think: boolean;
  web: boolean;
  status: "ok" | "interrupted" | "error";
  error?: string;
  userChars?: number;
  answerChars?: number;
  promptTokens?: number;
  outputTokens?: number;
  tokensPerSecond?: number;
  firstTokenMs?: number;
  loadMs?: number;
  durationMs?: number;
  gpuPercent?: number;
  contextPercent?: number;
  steps?: number;
  tools?: string[];
  toolErrors?: number;
  memoriesUsed?: number;
  compacted?: boolean;
  /** Auto mode: the router's choice (lib/router.ts). */
  route?: { mode: string; reason: string; by: string; suggest?: string; ms?: number };
  /** Reading notes written during the answer (#14) and their duration. */
  notes?: number;
  notesMs?: number;
  /** Generation stopped by the context limit (done_reason "length"). */
  truncated?: boolean;
  /** Texts used only for the checks (never saved). */
  question?: string;
  answer?: string;
};

const n = (v: number | undefined) => (v === undefined || Number.isNaN(v) ? null : v);
const KEEP_DAYS = 90;

/** The model's usual figures over its last 20 successful answers. */
function baselineFor(model: string): Baseline {
  const rows = db()
    .prepare(`SELECT tokens_per_second AS tps, gpu_percent AS gpu, load_ms AS load FROM usage_log WHERE model = ? AND status = 'ok' ORDER BY id DESC LIMIT 20`)
    .all(model) as { tps: number | null; gpu: number | null; load: number | null }[];
  const pick = (k: "tps" | "gpu" | "load") => rows.map((r) => r[k]).filter((v): v is number => v !== null);
  return {
    samples: rows.length,
    tokensPerSecond: median(pick("tps")),
    gpuPercent: median(pick("gpu")),
    // Real loads only (a model already in memory "loads" in a few ms)
    loadMs: median(pick("load").filter((v) => v > 1000)),
  };
}

/** Never fails: a logging problem must not break an answer. */
export async function recordUsage(e: UsageEntry): Promise<void> {
  try {
    const base = baselineFor(e.model);
    const sys = await sampleSystem().catch(() => undefined);
    const warnings = e.status === "error" ? [] : detectAnomalies({ ...e }, base, sys);
    const leak = e.question !== undefined && e.answer ? scriptLeak(e.question, e.answer) : null;
    if (leak) warnings.push(leak);
    if (e.truncated) warnings.push("réponse coupée : contexte plein");
    if (warnings.length) console.warn(`[atelier] ⚠ ${e.model} (${e.mode}) : ${warnings.join(" · ")}`);
    db()
      .prepare(
        `INSERT INTO usage_log (conversation_id, project_id, kind, mode, model, model_overridden, think, web, status, error,
           user_chars, answer_chars, prompt_tokens, output_tokens, tokens_per_second, first_token_ms, load_ms, duration_ms,
           gpu_percent, context_percent, steps, tools, tool_errors, memories_used, compacted,
           ram_available_mb, swap_used_mb, vram_used_mb, warnings, route, notes, notes_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        e.conversationId,
        e.projectId,
        e.kind,
        e.mode,
        e.model,
        e.modelOverridden ? 1 : 0,
        e.think ? 1 : 0,
        e.web ? 1 : 0,
        e.status,
        e.error ? e.error.slice(0, 500) : null,
        n(e.userChars),
        n(e.answerChars),
        n(e.promptTokens),
        n(e.outputTokens),
        n(e.tokensPerSecond),
        n(e.firstTokenMs),
        n(e.loadMs),
        n(e.durationMs),
        n(e.gpuPercent),
        n(e.contextPercent),
        n(e.steps),
        e.tools?.length ? JSON.stringify(e.tools) : null,
        n(e.toolErrors),
        n(e.memoriesUsed),
        e.compacted ? 1 : 0,
        n(sys?.ramAvailableMb),
        n(sys?.swapUsedMb),
        n(sys?.vramUsedMb),
        warnings.length ? JSON.stringify(warnings) : null,
        e.route ? JSON.stringify(e.route) : null,
        n(e.notes),
        n(e.notesMs),
      );
  } catch (err) {
    console.warn("[atelier] journal d'utilisation :", (err as Error).message);
  }
}

async function recordSystem() {
  try {
    const [sys, loaded] = await Promise.all([sampleSystem(), listLoaded().catch(() => [])]);
    const warnings = systemWarnings(sys);
    if (warnings.length) console.warn(`[atelier] ⚠ machine : ${warnings.join(" · ")}`);
    const d = db();
    d.prepare(
      `INSERT INTO system_log (ram_total_mb, ram_available_mb, swap_used_mb, vram_used_mb, vram_total_mb, gpu_util, gpu_temp, loaded, warnings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      sys.ramTotalMb,
      sys.ramAvailableMb,
      sys.swapUsedMb,
      n(sys.vramUsedMb),
      n(sys.vramTotalMb),
      n(sys.gpuUtil),
      n(sys.gpuTemp),
      loaded.length ? JSON.stringify(loaded.map((l) => ({ name: l.name, gpu: l.gpuPercent }))) : null,
      warnings.length ? JSON.stringify(warnings) : null,
    );
    const cutoff = `-${KEEP_DAYS} days`;
    d.prepare(`DELETE FROM system_log WHERE at < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)`).run(cutoff);
  } catch (err) {
    console.warn("[atelier] system log:", (err as Error).message);
  }
}

/** Machine reading at startup, then every 5 minutes. */
export function startSystemWatch() {
  const g = globalThis as unknown as { __atelierWatch?: NodeJS.Timeout };
  if (g.__atelierWatch) return;
  void recordSystem();
  g.__atelierWatch = setInterval(() => void recordSystem(), 5 * 60_000);
  g.__atelierWatch.unref?.();
}
