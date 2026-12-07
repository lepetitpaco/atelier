import { SESSION_COOKIE } from "@/lib/auth";
import { passwordEnabled, sessionOk } from "@/lib/authstore";
import { json } from "../_lib";

export const dynamic = "force-dynamic";

/** GET → { enabled, loggedIn } : jamais l'empreinte ni le secret. */
export async function GET(request: Request) {
  const cookie = request.headers.get("cookie")?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];
  return json({ enabled: passwordEnabled(), loggedIn: sessionOk(cookie) });
}
