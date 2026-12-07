/**
 * Runs once when the Next server starts: opens the database, resumes interrupted
 * downloads and preloads the model on the GPU.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { db } = await import("./lib/db");
  db();
  const { warmup } = await import("./lib/warmup");
  const { resumePending } = await import("./lib/pulls");
  const { startSystemWatch } = await import("./lib/usage");
  startSystemWatch();
  // Let Ollama finish starting, then resume and preload without blocking the server.
  const { initProfile } = await import("./lib/hardware");
  setTimeout(async () => {
    // Hardware profile (#18): which models for this machine, before preloading
    await initProfile().catch((err) => console.error("[atelier] hardware profile:", (err as Error).message));
    try {
      resumePending();
    } catch (err) {
      console.error("[atelier] could not resume downloads:", (err as Error).message);
    }
    warmup().catch(() => {});
  }, 1500);
}
