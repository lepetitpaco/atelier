"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, FileText, Folder, Link2, Loader2, RefreshCw, X } from "lucide-react";
import { api, type LinkInfo } from "@/lib/client";
import { useT } from "./I18n";

/** Chemin pas encore lié (nouvelle conversation) : vérifié, envoyé avec le premier message. */
export type PendingLink = { path: string; display: string; kind: "file" | "dir" };

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

function stateOf(l: LinkInfo, { t, tp }: Pick<ReturnType<typeof useT>, "t" | "tp">): { label: string; busy: boolean; warn: boolean } {
  if (l.status === "error") return { label: l.error ?? t("links.error"), busy: false, warn: true };
  if (l.status !== "ready") return { label: t("links.indexing"), busy: true, warn: false };
  const files = tp("common.files", l.file_count);
  return { label: l.error ? `${files} · ${l.error}` : files, busy: false, warn: !!l.error };
}

/** Liens d'une conversation ou d'un projet, rechargés tant qu'une indexation tourne. */
export function useLinks(owner: { conversationId?: string | null; projectId?: string | null }) {
  const [links, setLinks] = useState<LinkInfo[]>([]);
  const key = owner.conversationId ? `c:${owner.conversationId}` : owner.projectId ? `p:${owner.projectId}` : "";
  const load = useCallback(() => {
    if (!key) return setLinks([]);
    const o = owner.conversationId ? { conversationId: owner.conversationId } : { projectId: owner.projectId! };
    api
      .links(o)
      .then((r) => setLinks(r.links))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(load, [load]);
  const busy = links.some((l) => l.status === "pending" || l.status === "indexing");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [busy, load]);
  return { links, reload: load };
}

/** Champ « chemin à lier » : vérifie le chemin côté serveur avant de l'accepter. */
export function LinkInput({ onLinked, onCancel, autoFocus }: { onLinked: (p: PendingLink) => Promise<void> | void; onCancel?: () => void; autoFocus?: boolean }) {
  const { t } = useT();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!value.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.checkLink(value);
      await onLinked({ path: r.path, display: r.display, kind: r.kind });
      setValue("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="link-input">
      <div className="row">
        <Link2 size={14} className="muted" />
        <input
          className="input grow"
          value={value}
          autoFocus={autoFocus}
          spellCheck={false}
          placeholder={t("links.placeholder")}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") onCancel?.();
          }}
        />
        <button type="button" className="btn btn-primary small" onClick={submit} disabled={busy || !value.trim()}>
          {busy ? <Loader2 size={13} className="spin" /> : t("links.link")}
        </button>
        {onCancel && (
          <button type="button" className="icon-btn" onClick={onCancel} aria-label={t("common.cancel")}>
            <X size={14} />
          </button>
        )}
      </div>
      {err && <div className="small warn">{err}</div>}
    </div>
  );
}

/** Puces compactes (champ de saisie). */
export function LinkChips({
  links,
  pending,
  onRemove,
  onRemovePending,
}: {
  links: LinkInfo[];
  pending: PendingLink[];
  onRemove: (id: number) => void;
  onRemovePending: (path: string) => void;
}) {
  const i18n = useT();
  const { t } = i18n;
  if (!links.length && !pending.length) return null;
  return (
    <>
      {links.map((l) => {
        const s = stateOf(l, i18n);
        const Icon = l.kind === "dir" ? Folder : FileText;
        return (
          <span key={l.id} className={`attachment linked ${s.warn ? "warn" : ""}`} title={`${l.display}\n${s.label}\n${t("links.readOnly")}`}>
            {s.busy ? <Loader2 size={13} className="spin" /> : s.warn ? <AlertTriangle size={13} /> : <Icon size={13} />} {baseName(l.display)}
            <button type="button" onClick={() => onRemove(l.id)} aria-label={t("links.unlinkName", { name: l.display })}>
              <X size={12} />
            </button>
          </span>
        );
      })}
      {pending.map((p) => {
        const Icon = p.kind === "dir" ? Folder : FileText;
        return (
          <span key={p.path} className="attachment linked" title={`${p.display}\n${t("links.pendingTitle")}`}>
            <Icon size={13} /> {baseName(p.display)}
            <button type="button" onClick={() => onRemovePending(p.path)} aria-label={t("common.removeName", { name: p.display })}>
              <X size={12} />
            </button>
          </span>
        );
      })}
    </>
  );
}

/** Liste détaillée (panneau de projet). */
export function LinkList({ projectId }: { projectId: string }) {
  const i18n = useT();
  const { t } = i18n;
  const { links, reload } = useLinks({ projectId });
  const [armed, setArmed] = useState<number | null>(null);
  const remove = async (id: number) => {
    if (armed !== id) return setArmed(id);
    await api.removeLink(id);
    setArmed(null);
    reload();
  };
  return (
    <>
      <LinkInput
        onLinked={async (p) => {
          await api.addLink(p.path, { projectId });
          reload();
        }}
      />
      <ul className="file-list">
        {links.map((l) => {
          const s = stateOf(l, i18n);
          const Icon = l.kind === "dir" ? Folder : FileText;
          return (
            <li key={l.id} title={l.display}>
              {s.busy ? <Loader2 size={14} className="spin" /> : s.warn ? <AlertTriangle size={14} className="warn" /> : <Icon size={14} />}
              <span className="grow ellipsis">{l.display}</span>
              <span className={`small ${s.warn ? "warn" : "muted"}`}>{s.label}</span>
              <button type="button" className="icon-btn" onClick={() => api.syncLink(l.id).then(reload)} title={t("links.resync")} disabled={s.busy}>
                <RefreshCw size={13} />
              </button>
              <button type="button" className={`icon-btn ${armed === l.id ? "danger" : ""}`} onClick={() => remove(l.id)} title={armed === l.id ? t("links.confirm") : t("links.unlink")}>
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
