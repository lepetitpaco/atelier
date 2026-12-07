/**
 * Model downloads handled server side, independent of the tab.
 * The list of downloads in progress is kept in the database (settings.pendingPulls): after a
 * container restart, they are restarted and Ollama resumes from its partial files.
 */
import { getSetting, setSetting } from "./db";
import { pullModel } from "./ollama";

export type PullJob = {
  name: string;
  state: "running" | "done" | "error";
  status: string;
  total?: number;
  completed?: number;
  percent?: number;
  error?: string;
};

type Listener = (job: PullJob) => void;
type Store = { jobs: Map<string, PullJob>; listeners: Map<string, Set<Listener>> };

const g = globalThis as unknown as { __atelierPulls?: Store };
const store = (): Store => (g.__atelierPulls ??= { jobs: new Map(), listeners: new Map() });

const PENDING = "pendingPulls";
const pending = () => getSetting<string[]>(PENDING, []);
const addPending = (name: string) => setSetting(PENDING, [...new Set([...pending(), name])]);
const removePending = (name: string) => setSetting(PENDING, pending().filter((n) => n !== name));

function update(job: PullJob, notify = true) {
  const s = store();
  s.jobs.set(job.name, job);
  if (notify) for (const l of s.listeners.get(job.name) ?? []) l(job);
}

export const getPull = (name: string) => store().jobs.get(name);
export const listPulls = () => [...store().jobs.values()];

export function subscribe(name: string, fn: Listener): () => void {
  const s = store();
  const set = s.listeners.get(name) ?? new Set();
  set.add(fn);
  s.listeners.set(name, set);
  return () => set.delete(fn);
}

/** Starts the download, or returns the one already running for this model. */
export function startPull(name: string): PullJob {
  const current = getPull(name);
  if (current?.state === "running") return current;
  addPending(name);
  const job: PullJob = { name, state: "running", status: "démarrage…", percent: current?.percent ?? 0 };
  update(job);
  void run(name);
  return job;
}

/** Error returned by Ollama (model not found…): no point retrying at startup. */
class OllamaError extends Error {}

async function run(name: string) {
  let lastNotify = 0;
  let success = false;
  try {
    for await (const p of pullModel(name)) {
      if (p.error) throw new OllamaError(p.error);
      if (p.status === "success") success = true;
      const prev = getPull(name);
      const percent = p.total ? Math.floor(((p.completed ?? 0) / p.total) * 100) : prev?.percent;
      const now = Date.now();
      // No more than ~5 notifications per second
      const notify = now - lastNotify > 200 || !p.total || percent === 100;
      if (notify) lastNotify = now;
      update({ name, state: "running", status: p.status, total: p.total, completed: p.completed, percent }, notify);
    }
    if (!success) throw new Error("Download interrupted by Ollama");
    removePending(name);
    update({ name, state: "done", status: "installé", percent: 100 });
  } catch (err) {
    // Connection cut (container stopping: Ollama stops before the server): keep the
    // download in the list, it will resume at the next startup.
    if (err instanceof OllamaError) removePending(name);
    update({ name, state: "error", status: "erreur", error: (err as Error).message, percent: getPull(name)?.percent });
  }
}

/** At startup: restarts interrupted downloads (container stop or restart). */
export function resumePending() {
  const names = pending();
  for (const name of names) startPull(name);
  if (names.length) console.log(`[atelier] reprise des téléchargements : ${names.join(", ")}`);
}
