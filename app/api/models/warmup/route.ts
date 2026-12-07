import { unload } from "@/lib/ollama";
import { warmup, warmupState } from "@/lib/warmup";
import { body, fail, isModelName, json } from "../../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function GET() {
  return json(warmupState());
}

/** Loads a model on the GPU now (without waiting for the first message). */
export async function POST(request: Request) {
  const { model, wait } = await body<{ model: string; wait: boolean }>(request);
  const run = warmup(isModelName(model) ? model : undefined);
  return json(wait ? await run : warmupState());
}

/** DELETE ?model=… → unloads the model and frees its VRAM. */
export async function DELETE(request: Request) {
  const model = new URL(request.url).searchParams.get("model");
  if (!isModelName(model)) return fail("Invalid model name");
  try {
    await unload(model);
    return json({ ok: true });
  } catch (err) {
    return fail((err as Error).message, 502);
  }
}
