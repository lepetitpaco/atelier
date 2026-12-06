/**
 * Chemins liés : des fichiers ou dossiers de la machine, lus sur place (rien n'est copié).
 * Les disques Windows sont montés en lecture seule sous /host (F:\dev → /host/f/dev, voir
 * ATELIER_MOUNTS et scripts/atelier.sh). Deux garde-fous :
 * - le modèle ne lit que ce qui est lié à la conversation ou au projet, jamais le reste ;
 * - les fichiers sensibles (clés, .env, .ssh, AppData…) sont toujours refusés, même dans un dossier
 *   lié : le modèle a aussi le web, une page piégée pourrait lui faire lire une clé puis l'envoyer.
 * Les fonctions de chemin sont pures et testées.
 */
import path from "node:path/posix";

export const HOST_ROOT = "/host";

/** Plafonds : au-delà, on s'arrête et on le dit. */
export const LIMITS = {
  maxFileBytes: 1_000_000, // fichier lu ou indexé
  maxFilesPerLink: 4000,
  maxIndexedBytesPerLink: 40_000_000,
  readMaxLines: 400,
  readMaxChars: 24_000, // ~6 600 jetons par lecture : le modèle lit par morceaux (#10)
  listMaxEntries: 400,
};

/** Système de la machine (écrit par make setup) : décide de l'affichage des chemins (#19). */
export type HostOs = "windows" | "linux" | "macos";
export const HOST_OS: HostOs = process.env.ATELIER_HOST_OS === "linux" || process.env.ATELIER_HOST_OS === "macos" ? process.env.ATELIER_HOST_OS : "windows";

/**
 * Chemin tapé par l'utilisateur → chemin dans le container : Windows (F:\dev → /host/f/dev),
 * Linux et macOS (/home/moi → /host/home/moi), ou déjà /host/…
 * Rend null si le chemin n'est pas absolu ou remonte avec « .. ». Pur, testé.
 */
export function toContainerPath(input: string): string | null {
  let s = input.trim().replace(/^["']|["']$/g, "");
  if (!s) return null;
  if (s.startsWith(HOST_ROOT + "/") || s === HOST_ROOT) {
    // déjà au format du container
  } else {
    const m = /^([a-zA-Z]):(?:[\\/](.*))?$/.exec(s);
    if (m) s = `${HOST_ROOT}/${m[1].toLowerCase()}/${(m[2] ?? "").replace(/\\/g, "/")}`;
    else if (s.startsWith("/")) s = `${HOST_ROOT}${s}`; // Linux, macOS
    else return null;
  }
  if (s.split("/").includes("..")) return null;
  const norm = path.normalize(s).replace(/\/+$/, "");
  // Au moins deux niveaux (F:\dev, /home/moi) : lier un disque entier ou /home serait trop large
  return norm.startsWith(HOST_ROOT + "/") && norm.split("/").length > 3 ? norm : null;
}

/** Chemin du container → chemin de la machine pour l'affichage (F:\dev\x ou /home/moi/x). Pur, testé. */
export function toHostPath(containerPath: string, os: HostOs = HOST_OS): string {
  if (os !== "windows") return containerPath.startsWith(HOST_ROOT + "/") ? containerPath.slice(HOST_ROOT.length) : containerPath;
  const m = new RegExp(`^${HOST_ROOT}/([a-z])(?:/(.*))?$`).exec(containerPath);
  if (!m) return containerPath;
  return `${m[1].toUpperCase()}:\\${(m[2] ?? "").replace(/\//g, "\\")}`;
}

/** child est-il égal à parent ou dedans ? Pur, testé. */
export const isWithin = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith("/") ? parent : parent + "/");

const SENSITIVE_DIRS = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".config/gh", "appdata", ".password-store", ".git", "library/keychains", ".local/share/keyrings"]);
const SENSITIVE_FILE = [
  // .env, .env.local, .env.production… mais pas les modèles sans secret (.env.example…)
  /^\.env(\.(?!(example|sample|template|dist)$)[\w-]+)?$/i,
  /\.(pem|key|pfx|p12|kdbx|keystore|jks|ppk|asc|gpg|ovpn)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^(\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|\.htpasswd|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i,
  /^(known_hosts|authorized_keys|shadow|gshadow|sudoers)$/i,
  /\.(sqlite|db)-(wal|shm)$/i,
  /^(cookies|login data|web data)$/i,
];

/**
 * Fichier ou dossier sensible, refusé même s'il est dans un chemin lié. `.git` en fait partie :
 * son dossier peut contenir des jetons (config, remotes). Pur, testé.
 */
export function isSensitive(p: string): string | null {
  const parts = p.split("/").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const low = parts[i].toLowerCase();
    if (SENSITIVE_DIRS.has(low)) return parts[i];
    // Emplacements sur 2 ou 3 niveaux (.config/gh, Library/Keychains, .local/share/keyrings)
    for (const n of [2, 3]) {
      const seg = parts.slice(i, i + n);
      if (seg.length === n && SENSITIVE_DIRS.has(seg.join("/").toLowerCase())) return seg.join("/");
    }
  }
  const base = parts[parts.length - 1] ?? "";
  return SENSITIVE_FILE.some((re) => re.test(base)) ? base : null;
}

/** Dossiers jamais parcourus (volumineux et sans intérêt pour lire du code ou des notes). */
export const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".next", ".nuxt", ".svelte-kit", "dist", "build", "out", "target", "coverage", ".cache", ".turbo",
  "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".gradle", ".idea", ".vs", "bin", "obj", "Pods", "DerivedData",
  "$recycle.bin", "system volume information", "windows", "program files", "program files (x86)", "programdata",
]);
export const isIgnoredDir = (name: string) => IGNORED_DIRS.has(name.toLowerCase()) || name.toLowerCase() === "appdata";

const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|icns|tiff?|psd|svgz|mp[34]|m4a|wav|flac|ogg|mov|avi|mkv|webm|zip|7z|rar|gz|tgz|bz2|xz|tar|iso|dmg|exe|dll|so|dylib|bin|o|a|lib|class|jar|war|pyc|wasm|pdf|docx?|xlsx?|pptx?|odt|ods|ttf|otf|woff2?|eot|sqlite|db|mdb|lock|pak|unitypackage|blend|fbx|glb|gltf)$/i;
/** Extension de fichier binaire (ignoré sans même l'ouvrir). Pur, testé. */
export const isBinaryName = (name: string) => BINARY_EXT.test(name);
/** Contenu binaire : un octet nul dans les premiers 8 Ko. Pur. */
export const looksBinary = (buf: Buffer) => buf.subarray(0, 8192).includes(0);

/**
 * Règles .gitignore simplifiées (noms, `dossier/`, `*.ext`, motifs avec `*`), suffisantes pour
 * écarter build/, *.log… Les négations (!) sont ignorées. Pur, testé.
 */
export function gitignoreMatcher(text: string): (relPath: string, isDir: boolean) => boolean {
  const rules = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("!"))
    .map((l) => {
      const dirOnly = l.endsWith("/");
      const anchored = l.startsWith("/") || l.replace(/\/$/, "").includes("/");
      const pat = l.replace(/^\//, "").replace(/\/$/, "");
      const re = new RegExp(
        "^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0000/g, ".*") + "$",
      );
      return { re, dirOnly, anchored };
    });
  return (rel, isDir) => {
    const parts = rel.split("/");
    return rules.some(({ re, dirOnly, anchored }) => {
      if (dirOnly && !isDir) return false;
      if (anchored) return re.test(rel);
      return re.test(parts[parts.length - 1]);
    });
  };
}
