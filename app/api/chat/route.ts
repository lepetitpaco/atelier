import { runChat } from "@/lib/agent";
import type { ChatRequest } from "@/lib/types";
import { body, fail, ndjsonResponse } from "../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 1800;

/** POST /api/chat → flux NDJSON d'évènements (StreamEvent, lib/types.ts). */
export async function POST(request: Request) {
  const req = await body<ChatRequest>(request);
  if (typeof req.content !== "string" || req.content.length > 200_000) return fail("Message invalide");
  return ndjsonResponse(async (send) => {
    for await (const ev of runChat(req as ChatRequest, request.signal)) send(ev);
  });
}
