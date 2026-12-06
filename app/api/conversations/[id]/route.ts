import { attachmentsByMessage } from "@/lib/attachments";
import { deleteConversation, getConversation, getMessages, updateConversation } from "@/lib/conversations";
import { usageFor } from "@/lib/context";
import { isRunning } from "@/lib/agent";
import { body, fail, json } from "../../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const conversation = getConversation(id);
  if (!conversation) return fail("Introuvable", 404);
  // Pièces jointes (#28) : sans les données, l'image se charge par /api/attachments/:id
  const files = attachmentsByMessage(id);
  const messages = getMessages(id).map((m) => (files[m.id] ? { ...m, attachments: files[m.id] } : m));
  return json({ conversation, messages, context: usageFor(id), running: isRunning(id) });
}

export async function PATCH(request: Request, { params }: Ctx) {
  const { id } = await params;
  const b = await body<{ title: string; pinned: boolean; projectId: string | null; mode: string }>(request);
  const conversation = updateConversation(id, {
    title: typeof b.title === "string" ? b.title : undefined,
    pinned: typeof b.pinned === "boolean" ? b.pinned : undefined,
    projectId: b.projectId === undefined ? undefined : b.projectId,
    mode: typeof b.mode === "string" ? b.mode : undefined,
  });
  return conversation ? json({ conversation }) : fail("Introuvable", 404);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return deleteConversation(id) ? json({ ok: true }) : fail("Introuvable", 404);
}
