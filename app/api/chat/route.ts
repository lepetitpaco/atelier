import { follow, jobFor, startJob } from "@/lib/runs";
import type { ChatRequest } from "@/lib/types";
import { body, fail, ndjsonResponse } from "../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 1800;

/**
 * POST /api/chat → starts the reply on the server and follows its NDJSON stream (StreamEvent, lib/types.ts).
 * Disconnecting does not stop it (lib/runs.ts); only /api/chat/stop does.
 */
export async function POST(request: Request) {
  const req = await body<ChatRequest>(request);
  if (typeof req.content !== "string" || req.content.length > 200_000) return fail("Invalid message");
  const job = startJob(req as ChatRequest);
  return ndjsonResponse((send) => follow(job, send, request.signal));
}

/** GET /api/chat?conversationId=… → reattaches to the reply in progress (204 if there is none). */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("conversationId");
  const job = id ? jobFor(id) : null;
  if (!job) return new Response(null, { status: 204 });
  return ndjsonResponse((send) => follow(job, send, request.signal));
}
