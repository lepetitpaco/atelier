"use client";

import { useT } from "./I18n";
import { modeHint, modeLabel } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, Check, ChevronRight, Copy, FileText, Layers, Pencil, RotateCcw } from "lucide-react";
import type { Mode } from "@/lib/catalog";
import type { Part, Turn } from "@/lib/client";
import { Markdown } from "./Markdown";
import { ToolChip } from "./ToolChip";
import { MODE_ICONS } from "./icons";

// Attached text files: <file name="…"> (and the older <fichier nom="…"> already in the database)
const FILE_RE = /\n*<(?:file name|fichier nom)="([^"]+)">[\s\S]*?<\/(?:file|fichier)>/g;

/** Separates the typed text from attached files (shown as chips). */
function splitUser(content: string): { text: string; files: string[] } {
  const files = [...content.matchAll(FILE_RE)].map((m) => m[1]);
  return { text: content.replace(FILE_RE, "").trim(), files };
}

function Thinking({ text, live }: { text: string; live?: boolean }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className={`thinking ${live ? "live" : ""}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronRight size={13} className={`caret ${open ? "open" : ""}`} />
        {live ? <span className="shimmer">{t("thread.thinkingLive")}</span> : t("thread.thinking")}
        <span className="muted"> · {t("thread.tokens", { n: Math.max(1, Math.round(text.length / 4)).toLocaleString(locale) })}</span>
      </button>
      {open && <div className="thinking-body">{text}</div>}
    </div>
  );
}

function CopyBtn({ text }: { text: string }) {
  const { t } = useT();
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn"
      title={t("common.copy")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          /* insecure context */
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
  machine,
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
  /** No chat model installed: welcome screen (#18). */
  needsSetup?: boolean;
  onSetup?: () => void;
  /** Short card name (e.g. "RTX 4070 SUPER") for the tagline; null = none. */
  machine?: string | null;
}) {
  const { t, tp, lang } = useT();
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
    const timer = setTimeout(() => document.getElementById(`m${highlightId}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
    return () => clearTimeout(timer);
  }, [highlightId, turns]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = dist < 80;
    setShowDown(dist > 400);
  };

  const lastAssistant = [...turns].reverse().find((x) => x.kind === "assistant");
  const autoLabel = (id: string | undefined) => {
    const m = modes.find((x) => x.id === id);
    return m ? modeLabel(m, lang) : id;
  };
  const byLabel = (by: string) =>
    by === "règles" ? t("thread.by.rules") : by === "modèle" ? t("thread.by.model") : by === "suite" ? t("thread.by.followup") : by === "défaut" ? t("thread.by.default") : by;

  if (!turns.length && !live) {
    return (
      <div className="empty">
        <div className="empty-inner">
          <div className="empty-kicker">/// {projectName ? t("thread.kickerProject", { name: projectName }) : (machine ? t("thread.kicker", { machine: machine.toLowerCase() }) : t("thread.kickerBare"))}</div>
          <h1 className="empty-title">
            Atelier<span className="cursor">_</span>
          </h1>
          <p className="empty-sub">{t("thread.sub")}</p>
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
                  <b>{modeLabel(m, lang)}</b>
                  <small>{modeHint(m, lang)}</small>
                </button>
              );
            })}
          </div>
          <div className="suggestions">
            {[t("thread.suggest1"), t("thread.suggest2"), t("thread.suggest3"), t("thread.suggest4")].map((s) => (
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
        {turns.map((turn) => {
          if (turn.kind === "compacted") {
            return (
              <div key={turn.key} className="compacted-marker">
                <Layers size={13} /> {tp("thread.compacted", turn.count)}
              </div>
            );
          }
          if (turn.kind === "user") {
            const { text, files } = splitUser(turn.content);
            return (
              <div key={`u${turn.id}`} id={`m${turn.id}`} className={`msg msg-user ${highlightId === turn.id ? "hl" : ""}`}>
                {editing?.id === turn.id ? (
                  <div className="edit-box">
                    <textarea value={editing.text} onChange={(e) => setEditing({ id: turn.id, text: e.target.value })} rows={Math.min(14, editing.text.split("\n").length + 1)} autoFocus />
                    <div className="edit-actions">
                      <button type="button" className="btn" onClick={() => setEditing(null)}>
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!editing.text.trim() || streaming}
                        onClick={() => {
                          onEdit(turn.id, editing.text);
                          setEditing(null);
                        }}
                      >
                        {t("thread.resend")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="bubble">
                      {turn.attachments && turn.attachments.length > 0 && (
                        <div className="bubble-images">
                          {turn.attachments.map((a, i) => {
                            const src = a.url ?? `/api/attachments/${a.id}`;
                            return (
                              <a key={`${a.name}-${i}`} href={src} target="_blank" rel="noreferrer" title={t("thread.openImage", { name: a.name })}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={src} alt={a.name} loading="lazy" />
                              </a>
                            );
                          })}
                        </div>
                      )}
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
                      <CopyBtn text={turn.content} />
                      {!streaming && (
                        <button type="button" className="icon-btn" title={t("thread.editResend")} onClick={() => setEditing({ id: turn.id, text: turn.content })}>
                          <Pencil size={14} />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          }
          const answer = turn.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n\n");
          return (
            <div key={turn.key} id={`m${turn.lastId}`} className={`msg msg-assistant ${highlightId === turn.lastId ? "hl" : ""}`}>
              <AssistantParts parts={turn.parts} onOpenConversation={onOpenConversation} />
              {turn.status === "interrupted" && <div className="chip chip-warn">{t("thread.interrupted")}</div>}
              <div className="msg-actions">
                {answer && <CopyBtn text={answer} />}
                {turn === lastAssistant && turn.userId && !streaming && (
                  <button type="button" className="icon-btn" title={t("thread.regenerate")} onClick={() => onRegenerate(turn.userId!)}>
                    <RotateCcw size={14} />
                  </button>
                )}
                {turn.stats && (
                  <span className="stats">
                    {turn.stats.auto ? (
                      <span className="auto-chip" title={t("thread.autoTitle", { by: byLabel(turn.stats.auto.by), reason: turn.stats.auto.reason })}>
                        Auto → {autoLabel(turn.stats.mode)}
                      </span>
                    ) : null}
                    {turn.stats.scout ? <span title={t("thread.scoutTitle")}>{t("thread.scout", { model: turn.stats.scout })}</span> : null}
                    <span>{turn.model}</span>
                    {turn.stats.tokensPerSecond ? <span>{turn.stats.tokensPerSecond} tok/s</span> : null}
                    {turn.stats.firstTokenMs ? <span>{t("thread.firstToken", { s: (turn.stats.firstTokenMs / 1000).toFixed(1) })}</span> : null}
                    {turn.stats.durationMs ? <span>{(turn.stats.durationMs / 1000).toFixed(1)} s</span> : null}
                    {typeof turn.stats.gpuPercent === "number" ? (
                      <span className={turn.stats.gpuPercent < 100 ? "warn" : "ok"}>{t("thread.gpu", { n: turn.stats.gpuPercent })}</span>
                    ) : null}
                    {turn.stats.memoriesUsed ? <span>{tp("thread.memories", turn.stats.memoriesUsed)}</span> : null}
                    {turn.stats.auto?.suggest ? (
                      <span className="warn" title={turn.stats.auto.suggest}>
                        {t("thread.deepAdvised")}
                      </span>
                    ) : null}
                    {turn.stats.knowledge?.length ? <span title={turn.stats.knowledge.join(", ")}>{tp("common.files", turn.stats.knowledge.length)}</span> : null}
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
          aria-label={t("thread.scrollDown")}
        >
          <ArrowDown size={16} />
        </button>
      )}
    </div>
  );
}
