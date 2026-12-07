import { embedPendingMessages } from "@/lib/history";
import { reindexMemories } from "@/lib/memory";
import { db } from "@/lib/db";
import { json } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 3600;

/** Recomputes missing embeddings. ?all=1 first erases all vectors (EMBED_MODEL change). */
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
