"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Download, Loader2, RotateCcw } from "lucide-react";
import type { CatalogEntry, PresetInfo } from "@/lib/client";
import type { Key } from "@/lib/i18n";
import { rolesByModel } from "@/lib/profiles";
import { useT } from "./I18n";
import type { ModelsState } from "./useModels";

/** Nom d'un réglage dans la langue choisie. */
export const presetName = (p: Pick<PresetInfo, "label" | "labelEn">, lang: "fr" | "en") => (lang === "en" ? p.labelEn : p.label);

/** Une ligne lisible sur la carte graphique (ou son absence). */
export function useMachineLine() {
  const { t } = useT();
  return (hw: { gpu: "nvidia" | "apple" | "none"; gpuName?: string; vramGb: number }) =>
    hw.gpu === "nvidia"
      ? t("machine.gpu.nvidia", { name: (hw.gpuName ?? "NVIDIA").replace(/^NVIDIA (GeForce )?/, ""), vram: Math.round(hw.vramGb) })
      : hw.gpu === "apple"
        ? t("machine.gpu.apple", { name: hw.gpuName ?? "Mac", vram: Math.round(hw.vramGb) })
        : t("machine.gpu.none");
}

/**
 * « Ta machine » (#18, #24) : ce qu'Atelier a détecté, le réglage (recommandé en tête, même famille de
 * machine d'abord, les autres à part avec un avertissement), les modèles regroupés avec leurs usages, et
 * un bouton pour tout télécharger. Pas de jargon à l'écran.
 */
export function MachineSetup({ m }: { m: ModelsState }) {
  const { t, lang } = useT();
  const machineLine = useMachineLine();
  const [presets, setPresets] = useState<PresetInfo[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/profile")
      .then((r) => r.json())
      .then((d: { presets: PresetInfo[] }) => setPresets(d.presets))
      .catch(() => {});
  }, []);

  const info = m.info;
  const p = info?.profile;
  if (!info || !p) return null;
  const hw = p.hardware;
  const byId = (id: string): CatalogEntry | undefined => info.catalog.find((c) => c.id === id || `${c.id}:latest` === id);
  const isInstalled = (id: string) => !!byId(id)?.installed || info.installed.some((i) => i.name === id || i.name === `${id}:latest`);

  const groups = rolesByModel(p);
  const missing = p.pack.filter((id) => !isInstalled(id));
  const missingGb = missing.reduce((n, id) => n + (byId(id)?.sizeGb ?? 0), 0);
  const pulling = missing.some((id) => m.pulls[id] && !m.pulls[id].done && !m.pulls[id].error);

  const current = presets.find((x) => x.id === p.preset);
  const otherFamily = p.forced && current && current.gpu !== hw.gpu;
  const tierName = lang === "en" ? p.tierEn : p.tier;

  const choose = async (preset: string | null) => {
    setSaving(true);
    await fetch("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset }) }).catch(() => {});
    setSaving(false);
    m.load();
  };

  return (
    <section className="panel machine">
      <p className="small">
        {machineLine(hw)}
        <br />
        <span className="muted">{t("machine.ram", { ram: Math.round(hw.ramGb) })}</span>
      </p>

      <label className="field">
        <span>{t("machine.setup")}</span>
        <select value={p.forced ? p.preset : ""} onChange={(e) => choose(e.target.value || null)} disabled={saving}>
          <option value="">{t("machine.setup.auto", { tier: p.forced ? "" : tierName }).replace(" ()", "")}</option>
          <optgroup label={t(`machine.group.${hw.gpu}`)}>
            {presets
              .filter((x) => x.gpu === hw.gpu)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {presetName(x, lang)}
                </option>
              ))}
          </optgroup>
          <optgroup label={t("machine.setup.otherFamily")}>
            {presets
              .filter((x) => x.gpu !== hw.gpu)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {presetName(x, lang)}
                </option>
              ))}
          </optgroup>
        </select>
      </label>

      {otherFamily ? (
        <div className="banner banner-warn small machine-warn" role="status">
          <AlertTriangle size={15} />
          <span className="grow">{t("machine.setup.warnOther", { family: t(`machine.family.${current.gpu}`) })}</span>
        </div>
      ) : (
        <p className="muted small">{p.forced ? t("machine.setup.forced", { tier: tierName }) : t("machine.setup.help")}</p>
      )}
      {p.forced && (
        <button type="button" className="btn btn-ghost small" onClick={() => choose(null)} disabled={saving}>
          <RotateCcw size={13} /> {t("machine.setup.backAuto")}
        </button>
      )}

      <div className="section-head small">{t("roles.title")}</div>
      <ul className="roles">
        {groups.map((g) => {
          const ok = isInstalled(g.id);
          const pl = m.pulls[g.id];
          const dl = pl && !pl.done && !pl.error;
          return (
            <li key={g.id}>
              <div className="grow">
                <b>{byId(g.id)?.label ?? g.id}</b>
                <div className="muted small">{g.roles.map((r) => t(`roles.${r}` as Key)).join(" · ")}</div>
              </div>
              <span className={`chip ${ok ? "chip-ok" : "chip-warn"}`}>
                {ok ? t("roles.installed") : dl ? `${pl.percent ?? 0}${lang === "fr" ? " %" : "%"}` : t("roles.missing")}
              </span>
            </li>
          );
        })}
        {/* Le modèle d'indexation (#26) : une pièce du moteur, pas un modèle de discussion. Téléchargé avec le reste. */}
        <li className="embed-line">
          <div className="grow">
            <b>{t("machine.embed")}</b>
            <div className="muted small">{t("machine.embedHelp")}</div>
          </div>
          <span className={`chip ${isInstalled(info.embedModel) ? "chip-ok" : "chip-warn"}`}>{isInstalled(info.embedModel) ? t("roles.installed") : t("roles.missing")}</span>
        </li>
      </ul>

      {p.notes.length > 0 && (
        <ul className="machine-notes muted small">
          {p.notes.map((n) => (
            <li key={n.key}>{t(`note.${n.key}` as Key, n.vars)}</li>
          ))}
        </ul>
      )}

      {missing.length > 0 ? (
        <button type="button" className="btn btn-primary" onClick={async () => {
            for (const id of missing) await m.pull(id); // l'un après l'autre : pas quatre gros téléchargements à la fois
          }} disabled={pulling}>
          {pulling ? <Loader2 size={15} className="spin" /> : <Download size={15} />}{" "}
          {pulling ? t("pack.downloading") : t("pack.download", { size: missingGb.toFixed(0) })}
        </button>
      ) : (
        <p className="small ok">
          <Check size={13} /> {t("pack.ready")}
        </p>
      )}
    </section>
  );
}
