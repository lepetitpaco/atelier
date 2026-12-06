"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, FolderKanban, Trash2, Upload, X } from "lucide-react";
import { api, formatBytes, readTextFile, type Project, type ProjectFile } from "@/lib/client";
import { LinkList } from "./LinkedPaths";

const COLORS = ["amber", "cyan", "magenta", "lime", "violet", "red"];

export function ProjectPanel({
  open,
  projectId,
  creating,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  projectId: string | null;
  creating: boolean;
  onClose: () => void;
  onSaved: (p: Project) => void;
  onDeleted: () => void;
}) {
  const [form, setForm] = useState({ name: "", description: "", instructions: "", color: "amber" });
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    if (!projectId || creating) return;
    api.project(projectId).then((r) => {
      setForm({ name: r.project.name, description: r.project.description, instructions: r.project.instructions, color: r.project.color });
      setFiles(r.files);
    });
  }, [projectId, creating]);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setSaved(false);
    if (creating) {
      setForm({ name: "", description: "", instructions: "", color: COLORS[Math.floor(Math.random() * COLORS.length)] });
      setFiles([]);
    } else load();
  }, [open, creating, load]);

  const save = async () => {
    if (!form.name.trim()) return setErr("Donne un nom au projet");
    setSaving(true);
    try {
      const r = creating ? await api.createProject(form) : await api.updateProject(projectId!, form);
      onSaved(r.project);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const upload = async (list: FileList | File[]) => {
    if (!projectId) return;
    setErr(null);
    for (const f of Array.from(list)) {
      setUploading(f.name);
      try {
        const content = await readTextFile(f, 4_000_000);
        await api.addFile(projectId, f.name, content);
      } catch (e) {
        setErr((e as Error).message);
      }
    }
    setUploading(null);
    load();
  };

  const removeFile = async (id: number) => {
    if (armed !== `f${id}`) return setArmed(`f${id}`);
    await api.deleteFile(projectId!, id);
    setArmed(null);
    load();
  };

  const removeProject = async () => {
    if (armed !== "project") return setArmed("project");
    await api.deleteProject(projectId!);
    setArmed(null);
    onDeleted();
  };

  const total = files.reduce((n, f) => n + f.size, 0);

  return (
    <aside className={`drawer ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="drawer-head">
        <h2>
          <FolderKanban size={16} /> {creating ? "Nouveau projet" : "Projet"}
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>
      </div>
      <div className="drawer-body">
        <p className="muted small">
          Un projet regroupe des conversations qui partagent des instructions, des fichiers de référence et une mémoire propre. L&apos;IA les reçoit à chaque
          message du projet, quel que soit le modèle.
        </p>

        <label className="field">
          <span>Nom</span>
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ex. Toolbox, Homelab, Celestial Paths" autoFocus={creating} />
        </label>
        <label className="field">
          <span>Description</span>
          <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="En une phrase : de quoi parle ce projet ?" />
        </label>
        <div className="field">
          <span>Couleur</span>
          <div className="colors">
            {COLORS.map((c) => (
              <button key={c} type="button" className={`color-swatch c-${c} ${form.color === c ? "active" : ""}`} onClick={() => setForm({ ...form, color: c })} aria-label={c} />
            ))}
          </div>
        </div>
        <label className="field">
          <span>Instructions personnalisées</span>
          <textarea
            className="input"
            rows={8}
            value={form.instructions}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
            placeholder={"ex. Stack : Next.js 16, React 19, Prisma, Postgres.\nRéponds en français, code en TypeScript strict.\nToujours proposer des tests node:test."}
          />
        </label>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saved ? "Enregistré ✓" : creating ? "Créer le projet" : "Enregistrer"}
          </button>
          {err && <span className="small warn">{err}</span>}
        </div>

        {!creating && projectId && (
          <>
            <div className="section-head">
              <span className="bullet" /> Fichiers de référence <span className="muted small">· {files.length} · {formatBytes(total)}</span>
            </div>
            <p className="muted small">
              Texte et code (.md, .txt, .ts, .py, .json…). Sous ~12 000 caractères au total, tout est donné au modèle ; au-delà, seuls les passages
              pertinents pour ton message.
            </p>
            <div
              className="dropzone"
              onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                upload(e.dataTransfer.files);
              }}
            >
              <Upload size={18} />
              {uploading ? `Ajout de ${uploading}…` : "Glisse des fichiers ici ou clique"}
            </div>
            <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && (upload(Array.from(e.target.files)), (e.target.value = ""))} />
            <ul className="file-list">
              {files.map((f) => (
                <li key={f.id}>
                  <FileText size={14} />
                  <span className="grow">{f.name}</span>
                  <span className="muted small">{formatBytes(f.size)}</span>
                  <button type="button" className={`icon-btn ${armed === `f${f.id}` ? "danger" : ""}`} onClick={() => removeFile(f.id)} title="Retirer">
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>

            <div className="section-head">
              <span className="bullet" /> Dossiers et fichiers liés
            </div>
            <p className="muted small">
              Des chemins de ta machine, lus sur place et jamais copiés ni modifiés (lecture seule). Le modèle peut les lister, les lire et y chercher
              dans toutes les conversations du projet ; ce qui change est relu tout seul. Les fichiers sensibles (.env, clés, .ssh…) restent toujours
              inaccessibles.
            </p>
            <LinkList projectId={projectId} />

            <div className="danger-zone">
              <button type="button" className={`btn ${armed === "project" ? "btn-danger" : "btn-ghost"}`} onClick={removeProject}>
                <Trash2 size={14} /> {armed === "project" ? "Confirmer : supprimer le projet" : "Supprimer le projet"}
              </button>
              <span className="muted small">Les conversations sont gardées (hors projet).</span>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
