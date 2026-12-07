/**
 * Models tab (#26): which models are in use, which are missing, which are no longer used.
 * Pure function (no access to Ollama or the database), used by the UI and tested.
 *
 * "In use" = being the model of at least one mode, as currently set (profile or manual choice).
 * The indexing model (memory, linked folders) is separate: never "unused", never offered for deletion.
 */

/** Same model, with or without the `:latest` suffix Ollama adds. */
export function sameName(a: string, b: string): boolean {
  const n = (s: string) => (s.includes(":") ? s : `${s}:latest`);
  return n(a) === n(b);
}

export type ModelUse<M extends string = string> = { id: string; modes: M[] };

export type ModelPlan<M extends string = string> = {
  /** Installed and used by at least one mode, in mode order. */
  used: ModelUse<M>[];
  /** Used by a mode but not downloaded yet. */
  missing: ModelUse<M>[];
  /** Installed, used by no mode (excluding the indexing model). */
  unused: { id: string; bytes: number }[];
  /** Is the indexing model present? */
  embedReady: boolean;
};

export function planModels<M extends string>(input: {
  installed: { name: string; size: number }[];
  modes: { id: M; model: string }[];
  embed: string;
}): ModelPlan<M> {
  const has = (id: string) => input.installed.some((i) => sameName(i.name, id));
  const byModel: ModelUse<M>[] = [];
  for (const mode of input.modes) {
    const found = byModel.find((u) => sameName(u.id, mode.model));
    if (found) found.modes.push(mode.id);
    else byModel.push({ id: mode.model, modes: [mode.id] });
  }
  const needed = (name: string) => byModel.some((u) => sameName(u.id, name)) || sameName(name, input.embed);
  return {
    used: byModel.filter((u) => has(u.id)),
    missing: byModel.filter((u) => !has(u.id)),
    unused: input.installed.filter((i) => !needed(i.name)).map((i) => ({ id: i.name, bytes: i.size })),
    embedReady: has(input.embed),
  };
}
