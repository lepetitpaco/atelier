import { compactConversation, usageFor } from "@/lib/context";
import { getConversation } from "@/lib/conversations";
import { getMode } from "@/lib/modes";
import { humanError } from "@/lib/agent";
import { asLang, translate } from "@/lib/i18n";
import { fail, json } from "../../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/** Compacte la conversation : résume les anciens messages avec le modèle de la conversation. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Langue de l'interface (#23), pour le message affiché ; corps absent = français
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
