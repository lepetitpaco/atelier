"use client";

import { useState } from "react";
import { Brain, ChevronRight, FileSearch, FileText, FolderTree, Globe, History, Link2, Loader2, Search, TriangleAlert } from "lucide-react";
import type { UiToolEvent } from "@/lib/types";
import type { Key } from "@/lib/i18n";
import { useT } from "./I18n";

const META: Record<string, { label: Key; icon: typeof Globe }> = {
  web_search: { label: "tool.web_search", icon: Search },
  fetch_url: { label: "tool.fetch_url", icon: Link2 },
  search_history: { label: "tool.search_history", icon: History },
  remember: { label: "tool.remember", icon: Brain },
  recall: { label: "tool.recall", icon: Brain },
  list_files: { label: "tool.list_files", icon: FolderTree },
  read_file: { label: "tool.read_file", icon: FileText },
  search_files: { label: "tool.search_files", icon: FileSearch },
};

type SearchData = { results?: Array<{ title: string; url: string; snippet: string }> };
type HistoryData = { hits?: Array<{ conversation_id: string; conversation_title: string; content: string }> };

export function ToolChip({ tool, onOpenConversation }: { tool: UiToolEvent; onOpenConversation?: (id: string) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const known = META[tool.name];
  const meta = { label: known ? t(known.label) : tool.name, icon: known?.icon ?? Globe };
  const Icon = tool.pending ? Loader2 : tool.error ? TriangleAlert : meta.icon;
  const arg = (tool.args.query ?? tool.args.url ?? tool.args.fact ?? "") as string;
  const results = (tool.data as SearchData | undefined)?.results;
  const hits = (tool.data as HistoryData | undefined)?.hits;
  const expandable = !!(results?.length || hits?.length);

  return (
    <div className={`tool ${tool.error ? "tool-error" : ""} ${tool.pending ? "tool-pending" : ""}`}>
      <button type="button" className="tool-head" onClick={() => expandable && setOpen((o) => !o)} aria-expanded={open}>
        <Icon size={14} className={tool.pending ? "spin" : ""} />
        <span className="tool-label">{meta.label}</span>
        {arg && <span className="tool-arg">{arg}</span>}
        {tool.summary && !tool.pending && <span className="tool-summary">· {tool.summary}</span>}
        {expandable && <ChevronRight size={14} className={`caret ${open ? "open" : ""}`} />}
      </button>
      {open && results && (
        <ul className="tool-list">
          {results.map((r) => (
            <li key={r.url}>
              <a href={r.url} target="_blank" rel="noreferrer noopener">
                {r.title}
              </a>
              <span className="tool-host">{safeHost(r.url)}</span>
              {r.snippet && <p>{r.snippet}</p>}
            </li>
          ))}
        </ul>
      )}
      {open && hits && (
        <ul className="tool-list">
          {hits.map((h, i) => (
            <li key={i}>
              <button type="button" className="linklike" onClick={() => onOpenConversation?.(h.conversation_id)}>
                {h.conversation_title}
              </button>
              <p>{h.content}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function safeHost(u: string) {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
