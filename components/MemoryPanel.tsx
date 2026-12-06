"use client";

import { useCallback, useEffect, useState } from "react";
import { Brain, Check, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { api, type Memory } from "@/lib/client";

const SOURCE: Record<string, string> = { manual: "toi", tool: "ia", auto: "auto" };

export function MemoryPanel({ open, projectId, projectName, onClose }: { open: boolean; projectId: string | null; projectName: string | null; onClose: () => void }) {
  const [scope, setScope] = useState<"global" | "project">("global");
  const [items, setItems] = useState<Memory[]>([]);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [armed, setArmed] = useState<number | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => setScope(projectId ? "project" : "global"), [projectId]);
  const effective = scope === "project" && projectId ? "project" : "global";

  const load = useCallback(() => {
    api
      .memories({ q: query.trim() || undefined, project: effective === "project" ? projectId! : "global" })
      .then((r) => setItems(effective === "project" ? r.memories.filter((m) => m.project_id === projectId) : r.memories))
      .catch((e) => setNote((e as Error).message));
  }, [query, effective, projectId]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(load, query ? 250 : 0);
    return () => clearTimeout(t);
  }, [open, load, query]);

  const add = async () => {
    if (!draft.trim()) return;
    const r = await api.addMemory(draft, effective === "project" ? projectId : null);
    setNote(r.duplicate ? "Déjà en mémoire (rafraîchi)." : "");
    setDraft("");
    load();
  };

  const save = async () => {
    if (!editing) return;
    await api.updateMemory(editing.id, editing.text);
    setEditing(null);
    load();
  };

  const remove = async (id: number) => {
    if (armed !== id) {
      setArmed(id);
      setTimeout(() => setArmed((a) => (a === id ? null : a)), 3000);
      return;
    }
    await api.deleteMemory(id);
    setArmed(null);
    load();
  };

  return (
    <aside className={`drawer ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="drawer-head">
        <h2>
          <Brain size={16} /> Mémoire <span className="muted small">· {items.length}</span>
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>
      </div>
      <div className="drawer-body">
        <p className="muted small">
          Faits durables stockés dans la base, retrouvés par le sens à chaque message, quel que soit le modèle. Ajoutés par toi, par l&apos;IA (outil
          <code> remember</code>) ou automatiquement après une réponse.
        </p>

        {projectId && (
          <div className="tabs">
            <button type="button" className={effective === "global" ? "active" : ""} onClick={() => setScope("global")}>
              Globale
            </button>
            <button type="button" className={effective === "project" ? "active" : ""} onClick={() => setScope("project")}>
              Projet · {projectName}
            </button>
          </div>
        )}

        <div className="mem-add">
          <textarea
            className="input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            placeholder={effective === "project" ? "Un fait propre à ce projet…" : "ex. Je code en TypeScript strict et je préfère des réponses courtes."}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) add();
            }}
          />
          <button type="button" className="btn btn-primary" onClick={add} disabled={!draft.trim()}>
            <Plus size={14} /> Ajouter
          </button>
        </div>
        {note && <p className="small warn">{note}</p>}

        <label className="search">
          <Search size={14} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher par le sens…" />
        </label>

        <ul className="mem-list">
          {items.map((m) => (
            <li key={m.id}>
              {editing?.id === m.id ? (
                <>
                  <textarea className="input" value={editing.text} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} rows={3} autoFocus />
                  <div className="mem-actions">
                    <span className="spacer" />
                    <button type="button" className="icon-btn" onClick={() => setEditing(null)} title="Annuler">
                      <X size={14} />
                    </button>
                    <button type="button" className="icon-btn" onClick={save} title="Enregistrer">
                      <Check size={14} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p>{m.content}</p>
                  <div className="mem-actions">
                    <span className={`chip chip-src-${m.source}`}>{SOURCE[m.source] ?? m.source}</span>
                    {typeof m.score === "number" && <span className="muted small">{Math.round(m.score * 100)} %</span>}
                    <span className="muted small">{new Date(m.updated_at).toLocaleDateString("fr-FR")}</span>
                    <span className="spacer" />
                    <button type="button" className="icon-btn" onClick={() => setEditing({ id: m.id, text: m.content })} title="Modifier">
                      <Pencil size={13} />
                    </button>
                    <button type="button" className={`icon-btn ${armed === m.id ? "danger" : ""}`} onClick={() => remove(m.id)} title={armed === m.id ? "Cliquer encore pour oublier" : "Oublier"}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
          {!items.length && <p className="muted small pad">{query ? "Rien trouvé." : "Rien en mémoire pour l'instant."}</p>}
        </ul>
      </div>
    </aside>
  );
}
