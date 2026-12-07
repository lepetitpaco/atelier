/**
 * Attachments (#28): what kind of file, and the limits. Pure, shared client/server, tested.
 *
 * - image: sent as is to the model if it can see images (downscaled in the browser);
 * - pdf: extracted text; scanned (no text) → a few pages as images;
 * - docx / xlsx: extracted text or table, pasted into the message like a text file;
 * - text: read as is (code, notes, CSV…);
 * - refused: archives, videos, programs… with a clear sentence.
 */

export type FileKind = "image" | "pdf" | "docx" | "xlsx" | "text" | "refused";

/** Images per message: each one takes a good share of the model's context. */
export const MAX_IMAGES = 5;
/** Pages of a scanned PDF sent as images. */
export const MAX_PDF_PAGES = 3;
/** Longest side of a sent image (px): enough to read a screenshot without wasting context. */
export const IMAGE_MAX_SIDE = 1280;
/** Maximum size of an attached file, before downscaling or extraction. */
export const MAX_FILE_BYTES = 25_000_000;
/** Maximum size of a downscaled image, encoded (base64 included). */
export const MAX_IMAGE_B64 = 4_000_000;
/** Tokens counted for an image in the context (conservative estimate). */
export const IMAGE_TOKENS = 1500;
/** Below this, a PDF is considered scanned (no real text). */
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

/** New dimensions so the longest side does not exceed `max` (never enlarged). */
export function fitInside(w: number, h: number, max = IMAGE_MAX_SIDE): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** Table (rows of cells) as text readable by the model, bounded. */
export function tableToText(rows: string[][], maxRows = 500): string {
  const kept = rows.slice(0, maxRows).map((r) => r.map((c) => c.replace(/[\t\n]+/g, " ").trim()).join("\t"));
  return kept.join("\n") + (rows.length > maxRows ? `\n[… ${rows.length - maxRows} more rows]` : "");
}

/** An image mentioned in a message's text (for models that cannot see, and for history). */
export const imageNote = (name: string, seen: boolean) => (seen ? `[Attached image: ${name}]` : `[Attached image: ${name} — this model cannot see images]`);
