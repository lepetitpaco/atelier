import { compactConversation, usageFor } from "@/lib/context";
import { getConversation } from "@/lib/conversations";
import { getMode } from "@/lib/modes";
import { humanError } from "@/lib/agent";
import { fail, json } from "../../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/** Compacte la conversation : résume les anciens messages avec le modèle de la conversation. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const conv = getConversation(id);
  if (!conv) return fail("Introuvable", 404);
  const model = conv.model || getMode(conv.mode).model;
  try {
    const r = await compactConversation(id, model);
    if (!r) return json({ compacted: 0, context: usageFor(id), message: "Conversation trop courte pour être compactée." });
    return json({ compacted: r.compacted, summary: r.summary, context: usageFor(id) });
  } catch (err) {
    return fail(humanError(err as Error, model), 500);
  }
}
