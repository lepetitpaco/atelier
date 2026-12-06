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
  const { initProfile } = await import("./lib/hardware");
  setTimeout(async () => {
    // Profil matériel (#18) : quels modèles pour cette machine, avant le préchargement
    await initProfile().catch((err) => console.error("[atelier] profil matériel :", (err as Error).message));
    try {
      resumePending();
    } catch (err) {
      console.error("[atelier] reprise des téléchargements impossible :", (err as Error).message);
    }
    warmup().catch(() => {});
  }, 1500);
}
