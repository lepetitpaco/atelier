"use client";

import type { ImagePart } from "@/lib/extract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Brain, Cpu, Download, FolderInput, Menu } from "lucide-react";
import { AUTO_MODE, DEFAULT_MODES, type Mode } from "@/lib/catalog";
import {
  api,
  groupTurns,
  followChat,
  streamChat,
  type CatalogEntry,
  type Conversation,
  type Health,
  type InstalledModel,
  type MessageRow,
  type ModelsInfo,
  type Part,
  type Project,
} from "@/lib/client";
import type { ChatRequest, ContextInfo, StreamEvent } from "@/lib/types";
import { Sidebar } from "./Sidebar";
import { Thread } from "./Thread";
import { Composer, type ComposerHandle } from "./Composer";
import { MemoryPanel } from "./MemoryPanel";
import { ModelsPanel } from "./ModelsPanel";
import { ProjectPanel } from "./ProjectPanel";
import { ContextGauge } from "./ContextGauge";
import { useT } from "./I18n";
import { isTransientStatus } from "@/lib/i18n";

type PanelId = "memory" | "models" | "project" | null;

function usePref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) setV(JSON.parse(raw) as T);
    } catch {
      /* stockage indisponible */
    }
  }, [key]);
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      try {
        localStorage.setItem(key, JSON.stringify(nv));
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  return [v, set];
}

/** Applique un évènement du flux à la réponse en cours. */
function applyEvent(parts: Part[], e: StreamEvent): Part[] {
  const last = parts[parts.length - 1];
  switch (e.type) {
    case "thinking":
      return last?.type === "thinking" ? [...parts.slice(0, -1), { type: "thinking", text: last.text + e.text }] : [...parts, { type: "thinking", text: e.text }];
    case "token":
      return last?.type === "text" ? [...parts.slice(0, -1), { type: "text", text: last.text + e.text }] : [...parts, { type: "text", text: e.text }];
    case "tool_call":
      return [...parts, { type: "tool", tool: { id: e.id, name: e.name, args: e.args, pending: true } }];
    case "tool_result":
      return parts.map((p) => (p.type === "tool" && p.tool.id === e.id ? { type: "tool", tool: { ...p.tool, pending: false, summary: e.summary, error: e.error, data: e.data } } : p));
    default:
      return parts;
  }
}

export function Atelier() {
  const { t, tp, lang } = useT();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [summaryUpto, setSummaryUpto] = useState(0);
  const [context, setContext] = useState<ContextInfo | null>(null);
  const [live, setLive] = useState<Part[] | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [modes, setModes] = useState<Mode[]>(DEFAULT_MODES);
  const [installed, setInstalled] = useState<InstalledModel[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  // Liste des modèles reçue d'un Ollama qui répond (pour l'écran de bienvenue, #18)
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [panel, setPanel] = useState<PanelId>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [projectId, setProjectId] = usePref<string | null>("atelier.project", null);
  const [modeId, setModeId] = usePref<string>("atelier.mode", "auto");
  const [web, setWeb] = usePref<boolean>("atelier.web", true);

  const abortRef = useRef<AbortController | null>(null);
  const attachRef = useRef<((id: string) => void) | null>(null);
  const activeRef = useRef<string | null>(null);
  const composer = useRef<ComposerHandle>(null);
  activeRef.current = activeId;

  // File d'attente (#7) : messages écrits pendant une réponse, envoyés ensemble à la fin ;
  // « forcer » arrête la réponse et ajoute tout au dernier message envoyé.
  type Queued = { text: string; links: string[]; images: ImagePart[] };
  const [queue, setQueue] = useState<Queued[]>([]);
  const queueRef = useRef<Queued[]>([]);
  queueRef.current = queue;
  const lastUserRef = useRef<{ id: number; content: string } | null>(null);
  const forceRef = useRef<Queued | null>(null);
  const rowsRef = useRef<MessageRow[]>([]);
  rowsRef.current = rows;
  const clearQueue = () => {
    setQueue([]);
    forceRef.current = null;
    lastUserRef.current = null;
  };

  const turns = useMemo(() => groupTurns(rows, summaryUpto), [rows, summaryUpto]);
  const active = conversations.find((c) => c.id === activeId) ?? null;
  const project = projects.find((p) => p.id === projectId) ?? null;
  // Auto (#8) en tête : il choisit l'un des vrais modes pour chaque message
  const allModes = useMemo(() => [AUTO_MODE, ...modes], [modes]);
  const mode = allModes.find((m) => m.id === modeId) ?? AUTO_MODE;

  const refreshList = useCallback(() => {
    api.conversations().then((r) => setConversations(r.conversations)).catch(() => {});
  }, []);
  const refreshProjects = useCallback(() => {
    api.projects().then((r) => setProjects(r.projects)).catch(() => {});
  }, []);
  // Machine détectée (#24) : accroche de l'accueil, et bandeau « pas de GPU » seulement si une carte NVIDIA est attendue
  const [hardware, setHardware] = useState<NonNullable<ModelsInfo["profile"]>["hardware"] | null>(null);
  const refreshModels = useCallback(() => {
    api
      .models()
      .then((r) => {
        setModes(r.modes);
        setInstalled(r.installed);
        setCatalog(r.catalog);
        setModelsLoaded(r.ollama);
        setHardware(r.profile?.hardware ?? null);
      })
      .catch(() => {});
  }, []);

  const loadConversation = useCallback(async (id: string, messageId?: number) => {
    try {
      const r = await api.conversation(id);
      if (activeRef.current !== id) return;
      setRows(r.messages);
      setSummaryUpto(r.conversation.summary_upto);
      setContext(r.context);
      setHighlightId(messageId ?? null);
      // Réponse en train de s'écrire en fond (#9) : on s'y rattache
      if (r.running) attachRef.current?.(id);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  // ── Démarrage ──────────────────────────────────────────────────────────
  useEffect(() => {
    refreshList();
    refreshProjects();
    refreshModels();
    const ping = () => api.health().then(setHealth).catch(() => setHealth(null));
    ping();
    const t = setInterval(ping, 15_000);
    const id = new URLSearchParams(location.search).get("c");
    if (id) {
      setActiveId(id);
      activeRef.current = id;
      loadConversation(id);
    }
    const onPop = () => {
      const c = new URLSearchParams(location.search).get("c");
      setActiveId(c);
      activeRef.current = c;
      if (c) loadConversation(c);
      else {
        setRows([]);
        setContext(null);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      clearInterval(t);
      window.removeEventListener("popstate", onPop);
    };
  }, [refreshList, refreshProjects, refreshModels, loadConversation]);

  // Une conversation ouverte reprend son mode et son projet.
  useEffect(() => {
    if (active?.mode && active.mode !== modeId && allModes.some((m) => m.id === active.mode)) setModeId(active.mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  const openConversation = useCallback(
    (id: string, messageId?: number) => {
      if (streaming && id !== activeRef.current) abortRef.current?.abort();
      if (id !== activeRef.current) clearQueue();
      setActiveId(id);
      activeRef.current = id;
      setLive(null);
      setError(null);
      setStatus(null);
      setSidebarOpen(false);
      history.pushState(null, "", `?c=${id}`);
      loadConversation(id, messageId);
    },
    [loadConversation, streaming],
  );

  const newConversation = useCallback(() => {
    if (streaming) abortRef.current?.abort();
    clearQueue();
    setModeId("auto"); // Auto par défaut pour une nouvelle conversation (#8)
    setActiveId(null);
    activeRef.current = null;
    setRows([]);
    setSummaryUpto(0);
    setContext(null);
    setLive(null);
    setError(null);
    setSidebarOpen(false);
    history.pushState(null, "", "/");
    composer.current?.focus();
  }, [streaming]);

  // ── Raccourcis clavier ─────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === "KeyK") {
        e.preventDefault();
        setSidebarOpen(true);
        document.getElementById("history-search")?.focus();
      } else if (mod && e.shiftKey && e.code === "KeyO") {
        e.preventDefault();
        newConversation();
      } else if (mod && /^Digit[1-8]$/.test(e.code)) {
        const m = allModes[Number(e.code.slice(5)) - 1];
        if (m) {
          e.preventDefault();
          setModeId(m.id);
          // Retenu dans la conversation ouverte (#13)
          if (activeRef.current) api.patchConversation(activeRef.current, { mode: m.id }).catch(() => {});
        }
      } else if (e.key === "Escape") setPanel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newConversation, allModes, setModeId]);

  // ── Envoi ──────────────────────────────────────────────────────────────
  const run = useCallback(
    async (req: Omit<ChatRequest, "mode" | "web" | "projectId">, optimistic?: { content: string; replaceFrom?: number; images?: ImagePart[] }) => {
      setError(null);
      setHighlightId(null);
      if (optimistic) {
        setRows((prev) => [
          ...(optimistic.replaceFrom ? prev.filter((r) => r.id < optimistic.replaceFrom!) : prev),
          {
            id: Number.MAX_SAFE_INTEGER,
            conversation_id: activeRef.current ?? "",
            role: "user",
            content: optimistic.content,
            thinking: null,
            tool_calls: null,
            tool_name: null,
            model: null,
            status: "done",
            stats: null,
            created_at: new Date().toISOString(),
            ...(optimistic.images?.length ? { attachments: optimistic.images.map((i) => ({ name: i.name, mime: i.mime, url: i.preview })) } : {}),
          },
        ]);
      } else if (req.regenerateFrom) {
        setRows((prev) => prev.filter((r) => r.id <= req.regenerateFrom!));
      }
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setStreaming(true);
      setLive([]);
      setStatus(null);
      let convId = activeRef.current;
      try {
        await streamChat(
          { ...req, conversationId: convId ?? undefined, projectId: convId ? undefined : projectId, mode: mode.id, web: mode.web === "force" ? true : web, lang },
          (e) => {
            if (e.type === "start") {
              if (e.userMessageId) lastUserRef.current = { id: e.userMessageId, content: req.content };
              if (!convId) {
                convId = e.conversationId;
                setActiveId(convId);
                activeRef.current = convId;
                history.replaceState(null, "", `?c=${convId}`);
                refreshList();
              }
            } else if (e.type === "status") setStatus(e.text);
            else if (e.type === "compacted") {
              setStatus(tp("app.compacted", e.count));
              setTimeout(() => setStatus(null), 4000);
            } else if (e.type === "error") setError(e.message);
            else if (e.type === "done") {
              if (e.context) setContext(e.context);
            } else if (e.type !== "step") {
              setStatus((s) => (isTransientStatus(s) ? null : s));
              setLive((p) => applyEvent(p ?? [], e));
            }
          },
          ctrl.signal,
        );
      } catch (e) {
        if (!ctrl.signal.aborted) setError((e as Error).message);
      } finally {
        setStreaming(false);
        abortRef.current = null;
        if (convId && activeRef.current === convId) {
          // Après un Stop, laisse le serveur enregistrer la réponse partielle.
          const id = convId;
          setTimeout(() => loadConversation(id).then(() => setLive(null)), ctrl.signal.aborted ? 500 : 0);
        } else setLive(null);
        refreshList();
        refreshProjects();
        setTimeout(refreshList, 3000);
        setTimeout(refreshList, 12000);
        setTimeout(refreshModels, 1000);
      }
    },
    [mode, web, projectId, refreshList, refreshProjects, refreshModels, loadConversation, tp, lang],
  );

  const stop = useCallback(() => {
    if (activeRef.current) api.stop(activeRef.current);
    abortRef.current?.abort();
  }, []);

  // ── Rattachement à une réponse en cours (#9) ────────────────────────────
  // Changer de conversation ou fermer la page n'arrête plus une réponse : elle continue sur le
  // serveur. En revenant, on suit la suite ; le serveur renvoie d'abord ce qui a déjà été produit.
  const attach = useCallback(
    async (id: string) => {
      if (abortRef.current && !abortRef.current.signal.aborted) return; // déjà en train de suivre
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setStreaming(true);
      setLive([]);
      setStatus(null);
      let followed = false;
      try {
        followed = await followChat(
          id,
          (e) => {
            if (activeRef.current !== id) return;
            if (e.type === "start") {
              if (e.userMessageId) {
                lastUserRef.current = { id: e.userMessageId, content: "" };
                // Les étapes déjà enregistrées vont être rejouées : on n'affiche qu'elles
                setRows((prev) => prev.filter((r) => r.id <= e.userMessageId!));
              }
            } else if (e.type === "status") setStatus(e.text);
            else if (e.type === "error") setError(e.message);
            else if (e.type === "done") {
              if (e.context) setContext(e.context);
            } else if (e.type !== "step" && e.type !== "compacted") {
              setStatus((s) => (isTransientStatus(s) ? null : s));
              setLive((p) => applyEvent(p ?? [], e));
            }
          },
          ctrl.signal,
        );
      } catch {
        /* onglet parti ou conversation quittée : la réponse continue sur le serveur */
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
        setStreaming(false);
        if (activeRef.current === id && !ctrl.signal.aborted) {
          if (followed) loadConversation(id).then(() => setLive(null));
          else setLive(null);
        }
        refreshList();
      }
    },
    [loadConversation, refreshList],
  );
  attachRef.current = attach;

  // ── Choix du mode (#13) ─────────────────────────────────────────────────
  // Enregistré tout de suite dans la conversation ouverte : sinon, la rouvrir reprend l'ancien mode.
  const chooseMode = useCallback(
    (id: string) => {
      setModeId(id);
      const c = activeRef.current;
      if (c) api.patchConversation(c, { mode: id }).then(refreshList).catch(() => {});
    },
    [setModeId, refreshList],
  );

  // ── File d'attente (#7) ─────────────────────────────────────────────────
  // Images (#28) : envoyées sans l'aperçu ; l'aperçu sert au message affiché tout de suite
  const wire = (images: ImagePart[]) => (images.length ? images.map(({ name, mime, data }) => ({ name, mime, data })) : undefined);
  const runRef = useRef(run);
  runRef.current = run;

  const send = useCallback(
    (text: string, links: string[], images: ImagePart[] = []) => {
      if (streaming) setQueue((q) => [...q, { text, links, images }]);
      else run({ content: text, links, images: wire(images) }, { content: text, images });
    },
    [streaming, run],
  );

  const force = useCallback(
    (text: string, links: string[], images: ImagePart[] = []) => {
      const items = [...queueRef.current, ...(text || images.length ? [{ text, links, images }] : [])];
      if (!items.length) return;
      const merged = { text: items.map((i) => i.text).join("\n\n"), links: items.flatMap((i) => i.links), images: items.flatMap((i) => i.images) };
      if (!streaming) {
        setQueue([]);
        run({ content: merged.text, links: merged.links, images: wire(merged.images), origin: "queued" }, { content: merged.text, images: merged.images });
      } else if (lastUserRef.current) {
        setQueue([]);
        forceRef.current = merged;
        stop();
      } else setQueue(items); // réponse pas encore partie : on attend qu'elle démarre
    },
    [streaming, run, stop],
  );

  // Fin d'une réponse : message forcé (ajouté au dernier message), sinon la file en un seul message
  useEffect(() => {
    if (streaming) return;
    const forced = forceRef.current;
    if (forced) {
      forceRef.current = null;
      const lu = lastUserRef.current;
      if (!lu) return;
      const prev = lu.content || rowsRef.current.find((r) => r.id === lu.id)?.content || "";
      const content = [prev, forced.text].filter(Boolean).join("\n\n");
      // Laisse le serveur enregistrer la réponse interrompue avant de la remplacer
      setTimeout(() => runRef.current({ content, editMessageId: lu.id, links: forced.links, images: wire(forced.images), origin: "merged" }, { content, replaceFrom: lu.id, images: forced.images }), 700);
      return;
    }
    const q = queueRef.current;
    if (!q.length) return;
    setQueue([]);
    const content = q.map((i) => i.text).join("\n\n");
    const imgs = q.flatMap((i) => i.images);
    setTimeout(() => runRef.current({ content, links: q.flatMap((i) => i.links), images: wire(imgs), origin: "queued" }, { content, images: imgs }), 300);
  }, [streaming]);

  const compact = useCallback(async (): Promise<string | null> => {
    if (!activeRef.current) return null;
    try {
      const r = await api.compact(activeRef.current, lang);
      await loadConversation(activeRef.current);
      setContext(r.context);
      return r.compacted ? tp("app.compactDone", r.compacted) : (r.message ?? null);
    } catch (e) {
      return (e as Error).message;
    }
  }, [loadConversation, tp, lang]);

  const selectProject = (id: string | null) => {
    setProjectId(id);
    if (active && active.project_id !== id) newConversation();
  };

  const gpu = health?.gpu;
  const onCpu = health?.onCpu?.filter((l) => l.gpuPercent === 0) ?? [];
  const warm = health?.warmup;

  return (
    <div className={`app ${panel ? "with-panel" : ""}`}>
      <Sidebar
        conversations={conversations}
        projects={projects}
        activeId={activeId}
        projectId={projectId}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNew={newConversation}
        onOpen={openConversation}
        onChanged={() => (refreshList(), refreshProjects())}
        onProject={selectProject}
        onNewProject={() => {
          setCreatingProject(true);
          setPanel("project");
        }}
        onProjectSettings={() => {
          setCreatingProject(false);
          setPanel("project");
        }}
      />
      {sidebarOpen && <div className="scrim" onClick={() => setSidebarOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button type="button" className="icon-btn mobile-only" onClick={() => setSidebarOpen(true)} aria-label={t("app.conversations")}>
            <Menu size={18} />
          </button>
          <div className="topbar-title">
            {project && <span className={`project-tag c-${project.color}`}>{project.name}</span>}
            <span className="title-text">{active?.title ?? t("common.newConversation")}</span>
          </div>
          {active && projects.length > 0 && (
            <label className="move-project" title={t("app.moveToProject")}>
              <FolderInput size={14} />
              <select
                value={active.project_id ?? ""}
                onChange={async (e) => {
                  await api.patchConversation(active.id, { projectId: e.target.value || null });
                  refreshList();
                  refreshProjects();
                }}
              >
                <option value="">{t("app.noProject")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {active && (
            <a className="icon-btn hide-sm" href={`/api/conversations/${active.id}/export`} title={t("app.export")}>
              <Download size={15} />
            </a>
          )}
          <ContextGauge context={context} conversationId={activeId} disabled={streaming || !activeId} onCompact={compact} />
          <button type="button" className={`gpu-chip ${!health ? "" : !health.ollama || !gpu ? "bad" : onCpu.length ? "warn" : "good"}`} onClick={() => setPanel(panel === "models" ? null : "models")} title={t("app.gpuTitle")}>
            <Cpu size={14} />
            {gpu ? (
              <>
                <span className="gpu-chip-name">{gpu.name.replace(/NVIDIA GeForce /i, "")}</span>
                <span className="gpu-chip-vram">{t("app.vram", { used: (gpu.vramUsedMb / 1024).toFixed(1), total: (gpu.vramTotalMb / 1024).toFixed(0) })}</span>
              </>
            ) : (
              <span>{health?.ollama === false ? t("app.ollamaOffline") : t("app.noGpu")}</span>
            )}
          </button>
          <button type="button" className={`btn btn-ghost ${panel === "memory" ? "active" : ""}`} onClick={() => setPanel(panel === "memory" ? null : "memory")}>
            <Brain size={15} /> <span className="hide-sm">{t("common.memory")}</span>
          </button>
        </header>
        <div className="hazard" />

        {health && !health.ollama && (
          <div className="banner banner-error">
            <span>
              {t("app.banner.ollamaDown")} <code>make logs</code>
            </span>
          </div>
        )}
        {health?.ollama && !gpu && hardware?.gpu === "nvidia" && (
          <div className="banner banner-error">
            <span>
              {t("app.banner.noGpu")} <code>make gpu</code>.
            </span>
          </div>
        )}
        {onCpu.length > 0 && (
          <div className="banner banner-warn">
            <span>{t("app.banner.onCpu", { models: onCpu.map((l) => l.name).join(", ") })}</span>
          </div>
        )}
        {warm?.state === "loading" && !streaming && (
          <div className="banner banner-info">
            <span className="pulse-dot" />
            <span>
              {t("app.banner.loadingBefore")} <code>{warm.model}</code> {t("app.banner.loadingAfter")}
            </span>
          </div>
        )}
        {health?.ollama && installed.length === 0 && (
          <div className="banner banner-info">
            {t("app.banner.noModels")}{" "}
            <a className="linklike" href="/settings?tab=machine">
              {t("app.banner.installPack")}
            </a>
          </div>
        )}

        <Thread
          turns={turns}
          live={live}
          streaming={streaming}
          highlightId={highlightId}
          modes={allModes}
          modeId={mode.id}
          projectName={project?.name ?? null}
          onMode={chooseMode}
          onRegenerate={(userId) => run({ content: "", regenerateFrom: userId })}
          onEdit={(userId, content) => run({ content, editMessageId: userId }, { content, replaceFrom: userId })}
          onOpenConversation={openConversation}
          onSuggestion={(s) => composer.current?.fill(s)}
          needsSetup={modelsLoaded && !installed.some((i) => !/embed/i.test(i.name))}
          onSetup={() => (window.location.href = "/settings?tab=machine")}
          machine={hardware ? (hardware.gpu === "none" ? null : (hardware.gpuName ?? "").replace(/^NVIDIA (GeForce )?/, "")) : null}
        />

        {error && (
          <div className="banner banner-error floating" role="alert">
            <span>{error}</span>
            <button type="button" className="linklike" onClick={() => setError(null)}>
              {t("app.dismiss")}
            </button>
          </div>
        )}

        <Composer
          ref={composer}
          streaming={streaming}
          conversationId={activeId}
          modes={allModes}
          modeId={mode.id}
          installed={installed}
          catalog={catalog}
          web={mode.web === "force" ? true : web}
          status={status}
          onMode={chooseMode}
          onWeb={setWeb}
          onSend={send}
          onForce={force}
          queue={queue.map((q) => q.text)}
          onUnqueue={(i) => setQueue((q) => q.filter((_, j) => j !== i))}
          onStop={stop}
          onOpenModels={() => setPanel("models")}
        />
      </main>

      <MemoryPanel open={panel === "memory"} projectId={projectId} projectName={project?.name ?? null} onClose={() => setPanel(null)} />
      <ModelsPanel open={panel === "models"} onClose={() => setPanel(null)} onChanged={refreshModels} />
      <ProjectPanel
        open={panel === "project"}
        projectId={projectId}
        creating={creatingProject}
        onClose={() => setPanel(null)}
        onSaved={(p) => {
          refreshProjects();
          if (creatingProject) {
            setCreatingProject(false);
            setProjectId(p.id);
            newConversation();
          }
        }}
        onDeleted={() => {
          setPanel(null);
          setProjectId(null);
          refreshProjects();
          refreshList();
        }}
      />
      {panel && <div className="scrim scrim-panel" onClick={() => setPanel(null)} />}
    </div>
  );
}
