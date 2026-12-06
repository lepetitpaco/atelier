import { DEFAULT_MODES, type ModeId } from "@/lib/catalog";
import { getModes, resetModes, setModeOverride } from "@/lib/modes";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

export async function GET() {
  return json({ modes: getModes() });
}

/** PUT { id, model?, think?, temperature? } : change le modèle ou les réglages d'un mode. */
export async function PUT(request: Request) {
  const b = await body<{ id: ModeId; model: string; think: boolean; temperature: number }>(request);
  if (!b.id || !DEFAULT_MODES.some((m) => m.id === b.id)) return fail("Mode inconnu");
  setModeOverride(b.id, b);
  return json({ modes: getModes() });
}

/** DELETE : revient aux modes recommandés. */
export async function DELETE() {
  resetModes();
  return json({ modes: getModes() });
}
