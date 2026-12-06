/**
 * Lecture des pièces jointes dans le navigateur (#28), avant l'envoi :
 * - image → réduite (IMAGE_MAX_SIDE), PNG si elle reste légère (texte net), sinon JPEG ;
 * - PDF → texte (PDF.js) ; scanné → les premières pages en images ;
 * - docx / xlsx → texte ou tableau (JSZip + DOMParser) ;
 * - texte → tel quel. Le reste est refusé avec une phrase claire.
 * Rien ne part ailleurs que vers Atelier.
 */
"use client";

import { readTextFile } from "./client";
import { fileKind, fitInside, IMAGE_MAX_SIDE, MAX_FILE_BYTES, MAX_IMAGE_B64, MAX_PDF_PAGES, PDF_MIN_TEXT, tableToText } from "./filetypes";
import { translate, type Lang } from "./i18n";
import { formatBytes } from "./client";

export type ImagePart = { name: string; mime: string; data: string; preview: string };
export type TextPart = { name: string; content: string };
export type Extracted = { texts: TextPart[]; images: ImagePart[]; note?: string };

const MAX_TEXT = 2_000_000;

/** Erreur déjà rédigée pour l'utilisateur (à afficher telle quelle). */
class FileError extends Error {}
const PNG_KEEP = 1_200_000;

function canvasTo(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error("image"))), type, quality));
}

async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Dessin → image prête à l'envoi : PNG si léger (captures nettes), sinon JPEG. */
async function encode(canvas: HTMLCanvasElement, name: string): Promise<ImagePart> {
  let blob = await canvasTo(canvas, "image/png");
  let mime = "image/png";
  if (blob.size > PNG_KEEP) {
    blob = await canvasTo(canvas, "image/jpeg", 0.85);
    mime = "image/jpeg";
  }
  const data = await blobToBase64(blob);
  return { name, mime, data, preview: `data:${mime};base64,${data}` };
}

async function readImage(file: File, name: string): Promise<ImagePart> {
  const bitmap = await createImageBitmap(file);
  const { w, h } = fitInside(bitmap.width, bitmap.height, IMAGE_MAX_SIDE);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // transparence → fond blanc (le JPEG n'en a pas)
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return encode(canvas, name);
}

/**
 * PDF.js 6 se sert de `Map.prototype.getOrInsertComputed` (JavaScript très récent, absent de beaucoup de
 * navigateurs) : sans lui, le rendu des pages échoue. Équivalent simple, posé seulement s'il manque.
 */
function polyfillUpsert() {
  for (const C of [Map, WeakMap] as unknown as { prototype: Record<string, unknown> }[]) {
    const p = C.prototype as { has(k: unknown): boolean; get(k: unknown): unknown; set(k: unknown, v: unknown): unknown } & Record<string, unknown>;
    if (typeof p.getOrInsertComputed !== "function")
      p.getOrInsertComputed = function (this: typeof p, k: unknown, f: (k: unknown) => unknown) {
        if (!this.has(k)) this.set(k, f(k));
        return this.get(k);
      };
    if (typeof p.getOrInsert !== "function")
      p.getOrInsert = function (this: typeof p, k: unknown, v: unknown) {
        if (!this.has(k)) this.set(k, v);
        return this.get(k);
      };
  }
}

async function pdfjs() {
  polyfillUpsert();
  const lib = await import("pdfjs-dist");
  lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"; // copié dans public/ au build (prebuild)
  return lib;
}

async function readPdf(file: File, lang: Lang): Promise<Extracted> {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  let size = 0;
  for (let i = 1; i <= doc.numPages && size < MAX_TEXT; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : "")).join("").replace(/[ \t]+\n/g, "\n").trim();
    pages.push(`--- page ${i} ---\n${text}`);
    size += text.length;
  }
  const realText = pages.join("").replace(/--- page \d+ ---/g, "").trim();
  if (realText.length >= PDF_MIN_TEXT) {
    await task.destroy();
    return { texts: [{ name: file.name, content: pages.join("\n\n").slice(0, MAX_TEXT) }], images: [] };
  }
  // Scanné : quelques pages en images, pour un modèle qui voit
  const images: ImagePart[] = [];
  const n = Math.min(doc.numPages, MAX_PDF_PAGES);
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = IMAGE_MAX_SIDE / Math.max(base.width, base.height);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    await page.render({ canvas, viewport: vp }).promise;
    images.push(await encode(canvas, `${file.name} — page ${i}`));
  }
  const total = doc.numPages;
  await task.destroy();
  return { texts: [], images, note: translate(lang, "file.pdfScanned", { name: file.name, n, total }) };
}

const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

async function readDocx(file: File): Promise<TextPart> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const doc = await zip.file("word/document.xml")?.async("string");
  if (!doc) throw new Error("docx");
  const lines: string[] = [];
  for (const p of Array.from(xml(doc).getElementsByTagNameNS(W, "p"))) {
    const text = Array.from(p.getElementsByTagNameNS(W, "t")).map((t) => t.textContent ?? "").join("");
    let up = p.parentElement;
    while (up && up.localName !== "tc") up = up.parentElement;
    lines.push(up ? `| ${text}` : text);
  }
  return { name: file.name, content: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT) };
}

const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

async function readXlsx(file: File): Promise<TextPart> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const shared = await zip.file("xl/sharedStrings.xml")?.async("string");
  const strings = shared ? Array.from(xml(shared).getElementsByTagName("si")).map((si) => Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("")) : [];
  const wb = await zip.file("xl/workbook.xml")?.async("string");
  const names = wb ? Array.from(xml(wb).getElementsByTagName("sheet")).map((s) => s.getAttribute("name") ?? "") : [];
  const sheets = Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const parts: string[] = [];
  for (const [i, path] of sheets.entries()) {
    const sx = xml(await zip.file(path)!.async("string"));
    const rows: string[][] = [];
    for (const row of Array.from(sx.getElementsByTagName("row"))) {
      const cells: string[] = [];
      for (const c of Array.from(row.getElementsByTagName("c"))) {
        const t = c.getAttribute("t");
        const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
        const value = t === "s" ? (strings[Number(v)] ?? "") : t === "inlineStr" ? Array.from(c.getElementsByTagName("t")).map((x) => x.textContent ?? "").join("") : v;
        cells[colIndex(c.getAttribute("r") ?? "A")] = value;
      }
      rows.push(Array.from(cells, (x) => x ?? ""));
    }
    parts.push(`## ${names[i] || `Feuille ${i + 1}`}\n${tableToText(rows)}`);
  }
  return { name: file.name, content: parts.join("\n\n").slice(0, MAX_TEXT) };
}

/** Un fichier déposé, collé ou choisi → ce qui part avec le message. Erreur lisible sinon. */
export async function extractFile(file: File, lang: Lang, index = 0): Promise<Extracted> {
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v);
  const kind = fileKind(file.name, file.type);
  // Une capture collée s'appelle souvent « image.png » : on la numérote
  const name = kind === "image" && (!file.name || file.name === "image.png") ? `capture-${index + 1}.png` : file.name;
  if (kind === "refused") throw new FileError(t("file.refused", { name }));
  if (file.size > MAX_FILE_BYTES) throw new FileError(t("file.tooBig", { name, size: formatBytes(file.size, lang), max: formatBytes(MAX_FILE_BYTES, lang) }));
  try {
    if (kind === "image") {
      const img = await readImage(file, name);
      if (img.data.length > MAX_IMAGE_B64) throw new FileError(t("file.tooBig", { name, size: formatBytes(img.data.length, lang), max: formatBytes(MAX_IMAGE_B64, lang) }));
      return { texts: [], images: [img] };
    }
    if (kind === "pdf") return await readPdf(file, lang);
    if (kind === "docx") return { texts: [await readDocx(file)], images: [] };
    if (kind === "xlsx") return { texts: [await readXlsx(file)], images: [] };
  } catch (e) {
    if (e instanceof FileError) throw e;
    console.warn("[atelier] lecture de", name, ":", e); // le détail pour le journal, une phrase pour l'écran
    throw new Error(t("file.unreadable", { name }));
  }
  return { texts: [{ name, content: await readTextFile(file, undefined, lang) }], images: [] };
}
