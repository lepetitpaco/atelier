/**
 * Garde central (#29) : quand un mot de passe est défini (Réglages → Général), toute page et toute API
 * demandent la session, sauf la connexion et la santé courte (healthcheck Docker). Pages → /login, API → 401.
 * Sans mot de passe, rien ne change.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isPublicPath, SESSION_COOKIE } from "@/lib/auth";
import { passwordEnabled, sessionOk } from "@/lib/authstore";

export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (isPublicPath(path, req.nextUrl.search) || !passwordEnabled() || sessionOk(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (path.startsWith("/api/")) return NextResponse.json({ error: "Connexion requise" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = path === "/" ? "" : `?next=${encodeURIComponent(path + req.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|icon.svg|pdf.worker.min.mjs|favicon.ico).*)"],
};
