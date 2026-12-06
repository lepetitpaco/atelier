import { searchHistory } from "@/lib/history";
import { json } from "../_lib";

export const dynamic = "force-dynamic";

/** Recherche dans toutes les conversations (plein texte + sens). ?q=…&project=<id> */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const q = (sp.get("q") ?? "").slice(0, 300);
  if (q.trim().length < 2) return json({ hits: [] });
  return json({ hits: await searchHistory(q, { limit: 40, projectId: sp.get("project") || undefined }) });
}
