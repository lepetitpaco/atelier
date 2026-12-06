/**
 * Téléchargements de modèles gérés côté serveur, indépendants de l'onglet.
 * La liste des téléchargements en cours est gardée en base (settings.pendingPulls) : après un
 * redémarrage du container, ils sont relancés et Ollama repart de ses fichiers partiels.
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

/** Lance le téléchargement, ou renvoie celui déjà en cours pour ce modèle. */
export function startPull(name: string): PullJob {
  const current = getPull(name);
  if (current?.state === "running") return current;
  addPending(name);
  const job: PullJob = { name, state: "running", status: "démarrage…", percent: current?.percent ?? 0 };
  update(job);
  void run(name);
  return job;
}

/** Erreur renvoyée par Ollama (modèle introuvable…) : inutile de réessayer au démarrage. */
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
      // Pas plus de ~5 notifications par seconde
      const notify = now - lastNotify > 200 || !p.total || percent === 100;
      if (notify) lastNotify = now;
      update({ name, state: "running", status: p.status, total: p.total, completed: p.completed, percent }, notify);
    }
    if (!success) throw new Error("Téléchargement interrompu par Ollama");
    removePending(name);
    update({ name, state: "done", status: "installé", percent: 100 });
  } catch (err) {
    // Connexion coupée (arrêt du container : Ollama s'arrête avant le serveur) : on garde le
    // téléchargement dans la liste, il reprendra au prochain démarrage.
    if (err instanceof OllamaError) removePending(name);
    update({ name, state: "error", status: "erreur", error: (err as Error).message, percent: getPull(name)?.percent });
  }
}

/** Au démarrage : relance les téléchargements interrompus (arrêt ou redémarrage du container). */
export function resumePending() {
  const names = pending();
  for (const name of names) startPull(name);
  if (names.length) console.log(`[atelier] reprise des téléchargements : ${names.join(", ")}`);
}
