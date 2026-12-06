/**
 * Recherche dans tout l'historique : plein texte (FTS5) + sémantique (embeddings), fusionnés par
 * Reciprocal Rank Fusion. Sert à la recherche de l'interface ET à l'outil search_history.
 */
import { db } from "./db";
import { embedOne, embedTexts } from "./embeddings";
import { toBlob, topK } from "./vector";

export type HistoryHit = {
  message_id: number;
  conversation_id: string;
  conversation_title: string;
  project_id: string | null;
  role: string;
  content: string;
  created_at: string;
  score: number;
};

/** Fusion RRF : chaque liste apporte 1/(k + rang). Pure, testée. */
export function rrfMerge<T>(lists: T[][], key: (t: T) => string | number, k = 60): Array<T & { score: number }> {
  const scores = new Map<string | number, { item: T; score: number }>();
  for (const list of lists) {
    list.forEach((item, rank) => {
      const id = key(item);
      const add = 1 / (k + rank + 1);
      const prev = scores.get(id);
      if (prev) prev.score += add;
      else scores.set(id, { item, score: add });
    });
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).map(({ item, score }) => ({ ...item, score }));
}

/** Requête FTS5 sûre : chaque mot entre guillemets, préfixe sur le dernier. Pure, testée. */
export function ftsQuery(input: string): string | null {
  const words = input
    .toLowerCase()
    .replace(/["*^():{}[\]\\]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 12);
  if (!words.length) return null;
  return words.map((w, i) => (i === words.length - 1 ? `"${w}"*` : `"${w}"`)).join(" ");
}

/** Extrait autour du premier terme trouvé. Pure, testée. */
export function snippet(content: string, query: string, radius = 110): string {
  const text = content.replace(/\s+/g, " ").trim();
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const lower = norm(text);
  let at = -1;
  for (const t of norm(query).split(/\s+/).filter((w) => w.length > 1)) {
    at = lower.indexOf(t);
    if (at >= 0) break;
  }
  if (at < 0) return text.length > radius * 2 ? `${text.slice(0, radius * 2)}…` : text;
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

type Row = Omit<HistoryHit, "score">;
const SELECT = `SELECT m.id AS message_id, m.conversation_id, c.title AS conversation_title, c.project_id, m.role, m.content, m.created_at`;

export async function searchHistory(
  query: string,
  opts: { limit?: number; excludeConversationId?: string; onlyConversationId?: string; projectId?: string | null } = {},
): Promise<HistoryHit[]> {
  const term = query.trim();
  if (!term) return [];
  const limit = opts.limit ?? 20;
  const filters: string[] = ["m.role IN ('user','assistant')", "m.content <> ''"];
  const params: unknown[] = [];
  if (opts.excludeConversationId) {
    filters.push("m.conversation_id <> ?");
    params.push(opts.excludeConversationId);
  }
  // #16 : chercher dans la conversation en cours (y compris sa partie compactée)
  if (opts.onlyConversationId) {
    filters.push("m.conversation_id = ?");
    params.push(opts.onlyConversationId);
  }
  if (opts.projectId) {
    filters.push("c.project_id = ?");
    params.push(opts.projectId);
  }
  const where = filters.join(" AND ");

  let textHits: Row[] = [];
  const fq = ftsQuery(term);
  if (fq) {
    try {
      textHits = db()
        .prepare(`${SELECT} FROM messages_fts f JOIN messages m ON m.id = f.rowid JOIN conversations c ON c.id = m.conversation_id
                  WHERE messages_fts MATCH ? AND ${where} ORDER BY bm25(messages_fts) LIMIT ?`)
        .all(fq, ...params, limit * 2) as Row[];
    } catch {
      textHits = [];
    }
  }
  const titleHits = db()
    .prepare(`${SELECT} FROM messages m JOIN conversations c ON c.id = m.conversation_id
              WHERE c.title LIKE ? AND ${where} GROUP BY m.conversation_id ORDER BY m.id LIMIT ?`)
    .all(`%${term}%`, ...params, limit) as Row[];

  let semHits: Row[] = [];
  const vec = await embedOne(term, "query");
  if (vec) {
    const rows = db()
      .prepare(`${SELECT}, m.embedding FROM messages m JOIN conversations c ON c.id = m.conversation_id
                WHERE m.embedding IS NOT NULL AND ${where}`)
      .all(...params) as Array<Row & { embedding: Buffer }>;
    semHits = topK(rows, vec, limit * 2, 0.4);
  }

  return rrfMerge([textHits, semHits, titleHits], (h) => h.message_id)
    .slice(0, limit)
    .map((h) => ({ ...h, content: snippet(h.content, term) }));
}

/** Embeddings des messages qui n'en ont pas (tâche de fond après chaque réponse). */
export async function embedPendingMessages(conversationId?: string): Promise<number> {
  const rows = db()
    .prepare(
      `SELECT id, content FROM messages WHERE embedding IS NULL AND role IN ('user','assistant') AND content <> ''
       ${conversationId ? "AND conversation_id = ?" : ""} ORDER BY id LIMIT 64`,
    )
    .all(...(conversationId ? [conversationId] : [])) as Array<{ id: number; content: string }>;
  if (!rows.length) return 0;
  const vecs = await embedTexts(rows.map((r) => r.content), "document");
  const upd = db().prepare(`UPDATE messages SET embedding = ? WHERE id = ?`);
  let n = 0;
  db().transaction(() => {
    rows.forEach((r, i) => {
      if (vecs[i]) {
        upd.run(toBlob(vecs[i]), r.id);
        n++;
      }
    });
  })();
  return n;
}
