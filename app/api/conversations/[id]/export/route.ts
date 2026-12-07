import { getConversation, getMessages } from "@/lib/conversations";
import { conversationToMarkdown, exportFileName } from "@/lib/export";
import { fail } from "../../../_lib";

export const dynamic = "force-dynamic";

/** Downloads the conversation as Markdown. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const conv = getConversation(id);
  if (!conv) return fail("Introuvable", 404);
  return new Response(conversationToMarkdown(conv, getMessages(id)), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFileName(conv.title)}"`,
    },
  });
}
