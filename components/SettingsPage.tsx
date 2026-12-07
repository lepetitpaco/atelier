"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Boxes, Cpu, Download, ExternalLink, Languages, RotateCcw, SlidersHorizontal, Trash2 } from "lucide-react";
import type { Capability, Mode } from "@/lib/catalog";
import { formatBytes, type CatalogEntry, type MachineFit } from "@/lib/client";
import { modeHint, modeLabel, type Key } from "@/lib/i18n";
import { planModels, sameName } from "@/lib/modelplan";
import { MODE_ICONS } from "./icons";
import { useT } from "./I18n";
import { MachineSetup } from "./MachineSetup";
import { PasswordPanel } from "./PasswordPanel";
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
              {tab === "general" && <PasswordPanel />}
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
      <p className="muted small">{t("modes.help")}</p>
      <div className="modes-table">
        {info.modes.map((mode: Mode) => {
          const Icon = MODE_ICONS[mode.icon];
          // Recommander et rendre le choix clair (#27) : le recommandé pour la machine, puis ceux suggérés pour
          // ce mode, puis tout le reste. Chacun choisit ; rien n'est retiré de la liste.
          const rec = info.profile?.modes[mode.id as keyof NonNullable<typeof info.profile>["modes"]];
          const chat = info.catalog.filter((c) => !c.caps.includes("embed"));
          const label = (id: string) => chat.find((c) => sameName(c.id, id))?.label ?? id;
          // Suggérés ET raisonnables sur cette machine : ni trop gros, ni très lents, ni plus faibles que le modèle du quotidien.
          const dailyGb = info.profile ? (chat.find((c) => sameName(c.id, info.profile!.daily))?.sizeGb ?? 0) : 0;
          const suggestedIds = chat
            .filter((c) => c.suggested?.includes(mode.id) && (c.machineFit === "whole" || c.machineFit === "spill") && c.sizeGb >= dailyGb && !(rec && sameName(c.id, rec)))
            .map((c) => c.id);
          const taken = new Set([rec, ...suggestedIds].filter(Boolean).map((x) => x!));
          const rest = [...new Set([mode.model, ...chatModels.map((c) => c.name), ...chat.map((c) => c.id)])].filter((o) => ![...taken].some((x) => sameName(x, o)));
          const opt = (o: string) => (
            <option key={o} value={o}>
              {label(o)}
              {has(o) ? "" : t("models.toDownloadSuffix")}
            </option>
          );
          return (
            <div key={mode.id} className="mode-row">
              <Icon size={16} className="mode-row-icon" />
              <div className="mode-row-label">
                <b>{modeLabel(mode, lang)}</b>
                <small>{modeHint(mode, lang)}</small>
              </div>
              <select value={mode.model} onChange={(e) => m.setMode(mode.id, { model: e.target.value })} aria-label={modeLabel(mode, lang)}>
                {rec && <optgroup label={t("modes.group.recommended")}>{opt(rec)}</optgroup>}
                {suggestedIds.length > 0 && <optgroup label={t("modes.group.suggested")}>{suggestedIds.map(opt)}</optgroup>}
                {rest.length > 0 && <optgroup label={t("modes.group.others")}>{rest.map(opt)}</optgroup>}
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

/**
 * Onglet Modèles (#26), organisé autour de ce qu'il y a à faire : ce qui sert, ce qui manque, ce qui ne sert
 * plus (avec la place libérée), puis en option d'autres modèles. Le modèle d'indexation n'y figure pas :
 * il ne discute pas, il est dans Ta machine.
 */
function ModelsTab({ m }: { m: ModelsState }) {
  const { t, tp, lang } = useT();
  const info = m.info!;
  const p = info.profile;
  const [filter, setFilter] = useState<Capability | null>(null);
  const [custom, setCustom] = useState("");
  const [showAllOthers, setShowAllOthers] = useState(false);

  const plan = useMemo(() => planModels({ installed: info.installed, modes: info.modes, embed: info.embedModel }), [info]);
  const entry = (id: string) => info.catalog.find((c) => sameName(c.id, id));
  const modeNames = (ids: string[]) => ids.map((id) => info.modes.find((x) => x.id === id)).filter((x): x is Mode => !!x).map((x) => modeLabel(x, lang)).join(" · ");
  const needed = (id: string) => [...plan.used, ...plan.missing].some((u) => sameName(u.id, id)) || sameName(id, info.embedModel);
  const missingGb = plan.missing.reduce((n, u) => n + (entry(u.id)?.sizeGb ?? 0), 0);
  const pullingMissing = plan.missing.some((u) => m.pulls[u.id] && !m.pulls[u.id].done && !m.pulls[u.id].error);
  const unusedBytes = plan.unused.reduce((n, u) => n + u.bytes, 0);

  // Essayer d'autres modèles : par défaut seulement les vraies alternatives, celles qui passent sur la machine
  // et ne sont pas plus petites que le modèle du quotidien (un plus petit ne ferait pas mieux).
  // Les plus petits et les trop gros restent accessibles derrière « Voir aussi… ».
  const dailySize = (p && entry(p.daily)?.sizeGb) ?? 0;
  const isAlternative = (c: CatalogEntry) => c.machineFit !== "too-big" && c.sizeGb >= dailySize;
  const othersAll = info.catalog.filter((c) => !c.installed && !needed(c.id) && !c.caps.includes("embed"));
  const hiddenCount = othersAll.filter((c) => !isAlternative(c)).length;
  const others = othersAll
    .filter((c) => showAllOthers || isAlternative(c))
    .filter((c) => !filter || c.caps.includes(filter))
    .sort((a, b) => Number(isAlternative(b)) - Number(isAlternative(a)) || FIT_ORDER[a.machineFit ?? "too-big"] - FIT_ORDER[b.machineFit ?? "too-big"] || b.sizeGb - a.sizeGb); // à étiquette égale, le plus gros (le plus capable) d'abord
  const othersTotal = othersAll.length - hiddenCount;
  const pct = lang === "fr" ? " %" : "%";

  return (
    <>
      <p className="muted small">{t("lib.about")}</p>

      <section className="panel">
        <div className="section-head">
          <span className="bullet" /> {t("lib.used")}
        </div>
        <p className="muted small">{t("lib.usedHelp")}</p>
        <div className="catalog">
          {plan.used.map((u) => {
            const c = entry(u.id);
            return c ? (
              <ModelCard key={u.id} model={c} m={m} roles={modeNames(u.modes)} />
            ) : (
              <div key={u.id} className="loaded">
                <code>{u.id}</code>
                <span className="muted small">{modeNames(u.modes)}</span>
              </div>
            );
          })}
        </div>
        {plan.used.length === 0 && <p className="muted small">{t("lib.usedNone")}</p>}
      </section>

      {plan.missing.length > 0 && (
        <section className="panel">
          <div className="section-head">
            <span className="bullet" /> {t("lib.missing")}
          </div>
          <p className="muted small">{t("lib.missingHelp")}</p>
          <div className="catalog">
            {plan.missing.map((u) => {
              const c = entry(u.id);
              return c ? (
                <ModelCard key={u.id} model={c} m={m} roles={modeNames(u.modes)} />
              ) : (
                <div key={u.id} className="loaded">
                  <code>{u.id}</code>
                  <span className="muted small">{modeNames(u.modes)}</span>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pullingMissing}
            onClick={async () => {
              for (const u of plan.missing) await m.pull(u.id); // l'un après l'autre
            }}
          >
            <Download size={15} /> {pullingMissing ? t("pack.downloading") : t("pack.download", { size: missingGb.toFixed(0) })}
          </button>
        </section>
      )}

      {plan.unused.length > 0 && (
        <section className="panel">
          <div className="section-head">
            <span className="bullet" /> {t("lib.unused")}
          </div>
          <p className="muted small">{t("lib.unusedHelp")}</p>
          <div className="other-installed">
            {plan.unused.map((u) => (
              <div key={u.id} className="loaded unused-row">
                <div className="grow">
                  <b>{entry(u.id)?.label ?? u.id}</b>
                  <div className="muted small">
                    <code>{u.id}</code> · {formatBytes(u.bytes, lang)}
                  </div>
                </div>
                <select
                  className="use-for"
                  value=""
                  aria-label={`${t("lib.useFor")} ${entry(u.id)?.label ?? u.id}`}
                  onChange={(e) => e.target.value && m.setMode(e.target.value, { model: u.id })}
                >
                  <option value="">{t("lib.useFor")}</option>
                  {info.modes.map((x) => (
                    <option key={x.id} value={x.id}>
                      {modeLabel(x, lang)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`btn small ${m.armed === u.id ? "btn-danger" : "btn-ghost"}`}
                  onClick={() => m.remove(u.id)}
                  disabled={m.armed === "*"}
                >
                  <Trash2 size={13} /> {m.armed === u.id ? t("common.clickAgainToDelete") : t("lib.free", { size: formatBytes(u.bytes, lang) })}
                </button>
              </div>
            ))}
          </div>
          {plan.unused.length > 1 && (
            <button type="button" className={`btn ${m.armed === "*" ? "btn-danger" : "btn-ghost"}`} onClick={() => m.removeMany(plan.unused.map((u) => u.id))}>
              <Trash2 size={14} /> {m.armed === "*" ? t("common.clickAgainToDelete") : t("lib.freeAll", { size: formatBytes(unusedBytes, lang) })}
            </button>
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
