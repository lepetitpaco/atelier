/** Configuration lue depuis l'environnement (voir .env.example). Serveur uniquement. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const bool = (v: string | undefined, def: boolean) => (v === undefined || v === "" ? def : /^(1|true|yes|on)$/i.test(v));
const int = (v: string | undefined, def: number) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : def;
};

export const config = {
  dataDir: process.env.ATELIER_DATA_DIR || join(process.cwd(), ".data"),
  ollamaUrl: (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, ""),
  searxngUrl: (process.env.SEARXNG_URL || "").replace(/\/$/, ""),
  embedModel: process.env.EMBED_MODEL || "embeddinggemma",
  warmupModel: process.env.WARMUP_MODEL || "",
  contextTokens: int(process.env.CONTEXT_TOKENS, 32768),
  autoCompactPercent: Math.min(95, Math.max(30, int(process.env.AUTO_COMPACT_PERCENT, 75))),
  keepAlive: process.env.OLLAMA_KEEP_ALIVE || "60m",
  autoMemory: bool(process.env.AUTO_MEMORY, true),
  requireGpu: bool(process.env.ATELIER_REQUIRE_GPU, true),
};

/** Prompt système de base : config/system.md (relu à chaque requête, modifiable sans rebuild). */
export function systemPromptBase(): string {
  try {
    return readFileSync(join(process.cwd(), "config", "system.md"), "utf8").trim();
  } catch {
    return "Tu es un assistant utile qui tourne en local.";
  }
}
