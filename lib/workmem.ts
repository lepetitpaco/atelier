/**
 * Mémoire de travail d'une conversation (#15) et notes de lecture (#14).
 *
 * - `work` : bloc-notes tenu à jour après chaque réponse (objectif, décisions, faits, questions
 *   ouvertes), par le modèle déjà chargé, en tâche de fond.
 * - `files` : notes de lecture, une par fichier ou page lus. Pendant une longue réponse, les vieilles
 *   lectures sont remplacées par leurs notes (le contenu brut reste en base et à l'écran) : le
 *   contexte se libère sans perdre le fond.
 *
 * Envoyée au modèle à chaque étape (memoBlock). parseNotes, sourceOf et pickNotable sont pures.
 */
import { db } from "./db";
import { chatOnce } from "./ollama";
import type { MessageRow } from "./conversations";

export type WorkMemo = { work: string; files: Record<string, string> };
const EMPTY: WorkMemo = { work: "", files: {} };

/** Contenu envoyé au modèle à la place d'une lecture remplacée par ses notes. */
export const NOTED_STUB = "[Contenu remplacé par sa note de lecture (mémoire de travail) ; relis le fichier si un détail te manque.]";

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

/** Bloc du prompt : mémoire de travail + notes de lecture (les plus récentes d'abord si trop long). */
export function memoBlock(memo: WorkMemo, maxChars = 9000): string {
  const parts: string[] = [];
  if (memo.work.trim()) parts.push(`## Mémoire de travail de cette conversation\n${memo.work.trim()}`);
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
    if (kept.length) parts.push(`## Notes de lecture (fichiers et pages déjà lus)\n${kept.join("\n\n")}`);
  }
  return parts.join("\n\n");
}

/** Source d'un résultat d'outil : chemin du fichier (1re ligne de read_file), sinon nom de l'outil + début. Pure. */
export function sourceOf(row: Pick<MessageRow, "tool_name" | "content">): string {
  const first = row.content.split("\n")[0] ?? "";
  if (row.tool_name === "read_file") return first.replace(/\s*\(lignes [^)]*\)\s*$/, "").trim() || "fichier";
  if (row.tool_name === "fetch_url") return (row.content.split("\n")[1] ?? first).trim() || "page web";
  return `${row.tool_name ?? "outil"} : ${first.slice(0, 80)}`;
}

/**
 * Lectures de l'échange en cours qu'on peut remplacer par des notes : résultats d'outils après la
 * question, pas encore notés, sauf les `keepLast` plus récents. Pure, testée.
 */
export function pickNotable<T extends Pick<MessageRow, "id" | "role" | "status" | "tool_name" | "content">>(rows: T[], afterId: number, keepLast = 3): T[] {
  const tools = rows.filter((r) => r.id > afterId && r.role === "tool" && r.status !== "noted" && r.content.length > 600);
  return keepLast > 0 ? tools.slice(0, Math.max(0, tools.length - keepLast)) : tools;
}

/** « ### source\nnote… » → { source: note }. Pure, testée. */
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
 * Remplace des lectures par leurs notes : le modèle donné (déjà chargé) écrit une note par source,
 * utile pour la question ; les lectures sont marquées « noted » (envoyées en version courte).
 * Rend le nombre de notes écrites.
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
          "Tu prends des notes de lecture pour un assistant qui travaille sur la question ci-dessous.",
          "Pour CHAQUE source, écris une section « ### <source exacte> » puis 3 à 8 puces :",
          "rôle du fichier ou de la page ; éléments clés (fonctions, sections, chiffres) avec numéros de ligne ;",
          "ce qui est utile pour la question ; problèmes ou points suspects repérés.",
          "Sois factuel et concis : ces notes remplacent le contenu, qui ne sera plus relu.",
        ].join("\n"),
      },
      {
        role: "user",
        content: `Question : ${question.slice(0, 1500)}\n\n${sources.map(({ r, src }) => `### ${src}\n${r.content.slice(0, 12_000)}`).join("\n\n")}`,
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
      // Note trouvée sous sa source exacte, sinon une source qui la contient (le modèle abrège parfois)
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

/** Après une réponse, en tâche de fond : met à jour le bloc-notes (objectif, décisions, faits, questions). */
export async function updateWorkMemo(conversationId: string, model: string, userText: string, answerText: string) {
  const memo = getMemo(conversationId);
  const raw = await chatOnce({
    model,
    messages: [
      {
        role: "system",
        content: [
          "Tu tiens la mémoire de travail d'une conversation, pour qu'un assistant garde l'essentiel quand les anciens messages ne lui sont plus envoyés.",
          "Mets à jour le bloc-notes avec le dernier échange. Format markdown, exactement ces sections :",
          "### Objectif",
          "### Décisions (avec leur raison)",
          "### Faits établis (chiffres, noms, chemins, commandes)",
          "### Questions ouvertes / prochaine étape",
          "Garde ce qui reste vrai, corrige ce qui a changé, retire ce qui est réglé. Pas de bavardage. 350 mots maximum.",
          "Si l'échange n'apporte rien de durable (salutation, question isolée), rends le bloc-notes inchangé.",
        ].join("\n"),
      },
      {
        role: "user",
        content: `Bloc-notes actuel :\n${memo.work || "(vide)"}\n\nDernier échange :\nUtilisateur : ${userText.slice(0, 3000)}\n\nAssistant : ${answerText.slice(0, 5000)}`,
      },
    ],
  });
  const work = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!work) return;
  const fresh = getMemo(conversationId); // des notes de lecture ont pu s'ajouter entre-temps
  setMemo(conversationId, { ...fresh, work: work.slice(0, 4000) });
}
