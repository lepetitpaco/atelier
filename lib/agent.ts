/**
 * Agent loop: the model streams its answer, calls tools if needed, we run them and go again,
 * until an answer without tools (or the mode's limit). Everything is saved as it goes: a Stop
 * or a closed tab keeps the partial answer (status "interrupted").
 *
 * Context sent: system prompt (+ mode addendum) · project instructions and files ·
 * relevant memory (global + project) · compaction summary · recent messages.
 */
import { cleanImages, hasImages, insertAttachments } from "./attachments";
import { config, systemPromptBase } from "./config";
import { chatStream, listLoaded, modelSeesImages, sameModel, type OllamaMessage, type ToolCall } from "./ollama";
import { toolSpecs, runTool, parseToolArgs, type ToolResult } from "./tools";
import { getMemo, memoBlock, pickNotable, writeNotes } from "./workmem";
import { searchMemories, formatMemoriesForPrompt } from "./memory";
import { getMode } from "./modes";
import type { Mode } from "./catalog";
import { getProject, projectKnowledge } from "./projects";
import {
  createConversation,
  getConversation,
  getMessages,
  insertMessage,
  deleteMessagesFrom,
  setMessageStats,
  touchConversation,
  updateConversation,
} from "./conversations";
import { compactConversation, estimateMessages, estimateTokens, historyFor, summaryBlock, trimHistory, usageFor } from "./context";
import { afterAnswer } from "./background";
import { recordUsage } from "./usage";
import { cancelWarmup } from "./warmup";
import { addLink, linkedContext, linksFor, listLinks, refreshStale } from "./linkstore";
import { routeMessage, type Route } from "./router";
import type { ChatRequest, RunStats, StreamEvent } from "./types";
import { asLang, modeLabel, translate, translatePlural, type Key, type Lang } from "./i18n";

const g = globalThis as unknown as { __atelierRuns?: Map<string, AbortController> };
const runs = (g.__atelierRuns ??= new Map());

// ── Smart context (#14, #15, #16) ───────────────────────────────────────────
/** Max file reads per step: beyond that, the tool asks to work with what has been read. */
const READS_PER_STEP = 6;
/** Share of the context above which old reads become notes, mid-answer. */
const NOTES_AT = 0.6;
/** Scout steps (small model) before the big model takes over. */
const SCOUT_STEPS = 4;
/** Modes tried in Auto when the message has images and the chosen mode can't see them (#28). */
const VISION_FALLBACK = ["polyvalent", "rapide", "reflechi"] as const; // never Deep research on its own (CLAUDE.md)
const SCOUT_ADDENDUM = [
  "## Scouting phase",
  "You are the scout: a more powerful model will answer afterwards, based on what you have read.",
  "Explore with list_files and search_files, then read the files relevant to the question (at most 6 per step).",
  'Do not write any analysis or answer: when you have read enough, reply only "Scouting done."',
].join("\n");
const AFTER_SCOUT =
  'A scout has already explored and read files: its notes are under "Reading notes". Start from these notes; reread a file only to check a specific point or to read what is really missing.';
const RECALL_HINT =
  "Older messages of this conversation are no longer sent to you (see the summary and the working memory). To find a specific detail, use search_history with this_conversation: true.";

export function stopRun(conversationId: string): boolean {
  const c = runs.get(conversationId);
  if (!c) return false;
  c.abort();
  return true;
}

export const isRunning = (conversationId: string) => runs.has(conversationId);

function dateLine() {
  return `Current date and time: ${new Date().toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: process.env.TZ || "Europe/Paris" })}.`;
}

export async function* runChat(req: ChatRequest, clientSignal: AbortSignal): AsyncGenerator<StreamEvent> {
  const content = (req.content ?? "").trim();
  // Interface language (#23): only for the statuses and errors shown; the instructions
  // sent to the model are in English, and the model answers in the user's language.
  const lang = asLang(req.lang);
  const tr = (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars);

  // ── Conversation, mode, model ──────────────────────────────────────────
  let conv = req.conversationId ? getConversation(req.conversationId) : null;
  if (req.conversationId && !conv) {
    yield { type: "error", message: tr("server.convNotFound") };
    return;
  }
  // Auto mode (#8): the router picks this message's mode; the conversation stays on "auto"
  const requested = req.mode ?? conv?.mode ?? "polyvalent";
  let route: Route | null = null;
  let mode: Mode;
  if (requested === "auto" && !req.model?.trim()) {
    const routeText = content || (req.regenerateFrom && conv ? (getMessages(conv.id).find((r) => r.id === req.regenerateFrom)?.content ?? "") : "");
    const hasLinks =
      !!req.links?.length ||
      (conv ? linksFor(conv.id, conv.project_id).length > 0 : !!req.projectId && listLinks({ projectId: req.projectId }).length > 0);
    route = await routeMessage(routeText, { previousModel: conv?.model, hasLinks });
    mode = getMode(route.mode);
  } else mode = getMode(requested);
  // Attached images (#28): in Auto, a mode whose model sees them; otherwise we warn (they'll be mentioned in text)
  const images = cleanImages(req.images);
  const regenImages = !!req.regenerateFrom && !!conv && hasImages(conv.id, req.regenerateFrom);
  const withImages = images.length > 0 || regenImages;
  let visionNote: string | null = null;
  if (withImages && !req.model?.trim() && !(await modelSeesImages(mode.model))) {
    if (route) {
      for (const id of VISION_FALLBACK) {
        const alt = getMode(id);
        if (await modelSeesImages(alt.model)) {
          mode = alt;
          route = { ...route, mode: id, reason: `${route.reason} · images` };
          break;
        }
      }
    } else visionNote = tr("status.noVision", { model: mode.model });
  }
  const model = req.model?.trim() || mode.model;
  const storedMode = requested === "auto" ? "auto" : mode.id;
  if (!conv) conv = createConversation({ projectId: req.projectId ?? null, mode: storedMode, model });
  else if (conv.mode !== storedMode || conv.model !== model) updateConversation(conv.id, { mode: storedMode, model });
  const convId = conv.id;
  const project = getProject(conv.project_id);
  const webEnabled = req.web === false ? false : mode.web !== false;

  // ── User message ───────────────────────────────────────────────────────
  let userText = content;
  let userMessageId: number | null = null;
  if (req.regenerateFrom) {
    const rows = getMessages(convId);
    const target = rows.find((r) => r.id === req.regenerateFrom && r.role === "user");
    if (!target) {
      yield { type: "error", message: tr("server.regenNotFound") };
      return;
    }
    userText = target.content;
    userMessageId = target.id;
    const next = rows.find((r) => r.id > target.id);
    if (next) deleteMessagesFrom(convId, next.id);
  } else {
    if (!content && !images.length) {
      yield { type: "error", message: tr("server.emptyMessage") };
      return;
    }
    if (req.editMessageId) deleteMessagesFrom(convId, req.editMessageId);
    userMessageId = insertMessage({ conversationId: convId, role: "user", content }).id;
    if (images.length) insertAttachments(convId, userMessageId, images);
  }
  touchConversation(convId);
  yield { type: "start", conversationId: convId, userMessageId, model, mode: mode.id };
  if (route) yield { type: "status", text: tr("status.auto", { mode: modeLabel(mode, lang), reason: route.reason }) };
  if (visionNote) yield { type: "status", text: visionNote };

  // ── Linked paths sent with the message (new conversation) ──────────────
  for (const p of (req.links ?? []).slice(0, 20)) {
    try {
      await addLink(p, { conversationId: convId });
    } catch (err) {
      yield { type: "status", text: (err as Error).message };
    }
  }

  const controller = new AbortController();
  runs.get(convId)?.abort();
  runs.set(convId, controller);
  const onClientAbort = () => controller.abort();
  clientSignal.addEventListener("abort", onClientAbort);

  // A warmup of another model would make this message wait behind it
  cancelWarmup(model);

  const started = Date.now();
  const stats: RunStats = { model, mode: mode.id, outputTokens: 0, ...(route ? { auto: { reason: route.reason, by: route.by, suggest: route.suggest } } : {}) };
  let lastAnswer = "";
  let lastMessageId: number | null = null;
  // For the usage log (lib/usage.ts)
  const log = { status: "ok" as "ok" | "interrupted" | "error", error: undefined as string | undefined, answerChars: 0, steps: 0, tools: [] as string[], toolErrors: 0, compacted: false, contextPercent: undefined as number | undefined, notes: 0, notesMs: 0, truncated: false };

  try {
    // ── Fixed context of the answer ──────────────────────────────────────
    const [memories, knowledge] = await Promise.all([
      searchMemories(userText, { projectId: conv.project_id, limit: 8 }).catch(() => []),
      project ? projectKnowledge(project.id, userText).catch(() => ({ text: "", sources: [] as string[] })) : Promise.resolve({ text: "", sources: [] as string[] }),
    ]);
    stats.memoriesUsed = memories.length;
    stats.knowledge = knowledge.sources;

    const links = linksFor(convId, conv.project_id);
    refreshStale(links);
    const linked = await linkedContext(links, userText).catch(() => "");

    const baseSystem = [
      systemPromptBase(),
      dateLine(),
      mode.addendum ? `## Mode "${mode.labelEn ?? mode.label}"\n${mode.addendum}` : "",
      webEnabled ? "" : "The web is disabled: do not use web_search or fetch_url.",
      project ? `## Project "${project.name}"${project.description ? `\n${project.description}` : ""}` : "",
      project?.instructions ? `## Project instructions\n${project.instructions}` : "",
      knowledge.text ? `## Project files (knowledge)\n${knowledge.text}` : "",
      linked,
      formatMemoriesForPrompt(memories),
    ]
      .filter(Boolean)
      .join("\n\n");

    // ── Automatic compaction if the context overflows ────────────────────
    const usage = usageFor(convId, estimateTokens(baseSystem));
    log.contextPercent = usage.percent;
    if (usage.percent >= config.autoCompactPercent) {
      yield { type: "status", text: tr("status.compacting") };
      try {
        const r = await compactConversation(convId, model);
        if (r) {
          log.compacted = true;
          yield { type: "compacted", count: r.compacted };
        }
      } catch (err) {
        console.warn("[atelier] auto compaction failed:", (err as Error).message);
      }
    }

    const isFirstExchange = getMessages(convId).filter((m) => m.role === "assistant").length === 0;
    const tools = toolSpecs(webEnabled, links.length > 0);
    // Model not in memory yet: say so, loading can take from a few seconds to a minute
    // The first model to work: the scout if there is one (#14), otherwise the mode's
    // Scout only on the first look: the conversation hasn't read any file yet (#17)
    const useScout = !!route?.scout && !getMessages(convId).some((r) => r.role === "tool" && r.id < (userMessageId ?? 0));
    const firstModel = useScout ? getMode("rapide").model : model;
    const inMemory = (await listLoaded().catch(() => [])).some((l) => sameModel(l.name, firstModel));
    if (!inMemory) yield { type: "status", text: tr("status.loading", { model: firstModel }) };
    let firstToken = true;

    // Web mode: the first search is made automatically, the prompt instruction isn't enough (#11).
    // Saved as a real tool call: the model starts from the results and can search again.
    if (mode.web === "force" && webEnabled) {
      const query = userText.replace(/<fichier[\s\S]*?<\/fichier>|<file\b[\s\S]*?<\/file>/g, "").trim().slice(0, 200);
      if (query) {
        const args = { query };
        const call: ToolCall = { function: { name: "web_search", arguments: args } };
        const saved = insertMessage({ conversationId: convId, role: "assistant", content: "", toolCalls: [call], model });
        const id = `${saved.id}-0`;
        yield { type: "tool_call", id, name: "web_search", args };
        const result = await runTool("web_search", args, { conversationId: convId, projectId: conv.project_id, webEnabled, links });
        log.tools.push("web_search");
        if (result.error) log.toolErrors++;
        insertMessage({
          conversationId: convId,
          role: "tool",
          content: result.content,
          toolName: "web_search",
          stats: { summary: result.summary, error: !!result.error, args, data: result.data ?? null },
        });
        yield { type: "tool_result", id, name: "web_search", summary: result.summary, error: result.error, data: result.data };
      }
    }

    // Scout then expert (#14): for a big request, the small model explores and its reads
    // become notes; the big model starts from these notes instead of rereading everything.
    // Only for a conversation's first look: if there are already notes, we use them
    const scout = useScout ? { model: getMode("rapide").model, steps: SCOUT_STEPS } : null;
    let phase: "scout" | "expert" = scout ? "scout" : "expert";
    let stepModel = scout ? scout.model : model;
    let scoutDone = false;
    let retriedEmpty = false;
    const maxSteps = mode.maxToolSteps + (scout ? scout.steps : 0);
    if (scout) {
      stats.scout = scout.model;
      yield { type: "status", text: tr("status.scout", { model: scout.model, mode: modeLabel(mode, lang) }) };
    }

    for (let step = 0; step <= maxSteps; step++) {
      // End of scouting: all its reads become notes, then the big model takes over
      if (scout && phase === "scout" && (scoutDone || step >= scout.steps)) {
        const reads = pickNotable(getMessages(convId), userMessageId ?? 0, 0);
        if (reads.length) {
          yield { type: "status", text: translatePlural(lang, "status.scoutNotes", reads.length) };
          const t0 = Date.now();
          log.notes += await writeNotes(convId, stepModel, userText, reads).catch(() => 0);
          log.notesMs += Date.now() - t0;
        }
        phase = "expert";
        stepModel = model;
        const ready = (await listLoaded().catch(() => [])).some((l) => sameModel(l.name, model));
        yield { type: "status", text: tr(ready ? "status.deepen" : "status.deepenLoading", { mode: modeLabel(mode, lang), model }) };
      }
      // Context filling up during the answer: old reads become notes (#14)
      if (step > 0 && phase === "expert") {
        const { messages: h0, summary: s0 } = historyFor(convId, await modelSeesImages(stepModel));
        const used = estimateTokens(baseSystem) + estimateTokens(s0 ?? "") + estimateTokens(memoBlock(getMemo(convId))) + estimateMessages(h0);
        if (used > config.contextTokens * NOTES_AT) {
          const reads = pickNotable(getMessages(convId), userMessageId ?? 0, 3);
          if (reads.length >= 3) {
            yield { type: "status", text: tr("status.notes", { n: reads.length }) };
            const t0 = Date.now();
            log.notes += await writeNotes(convId, stepModel, userText, reads).catch(() => 0);
            log.notesMs += Date.now() - t0;
          }
        }
      }

      const { messages: hist, summary } = historyFor(convId, await modelSeesImages(stepModel));
      const system = [baseSystem, phase === "scout" ? SCOUT_ADDENDUM : scout ? AFTER_SCOUT : "", summaryBlock(summary), memoBlock(getMemo(convId)), summary ? RECALL_HINT : ""]
        .filter(Boolean)
        .join("\n\n");
      const budget = config.contextTokens - estimateTokens(system) - 2048; // margin for the answer
      const messages: OllamaMessage[] = [{ role: "system", content: system }, ...trimHistory(hist, Math.max(2048, budget))];
      const allowTools = step < maxSteps && !retriedEmpty;
      if (retriedEmpty) messages.push({ role: "user", content: "Now answer my question based on what you have read, without calling any tool, in the language of our conversation." });
      log.steps = step + 1;

      let text = "";
      let thinking = "";
      const calls: ToolCall[] = [];

      try {
        for await (const chunk of chatStream({
          model: stepModel,
          messages,
          tools: allowTools ? tools : undefined,
          think: phase === "scout" ? false : mode.think,
          temperature: mode.temperature,
          signal: controller.signal,
        })) {
          const m = chunk.message;
          if (firstToken && (m?.content || m?.thinking || m?.tool_calls)) {
            stats.firstTokenMs = Date.now() - started;
            firstToken = false;
          }
          // The scout doesn't answer (#17): its text is neither streamed nor kept, only its tools count
          if (m?.thinking && phase === "expert") {
            thinking += m.thinking;
            yield { type: "thinking", text: m.thinking };
          }
          if (m?.content && phase === "expert") {
            text += m.content;
            yield { type: "token", text: m.content };
          }
          if (m?.tool_calls?.length) calls.push(...m.tool_calls);
          if (chunk.done && chunk.done_reason === "length") {
            // Context full: the answer is cut off, say so (#17)
            log.truncated = true;
            yield { type: "status", text: tr("status.cutOff") };
          }
          if (chunk.done) {
            stats.promptTokens = chunk.prompt_eval_count ?? estimateMessages(messages);
            stats.outputTokens = (stats.outputTokens ?? 0) + (chunk.eval_count ?? 0);
            if (chunk.load_duration && step === 0) stats.loadMs = Math.round(chunk.load_duration / 1e6);
            if (chunk.eval_count && chunk.eval_duration) {
              stats.tokensPerSecond = Math.round((chunk.eval_count / chunk.eval_duration) * 1e10) / 10;
            }
          }
        }
      } catch (err) {
        if (controller.signal.aborted) {
          log.status = "interrupted";
          log.answerChars = text.length;
          const saved = insertMessage({ conversationId: convId, role: "assistant", content: text, thinking, model, status: "interrupted" });
          stats.durationMs = Date.now() - started;
          setMessageStats(saved.id, stats);
          yield { type: "done", messageId: saved.id, stats, interrupted: true, context: usageFor(convId, estimateTokens(baseSystem)) };
          if (text.trim()) afterAnswer({ conversationId: convId, projectId: conv.project_id, model, userText, answerText: text, isFirstExchange });
          return;
        }
        throw err;
      }

      const saved = insertMessage({ conversationId: convId, role: "assistant", content: text, thinking, toolCalls: calls, model: stepModel });
      lastMessageId = saved.id;
      if (text.trim() && phase === "expert") lastAnswer = text;
      log.answerChars = lastAnswer.length;
      if (!calls.length) {
        if (phase === "scout") {
          scoutDone = true; // scouting done: the expert takes over at the next step
          continue;
        }
        // Empty final answer (#17): one retry, without tools, to get the answer
        if (!text.trim() && !retriedEmpty && step < maxSteps) {
          retriedEmpty = true;
          continue;
        }
        break;
      }
      yield { type: "step", messageId: saved.id };

      let readsThisStep = 0;
      for (const [i, call] of calls.entries()) {
        const id = `${saved.id}-${i}`;
        const name = call.function?.name ?? "?";
        const args = parseToolArgs(call.function?.arguments);
        yield { type: "tool_call", id, name, args };
        // Read cap per step (#14): the model chooses what it reads instead of opening everything
        const result: ToolResult =
          name === "read_file" && ++readsThisStep > READS_PER_STEP
            ? {
                content: `Limit of ${READS_PER_STEP} reads per step reached: this read was not done. Work with what you have read, then read what is missing at the next step (search_files helps to target).`,
                summary: "plafond de lectures par étape",
                error: false,
              }
            : await runTool(name, args, { conversationId: convId, projectId: conv.project_id, webEnabled, links });
        log.tools.push(name);
        if (result.error) log.toolErrors++;
        insertMessage({
          conversationId: convId,
          role: "tool",
          content: result.content,
          toolName: name,
          stats: { summary: result.summary, error: !!result.error, args, data: result.data ?? null },
        });
        yield { type: "tool_result", id, name, summary: result.summary, error: result.error, data: result.data };
        if (controller.signal.aborted) break;
      }
      if (controller.signal.aborted) {
        log.status = "interrupted";
        stats.durationMs = Date.now() - started;
        yield { type: "done", messageId: lastMessageId, stats, interrupted: true, context: usageFor(convId, estimateTokens(baseSystem)) };
        return;
      }
    }

    stats.durationMs = Date.now() - started;
    const loaded = await listLoaded().catch(() => []);
    const lm = loaded.find((l) => sameModel(l.name, model));
    if (lm) stats.gpuPercent = lm.gpuPercent;
    if (lastMessageId) setMessageStats(lastMessageId, stats);
    touchConversation(convId);
    yield { type: "done", messageId: lastMessageId, stats, context: usageFor(convId, estimateTokens(baseSystem)) };
    afterAnswer({ conversationId: convId, projectId: conv.project_id, model, userText, answerText: lastAnswer, isFirstExchange });
  } catch (err) {
    log.status = "error";
    log.error = (err as Error).message || String(err);
    yield { type: "error", message: humanError(err as Error, model, lang) };
  } finally {
    clientSignal.removeEventListener("abort", onClientAbort);
    if (runs.get(convId) === controller) runs.delete(convId);
    void recordUsage({
      conversationId: convId,
      projectId: conv.project_id,
      kind: req.origin ?? (req.regenerateFrom ? "regenerate" : req.editMessageId ? "edit" : "message"),
      mode: mode.id,
      model,
      modelOverridden: model !== mode.model,
      think: mode.think,
      web: webEnabled,
      status: log.status,
      error: log.error,
      userChars: userText.length,
      answerChars: log.answerChars,
      promptTokens: stats.promptTokens,
      outputTokens: stats.outputTokens,
      tokensPerSecond: stats.tokensPerSecond,
      firstTokenMs: stats.firstTokenMs,
      loadMs: stats.loadMs,
      durationMs: stats.durationMs ?? Date.now() - started,
      gpuPercent: stats.gpuPercent,
      contextPercent: log.contextPercent,
      steps: log.steps,
      tools: log.tools,
      toolErrors: log.toolErrors,
      memoriesUsed: stats.memoriesUsed,
      compacted: log.compacted,
      route: route ?? undefined,
      notes: log.notes,
      notesMs: log.notesMs,
      truncated: log.truncated,
      question: userText,
      answer: lastAnswer,
    });
  }
}

export function humanError(err: Error, model: string, lang: Lang = "fr"): string {
  const msg = err.message || String(err);
  if (/not found/i.test(msg) && /model/i.test(msg)) return translate(lang, "error.modelMissing", { model });
  if (/does not support tools/i.test(msg)) return translate(lang, "error.noTools", { model });
  if (/does not support thinking/i.test(msg)) return translate(lang, "error.noThinking", { model });
  if (/ECONNREFUSED|fetch failed/i.test(msg)) return translate(lang, "error.ollamaDown");
  if (/out of memory|cuda|cudaMalloc/i.test(msg)) return translate(lang, "error.vram", { model });
  return msg;
}
