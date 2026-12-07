/**
 * Context sent to the model: compaction summary + recent messages, within a token budget.
 * Compaction (manual, or automatic beyond AUTO_COMPACT_PERCENT): old messages are summarized
 * in the database; they stay displayed in the UI but are no longer sent to the model.
 */
import { imagesForModel } from "./attachments";
import { IMAGE_TOKENS } from "./filetypes";
import { config } from "./config";
import { chatOnce, type OllamaMessage } from "./ollama";
import { getConversation, getMessages, setSummary, toOllamaMessages, type MessageRow } from "./conversations";

/** ~3.6 characters per token on average (French + code). Pure. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3.6);

export function estimateMessages(messages: OllamaMessage[]): number {
  return messages.reduce((n, m) => n + estimateTokens(m.content) + (m.tool_calls ? estimateTokens(JSON.stringify(m.tool_calls)) : 0) + (m.images?.length ?? 0) * IMAGE_TOKENS + 4, 0);
}

const shorten = (m: OllamaMessage, max: number): OllamaMessage =>
  m.role === "tool" && m.content.length > max ? { ...m, content: `${m.content.slice(0, max)}\n[… result shortened]` } : m;

/**
 * Tool results from previous exchanges (before the last question) shortened to `max`
 * characters; those of the current exchange are handled by the reading notes (lib/workmem.ts).
 * Rule stable during a reply: the start of the context does not move from one step to the next, and
 * Ollama reuses its cache instead of reprocessing everything (a sliding window invalidated it at every
 * step, ~35 s of reprocessing per step with Code+). Same rule for sending and for the gauge. Pure, tested.
 */
export function shrinkOldTools(messages: OllamaMessage[], max = 1500): OllamaMessage[] {
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  return messages.map((m, i) => (i < lastUser ? shorten(m, max) : m));
}

/**
 * Keeps the end of the history within a token budget. The user's last question is
 * always kept: if its exchange (with its tool results) does not fit, its tool results
 * are shortened further, except the most recent ones. Never starts with an orphan tool result.
 * Pure, tested.
 */
export function trimHistory(messages: OllamaMessage[], budgetTokens: number, oldToolMax = 1500): OllamaMessage[] {
  let msgs = shrinkOldTools(messages, oldToolMax);
  const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
  if (lastUser >= 0 && estimateMessages(msgs.slice(lastUser)) > budgetTokens) {
    // Current exchange too big (many files read): keep the gist of each read
    msgs = msgs.map((m, i) => (i > lastUser && msgs.length - i > 3 ? shorten(m, 400) : m));
  }
  const out: OllamaMessage[] = [];
  let used = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const size = estimateMessages([msgs[i]]);
    // Only cut before the last question, never the question itself or what follows
    if (used + size > budgetTokens && out.length > 0 && i < lastUser) break;
    used += size;
    out.unshift(msgs[i]);
  }
  while (out.length && (out[0].role === "tool" || (out[0].role === "assistant" && out[0].tool_calls?.length))) out.shift();
  return out;
}

/**
 * Where to cut when compacting: keep the last `keep` user/assistant messages, and the cut falls
 * right before a user message (never in the middle of an exchange with tools). -1 = nothing to compact. Pure, tested.
 */
export function pickCompactionCut(rows: Pick<MessageRow, "role">[], keep = 6): number {
  let seen = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].role !== "tool") seen++;
    if (seen >= keep) {
      for (let j = i; j > 0; j--) if (rows[j].role === "user") return j;
      return -1;
    }
  }
  return -1;
}

export type ContextUsage = { tokens: number; limit: number; percent: number; summarized: number; hasSummary: boolean };

export function summaryBlock(summary: string | null): string {
  return summary ? `## Summary of the conversation so far (compacted)\n${summary}` : "";
}

/** `vision` (#28): the model sees images → the most recent ones are sent with their message. */
export function historyFor(conversationId: string, vision = false): { messages: OllamaMessage[]; summary: string | null; summarized: number } {
  const conv = getConversation(conversationId);
  if (!conv) return { messages: [], summary: null, summarized: 0 };
  const rows = getMessages(conversationId, conv.summary_upto);
  const summarized = conv.summary_upto
    ? (getMessages(conversationId).filter((r) => r.id <= conv.summary_upto && r.role !== "tool").length)
    : 0;
  return { messages: toOllamaMessages(rows, imagesForModel(conversationId), vision), summary: conv.summary, summarized };
}

export function usageFor(conversationId: string, systemTokens = 1200, limit = config.contextTokens): ContextUsage {
  const { messages, summary, summarized } = historyFor(conversationId);
  // What is actually sent to the model: old tool results are shortened (like trimHistory)
  const tokens = systemTokens + estimateMessages(shrinkOldTools(messages)) + estimateTokens(summary ?? "");
  return { tokens, limit, percent: Math.min(100, Math.round((tokens / limit) * 100)), summarized, hasSummary: !!summary };
}

export async function compactConversation(conversationId: string, model: string, keep = 6): Promise<{ compacted: number; summary: string } | null> {
  const conv = getConversation(conversationId);
  if (!conv) throw new Error("Conversation not found");
  const rows = getMessages(conversationId, conv.summary_upto);
  let cut = pickCompactionCut(rows, keep);
  // Few messages but many tokens (files read, web pages): keep only the last exchange
  if (cut <= 0) cut = pickCompactionCut(rows, 2);
  if (cut <= 0) return null;
  const old = rows.slice(0, cut);
  const transcript = old
    .map((r) => {
      if (r.role === "tool") return `[tool ${r.tool_name}] ${r.content.slice(0, 1200)}`;
      return `${r.role === "user" ? "User" : "Assistant"}: ${r.content}`;
    })
    .join("\n\n")
    .slice(-90_000);

  const summary = await chatOnce({
    model,
    numCtx: Math.max(config.contextTokens, 16384),
    messages: [
      {
        role: "system",
        content: [
          "You compact a conversation so that an assistant can continue it without the full history.",
          "Write a dense summary in markdown, in the language of the conversation, that keeps:",
          "- the user's goal and the context (project, stack, constraints);",
          "- the decisions made and why;",
          "- the important facts, figures, names, file paths and commands;",
          "- the current state of the code or the work (important final code can be copied as is if it is short);",
          "- the open questions and the next step.",
          'No small talk, no "the user said hello". 700 words maximum.',
        ].join("\n"),
      },
      {
        role: "user",
        content: `${conv.summary ? `Previous summary:\n${conv.summary}\n\n` : ""}Rest of the conversation to merge in:\n\n${transcript}`,
      },
    ],
  });
  const clean = summary.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!clean) throw new Error("The model returned nothing");
  setSummary(conversationId, clean, old[old.length - 1].id);
  return { compacted: old.length, summary: clean };
}
