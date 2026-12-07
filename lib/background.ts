/**
 * Background tasks after a reply: embeddings, title, automatic memory.
 * A single queue, always with the model already loaded (no VRAM reload = no wait).
 * Same context size as the conversation (default num_ctx): changing it would make Ollama reload the
 * model, twice per reply (seen in the logs, see #5).
 */
import { config } from "./config";
import { db } from "./db";
import { chatOnce } from "./ollama";
import { embedPendingMessages } from "./history";
import { addMemory, listMemories } from "./memory";
import { updateWorkMemo } from "./workmem";

const g = globalThis as unknown as { __atelierQueue?: Promise<unknown> };

export function enqueue(label: string, task: () => Promise<unknown>) {
  const prev = g.__atelierQueue ?? Promise.resolve();
  g.__atelierQueue = prev.then(task).catch((err) => console.warn(`[atelier] tâche « ${label} » :`, (err as Error).message));
}

export function afterAnswer(opts: {
  conversationId: string;
  projectId: string | null;
  model: string;
  userText: string;
  answerText: string;
  isFirstExchange: boolean;
}) {
  enqueue("embeddings", () => embedPendingMessages(opts.conversationId));
  // Conversation working memory (#15): after every reply that has content
  if (opts.answerText.trim()) enqueue("mémoire de travail", () => updateWorkMemo(opts.conversationId, opts.model, opts.userText, opts.answerText));
  if (opts.isFirstExchange) enqueue("titre", () => generateTitle(opts.conversationId, opts.model, opts.userText, opts.answerText));
  if (config.autoMemory && opts.answerText.trim()) {
    enqueue("mémoire", () => extractMemories(opts.conversationId, opts.projectId, opts.model, opts.userText, opts.answerText));
  }
}

/** Cleans a title returned by the model. Pure, tested. */
export function cleanTitle(raw: string): string {
  const line =
    raw
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return line
    .replace(/^(titre|title)\s*:\s*/i, "")
    .replace(/^["'«»*#\s]+|["'«»*.\s]+$/g, "")
    .slice(0, 80);
}

export async function generateTitle(conversationId: string, model: string, userText: string, answerText: string) {
  const raw = await chatOnce({
    model,
    messages: [
      {
        role: "system",
        content: "Give this conversation a title. Reply ONLY with the title: 3 to 6 words, in the language of the user's message, without quotes or a final period.",
      },
      { role: "user", content: `User: ${userText.slice(0, 1200)}\n\nAssistant: ${answerText.slice(0, 1200)}` },
    ],
  });
  const title = cleanTitle(raw);
  if (title) db().prepare(`UPDATE conversations SET title = ? WHERE id = ? AND title = 'Nouvelle conversation'`).run(title, conversationId);
}

const MEMORY_SCHEMA = {
  type: "object",
  properties: {
    facts: {
      type: "array",
      items: {
        type: "object",
        properties: { fact: { type: "string" }, scope: { type: "string", enum: ["global", "project"] } },
        required: ["fact", "scope"],
      },
    },
  },
  required: ["facts"],
};

export type ExtractedFact = { fact: string; scope: "global" | "project" };

/** Reads the JSON output of the extraction. Pure, tested. */
export function parseFacts(raw: string): ExtractedFact[] {
  try {
    const data = JSON.parse(raw) as { facts?: unknown };
    if (!Array.isArray(data.facts)) return [];
    return data.facts
      .map((f): ExtractedFact | null => {
        if (typeof f === "string") return { fact: f.trim(), scope: "global" };
        if (f && typeof f === "object" && typeof (f as { fact?: unknown }).fact === "string") {
          const o = f as { fact: string; scope?: string };
          return { fact: o.fact.trim(), scope: o.scope === "project" ? "project" : "global" };
        }
        return null;
      })
      .filter((f): f is ExtractedFact => !!f && f.fact.length >= 8 && f.fact.length <= 300)
      .slice(0, 5);
  } catch {
    return [];
  }
}

export async function extractMemories(conversationId: string, projectId: string | null, model: string, userText: string, answerText: string) {
  const known = (await listMemories({ projectId })).slice(0, 80).map((m) => `- ${m.content}`).join("\n") || "(nothing)";
  const raw = await chatOnce({
    model,
    format: MEMORY_SCHEMA,
    messages: [
      {
        role: "system",
        content: [
          "You keep the long-term memory of a personal assistant.",
          "From the last exchange, extract ONLY the lasting facts the user stated about themselves:",
          "identity, job, stack, tools, hardware, ongoing projects, answer preferences, decisions.",
          "Exclude: details of a one-off task, the assistant's suggestions, assumptions, and any sensitive data",
          "(health, finances, political opinions, religion, logins, passwords, addresses).",
          'Each fact: a self-contained sentence in the third person ("The user…"), always written in English, whatever the language of the conversation. Ignore what is already known.',
          projectId
            ? 'scope "project" for a fact specific to the current project, "global" for a fact about the user in general.'
            : 'scope always "global".',
          'Answer in JSON {"facts":[{"fact":"…","scope":"global"}]}. Most of the time the list is empty.',
          "",
          "Already known:",
          known,
        ].join("\n"),
      },
      { role: "user", content: `User: ${userText.slice(0, 3000)}\n\nAssistant: ${answerText.slice(0, 1200)}` },
    ],
  });
  for (const f of parseFacts(raw)) {
    await addMemory(f.fact, "auto", { projectId: f.scope === "project" ? projectId : null, conversationId });
  }
}
