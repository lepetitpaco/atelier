/** Conversations et messages (SQLite). */
import { imageNote } from "./filetypes";
import { NOTED_STUB } from "./workmem";
import { db, newId, now, parseJson } from "./db";
import type { OllamaMessage, ToolCall } from "./ollama";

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
};

export type MessageRow = {
  id: number;
  conversation_id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  thinking: string | null;
  tool_calls: ToolCall[] | null;
  tool_name: string | null;
  model: string | null;
  status: string;
  stats: Record<string, unknown> | null;
  created_at: string;
};

type RawMessage = Omit<MessageRow, "tool_calls" | "stats"> & { tool_calls: string | null; stats: string | null };
// Sans `memo` (mémoire de travail, lue à part par lib/workmem.ts)
const CONV_COLS = `id, project_id, title, mode, model, pinned, summary, summary_upto, created_at, updated_at`;
const MSG_COLS = `id, conversation_id, role, content, thinking, tool_calls, tool_name, model, status, stats, created_at`;
const decode = (r: RawMessage): MessageRow => ({ ...r, tool_calls: parseJson<ToolCall[]>(r.tool_calls), stats: parseJson(r.stats) });

export function listConversations(projectId?: string | null): Conversation[] {
  const where = projectId === undefined ? "" : projectId === null ? "WHERE project_id IS NULL" : "WHERE project_id = ?";
  return db()
    .prepare(`SELECT ${CONV_COLS} FROM conversations ${where} ORDER BY pinned DESC, updated_at DESC LIMIT 2000`)
    .all(...(projectId ? [projectId] : [])) as Conversation[];
}

export function getConversation(id: string | null | undefined): Conversation | null {
  if (!id) return null;
  return (db().prepare(`SELECT ${CONV_COLS} FROM conversations WHERE id = ?`).get(id) as Conversation | undefined) ?? null;
}

export function createConversation(opts: { projectId?: string | null; mode?: string | null; model?: string | null } = {}): Conversation {
  const id = newId();
  db()
    .prepare(`INSERT INTO conversations (id, project_id, mode, model) VALUES (?, ?, ?, ?)`)
    .run(id, opts.projectId ?? null, opts.mode ?? null, opts.model ?? null);
  return getConversation(id)!;
}

export function updateConversation(
  id: string,
  patch: { title?: string; pinned?: boolean; mode?: string; model?: string; projectId?: string | null },
): Conversation | null {
  const c = getConversation(id);
  if (!c) return null;
  db()
    .prepare(`UPDATE conversations SET title = ?, pinned = ?, mode = ?, model = ?, project_id = ? WHERE id = ?`)
    .run(
      patch.title?.trim().slice(0, 200) || c.title,
      patch.pinned === undefined ? c.pinned : patch.pinned ? 1 : 0,
      patch.mode ?? c.mode,
      patch.model ?? c.model,
      patch.projectId === undefined ? c.project_id : patch.projectId,
      id,
    );
  return getConversation(id);
}

export function touchConversation(id: string) {
  db().prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(now(), id);
}

export function deleteConversation(id: string): boolean {
  return db().prepare(`DELETE FROM conversations WHERE id = ?`).run(id).changes > 0;
}

export function getMessages(conversationId: string, afterId = 0): MessageRow[] {
  return (db()
    .prepare(`SELECT ${MSG_COLS} FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id`)
    .all(conversationId, afterId) as RawMessage[]).map(decode);
}

export function insertMessage(m: {
  conversationId: string;
  role: MessageRow["role"];
  content: string;
  thinking?: string | null;
  toolCalls?: ToolCall[] | null;
  toolName?: string | null;
  model?: string | null;
  status?: string;
  stats?: Record<string, unknown> | null;
}): MessageRow {
  const info = db()
    .prepare(
      `INSERT INTO messages (conversation_id, role, content, thinking, tool_calls, tool_name, model, status, stats)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      m.conversationId,
      m.role,
      m.content,
      m.thinking || null,
      m.toolCalls?.length ? JSON.stringify(m.toolCalls) : null,
      m.toolName ?? null,
      m.model ?? null,
      m.status ?? "done",
      m.stats ? JSON.stringify(m.stats) : null,
    );
  return decode(db().prepare(`SELECT ${MSG_COLS} FROM messages WHERE id = ?`).get(info.lastInsertRowid) as RawMessage);
}

export function setMessageStats(id: number, stats: Record<string, unknown>) {
  db().prepare(`UPDATE messages SET stats = ? WHERE id = ?`).run(JSON.stringify(stats), id);
}

/** Supprime les messages à partir d'un id (régénérer / modifier). Le résumé est invalidé s'il les couvrait. */
export function deleteMessagesFrom(conversationId: string, fromId: number) {
  db().transaction(() => {
    db().prepare(`DELETE FROM messages WHERE conversation_id = ? AND id >= ?`).run(conversationId, fromId);
    db()
      .prepare(`UPDATE conversations SET summary = NULL, summary_upto = 0 WHERE id = ? AND summary_upto >= ?`)
      .run(conversationId, fromId);
  })();
}

export function setSummary(conversationId: string, summary: string | null, upto: number) {
  db().prepare(`UPDATE conversations SET summary = ?, summary_upto = ? WHERE id = ?`).run(summary, upto, conversationId);
}

/**
 * Messages pour Ollama. `images` (#28) : images jointes par message ; avec `vision`, les plus récentes
 * partent avec leur message, les autres (et toutes si le modèle ne voit pas) sont annoncées en texte.
 */
export function toOllamaMessages(rows: MessageRow[], images: Record<number, { name: string; data?: string }[]> = {}, vision = false): OllamaMessage[] {
  return rows.map((r) => {
    const imgs = r.role === "user" ? images[r.id] : undefined;
    if (imgs?.length) {
      const sent = vision ? imgs.filter((i) => i.data).map((i) => i.data!) : [];
      const notes = imgs.map((i) => imageNote(i.name, vision && !!i.data)).join("\n");
      return { role: "user", content: `${r.content}\n\n${notes}`.trim(), ...(sent.length ? { images: sent } : {}) };
    }
    // Lecture remplacée par sa note de lecture (lib/workmem.ts) : version courte
    if (r.role === "tool") return { role: "tool", content: r.status === "noted" ? NOTED_STUB : r.content, tool_name: r.tool_name ?? undefined };
    if (r.role === "assistant") return { role: "assistant", content: r.content, ...(r.tool_calls?.length ? { tool_calls: r.tool_calls } : {}) };
    return { role: "user", content: r.content };
  });
}
