/**
 * A conversation's working memory (#15) and reading notes (#14).
 *
 * - `work`: notepad kept up to date after each answer (goal, decisions, facts, open
 *   questions), by the already loaded model, in the background.
 * - `files`: reading notes, one per file or page read. During a long answer, old
 *   reads are replaced by their notes (the raw content stays in the database and on screen): the
 *   context frees up without losing the substance.
 *
 * Sent to the model at each step (memoBlock). parseNotes, sourceOf and pickNotable are pure.
 */
import { db } from "./db";
import { chatOnce } from "./ollama";
import type { MessageRow } from "./conversations";

export type WorkMemo = { work: string; files: Record<string, string> };
const EMPTY: WorkMemo = { work: "", files: {} };

/** Content sent to the model instead of a read replaced by its notes. */
export const NOTED_STUB = "[Content replaced by its reading note (working memory); reread the file if you are missing a detail.]";

export function getMemo(conversationId: string): WorkMemo {
  const row = db().prepare(`SELECT memo FROM conversations WHERE id = ?`).get(conversationId) as { memo: string | null } | undefined;
  if (!row?.memo) return { ...EMPTY, files: {} };
  try {
    const m = JSON.parse(row.memo) as Partial<WorkMemo>;
    return { work: typeof m.work === "string" ? m.work : "", files: m.files && typeof m.files === "object" ? m.files : {} };
  } catch {
    return { ...EMPTY, files: {} };
  }
}

export function setMemo(conversationId: string, memo: WorkMemo) {
  db().prepare(`UPDATE conversations SET memo = ? WHERE id = ?`).run(JSON.stringify(memo), conversationId);
}

/** Prompt block: working memory + reading notes (most recent first if too long). */
export function memoBlock(memo: WorkMemo, maxChars = 9000): string {
  const parts: string[] = [];
  if (memo.work.trim()) parts.push(`## Working memory of this conversation\n${memo.work.trim()}`);
  const files = Object.entries(memo.files);
  if (files.length) {
    let budget = maxChars - (parts[0]?.length ?? 0);
    const kept: string[] = [];
    for (const [src, note] of files.reverse()) {
      const entry = `### ${src}\n${note.trim()}`;
      if (entry.length > budget) break;
      kept.unshift(entry);
      budget -= entry.length;
    }
    if (kept.length) parts.push(`## Reading notes (files and pages already read)\n${kept.join("\n\n")}`);
  }
  return parts.join("\n\n");
}

/** Source of a tool result: file path (1st line of read_file), otherwise tool name + beginning. Pure. */
export function sourceOf(row: Pick<MessageRow, "tool_name" | "content">): string {
  const first = row.content.split("\n")[0] ?? "";
  if (row.tool_name === "read_file") return first.replace(/\s*\((?:lignes|lines) [^)]*\)\s*$/, "").trim() || "file";
  if (row.tool_name === "fetch_url") return (row.content.split("\n")[1] ?? first).trim() || "web page";
  return `${row.tool_name ?? "tool"}: ${first.slice(0, 80)}`;
}

/**
 * Reads of the current exchange that can be replaced by notes: tool results after the
 * question, not yet noted, except the `keepLast` most recent. Pure, tested.
 */
export function pickNotable<T extends Pick<MessageRow, "id" | "role" | "status" | "tool_name" | "content">>(rows: T[], afterId: number, keepLast = 3): T[] {
  const tools = rows.filter((r) => r.id > afterId && r.role === "tool" && r.status !== "noted" && r.content.length > 600);
  return keepLast > 0 ? tools.slice(0, Math.max(0, tools.length - keepLast)) : tools;
}

/** "### source\nnote…" → { source: note }. Pure, tested. */
export function parseNotes(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const clean = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  for (const block of clean.split(/^###\s+/m).slice(1)) {
    const [head, ...rest] = block.split("\n");
    const note = rest.join("\n").trim();
    if (head.trim() && note) out[head.trim()] = note.slice(0, 1500);
  }
  return out;
}

/**
 * Replaces reads with their notes: the given model (already loaded) writes one note per source,
 * useful for the question; the reads are marked "noted" (sent in short form).
 * Returns the number of notes written.
 */
export async function writeNotes(conversationId: string, model: string, question: string, rows: MessageRow[]): Promise<number> {
  if (!rows.length) return 0;
  const sources = rows.map((r) => ({ r, src: sourceOf(r) }));
  const raw = await chatOnce({
    model,
    messages: [
      {
        role: "system",
        content: [
          "You take reading notes for an assistant working on the question below.",
          'For EACH source, write a section "### <exact source>" followed by 3 to 8 bullet points:',
          "role of the file or page; key elements (functions, sections, figures) with line numbers;",
          "what is useful for the question; problems or suspicious points spotted.",
          "Be factual and concise: these notes replace the content, which will not be reread.",
          "Write the notes in the language of the question (keep each source heading exactly as given).",
        ].join("\n"),
      },
      {
        role: "user",
        content: `Question: ${question.slice(0, 1500)}\n\n${sources.map(({ r, src }) => `### ${src}\n${r.content.slice(0, 12_000)}`).join("\n\n")}`,
      },
    ],
    signal: AbortSignal.timeout(240_000),
  });
  const notes = parseNotes(raw);
  const memo = getMemo(conversationId);
  let written = 0;
  const mark = db().prepare(`UPDATE messages SET status = 'noted' WHERE id = ?`);
  db().transaction(() => {
    for (const { r, src } of sources) {
      // Note found under its exact source, otherwise a source containing it (the model sometimes shortens)
      const key = notes[src] ? src : Object.keys(notes).find((k) => src.endsWith(k) || k.endsWith(src.split(/[\\/]/).pop() ?? src));
      if (!key) continue;
      delete memo.files[src];
      memo.files[src] = notes[key];
      mark.run(r.id);
      written++;
    }
    setMemo(conversationId, memo);
  })();
  return written;
}

/** After an answer, in the background: updates the notepad (goal, decisions, facts, questions). */
export async function updateWorkMemo(conversationId: string, model: string, userText: string, answerText: string) {
  const memo = getMemo(conversationId);
  const raw = await chatOnce({
    model,
    messages: [
      {
        role: "system",
        content: [
          "You keep the working memory of a conversation, so that an assistant keeps the essentials when older messages are no longer sent to it.",
          "Update the notepad with the last exchange. Markdown format, exactly these sections:",
          "### Goal",
          "### Decisions (with their reason)",
          "### Established facts (figures, names, paths, commands)",
          "### Open questions / next step",
          "Write the notepad in the language of the conversation (section headings included).",
          "Keep what is still true, correct what has changed, remove what is settled. No small talk. 350 words maximum.",
          "If the exchange brings nothing lasting (greeting, isolated question), return the notepad unchanged.",
        ].join("\n"),
      },
      {
        role: "user",
        content: `Current notepad:\n${memo.work || "(empty)"}\n\nLast exchange:\nUser: ${userText.slice(0, 3000)}\n\nAssistant: ${answerText.slice(0, 5000)}`,
      },
    ],
  });
  const work = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!work) return;
  const fresh = getMemo(conversationId); // reading notes may have been added in the meantime
  setMemo(conversationId, { ...fresh, work: work.slice(0, 4000) });
}
