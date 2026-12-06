import { addLink, checkPath, getLink, LinkError, listLinks, removeLink, syncLink } from "@/lib/linkstore";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

/** GET ?conversationId=… ou ?projectId=… → chemins liés. */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  return json({ links: listLinks({ conversationId: sp.get("conversationId"), projectId: sp.get("projectId") }) });
}

/**
 * POST { path, conversationId? | projectId? } → lie le chemin et lance son indexation.
 * POST { path, check: true } → vérifie seulement (avant que la conversation existe).
 */
export async function POST(request: Request) {
  const b = await body<{ path: string; conversationId: string; projectId: string; check: boolean }>(request);
  if (typeof b.path !== "string" || !b.path.trim()) return fail("Chemin manquant");
  try {
    if (b.check) return json(await checkPath(b.path));
    if (!b.conversationId && !b.projectId) return fail("conversationId ou projectId requis");
    return json({ link: await addLink(b.path, { conversationId: b.conversationId || undefined, projectId: b.projectId || undefined }) }, 201);
  } catch (err) {
    return fail((err as Error).message, err instanceof LinkError ? 400 : 500);
  }
}

/** PATCH { id } → relance l'indexation (fichiers modifiés seulement). */
export async function PATCH(request: Request) {
  const { id } = await body<{ id: number }>(request);
  if (!id || !getLink(Number(id))) return fail("Lien introuvable", 404);
  void syncLink(Number(id));
  return json({ link: getLink(Number(id)) });
}

/** DELETE ?id=… → délie (le fichier lui-même n'est jamais touché). */
export async function DELETE(request: Request) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  return removeLink(id) ? json({ ok: true }) : fail("Lien introuvable", 404);
}
