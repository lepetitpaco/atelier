/**
 * Central guard (#29): when a password is set (Settings → General), every page and every API
 * requires the session, except login and the light health check (Docker healthcheck). Pages → /login, API → 401.
 * Without a password, nothing changes.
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
