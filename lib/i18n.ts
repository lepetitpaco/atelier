/**
 * Textes de l'interface en français et en anglais (#23). Le français fait référence : l'anglais doit
 * avoir exactement les mêmes clés (vérifié par le typage). La langue choisie est en base
 * (settings.uiLang, /api/settings) ; par défaut, celle du navigateur. Sans import serveur.
 * Règle : des mots simples, pas de jargon (MoE, palier, contexte…) à l'écran.
 */
export type Lang = "fr" | "en";

const fr = {
  "lang.label": "Langue",
  "lang.fr": "Français",
  "lang.en": "English",

  "machine.title": "Ta machine",
  "machine.gpu.nvidia": "Carte graphique {name} · {vram} Go",
  "machine.gpu.apple": "{name} · {vram} Go de mémoire",
  "machine.gpu.none": "Pas de carte graphique : tout tourne sur le processeur (plus lent)",
  "machine.ram": "{ram} Go de mémoire vive pour l'IA",
  "machine.setup": "Réglage",
  "machine.setup.auto": "Recommandé pour ta machine ({tier})",
  "machine.setup.forced": "Réglage choisi à la main : {tier}",
  "machine.setup.help": "Atelier a choisi les meilleurs modèles qui tiennent sur ta machine. Tu peux prendre un autre réglage si tu sais ce que tu fais.",
  "machine.group.nvidia": "Carte NVIDIA (Windows, Linux)",
  "machine.group.apple": "Mac Apple Silicon",
  "machine.group.none": "Sans carte graphique",

  "roles.title": "Ce que ça donne",
  "roles.daily": "Discuter, coder, chercher sur le web",
  "roles.reasoner": "Réfléchir (problèmes difficiles)",
  "roles.coder": "Gros projets de code",
  "roles.deep": "Recherches longues avec sources",
  "roles.installed": "installé",
  "roles.missing": "à télécharger",
  "roles.same": "le même",

  "pack.download": "Tout télécharger ({size} Go)",
  "pack.ready": "Tout est installé.",
  "pack.downloading": "Téléchargement en cours…",

  "firstRun.title": "Bienvenue dans Atelier",
  "firstRun.body": "Il faut d'abord télécharger les modèles d'IA adaptés à ta machine. Ça se fait une seule fois.",
  "firstRun.cta": "Choisir et télécharger les modèles",
};

export type Key = keyof typeof fr;

const en: Record<Key, string> = {
  "lang.label": "Language",
  "lang.fr": "Français",
  "lang.en": "English",

  "machine.title": "Your machine",
  "machine.gpu.nvidia": "Graphics card {name} · {vram} GB",
  "machine.gpu.apple": "{name} · {vram} GB of memory",
  "machine.gpu.none": "No graphics card: everything runs on the processor (slower)",
  "machine.ram": "{ram} GB of RAM for the AI",
  "machine.setup": "Setup",
  "machine.setup.auto": "Recommended for your machine ({tier})",
  "machine.setup.forced": "Setup picked by hand: {tier}",
  "machine.setup.help": "Atelier picked the best models that fit your machine. You can choose another setup if you know what you're doing.",
  "machine.group.nvidia": "NVIDIA card (Windows, Linux)",
  "machine.group.apple": "Apple Silicon Mac",
  "machine.group.none": "No graphics card",

  "roles.title": "What you get",
  "roles.daily": "Chat, code, search the web",
  "roles.reasoner": "Think (hard problems)",
  "roles.coder": "Big code projects",
  "roles.deep": "Long research with sources",
  "roles.installed": "installed",
  "roles.missing": "to download",
  "roles.same": "same one",

  "pack.download": "Download everything ({size} GB)",
  "pack.ready": "Everything is installed.",
  "pack.downloading": "Downloading…",

  "firstRun.title": "Welcome to Atelier",
  "firstRun.body": "First, download the AI models that fit your machine. You only do this once.",
  "firstRun.cta": "Choose and download the models",
};

export const DICT: Record<Lang, Record<Key, string>> = { fr, en };

/** Texte traduit, avec {variables}. Pur, testé. */
export function translate(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  const s = DICT[lang][key] ?? DICT.fr[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/** Langue du navigateur ramenée à fr / en. Pure. */
export const langFromNavigator = (nav: string | undefined): Lang => (nav?.toLowerCase().startsWith("fr") ? "fr" : "en");
