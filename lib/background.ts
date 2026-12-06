/**
 * Tâches de fond après une réponse : embeddings, titre, mémoire automatique.
 * Une seule file, et toujours avec le modèle déjà chargé (pas de rechargement en VRAM = pas d'attente).
 * Même taille de contexte que la conversation (num_ctx par défaut) : en changer ferait recharger le
 * modèle par Ollama, deux fois par réponse (constaté dans les journaux, voir #5).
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
  // Mémoire de travail de la conversation (#15) : après chaque réponse qui a du contenu
  if (opts.answerText.trim()) enqueue("mémoire de travail", () => updateWorkMemo(opts.conversationId, opts.model, opts.userText, opts.answerText));
  if (opts.isFirstExchange) enqueue("titre", () => generateTitle(opts.conversationId, opts.model, opts.userText, opts.answerText));
  if (config.autoMemory && opts.answerText.trim()) {
    enqueue("mémoire", () => extractMemories(opts.conversationId, opts.projectId, opts.model, opts.userText, opts.answerText));
  }
}

/** Nettoie un titre renvoyé par le modèle. Pure, testée. */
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
        content: "Donne un titre à cette conversation. Réponds UNIQUEMENT par le titre : 3 à 6 mots, langue de l'utilisateur, sans guillemets ni point final.",
      },
      { role: "user", content: `Utilisateur : ${userText.slice(0, 1200)}\n\nAssistant : ${answerText.slice(0, 1200)}` },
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

/** Lit la sortie JSON de l'extraction. Pure, testée. */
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
  const known = (await listMemories({ projectId })).slice(0, 80).map((m) => `- ${m.content}`).join("\n") || "(rien)";
  const raw = await chatOnce({
    model,
    format: MEMORY_SCHEMA,
    messages: [
      {
        role: "system",
        content: [
          "Tu tiens la mémoire long terme d'un assistant personnel.",
          "Extrais du dernier échange UNIQUEMENT les faits durables que l'utilisateur a dits sur lui-même :",
          "identité, métier, stack, outils, matériel, projets en cours, préférences de réponse, décisions.",
          "Exclus : détails d'une tâche ponctuelle, propositions de l'assistant, suppositions, et toute donnée sensible",
          "(santé, finances, opinions politiques, religion, identifiants, mots de passe, adresses).",
          "Chaque fait : une phrase autonome à la 3e personne (« L'utilisateur… »). Ignore ce qui est déjà connu.",
          projectId
            ? 'scope "project" pour un fait propre au projet en cours, "global" pour un fait sur l\'utilisateur en général.'
            : 'scope toujours "global".',
          'Réponds en JSON {"facts":[{"fact":"…","scope":"global"}]}. Le plus souvent la liste est vide.',
          "",
          "Déjà connu :",
          known,
        ].join("\n"),
      },
      { role: "user", content: `Utilisateur : ${userText.slice(0, 3000)}\n\nAssistant : ${answerText.slice(0, 1200)}` },
    ],
  });
  for (const f of parseFacts(raw)) {
    await addMemory(f.fact, "auto", { projectId: f.scope === "project" ? projectId : null, conversationId });
  }
}
