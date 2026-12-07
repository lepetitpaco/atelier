import { config } from "@/lib/config";
import { CATALOG, fitsInVram, kvCacheGb } from "@/lib/catalog";
import { deleteModel, gpuInfo, listInstalled, listLoaded, sameModel } from "@/lib/ollama";
import { getModes } from "@/lib/modes";
import { warmupState } from "@/lib/warmup";
import { currentProfile } from "@/lib/hardware";
import { fitFor, suitsFor } from "@/lib/profiles";
import { fail, isModelName, json } from "../_lib";

export const dynamic = "force-dynamic";

/** Everything the model manager needs: installed, loaded, catalog, GPU, modes. */
export async function GET() {
  const [installed, loaded, gpu] = await Promise.all([
    listInstalled().catch(() => null),
    listLoaded().catch(() => []),
    gpuInfo(),
  ]);
  const vramGb = gpu ? gpu.vramTotalMb / 1024 : 12;
  const profile = currentProfile();
  const catalog = CATALOG.map((m) => ({
    ...m,
    // Recommended = in this machine's profile pack (#18), otherwise the catalog's pick
    recommended: profile ? profile.pack.some((p) => sameModel(p, m.id)) : m.recommended,
    installed: !!installed?.some((i) => sameModel(i.name, m.id)),
    fit: m.caps.includes("embed") ? "gpu" : fitsInVram(m.sizeGb, vramGb, kvCacheGb(m, config.contextTokens)),
    // How it runs on THIS machine (the real one, not the forced preset): label from the library (#24)
    machineFit: m.caps.includes("embed") ? "whole" : profile ? (fitFor(profile.hardware, m.id, m.sizeGb) ?? null) : null,
    suits: m.caps.includes("embed") ? {} : suitsFor(m.id, m.sizeGb),
  }));
  return json({
    ollama: installed !== null,
    installed: installed ?? [],
    loaded,
    catalog,
    gpu,
    vramGb: Math.round(vramGb * 10) / 10,
    modes: getModes(),
    profile,
    embedModel: config.embedModel,
    contextTokens: config.contextTokens,
    warmup: warmupState(),
  });
}

/** DELETE /api/models?name=… */
export async function DELETE(request: Request) {
  const name = new URL(request.url).searchParams.get("name");
  if (!isModelName(name)) return fail("Invalid model name");
  try {
    await deleteModel(name);
    return json({ ok: true });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
