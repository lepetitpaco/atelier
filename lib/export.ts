/** Export d'une conversation en Markdown (pur, testé). */
import type { Conversation, MessageRow } from "./conversations";

export function conversationToMarkdown(conv: Pick<Conversation, "title" | "created_at" | "model" | "summary">, rows: MessageRow[]): string {
  const out: string[] = [`# ${conv.title}`, "", `> Exporté depuis Atelier · créée le ${conv.created_at.slice(0, 10)}${conv.model ? ` · ${conv.model}` : ""}`, ""];
  if (conv.summary) out.push("## Résumé (compactage)", "", conv.summary, "");
  for (const r of rows) {
    if (r.role === "user") out.push("---", "", "### Toi", "", r.content, "");
    else if (r.role === "assistant" && r.content.trim()) out.push("### Atelier", "", r.content, "");
    else if (r.role === "tool") {
      const summary = (r.stats as { summary?: string } | null)?.summary;
      out.push(`> outil \`${r.tool_name}\`${summary ? ` : ${summary}` : ""}`, "");
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** Nom de fichier sûr à partir d'un titre. */
export function exportFileName(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `${base || "conversation"}.md`;
}
