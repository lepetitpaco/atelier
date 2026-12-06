import { warmup, warmupState } from "@/lib/warmup";
import { body, isModelName, json } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function GET() {
  return json(warmupState());
}

/** Charge un modèle sur le GPU maintenant (sans attendre le premier message). */
export async function POST(request: Request) {
  const { model, wait } = await body<{ model: string; wait: boolean }>(request);
  const run = warmup(isModelName(model) ? model : undefined);
  return json(wait ? await run : warmupState());
}
