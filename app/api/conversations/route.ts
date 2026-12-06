import { createConversation, listConversations } from "@/lib/conversations";
import { body, json } from "../_lib";

export const dynamic = "force-dynamic";

/** ?project=<id> | none (hors projet) | absent (toutes). */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams.get("project");
  return json({ conversations: listConversations(p === null ? undefined : p === "none" ? null : p) });
}

export async function POST(request: Request) {
  const b = await body<{ projectId: string | null; mode: string }>(request);
  return json({ conversation: createConversation({ projectId: b.projectId ?? null, mode: b.mode ?? null }) }, 201);
}
