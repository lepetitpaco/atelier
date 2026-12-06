import { addFile, listFiles } from "@/lib/projects";
import { body, fail, json } from "../../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return json({ files: listFiles(id) });
}

/** Ajoute un fichier texte (lu côté navigateur) : { name, content }. */
export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params;
  const b = await body<{ name: string; content: string }>(request);
  if (!b.name || typeof b.content !== "string") return fail("name et content requis");
  try {
    return json({ file: await addFile(id, b.name, b.content) }, 201);
  } catch (err) {
    return fail((err as Error).message);
  }
}
