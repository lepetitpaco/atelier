"use client";

import { AlertTriangle, Check, Download, HardDrive, Loader2, Rocket, Trash2 } from "lucide-react";
import type { CatalogEntry, MachineFit } from "@/lib/client";
import { modeLabel, modelBlurb, type Key } from "@/lib/i18n";
import { useT } from "./I18n";
import type { ModelsState } from "./useModels";

/** Étiquette « tient / déborde / trop gros » pour cette machine (#24), calculée par lib/profiles.ts. */
export function FitChip({ fit, gpu }: { fit: MachineFit | null; gpu: "nvidia" | "apple" | "none" }) {
  const { t } = useT();
  if (!fit) return null;
  const cls = fit === "whole" ? "chip-ok" : fit === "spill" ? "chip-mid" : "chip-warn";
  return <span className={`chip ${cls}`}>{t((fit === "whole" ? `fit.whole.${gpu}` : `fit.${fit}`) as Key)}</span>;
}

/** Un modèle du catalogue : présentation, étiquette pour la machine, usages, télécharger / charger / supprimer. */
/** optional : carte de « Essayer d'autres modèles », bouton discret et mention « en option » pour ne pas pousser au téléchargement. */
export function ModelCard({ model, m, roles, optional }: { model: CatalogEntry; m: ModelsState; roles?: string; optional?: boolean }) {
  const { t, lang } = useT();
  const info = m.info!;
  const gpu = info.profile?.hardware.gpu ?? "nvidia";
  const p = m.pulls[model.id];
  const pulling = p && !p.done && !p.error;
  const isLoaded = info.loaded.some((l) => l.name === model.id || l.name === `${model.id}:latest`);
  const pct = lang === "fr" ? " %" : "%";
  const embed = model.caps.includes("embed");
  // Recommander et rendre le choix clair (#27) : à quoi on le suggère, pour quelle machine, et un mot
  // honnête quand il n'irait pas bien sur celle-ci. Jamais d'interdiction : chacun choisit.
  const suggested = (model.suggested ?? []).map((id) => info.modes.find((x) => x.id === id)).filter((x) => !!x).map((x) => modeLabel(x!, lang));
  const suits = [
    model.suits?.nvidia !== undefined ? t("suits.nvidia", { n: model.suits.nvidia }) : null,
    model.suits?.apple !== undefined ? t("suits.apple", { n: model.suits.apple }) : null,
  ].filter(Boolean);
  const daily = info.profile ? info.catalog.find((c) => c.id === info.profile!.daily) : undefined;
  const warn = model.installed || embed
    ? null
    : model.machineFit === "too-big"
      ? t("warn.tooBig")
      : model.machineFit === "slow"
        ? t("warn.slow")
        : daily && daily.id !== model.id && model.sizeGb < daily.sizeGb && !(model.suggested ?? []).some((x) => x === "code_plus" || x === "deep")
          ? t("warn.weaker", { name: daily.label })
          : null;
  return (
    <article className={`model-card ${model.installed ? "installed" : ""} ${model.machineFit === "too-big" ? "dim" : ""}`}>
      <header>
        <div>
          <b>{model.label}</b>
          <span className="muted small"> · {model.vendor}</span>
        </div>
        <FitChip fit={model.machineFit} gpu={gpu} />
      </header>
      {roles && <div className="model-roles small">{roles}</div>}
      {!roles && suggested.length > 0 && <div className="model-suggested small">{t("suggested.for", { modes: suggested.join(" · ") })}</div>}
      <div className="model-meta">
        <span>
          <HardDrive size={12} /> {t("unit.gb", { n: model.sizeGb })}
        </span>
        <span>{model.params}</span>
      </div>
      <div className="caps">
        {model.caps.map((c) => (
          <span key={c} className="cap">
            {t(`cap.${c}` as Key)}
          </span>
        ))}
      </div>
      <p className="model-blurb">{modelBlurb(model, lang)}</p>
      {!embed && (suits.length > 0 || model.suits?.nvidiaSpill !== undefined) && (
        <p className="model-suits small muted">
          {suits.length > 0 ? t("suits.whole", { list: suits.join(" · ") }) : t("suits.none")}
          {model.suits?.nvidiaSpill !== undefined && <> {t("suits.spill", { n: model.suits.nvidiaSpill })}</>}
        </p>
      )}
      {warn && (
        <p className="model-warn small">
          <AlertTriangle size={13} aria-hidden /> {warn}
        </p>
      )}
      <code className="model-tag">{model.id}</code>
      {pulling && (
        <div className="pull">
          <div className="meter">
            <div className="meter-fill" style={{ width: `${p.percent ?? 0}%` }} />
          </div>
          <div className="meter-legend">
            <span>{p.status}</span>
            <span>
              {p.percent ?? 0}
              {pct}
            </span>
          </div>
        </div>
      )}
      {p?.error && <div className="small warn">{p.error}</div>}
      <footer>
        {model.installed ? (
          <>
            <span className="ok small">
              <Check size={13} /> {t("common.installed")}
            </span>
            <span className="spacer" />
            {!model.caps.includes("embed") && (
              <button type="button" className="btn btn-ghost small" onClick={() => m.warm(model.id)} disabled={m.busy === model.id || isLoaded}>
                {m.busy === model.id ? <Loader2 size={13} className="spin" /> : <Rocket size={13} />} {isLoaded ? t("models.inMemory") : t("models.load")}
              </button>
            )}
            {/* Le modèle d'indexation ne se supprime pas d'ici : sans lui, mémoire et dossiers liés ne retrouvent plus rien. */}
            {!embed && (
              <button
                type="button"
                className={`icon-btn ${m.armed === model.id ? "danger" : ""}`}
                title={m.armed === model.id ? t("common.clickAgainToDelete") : t("common.delete")}
                aria-label={m.armed === model.id ? t("common.clickAgainToDelete") : t("common.delete")}
                onClick={() => m.remove(model.id)}
              >
                <Trash2 size={14} />
              </button>
            )}
          </>
        ) : (
          <>
          {optional && <span className="muted small">{t("lib.optional")}</span>}
          {optional && <span className="spacer" />}
          <button type="button" className={`btn small ${optional || model.machineFit === "too-big" ? "btn-ghost" : "btn-primary"}`} onClick={() => m.pull(model.id)} disabled={!!pulling}>
            {pulling ? <Loader2 size={13} className="spin" /> : <Download size={13} />} {pulling ? t("models.downloading") : t("models.downloadSize", { size: model.sizeGb })}
          </button>
          </>
        )}
      </footer>
    </article>
  );
}
