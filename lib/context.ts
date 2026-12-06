/**
 * Contexte envoyé au modèle : résumé de compactage + messages récents, dans un budget de jetons.
 * Compactage (manuel ou auto au-delà de AUTO_COMPACT_PERCENT) : les anciens messages sont résumés
 * en base ; ils restent affichés dans l'interface mais ne sont plus renvoyés au modèle.
 */
import { config } from "./config";
import { chatOnce, type OllamaMessage } from "./ollama";
import { getConversation, getMessages, setSummary, toOllamaMessages, type MessageRow } from "./conversations";

/** ~3,6 caractères par jeton en moyenne (français + code). Pur. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3.6);

export function estimateMessages(messages: OllamaMessage[]): number {
  return messages.reduce((n, m) => n + estimateTokens(m.content) + (m.tool_calls ? estimateTokens(JSON.stringify(m.tool_calls)) : 0) + 4, 0);
}

/**
 * Garde la fin de l'historique dans un budget de jetons : résultats d'outils anciens raccourcis,
 * jamais de début par un résultat d'outil orphelin. Pure, testée.
 */
export function trimHistory(messages: OllamaMessage[], budgetTokens: number, oldToolMax = 1500): OllamaMessage[] {
  const out: OllamaMessage[] = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    let m = messages[i];
    if (m.role === "tool" && messages.length - i > 6 && m.content.length > oldToolMax) {
      m = { ...m, content: `${m.content.slice(0, oldToolMax)}\n[… résultat raccourci]` };
    }
    const size = estimateMessages([m]);
    if (used + size > budgetTokens && out.length > 0) break;
    used += size;
    out.unshift(m);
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

export function historyFor(conversationId: string): { messages: OllamaMessage[]; summary: string | null; summarized: number } {
  const conv = getConversation(conversationId);
  if (!conv) return { messages: [], summary: null, summarized: 0 };
  const rows = getMessages(conversationId, conv.summary_upto);
  const summarized = conv.summary_upto
    ? (getMessages(conversationId).filter((r) => r.id <= conv.summary_upto && r.role !== "tool").length)
    : 0;
  return { messages: toOllamaMessages(rows), summary: conv.summary, summarized };
}

export function usageFor(conversationId: string, systemTokens = 1200, limit = config.contextTokens): ContextUsage {
  const { messages, summary, summarized } = historyFor(conversationId);
  const tokens = systemTokens + estimateMessages(messages) + estimateTokens(summary ?? "");
  return { tokens, limit, percent: Math.min(100, Math.round((tokens / limit) * 100)), summarized, hasSummary: !!summary };
}

export async function compactConversation(conversationId: string, model: string, keep = 6): Promise<{ compacted: number; summary: string } | null> {
  const conv = getConversation(conversationId);
  if (!conv) throw new Error("Conversation introuvable");
  const rows = getMessages(conversationId, conv.summary_upto);
  const cut = pickCompactionCut(rows, keep);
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
