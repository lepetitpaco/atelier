/** Outils appelables par le modèle. Chaque outil rend un texte (pour le modèle) + un résumé (pour l'interface). */
import type { ToolSpec } from "./ollama";
import { webSearch, fetchPage } from "./web";
import { searchHistory } from "./history";
import { addMemory, searchMemories } from "./memory";
import { db } from "./db";
import { toHostPath } from "./links";
import { listTree, readLines, resolveAllowed, searchLinked, type Link } from "./linkstore";
import path from "node:path/posix";

export type ToolContext = { conversationId: string; projectId: string | null; webEnabled: boolean; links?: Link[] };
export type ToolResult = { content: string; summary: string; data?: unknown; error?: boolean };

type ToolDef = {
  spec: ToolSpec;
  needsWeb?: boolean;
  /** Seulement si un fichier ou dossier est lié (lib/links.ts). */
  needsLinks?: boolean;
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
        description:
          "Cherche dans les conversations passées de l'utilisateur (mots-clés et sens). Avec this_conversation: true, cherche un passage ancien de la conversation en cours (utile quand il ne t'est plus envoyé).",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Sujet ou mots-clés" },
            this_project_only: { type: "boolean", description: "Limiter au projet en cours" },
            this_conversation: { type: "boolean", description: "Chercher dans la conversation en cours plutôt que dans les autres" },
          },
          required: ["query"],
        },
      },
    },
    async run(args, ctx) {
      const query = str(args.query, 300);
      const own = args.this_conversation === true;
      const hits = await searchHistory(query, {
        limit: 8,
        ...(own ? { onlyConversationId: ctx.conversationId } : { excludeConversationId: ctx.conversationId }),
        projectId: !own && args.this_project_only === true ? ctx.projectId : undefined,
      });
      if (own && hits.length) {
        // Passages de cette conversation : un extrait plus long que dans les autres conversations
        const full = (id: number) => (db().prepare(`SELECT content FROM messages WHERE id = ?`).get(id) as { content: string } | undefined)?.content ?? "";
        return {
          content: hits.map((h) => `- [message ${h.message_id}, ${h.role === "user" ? "utilisateur" : "assistant"}] ${full(h.message_id).slice(0, 1500)}`).join("\n\n"),
          summary: `${hits.length} passages de cette conversation`,
          data: { query, hits },
        };
      }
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

  list_files: {
    needsLinks: true,
    spec: {
      type: "function",
      function: {
        name: "list_files",
        description: "Liste le contenu d'un dossier lié par l'utilisateur (arborescence). Sans chemin : la liste de ce qui est lié.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Chemin complet (ex. F:\\dev\\projet\\src) ou relatif au dossier lié" },
            depth: { type: "integer", description: "Profondeur, 1 à 4, défaut 2" },
          },
        },
      },
    },
    async run(args, ctx) {
      const links = ctx.links ?? [];
      const requested = str(args.path, 1000);
      if (!requested) {
        return {
          content: links.map((l) => `- ${l.display} (${l.kind === "dir" ? "dossier" : "fichier"})`).join("\n"),
          summary: `${links.length} lien(s)`,
        };
      }
      const r = await resolveAllowed(requested, links);
      if ("error" in r) return { content: r.error, summary: r.error, error: true };
      const tree = await listTree(r.path, num(args.depth, 2, 1, 4));
      return { content: `${toHostPath(r.path)}\n${tree}`, summary: toHostPath(r.path), data: { path: toHostPath(r.path) } };
    },
  },

  read_file: {
    needsLinks: true,
    spec: {
      type: "function",
      function: {
        name: "read_file",
        description: "Lit un fichier texte ou code lié par l'utilisateur, avec numéros de ligne. 400 lignes max par appel : utilise start_line/end_line pour la suite.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Chemin complet ou relatif au dossier lié" },
            start_line: { type: "integer", description: "Première ligne (1 par défaut)" },
            end_line: { type: "integer", description: "Dernière ligne" },
          },
          required: ["path"],
        },
      },
    },
    async run(args, ctx) {
      const r = await resolveAllowed(str(args.path, 1000), ctx.links ?? []);
      if ("error" in r) return { content: r.error, summary: r.error, error: true };
      const start = args.start_line === undefined ? undefined : num(args.start_line, 1, 1, 10_000_000);
      const end = args.end_line === undefined ? undefined : num(args.end_line, 1, 1, 10_000_000);
      const out = await readLines(r.path, start, end);
      const shown = toHostPath(r.path);
      const more = out.cut ? `\n[… lignes ${out.to + 1} à ${out.total} non montrées : relis avec start_line=${out.to + 1}]` : "";
      return {
        content: `${shown} (lignes ${out.from}-${out.to} sur ${out.total})\n${out.text}${more}`,
        summary: `${path.basename(r.path)} · ${out.from}-${out.to}/${out.total}`,
        data: { path: shown, from: out.from, to: out.to, total: out.total },
      };
    },
  },

  search_files: {
    needsLinks: true,
    spec: {
      type: "function",
      function: {
        name: "search_files",
        description: "Cherche dans les fichiers liés (par le sens et par mot, chemins et contenu). Pour trouver où se trouve quelque chose avant de le lire.",
        parameters: { type: "object", properties: { query: { type: "string", description: "Mot, identifiant ou description" } }, required: ["query"] },
      },
    },
    async run(args, ctx) {
      const query = str(args.query, 300);
      if (!query) return { content: "Erreur : requête vide.", summary: "requête vide", error: true };
      const hits = await searchLinked(query, ctx.links ?? [], 8);
      if (!hits.length) return { content: `Rien trouvé pour « ${query} » (l'indexation est peut-être en cours).`, summary: "rien trouvé", data: { query } };
      return {
        content: hits
          .map((h) => `### ${toHostPath(path.join(h.link.kind === "dir" ? h.link.path : path.dirname(h.link.path), h.rel))}\n${h.content.slice(0, 1200)}`)
          .join("\n\n"),
        summary: `${hits.length} passages`,
        data: { query, files: [...new Set(hits.map((h) => h.rel))] },
      };
    },
  },
};

export function toolSpecs(webEnabled: boolean, hasLinks = false): ToolSpec[] {
  return Object.values(TOOLS)
    .filter((t) => (webEnabled || !t.needsWeb) && (hasLinks || !t.needsLinks))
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
  if (def.needsLinks && !ctx.links?.length) return { content: "Aucun fichier ni dossier n'est lié à cette conversation.", summary: "rien de lié", error: true };
  try {
    return await def.run(parseToolArgs(rawArgs), ctx);
  } catch (err) {
    const msg = (err as Error).message || "erreur";
    return { content: `Erreur de l'outil ${name} : ${msg}`, summary: msg, error: true };
  }
}
