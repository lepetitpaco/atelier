/**
 * Mémoire long terme, dans la base (donc indépendante du modèle) : faits durables, globaux ou propres
 * à un projet, retrouvés par similarité pour chaque message.
 */
import { db, now } from "./db";
import { embedOne } from "./embeddings";
import { toBlob, topK } from "./vector";

export type Memory = {
  id: number;
  project_id: string | null;
  content: string;
  source: string;
  conversation_id: string | null;
  created_at: string;
  updated_at: string;
  score?: number;
};

/** Au-delà : doublon (le souvenir existant est rafraîchi au lieu d'en créer un second). */
export const DUPLICATE_SIMILARITY = 0.92;
/** En dessous : pas injecté dans le contexte. */
export const RELEVANCE_SIMILARITY = 0.45;

const COLS = `id, project_id, content, source, conversation_id, created_at, updated_at`;

/** Scope : `undefined` = tout, `null` = global seulement, id = global + ce projet. */
function scopeWhere(projectId: string | null | undefined): { sql: string; params: unknown[] } {
  if (projectId === undefined) return { sql: "1=1", params: [] };
  if (projectId === null) return { sql: "project_id IS NULL", params: [] };
  return { sql: "(project_id IS NULL OR project_id = ?)", params: [projectId] };
}

export async function listMemories(opts: { search?: string; projectId?: string | null } = {}): Promise<Memory[]> {
  if (opts.search?.trim()) return searchMemories(opts.search, { projectId: opts.projectId, limit: 50, min: 0.25 });
  const w = scopeWhere(opts.projectId);
  return db()
    .prepare(`SELECT ${COLS} FROM memories WHERE ${w.sql} ORDER BY updated_at DESC LIMIT 1000`)
    .all(...w.params) as Memory[];
}

export async function searchMemories(
  query: string,
  opts: { projectId?: string | null; limit?: number; min?: number } = {},
): Promise<Memory[]> {
  const w = scopeWhere(opts.projectId);
  const vec = await embedOne(query, "query");
  if (vec) {
    const rows = db()
      .prepare(`SELECT ${COLS}, embedding FROM memories WHERE embedding IS NOT NULL AND ${w.sql}`)
      .all(...w.params) as Array<Memory & { embedding: Buffer }>;
    return topK(rows, vec, opts.limit ?? 8, opts.min ?? RELEVANCE_SIMILARITY);
  }
  return db()
    .prepare(`SELECT ${COLS} FROM memories WHERE ${w.sql} AND content LIKE ? ORDER BY updated_at DESC LIMIT ?`)
    .all(...w.params, `%${query.trim()}%`, opts.limit ?? 8) as Memory[];
}

export async function addMemory(
  content: string,
  source: "manual" | "tool" | "auto",
  opts: { projectId?: string | null; conversationId?: string | null } = {},
): Promise<{ memory: Memory; duplicate: boolean }> {
  const text = content.trim().slice(0, 2000);
  if (!text) throw new Error("Souvenir vide");
  const projectId = opts.projectId ?? null;
  const vec = await embedOne(text, "document");
  if (vec) {
    const rows = db()
      .prepare(`SELECT ${COLS}, embedding FROM memories WHERE embedding IS NOT NULL AND ${projectId ? "project_id = ?" : "project_id IS NULL"}`)
      .all(...(projectId ? [projectId] : [])) as Array<Memory & { embedding: Buffer }>;
    const [dup] = topK(rows, vec, 1, DUPLICATE_SIMILARITY);
    if (dup) {
      db().prepare(`UPDATE memories SET updated_at = ? WHERE id = ?`).run(now(), dup.id);
      return { memory: { ...dup, updated_at: now() }, duplicate: true };
    }
  }
  const info = db()
    .prepare(`INSERT INTO memories (project_id, content, source, conversation_id, embedding) VALUES (?, ?, ?, ?, ?)`)
    .run(projectId, text, source, opts.conversationId ?? null, toBlob(vec));
  const memory = db().prepare(`SELECT ${COLS} FROM memories WHERE id = ?`).get(info.lastInsertRowid) as Memory;
  return { memory, duplicate: false };
}

export async function updateMemory(id: number, content: string): Promise<Memory | null> {
  const text = content.trim().slice(0, 2000);
  if (!text) return null;
  const vec = await embedOne(text, "document");
  const r = db().prepare(`UPDATE memories SET content = ?, embedding = ?, updated_at = ? WHERE id = ?`).run(text, toBlob(vec), now(), id);
  return r.changes ? (db().prepare(`SELECT ${COLS} FROM memories WHERE id = ?`).get(id) as Memory) : null;
}

export function deleteMemory(id: number): boolean {
  return db().prepare(`DELETE FROM memories WHERE id = ?`).run(id).changes > 0;
}

export function formatMemoriesForPrompt(memories: Memory[]): string {
  if (!memories.length) return "";
  return [
    "## Mémoire long terme (ce que tu sais déjà de l'utilisateur)",
    ...memories.map((m) => `- ${m.content}${m.project_id ? " (projet)" : ""}`),
    "Sers-t'en quand c'est utile, sans les réciter.",
  ].join("\n");
}

/** Recalcule les vecteurs manquants (changement de modèle d'embeddings, Ollama absent à l'ajout). */
export async function reindexMemories(): Promise<number> {
  const rows = db().prepare(`SELECT id, content FROM memories WHERE embedding IS NULL`).all() as Array<{ id: number; content: string }>;
  let n = 0;
  for (const r of rows) {
    const v = await embedOne(r.content, "document");
    if (v) {
      db().prepare(`UPDATE memories SET embedding = ? WHERE id = ?`).run(toBlob(v), r.id);
      n++;
    }
  }
  return n;
}
