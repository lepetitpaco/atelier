import { getPull, listPulls, startPull, subscribe, type PullJob } from "@/lib/pulls";
import { body, fail, isModelName, json, ndjsonResponse } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 7200;

/** GET → downloads known to the server (in progress, finished or failed since startup). */
export async function GET() {
  return json({ pulls: listPulls() });
}

/**
 * POST { name } → starts the download (or reattaches to the one in progress) and returns an NDJSON
 * progress stream { type, status, total, completed, percent }. The download is handled by the
 * server: closing the tab does not stop it, and it resumes on its own after a restart.
 */
export async function POST(request: Request) {
  const { name } = await body<{ name: string }>(request);
  if (!isModelName(name)) return fail("Invalid model name");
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
