/** Outils appelables par le modèle. Chaque outil rend un texte (pour le modèle) + un résumé (pour l'interface). */
import type { ToolSpec } from "./ollama";
import { webSearch, fetchPage } from "./web";
import { searchHistory } from "./history";
import { addMemory, searchMemories } from "./memory";

export type ToolContext = { conversationId: string; projectId: string | null; webEnabled: boolean };
export type ToolResult = { content: string; summary: string; data?: unknown; error?: boolean };

type ToolDef = {
  spec: ToolSpec;
  needsWeb?: boolean;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
};

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

const TOOLS: Record<string, ToolDef> = {
  web_search: {
    needsWeb: true,
    spec: {
      type: "function",
      function: {
        name: "web_search",
        description: "Recherche sur le web. Rend titres, liens et extraits. Pour tout ce qui est récent, changeant ou incertain.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Requête courte et précise (mots-clés)" },
            max_results: { type: "integer", description: "1 à 10, défaut 6" },
          },
          required: ["query"],
        },
      },
    },
    async run(args) {
      const query = str(args.query, 300);
      if (!query) return { content: "Erreur : requête vide.", summary: "requête vide", error: true };
      const { results, engine } = await webSearch(query, num(args.max_results, 6, 1, 10));
      if (!results.length) return { content: `Aucun résultat pour « ${query} ».`, summary: "aucun résultat", data: { query, results, engine } };
      return {
        content: results.map((r, i) => `[${i + 1}] ${r.title}\n${r.url}${r.date ? ` (${r.date})` : ""}\n${r.snippet}`).join("\n\n"),
        summary: `${results.length} résultats`,
        data: { query, results, engine },
      };
    },
  },

  fetch_url: {
    needsWeb: true,
    spec: {
      type: "function",
      function: {
        name: "fetch_url",
        description: "Lit le texte principal d'une page web publique (documentation, article, issue GitHub…).",
        parameters: { type: "object", properties: { url: { type: "string", description: "URL http(s) complète" } }, required: ["url"] },
      },
    },
    async run(args) {
      const page = await fetchPage(str(args.url, 2000));
      return {
        content: `# ${page.title}\n${page.url}\n\n${page.text}${page.truncated ? "\n\n[… page tronquée]" : ""}`,
        summary: page.title,
        data: { url: page.url, title: page.title, chars: page.text.length },
      };
    },
  },

  search_history: {
    spec: {
      type: "function",
      function: {
        name: "search_history",
        description: "Cherche dans les conversations passées de l'utilisateur (mots-clés et sens). Quand il fait référence à un échange précédent.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Sujet ou mots-clés" },
            this_project_only: { type: "boolean", description: "Limiter au projet en cours" },
          },
          required: ["query"],
        },
      },
    },
    async run(args, ctx) {
      const query = str(args.query, 300);
      const hits = await searchHistory(query, {
        limit: 8,
        excludeConversationId: ctx.conversationId,
        projectId: args.this_project_only === true ? ctx.projectId : undefined,
      });
      if (!hits.length) return { content: `Rien dans l'historique pour « ${query} ».`, summary: "rien trouvé", data: { query, hits } };
      return {
        content: hits
          .map((h) => `- [${h.created_at.slice(0, 10)}] « ${h.conversation_title} » (${h.role === "user" ? "utilisateur" : "assistant"}) : ${h.content}`)
          .join("\n"),
        summary: `${hits.length} passages`,
        data: { query, hits },
      };
    },
  },

  remember: {
    spec: {
      type: "function",
      function: {
        name: "remember",
        description: "Enregistre un fait durable en mémoire long terme (préférence, stack, projet, décision). Phrase autonome et précise.",
        parameters: {
          type: "object",
          properties: {
            fact: { type: "string", description: "Le fait, compréhensible seul" },
            scope: { type: "string", enum: ["global", "project"], description: "global = sur l'utilisateur ; project = propre au projet en cours" },
          },
          required: ["fact"],
        },
      },
    },
    async run(args, ctx) {
      const fact = str(args.fact, 1000);
      if (!fact) return { content: "Erreur : fait vide.", summary: "vide", error: true };
      const projectId = args.scope === "project" ? ctx.projectId : null;
      const { memory, duplicate } = await addMemory(fact, "tool", { projectId, conversationId: ctx.conversationId });
      return { content: duplicate ? "Déjà en mémoire." : "Enregistré.", summary: duplicate ? "déjà connu" : memory.content, data: { memory, duplicate } };
    },
  },

  recall: {
    spec: {
      type: "function",
      function: {
        name: "recall",
        description: "Cherche dans la mémoire long terme si ce qui t'a été fourni ne suffit pas.",
        parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      },
    },
    async run(args, ctx) {
      const found = await searchMemories(str(args.query, 300), { projectId: ctx.projectId, limit: 10, min: 0.3 });
      return {
        content: found.length ? found.map((m) => `- ${m.content}`).join("\n") : "Rien en mémoire sur ce sujet.",
        summary: `${found.length} souvenirs`,
        data: { memories: found },
      };
    },
  },
};

export function toolSpecs(webEnabled: boolean): ToolSpec[] {
  return Object.values(TOOLS)
    .filter((t) => webEnabled || !t.needsWeb)
    .map((t) => t.spec);
}

/** Arguments en objet ou en chaîne JSON selon le modèle. Pure, testée. */
export function parseToolArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw);
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }
  return {};
}

export async function runTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
  const def = TOOLS[name];
  if (!def) return { content: `Outil inconnu : ${name}`, summary: "outil inconnu", error: true };
  if (def.needsWeb && !ctx.webEnabled) return { content: "Le web est désactivé pour ce message.", summary: "web coupé", error: true };
  try {
    return await def.run(parseToolArgs(rawArgs), ctx);
  } catch (err) {
    const msg = (err as Error).message || "erreur";
    return { content: `Erreur de l'outil ${name} : ${msg}`, summary: msg, error: true };
  }
}
