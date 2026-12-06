/**
 * Exécuté une fois au démarrage du serveur Next : ouvre la base, reprend les téléchargements
 * interrompus et précharge le modèle sur le GPU.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { db } = await import("./lib/db");
  db();
  const { warmup } = await import("./lib/warmup");
  const { resumePending } = await import("./lib/pulls");
  const { startSystemWatch } = await import("./lib/usage");
  startSystemWatch();
  // Laisse Ollama finir de démarrer, puis reprend et précharge sans bloquer le serveur.
  setTimeout(() => {
    try {
      resumePending();
    } catch (err) {
      console.error("[atelier] reprise des téléchargements impossible :", (err as Error).message);
    }
    warmup().catch(() => {});
  }, 1500);
}
