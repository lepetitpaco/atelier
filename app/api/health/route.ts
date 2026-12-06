import { config } from "@/lib/config";
import { db } from "@/lib/db";
import { gpuInfo, listLoaded } from "@/lib/ollama";
import { warmupState } from "@/lib/warmup";
import { json } from "../_lib";

export const dynamic = "force-dynamic";

/** ?light=1 : simple « je suis vivant » (healthcheck Docker). Sinon l'état complet. */
export async function GET(request: Request) {
  let dbOk = true;
  try {
    db().prepare("SELECT 1").get();
  } catch {
    dbOk = false;
  }
  if (new URL(request.url).searchParams.get("light")) return json({ ok: dbOk }, dbOk ? 200 : 503);

  let ollama = true;
  try {
    const r = await fetch(`${config.ollamaUrl}/api/version`, { signal: AbortSignal.timeout(3000) });
    ollama = r.ok;
  } catch {
    ollama = false;
  }
  const [gpu, loaded] = await Promise.all([gpuInfo(), ollama ? listLoaded().catch(() => []) : Promise.resolve([])]);
  return json({
    ok: dbOk && ollama,
    db: dbOk,
    ollama,
    gpu,
    loaded,
    onCpu: loaded.filter((l) => l.gpuPercent < 100).map((l) => ({ name: l.name, gpuPercent: l.gpuPercent })),
    web: config.searxngUrl ? "searxng" : "duckduckgo",
    warmup: warmupState(),
    autoMemory: config.autoMemory,
  });
}
