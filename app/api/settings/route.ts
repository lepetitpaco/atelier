import { getSetting, setSetting } from "@/lib/db";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

const LANGS = ["fr", "en"] as const;

/** GET → réglages de l'interface (#23) : langue (null = celle du navigateur). */
export async function GET() {
  return json({ lang: getSetting<string | null>("uiLang", null) });
}

/** PUT { lang: "fr" | "en" } */
export async function PUT(request: Request) {
  const { lang } = await body<{ lang: string }>(request);
  if (!LANGS.includes(lang as (typeof LANGS)[number])) return fail("Langue inconnue");
  setSetting("uiLang", lang);
  return json({ lang });
}
