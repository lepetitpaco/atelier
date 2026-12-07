import { compactConversation, usageFor } from "@/lib/context";
import { getConversation } from "@/lib/conversations";
import { getMode } from "@/lib/modes";
import { humanError } from "@/lib/agent";
import { asLang, translate } from "@/lib/i18n";
import { fail, json } from "../../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/** Compacts the conversation: summarizes older messages with the conversation's model. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Interface language (#23), for the displayed message; no body = French
  const lang = asLang(((await req.json().catch(() => ({}))) as { lang?: unknown }).lang);
  const conv = getConversation(id);
  if (!conv) return fail(translate(lang, "server.convNotFound"), 404);
  const model = conv.model || getMode(conv.mode).model;
  try {
    const r = await compactConversation(id, model);
    if (!r) return json({ compacted: 0, context: usageFor(id), message: translate(lang, "server.tooShort") });
    return json({ compacted: r.compacted, summary: r.summary, context: usageFor(id) });
  } catch (err) {
    return fail(humanError(err as Error, model, lang), 500);
  }
}
