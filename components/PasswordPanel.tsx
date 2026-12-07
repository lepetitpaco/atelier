"use client";

import { useEffect, useState } from "react";
import { KeyRound, LogOut } from "lucide-react";
import type { Key } from "@/lib/i18n";
import { useT } from "./I18n";

/** Réglages → Général : mettre, changer ou retirer le mot de passe (#29). L'ancien est toujours demandé. */
export function PasswordPanel() {
  const { t } = useT();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/auth")
      .then((r) => r.json())
      .then((s: { enabled: boolean }) => setEnabled(s.enabled))
      .catch(() => setEnabled(false));
  }, []);

  async function send(method: "PUT" | "DELETE") {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/auth/password", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(method === "PUT" ? { current, next } : { current }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        const k = `auth.err.${d.error}` as Key;
        setMsg({ ok: false, text: ["wrong", "short", "tooMany"].includes(d.error ?? "") ? t(k) : t("auth.err.other") });
        return;
      }
      setEnabled(method === "PUT");
      setCurrent("");
      setNext("");
      setMsg({ ok: true, text: method === "PUT" ? t("auth.saved") : t("auth.removed") });
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    location.href = "/login";
  }

  if (enabled === null) return null;
  return (
    <section className="panel auth-panel">
      <div className="section-head">
        <span className="bullet" /> {t("auth.title")}
      </div>
      <p className="muted small">{t("auth.help")}</p>
      <p className="small">{enabled ? t("auth.on") : t("auth.none")}</p>
      <form
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send("PUT");
        }}
      >
        {enabled && (
          <label className="field">
            <span>{t("auth.current")}</span>
            <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>{t("auth.new")}</span>
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        {msg && <p className={`small ${msg.ok ? "auth-ok" : "auth-err"}`} role="status">{msg.text}</p>}
        <div className="auth-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !next || (enabled && !current)}>
            <KeyRound size={14} /> {enabled ? t("auth.change") : t("auth.set")}
          </button>
          {enabled && (
            <button type="button" className="btn btn-ghost" disabled={busy || !current} onClick={() => void send("DELETE")}>
              {t("auth.remove")}
            </button>
          )}
          {enabled && (
            <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
              <LogOut size={14} /> {t("auth.logout")}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
