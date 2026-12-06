"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ArrowUp, ChevronDown, FileText, Globe, Link2, Paperclip, Square, X } from "lucide-react";
import type { Mode } from "@/lib/catalog";
import { langFromName, readTextFile, type CatalogEntry, type InstalledModel } from "@/lib/client";
import { MODE_ICONS } from "./icons";
import { LinkChips, LinkInput, useLinks, type PendingLink } from "./LinkedPaths";
import { api } from "@/lib/client";

export type ComposerHandle = { fill: (text: string) => void; focus: () => void };
type Attachment = { name: string; content: string };

export const Composer = forwardRef<
  ComposerHandle,
  {
    streaming: boolean;
    /** Conversation affichée (null = nouvelle) : les chemins liés s'y rattachent. */
    conversationId: string | null;
    modes: Mode[];
    modeId: string;
    installed: InstalledModel[];
    catalog: CatalogEntry[];
    web: boolean;
    status: string | null;
    onMode: (id: string) => void;
    onWeb: (v: boolean) => void;
    onSend: (text: string, links: string[]) => void;
    onStop: () => void;
    onOpenModels: () => void;
  }
>(function Composer({ streaming, conversationId, modes, modeId, installed, catalog, web, status, onMode, onWeb, onSend, onStop, onOpenModels }, ref) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [menu, setMenu] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLink[]>([]);
  const [linking, setLinking] = useState(false);
  const { links, reload: reloadLinks } = useLinks({ conversationId });
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    fill: (t) => {
      setText(t);
      requestAnimationFrame(() => area.current?.focus());
    },
    focus: () => area.current?.focus(),
  }));

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [text]);

  // Les liens envoyés avec le premier message sont créés côté serveur : relire à la fin de la réponse
  useEffect(() => {
    if (!streaming) reloadLinks();
  }, [streaming, reloadLinks]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  const mode = modes.find((m) => m.id === modeId) ?? modes[0];
  const isInstalled = (model: string) => installed.some((i) => i.name === model || i.name === `${model}:latest`);
  const fitOf = (model: string) => catalog.find((c) => c.id === model)?.fit;

  const addFiles = async (list: FileList | File[]) => {
    setErr(null);
    for (const f of Array.from(list)) {
      try {
        const content = await readTextFile(f);
        setFiles((prev) => [...prev.filter((p) => p.name !== f.name), { name: f.name, content }]);
      } catch (e) {
        setErr((e as Error).message);
      }
    }
  };

  const submit = () => {
    if (streaming || (!text.trim() && !files.length)) return;
    const attached = files.map((f) => `\n\n<fichier nom="${f.name}">\n\`\`\`${langFromName(f.name)}\n${f.content}\n\`\`\`\n</fichier>`).join("");
    onSend(`${text.trim()}${attached}`, conversationId ? [] : pending.map((p) => p.path));
    setText("");
    setFiles([]);
    setPending([]);
    setLinking(false);
  };

  if (!mode) return null;
  const ModeIcon = MODE_ICONS[mode.icon];
  const missing = !isInstalled(mode.model);

  return (
    <div
      className="composer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      }}
    >
      {status && <div className="composer-status"><span className="pulse-dot" /> {status}</div>}
      <div className="composer-box">
        {linking && (
          <LinkInput
            autoFocus
            onCancel={() => setLinking(false)}
            onLinked={async (p) => {
              if (conversationId) {
                await api.addLink(p.path, { conversationId });
                reloadLinks();
              } else setPending((prev) => [...prev.filter((x) => x.path !== p.path), p]);
              setLinking(false);
            }}
          />
        )}
        {(files.length > 0 || links.length > 0 || pending.length > 0) && (
          <div className="attachments">
            <LinkChips
              links={links}
              pending={pending}
              onRemove={(id) => api.removeLink(id).then(reloadLinks)}
              onRemovePending={(path) => setPending((prev) => prev.filter((x) => x.path !== path))}
            />
            {files.map((f) => (
              <span key={f.name} className="attachment">
                <FileText size={13} /> {f.name}
                <button type="button" onClick={() => setFiles((p) => p.filter((x) => x.name !== f.name))} aria-label={`Retirer ${f.name}`}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={area}
          value={text}
          rows={1}
          placeholder={`Message en mode ${mode.label}…`}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              addFiles(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-bar">
          <div className="mode-picker" ref={menuRef}>
            <button type="button" className={`mode-btn ${missing ? "missing" : ""}`} onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
              <ModeIcon size={15} />
              <span>{mode.label}</span>
              <span className="mode-model">{mode.model}</span>
              <ChevronDown size={14} />
            </button>
            {menu && (
              <div className="mode-menu" role="menu">
                <div className="mode-menu-head">/// mode de réponse</div>
                {modes.map((m) => {
                  const Icon = MODE_ICONS[m.icon];
                  const ok = isInstalled(m.model);
                  const fit = fitOf(m.model);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={m.id === mode.id}
                      className={`mode-item ${m.id === mode.id ? "active" : ""}`}
                      onClick={() => {
                        onMode(m.id);
                        setMenu(false);
                      }}
                    >
                      <Icon size={17} className="mode-item-icon" />
                      <span className="mode-item-text">
                        <b>{m.label}</b>
                        <small>{m.hint}</small>
                      </span>
                      <span className="mode-item-meta">
                        <code>{m.model}</code>
                        {!ok ? <span className="chip chip-warn">à télécharger</span> : fit === "hybrid" ? <span className="chip chip-mid">GPU+RAM</span> : <span className="chip chip-ok">100 % GPU</span>}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="mode-menu-foot"
                  onClick={() => {
                    setMenu(false);
                    onOpenModels();
                  }}
                >
                  Gérer les modèles et les modes →
                </button>
              </div>
            )}
          </div>

          <button type="button" className={`toggle ${web ? "on" : ""}`} onClick={() => onWeb(!web)} aria-pressed={web} title={mode.web === "force" ? "Ce mode cherche toujours sur le web" : "Autoriser la recherche web"} disabled={mode.web === "force"}>
            <Globe size={14} /> Web
          </button>
          <button type="button" className="toggle" onClick={() => fileInput.current?.click()} title="Joindre des fichiers texte ou code (ou glisser-déposer)">
            <Paperclip size={14} />
          </button>
          <button
            type="button"
            className={`toggle ${linking ? "on" : ""}`}
            onClick={() => setLinking((v) => !v)}
            aria-pressed={linking}
            title="Lier un dossier ou un fichier de ta machine (lu sur place, en lecture seule)"
          >
            <Link2 size={14} />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) addFiles(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
          <div className="spacer" />
          {streaming ? (
            <button type="button" className="send stop" onClick={onStop} aria-label="Arrêter">
              <Square size={15} fill="currentColor" />
            </button>
          ) : (
            <button type="button" className="send" onClick={submit} disabled={!text.trim() && !files.length} aria-label="Envoyer">
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </div>
      {missing && (
        <div className="composer-hint warn">
          Le modèle <code>{mode.model}</code> n&apos;est pas installé.{" "}
          <button type="button" className="linklike" onClick={onOpenModels}>
            Le télécharger
          </button>
        </div>
      )}
      {err && <div className="composer-hint warn">{err}</div>}
    </div>
  );
});
