/**
 * Boucle agent : le modèle répond en stream, appelle des outils si besoin, on les exécute, on relance,
 * jusqu'à une réponse sans outil (ou la limite du mode). Tout est enregistré au fil de l'eau : un Stop
 * ou un onglet fermé garde la réponse partielle (status « interrupted »).
 *
 * Contexte envoyé : prompt système (+ addendum du mode) · instructions et fichiers du projet ·
 * mémoire pertinente (globale + projet) · résumé de compactage · messages récents.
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

// ── Contexte intelligent (#14, #15, #16) ────────────────────────────────────
/** Lectures de fichiers au plus par étape : au-delà, l'outil demande de travailler avec ce qui est lu. */
const READS_PER_STEP = 6;
/** Part du contexte au-delà de laquelle les vieilles lectures deviennent des notes, en pleine réponse. */
const NOTES_AT = 0.6;
/** Étapes de l'éclaireur (petit modèle) avant que le gros modèle prenne la main. */
const SCOUT_STEPS = 4;
/** Modes essayés en Auto quand le message a des images et que le mode choisi ne les voit pas (#28). */
const VISION_FALLBACK = ["polyvalent", "rapide", "reflechi"] as const; // jamais Recherche approfondie toute seule (CLAUDE.md)
const SCOUT_ADDENDUM = [
  "## Phase de repérage",
  "Tu es l'éclaireur : un modèle plus puissant répondra ensuite à partir de ce que tu auras lu.",
  "Explore avec list_files et search_files, puis lis les fichiers utiles à la question (6 par étape au plus).",
  "N'écris pas d'analyse ni de réponse : quand tu as assez lu, réponds seulement « Repérage terminé. »",
].join("\n");
const AFTER_SCOUT =
  "Un éclaireur a déjà exploré et lu des fichiers : leurs notes sont dans « Notes de lecture ». Pars de ces notes ; ne relis un fichier que pour vérifier un point précis ou lire ce qui manque vraiment.";
const RECALL_HINT =
  "Des messages anciens de cette conversation ne te sont plus envoyés (voir le résumé et la mémoire de travail). Pour retrouver un détail précis, utilise search_history avec this_conversation: true.";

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
  // Langue de l'interface (#23) : seulement pour les statuts et erreurs affichés ; les consignes
  // envoyées au modèle restent en français.
  const lang = asLang(req.lang);
  const tr = (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars);

  // ── Conversation, mode, modèle ─────────────────────────────────────────
  let conv = req.conversationId ? getConversation(req.conversationId) : null;
  if (req.conversationId && !conv) {
    yield { type: "error", message: tr("server.convNotFound") };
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
  // Images jointes (#28) : en Auto, un mode dont le modèle les voit ; sinon on prévient (elles seront annoncées en texte)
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

  // ── Message utilisateur ────────────────────────────────────────────────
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
  const log = { status: "ok" as "ok" | "interrupted" | "error", error: undefined as string | undefined, answerChars: 0, steps: 0, tools: [] as string[], toolErrors: 0, compacted: false, contextPercent: undefined as number | undefined, notes: 0, notesMs: 0, truncated: false };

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
      yield { type: "status", text: tr("status.compacting") };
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
    // Le premier modèle à travailler : l'éclaireur s'il y en a un (#14), sinon celui du mode
    // Éclaireur seulement au premier repérage : la conversation n'a encore lu aucun fichier (#17)
    const useScout = !!route?.scout && !getMessages(convId).some((r) => r.role === "tool" && r.id < (userMessageId ?? 0));
    const firstModel = useScout ? getMode("rapide").model : model;
    const inMemory = (await listLoaded().catch(() => [])).some((l) => sameModel(l.name, firstModel));
    if (!inMemory) yield { type: "status", text: tr("status.loading", { model: firstModel }) };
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

    // Éclaireur puis expert (#14) : pour une grosse demande, le petit modèle explore et ses lectures
    // deviennent des notes ; le gros modèle part de ces notes au lieu de tout relire.
    // Seulement pour le premier repérage d'une conversation : s'il y a déjà des notes, on s'en sert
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
      // Fin du repérage : toutes ses lectures deviennent des notes, puis le gros modèle prend la main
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
      // Contexte qui se remplit pendant la réponse : les vieilles lectures deviennent des notes (#14)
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
      const budget = config.contextTokens - estimateTokens(system) - 2048; // marge pour la réponse
      const messages: OllamaMessage[] = [{ role: "system", content: system }, ...trimHistory(hist, Math.max(2048, budget))];
      const allowTools = step < maxSteps && !retriedEmpty;
      if (retriedEmpty) messages.push({ role: "user", content: "Réponds maintenant à ma question à partir de ce que tu as lu, sans appeler d'outil." });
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
          // L'éclaireur ne répond pas (#17) : son texte n'est ni diffusé ni gardé, seuls ses outils comptent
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
            // Contexte plein : la réponse est coupée, le dire (#17)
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
          scoutDone = true; // repérage fini : place à l'expert à l'étape suivante
          continue;
        }
        // Réponse finale vide (#17) : une relance, sans outils, pour obtenir la réponse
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
        // Plafond de lectures par étape (#14) : le modèle choisit ce qu'il lit au lieu de tout ouvrir
        const result: ToolResult =
          name === "read_file" && ++readsThisStep > READS_PER_STEP
            ? {
                content: `Plafond de ${READS_PER_STEP} lectures par étape atteint : cette lecture n'a pas été faite. Travaille avec ce que tu as lu, puis relis ce qui manque à l'étape suivante (search_files aide à cibler).`,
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
