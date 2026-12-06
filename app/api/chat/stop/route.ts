import { stopRun } from "@/lib/agent";
import { body, json } from "../../_lib";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { conversationId } = await body<{ conversationId: string }>(request);
  return json({ stopped: conversationId ? stopRun(conversationId) : false });
}
