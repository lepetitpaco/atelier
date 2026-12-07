/**
 * Linked paths: files or folders of the machine, read in place (nothing is copied).
 * Windows drives are mounted read-only under /host (F:\dev → /host/f/dev, see
 * ATELIER_MOUNTS and scripts/atelier.sh). Two safeguards:
 * - the model only reads what is linked to the conversation or the project, never the rest;
 * - sensitive files (keys, .env, .ssh, AppData…) are always refused, even inside a linked
 *   folder: the model also has the web, a booby-trapped page could make it read a key then send it.
 * The path functions are pure and tested.
 */
import path from "node:path/posix";

export const HOST_ROOT = "/host";

/** Caps: beyond them, stop and say so. */
export const LIMITS = {
  maxFileBytes: 1_000_000, // file read or indexed
  maxFilesPerLink: 4000,
  maxIndexedBytesPerLink: 40_000_000,
  readMaxLines: 400,
  readMaxChars: 24_000, // ~6,600 tokens per read: the model reads in chunks (#10)
  listMaxEntries: 400,
};

/** Host OS (written by make setup): decides how paths are displayed (#19). */
export type HostOs = "windows" | "linux" | "macos";
export const HOST_OS: HostOs = process.env.ATELIER_HOST_OS === "linux" || process.env.ATELIER_HOST_OS === "macos" ? process.env.ATELIER_HOST_OS : "windows";

/**
 * Path typed by the user → path in the container: Windows (F:\dev → /host/f/dev),
 * Linux and macOS (/home/moi → /host/home/moi), or already /host/…
 * Returns null if the path is not absolute or goes up with "..". Pure, tested.
 */
export function toContainerPath(input: string): string | null {
  let s = input.trim().replace(/^["']|["']$/g, "");
  if (!s) return null;
  if (s.startsWith(HOST_ROOT + "/") || s === HOST_ROOT) {
    // already in container format
  } else {
    const m = /^([a-zA-Z]):(?:[\\/](.*))?$/.exec(s);
    if (m) s = `${HOST_ROOT}/${m[1].toLowerCase()}/${(m[2] ?? "").replace(/\\/g, "/")}`;
    else if (s.startsWith("/")) s = `${HOST_ROOT}${s}`; // Linux, macOS
    else return null;
  }
  if (s.split("/").includes("..")) return null;
  const norm = path.normalize(s).replace(/\/+$/, "");
  // At least two levels (F:\dev, /home/moi): linking a whole drive or /home would be too broad
  return norm.startsWith(HOST_ROOT + "/") && norm.split("/").length > 3 ? norm : null;
}

/** Container path → host path for display (F:\dev\x or /home/moi/x). Pure, tested. */
export function toHostPath(containerPath: string, os: HostOs = HOST_OS): string {
  if (os !== "windows") return containerPath.startsWith(HOST_ROOT + "/") ? containerPath.slice(HOST_ROOT.length) : containerPath;
  const m = new RegExp(`^${HOST_ROOT}/([a-z])(?:/(.*))?$`).exec(containerPath);
  if (!m) return containerPath;
  return `${m[1].toUpperCase()}:\\${(m[2] ?? "").replace(/\//g, "\\")}`;
}

/** Is child equal to parent or inside it? Pure, tested. */
export const isWithin = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith("/") ? parent : parent + "/");

const SENSITIVE_DIRS = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".config/gh", "appdata", ".password-store", ".git", "library/keychains", ".local/share/keyrings"]);
const SENSITIVE_FILE = [
  // .env, .env.local, .env.production… but not secret-free templates (.env.example…)
  /^\.env(\.(?!(example|sample|template|dist)$)[\w-]+)?$/i,
  /\.(pem|key|pfx|p12|kdbx|keystore|jks|ppk|asc|gpg|ovpn)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^(\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|\.htpasswd|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i,
  /^(known_hosts|authorized_keys|shadow|gshadow|sudoers)$/i,
  /\.(sqlite|db)-(wal|shm)$/i,
  /^(cookies|login data|web data)$/i,
];

/**
 * Sensitive file or folder, refused even inside a linked path. `.git` is one of them:
 * its folder can contain tokens (config, remotes). Pure, tested.
 */
export function isSensitive(p: string): string | null {
  const parts = p.split("/").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const low = parts[i].toLowerCase();
    if (SENSITIVE_DIRS.has(low)) return parts[i];
    // Locations spanning 2 or 3 levels (.config/gh, Library/Keychains, .local/share/keyrings)
    for (const n of [2, 3]) {
      const seg = parts.slice(i, i + n);
      if (seg.length === n && SENSITIVE_DIRS.has(seg.join("/").toLowerCase())) return seg.join("/");
    }
  }
  const base = parts[parts.length - 1] ?? "";
  return SENSITIVE_FILE.some((re) => re.test(base)) ? base : null;
}

/** Folders never walked (large and useless for reading code or notes). */
export const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".next", ".nuxt", ".svelte-kit", "dist", "build", "out", "target", "coverage", ".cache", ".turbo",
  "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".gradle", ".idea", ".vs", "bin", "obj", "Pods", "DerivedData",
  "$recycle.bin", "system volume information", "windows", "program files", "program files (x86)", "programdata",
]);
export const isIgnoredDir = (name: string) => IGNORED_DIRS.has(name.toLowerCase()) || name.toLowerCase() === "appdata";

const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|icns|tiff?|psd|svgz|mp[34]|m4a|wav|flac|ogg|mov|avi|mkv|webm|zip|7z|rar|gz|tgz|bz2|xz|tar|iso|dmg|exe|dll|so|dylib|bin|o|a|lib|class|jar|war|pyc|wasm|pdf|docx?|xlsx?|pptx?|odt|ods|ttf|otf|woff2?|eot|sqlite|db|mdb|lock|pak|unitypackage|blend|fbx|glb|gltf)$/i;
/** Binary file extension (skipped without even opening it). Pure, tested. */
export const isBinaryName = (name: string) => BINARY_EXT.test(name);
/** Binary content: a null byte in the first 8 KB. Pure. */
export const looksBinary = (buf: Buffer) => buf.subarray(0, 8192).includes(0);

/**
 * Simplified .gitignore rules (names, `folder/`, `*.ext`, patterns with `*`), enough to
 * skip build/, *.log… Negations (!) are ignored. Pure, tested.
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
