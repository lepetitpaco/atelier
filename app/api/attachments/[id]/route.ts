import { getAttachment } from "@/lib/attachments";
import { fail } from "../../_lib";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/attachments/:id → the image attached to a message (#28). */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const file = /^\d+$/.test(id) ? getAttachment(Number(id)) : undefined;
  if (!file) return fail("Introuvable", 404);
  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": file.mime,
      "cache-control": "private, max-age=31536000, immutable",
      "content-disposition": `inline; filename="${encodeURIComponent(file.name)}"`,
      "x-content-type-options": "nosniff",
    },
  });
}
