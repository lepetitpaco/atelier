import { follow, jobFor, startJob } from "@/lib/runs";
import type { ChatRequest } from "@/lib/types";
import { body, fail, ndjsonResponse } from "../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 1800;

/**
 * POST /api/chat → lance la réponse sur le serveur et suit son flux NDJSON (StreamEvent, lib/types.ts).
 * Se déconnecter ne l'arrête pas (lib/runs.ts) ; seul /api/chat/stop le fait.
 */
export async function POST(request: Request) {
  const req = await body<ChatRequest>(request);
  if (typeof req.content !== "string" || req.content.length > 200_000) return fail("Message invalide");
  const job = startJob(req as ChatRequest);
  return ndjsonResponse((send) => follow(job, send, request.signal));
}

/** GET /api/chat?conversationId=… → se rattache à la réponse en cours (204 s'il n'y en a pas). */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("conversationId");
  const job = id ? jobFor(id) : null;
  if (!job) return new Response(null, { status: 204 });
  return ndjsonResponse((send) => follow(job, send, request.signal));
}
