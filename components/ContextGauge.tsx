"use client";

import { useEffect, useRef, useState } from "react";
import { Layers, Loader2, NotebookPen } from "lucide-react";
import type { ContextInfo } from "@/lib/types";
import { api, formatTokens } from "@/lib/client";

/** Jauge de contexte façon Claude : part de la fenêtre utilisée + bouton Compacter. */
export function ContextGauge({
  context,
  conversationId,
  disabled,
  onCompact,
}: {
  context: ContextInfo | null;
  conversationId: string | null;
  disabled: boolean;
  onCompact: () => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [memo, setMemo] = useState<{ work: string; files: Record<string, string> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Mémoire de travail (#15) : relue à chaque ouverture
  useEffect(() => {
    if (!open || !conversationId) return setMemo(null);
    api.memo(conversationId).then(setMemo).catch(() => setMemo(null));
  }, [open, conversationId]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  if (!context) return null;
  const pct = context.percent;
  const level = pct >= 75 ? "hot" : pct >= 50 ? "warm" : "cool";
  const r = 9;
  const c = 2 * Math.PI * r;

  return (
    <div className="ctx" ref={ref}>
      <button type="button" className={`ctx-btn ${level}`} onClick={() => setOpen((o) => !o)} title="Contexte utilisé">
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
          <circle cx="11" cy="11" r={r} className="ctx-track" />
          <circle cx="11" cy="11" r={r} className="ctx-fill" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 11 11)" />
        </svg>
        <span>{pct} %</span>
      </button>
      {open && (
        <div className="ctx-pop">
          <div className="ctx-row">
            <span>Contexte</span>
            <b>
              {formatTokens(context.tokens)} / {formatTokens(context.limit)} jetons
            </b>
          </div>
          <div className="meter">
            <div className={`meter-fill ${level}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="muted small">
            {context.hasSummary
              ? `${context.summarized} anciens messages sont résumés ; le modèle voit le résumé + la suite.`
              : "Tout l'historique est envoyé au modèle."}{" "}
            Compactage automatique au-delà de 75 %.
          </p>
          <button
            type="button"
            className="btn btn-primary small"
            disabled={disabled || busy}
            onClick={async () => {
              setBusy(true);
              setMsg(null);
              setMsg(await onCompact());
              setBusy(false);
            }}
          >
            {busy ? <Loader2 size={13} className="spin" /> : <Layers size={13} />} Compacter maintenant
          </button>
          {msg && <p className="small muted">{msg}</p>}
          {memo && (memo.work.trim() || Object.keys(memo.files).length > 0) && (
            <div className="ctx-memo">
              <div className="ctx-row">
                <span>
                  <NotebookPen size={13} /> Mémoire de travail
                </span>
                <span className="muted small">
                  {Object.keys(memo.files).length} fichier{Object.keys(memo.files).length > 1 ? "s" : ""} noté{Object.keys(memo.files).length > 1 ? "s" : ""}
                </span>
              </div>
              <p className="muted small">Tenue à jour après chaque réponse et envoyée au modèle à chaque message : il garde l&apos;essentiel même quand les vieux messages ne lui sont plus envoyés.</p>
              {memo.work.trim() && <pre className="ctx-memo-text">{memo.work.trim()}</pre>}
              {Object.keys(memo.files).length > 0 && (
                <details>
                  <summary className="small">Notes de lecture</summary>
                  <pre className="ctx-memo-text">{Object.entries(memo.files).map(([k, v]) => `### ${k}\n${v}`).join("\n\n")}</pre>
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
