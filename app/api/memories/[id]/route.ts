import { deleteMemory, updateMemory } from "@/lib/memory";
import { body, fail, json } from "../../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const { content } = await body<{ content: string }>(request);
  const memory = Number.isInteger(id) && content ? await updateMemory(id, content) : null;
  return memory ? json({ memory }) : fail("Introuvable", 404);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return Number.isInteger(id) && deleteMemory(id) ? json({ ok: true }) : fail("Introuvable", 404);
}
