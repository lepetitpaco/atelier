/**
 * Modes: catalog defaults, models picked by the hardware profile (lib/profiles.ts),
 * then the user's choices stored in the database (never overwritten by the profile).
 */
import { DEFAULT_MODES, type Mode, type ModeId } from "./catalog";
import { getSetting, setSetting } from "./db";
import { currentProfile } from "./hardware";

type Overrides = Partial<Record<ModeId, Partial<Pick<Mode, "model" | "think" | "temperature">>>>;

export function getModes(): Mode[] {
  const o = getSetting<Overrides>("modes", {});
  const p = currentProfile();
  return DEFAULT_MODES.map((m) => ({ ...m, ...(p ? { model: p.modes[m.id as Exclude<ModeId, "auto">] ?? m.model } : {}), ...(o[m.id] ?? {}) }));
}

export function getMode(id: string | null | undefined): Mode {
  const modes = getModes();
  return modes.find((m) => m.id === id) ?? modes.find((m) => m.id === "polyvalent")!;
}

export function setModeOverride(id: ModeId, patch: Partial<Pick<Mode, "model" | "think" | "temperature">>) {
  if (!DEFAULT_MODES.some((m) => m.id === id)) throw new Error("Unknown mode");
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
