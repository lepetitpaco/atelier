"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, pullModel, type ModelsInfo } from "@/lib/client";
import { useT } from "./I18n";

export type PullState = { percent?: number; status: string; error?: string; done?: boolean };

/**
 * État des modèles partagé par le panneau « coup d'œil » et la page Réglages (#24) : infos (rafraîchies
 * toutes les 5 s quand `active`), téléchargements avec progression (rattachés à ceux déjà en cours côté
 * serveur), charger / décharger, supprimer en deux clics, modèle de chaque mode.
 */
export function useModels(active: boolean, onChanged: () => void = () => {}) {
  const { t } = useT();
  const [info, setInfo] = useState<ModelsInfo | null>(null);
  const [pulls, setPulls] = useState<Record<string, PullState>>({});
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
    if (!active) return;
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [active, load]);

  // Flux de progression déjà ouverts (un seul par modèle)
  const attached = useRef(new Set<string>());

  const pull = useCallback(
    async (name: string) => {
      if (attached.current.has(name)) return;
      attached.current.add(name);
      setPulls((p) => ({ ...p, [name]: { status: t("models.pullStarting"), percent: p[name]?.percent ?? 0 } }));
      try {
        await pullModel(name, (e) => {
          if (e.type === "progress") setPulls((p) => ({ ...p, [name]: { status: e.status, percent: e.percent ?? p[name]?.percent } }));
          else if (e.type === "error") setPulls((p) => ({ ...p, [name]: { status: t("models.pullError"), error: e.message } }));
          else if (e.type === "done") setPulls((p) => ({ ...p, [name]: { status: t("common.installed"), percent: 100, done: true } }));
        });
      } catch (e) {
        setPulls((p) => ({ ...p, [name]: { status: t("models.pullError"), error: (e as Error).message } }));
      }
      attached.current.delete(name);
      load();
      onChanged();
    },
    [load, onChanged, t],
  );

  // Téléchargements lancés ailleurs (autre onglet, ou repris après un redémarrage) : on s'y rattache.
  useEffect(() => {
    if (!active) return;
    api
      .pulls()
      .then(({ pulls: jobs }) => jobs.filter((j) => j.state === "running").forEach((j) => void pull(j.name)))
      .catch(() => {});
  }, [active, pull]);

  /** Premier clic : arme (3 s) ; second clic : supprime. */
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

  /** Plusieurs d'un coup (#26), même garde : premier clic arme, second supprime, l'un après l'autre. */
  const removeMany = async (names: string[]) => {
    const key = "*";
    if (armed !== key) {
      setArmed(key);
      setTimeout(() => setArmed((a) => (a === key ? null : a)), 3000);
      return;
    }
    setArmed(null);
    for (const name of names) {
      try {
        await api.deleteModel(name);
      } catch (e) {
        setErr((e as Error).message);
      }
    }
    load();
    onChanged();
  };

  const warm = async (name: string) => {
    setBusy(name);
    try {
      const r = await api.warmup(name);
      if (r.state === "error") setErr(r.error ?? t("models.loadFailed"));
    } finally {
      setBusy(null);
      load();
    }
  };

  const unload = async (name: string) => {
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

  const resetModes = async () => {
    const r = await api.resetModes();
    setInfo((i) => (i ? { ...i, modes: r.modes } : i));
    onChanged();
  };

  const pulling = Object.entries(pulls).filter(([, p]) => !p.done && !p.error);

  return { info, err, setErr, load, pulls, pulling, pull, remove, removeMany, armed, warm, unload, busy, setMode, resetModes };
}

export type ModelsState = ReturnType<typeof useModels>;
