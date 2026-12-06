/**
 * Chemins liés : base (tables links / link_chunks), lecture sur le disque et indexation.
 * Les règles de chemin et de sécurité sont dans lib/links.ts (pures, testées).
 */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path/posix";
import { db, now } from "./db";
import { embedOne, embedTexts } from "./embeddings";
import { chunkText } from "./projects";
import { toBlob, topK } from "./vector";
import {
  HOST_ROOT,
  LIMITS,
  gitignoreMatcher,
  isBinaryName,
  isIgnoredDir,
  isSensitive,
  isWithin,
  looksBinary,
  toContainerPath,
  toHostPath,
} from "./links";

export type Link = {
  id: number;
  project_id: string | null;
  conversation_id: string | null;
  path: string;
  kind: "file" | "dir";
  status: "pending" | "indexing" | "ready" | "error";
  error: string | null;
  file_count: number;
  chunk_count: number;
  skipped: number;
  indexed_at: string | null;
  created_at: string;
  /** Chemin Windows, pour l'affichage. */
  display: string;
};

const withDisplay = (l: Omit<Link, "display">): Link => ({ ...l, display: toHostPath(l.path) });

export function listLinks(owner: { conversationId?: string | null; projectId?: string | null }): Link[] {
  const rows = owner.conversationId
    ? db().prepare(`SELECT * FROM links WHERE conversation_id = ? ORDER BY id`).all(owner.conversationId)
    : owner.projectId
      ? db().prepare(`SELECT * FROM links WHERE project_id = ? ORDER BY id`).all(owner.projectId)
      : [];
  return (rows as Omit<Link, "display">[]).map(withDisplay);
}

/** Tout ce qui est lié pour une réponse : la conversation et son projet. */
export function linksFor(conversationId: string, projectId: string | null): Link[] {
  return [...listLinks({ conversationId }), ...(projectId ? listLinks({ projectId }) : [])];
}

export function getLink(id: number): Link | null {
  const row = db().prepare(`SELECT * FROM links WHERE id = ?`).get(id) as Omit<Link, "display"> | undefined;
  return row ? withDisplay(row) : null;
}

export class LinkError extends Error {}

/** Vérifie qu'un chemin peut être lié (existe, monté, pas sensible), sans rien enregistrer. */
export async function checkPath(input: string): Promise<{ path: string; kind: "file" | "dir"; display: string }> {
  const p = toContainerPath(input);
  if (!p) throw new LinkError(`Chemin invalide : « ${input} ». Donne un chemin complet, par exemple F:\\dev\\monprojet.`);
  const drive = p.split("/").slice(0, 3).join("/");
  const mounted = await stat(drive).then(() => true, () => false);
  if (!mounted) throw new LinkError(`Le disque ${toHostPath(drive)} n'est pas accessible à Atelier : ajoute-le à ATELIER_MOUNTS dans .env, puis make up.`);
  const real = await realpath(p).catch(() => null);
  if (!real) throw new LinkError(`Introuvable : ${toHostPath(p)}`);
  if (!real.startsWith(HOST_ROOT + "/")) throw new LinkError("Ce chemin mène hors des disques montés (lien symbolique).");
  const sensitive = isSensitive(real);
  if (sensitive) throw new LinkError(`Refusé : « ${sensitive} » est un emplacement sensible (clés, secrets), jamais lu par Atelier.`);
  const st = await stat(real);
  const kind = st.isDirectory() ? "dir" : "file";
  if (kind === "file" && (isBinaryName(real) || st.size > LIMITS.maxFileBytes)) throw new LinkError("Seuls les fichiers texte ou code de moins d'1 Mo peuvent être liés.");
  return { path: real, kind, display: toHostPath(real) };
}

/** Vérifie et enregistre un chemin, puis lance son indexation en fond. */
export async function addLink(input: string, owner: { conversationId?: string; projectId?: string }): Promise<Link> {
  if (!owner.conversationId === !owner.projectId) throw new LinkError("Lien attaché à une conversation ou à un projet");
  const { path: real, kind } = await checkPath(input);
  const col = owner.conversationId ? "conversation_id" : "project_id";
  const ownerId = owner.conversationId ?? owner.projectId;
  const existing = db().prepare(`SELECT id FROM links WHERE ${col} = ? AND path = ?`).get(ownerId, real) as { id: number } | undefined;
  if (existing) return getLink(existing.id)!;
  const info = db().prepare(`INSERT INTO links (${col}, path, kind) VALUES (?, ?, ?)`).run(ownerId, real, kind);
  const id = Number(info.lastInsertRowid);
  void syncLink(id);
  return getLink(id)!;
}

export function removeLink(id: number): boolean {
  return db().prepare(`DELETE FROM links WHERE id = ?`).run(id).changes > 0;
}

// ── Parcours du disque ─────────────────────────────────────────────────────────

type FileEntry = { abs: string; rel: string; size: number; mtimeMs: number };

/** Fichiers texte lisibles d'un lien (dossiers ignorés, sensibles, binaires et .gitignore écartés). */
async function walk(link: Pick<Link, "path" | "kind">): Promise<{ files: FileEntry[]; skipped: number; truncated: boolean }> {
  if (link.kind === "file") {
    const st = await stat(link.path);
    return { files: [{ abs: link.path, rel: path.basename(link.path), size: st.size, mtimeMs: Math.round(st.mtimeMs) }], skipped: 0, truncated: false };
  }
  const ignore = gitignoreMatcher(await readFile(path.join(link.path, ".gitignore"), "utf8").catch(() => ""));
  const files: FileEntry[] = [];
  let skipped = 0;
  let truncated = false;
  const visit = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (files.length >= LIMITS.maxFilesPerLink) {
        truncated = true;
        return;
      }
      const abs = path.join(dir, e.name);
      const rel = path.relative(link.path, abs);
      if (isSensitive(abs) || ignore(rel, e.isDirectory())) continue;
      if (e.isDirectory()) {
        if (!isIgnoredDir(e.name)) await visit(abs);
      } else if (e.isFile()) {
        if (isBinaryName(e.name)) continue;
        const st = await stat(abs).catch(() => null);
        if (!st) continue;
        if (st.size > LIMITS.maxFileBytes) {
          skipped++;
          continue;
        }
        files.push({ abs, rel, size: st.size, mtimeMs: Math.round(st.mtimeMs) });
      }
    }
  };
  await visit(link.path);
  return { files, skipped, truncated };
}

// ── Indexation ────────────────────────────────────────────────────────────────

const g = globalThis as unknown as { __atelierLinkSync?: Map<number, Promise<void>> };
const syncing = (g.__atelierLinkSync ??= new Map());

/** (Ré)indexe un lien : seuls les fichiers nouveaux ou modifiés sont relus et vectorisés. */
export function syncLink(id: number): Promise<void> {
  const running = syncing.get(id);
  if (running) return running;
  const job = (async () => {
    const link = getLink(id);
    if (!link) return;
    const d = db();
    d.prepare(`UPDATE links SET status = 'indexing', error = NULL WHERE id = ?`).run(id);
    try {
      const { files, skipped, truncated } = await walk(link);
      const known = new Map(
        (d.prepare(`SELECT rel_path, max(mtime_ms) AS m FROM link_chunks WHERE link_id = ? GROUP BY rel_path`).all(id) as { rel_path: string; m: number }[]).map(
          (r) => [r.rel_path, r.m],
        ),
      );
      const present = new Set(files.map((f) => f.rel));
      const del = d.prepare(`DELETE FROM link_chunks WHERE link_id = ? AND rel_path = ?`);
      for (const rel of known.keys()) if (!present.has(rel)) del.run(id, rel);

      const ins = d.prepare(`INSERT INTO link_chunks (link_id, rel_path, mtime_ms, idx, content, embedding) VALUES (?, ?, ?, ?, ?, ?)`);
      let bytes = 0;
      let tooBig = false;
      for (const f of files) {
        bytes += f.size;
        if (bytes > LIMITS.maxIndexedBytesPerLink) {
          tooBig = true;
          break;
        }
        if (known.get(f.rel) === f.mtimeMs) continue;
        const buf = await readFile(f.abs).catch(() => null);
        if (!buf || looksBinary(buf)) {
          del.run(id, f.rel);
          continue;
        }
        const chunks = chunkText(buf.toString("utf8"));
        const vecs = chunks.length ? await embedTexts(chunks.map((c) => `${f.rel}\n${c}`), "document") : [];
        d.transaction(() => {
          del.run(id, f.rel);
          chunks.forEach((c, i) => ins.run(id, f.rel, f.mtimeMs, i, c, vecs[i] ? toBlob(vecs[i]!) : null));
        })();
      }
      const counts = d.prepare(`SELECT count(DISTINCT rel_path) AS files, count(*) AS chunks FROM link_chunks WHERE link_id = ?`).get(id) as { files: number; chunks: number };
      const note = truncated || tooBig ? `Dossier très gros : seule une partie est indexée (${counts.files} fichiers). Lie un sous-dossier plus précis.` : null;
      d.prepare(`UPDATE links SET status = 'ready', error = ?, file_count = ?, chunk_count = ?, skipped = ?, indexed_at = ? WHERE id = ?`).run(
        note,
        counts.files,
        counts.chunks,
        skipped,
        now(),
        id,
      );
    } catch (err) {
      d.prepare(`UPDATE links SET status = 'error', error = ? WHERE id = ?`).run((err as Error).message.slice(0, 300), id);
    }
  })().finally(() => syncing.delete(id));
  syncing.set(id, job);
  return job;
}

/** À chaque message : resynchronise en fond les liens indexés il y a plus d'une minute. */
export function refreshStale(links: Link[]) {
  const limit = Date.now() - 60_000;
  for (const l of links) if (!syncing.has(l.id) && (!l.indexed_at || Date.parse(l.indexed_at) < limit)) void syncLink(l.id);
}

// ── Accès pour le modèle ─────────────────────────────────────────────────────

/**
 * Chemin demandé par le modèle (Windows, /host/…, ou relatif à un dossier lié) → chemin réel
 * autorisé, ou une erreur lisible. Liens symboliques résolus avant le contrôle.
 */
export async function resolveAllowed(requested: string, links: Link[]): Promise<{ path: string; link: Link } | { error: string }> {
  if (!links.length) return { error: "Aucun fichier ni dossier n'est lié à cette conversation." };
  const req = requested.trim();
  const candidates: string[] = [];
  const abs = toContainerPath(req);
  if (abs) candidates.push(abs);
  else if (req && !req.split(/[\\/]/).includes("..")) {
    for (const l of links) if (l.kind === "dir") candidates.push(path.join(l.path, req.replace(/\\/g, "/").replace(/^\.?\//, "")));
  }
  if (!candidates.length) return { error: `Chemin invalide : « ${requested} »` };
  for (const c of candidates) {
    const real = await realpath(c).catch(() => null);
    if (!real) continue;
    const link = links.find((l) => isWithin(real, l.path));
    if (!link) return { error: `Pas accès : ${toHostPath(real)} n'est pas dans un chemin lié.` };
    const s = isSensitive(real);
    if (s) return { error: `Refusé : « ${s} » est un emplacement sensible.` };
    return { path: real, link };
  }
  return { error: `Introuvable dans les chemins liés : « ${requested} »` };
}

export async function listTree(dir: string, depth: number): Promise<string> {
  const lines: string[] = [];
  let count = 0;
  const visit = async (d: string, level: number) => {
    const entries = (await readdir(d, { withFileTypes: true }).catch(() => [])).sort((a, b) =>
      a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1,
    );
    for (const e of entries) {
      if (count >= LIMITS.listMaxEntries) return;
      const abs = path.join(d, e.name);
      if (isSensitive(abs)) continue;
      const indent = "  ".repeat(level);
      if (e.isDirectory()) {
        if (isIgnoredDir(e.name)) {
          lines.push(`${indent}${e.name}/ (ignoré)`);
          count++;
          continue;
        }
        lines.push(`${indent}${e.name}/`);
        count++;
        if (level + 1 < depth) await visit(abs, level + 1);
      } else if (e.isFile()) {
        const st = await stat(abs).catch(() => null);
        lines.push(`${indent}${e.name}${st ? ` (${st.size < 1024 ? `${st.size} o` : `${Math.round(st.size / 1024)} Ko`})` : ""}`);
        count++;
      }
    }
  };
  await visit(dir, 0);
  if (count >= LIMITS.listMaxEntries) lines.push(`… (liste coupée à ${LIMITS.listMaxEntries} entrées, précise un sous-dossier)`);
  return lines.join("\n") || "(dossier vide)";
}

export async function readLines(file: string, start?: number, end?: number): Promise<{ text: string; total: number; from: number; to: number; cut: boolean }> {
  const st = await stat(file);
  if (st.isDirectory()) throw new Error("C'est un dossier : utilise list_files.");
  if (isBinaryName(file) || st.size > LIMITS.maxFileBytes) throw new Error("Fichier binaire ou de plus d'1 Mo : non lisible.");
  const buf = await readFile(file);
  if (looksBinary(buf)) throw new Error("Fichier binaire : non lisible.");
  const all = buf.toString("utf8").split(/\r?\n/);
  const from = Math.max(1, start ?? 1);
  let to = Math.min(all.length, end ?? from + LIMITS.readMaxLines - 1, from + LIMITS.readMaxLines - 1);
  let out = all.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)}  ${l}`);
  let text = out.join("\n");
  let cut = to < all.length && end === undefined;
  if (text.length > LIMITS.readMaxChars) {
    while (text.length > LIMITS.readMaxChars && out.length > 1) out = out.slice(0, Math.floor(out.length * 0.8));
    to = from + out.length - 1;
    text = out.join("\n");
    cut = true;
  }
  return { text, total: all.length, from, to, cut };
}

/** Recherche dans les fichiers indexés : par le sens et par mot (chemin ou contenu). */
export async function searchLinked(query: string, links: Link[], limit = 8): Promise<{ rel: string; link: Link; content: string; score: number }[]> {
  if (!links.length) return [];
  const ids = links.map((l) => l.id);
  const ph = ids.map(() => "?").join(",");
  const rows = db().prepare(`SELECT link_id, rel_path, content, embedding FROM link_chunks WHERE link_id IN (${ph})`).all(...ids) as {
    link_id: number;
    rel_path: string;
    content: string;
    embedding: Buffer | null;
  }[];
  const byId = new Map(links.map((l) => [l.id, l]));
  const out = new Map<string, { rel: string; link: Link; content: string; score: number }>();
  const q = query.toLowerCase();
  for (const r of rows) {
    if (r.rel_path.toLowerCase().includes(q) || r.content.toLowerCase().includes(q)) {
      out.set(`${r.link_id}:${r.rel_path}:${r.content.slice(0, 40)}`, { rel: r.rel_path, link: byId.get(r.link_id)!, content: r.content, score: 1 });
    }
  }
  const vec = await embedOne(query, "query");
  if (vec) {
    for (const r of topK(rows, vec, limit, 0.3)) {
      const k = `${r.link_id}:${r.rel_path}:${r.content.slice(0, 40)}`;
      if (!out.has(k)) out.set(k, { rel: r.rel_path, link: byId.get(r.link_id)!, content: r.content, score: r.score });
    }
  }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Bloc du prompt système : ce qui est lié, plus les passages utiles pour ce message. */
export async function linkedContext(links: Link[], query: string): Promise<string> {
  if (!links.length) return "";
  const list = links
    .map((l) => {
      const state = l.status === "ready" ? `${l.file_count} fichier(s) indexé(s)` : l.status === "error" ? `erreur : ${l.error}` : "indexation en cours";
      return `- ${l.display} (${l.kind === "dir" ? "dossier" : "fichier"}, ${state})`;
    })
    .join("\n");
  let body = "";
  // Un seul petit fichier : donné en entier
  if (links.length === 1 && links[0].kind === "file") {
    const r = await readLines(links[0].path).catch(() => null);
    if (r && !r.cut && r.text.length <= 12_000) body = `<fichier chemin="${links[0].display}">\n${r.text}\n</fichier>`;
  }
  if (!body && query.trim()) {
    const hits = await searchLinked(query, links, 6).catch(() => []);
    body = hits.map((h) => `<extrait chemin="${toHostPath(path.join(h.link.kind === "dir" ? h.link.path : path.dirname(h.link.path), h.rel))}">\n${h.content}\n</extrait>`).join("\n\n");
  }
  return [
    "## Fichiers et dossiers liés (lecture seule, sur la machine de l'utilisateur)",
    list,
    "Tu peux les explorer avec list_files, read_file (numéros de ligne) et search_files. Cherche d'abord avec search_files, puis lis seulement les fichiers utiles (6 au plus par étape). Lis un fichier avant d'affirmer quoi que ce soit sur son contenu, et cite son chemin.",
    body,
  ]
    .filter(Boolean)
    .join("\n\n");
}
