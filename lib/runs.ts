/**
 * Réponses en tâche de fond (#9) : une génération ne dépend plus de l'onglet qui l'a lancée.
 * Changer de conversation, recharger ou fermer la page ne fait que cesser de la suivre ; seul le
 * bouton Stop (stopRun dans lib/agent.ts) l'arrête. Les évènements sont gardés en mémoire le temps
 * de la réponse, pour qu'un onglet puisse s'y rattacher (GET /api/chat?conversationId=…).
 */
import { runChat } from "./agent";
import type { ChatRequest, StreamEvent } from "./types";

type Listener = (e: StreamEvent | null) => void; // null = fin
type Job = { conversationId: string | null; events: StreamEvent[]; listeners: Set<Listener>; done: boolean };

const g = globalThis as unknown as { __atelierJobs?: Map<string, Job> };
const jobs = (g.__atelierJobs ??= new Map());

/** Lance une réponse sur le serveur ; elle continue même si plus personne ne la suit. */
export function startJob(req: ChatRequest): Job {
  const job: Job = { conversationId: req.conversationId ?? null, events: [], listeners: new Set(), done: false };
  if (job.conversationId) jobs.set(job.conversationId, job);
  const emit = (e: StreamEvent | null) => {
    if (e) job.events.push(e);
    for (const l of job.listeners) l(e);
  };
  // Signal jamais déclenché : la génération ne s'arrête plus quand le client se déconnecte
  const detached = new AbortController().signal;
  void (async () => {
    try {
      for await (const e of runChat(req, detached)) {
        if (e.type === "start" && !job.conversationId) {
          job.conversationId = e.conversationId;
          jobs.set(e.conversationId, job);
        }
        emit(e);
      }
    } catch (err) {
      emit({ type: "error", message: (err as Error).message });
    } finally {
      job.done = true;
      emit(null);
      // Gardé un instant pour un onglet qui se rattacherait juste à la fin
      const id = job.conversationId;
      setTimeout(() => {
        if (id && jobs.get(id) === job) jobs.delete(id);
      }, 15_000);
    }
  })();
  return job;
}

/** Réponse en cours pour cette conversation, s'il y en a une. */
export function jobFor(conversationId: string): Job | null {
  const j = jobs.get(conversationId);
  return j && !j.done ? j : null;
}

/** Suit une réponse : ce qui a déjà été produit, puis la suite, jusqu'à la fin ou la déconnexion. */
export function follow(job: Job, send: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    for (const e of job.events) send(e);
    if (job.done) return resolve();
    const listener: Listener = (e) => {
      if (e) send(e);
      else finish();
    };
    const finish = () => {
      job.listeners.delete(listener);
      resolve();
    };
    job.listeners.add(listener);
    signal.addEventListener("abort", finish, { once: true });
  });
}
