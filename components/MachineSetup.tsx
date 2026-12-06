"use client";

import { useEffect, useState } from "react";
import { Check, Cpu, Download, Loader2 } from "lucide-react";
import type { CatalogEntry, ModelsInfo } from "@/lib/client";
import { useT } from "./I18n";

type PresetInfo = { id: string; label: string; gpu: "nvidia" | "apple" | "none"; examples: string[] };
type PullState = { percent?: number; status: string; error?: string; done?: boolean };

/**
 * « Ta machine » (#18, #23) : ce qu'Atelier a détecté, le réglage choisi, les modèles par usage en
 * mots simples, et un bouton pour tout télécharger. Pas de jargon à l'écran.
 */
export function MachineSetup({
  info,
  pulls,
  onPull,
  onChanged,
}: {
  info: ModelsInfo;
  pulls: Record<string, PullState>;
  onPull: (ids: string[]) => void;
  onChanged: () => void;
}) {
  const { t, lang, setLang } = useT();
  const [presets, setPresets] = useState<PresetInfo[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/profile")
      .then((r) => r.json())
      .then((d: { presets: PresetInfo[] }) => setPresets(d.presets))
      .catch(() => {});
  }, []);

  const p = info.profile;
  if (!p) return null;
  const hw = p.hardware;
  const byId = (id: string): CatalogEntry | undefined => info.catalog.find((c) => c.id === id || `${c.id}:latest` === id);
  const isInstalled = (id: string) => !!byId(id)?.installed || info.installed.some((i) => i.name === id || i.name === `${id}:latest`);

  const roles: { key: "roles.daily" | "roles.reasoner" | "roles.coder" | "roles.deep"; id: string }[] = [
    { key: "roles.daily", id: p.daily },
    { key: "roles.reasoner", id: p.modes.reflechi },
    { key: "roles.coder", id: p.modes.code_plus },
    { key: "roles.deep", id: p.modes.deep },
  ];
  const missing = p.pack.filter((id) => !isInstalled(id));
  const missingGb = missing.reduce((n, id) => n + (byId(id)?.sizeGb ?? 0), 0);
  const pulling = missing.some((id) => pulls[id] && !pulls[id].done && !pulls[id].error);

  const choose = async (preset: string | null) => {
    setSaving(true);
    await fetch("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset }) }).catch(() => {});
    setSaving(false);
    onChanged();
  };

  const gpuLine =
    hw.gpu === "nvidia"
      ? t("machine.gpu.nvidia", { name: (hw.gpuName ?? "NVIDIA").replace(/^NVIDIA (GeForce )?/, ""), vram: Math.round(hw.vramGb) })
      : hw.gpu === "apple"
        ? t("machine.gpu.apple", { name: hw.gpuName ?? "Mac", vram: Math.round(hw.vramGb) })
        : t("machine.gpu.none");
  const groups: PresetInfo["gpu"][] = ["nvidia", "apple", "none"];

  return (
    <section className="panel machine">
      <div className="machine-head">
        <b>
          <Cpu size={15} /> {t("machine.title")}
        </b>
        <label className="machine-lang">
          <span className="muted small">{t("lang.label")}</span>
          <select value={lang} onChange={(e) => setLang(e.target.value as "fr" | "en")}>
            <option value="fr">{t("lang.fr")}</option>
            <option value="en">{t("lang.en")}</option>
          </select>
        </label>
      </div>
      <p className="small">
        {gpuLine}
        <br />
        <span className="muted">{t("machine.ram", { ram: Math.round(hw.ramGb) })}</span>
      </p>

      <label className="field">
        <span>{t("machine.setup")}</span>
        <select value={p.forced ? p.preset : ""} onChange={(e) => choose(e.target.value || null)} disabled={saving}>
          <option value="">{t("machine.setup.auto", { tier: p.forced ? "" : p.tier }).replace(" ()", "")}</option>
          {groups.map((g) => (
            <optgroup key={g} label={t(`machine.group.${g}`)}>
              {presets
                .filter((x) => x.gpu === g)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="muted small">{p.forced ? t("machine.setup.forced", { tier: p.tier }) : t("machine.setup.help")}</p>

      <div className="section-head small">{t("roles.title")}</div>
      <ul className="roles">
        {roles.map((r, i) => {
          const same = i > 0 && r.id === roles[0].id;
          const ok = isInstalled(r.id);
          return (
            <li key={r.key}>
              <span className="grow">{t(r.key)}</span>
              <span className={same ? "muted small" : "small"}>{same ? t("roles.same") : (byId(r.id)?.label ?? r.id)}</span>
              {!same && <span className={`chip ${ok ? "chip-ok" : "chip-warn"}`}>{ok ? t("roles.installed") : t("roles.missing")}</span>}
            </li>
          );
        })}
      </ul>

      {p.notes.length > 0 && (
        <ul className="machine-notes muted small">
          {p.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      {missing.length > 0 ? (
        <button type="button" className="btn btn-primary" onClick={() => onPull(missing)} disabled={pulling}>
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
