/** Petits utilitaires communs aux routes. */
export const json = (data: unknown, status = 200) => Response.json(data, { status });
export const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function body<T>(req: Request): Promise<Partial<T>> {
  try {
    return (await req.json()) as Partial<T>;
  } catch {
    return {};
  }
}

/** Nom de modèle Ollama acceptable (ex. qwen3.5:9b, hf.co/user/repo:Q4_K_M). */
export const isModelName = (s: unknown): s is string => typeof s === "string" && s.length <= 200 && /^[a-zA-Z0-9][\w.\-/:]*$/.test(s);

export function ndjsonResponse(gen: (send: (obj: unknown) => void) => Promise<void>): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
        } catch {
          /* client parti */
        }
      };
      try {
        await gen(send);
      } catch (err) {
        send({ type: "error", message: (err as Error).message });
      } finally {
        try {
          controller.close();
        } catch {
          /* déjà fermé */
        }
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
