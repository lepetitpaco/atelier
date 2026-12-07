import { MIN_PASSWORD } from "@/lib/auth";
import { checkPassword, noteFail, passwordEnabled, savePassword, sessionCookie, tooManyTries } from "@/lib/authstore";
import { body, fail, json } from "../../_lib";

export const dynamic = "force-dynamic";

/**
 * PUT { current?, next } → définit ou change le mot de passe ; DELETE { current } → le retire.
 * Sous /api/auth/ (ouvert par le garde) : l'ancien mot de passe est donc toujours exigé s'il y en a un.
 */
export async function PUT(request: Request) {
  const { current, next } = await body<{ current: string; next: string }>(request);
  if (passwordEnabled()) {
    if (tooManyTries()) return fail("tooMany", 429);
    if (typeof current !== "string" || !checkPassword(current)) return noteFail(), fail("wrong", 401);
  }
  if (typeof next !== "string" || next.length < MIN_PASSWORD) return fail("short");
  savePassword(next);
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": sessionCookie() } });
}

export async function DELETE(request: Request) {
  if (!passwordEnabled()) return json({ ok: true });
  if (tooManyTries()) return fail("tooMany", 429);
  const { current } = await body<{ current: string }>(request);
  if (typeof current !== "string" || !checkPassword(current)) return noteFail(), fail("wrong", 401);
  savePassword(null);
  return json({ ok: true });
}
