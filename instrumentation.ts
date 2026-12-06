/** Exécuté une fois au démarrage du serveur Next : ouvre la base et précharge le modèle sur le GPU. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { db } = await import("./lib/db");
  db();
  const { warmup } = await import("./lib/warmup");
  // Laisse Ollama finir de démarrer, puis précharge sans bloquer le serveur.
  setTimeout(() => {
    warmup().catch(() => {});
  }, 1500);
}
