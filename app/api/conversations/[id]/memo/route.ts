import { getConversation } from "@/lib/conversations";
import { getMemo } from "@/lib/workmem";
import { fail, json } from "../../../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** GET → the conversation's working memory (#15) and reading notes (#14). */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!getConversation(id)) return fail("Introuvable", 404);
  return json(getMemo(id));
}
