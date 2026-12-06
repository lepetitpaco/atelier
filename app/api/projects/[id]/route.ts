import { deleteProject, getProject, listFiles, updateProject } from "@/lib/projects";
import { body, fail, json } from "../../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const project = getProject(id);
  return project ? json({ project, files: listFiles(id) }) : fail("Introuvable", 404);
}

export async function PATCH(request: Request, { params }: Ctx) {
  const { id } = await params;
  const b = await body<{ name: string; description: string; instructions: string; color: string }>(request);
  const project = updateProject(id, b);
  return project ? json({ project }) : fail("Introuvable", 404);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return deleteProject(id) ? json({ ok: true }) : fail("Introuvable", 404);
}
