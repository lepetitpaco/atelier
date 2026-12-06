"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { langFromNavigator, translate, type Key, type Lang } from "@/lib/i18n";

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (key: Key, vars?: Record<string, string | number>) => string };

const LangContext = createContext<Ctx>({ lang: "fr", setLang: () => {}, t: (k, v) => translate("fr", k, v) });

/** Langue de l'interface (#23) : en base (/api/settings), sinon celle du navigateur. */
export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("fr");
  useEffect(() => {
    setLangState(langFromNavigator(navigator.language));
    fetch("/api/settings")
      .then((r) => r.json())
      .then((s: { lang: Lang | null }) => s.lang && setLangState(s.lang))
      .catch(() => {});
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang: l }) }).catch(() => {});
  }, []);
  const t = useCallback((key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
  return <LangContext.Provider value={{ lang, setLang, t }}>{children}</LangContext.Provider>;
}

export const useT = () => useContext(LangContext);
