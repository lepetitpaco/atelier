"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Cpu, Download, ExternalLink, Gauge, HardDrive, Loader2, RotateCcw, Rocket, Trash2, X } from "lucide-react";
import type { Capability, Mode } from "@/lib/catalog";
import { api, formatBytes, pullModel, type ModelsInfo } from "@/lib/client";
import { MODE_ICONS } from "./icons";

type PullState = { percent?: number; status: string; error?: string; done?: boolean };

const CAP_LABEL: Record<Capability, string> = { tools: "outils", thinking: "réflexion", vision: "vision", code: "code", embed: "embeddings" };

export function ModelsPanel({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [info, setInfo] = useState<ModelsInfo | null>(null);
  const [pulls, setPulls] = useState<Record<string, PullState>>({});
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .models()
      .then((i) => {
        setInfo(i);
        setErr(null);
      })
      .catch((e) => setErr((e as Error).message));
  }, []);

  useEffect(() => {
    if (!open) return;
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [open, load]);

  // Flux de progression déjà ouverts (un seul par modèle)
  const attached = useRef(new Set<string>());

  const pull = useCallback(
    async (name: string) => {
      if (attached.current.has(name)) return;
      attached.current.add(name);
      setPulls((p) => ({ ...p, [name]: { status: "démarrage…", percent: p[name]?.percent ?? 0 } }));
      try {
        await pullModel(name, (e) => {
          if (e.type === "progress") setPulls((p) => ({ ...p, [name]: { status: e.status, percent: e.percent ?? p[name]?.percent } }));
          else if (e.type === "error") setPulls((p) => ({ ...p, [name]: { status: "erreur", error: e.message } }));
          else if (e.type === "done") setPulls((p) => ({ ...p, [name]: { status: "installé", percent: 100, done: true } }));
        });
      } catch (e) {
        setPulls((p) => ({ ...p, [name]: { status: "erreur", error: (e as Error).message } }));
      }
      attached.current.delete(name);
      load();
      onChanged();
    },
    [load, onChanged],
  );

  // Téléchargements lancés avant (autre onglet, ou repris après un redémarrage) : on s'y rattache.
  useEffect(() => {
    if (!open) return;
    api
      .pulls()
      .then(({ pulls: jobs }) => jobs.filter((j) => j.state === "running").forEach((j) => void pull(j.name)))
      .catch(() => {});
  }, [open, pull]);

  const pullRecommended = async () => {
    if (!info) return;
    for (const m of info.catalog.filter((c) => c.recommended && !c.installed)) await pull(m.id);
  };

  const remove = async (name: string) => {
    if (armed !== name) {
      setArmed(name);
      setTimeout(() => setArmed((a) => (a === name ? null : a)), 3000);
      return;
    }
    setArmed(null);
    try {
      await api.deleteModel(name);
    } catch (e) {
      setErr((e as Error).message);
    }
    load();
    onChanged();
  };

  const warm = async (name: string) => {
    setBusy(name);
    try {
      const r = await api.warmup(name);
      if (r.state === "error") setErr(r.error ?? "Chargement impossible");
    } finally {
      setBusy(null);
      load();
    }
  };

  const unloadModel = async (name: string) => {
    setBusy(name);
    try {
      await api.unload(name);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      load();
    }
  };

  const setMode = async (id: string, patch: { model?: string; think?: boolean }) => {
    const r = await api.setMode(id, patch);
    setInfo((i) => (i ? { ...i, modes: r.modes } : i));
    onChanged();
  };

  const chatModels = info ? info.installed.filter((m) => !/embed/i.test(m.name)) : [];
  const gpu = info?.gpu;
  const vramPct = gpu ? Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100) : 0;
  const otherInstalled = info ? info.installed.filter((m) => !info.catalog.some((c) => c.id === m.name || `${c.id}:latest` === m.name)) : [];
  const missingRecommended = info?.catalog.filter((c) => c.recommended && !c.installed) ?? [];

  return (
    <aside className={`drawer drawer-wide ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="drawer-head">
        <h2>
          <Cpu size={16} /> Modèles
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>
      </div>

      {err && <div className="banner banner-error small">{err}</div>}
      {!info && !err && <div className="loading-line">chargement…</div>}

      {info && (
        <div className="drawer-body">
          {/* ── GPU ─────────────────────────────────────────── */}
          <section className="panel panel-gpu">
            <div className="section-head">
              <span className="bullet" /> GPU
            </div>
            {gpu ? (
              <>
                <div className="gpu-name">
                  {gpu.name} <span className="muted small">· pilote {gpu.driver} · {gpu.temperature}°C · {gpu.utilization} %</span>
                </div>
                <div className="meter">
                  <div className="meter-fill" style={{ width: `${vramPct}%` }} />
                </div>
                <div className="meter-legend">
                  <span>
                    VRAM {(gpu.vramUsedMb / 1024).toFixed(1)} / {(gpu.vramTotalMb / 1024).toFixed(1)} Go
                  </span>
                  <span>{vramPct} %</span>
                </div>
              </>
            ) : (
              <div className="banner banner-error small">Aucun GPU visible : les modèles tourneraient sur le CPU.</div>
            )}
            <div className="loaded-list">
              {info.loaded.length === 0 && <p className="muted small">Aucun modèle en mémoire pour l&apos;instant.</p>}
              {info.loaded.map((l) => (
                <div key={l.name} className="loaded">
                  <Gauge size={14} />
                  <code>{l.name}</code>
                  <span className="muted small">{formatBytes(l.size)}</span>
                  <span className="spacer" />
                  <span className={`chip ${l.gpuPercent >= 100 ? "chip-ok" : l.gpuPercent > 0 ? "chip-mid" : "chip-warn"}`}>
                    {l.gpuPercent >= 100 ? "100 % GPU" : l.gpuPercent > 0 ? `${l.gpuPercent} % GPU · reste en RAM` : "CPU !"}
                  </span>
                  <button type="button" className="icon-btn" title="Décharger : libère la VRAM" onClick={() => unloadModel(l.name)} disabled={busy === l.name}>
                    {busy === l.name ? <Loader2 size={13} className="spin" /> : <X size={13} />}
                  </button>
                </div>
              ))}
            </div>
            {info.profile && (
              <div className="profile-line small">
                <b>Profil {info.profile.tier}</b>
                <span className="muted">
                  {" "}
                  · {info.profile.hardware.ramGb.toFixed(0)} Go de RAM pour les modèles
                  {info.profile.cards.length > 0 && ` · comme ${info.profile.cards.slice(0, 3).join(", ")}${info.profile.cards.length > 3 ? "…" : ""}`}
                </span>
                {info.profile.notes.map((n) => (
                  <div key={n} className="muted">
                    {n}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ── Pack recommandé ──────────────────────────────── */}
          {missingRecommended.length > 0 && (
            <section className="panel panel-cta">
              <div>
                <b>Pack recommandé pour cette machine</b>
                <p className="muted small">
                  {missingRecommended.map((m) => m.label).join(" · ")} ({missingRecommended.reduce((n, m) => n + m.sizeGb, 0).toFixed(1)} Go à télécharger). Choisi
                  selon le profil : le modèle du quotidien tient entier en VRAM, les gros modèles débordent en RAM.
                </p>
              </div>
              <button type="button" className="btn btn-primary" onClick={pullRecommended} disabled={missingRecommended.some((m) => pulls[m.id] && !pulls[m.id].done && !pulls[m.id].error)}>
                <Download size={15} /> Tout installer
              </button>
            </section>
          )}

          {/* ── Modes ───────────────────────────────────────── */}
          <section className="panel">
            <div className="section-head">
              <span className="bullet" /> Modes · quel modèle pour quel usage
              <span className="spacer" />
              <button type="button" className="btn btn-ghost small" onClick={() => api.resetModes().then((r) => setInfo((i) => (i ? { ...i, modes: r.modes } : i)))}>
                <RotateCcw size={13} /> recommandés
              </button>
            </div>
            <div className="modes-table">
              {info.modes.map((m: Mode) => {
                const Icon = MODE_ICONS[m.icon];
                const options = new Set([m.model, ...chatModels.map((c) => c.name), ...info.catalog.filter((c) => !c.caps.includes("embed")).map((c) => c.id)]);
                const installed = chatModels.some((c) => c.name === m.model || c.name === `${m.model}:latest`);
                return (
                  <div key={m.id} className="mode-row">
                    <Icon size={16} className="mode-row-icon" />
                    <div className="mode-row-label">
                      <b>{m.label}</b>
                      <small>{m.hint}</small>
                    </div>
                    <select value={m.model} onChange={(e) => setMode(m.id, { model: e.target.value })}>
                      {[...options].map((o) => (
                        <option key={o} value={o}>
                          {o}
                          {chatModels.some((c) => c.name === o || c.name === `${o}:latest`) ? "" : " (à télécharger)"}
                        </option>
                      ))}
                    </select>
                    <label className="switch" title="Mode réflexion (le modèle raisonne avant de répondre)">
                      <input type="checkbox" checked={m.think} onChange={(e) => setMode(m.id, { think: e.target.checked })} />
                      <span>réflexion</span>
                    </label>
                    {!installed && (
                      <button type="button" className="icon-btn" title="Télécharger" onClick={() => pull(m.model)}>
                        <Download size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* ── Catalogue ───────────────────────────────────── */}
          <section className="panel">
            <div className="section-head">
              <span className="bullet" /> Catalogue · sélection pour {info.vramGb} Go de VRAM
            </div>
            <div className="catalog">
              {info.catalog.map((m) => {
                const p = pulls[m.id];
                const pulling = p && !p.done && !p.error;
                const isLoaded = info.loaded.some((l) => l.name === m.id || l.name === `${m.id}:latest`);
                return (
                  <article key={m.id} className={`model-card ${m.installed ? "installed" : ""}`}>
                    <header>
                      <div>
                        <b>{m.label}</b>
                        <span className="muted small"> · {m.vendor}</span>
                      </div>
                      {m.fit === "gpu" ? <span className="chip chip-ok">100 % GPU</span> : <span className="chip chip-mid">GPU + RAM</span>}
                    </header>
                    <div className="model-meta">
                      <span>
                        <HardDrive size={12} /> {m.sizeGb} Go
                      </span>
                      <span>{m.params}</span>
                      <span>ctx {m.context}</span>
                    </div>
                    <div className="caps">
                      {m.caps.map((c) => (
                        <span key={c} className="cap">
                          {CAP_LABEL[c]}
                        </span>
                      ))}
                    </div>
                    <p className="model-blurb">{m.blurb}</p>
                    <code className="model-tag">{m.id}</code>
                    {pulling && (
                      <div className="pull">
                        <div className="meter">
                          <div className="meter-fill" style={{ width: `${p.percent ?? 0}%` }} />
                        </div>
                        <div className="meter-legend">
                          <span>{p.status}</span>
                          <span>{p.percent ?? 0} %</span>
                        </div>
                      </div>
                    )}
                    {p?.error && <div className="small warn">{p.error}</div>}
                    <footer>
                      {m.installed ? (
                        <>
                          <span className="ok small">
                            <Check size={13} /> installé
                          </span>
                          <span className="spacer" />
                          {!m.caps.includes("embed") && (
                            <button type="button" className="btn btn-ghost small" onClick={() => warm(m.id)} disabled={busy === m.id || isLoaded}>
                              {busy === m.id ? <Loader2 size={13} className="spin" /> : <Rocket size={13} />} {isLoaded ? "en mémoire" : "charger"}
                            </button>
                          )}
                          <button type="button" className={`icon-btn ${armed === m.id ? "danger" : ""}`} title={armed === m.id ? "Cliquer encore pour supprimer" : "Supprimer"} onClick={() => remove(m.id)}>
                            <Trash2 size={14} />
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-primary small" onClick={() => pull(m.id)} disabled={!!pulling}>
                          {pulling ? <Loader2 size={13} className="spin" /> : <Download size={13} />} {pulling ? "téléchargement…" : `Télécharger · ${m.sizeGb} Go`}
                        </button>
                      )}
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>

          {/* ── Autre modèle ────────────────────────────────── */}
          <section className="panel">
            <div className="section-head">
              <span className="bullet" /> Autre modèle
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (custom.trim()) pull(custom.trim());
              }}
            >
              <input className="input grow" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="ex. gemma4:e4b-it-qat ou hf.co/user/repo:Q4_K_M" />
              <button type="submit" className="btn btn-primary" disabled={!custom.trim()}>
                <Download size={14} /> Télécharger
              </button>
            </form>
            {custom && pulls[custom] && !pulls[custom].done && (
              <div className="pull">
                <div className="meter">
                  <div className="meter-fill" style={{ width: `${pulls[custom].percent ?? 0}%` }} />
                </div>
                <div className="meter-legend">
                  <span>{pulls[custom].error ?? pulls[custom].status}</span>
                  <span>{pulls[custom].percent ?? 0} %</span>
                </div>
              </div>
            )}
            <a className="small linklike" href="https://ollama.com/search" target="_blank" rel="noreferrer noopener">
              Parcourir ollama.com <ExternalLink size={11} />
            </a>
            {otherInstalled.length > 0 && (
              <div className="other-installed">
                {otherInstalled.map((m) => (
                  <div key={m.name} className="loaded">
                    <code>{m.name}</code>
                    <span className="muted small">
                      {m.parameterSize} · {formatBytes(m.size)}
                    </span>
                    <span className="spacer" />
                    <button type="button" className={`icon-btn ${armed === m.name ? "danger" : ""}`} onClick={() => remove(m.name)} title="Supprimer">
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </aside>
  );
}
