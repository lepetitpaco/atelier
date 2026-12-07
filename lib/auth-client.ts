/** Règles de chemins de la connexion (#29), sans import serveur : utilisables dans le navigateur. */
/** Chemins ouverts sans session : la page de connexion, son API, la santé courte (healthcheck Docker, `?light=1`). */
export function isPublicPath(path: string, search = ""): boolean {
  if (path === "/api/health") return new URLSearchParams(search).has("light");
  return path === "/login" || path.startsWith("/api/auth/") || path === "/api/auth";
}

/** Après une connexion, on ne renvoie que vers une page d'Atelier (jamais vers un autre site). */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
