/** Message attachments (#28): images in the database, served to the model and the UI. */
import { db } from "./db";
import { MAX_IMAGE_B64, MAX_IMAGES } from "./filetypes";

export type ImageInput = { name: string; mime: string; data: string };
export type AttachmentInfo = { id: number; name: string; mime: string };

const MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** Keeps only valid images, in a reasonable number (the browser has already downscaled them). */
export function cleanImages(images: unknown): ImageInput[] {
  if (!Array.isArray(images)) return [];
  return images
    .filter((i): i is ImageInput => !!i && typeof i.name === "string" && typeof i.mime === "string" && typeof i.data === "string")
    .filter((i) => MIMES.has(i.mime) && i.data.length > 0 && i.data.length <= MAX_IMAGE_B64 && /^[A-Za-z0-9+/=]+$/.test(i.data))
    .slice(0, MAX_IMAGES)
    .map((i) => ({ name: i.name.slice(0, 200) || "image", mime: i.mime, data: i.data }));
}

export function insertAttachments(conversationId: string, messageId: number, images: ImageInput[]) {
  const stmt = db().prepare(`INSERT INTO attachments (message_id, conversation_id, name, mime, data) VALUES (?, ?, ?, ?, ?)`);
  db().transaction(() => {
    for (const i of images) stmt.run(messageId, conversationId, i.name, i.mime, Buffer.from(i.data, "base64"));
  })();
}

/** For display: attachments per message, without the data. */
export function attachmentsByMessage(conversationId: string): Record<number, AttachmentInfo[]> {
  const rows = db()
    .prepare(`SELECT id, message_id, name, mime FROM attachments WHERE conversation_id = ? ORDER BY id`)
    .all(conversationId) as (AttachmentInfo & { message_id: number })[];
  const out: Record<number, AttachmentInfo[]> = {};
  for (const r of rows) (out[r.message_id] ??= []).push({ id: r.id, name: r.name, mime: r.mime });
  return out;
}

/** For the model: names of all images, and data of the `max` most recent ones (the context is finite). */
export function imagesForModel(conversationId: string, max = MAX_IMAGES): Record<number, { name: string; data?: string }[]> {
  const rows = db()
    .prepare(`SELECT id, message_id, name, data FROM attachments WHERE conversation_id = ? ORDER BY id DESC`)
    .all(conversationId) as { id: number; message_id: number; name: string; data: Buffer }[];
  const out: Record<number, { name: string; data?: string }[]> = {};
  rows.forEach((r, i) => (out[r.message_id] ??= []).unshift({ name: r.name, data: i < max ? r.data.toString("base64") : undefined }));
  return out;
}

export function hasImages(conversationId: string, messageId: number): boolean {
  return !!db().prepare(`SELECT 1 FROM attachments WHERE conversation_id = ? AND message_id = ? LIMIT 1`).get(conversationId, messageId);
}

export function getAttachment(id: number): { name: string; mime: string; data: Buffer } | undefined {
  return db().prepare(`SELECT name, mime, data FROM attachments WHERE id = ?`).get(id) as { name: string; mime: string; data: Buffer } | undefined;
}
