/**
 * Onglet Modèles (#26) : quels modèles servent, lesquels manquent, lesquels ne servent plus.
 * Fonction pure (sans accès à Ollama ni à la base), utilisée par l'interface et testée.
 *
 * « Servir » = être le modèle d'au moins un mode, tel qu'il est réglé (profil ou choix à la main).
 * Le modèle d'indexation (mémoire, dossiers liés) est à part : jamais « inutilisé », jamais proposé à la suppression.
 */

/** Même modèle, avec ou sans le suffixe `:latest` qu'Ollama ajoute. */
export function sameName(a: string, b: string): boolean {
  const n = (s: string) => (s.includes(":") ? s : `${s}:latest`);
  return n(a) === n(b);
}

export type ModelUse<M extends string = string> = { id: string; modes: M[] };

export type ModelPlan<M extends string = string> = {
  /** Installés et utilisés par au moins un mode, dans l'ordre des modes. */
  used: ModelUse<M>[];
  /** Utilisés par un mode mais pas encore téléchargés. */
  missing: ModelUse<M>[];
  /** Installés, utilisés par aucun mode (hors modèle d'indexation). */
  unused: { id: string; bytes: number }[];
  /** Le modèle d'indexation est-il là ? */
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
