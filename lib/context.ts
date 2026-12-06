/**
 * Contexte envoyé au modèle : résumé de compactage + messages récents, dans un budget de jetons.
 * Compactage (manuel ou auto au-delà de AUTO_COMPACT_PERCENT) : les anciens messages sont résumés
 * en base ; ils restent affichés dans l'interface mais ne sont plus renvoyés au modèle.
 */
import { imagesForModel } from "./attachments";
import { IMAGE_TOKENS } from "./filetypes";
import { config } from "./config";
import { chatOnce, type OllamaMessage } from "./ollama";
import { getConversation, getMessages, setSummary, toOllamaMessages, type MessageRow } from "./conversations";

/** ~3,6 caractères par jeton en moyenne (français + code). Pur. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3.6);

export function estimateMessages(messages: OllamaMessage[]): number {
  return messages.reduce((n, m) => n + estimateTokens(m.content) + (m.tool_calls ? estimateTokens(JSON.stringify(m.tool_calls)) : 0) + (m.images?.length ?? 0) * IMAGE_TOKENS + 4, 0);
}

const shorten = (m: OllamaMessage, max: number): OllamaMessage =>
  m.role === "tool" && m.content.length > max ? { ...m, content: `${m.content.slice(0, max)}\n[… résultat raccourci]` } : m;

/**
 * Résultats d'outils des échanges précédents (avant la dernière question) raccourcis à `max`
 * caractères ; ceux de l'échange en cours sont gérés par les notes de lecture (lib/workmem.ts).
 * Règle stable pendant une réponse : le début du contexte ne bouge pas d'une étape à l'autre, et
 * Ollama réutilise son cache au lieu de tout retraiter (une fenêtre glissante l'invalidait à chaque
 * étape, ~35 s de retraitement par étape avec Code+). Même règle pour l'envoi et la jauge. Pure, testée.
 */
export function shrinkOldTools(messages: OllamaMessage[], max = 1500): OllamaMessage[] {
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  return messages.map((m, i) => (i < lastUser ? shorten(m, max) : m));
}

/**
 * Garde la fin de l'historique dans un budget de jetons. La dernière question de l'utilisateur est
 * toujours gardée : si son échange (avec ses résultats d'outils) ne tient pas, ses résultats d'outils
 * sont raccourcis davantage, sauf les plus récents. Jamais de début par un résultat d'outil orphelin.
 * Pure, testée.
 */
export function trimHistory(messages: OllamaMessage[], budgetTokens: number, oldToolMax = 1500): OllamaMessage[] {
  let msgs = shrinkOldTools(messages, oldToolMax);
  const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
  if (lastUser >= 0 && estimateMessages(msgs.slice(lastUser)) > budgetTokens) {
    // Échange en cours trop gros (beaucoup de fichiers lus) : on garde l'essentiel de chaque lecture
    msgs = msgs.map((m, i) => (i > lastUser && msgs.length - i > 3 ? shorten(m, 400) : m));
  }
  const out: OllamaMessage[] = [];
  let used = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const size = estimateMessages([msgs[i]]);
    // On ne coupe qu'avant la dernière question, jamais elle ni ce qui suit
    if (used + size > budgetTokens && out.length > 0 && i < lastUser) break;
    used += size;
    out.unshift(msgs[i]);
  }
  while (out.length && (out[0].role === "tool" || (out[0].role === "assistant" && out[0].tool_calls?.length))) out.shift();
  return out;
}

/**
 * Où couper pour compacter : on garde les `keep` derniers messages user/assistant, et la coupe tombe
 * juste avant un message utilisateur (jamais au milieu d'un échange avec outils). -1 = rien à compacter. Pure, testée.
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
  return summary ? `## Résumé de la conversation jusqu'ici (compactée)\n${summary}` : "";
}

/** `vision` (#28) : le modèle voit les images → les plus récentes partent avec leur message. */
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
  // Ce qui part vraiment au modèle : les vieux résultats d'outils sont raccourcis (comme trimHistory)
  const tokens = systemTokens + estimateMessages(shrinkOldTools(messages)) + estimateTokens(summary ?? "");
  return { tokens, limit, percent: Math.min(100, Math.round((tokens / limit) * 100)), summarized, hasSummary: !!summary };
}

export async function compactConversation(conversationId: string, model: string, keep = 6): Promise<{ compacted: number; summary: string } | null> {
  const conv = getConversation(conversationId);
  if (!conv) throw new Error("Conversation introuvable");
  const rows = getMessages(conversationId, conv.summary_upto);
  let cut = pickCompactionCut(rows, keep);
  // Peu de messages mais beaucoup de jetons (fichiers lus, pages web) : on ne garde que le dernier échange
  if (cut <= 0) cut = pickCompactionCut(rows, 2);
  if (cut <= 0) return null;
  const old = rows.slice(0, cut);
  const transcript = old
    .map((r) => {
      if (r.role === "tool") return `[outil ${r.tool_name}] ${r.content.slice(0, 1200)}`;
      return `${r.role === "user" ? "Utilisateur" : "Assistant"} : ${r.content}`;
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
          "Tu compactes une conversation pour qu'un assistant puisse la poursuivre sans l'historique complet.",
          "Écris un résumé dense en markdown, dans la langue de la conversation, qui conserve :",
          "- l'objectif de l'utilisateur et le contexte (projet, stack, contraintes) ;",
          "- les décisions prises et pourquoi ;",
          "- les faits, chiffres, noms, chemins de fichiers, commandes importants ;",
          "- l'état actuel du code ou du travail (le code final important peut être recopié tel quel s'il est court) ;",
          "- les questions ouvertes et la prochaine étape.",
          "Pas de bavardage, pas de « l'utilisateur a dit bonjour ». 700 mots maximum.",
        ].join("\n"),
      },
      {
        role: "user",
        content: `${conv.summary ? `Résumé précédent :\n${conv.summary}\n\n` : ""}Suite de la conversation à intégrer :\n\n${transcript}`,
      },
    ],
  });
  const clean = summary.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!clean) throw new Error("Le modèle n'a rien rendu");
  setSummary(conversationId, clean, old[old.length - 1].id);
  return { compacted: old.length, summary: clean };
}
