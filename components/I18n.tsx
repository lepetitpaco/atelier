"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { langFromNavigator, LOCALE, translate, translatePlural, type Key, type Lang, type PluralKey } from "@/lib/i18n";

type Vars = Record<string, string | number>;
type Ctx = {
  lang: Lang;
  /** Locale for dates and numbers (fr-FR / en-US). */
  locale: string;
  setLang: (l: Lang) => void;
  t: (key: Key, vars?: Vars) => string;
  /** Singular or plural depending on n (keys `.one` / `.other`), n available as {n}. */
  tp: (base: PluralKey, n: number, vars?: Vars) => string;
};

const LangContext = createContext<Ctx>({
  lang: "fr",
  locale: LOCALE.fr,
  setLang: () => {},
  t: (k, v) => translate("fr", k, v),
  tp: (b, n, v) => translatePlural("fr", b, n, v),
});

/** Interface language (#23): from the database (/api/settings), otherwise the browser's. */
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
  const t = useCallback((key: Key, vars?: Vars) => translate(lang, key, vars), [lang]);
  const tp = useCallback((base: PluralKey, n: number, vars?: Vars) => translatePlural(lang, base, n, vars), [lang]);
  return <LangContext.Provider value={{ lang, locale: LOCALE[lang], setLang, t, tp }}>{children}</LangContext.Provider>;
}

export const useT = () => useContext(LangContext);
