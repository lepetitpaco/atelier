import { deleteFile } from "@/lib/projects";
import { fail, json } from "../../../../_lib";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await params;
  return deleteFile(id, Number(fileId)) ? json({ ok: true }) : fail("Introuvable", 404);
}
