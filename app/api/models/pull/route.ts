import { getPull, listPulls, startPull, subscribe, type PullJob } from "@/lib/pulls";
import { body, fail, isModelName, json, ndjsonResponse } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 7200;

/** GET → téléchargements connus du serveur (en cours, terminés ou en erreur depuis le démarrage). */
export async function GET() {
  return json({ pulls: listPulls() });
}

/**
 * POST { name } → lance le téléchargement (ou se rattache à celui en cours) et renvoie un flux NDJSON
 * de progression { type, status, total, completed, percent }. Le téléchargement est géré par le
 * serveur : fermer l'onglet ne l'arrête pas, et il reprend tout seul après un redémarrage.
 */
export async function POST(request: Request) {
  const { name } = await body<{ name: string }>(request);
  if (!isModelName(name)) return fail("Nom de modèle invalide");
  startPull(name);
  return ndjsonResponse(
    (send) =>
      new Promise<void>((resolve) => {
        let off = () => {};
        const finish = () => {
          off();
          resolve();
        };
        const forward = (j: PullJob) => {
          if (j.state === "running") send({ type: "progress", status: j.status, total: j.total, completed: j.completed, percent: j.percent });
          else {
            send(j.state === "done" ? { type: "done" } : { type: "error", message: j.error });
            finish();
          }
        };
        off = subscribe(name, forward);
        request.signal.addEventListener("abort", finish);
        const current = getPull(name);
        if (current) forward(current);
      }),
  );
}
