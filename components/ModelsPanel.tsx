"use client";

import { ArrowRight, Cpu, Download, Gauge, HardDrive, Loader2, X } from "lucide-react";
import { formatBytes } from "@/lib/client";
import { planModels } from "@/lib/modelplan";
import { useT } from "./I18n";
import { useMachineLine } from "./MachineSetup";
import { useModels } from "./useModels";

/**
 * Panneau « coup d'œil » (#24) : mémoire graphique, modèles chargés (décharger), téléchargements en
 * cours, la machine en une ligne, et le lien vers la page Réglages où tout se règle.
 */
export function ModelsPanel({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const { t, lang } = useT();
  const m = useModels(open, onChanged);
  const machineLine = useMachineLine();
  const info = m.info;
  const pct = lang === "fr" ? " %" : "%";
  const gpu = info?.gpu;
  const vramPct = gpu ? Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100) : 0;
  const p = info?.profile;
  const missing = p ? p.pack.filter((id) => !info!.installed.some((i) => i.name === id || i.name === `${id}:latest`)) : [];
  // Atelier propose de lui-même de faire de la place (#26) quand des modèles ne servent à aucun mode.
  const unusedBytes = info ? planModels({ installed: info.installed, modes: info.modes, embed: info.embedModel }).unused.reduce((n, u) => n + u.bytes, 0) : 0;

  return (
    <aside className={`drawer ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="drawer-head">
        <h2>
          <Cpu size={16} /> {t("models.title")}
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t("common.close")}>
          <X size={18} />
        </button>
      </div>

      {m.err && <div className="banner banner-error small">{m.err}</div>}
      {!info && !m.err && <div className="loading-line">{t("models.loading")}</div>}

      {info && (
        <div className="drawer-body">
          <section className="panel panel-gpu">
            <div className="section-head">
              <span className="bullet" /> {p?.hardware.gpu === "none" ? t("settings.tab.machine") : "GPU"}
            </div>
            {gpu ? (
              <>
                <div className="gpu-name">
                  {gpu.name}{" "}
                  <span className="muted small">
                    · {gpu.driver ? `${t("models.driver", { v: gpu.driver })} · ` : ""}
                    {gpu.temperature ? `${gpu.temperature}°C · ` : ""}
                    {gpu.utilization}
                    {pct}
                  </span>
                </div>
                <div className="meter">
                  <div className="meter-fill" style={{ width: `${vramPct}%` }} />
                </div>
                <div className="meter-legend">
                  <span>{t("models.vram", { used: (gpu.vramUsedMb / 1024).toFixed(1), total: (gpu.vramTotalMb / 1024).toFixed(1) })}</span>
                  <span>
                    {vramPct}
                    {pct}
                  </span>
                </div>
              </>
            ) : p?.hardware.gpu === "nvidia" ? (
              <div className="banner banner-error small">{t("models.noGpu")}</div>
            ) : p ? (
              <p className="small">{machineLine(p.hardware)}</p>
            ) : null}
            <div className="loaded-list">
              {info.loaded.length === 0 && <p className="muted small">{t("models.noneLoaded")}</p>}
              {info.loaded.map((l) => (
                <div key={l.name} className="loaded">
                  <Gauge size={14} />
                  <code>{l.name}</code>
                  <span className="muted small">{formatBytes(l.size, lang)}</span>
                  <span className="spacer" />
                  <span className={`chip ${l.gpuPercent >= 100 ? "chip-ok" : l.gpuPercent > 0 ? "chip-mid" : "chip-warn"}`}>
                    {l.gpuPercent >= 100 ? t("common.gpuFull") : l.gpuPercent > 0 ? t("models.gpuPartial", { n: l.gpuPercent }) : t("models.cpu")}
                  </span>
                  <button type="button" className="icon-btn" title={t("models.unload")} aria-label={t("models.unload")} onClick={() => m.unload(l.name)} disabled={m.busy === l.name}>
                    {m.busy === l.name ? <Loader2 size={13} className="spin" /> : <X size={13} />}
                  </button>
                </div>
              ))}
            </div>
          </section>

          {m.pulling.length > 0 && (
            <section className="panel">
              <div className="section-head">
                <span className="bullet" /> {t("panel.downloads")}
              </div>
              {m.pulling.map(([name, s]) => (
                <div key={name} className="pull">
                  <div className="meter-legend">
                    <code>{name}</code>
                    <span>
                      {s.percent ?? 0}
                      {pct}
                    </span>
                  </div>
                  <div className="meter">
                    <div className="meter-fill" style={{ width: `${s.percent ?? 0}%` }} />
                  </div>
                </div>
              ))}
            </section>
          )}

          {unusedBytes > 0 && (
            <a className="banner small unused-banner" href="/settings?tab=models">
              <HardDrive size={14} />
              <span className="grow">{t("panel.unused", { size: formatBytes(unusedBytes, lang) })}</span>
              <span className="linklike">
                {t("panel.unusedLink")} <ArrowRight size={13} />
              </span>
            </a>
          )}

          {p && (
            <section className="panel">
              <p className="small">{t("panel.machine", { machine: machineLine(p.hardware), tier: lang === "en" ? p.tierEn : p.tier })}</p>
              <div className="row">
                {missing.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={m.pulling.length > 0}
                    onClick={async () => {
                      for (const id of missing) await m.pull(id); // l'un après l'autre
                    }}
                  >
                    <Download size={15} /> {t("pack.download", { size: missing.reduce((n, id) => n + (info.catalog.find((c) => c.id === id)?.sizeGb ?? 0), 0).toFixed(0) })}
                  </button>
                )}
                <a className={`btn ${missing.length > 0 ? "btn-ghost" : "btn-primary"}`} href="/settings?tab=machine">
                  {t("settings.open")} <ArrowRight size={15} />
                </a>
              </div>
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
