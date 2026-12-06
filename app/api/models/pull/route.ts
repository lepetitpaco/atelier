import { pullModel } from "@/lib/ollama";
import { body, fail, isModelName, ndjsonResponse } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 7200;

/**
 * POST { name } → flux NDJSON de progression { status, total, completed, percent }.
 * Le téléchargement continue côté Ollama même si l'onglet est fermé ; relancer reprend où il en est.
 */
export async function POST(request: Request) {
  const { name } = await body<{ name: string }>(request);
  if (!isModelName(name)) return fail("Nom de modèle invalide");
  return ndjsonResponse(async (send) => {
    let lastSent = 0;
    for await (const p of pullModel(name)) {
      if (p.error) {
        send({ type: "error", message: p.error });
        return;
      }
      const percent = p.total ? Math.floor(((p.completed ?? 0) / p.total) * 100) : undefined;
      const now = Date.now();
      // Pas plus de ~5 messages par seconde
      if (now - lastSent > 200 || !p.total || percent === 100) {
        send({ type: "progress", status: p.status, total: p.total, completed: p.completed, percent });
        lastSent = now;
      }
    }
    send({ type: "done" });
  });
}
