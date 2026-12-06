import { createProject, listProjects } from "@/lib/projects";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

export async function GET() {
  return json({ projects: listProjects() });
}

export async function POST(request: Request) {
  const b = await body<{ name: string; description: string; instructions: string; color: string }>(request);
  if (!b.name?.trim()) return fail("Nom requis");
  return json({ project: createProject(b as { name: string }) }, 201);
}
