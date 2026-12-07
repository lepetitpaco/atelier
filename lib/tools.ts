/** Tools the model can call. Each tool returns a text (for the model) + a summary (for the interface). */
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
  /** Only if a file or folder is linked (lib/links.ts). */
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
        description: "Searches the web. Returns titles, links and snippets. For anything recent, changing or uncertain.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Short, precise query (keywords)" },
            max_results: { type: "integer", description: "1 to 10, default 6" },
          },
          required: ["query"],
        },
      },
    },
    async run(args) {
      const query = str(args.query, 300);
      if (!query) return { content: "Error: empty query.", summary: "requête vide", error: true };
      const { results, engine } = await webSearch(query, num(args.max_results, 6, 1, 10));
      if (!results.length) return { content: `No results for "${query}".`, summary: "aucun résultat", data: { query, results, engine } };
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
        description: "Reads the main text of a public web page (documentation, article, GitHub issue…).",
        parameters: { type: "object", properties: { url: { type: "string", description: "Full http(s) URL" } }, required: ["url"] },
      },
    },
    async run(args) {
      const page = await fetchPage(str(args.url, 2000));
      return {
        content: `# ${page.title}\n${page.url}\n\n${page.text}${page.truncated ? "\n\n[… page truncated]" : ""}`,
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
          "Searches the user's past conversations (keywords and meaning). With this_conversation: true, searches for an earlier passage of the current conversation (useful when it is no longer sent to you).",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Topic or keywords" },
            this_project_only: { type: "boolean", description: "Limit to the current project" },
            this_conversation: { type: "boolean", description: "Search the current conversation instead of the other ones" },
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
        // Passages from this conversation: a longer excerpt than for the other conversations
        const full = (id: number) => (db().prepare(`SELECT content FROM messages WHERE id = ?`).get(id) as { content: string } | undefined)?.content ?? "";
        return {
          content: hits.map((h) => `- [message ${h.message_id}, ${h.role === "user" ? "user" : "assistant"}] ${full(h.message_id).slice(0, 1500)}`).join("\n\n"),
          summary: `${hits.length} passages de cette conversation`,
          data: { query, hits },
        };
      }
      if (!hits.length) return { content: `Nothing in the history for "${query}".`, summary: "rien trouvé", data: { query, hits } };
      return {
        content: hits
          .map((h) => `- [${h.created_at.slice(0, 10)}] "${h.conversation_title}" (${h.role === "user" ? "user" : "assistant"}): ${h.content}`)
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
        description: "Saves a lasting fact to long-term memory (preference, stack, project, decision). A precise, self-contained sentence, written in the user's language.",
        parameters: {
          type: "object",
          properties: {
            fact: { type: "string", description: "The fact, understandable on its own" },
            scope: { type: "string", enum: ["global", "project"], description: "global = about the user; project = specific to the current project" },
          },
          required: ["fact"],
        },
      },
    },
    async run(args, ctx) {
      const fact = str(args.fact, 1000);
      if (!fact) return { content: "Error: empty fact.", summary: "vide", error: true };
      const projectId = args.scope === "project" ? ctx.projectId : null;
      const { memory, duplicate } = await addMemory(fact, "tool", { projectId, conversationId: ctx.conversationId });
      return { content: duplicate ? "Already in memory." : "Saved.", summary: duplicate ? "déjà connu" : memory.content, data: { memory, duplicate } };
    },
  },

  recall: {
    spec: {
      type: "function",
      function: {
        name: "recall",
        description: "Searches long-term memory when what you were given is not enough.",
        parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      },
    },
    async run(args, ctx) {
      const found = await searchMemories(str(args.query, 300), { projectId: ctx.projectId, limit: 10, min: 0.3 });
      return {
        content: found.length ? found.map((m) => `- ${m.content}`).join("\n") : "Nothing in memory on this topic.",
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
        description: "Lists the contents of a folder linked by the user (tree). Without a path: the list of what is linked.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Full path (e.g. D:\\projects\\myapp\\src) or relative to the linked folder" },
            depth: { type: "integer", description: "Depth, 1 to 4, default 2" },
          },
        },
      },
    },
    async run(args, ctx) {
      const links = ctx.links ?? [];
      const requested = str(args.path, 1000);
      if (!requested) {
        return {
          content: links.map((l) => `- ${l.display} (${l.kind === "dir" ? "folder" : "file"})`).join("\n"),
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
        description: "Reads a text or code file linked by the user, with line numbers. At most 400 lines per call: use start_line/end_line for the rest.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Full path or relative to the linked folder" },
            start_line: { type: "integer", description: "First line (default 1)" },
            end_line: { type: "integer", description: "Last line" },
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
      const more = out.cut ? `\n[… lines ${out.to + 1} to ${out.total} not shown: read again with start_line=${out.to + 1}]` : "";
      return {
        content: `${shown} (lines ${out.from}-${out.to} of ${out.total})\n${out.text}${more}`,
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
        description: "Searches the linked files (by meaning and by word, paths and content). To find where something is before reading it.",
        parameters: { type: "object", properties: { query: { type: "string", description: "Word, identifier or description" } }, required: ["query"] },
      },
    },
    async run(args, ctx) {
      const query = str(args.query, 300);
      if (!query) return { content: "Error: empty query.", summary: "requête vide", error: true };
      const hits = await searchLinked(query, ctx.links ?? [], 8);
      if (!hits.length) return { content: `Nothing found for "${query}" (indexing may still be in progress).`, summary: "rien trouvé", data: { query } };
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

/** Arguments as an object or a JSON string depending on the model. Pure, tested. */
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
  if (!def) return { content: `Unknown tool: ${name}`, summary: "outil inconnu", error: true };
  if (def.needsWeb && !ctx.webEnabled) return { content: "The web is turned off for this message.", summary: "web coupé", error: true };
  if (def.needsLinks && !ctx.links?.length) return { content: "No file or folder is linked to this conversation.", summary: "rien de lié", error: true };
  try {
    return await def.run(parseToolArgs(rawArgs), ctx);
  } catch (err) {
    const msg = (err as Error).message || "erreur";
    return { content: `Error in tool ${name}: ${msg}`, summary: msg, error: true };
  }
}
