/** Login path rules (#29), with no server import: usable in the browser. */
/** Paths open without a session: the login page, its API, the short health check (Docker healthcheck, `?light=1`). */
export function isPublicPath(path: string, search = ""): boolean {
  if (path === "/api/health") return new URLSearchParams(search).has("light");
  return path === "/login" || path.startsWith("/api/auth/") || path === "/api/auth";
}

/** After login, only redirect to an Atelier page (never to another site). */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
