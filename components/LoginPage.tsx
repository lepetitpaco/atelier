"use client";

import { useState } from "react";
import { safeNext } from "@/lib/auth-client";
import { useT } from "./I18n";

/** Page de connexion (#29) : un seul champ, le mot de passe. */
export function LoginPage() {
  const { t } = useT();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
      if (r.ok) {
        location.replace(safeNext(new URLSearchParams(location.search).get("next")));
        return;
      }
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      setErr(d.error === "tooMany" ? t("auth.err.tooMany") : d.error === "wrong" ? t("auth.err.wrong") : t("auth.err.other"));
      setPw("");
    } catch {
      setErr(t("auth.err.other"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form className="login-box" onSubmit={submit}>
        <h1 className="login-title">{t("login.title")}</h1>
        <label className="field">
          <span>{t("login.label")}</span>
          <input className="input" type="password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {err && <p className="small auth-err" role="alert">{err}</p>}
        <button type="submit" className="btn btn-primary login-submit" disabled={busy || !pw}>
          {t("login.submit")}
        </button>
      </form>
    </main>
  );
}
