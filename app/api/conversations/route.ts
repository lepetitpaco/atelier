import { isRunning } from "@/lib/agent";
import { createConversation, listConversations } from "@/lib/conversations";
import { body, json } from "../_lib";

export const dynamic = "force-dynamic";

/** ?project=<id> | none (outside any project) | absent (all). */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams.get("project");
  const list = listConversations(p === null ? undefined : p === "none" ? null : p);
  // running: a reply is being written in the background for this conversation (#9)
  return json({ conversations: list.map((c) => ({ ...c, running: isRunning(c.id) })) });
}

export async function POST(request: Request) {
  const b = await body<{ projectId: string | null; mode: string }>(request);
  return json({ conversation: createConversation({ projectId: b.projectId ?? null, mode: b.mode ?? null }) }, 201);
}
