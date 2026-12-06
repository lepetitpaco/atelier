/**
 * Pièces jointes (#28) : quel genre de fichier, et les limites. Pur, partagé client/serveur, testé.
 *
 * - image : envoyée telle quelle au modèle s'il voit les images (réduite côté navigateur) ;
 * - pdf : texte extrait ; scanné (sans texte) → quelques pages en images ;
 * - docx / xlsx : texte ou tableau extrait, collé dans le message comme un fichier texte ;
 * - text : lu tel quel (code, notes, CSV…) ;
 * - refused : archives, vidéos, programmes… avec une phrase claire.
 */

export type FileKind = "image" | "pdf" | "docx" | "xlsx" | "text" | "refused";

/** Images par message : chacune occupe une bonne part du contexte du modèle. */
export const MAX_IMAGES = 5;
/** Pages d'un PDF scanné envoyées en images. */
export const MAX_PDF_PAGES = 3;
/** Côté le plus long d'une image envoyée (px) : assez pour lire une capture, sans gaspiller le contexte. */
export const IMAGE_MAX_SIDE = 1280;
/** Taille maximale d'un fichier joint, avant réduction ou extraction. */
export const MAX_FILE_BYTES = 25_000_000;
/** Taille maximale d'une image réduite, encodée (base64 compris). */
export const MAX_IMAGE_B64 = 4_000_000;
/** Jetons comptés pour une image dans le contexte (estimation prudente). */
export const IMAGE_TOKENS = 1500;
/** En dessous, un PDF est considéré comme scanné (pas de vrai texte). */
export const PDF_MIN_TEXT = 200;

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
const REFUSED_EXT =
  /\.(zip|7z|rar|gz|tgz|bz2|xz|tar|iso|dmg|exe|msi|dll|so|dylib|bin|apk|ipa|jar|class|pyc|wasm|mp3|mp4|m4a|wav|flac|ogg|mov|avi|mkv|webm|psd|ttf|otf|woff2?|sqlite|db|doc|xls|ppt|pptx|odt|ods|odp|heic|tiff?|ico|icns|svgz)$/i;

export function fileKind(name: string, mime = ""): FileKind {
  const n = name.toLowerCase();
  if (/^image\/(png|jpeg|webp|gif|bmp)$/.test(mime) || IMAGE_EXT.test(n)) return "image";
  if (mime === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (n.endsWith(".docx")) return "docx";
  if (n.endsWith(".xlsx")) return "xlsx";
  if (REFUSED_EXT.test(n) || /^(video|audio)\//.test(mime)) return "refused";
  return "text";
}

/** Nouvelles dimensions pour que le côté le plus long ne dépasse pas `max` (jamais agrandi). */
export function fitInside(w: number, h: number, max = IMAGE_MAX_SIDE): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** Tableau (lignes de cellules) en texte lisible par le modèle, borné. */
export function tableToText(rows: string[][], maxRows = 500): string {
  const kept = rows.slice(0, maxRows).map((r) => r.map((c) => c.replace(/[\t\n]+/g, " ").trim()).join("\t"));
  return kept.join("\n") + (rows.length > maxRows ? `\n[… ${rows.length - maxRows} lignes de plus]` : "");
}

/** Une image annoncée dans le texte d'un message (pour les modèles qui ne voient pas, et l'historique). */
export const imageNote = (name: string, seen: boolean) => (seen ? `[Image jointe : ${name}]` : `[Image jointe : ${name} — ce modèle ne voit pas les images]`);
