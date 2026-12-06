/** Embeddings : préfixes propres au modèle + appel sûr (jamais d'exception vers l'appelant). */
import { config } from "./config";
import { embed } from "./ollama";

export type EmbedKind = "query" | "document";

/** Préfixes de tâche attendus par certains modèles d'embeddings. Pur, testé. */
export function withTaskPrefix(text: string, kind: EmbedKind, model = config.embedModel): string {
  if (/embeddinggemma/i.test(model)) return kind === "query" ? `task: search result | query: ${text}` : `title: none | text: ${text}`;
  if (/nomic/i.test(model)) return `${kind === "query" ? "search_query" : "search_document"}: ${text}`;
  return text;
}

export function clipForEmbedding(text: string, max = 4000): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) : t;
}

export async function embedTexts(texts: string[], kind: EmbedKind): Promise<(number[] | null)[]> {
  if (!texts.length) return [];
  try {
    const out = await embed(texts.map((t) => withTaskPrefix(clipForEmbedding(t), kind)));
    return out.map((v) => (v?.length ? v : null));
  } catch (err) {
    console.warn("[atelier] embeddings indisponibles :", (err as Error).message);
    return texts.map(() => null);
  }
}

export async function embedOne(text: string, kind: EmbedKind): Promise<number[] | null> {
  return (await embedTexts([text], kind))[0];
}
