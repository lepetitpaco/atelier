"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Boxes, Cpu, Download, ExternalLink, Languages, RotateCcw, SlidersHorizontal, Trash2 } from "lucide-react";
import type { Capability, Mode } from "@/lib/catalog";
import { formatBytes, type CatalogEntry, type MachineFit } from "@/lib/client";
import { modeHint, modeLabel, type Key } from "@/lib/i18n";
import { rolesByModel } from "@/lib/profiles";
import { MODE_ICONS } from "./icons";
import { useT } from "./I18n";
import { MachineSetup } from "./MachineSetup";
import { ModelCard } from "./ModelCard";
import { useModels, type ModelsState } from "./useModels";

const TABS = ["machine", "modes", "models", "general"] as const;
type Tab = (typeof TABS)[number];
const TAB_ICONS = { machine: Cpu, modes: SlidersHorizontal, models: Boxes, general: Languages };
const FIT_ORDER: Record<MachineFit, number> = { whole: 0, spill: 1, slow: 2, "too-big": 3 };
const FILTERS: Capability[] = ["code", "thinking", "vision"];

/**
 * Page Réglages (#24) : tout ce qui se règle, en onglets (Ta machine, Modes, Modèles, Général).
 * L'onglet est dans l'adresse (?tab=models) : on peut y revenir ou y envoyer quelqu'un.
 */
export function SettingsPage() {
  const { t, lang, setLang } = useT();
  const [tab, setTab] = useState<Tab>("machine");
  const m = useModels(true);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q && (TABS as readonly string[]).includes(q)) setTab(q as Tab);
  }, []);
  const go = (next: Tab) => {
    setTab(next);
    window.history.replaceState(null, "", `/settings?tab=${next}`);
  };

  return (
    <div className="settings">
      <header className="settings-head">
        <a className="btn btn-ghost" href="/">
          <ArrowLeft size={15} /> {t("settings.back")}
        </a>
        <h1>{t("settings.title")}</h1>
        <span className="spacer" />
        <label className="settings-lang">
          <Languages size={14} aria-hidden />
          <span className="sr-only">{t("lang.label")}</span>
          <select value={lang} onChange={(e) => setLang(e.target.value as "fr" | "en")} aria-label={t("lang.label")}>
            <option value="fr">{t("lang.fr")}</option>
            <option value="en">{t("lang.en")}</option>
          </select>
        </label>
      </header>
      <div className="hazard" />

      <div className="settings-body">
        <nav className="settings-tabs" role="tablist" aria-label={t("settings.title")}>
          {TABS.map((id) => {
            const Icon = TAB_ICONS[id];
            return (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={`settings-tab ${tab === id ? "active" : ""}`} onClick={() => go(id)}>
                <Icon size={15} /> {t(`settings.tab.${id}` as Key)}
              </button>
            );
          })}
        </nav>

        <main className="settings-main" role="tabpanel">
          {m.err && <div className="banner banner-error small">{m.err}</div>}
          {!m.info && !m.err && <div className="loading-line">{t("models.loading")}</div>}
          {m.info && (
            <>
              <p className="settings-intro muted">{t(`settings.${tab}.intro` as Key)}</p>
              {tab === "machine" && <MachineSetup m={m} />}
              {tab === "modes" && <ModesTab m={m} />}
              {tab === "models" && <ModelsTab m={m} />}
              {tab === "general" && (
                <section className="panel">
                  <label className="field">
                    <span>{t("lang.label")}</span>
                    <select value={lang} onChange={(e) => setLang(e.target.value as "fr" | "en")}>
                      <option value="fr">{t("lang.fr")}</option>
                      <option value="en">{t("lang.en")}</option>
                    </select>
                  </label>
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

/** Modèle de chaque mode (par défaut celui du profil), réflexion, retour aux choix recommandés. */
function ModesTab({ m }: { m: ModelsState }) {
  const { t, lang } = useT();
  const info = m.info!;
  const chatModels = info.installed.filter((x) => !/embed/i.test(x.name));
  const has = (o: string) => chatModels.some((c) => c.name === o || c.name === `${o}:latest`);
  return (
    <section className="panel">
      <div className="section-head">
        <span className="bullet" /> {t("models.modes")}
        <span className="spacer" />
        <button type="button" className="btn btn-ghost small" onClick={() => m.resetModes()}>
          <RotateCcw size={13} /> {t("modes.reset")}
        </button>
      </div>
      <div className="modes-table">
        {info.modes.map((mode: Mode) => {
          const Icon = MODE_ICONS[mode.icon];
          const options = new Set([mode.model, ...chatModels.map((c) => c.name), ...info.catalog.filter((c) => !c.caps.includes("embed")).map((c) => c.id)]);
          return (
            <div key={mode.id} className="mode-row">
              <Icon size={16} className="mode-row-icon" />
              <div className="mode-row-label">
                <b>{modeLabel(mode, lang)}</b>
                <small>{modeHint(mode, lang)}</small>
              </div>
              <select value={mode.model} onChange={(e) => m.setMode(mode.id, { model: e.target.value })} aria-label={modeLabel(mode, lang)}>
                {[...options].map((o) => (
                  <option key={o} value={o}>
                    {o}
                    {has(o) ? "" : t("models.toDownloadSuffix")}
                  </option>
                ))}
              </select>
              <label className="switch" title={t("models.thinkTitle")}>
                <input type="checkbox" checked={mode.think} onChange={(e) => m.setMode(mode.id, { think: e.target.checked })} />
                <span>{t("models.think")}</span>
              </label>
              {!has(mode.model) && (
                <button type="button" className="icon-btn" title={t("common.download")} aria-label={t("common.download")} onClick={() => m.pull(mode.model)}>
                  <Download size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Bibliothèque : pour ta machine, aussi sur le disque, autres modèles (repliés, filtrables), ajout par nom. */
function ModelsTab({ m }: { m: ModelsState }) {
  const { t, tp, lang } = useT();
  const info = m.info!;
  const p = info.profile;
  const [filter, setFilter] = useState<Capability | null>(null);
  const [custom, setCustom] = useState("");
  const [showAllOthers, setShowAllOthers] = useState(false);

  const same = (a: string, b: string) => a === b || a === `${b}:latest` || `${a}:latest` === b;
  const pack = p?.pack ?? [];
  const inPack = (id: string) => pack.some((x) => same(x, id));

  // Usages de chaque modèle du réglage, en mots simples
  const roleText = useMemo(() => {
    const out: Record<string, string> = {};
    if (p) for (const g of rolesByModel(p)) out[g.id] = g.roles.map((r) => t(`roles.${r}` as Key)).join(" · ");
    out[info.embedModel] = t("lib.embedRole");
    return out;
  }, [p, info.embedModel, t]);

  const packed = pack.map((id) => info.catalog.find((c) => same(c.id, id))).filter((c): c is CatalogEntry => !!c);
  // Le modèle d'indexation à part : il ne discute pas, il sert à retrouver (mémoire, dossiers liés).
  const mine = packed.filter((c) => !c.caps.includes("embed"));
  const embedModel = info.catalog.find((c) => same(c.id, info.embedModel));
  const alsoInstalled = info.catalog.filter((c) => c.installed && !inPack(c.id));
  const notCatalog = info.installed.filter((i) => !info.catalog.some((c) => same(i.name, c.id)));
  // Autres modèles : par défaut seulement les vraies alternatives, celles qui passent sur la machine
  // et ne sont pas plus petites que le modèle du quotidien (un plus petit ne ferait pas mieux).
  // Les plus petits et les trop gros restent accessibles derrière « Voir aussi… ».
  const dailySize = info.catalog.find((c) => p && same(c.id, p.daily))?.sizeGb ?? 0;
  const isAlternative = (c: CatalogEntry) => c.machineFit !== "too-big" && c.sizeGb >= dailySize;
  const othersAll = info.catalog.filter((c) => !c.installed && !inPack(c.id) && !c.caps.includes("embed"));
  const hiddenCount = othersAll.filter((c) => !isAlternative(c)).length;
  const others = othersAll
    .filter((c) => showAllOthers || isAlternative(c))
    .filter((c) => !filter || c.caps.includes(filter))
    .sort((a, b) => Number(isAlternative(b)) - Number(isAlternative(a)) || FIT_ORDER[a.machineFit ?? "too-big"] - FIT_ORDER[b.machineFit ?? "too-big"] || b.sizeGb - a.sizeGb); // à étiquette égale, le plus gros (le plus capable) d'abord
  const othersTotal = othersAll.length - hiddenCount;
  const pct = lang === "fr" ? " %" : "%";

  return (
    <>
      <section className="panel">
        <div className="section-head">
          <span className="bullet" /> {t("lib.mine")}
        </div>
        <p className="muted small">{t("lib.mineHelp")}</p>
        <div className="catalog">
          {mine.map((c) => (
            <ModelCard key={c.id} model={c} m={m} roles={roleText[c.id]} />
          ))}
        </div>
      </section>

      {embedModel && (
        <section className="panel">
          <div className="section-head">
            <span className="bullet" /> {t("lib.embed")}
          </div>
          <p className="muted small">{t("lib.embedHelp")}</p>
          <div className="catalog">
            <ModelCard model={embedModel} m={m} />
          </div>
        </section>
      )}

      {(alsoInstalled.length > 0 || notCatalog.length > 0) && (
        <section className="panel">
          <div className="section-head">
            <span className="bullet" /> {t("lib.installed")}
          </div>
          <p className="muted small">{t("lib.installedHelp")}</p>
          <div className="catalog">
            {alsoInstalled.map((c) => (
              <ModelCard key={c.id} model={c} m={m} />
            ))}
          </div>
          {notCatalog.length > 0 && (
            <div className="other-installed">
              {notCatalog.map((x) => (
                <div key={x.name} className="loaded">
                  <code>{x.name}</code>
                  <span className="muted small">
                    {t("lib.notCatalog")} · {x.parameterSize} · {formatBytes(x.size, lang)}
                  </span>
                  <span className="spacer" />
                  <button
                    type="button"
                    className={`icon-btn ${m.armed === x.name ? "danger" : ""}`}
                    onClick={() => m.remove(x.name)}
                    title={m.armed === x.name ? t("common.clickAgainToDelete") : t("common.delete")}
                    aria-label={m.armed === x.name ? t("common.clickAgainToDelete") : t("common.delete")}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {othersAll.length > 0 && (
        <details className="panel others">
          <summary className="section-head">
            <span className="bullet" /> {t("lib.others")} ({showAllOthers ? othersAll.length : othersTotal})
          </summary>
          <p className="muted small">{t("lib.othersHelp")}</p>
          <div className="filters" role="group" aria-label={t("lib.others")}>
            <button type="button" className={`filter ${filter === null ? "active" : ""}`} aria-pressed={filter === null} onClick={() => setFilter(null)}>
              {t("lib.filter.all")}
            </button>
            {FILTERS.map((f) => (
              <button key={f} type="button" className={`filter ${filter === f ? "active" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {t(`cap.${f}` as Key)}
              </button>
            ))}
          </div>
          <div className="catalog">
            {others.map((c) => (
              <ModelCard key={c.id} model={c} m={m} optional />
            ))}
          </div>
          {others.length === 0 && <p className="muted small">{t("lib.othersNone")}</p>}
          {hiddenCount > 0 && (
            <button type="button" className="btn btn-ghost show-more" aria-expanded={showAllOthers} onClick={() => setShowAllOthers((v) => !v)}>
              {showAllOthers ? t("lib.othersLess") : tp("lib.othersMore", hiddenCount)}
            </button>
          )}
        </details>
      )}

      <section className="panel">
        <div className="section-head">
          <span className="bullet" /> {t("models.other")}
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (custom.trim()) void m.pull(custom.trim());
          }}
        >
          <input className="input grow" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={t("models.otherPlaceholder")} />
          <button type="submit" className="btn btn-primary" disabled={!custom.trim()}>
            <Download size={14} /> {t("common.download")}
          </button>
        </form>
        {custom && m.pulls[custom] && !m.pulls[custom].done && (
          <div className="pull">
            <div className="meter">
              <div className="meter-fill" style={{ width: `${m.pulls[custom].percent ?? 0}%` }} />
            </div>
            <div className="meter-legend">
              <span>{m.pulls[custom].error ?? m.pulls[custom].status}</span>
              <span>
                {m.pulls[custom].percent ?? 0}
                {pct}
              </span>
            </div>
          </div>
        )}
        <a className="small linklike" href="https://ollama.com/search" target="_blank" rel="noreferrer noopener">
          {t("models.browse")} <ExternalLink size={11} />
        </a>
      </section>
    </>
  );
}
