import { addMemory, listMemories } from "@/lib/memory";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

/** ?q=recherche  ?project=<id> (global + projet) | global | absent (tout). */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const p = sp.get("project");
  const projectId = p === null ? undefined : p === "global" ? null : p;
  return json({ memories: await listMemories({ search: sp.get("q") ?? undefined, projectId }) });
}

export async function POST(request: Request) {
  const b = await body<{ content: string; projectId: string | null }>(request);
  if (!b.content?.trim()) return fail("Souvenir vide");
  const { memory, duplicate } = await addMemory(b.content, "manual", { projectId: b.projectId ?? null });
  return json({ memory, duplicate }, duplicate ? 200 : 201);
}
