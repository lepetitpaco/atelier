"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ArrowUp, ChevronDown, FileText, Globe, Link2, Paperclip, Square, X } from "lucide-react";
import type { Mode } from "@/lib/catalog";
import { langFromName, type CatalogEntry, type InstalledModel } from "@/lib/client";
import { extractFile, type ImagePart } from "@/lib/extract";
import { MAX_IMAGES } from "@/lib/filetypes";
import { MODE_ICONS } from "./icons";
import { LinkChips, LinkInput, useLinks, type PendingLink } from "./LinkedPaths";
import { api } from "@/lib/client";
import { useT } from "./I18n";
import { modeHint, modeLabel } from "@/lib/i18n";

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
    /** Pendant une réponse, onSend met le message en file d'attente (voir Atelier.tsx). Images jointes : #28. */
    onSend: (text: string, links: string[], images: ImagePart[]) => void;
    /** Ctrl+Entrée : arrête la réponse et repart avec tout ce qui attend (+ ce texte). */
    onForce: (text: string, links: string[], images: ImagePart[]) => void;
    /** Messages en attente, affichés au-dessus du champ. */
    queue: string[];
    onUnqueue: (index: number) => void;
    onStop: () => void;
    onOpenModels: () => void;
  }
>(function Composer(
  { streaming, conversationId, modes, modeId, installed, catalog, web, status, onMode, onWeb, onSend, onForce, queue, onUnqueue, onStop, onOpenModels },
  ref,
) {
  const { t, tp, lang } = useT();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [images, setImages] = useState<ImagePart[]>([]);
  const [menu, setMenu] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLink[]>([]);
  const [linking, setLinking] = useState(false);
  const { links, reload: reloadLinks } = useLinks({ conversationId });
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    fill: (s) => {
      setText(s);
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
  // Auto (#8) n'a pas de modèle à lui : il choisit l'un des modes à chaque message
  const isInstalled = (model: string) => model === "auto" || installed.some((i) => i.name === model || i.name === `${model}:latest`);
  const fitOf = (model: string) => catalog.find((c) => c.id === model)?.fit;

  /** Images, PDF, Word, Excel, texte (#28) : lus dans le navigateur, puis joints au message. */
  const addFiles = async (list: FileList | File[]) => {
    setErr(null);
    let count = images.length;
    for (const [i, f] of Array.from(list).entries()) {
      try {
        const got = await extractFile(f, lang, count + i);
        if (got.texts.length) setFiles((prev) => [...prev.filter((p) => !got.texts.some((x) => x.name === p.name)), ...got.texts]);
        if (got.images.length) {
          const room = MAX_IMAGES - count;
          if (got.images.length > room) setErr(t("composer.maxImages", { max: MAX_IMAGES }));
          const kept = got.images.slice(0, Math.max(0, room));
          count += kept.length;
          setImages((prev) => [...prev, ...kept]);
        }
        if (got.note) setErr(got.note);
      } catch (e) {
        setErr((e as Error).message);
      }
    }
  };

  const hasContent = !!text.trim() || files.length > 0 || images.length > 0;

  /** Texte + pièces jointes, puis remise à zéro du champ. */
  const take = (): [string, string[], ImagePart[]] => {
    const attached = files.map((f) => `\n\n<fichier nom="${f.name}">\n\`\`\`${langFromName(f.name)}\n${f.content}\n\`\`\`\n</fichier>`).join("");
    const out: [string, string[], ImagePart[]] = [`${text.trim()}${attached}`, conversationId ? [] : pending.map((p) => p.path), images];
    setText("");
    setFiles([]);
    setImages([]);
    setPending([]);
    setLinking(false);
    return out;
  };

  /** Entrée : envoie (ou met en file pendant une réponse). Entrée sur un champ vide avec une file = forcer. */
  const submit = () => {
    if (!hasContent) {
      if (streaming && queue.length) onForce("", [], []);
      return;
    }
    onSend(...take());
  };

  /** Ctrl+Entrée : forcer (arrêt de la réponse, tout repart en un seul message). */
  const force = () => {
    if (!hasContent && !queue.length) return;
    onForce(...(hasContent ? take() : (["", [], []] as [string, string[], ImagePart[]])));
  };

  /** Remet un message de la file dans le champ pour le modifier. */
  const editQueued = (i: number) => {
    setText((cur) => (cur.trim() ? `${queue[i]}\n\n${cur}` : queue[i]));
    onUnqueue(i);
    requestAnimationFrame(() => area.current?.focus());
  };

  if (!mode) return null;
  const ModeIcon = MODE_ICONS[mode.icon];
  const missing = !isInstalled(mode.model);
  // Images jointes et modèle qui ne les voit pas (#28) : le dire avant l'envoi, proposer un mode qui les voit.
  // Seulement pour un modèle connu du catalogue ; en Auto, le serveur choisit lui-même un mode qui voit.
  const sees = (model: string) => catalog.find((c) => c.id === model || `${c.id}:latest` === model)?.caps.includes("vision");
  const blind = images.length > 0 && mode.id !== "auto" && sees(mode.model) === false;
  const visionMode = blind ? ["polyvalent", "rapide", "reflechi", "deep"].map((id) => modes.find((x) => x.id === id)).find((x) => x && sees(x.model) && isInstalled(x.model)) : undefined;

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
      {queue.length > 0 && (
        <div className="queue" aria-live="polite">
          <div className="queue-head">
            <span>{tp("composer.queue", queue.length)}</span>
            {streaming && (
              <button type="button" className="linklike" onClick={force} title={t("composer.sendNowTitle")}>
                {t("composer.sendNow")}
              </button>
            )}
          </div>
          {queue.map((q, i) => (
            <div key={i} className="queue-item">
              <button type="button" className="queue-text" onClick={() => editQueued(i)} title={t("common.edit")}>
                {q.length > 160 ? `${q.slice(0, 160)}…` : q}
              </button>
              <button type="button" className="icon-btn" onClick={() => onUnqueue(i)} aria-label={t("composer.unqueue")}>
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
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
        {images.length > 0 && (
          <div className="image-attachments">
            {images.map((img, i) => (
              <span key={`${img.name}-${i}`} className="image-chip" title={img.name}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.preview} alt={img.name} />
                <button type="button" onClick={() => setImages((p) => p.filter((_, j) => j !== i))} aria-label={t("composer.removeImage", { name: img.name })}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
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
                <button type="button" onClick={() => setFiles((p) => p.filter((x) => x.name !== f.name))} aria-label={t("common.removeName", { name: f.name })}>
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
          placeholder={streaming ? t("composer.placeholderStreaming") : t("composer.placeholder", { mode: modeLabel(mode, lang) })}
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
              if (e.ctrlKey || e.metaKey) force();
              else submit();
            }
          }}
        />
        <div className="composer-bar">
          <div className="mode-picker" ref={menuRef}>
            <button type="button" className={`mode-btn ${missing ? "missing" : ""}`} onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
              <ModeIcon size={15} />
              <span>{modeLabel(mode, lang)}</span>
              <span className="mode-model">{mode.id === "auto" ? t("composer.autoPicks") : mode.model}</span>
              <ChevronDown size={14} />
            </button>
            {menu && (
              <div className="mode-menu" role="menu">
                <div className="mode-menu-head">/// {t("composer.menuHead")}</div>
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
                        <b>{modeLabel(m, lang)}</b>
                        <small>{modeHint(m, lang)}</small>
                      </span>
                      <span className="mode-item-meta">
                        {m.id === "auto" ? (
                          <span className="chip">{t("composer.perMessage")}</span>
                        ) : (
                          <>
                            <code>{m.model}</code>
                            {!ok ? (
                              <span className="chip chip-warn">{t("common.toDownload")}</span>
                            ) : fit === "hybrid" ? (
                              <span className="chip chip-mid">{t("common.gpuRam")}</span>
                            ) : (
                              <span className="chip chip-ok">{t("common.gpuFull")}</span>
                            )}
                          </>
                        )}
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
                  {t("composer.manage")}
                </button>
              </div>
            )}
          </div>

          <button type="button" className={`toggle ${web ? "on" : ""}`} onClick={() => onWeb(!web)} aria-pressed={web} title={mode.web === "force" ? t("composer.webForced") : t("composer.webAllow")} disabled={mode.web === "force"}>
            <Globe size={14} /> {t("composer.web")}
          </button>
          <button type="button" className="toggle" onClick={() => fileInput.current?.click()} title={t("composer.attach")}>
            <Paperclip size={14} />
          </button>
          <button
            type="button"
            className={`toggle ${linking ? "on" : ""}`}
            onClick={() => setLinking((v) => !v)}
            aria-pressed={linking}
            title={t("composer.link")}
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
            <>
              {hasContent && (
                <button type="button" className="send" onClick={submit} aria-label={t("composer.queueAria")} title={t("composer.queueTitle")}>
                  <ArrowUp size={18} />
                </button>
              )}
              <button type="button" className="send stop" onClick={onStop} aria-label={t("composer.stop")}>
                <Square size={15} fill="currentColor" />
              </button>
            </>
          ) : (
            <button type="button" className="send" onClick={submit} disabled={!hasContent} aria-label={t("composer.send")}>
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </div>
      {missing && (
        <div className="composer-hint warn">
          {t("composer.missingBefore")} <code>{mode.model}</code> {t("composer.missingAfter")}{" "}
          <button type="button" className="linklike" onClick={onOpenModels}>
            {t("composer.downloadIt")}
          </button>
        </div>
      )}
      {blind && (
        <div className="composer-hint warn">
          {t("composer.noVision", { model: mode.model })}{" "}
          {visionMode && (
            <button type="button" className="linklike" onClick={() => onMode(visionMode.id)}>
              {t("composer.useVision", { mode: modeLabel(visionMode, lang) })}
            </button>
          )}
        </div>
      )}
      {err && <div className="composer-hint warn">{err}</div>}
    </div>
  );
});
