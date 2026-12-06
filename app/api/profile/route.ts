import { currentProfile, initProfile, setPreset } from "@/lib/hardware";
import { PRESETS } from "@/lib/profiles";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

const presetList = () => PRESETS.map(({ id, label, labelEn, gpu, examples }) => ({ id, label, labelEn, gpu, examples }));

/** GET → profil matériel (#18) + liste des presets (pour le sélecteur des réglages). */
export async function GET() {
  return json({ profile: currentProfile() ?? (await initProfile()), presets: presetList() });
}

/** POST { preset: id | null } → impose un preset (null = celui de la machine). */
export async function POST(request: Request) {
  const { preset } = await body<{ preset: string | null }>(request);
  try {
    return json({ profile: await setPreset(preset ?? null), presets: presetList() });
  } catch (err) {
    return fail((err as Error).message);
  }
}
