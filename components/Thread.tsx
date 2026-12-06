"use client";

import { useT } from "./I18n";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, Check, ChevronRight, Copy, FileText, Layers, Pencil, RotateCcw } from "lucide-react";
import type { Mode } from "@/lib/catalog";
import type { Part, Turn } from "@/lib/client";
import { Markdown } from "./Markdown";
import { ToolChip } from "./ToolChip";
import { MODE_ICONS } from "./icons";

const FILE_RE = /\n*<fichier nom="([^"]+)">[\s\S]*?<\/fichier>/g;

/** Sépare le texte tapé des fichiers joints (affichés en pastilles). */
function splitUser(content: string): { text: string; files: string[] } {
  const files = [...content.matchAll(FILE_RE)].map((m) => m[1]);
  return { text: content.replace(FILE_RE, "").trim(), files };
}

function Thinking({ text, live }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`thinking ${live ? "live" : ""}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronRight size={13} className={`caret ${open ? "open" : ""}`} />
        {live ? <span className="shimmer">Réflexion en cours…</span> : "Réflexion"}
        <span className="muted"> · {Math.max(1, Math.round(text.length / 4)).toLocaleString("fr-FR")} jetons</span>
      </button>
      {open && <div className="thinking-body">{text}</div>}
    </div>
  );
}

function CopyBtn({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn"
      title="Copier"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          /* contexte non sécurisé */
        }
        setOk(true);
        setTimeout(() => setOk(false), 1200);
      }}
    >
      {ok ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

function AssistantParts({ parts, live, onOpenConversation }: { parts: Part[]; live?: boolean; onOpenConversation: (id: string) => void }) {
  return (
    <>
      {parts.map((p, i) => {
        const last = i === parts.length - 1;
        if (p.type === "thinking") return <Thinking key={i} text={p.text} live={live && last} />;
        if (p.type === "tool") return <ToolChip key={i} tool={p.tool} onOpenConversation={onOpenConversation} />;
        return <Markdown key={i} text={p.text} streaming={live && last} />;
      })}
    </>
  );
}

export function Thread({
  turns,
  live,
  streaming,
  highlightId,
  modes,
  modeId,
  projectName,
  onMode,
  onRegenerate,
  onEdit,
  onOpenConversation,
  onSuggestion,
  needsSetup,
  onSetup,
}: {
  turns: Turn[];
  live: Part[] | null;
  streaming: boolean;
  highlightId: number | null;
  modes: Mode[];
  modeId: string;
  projectName: string | null;
  onMode: (id: string) => void;
  onRegenerate: (userId: number) => void;
  onEdit: (userId: number, content: string) => void;
  onOpenConversation: (id: string) => void;
  onSuggestion: (text: string) => void;
  /** Aucun modèle de discussion installé : écran de bienvenue (#18). */
  needsSetup?: boolean;
  onSetup?: () => void;
}) {
  const { t } = useT();
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [showDown, setShowDown] = useState(false);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [turns, live]);

  useEffect(() => {
    if (!highlightId) return;
    const t = setTimeout(() => document.getElementById(`m${highlightId}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
    return () => clearTimeout(t);
  }, [highlightId, turns]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = dist < 80;
    setShowDown(dist > 400);
  };

  const lastAssistant = [...turns].reverse().find((t) => t.kind === "assistant");

  if (!turns.length && !live) {
    return (
      <div className="empty">
        <div className="empty-inner">
          <div className="empty-kicker">/// {projectName ? `projet · ${projectName}` : "100 % local · rtx 4070 super"}</div>
          <h1 className="empty-title">
            Atelier<span className="cursor">_</span>
          </h1>
          <p className="empty-sub">Code, recherche web, mémoire et historique. Rien ne sort de ta machine.</p>
          {needsSetup && (
            <div className="first-run">
              <b>{t("firstRun.title")}</b>
              <p>{t("firstRun.body")}</p>
              <button type="button" className="btn btn-primary" onClick={onSetup}>
                {t("firstRun.cta")}
              </button>
            </div>
          )}
          <div className="mode-cards">
            {modes.map((m) => {
              const Icon = MODE_ICONS[m.icon];
              return (
                <button key={m.id} type="button" className={`mode-card ${m.id === modeId ? "active" : ""}`} onClick={() => onMode(m.id)}>
                  <Icon size={18} />
                  <b>{m.label}</b>
                  <small>{m.hint}</small>
                </button>
              );
            })}
          </div>
          <div className="suggestions">
            {[
              "Relis ce code et propose une version plus propre :",
              "Quelles sont les nouveautés de Next.js cette année ?",
              "Qu'est-ce qu'on s'était dit la dernière fois sur mon homelab ?",
              "Écris un script PowerShell qui range mon dossier Téléchargements par type",
            ].map((s) => (
              <button key={s} type="button" onClick={() => onSuggestion(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="thread-wrap">
    <div className="thread" ref={box} onScroll={onScroll}>
      <div className="thread-inner">
        {turns.map((t) => {
          if (t.kind === "compacted") {
            return (
              <div key={t.key} className="compacted-marker">
                <Layers size={13} /> {t.count} message{t.count > 1 ? "s" : ""} au-dessus résumé{t.count > 1 ? "s" : ""} (compactage) : le modèle ne voit plus que le résumé
              </div>
            );
          }
          if (t.kind === "user") {
            const { text, files } = splitUser(t.content);
            return (
              <div key={`u${t.id}`} id={`m${t.id}`} className={`msg msg-user ${highlightId === t.id ? "hl" : ""}`}>
                {editing?.id === t.id ? (
                  <div className="edit-box">
                    <textarea value={editing.text} onChange={(e) => setEditing({ id: t.id, text: e.target.value })} rows={Math.min(14, editing.text.split("\n").length + 1)} autoFocus />
                    <div className="edit-actions">
                      <button type="button" className="btn" onClick={() => setEditing(null)}>
                        Annuler
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!editing.text.trim() || streaming}
                        onClick={() => {
                          onEdit(t.id, editing.text);
                          setEditing(null);
                        }}
                      >
                        Renvoyer
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="bubble">
                      {text}
                      {files.length > 0 && (
                        <div className="bubble-files">
                          {files.map((f) => (
                            <span key={f} className="attachment">
                              <FileText size={12} /> {f}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="msg-actions">
                      <CopyBtn text={t.content} />
                      {!streaming && (
                        <button type="button" className="icon-btn" title="Modifier et renvoyer" onClick={() => setEditing({ id: t.id, text: t.content })}>
                          <Pencil size={14} />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          }
          const answer = t.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n\n");
          return (
            <div key={t.key} id={`m${t.lastId}`} className={`msg msg-assistant ${highlightId === t.lastId ? "hl" : ""}`}>
              <AssistantParts parts={t.parts} onOpenConversation={onOpenConversation} />
              {t.status === "interrupted" && <div className="chip chip-warn">réponse interrompue</div>}
              <div className="msg-actions">
                {answer && <CopyBtn text={answer} />}
                {t === lastAssistant && t.userId && !streaming && (
                  <button type="button" className="icon-btn" title="Régénérer" onClick={() => onRegenerate(t.userId!)}>
                    <RotateCcw size={14} />
                  </button>
                )}
                {t.stats && (
                  <span className="stats">
                    {t.stats.auto ? (
                      <span className="auto-chip" title={`Choisi par le mode Auto (${t.stats.auto.by}) : ${t.stats.auto.reason}`}>
                        Auto → {modes.find((m) => m.id === t.stats!.mode)?.label ?? t.stats.mode}
                      </span>
                    ) : null}
                    {t.stats.scout ? <span title="Un petit modèle a exploré et pris des notes avant le modèle du mode">éclaireur {t.stats.scout}</span> : null}
                    <span>{t.model}</span>
                    {t.stats.tokensPerSecond ? <span>{t.stats.tokensPerSecond} tok/s</span> : null}
                    {t.stats.firstTokenMs ? <span>1er jeton {(t.stats.firstTokenMs / 1000).toFixed(1)} s</span> : null}
                    {t.stats.durationMs ? <span>{(t.stats.durationMs / 1000).toFixed(1)} s</span> : null}
                    {typeof t.stats.gpuPercent === "number" ? (
                      <span className={t.stats.gpuPercent < 100 ? "warn" : "ok"}>{t.stats.gpuPercent} % GPU</span>
                    ) : null}
                    {t.stats.memoriesUsed ? <span>{t.stats.memoriesUsed} souvenir{t.stats.memoriesUsed > 1 ? "s" : ""}</span> : null}
                    {t.stats.auto?.suggest ? <span className="warn" title={t.stats.auto.suggest}>Recherche approfondie conseillée</span> : null}
                    {t.stats.knowledge?.length ? <span title={t.stats.knowledge.join(", ")}>{t.stats.knowledge.length} fichier{t.stats.knowledge.length > 1 ? "s" : ""}</span> : null}
                  </span>
                )}
              </div>
            </div>
          );
        })}
        {live && (
          <div className="msg msg-assistant">
            {live.length ? (
              <AssistantParts parts={live} live onOpenConversation={onOpenConversation} />
            ) : (
              <div className="typing">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>
        )}
        <div ref={end} className="thread-end" />
      </div>
    </div>
      {showDown && (
        <button
          type="button"
          className="scroll-down"
          onClick={() => {
            stick.current = true;
            end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
          }}
          aria-label="Aller en bas"
        >
          <ArrowDown size={16} />
        </button>
      )}
    </div>
  );
}
