/**
 * Background replies (#9): a generation no longer depends on the tab that started it.
 * Switching conversation, reloading or closing the page only stops following it; only the
 * Stop button (stopRun in lib/agent.ts) stops it. Events are kept in memory for the duration
 * of the reply, so a tab can reattach to it (GET /api/chat?conversationId=…).
 */
import { runChat } from "./agent";
import type { ChatRequest, StreamEvent } from "./types";

type Listener = (e: StreamEvent | null) => void; // null = end
type Job = { conversationId: string | null; events: StreamEvent[]; listeners: Set<Listener>; done: boolean };

const g = globalThis as unknown as { __atelierJobs?: Map<string, Job> };
const jobs = (g.__atelierJobs ??= new Map());

/** Starts a reply on the server; it keeps going even if nobody follows it anymore. */
export function startJob(req: ChatRequest): Job {
  const job: Job = { conversationId: req.conversationId ?? null, events: [], listeners: new Set(), done: false };
  if (job.conversationId) jobs.set(job.conversationId, job);
  const emit = (e: StreamEvent | null) => {
    if (e) job.events.push(e);
    for (const l of job.listeners) l(e);
  };
  // Signal never fired: the generation no longer stops when the client disconnects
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
      // Kept for a moment for a tab that reattaches right at the end
      const id = job.conversationId;
      setTimeout(() => {
        if (id && jobs.get(id) === job) jobs.delete(id);
      }, 15_000);
    }
  })();
  return job;
}

/** Reply in progress for this conversation, if any. */
export function jobFor(conversationId: string): Job | null {
  const j = jobs.get(conversationId);
  return j && !j.done ? j : null;
}

/** Follows a reply: what was already produced, then the rest, until the end or disconnection. */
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
