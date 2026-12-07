import { currentProfile, initProfile, setPreset } from "@/lib/hardware";
import { PRESETS } from "@/lib/profiles";
import { body, fail, json } from "../_lib";

export const dynamic = "force-dynamic";

const presetList = () => PRESETS.map(({ id, label, labelEn, gpu, examples }) => ({ id, label, labelEn, gpu, examples }));

/** GET → hardware profile (#18) + list of presets (for the settings picker). */
export async function GET() {
  return json({ profile: currentProfile() ?? (await initProfile()), presets: presetList() });
}

/** POST { preset: id | null } → forces a preset (null = the machine's own). */
export async function POST(request: Request) {
  const { preset } = await body<{ preset: string | null }>(request);
  try {
    return json({ profile: await setPreset(preset ?? null), presets: presetList() });
  } catch (err) {
    return fail((err as Error).message);
  }
}
