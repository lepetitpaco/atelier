import { embedPendingMessages } from "@/lib/history";
import { reindexMemories } from "@/lib/memory";
import { db } from "@/lib/db";
import { json } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 3600;

/** Recalcule les embeddings manquants. ?all=1 efface d'abord tous les vecteurs (changement d'EMBED_MODEL). */
export async function POST(request: Request) {
  if (new URL(request.url).searchParams.get("all")) {
    db().exec(`UPDATE messages SET embedding = NULL; UPDATE memories SET embedding = NULL;`);
  }
  const memories = await reindexMemories();
  let messages = 0;
  for (;;) {
    const n = await embedPendingMessages();
    messages += n;
    if (n === 0) break;
  }
  return json({ memories, messages });
}
