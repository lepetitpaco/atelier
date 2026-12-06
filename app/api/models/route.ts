import { config } from "@/lib/config";
import { CATALOG, fitsInVram, kvCacheGb } from "@/lib/catalog";
import { deleteModel, gpuInfo, listInstalled, listLoaded, sameModel } from "@/lib/ollama";
import { getModes } from "@/lib/modes";
import { warmupState } from "@/lib/warmup";
import { currentProfile } from "@/lib/hardware";
import { fitFor, suitsFor } from "@/lib/profiles";
import { fail, isModelName, json } from "../_lib";

export const dynamic = "force-dynamic";

/** Tout ce qu'il faut au gestionnaire de modèles : installés, chargés, catalogue, GPU, modes. */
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
    // Recommandé = dans le pack du profil de cette machine (#18), sinon le choix du catalogue
    recommended: profile ? profile.pack.some((p) => sameModel(p, m.id)) : m.recommended,
    installed: !!installed?.some((i) => sameModel(i.name, m.id)),
    fit: m.caps.includes("embed") ? "gpu" : fitsInVram(m.sizeGb, vramGb, kvCacheGb(m, config.contextTokens)),
    // Comment il tourne sur CETTE machine (la vraie, pas le réglage imposé) : étiquette de la bibliothèque (#24)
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
  if (!isModelName(name)) return fail("Nom de modèle invalide");
  try {
    await deleteModel(name);
    return json({ ok: true });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
