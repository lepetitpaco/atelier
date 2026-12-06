/** Modes : valeurs par défaut du catalogue + choix de l'utilisateur stockés en base. */
import { DEFAULT_MODES, type Mode, type ModeId } from "./catalog";
import { getSetting, setSetting } from "./db";

type Overrides = Partial<Record<ModeId, Partial<Pick<Mode, "model" | "think" | "temperature">>>>;

export function getModes(): Mode[] {
  const o = getSetting<Overrides>("modes", {});
  return DEFAULT_MODES.map((m) => ({ ...m, ...(o[m.id] ?? {}) }));
}

export function getMode(id: string | null | undefined): Mode {
  const modes = getModes();
  return modes.find((m) => m.id === id) ?? modes.find((m) => m.id === "polyvalent")!;
}

export function setModeOverride(id: ModeId, patch: Partial<Pick<Mode, "model" | "think" | "temperature">>) {
  if (!DEFAULT_MODES.some((m) => m.id === id)) throw new Error("Mode inconnu");
  const o = getSetting<Overrides>("modes", {});
  const clean: Partial<Pick<Mode, "model" | "think" | "temperature">> = {};
  if (typeof patch.model === "string" && /^[\w.:\-/]+$/.test(patch.model)) clean.model = patch.model;
  if (typeof patch.think === "boolean") clean.think = patch.think;
  if (typeof patch.temperature === "number" && patch.temperature >= 0 && patch.temperature <= 2) clean.temperature = patch.temperature;
  o[id] = { ...(o[id] ?? {}), ...clean };
  setSetting("modes", o);
}

export function resetModes() {
  setSetting("modes", {});
}
