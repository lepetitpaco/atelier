"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, FolderKanban, MessagesSquare, Pencil, Pin, PinOff, Plus, Search, Settings2, Trash2, X } from "lucide-react";
import { api, dateBucket, type Conversation, type HistoryHit, type Project } from "@/lib/client";

export function Sidebar({
  conversations,
  projects,
  activeId,
  projectId,
  open,
  onClose,
  onNew,
  onOpen,
  onChanged,
  onProject,
  onNewProject,
  onProjectSettings,
}: {
  conversations: Conversation[];
  projects: Project[];
  activeId: string | null;
  projectId: string | null;
  open: boolean;
  onClose: () => void;
  onNew: () => void;
  onOpen: (id: string, messageId?: number) => void;
  onChanged: () => void;
  onProject: (id: string | null) => void;
  onNewProject: () => void;
  onProjectSettings: () => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<HistoryHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  const project = projects.find((p) => p.id === projectId) ?? null;
  const colorOf = (id: string | null) => projects.find((p) => p.id === id)?.color;

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setHits(null);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      api
        .search(term)
        .then((r) => setHits(r.hits))
        .catch(() => setHits([]))
        .finally(() => setSearching(false));
    }, 220);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!picker) return;
    const close = (e: MouseEvent) => !pickerRef.current?.contains(e.target as Node) && setPicker(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [picker]);

  const visible = useMemo(() => (projectId ? conversations.filter((c) => c.project_id === projectId) : conversations), [conversations, projectId]);

  const titleMatches = useMemo(() => {
    const t = query.trim().toLowerCase();
    return t.length < 2 ? [] : conversations.filter((c) => c.title.toLowerCase().includes(t)).slice(0, 6);
  }, [query, conversations]);

  const groups = useMemo(() => {
    const out: Array<{ label: string; items: Conversation[] }> = [];
    for (const c of visible) {
      const label = c.pinned ? "Épinglées" : dateBucket(c.updated_at);
      let g = out.find((x) => x.label === label);
      if (!g) out.push((g = { label, items: [] }));
      g.items.push(c);
    }
    return out;
  }, [visible]);

  const rename = async () => {
    if (!renaming) return;
    if (renaming.title.trim()) {
      await api.patchConversation(renaming.id, { title: renaming.title });
      onChanged();
    }
    setRenaming(null);
  };

  const remove = async (id: string) => {
    if (armed !== id) {
      setArmed(id);
      setTimeout(() => setArmed((a) => (a === id ? null : a)), 3000);
      return;
    }
    await api.deleteConversation(id);
    setArmed(null);
    if (id === activeId) onNew();
    onChanged();
  };

  return (
    <aside className={`sidebar ${open ? "open" : ""}`}>
      <div className="sidebar-head">
        <div className="brand">
          <span className="brand-mark">A</span>
          <span className="brand-name">
            atelier<span className="cursor">_</span>
          </span>
        </div>
        <button type="button" className="icon-btn mobile-only" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>
      </div>

      <div className="project-picker" ref={pickerRef}>
        <button type="button" className="project-btn" onClick={() => setPicker((p) => !p)} aria-expanded={picker}>
          {project ? <span className={`dot-color c-${project.color}`} /> : <MessagesSquare size={15} />}
          <span className="project-btn-name">{project ? project.name : "Toutes les conversations"}</span>
          <ChevronDown size={14} />
        </button>
        {project && (
          <button type="button" className="icon-btn" title="Réglages du projet (instructions, fichiers)" onClick={onProjectSettings}>
            <Settings2 size={15} />
          </button>
        )}
        {picker && (
          <div className="project-menu">
            <button type="button" className={!projectId ? "active" : ""} onClick={() => (onProject(null), setPicker(false))}>
              <MessagesSquare size={14} /> Toutes les conversations
            </button>
            {projects.length > 0 && <div className="menu-sep">/// projets</div>}
            {projects.map((p) => (
              <button key={p.id} type="button" className={p.id === projectId ? "active" : ""} onClick={() => (onProject(p.id), setPicker(false))}>
                <span className={`dot-color c-${p.color}`} />
                <span className="grow">{p.name}</span>
                <small className="muted">{p.conversation_count ?? 0}</small>
              </button>
            ))}
            <button type="button" className="menu-new" onClick={() => (onNewProject(), setPicker(false))}>
              <FolderKanban size={14} /> Nouveau projet
            </button>
          </div>
        )}
      </div>

      <button type="button" className="btn btn-primary new-btn" onClick={onNew}>
        <Plus size={16} /> Nouvelle conversation
      </button>

      <label className="search">
        <Search size={14} />
        <input
          id="history-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher partout…"
          onKeyDown={(e) => e.key === "Escape" && setQuery("")}
        />
        {query ? (
          <button type="button" className="icon-btn" onClick={() => setQuery("")} aria-label="Effacer">
            <X size={14} />
          </button>
        ) : (
          <kbd>Ctrl K</kbd>
        )}
      </label>

      <nav className="conv-list">
        {hits !== null ? (
          <>
            {titleMatches.length > 0 && <div className="group-label">/// titres</div>}
            {titleMatches.map((c) => (
              <button key={c.id} type="button" className={`conv-row ${c.id === activeId ? "active" : ""}`} onClick={() => onOpen(c.id)}>
                <span className="conv-title">{c.title}</span>
              </button>
            ))}
            <div className="group-label">/// passages {searching ? "…" : `· ${hits.length}`}</div>
            {!searching && hits.length === 0 && <p className="muted small pad">Rien trouvé.</p>}
            {hits.map((h) => (
              <button key={h.message_id} type="button" className="hit" onClick={() => onOpen(h.conversation_id, h.message_id)}>
                <span className="hit-title">
                  {h.project_id && <span className={`dot-color c-${colorOf(h.project_id) ?? "amber"}`} />}
                  {h.conversation_title}
                </span>
                <span className="hit-snippet">
                  <b>{h.role === "user" ? "toi" : "ia"} ›</b> {h.content}
                </span>
                <span className="hit-date">{new Date(h.created_at).toLocaleDateString("fr-FR")}</span>
              </button>
            ))}
          </>
        ) : (
          groups.map((g) => (
            <div key={g.label} className="conv-group">
              <div className="group-label">/// {g.label}</div>
              {g.items.map((c) =>
                renaming?.id === c.id ? (
                  <div key={c.id} className="conv-row renaming">
                    <input
                      autoFocus
                      value={renaming.title}
                      onChange={(e) => setRenaming({ id: c.id, title: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") rename();
                        if (e.key === "Escape") setRenaming(null);
                      }}
                      onBlur={rename}
                    />
                    <Check size={14} />
                  </div>
                ) : (
                  <div key={c.id} className={`conv-row ${c.id === activeId ? "active" : ""}`}>
                    <button type="button" className="conv-open" onClick={() => onOpen(c.id)} title={c.title}>
                      {!projectId && c.project_id && <span className={`dot-color c-${colorOf(c.project_id) ?? "amber"}`} />}
                      <span className="conv-title">{c.title}</span>
                      {c.running && <span className="pulse-dot" title="Réponse en cours" aria-label="Réponse en cours" />}
                    </button>
                    <span className="conv-actions">
                      <button type="button" className="icon-btn" title="Renommer" onClick={() => setRenaming({ id: c.id, title: c.title })}>
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={c.pinned ? "Désépingler" : "Épingler"}
                        onClick={async () => {
                          await api.patchConversation(c.id, { pinned: !c.pinned });
                          onChanged();
                        }}
                      >
                        {c.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                      </button>
                      <button
                        type="button"
                        className={`icon-btn ${armed === c.id ? "danger" : ""}`}
                        title={armed === c.id ? "Cliquer encore pour supprimer" : "Supprimer"}
                        onClick={() => remove(c.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </span>
                  </div>
                ),
              )}
            </div>
          ))
        )}
        {hits === null && visible.length === 0 && (
          <p className="muted small pad">{project ? "Aucune conversation dans ce projet." : "Aucune conversation pour l'instant."}</p>
        )}
      </nav>
    </aside>
  );
}
