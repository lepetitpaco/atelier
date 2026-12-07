/**
 * Projects (like Claude Projects): their own instructions, reference files, memory and
 * grouped conversations. Files are chunked and embedded: small = injected in full,
 * big = only the passages relevant to the message are injected.
 */
import { db, newId, now } from "./db";
import { embedOne, embedTexts } from "./embeddings";
import { toBlob, topK } from "./vector";

export type Project = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  color: string;
  created_at: string;
  updated_at: string;
  conversation_count?: number;
  file_count?: number;
};

export type ProjectFile = { id: number; project_id: string; name: string; size: number; created_at: string };

export const PROJECT_COLORS = ["amber", "cyan", "magenta", "lime", "violet", "red"] as const;
/** Under this total, all the project's files are given in full to the model. */
export const INLINE_FILES_MAX_CHARS = 12_000;
export const FILE_MAX_CHARS = 400_000;

export function listProjects(): Project[] {
  return db()
    .prepare(
      `SELECT p.*,
              (SELECT count(*) FROM conversations c WHERE c.project_id = p.id) AS conversation_count,
              (SELECT count(*) FROM project_files f WHERE f.project_id = p.id) AS file_count
         FROM projects p ORDER BY p.updated_at DESC`,
    )
    .all() as Project[];
}

export function getProject(id: string | null | undefined): Project | null {
  if (!id) return null;
  return (db().prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as Project | undefined) ?? null;
}

export function createProject(input: { name: string; description?: string; instructions?: string; color?: string }): Project {
  const id = newId();
  const color = PROJECT_COLORS.includes(input.color as (typeof PROJECT_COLORS)[number]) ? input.color! : "amber";
  db()
    .prepare(`INSERT INTO projects (id, name, description, instructions, color) VALUES (?, ?, ?, ?, ?)`)
    .run(id, input.name.trim().slice(0, 120) || "Projet", (input.description ?? "").slice(0, 2000), (input.instructions ?? "").slice(0, 20_000), color);
  return getProject(id)!;
}

export function updateProject(id: string, patch: Partial<Pick<Project, "name" | "description" | "instructions" | "color">>): Project | null {
  const p = getProject(id);
  if (!p) return null;
  db()
    .prepare(`UPDATE projects SET name = ?, description = ?, instructions = ?, color = ?, updated_at = ? WHERE id = ?`)
    .run(
      patch.name?.trim().slice(0, 120) || p.name,
      patch.description !== undefined ? patch.description.slice(0, 2000) : p.description,
      patch.instructions !== undefined ? patch.instructions.slice(0, 20_000) : p.instructions,
      patch.color && PROJECT_COLORS.includes(patch.color as (typeof PROJECT_COLORS)[number]) ? patch.color : p.color,
      now(),
      id,
    );
  return getProject(id);
}

/** Deletes the project and its files; the conversations stay (outside any project). */
export function deleteProject(id: string): boolean {
  return db().prepare(`DELETE FROM projects WHERE id = ?`).run(id).changes > 0;
}

export function listFiles(projectId: string): ProjectFile[] {
  return db()
    .prepare(`SELECT id, project_id, name, length(content) AS size, created_at FROM project_files WHERE project_id = ? ORDER BY name`)
    .all(projectId) as ProjectFile[];
}

/** Splits a text into chunks of about `size` characters, on paragraph boundaries. Pure, tested. */
export function chunkText(text: string, size = 1400, overlap = 200): string[] {
  const t = text.replace(/\r\n/g, "\n").trim();
  if (!t) return [];
  if (t.length <= size) return [t];
  const paras = t.split(/\n{2,}/);
  const chunks: string[] = [];
  let cur = "";
  const push = () => {
    if (cur.trim()) chunks.push(cur.trim());
  };
  for (const p of paras) {
    if (p.length > size) {
      push();
      cur = "";
      for (let i = 0; i < p.length; i += size - overlap) chunks.push(p.slice(i, i + size));
      continue;
    }
    if (cur.length + p.length + 2 > size) {
      push();
      cur = cur.slice(-overlap) + "\n\n" + p;
    } else cur = cur ? `${cur}\n\n${p}` : p;
  }
  push();
  return chunks;
}

export async function addFile(projectId: string, name: string, content: string): Promise<ProjectFile> {
  if (!getProject(projectId)) throw new Error("Project not found");
  const text = content.slice(0, FILE_MAX_CHARS);
  if (!text.trim()) throw new Error("Fichier vide ou illisible");
  const info = db()
    .prepare(`INSERT INTO project_files (project_id, name, content) VALUES (?, ?, ?)`)
    .run(projectId, name.slice(0, 200), text);
  const fileId = Number(info.lastInsertRowid);
  const chunks = chunkText(text);
  const vecs = await embedTexts(chunks.map((c) => `${name}\n${c}`), "document");
  const ins = db().prepare(`INSERT INTO file_chunks (file_id, project_id, idx, content, embedding) VALUES (?, ?, ?, ?, ?)`);
  db().transaction(() => chunks.forEach((c, i) => ins.run(fileId, projectId, i, c, toBlob(vecs[i]))))();
  db().prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(now(), projectId);
  return db().prepare(`SELECT id, project_id, name, length(content) AS size, created_at FROM project_files WHERE id = ?`).get(fileId) as ProjectFile;
}

export function deleteFile(projectId: string, fileId: number): boolean {
  return db().prepare(`DELETE FROM project_files WHERE id = ? AND project_id = ?`).run(fileId, projectId).changes > 0;
}

/** The project's knowledge block for this message. */
export async function projectKnowledge(projectId: string, query: string): Promise<{ text: string; sources: string[] }> {
  const files = db().prepare(`SELECT name, content FROM project_files WHERE project_id = ? ORDER BY name`).all(projectId) as Array<{
    name: string;
    content: string;
  }>;
  if (!files.length) return { text: "", sources: [] };
  const total = files.reduce((n, f) => n + f.content.length, 0);
  if (total <= INLINE_FILES_MAX_CHARS) {
    return {
      text: files.map((f) => `<file name="${f.name}">\n${f.content}\n</file>`).join("\n\n"),
      sources: files.map((f) => f.name),
    };
  }
  const vec = await embedOne(query, "query");
  const rows = db()
    .prepare(`SELECT c.content, c.embedding, f.name FROM file_chunks c JOIN project_files f ON f.id = c.file_id WHERE c.project_id = ?`)
    .all(projectId) as Array<{ content: string; embedding: Buffer | null; name: string }>;
  const picked = vec ? topK(rows, vec, 6, 0.3) : rows.slice(0, 4).map(({ embedding: _e, ...r }) => ({ ...r, score: 0 }));
  return {
    text: picked.map((c) => `<excerpt file="${c.name}">\n${c.content}\n</excerpt>`).join("\n\n"),
    sources: [...new Set(picked.map((c) => c.name))],
  };
}
