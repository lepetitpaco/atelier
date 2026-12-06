/**
 * Boucle agent : le modèle répond en stream, appelle des outils si besoin, on les exécute, on relance,
 * jusqu'à une réponse sans outil (ou la limite du mode). Tout est enregistré au fil de l'eau : un Stop
 * ou un onglet fermé garde la réponse partielle (status « interrupted »).
 *
 * Contexte envoyé : prompt système (+ addendum du mode) · instructions et fichiers du projet ·
 * mémoire pertinente (globale + projet) · résumé de compactage · messages récents.
 */
import { config, systemPromptBase } from "./config";
import { chatStream, listLoaded, sameModel, type OllamaMessage, type ToolCall } from "./ollama";
import { toolSpecs, runTool, parseToolArgs } from "./tools";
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

const g = globalThis as unknown as { __atelierRuns?: Map<string, AbortController> };
const runs = (g.__atelierRuns ??= new Map());

export function stopRun(conversationId: string): boolean {
  const c = runs.get(conversationId);
  if (!c) return false;
  c.abort();
  return true;
}

export const isRunning = (conversationId: string) => runs.has(conversationId);

function dateLine() {
  return `Date et heure actuelles : ${new Date().toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short", timeZone: process.env.TZ || "Europe/Paris" })}.`;
}

export async function* runChat(req: ChatRequest, clientSignal: AbortSignal): AsyncGenerator<StreamEvent> {
  const content = (req.content ?? "").trim();

  // ── Conversation, mode, modèle ─────────────────────────────────────────
  let conv = req.conversationId ? getConversation(req.conversationId) : null;
  if (req.conversationId && !conv) {
    yield { type: "error", message: "Conversation introuvable" };
    return;
  }
  // Mode Auto (#8) : l'aiguilleur choisit le mode de ce message ; la conversation reste en « auto »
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
  const model = req.model?.trim() || mode.model;
  const storedMode = requested === "auto" ? "auto" : mode.id;
  if (!conv) conv = createConversation({ projectId: req.projectId ?? null, mode: storedMode, model });
  else if (conv.mode !== storedMode || conv.model !== model) updateConversation(conv.id, { mode: storedMode, model });
  const convId = conv.id;
  const project = getProject(conv.project_id);
  const webEnabled = req.web === false ? false : mode.web !== false;

  // ── Message utilisateur ────────────────────────────────────────────────
  let userText = content;
  let userMessageId: number | null = null;
  if (req.regenerateFrom) {
    const rows = getMessages(convId);
    const target = rows.find((r) => r.id === req.regenerateFrom && r.role === "user");
    if (!target) {
      yield { type: "error", message: "Message à régénérer introuvable" };
      return;
    }
    userText = target.content;
    userMessageId = target.id;
    const next = rows.find((r) => r.id > target.id);
    if (next) deleteMessagesFrom(convId, next.id);
  } else {
    if (!content) {
      yield { type: "error", message: "Message vide" };
      return;
    }
    if (req.editMessageId) deleteMessagesFrom(convId, req.editMessageId);
    userMessageId = insertMessage({ conversationId: convId, role: "user", content }).id;
  }
  touchConversation(convId);
  yield { type: "start", conversationId: convId, userMessageId, model, mode: mode.id };
  if (route) yield { type: "status", text: `Auto → ${mode.label} · ${route.reason}` };

  // ── Chemins liés envoyés avec le message (nouvelle conversation) ───────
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

  // Un préchargement d'un autre modèle ferait attendre ce message derrière lui
  cancelWarmup(model);

  const started = Date.now();
  const stats: RunStats = { model, mode: mode.id, outputTokens: 0, ...(route ? { auto: { reason: route.reason, by: route.by, suggest: route.suggest } } : {}) };
  let lastAnswer = "";
  let lastMessageId: number | null = null;
  // Pour le journal d'utilisation (lib/usage.ts)
  const log = { status: "ok" as "ok" | "interrupted" | "error", error: undefined as string | undefined, answerChars: 0, steps: 0, tools: [] as string[], toolErrors: 0, compacted: false, contextPercent: undefined as number | undefined };

  try {
    // ── Contexte fixe de la réponse ──────────────────────────────────────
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
      mode.addendum ? `## Mode « ${mode.label} »\n${mode.addendum}` : "",
      webEnabled ? "" : "Le web est désactivé : n'utilise pas web_search ni fetch_url.",
      project ? `## Projet « ${project.name} »${project.description ? `\n${project.description}` : ""}` : "",
      project?.instructions ? `## Instructions du projet\n${project.instructions}` : "",
      knowledge.text ? `## Fichiers du projet (connaissances)\n${knowledge.text}` : "",
      linked,
      formatMemoriesForPrompt(memories),
    ]
      .filter(Boolean)
      .join("\n\n");

    // ── Compactage automatique si le contexte déborde ────────────────────
    const usage = usageFor(convId, estimateTokens(baseSystem));
    log.contextPercent = usage.percent;
    if (usage.percent >= config.autoCompactPercent) {
      yield { type: "status", text: "Compactage de la conversation…" };
      try {
        const r = await compactConversation(convId, model);
        if (r) {
          log.compacted = true;
          yield { type: "compacted", count: r.compacted };
        }
      } catch (err) {
        console.warn("[atelier] compactage auto impossible :", (err as Error).message);
      }
    }

    const isFirstExchange = getMessages(convId).filter((m) => m.role === "assistant").length === 0;
    const tools = toolSpecs(webEnabled, links.length > 0);
    // Modèle pas encore en mémoire : le dire, le chargement peut prendre de quelques secondes à une minute
    const inMemory = (await listLoaded().catch(() => [])).some((l) => sameModel(l.name, model));
    if (!inMemory) yield { type: "status", text: `Chargement de ${model} en mémoire…` };
    let firstToken = true;

    // Mode Web : la première recherche est faite d'office, la consigne du prompt ne suffit pas (#11).
    // Enregistrée comme un vrai appel d'outil : le modèle part des résultats et peut chercher encore.
    if (mode.web === "force" && webEnabled) {
      const query = userText.replace(/<fichier[\s\S]*?<\/fichier>/g, "").trim().slice(0, 200);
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

    for (let step = 0; step <= mode.maxToolSteps; step++) {
      const { messages: hist, summary } = historyFor(convId);
      const system = [baseSystem, summaryBlock(summary)].filter(Boolean).join("\n\n");
      const budget = config.contextTokens - estimateTokens(system) - 2048; // marge pour la réponse
      const messages: OllamaMessage[] = [{ role: "system", content: system }, ...trimHistory(hist, Math.max(2048, budget))];
      const allowTools = step < mode.maxToolSteps;
      log.steps = step + 1;

      let text = "";
      let thinking = "";
      const calls: ToolCall[] = [];

      try {
        for await (const chunk of chatStream({
          model,
          messages,
          tools: allowTools ? tools : undefined,
          think: mode.think,
          temperature: mode.temperature,
          signal: controller.signal,
        })) {
          const m = chunk.message;
          if (firstToken && (m?.content || m?.thinking || m?.tool_calls)) {
            stats.firstTokenMs = Date.now() - started;
            firstToken = false;
          }
          if (m?.thinking) {
            thinking += m.thinking;
            yield { type: "thinking", text: m.thinking };
          }
          if (m?.content) {
            text += m.content;
            yield { type: "token", text: m.content };
          }
          if (m?.tool_calls?.length) calls.push(...m.tool_calls);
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

      const saved = insertMessage({ conversationId: convId, role: "assistant", content: text, thinking, toolCalls: calls, model });
      lastMessageId = saved.id;
      if (text.trim()) lastAnswer = text;
      log.answerChars = lastAnswer.length;
      if (!calls.length) break;
      yield { type: "step", messageId: saved.id };

      for (const [i, call] of calls.entries()) {
        const id = `${saved.id}-${i}`;
        const name = call.function?.name ?? "?";
        const args = parseToolArgs(call.function?.arguments);
        yield { type: "tool_call", id, name, args };
        const result = await runTool(name, args, { conversationId: convId, projectId: conv.project_id, webEnabled, links });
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
    yield { type: "error", message: humanError(err as Error, model) };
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
      question: userText,
      answer: lastAnswer,
    });
  }
}

export function humanError(err: Error, model: string): string {
  const msg = err.message || String(err);
  if (/not found/i.test(msg) && /model/i.test(msg)) return `Le modèle « ${model} » n'est pas installé. Ouvre « Modèles » pour le télécharger.`;
  if (/does not support tools/i.test(msg)) return `« ${model} » ne sait pas appeler d'outils. Choisis un modèle avec la capacité « outils ».`;
  if (/does not support thinking/i.test(msg)) return `« ${model} » n'a pas de mode réflexion : choisis un autre mode ou un autre modèle.`;
  if (/ECONNREFUSED|fetch failed/i.test(msg)) return "Ollama ne répond pas (make logs).";
  if (/out of memory|cuda|cudaMalloc/i.test(msg)) return `Mémoire GPU insuffisante pour « ${model} » : choisis un modèle plus petit ou baisse CONTEXT_TOKENS.`;
  return msg;
}
