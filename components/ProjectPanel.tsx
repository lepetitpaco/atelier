"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, FolderKanban, Trash2, Upload, X } from "lucide-react";
import { api, formatBytes, readTextFile, type Project, type ProjectFile } from "@/lib/client";
import { LinkList } from "./LinkedPaths";
import { useT } from "./I18n";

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
  const { t, lang } = useT();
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
    if (!form.name.trim()) return setErr(t("project.nameRequired"));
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
        const content = await readTextFile(f, 4_000_000, lang);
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
          <FolderKanban size={16} /> {creating ? t("common.newProject") : t("project.title")}
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t("common.close")}>
          <X size={18} />
        </button>
      </div>
      <div className="drawer-body">
        <p className="muted small">{t("project.help")}</p>

        <label className="field">
          <span>{t("project.name")}</span>
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("project.namePlaceholder")} autoFocus={creating} />
        </label>
        <label className="field">
          <span>{t("project.description")}</span>
          <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t("project.descriptionPlaceholder")} />
        </label>
        <div className="field">
          <span>{t("project.color")}</span>
          <div className="colors">
            {COLORS.map((c) => (
              <button key={c} type="button" className={`color-swatch c-${c} ${form.color === c ? "active" : ""}`} onClick={() => setForm({ ...form, color: c })} aria-label={c} />
            ))}
          </div>
        </div>
        <label className="field">
          <span>{t("project.instructions")}</span>
          <textarea
            className="input"
            rows={8}
            value={form.instructions}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
            placeholder={t("project.instructionsPlaceholder")}
          />
        </label>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saved ? t("project.saved") : creating ? t("project.create") : t("common.save")}
          </button>
          {err && <span className="small warn">{err}</span>}
        </div>

        {!creating && projectId && (
          <>
            <div className="section-head">
              <span className="bullet" /> {t("project.files")}{" "}
              <span className="muted small">
                · {files.length} · {formatBytes(total, lang)}
              </span>
            </div>
            <p className="muted small">{t("project.filesHelp")}</p>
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
              {uploading ? t("project.adding", { name: uploading }) : t("project.drop")}
            </div>
            <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && (upload(Array.from(e.target.files)), (e.target.value = ""))} />
            <ul className="file-list">
              {files.map((f) => (
                <li key={f.id}>
                  <FileText size={14} />
                  <span className="grow">{f.name}</span>
                  <span className="muted small">{formatBytes(f.size, lang)}</span>
                  <button type="button" className={`icon-btn ${armed === `f${f.id}` ? "danger" : ""}`} onClick={() => removeFile(f.id)} title={t("common.remove")}>
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>

            <div className="section-head">
              <span className="bullet" /> {t("project.links")}
            </div>
            <p className="muted small">{t("project.linksHelp")}</p>
            <LinkList projectId={projectId} />

            <div className="danger-zone">
              <button type="button" className={`btn ${armed === "project" ? "btn-danger" : "btn-ghost"}`} onClick={removeProject}>
                <Trash2 size={14} /> {armed === "project" ? t("project.deleteConfirm") : t("project.delete")}
              </button>
              <span className="muted small">{t("project.deleteNote")}</span>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
