import { checkPassword, clearFails, noteFail, passwordEnabled, sessionCookie, tooManyTries } from "@/lib/authstore";
import { body, fail, json } from "../../_lib";

export const dynamic = "force-dynamic";

/** POST { password } → session cookie (one year). */
export async function POST(request: Request) {
  if (!passwordEnabled()) return json({ ok: true });
  if (tooManyTries()) return fail("tooMany", 429);
  const { password } = await body<{ password: string }>(request);
  if (typeof password !== "string" || !checkPassword(password)) {
    noteFail();
    return fail("wrong", 401);
  }
  clearFails();
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": sessionCookie() } });
}
