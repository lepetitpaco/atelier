import { currentProfile, initProfile } from "@/lib/hardware";
import { json } from "../_lib";

export const dynamic = "force-dynamic";

/** GET → profil matériel (#18) : palier, matériel détecté, modèle par mode, pack à télécharger. */
export async function GET() {
  return json(currentProfile() ?? (await initProfile()));
}
