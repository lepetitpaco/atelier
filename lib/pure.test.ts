/** Tests des fonctions pures : `npm test` (node:test via tsx). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cosine, fromBlob, toBlob, topK } from "./vector";
import { ftsQuery, rrfMerge, snippet } from "./history";
import { chunkText } from "./projects";
import { estimateMessages, pickCompactionCut, shrinkOldTools, trimHistory } from "./context";
import { cleanTitle, parseFacts } from "./background";
import { parseToolArgs } from "./tools";
import { decodeDdgHref, isDdgChallenge, isPrivateAddress, parseDdgHtml, parseDdgLite } from "./web";
import { withTaskPrefix } from "./embeddings";
import { fitsInVram, kvCacheGb, AUTO_MODE, CATALOG, DEFAULT_MODES } from "./catalog";
import { parseNvidiaSmi, sameModel } from "./ollama";
import { dateBucket, formatBytes, groupTurns, type MessageRow } from "./client";
import { conversationToMarkdown, exportFileName } from "./export";
import { asLang, DICT, isTransientStatus, langFromNavigator, modeHint, modeLabel, modelBlurb, translate, translatePlural } from "./i18n";
import { cardsFor, chooseProfile, fitFor, presetFor, PRESETS, NEEDS, rolesByModel } from "./profiles";
import { memoBlock, parseNotes, pickNotable, sourceOf } from "./workmem";
import { keepPrevious, parseRoute, ROUTABLE_MODES, ruleRoute } from "./router";
import { gitignoreMatcher, isBinaryName, isIgnoredDir, isSensitive, isWithin, toContainerPath, toHostPath } from "./links";
import { detectAnomalies, median, parseMeminfo, scriptLeak, systemWarnings } from "./watch";

test("vecteurs : aller-retour BLOB et cosinus", () => {
  const v = [0.1, -0.5, 2];
  const back = fromBlob(toBlob(v));
  assert.ok(back);
  assert.ok(Math.abs(back![2] - 2) < 1e-6);
  assert.ok(Math.abs(cosine([1, 0], [1, 0]) - 1) < 1e-9);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(toBlob([]), null);
  const rows = [
    { id: 1, embedding: toBlob([1, 0]) },
    { id: 2, embedding: toBlob([0, 1]) },
    { id: 3, embedding: null },
  ];
  const top = topK(rows, [1, 0.1], 5, 0.5);
  assert.deepEqual(top.map((r) => r.id), [1]);
});

test("recherche : fusion RRF, requête FTS sûre, extrait", () => {
  const merged = rrfMerge([[{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }]], (x) => x.id);
  assert.equal(merged[0].id, 2);
  assert.equal(ftsQuery('next.js "app" (router)'), '"next.js" "app" "router"*');
  assert.equal(ftsQuery("a"), null);
  const s = snippet("x ".repeat(200) + "Le Homelab tourne sur Ganymède " + "y ".repeat(200), "homelab");
  assert.match(s, /Homelab/);
  assert.ok(s.startsWith("…") && s.endsWith("…"));
});

test("projets : découpage en morceaux", () => {
  assert.deepEqual(chunkText(""), []);
  assert.equal(chunkText("court").length, 1);
  const long = Array.from({ length: 40 }, (_, i) => `Paragraphe ${i} `.repeat(10)).join("\n\n");
  const chunks = chunkText(long, 500, 50);
  assert.ok(chunks.length > 5);
  assert.ok(chunks.every((c) => c.length <= 600));
});

test("contexte : coupe de compactage et budget", () => {
  const rows = ["user", "assistant", "user", "assistant", "tool", "assistant", "user", "assistant", "user", "assistant"].map((role) => ({ role })) as Pick<MessageRow, "role">[];
  const cut = pickCompactionCut(rows, 4);
  assert.equal(rows[cut].role, "user");
  assert.ok(cut > 0);
  assert.equal(pickCompactionCut(rows.slice(0, 3), 6), -1);
  const msgs = [
    { role: "tool" as const, content: "x" },
    { role: "user" as const, content: "a".repeat(400) },
    { role: "assistant" as const, content: "b".repeat(400) },
  ];
  const kept = trimHistory(msgs, 10_000);
  assert.equal(kept[0].role, "user");
  // Budget trop serré : la question reste quand même (avant : seule la réponse restait)
  const tight = trimHistory(msgs, 150);
  assert.equal(tight[0].role, "user");

  // Un échange avec beaucoup de fichiers lus : la question reste, les lectures sont raccourcies
  const big = [
    { role: "user" as const, content: "vieille question" },
    { role: "assistant" as const, content: "vieille réponse" },
    { role: "user" as const, content: "analyse le code" },
    ...Array.from({ length: 30 }, () => ({ role: "tool" as const, content: "x".repeat(15_000) })),
    { role: "assistant" as const, content: "voici l'analyse" },
  ];
  const sent = trimHistory(big, 20_000);
  assert.ok(sent.some((m) => m.content === "analyse le code"));
  assert.ok(estimateMessages(sent) <= 20_000 + 15_000); // les 3 derniers messages restent entiers
  // La jauge compte les vieux résultats raccourcis, comme l'envoi
  // Échange en cours : intact (géré par les notes de lecture), pour garder le cache d'Ollama stable
  assert.equal(shrinkOldTools(big).at(-2)?.content.length, 15_000);
  // Échanges précédents : raccourcis, et la règle ne bouge pas quand l'échange en cours grandit
  const older = [
    { role: "user" as const, content: "q1" },
    ...Array.from({ length: 10 }, () => ({ role: "tool" as const, content: "y".repeat(15_000) })),
    { role: "assistant" as const, content: "r1" },
    { role: "user" as const, content: "q2" },
  ];
  assert.ok(estimateMessages(shrinkOldTools(older)) < estimateMessages(older) / 5);
  const grown = [...older, { role: "tool" as const, content: "z".repeat(15_000) }];
  assert.deepEqual(shrinkOldTools(grown).slice(0, older.length), shrinkOldTools(older));
  // Compactage : peu de messages, on peut garder seulement le dernier échange
  const rowsBig = big.map(({ role }) => ({ role })) as Pick<MessageRow, "role">[];
  assert.equal(pickCompactionCut(rowsBig, 6), -1);
  assert.equal(pickCompactionCut(rowsBig, 2), 2);
});

test("tâches de fond : titre et faits", () => {
  assert.equal(cleanTitle('Titre : « Refacto des notes ».'), "Refacto des notes");
  assert.equal(cleanTitle("<think>hmm</think>\n\nClosures JS"), "Closures JS");
  assert.deepEqual(parseFacts('{"facts":[{"fact":"L\'utilisateur code en Go.","scope":"project"},"court"]}'), [
    { fact: "L'utilisateur code en Go.", scope: "project" },
  ]);
  assert.deepEqual(parseFacts("pas du json"), []);
});

test("outils : arguments objet ou chaîne", () => {
  assert.deepEqual(parseToolArgs({ q: 1 }), { q: 1 });
  assert.deepEqual(parseToolArgs('{"q":"x"}'), { q: "x" });
  assert.deepEqual(parseToolArgs("[1]"), {});
  assert.deepEqual(parseToolArgs("oops"), {});
});

test("web : liens DuckDuckGo, pages html/lite, IP privées", () => {
  assert.equal(decodeDdgHref("//duckduckgo.com/l/?uddg=https%3A%2F%2Fnextjs.org%2Fblog&rut=x"), "https://nextjs.org/blog");
  assert.equal(decodeDdgHref("https://duckduckgo.com/y.js?ad=1"), null);
  const html = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.com">A titre</a><a class="result__snippet">Extrait A</a></div>
    <div class="result result--ad"><a class="result__a" href="https://pub.com">Pub</a></div>`;
  assert.deepEqual(parseDdgHtml(html), [{ title: "A titre", url: "https://a.com", snippet: "Extrait A" }]);
  const lite = `<table><tr><td><a class="result-link" href="https://b.com/x">B</a></td></tr><tr><td class="result-snippet">Extrait B</td></tr></table>`;
  assert.deepEqual(parseDdgLite(lite), [{ title: "B", url: "https://b.com/x", snippet: "Extrait B" }]);
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.10", "172.20.0.2", "169.254.1.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111"]) assert.ok(!isPrivateAddress(ip), ip);
});

test("embeddings : préfixes de tâche", () => {
  assert.equal(withTaskPrefix("x", "query", "embeddinggemma"), "task: search result | query: x");
  assert.equal(withTaskPrefix("x", "document", "embeddinggemma"), "title: none | text: x");
  assert.equal(withTaskPrefix("x", "query", "nomic-embed-text"), "search_query: x");
  assert.equal(withTaskPrefix("x", "query", "bge-m3"), "x");
});

test("catalogue : ajustement à la VRAM d'une 4070 Super", () => {
  const vram = 12282 / 1024;
  const fit = (id: string) => {
    const m = CATALOG.find((c) => c.id === id)!;
    return fitsInVram(m.sizeGb, vram, kvCacheGb(m, 32768));
  };
  assert.equal(fit("qwen3.5:9b"), "gpu");
  assert.equal(fit("qwen3.5:4b"), "gpu");
  assert.equal(fit("gemma4:26b-a4b-it-qat"), "hybrid");
  assert.equal(fit("qwen3.6:35b-a3b-coding"), "hybrid");
  assert.equal(fit("qwen4:35b-a3b"), "hybrid");
  // chaque mode pointe vers un modèle recommandé : le pack suffit pour que tous les modes marchent
  for (const m of DEFAULT_MODES) assert.ok(CATALOG.some((c) => c.id === m.model && c.recommended), m.id);
});

test("ollama : noms de modèles et nvidia-smi", () => {
  assert.ok(sameModel("embeddinggemma", "embeddinggemma:latest"));
  assert.ok(!sameModel("qwen3.5:9b", "qwen3.5:4b"));
  assert.deepEqual(parseNvidiaSmi("NVIDIA GeForce RTX 4070 SUPER, 12282, 8120, 34, 52, 591.44\n"), {
    name: "NVIDIA GeForce RTX 4070 SUPER",
    vramTotalMb: 12282,
    vramUsedMb: 8120,
    utilization: 34,
    temperature: 52,
    driver: "591.44",
  });
  assert.equal(parseNvidiaSmi(""), null);
});

test("interface : regroupement des messages et dates", () => {
  const row = (id: number, role: MessageRow["role"], content = "", extra: Partial<MessageRow> = {}): MessageRow => ({
    id, conversation_id: "c", role, content, thinking: null, tool_calls: null, tool_name: null, model: "m", status: "done", stats: null, created_at: "", ...extra,
  });
  const turns = groupTurns(
    [row(1, "user", "q1"), row(2, "assistant", "r1"), row(3, "user", "q2"), row(4, "assistant", "", { tool_calls: [{ function: { name: "web_search", arguments: {} } }] }), row(5, "tool", "res", { tool_name: "web_search" }), row(6, "assistant", "r2")],
    2,
  );
  assert.deepEqual(turns.map((t) => t.kind), ["user", "assistant", "compacted", "user", "assistant"]);
  const last = turns[4];
  assert.ok(last.kind === "assistant" && last.parts.map((p) => p.type).join() === "tool,text");
  const now = new Date("2026-12-06T12:00:00");
  assert.equal(dateBucket("2026-12-06T08:00:00", now), "Aujourd'hui");
  assert.equal(dateBucket("2026-12-05T08:00:00", now), "Hier");
  assert.equal(dateBucket("2026-12-02T08:00:00", now), "7 derniers jours");
  assert.equal(formatBytes(2900), "3 Ko");
  assert.equal(formatBytes(6.6e9), "6.6 Go");
  assert.equal(dateBucket("2026-12-05T08:00:00", now, "en"), "Yesterday");
  assert.equal(dateBucket("2026-12-02T08:00:00", now, "en"), "Last 7 days");
  assert.equal(formatBytes(2900, "en"), "3 KB");
  assert.equal(formatBytes(6.6e9, "en"), "6.6 GB");
});

test("export : markdown et nom de fichier", () => {
  const row = (id: number, role: MessageRow["role"], content: string, extra: Partial<MessageRow> = {}) =>
    ({ id, conversation_id: "c", role, content, thinking: null, tool_calls: null, tool_name: null, model: null, status: "done", stats: null, created_at: "", ...extra }) as never;
  const md = conversationToMarkdown({ title: "Mon test", created_at: "2026-12-06T00:00:00Z", model: "qwen3.5:9b", summary: null }, [
    row(1, "user", "Bonjour"),
    row(2, "tool", "…", { tool_name: "web_search", stats: { summary: "3 résultats" } as never }),
    row(3, "assistant", "Salut !"),
  ]);
  assert.match(md, /^# Mon test/);
  assert.match(md, /### Toi\n\nBonjour/);
  assert.match(md, /outil `web_search` : 3 résultats/);
  assert.equal(exportFileName("Été 2026 : bilan !"), "Ete-2026-bilan.md");
});

test("surveillance : mémoire, médiane et lenteurs anormales", () => {
  const meminfo = "MemTotal:       41077044 kB\nMemFree:         1000000 kB\nMemAvailable:   20480000 kB\nSwapTotal:      10485760 kB\nSwapFree:        9437184 kB\n";
  assert.deepEqual(parseMeminfo(meminfo), { ramTotalMb: 40114, ramAvailableMb: 20000, swapUsedMb: 1024 });
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), undefined);

  const base = { samples: 10, tokensPerSecond: 70, gpuPercent: 100, loadMs: 5000 };
  const normal = { model: "m", status: "ok" as const, tokensPerSecond: 68, outputTokens: 300, loadMs: 4800, firstTokenMs: 5200, promptTokens: 2000, gpuPercent: 100 };
  assert.deepEqual(detectAnomalies(normal, base), []);
  const slow = detectAnomalies({ ...normal, tokensPerSecond: 30, loadMs: 20000, firstTokenMs: 21000, gpuPercent: 60 }, base);
  assert.equal(slow.length, 3);
  assert.match(slow[0], /génération lente/);
  // Pas assez d'historique : rien sur la vitesse
  assert.deepEqual(detectAnomalies({ ...normal, tokensPerSecond: 10 }, { ...base, samples: 2 }), []);
  // Réponse trop courte pour juger la vitesse
  assert.deepEqual(detectAnomalies({ ...normal, tokensPerSecond: 10, outputTokens: 20 }, base), []);
  assert.match(detectAnomalies({ ...normal, firstTokenMs: 60_000 }, base)[0], /premier jeton/);
  assert.match(detectAnomalies({ ...normal, gpuPercent: 0 }, { ...base, samples: 0 })[0], /CPU/);

  const sys = { ramTotalMb: 40000, ramAvailableMb: 1500, swapUsedMb: 2048, gpuTemp: 88 };
  assert.equal(systemWarnings(sys).length, 3);
  assert.deepEqual(systemWarnings({ ramTotalMb: 40000, ramAvailableMb: 20000, swapUsedMb: 0, gpuTemp: 60 }), []);
});

test("surveillance : caractères chinois glissés dans une réponse en français", () => {
  assert.equal(scriptLeak("Comment ça marche ?", "Une pompe à chaleur capte la chaleur."), null);
  const leak = scriptLeak("Comment ça marche ?", "La pompe 热泵 capte la chaleur 的 de l'air.");
  assert.match(leak ?? "", /^3 caractère/);
  // Appels répétés : pas d'état caché dans l'expression régulière
  assert.equal(scriptLeak("Traduis 你好", "Bonjour 你好"), null);
  assert.equal(scriptLeak("Traduis 你好", "Bonjour 你好"), null);
  assert.ok(scriptLeak("Bonjour", "Salut 你好"));
});

test("chemins liés : conversion, confinement et fichiers sensibles", () => {
  assert.equal(toContainerPath("F:\\dev\\homedash\\src"), "/host/f/dev/homedash/src");
  assert.equal(toContainerPath('"C:\\Users\\Paco\\Documents\\"'), "/host/c/Users/Paco/Documents");
  assert.equal(toContainerPath("f:/dev/x.ts"), "/host/f/dev/x.ts");
  assert.equal(toContainerPath("/host/f/dev"), "/host/f/dev");
  assert.equal(toContainerPath("F:\\"), null); // racine d'un disque : refusée (trop large)
  assert.equal(toContainerPath("F:\\dev\\..\\Windows"), null);
  assert.equal(toContainerPath("dev\\x"), null);
  assert.equal(toContainerPath("/etc"), null); // un seul niveau : trop large
  assert.equal(toContainerPath("/host/../etc"), null);
  assert.equal(toHostPath("/host/f/dev/homedash"), "F:\\dev\\homedash");
  // Linux et macOS (#19)
  assert.equal(toContainerPath("/home/pote/projets"), "/host/home/pote/projets");
  assert.equal(toContainerPath("/Users/paco/dev/"), "/host/Users/paco/dev");
  assert.equal(toContainerPath("/home"), null);
  assert.equal(toContainerPath("/home/pote/../root"), null);
  assert.equal(toHostPath("/host/home/pote/projets", "linux"), "/home/pote/projets");
  assert.equal(toHostPath("/host/Users/paco/dev", "macos"), "/Users/paco/dev");
  assert.ok(isSensitive("/host/Users/paco/Library/Keychains/login.keychain-db"));
  assert.ok(isSensitive("/host/home/pote/.local/share/keyrings/x"));
  assert.ok(isSensitive("/host/etc/shadow"));

  assert.ok(isWithin("/host/f/dev/a/b.ts", "/host/f/dev/a"));
  assert.ok(isWithin("/host/f/dev/a", "/host/f/dev/a"));
  assert.ok(!isWithin("/host/f/dev/ab/x", "/host/f/dev/a"));

  for (const p of ["/host/c/Users/Paco/.ssh/id_ed25519", "/host/f/p/.env", "/host/f/p/.env.local", "/host/f/p/cert.pem", "/host/c/Users/Paco/AppData/Roaming/x", "/host/f/p/.git/config", "/host/f/p/id_rsa.pub", "/host/c/Users/Paco/.config/gh/hosts.yml"]) {
    assert.ok(isSensitive(p), p);
  }
  assert.ok(isSensitive("/host/f/p/.env.production"));
  for (const p of ["/host/f/dev/atelier/lib/links.ts", "/host/f/dev/.env.example.md", "/host/f/dev/.env.example", "/host/f/dev/.env.sample", "/host/f/notes/env.md", "/host/f/dev/keys.ts"]) {
    assert.equal(isSensitive(p), null, p);
  }
  assert.ok(isBinaryName("photo.JPG") && isBinaryName("app.exe") && !isBinaryName("main.py"));
  assert.ok(isIgnoredDir("node_modules") && isIgnoredDir("AppData") && !isIgnoredDir("src"));

  const ign = gitignoreMatcher("# commentaire\nnode_modules/\n*.log\n/build\ndocs/private/\n!garde.log\n");
  assert.ok(ign("node_modules", true));
  assert.ok(!ign("node_modules", false));
  assert.ok(ign("logs/app.log", false));
  assert.ok(ign("build", true) && !ign("src/build", true));
  assert.ok(ign("docs/private", true) && !ign("src/docs/private", true));
  assert.ok(!ign("src/index.ts", false));
});

test("web : page anti-robot de DuckDuckGo", () => {
  assert.ok(isDdgChallenge('<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>'));
  assert.ok(!isDdgChallenge('<a class="result__a" href="https://example.com">Example</a>'));
});

test("mode Auto : règles, sortie du modèle, pas de descente en gamme", () => {
  assert.equal(ruleRoute("j'ai cette erreur :\nTraceback (most recent call last):\n  File x.py")?.mode, "code");
  assert.equal(ruleRoute("corrige ça\n```ts\nconst a = 1\n```")?.mode, "code");
  assert.equal(ruleRoute("revue de code de tout le projet\n```ts\nx\n```")?.mode, "code_plus");
  assert.equal(ruleRoute("explique cette fonction", { hasLinks: true })?.mode, "code_plus");
  assert.equal(ruleRoute("quel est le prix de l'électricité en ce moment ?")?.mode, "web");
  assert.equal(ruleRoute("météo à Lyon demain")?.mode, "web");
  const deep = ruleRoute("fais une enquête sur les pompes à chaleur");
  assert.equal(deep?.mode, "reflechi");
  assert.ok(deep?.suggest);
  assert.equal(ruleRoute("merci !")?.mode, "rapide");
  assert.equal(ruleRoute("Comment marche une pompe à chaleur ?"), null); // au modèle de trancher

  assert.deepEqual(parseRoute('{"mode":"reflechi","raison":"problème de logique"}'), { mode: "reflechi", reason: "problème de logique", by: "modèle" });
  assert.equal(parseRoute('{"mode":"deep","raison":"x"}'), null); // jamais choisi seul
  assert.equal(parseRoute("pas du json"), null);

  const modelSays = (mode: "rapide" | "reflechi") => ({ mode, reason: "x", by: "modèle" as const });
  assert.ok(keepPrevious(modelSays("rapide"), "reflechi")); // ne redescend pas sur un avis du modèle
  assert.ok(!keepPrevious(modelSays("reflechi"), "rapide")); // monter, oui
  assert.ok(keepPrevious({ mode: "rapide", reason: "x", by: "règles" }, "reflechi")); // « merci » : pas de descente vers Rapide
  assert.ok(!keepPrevious({ mode: "web", reason: "x", by: "règles" }, "reflechi")); // règle nette (actualité) : on suit
  assert.ok(!keepPrevious(modelSays("rapide"), null));
  assert.deepEqual(ROUTABLE_MODES.length, 6);
});

test("mémoire de travail et notes de lecture : sources, choix des lectures, notes, bloc", () => {
  assert.equal(sourceOf({ tool_name: "read_file", content: "F:\\dev\\x\\lib\\agent.ts (lignes 1-312 sur 312)\n    1  /**" }), "F:\\dev\\x\\lib\\agent.ts");
  assert.equal(sourceOf({ tool_name: "fetch_url", content: "# Titre\nhttps://exemple.fr/page\n\ntexte" }), "https://exemple.fr/page");
  assert.match(sourceOf({ tool_name: "web_search", content: "[1] Résultat" }), /^web_search : /);

  const big = "x".repeat(2000);
  const rows = [
    { id: 10, role: "user", status: "done", tool_name: null, content: "analyse" },
    { id: 11, role: "assistant", status: "done", tool_name: null, content: "" },
    ...[12, 13, 14, 15, 16].map((id) => ({ id, role: "tool", status: "done", tool_name: "read_file", content: big })),
    { id: 17, role: "tool", status: "noted", tool_name: "read_file", content: big },
    { id: 18, role: "tool", status: "done", tool_name: "read_file", content: "court" },
  ] as Pick<MessageRow, "id" | "role" | "status" | "tool_name" | "content">[];
  // Après la question, pas déjà notées, assez longues, sauf les 3 plus récentes
  assert.deepEqual(pickNotable(rows, 10, 3).map((r) => r.id), [12, 13]);
  assert.deepEqual(pickNotable(rows, 10, 0).map((r) => r.id), [12, 13, 14, 15, 16]);
  assert.deepEqual(pickNotable(rows, 14, 0).map((r) => r.id), [15, 16]);

  const notes = parseNotes("<think>…</think>Voici :\n### F:\\dev\\a.ts\n- rôle : boucle\n- ligne 12 : bug\n### F:\\dev\\b.ts\n- utilitaires\n### vide\n");
  assert.deepEqual(Object.keys(notes), ["F:\\dev\\a.ts", "F:\\dev\\b.ts"]);
  assert.match(notes["F:\\dev\\a.ts"], /ligne 12/);

  assert.equal(memoBlock({ work: "", files: {} }), "");
  const block = memoBlock({ work: "### Objectif\nanalyser", files: { "a.ts": "note a", "b.ts": "note b" } });
  assert.match(block, /Mémoire de travail/);
  assert.match(block, /### a\.ts\nnote a/);
  // Trop long : les notes les plus récentes sont gardées
  const tight = memoBlock({ work: "", files: { "vieux.ts": "v".repeat(500), "recent.ts": "r".repeat(500) } }, 700);
  assert.match(tight, /recent\.ts/);
  assert.doesNotMatch(tight, /vieux\.ts/);
});

test("mode Auto : repérage par l'éclaireur sur une analyse d'ensemble d'un dossier lié", () => {
  const r = ruleRoute("Analyse le code du projet et dis moi ce que t'en penses", { hasLinks: true });
  assert.equal(r?.mode, "code_plus");
  assert.equal(r?.scout, true);
  const small = ruleRoute("explique cette fonction", { hasLinks: true });
  assert.equal(small?.mode, "code_plus");
  assert.ok(!small?.scout); // question ciblée : pas de repérage
  assert.ok(!ruleRoute("analyse ce texte de loi")?.scout); // sans dossier lié : pas de repérage
});

test("profil matériel : modèles choisis selon la VRAM et la RAM", () => {
  const nv = (vramGb: number, ramGb: number) => chooseProfile({ gpu: "nvidia", gpuName: "RTX", vramGb, ramGb });

  // Cette machine : RTX 4070 Super 12 Go, 40 Go de RAM pour WSL
  const me = nv(12, 39.2);
  assert.equal(me.tier, "NVIDIA 12 Go");
  assert.equal(me.daily, "qwen3.5:9b");
  assert.equal(me.contextTokens, 32768);
  assert.deepEqual([me.modes.rapide, me.modes.polyvalent, me.modes.code, me.modes.web], Array(4).fill("qwen3.5:9b"));
  assert.equal(me.modes.reflechi, "gemma4:26b-a4b-it-qat");
  assert.equal(me.modes.code_plus, "qwen3.6:35b-a3b-coding");
  assert.equal(me.modes.deep, "qwen4:35b-a3b");
  assert.ok(!me.pack.includes("qwen3.5:4b")); // plus d'alternance 4B ↔ 9B
  assert.ok(me.pack.includes("embeddinggemma"));

  // Même carte, WSL laissé à 16 Go : pas de qwen4, et on le dit
  const lowRam = nv(12, 16);
  assert.equal(lowRam.deep, undefined);
  assert.ok(lowRam.notes.some((n) => n.key === "noDeep"));

  // 8 Go : 9B avec contexte réduit
  const eight = nv(8, 32);
  assert.equal(eight.daily, "qwen3.5:9b");
  assert.equal(eight.contextTokens, 16384);

  // 6 Go : 4B
  assert.equal(nv(6, 16).daily, "qwen3.5:4b");

  // 24 Go : le 26B tient entier → devient le modèle du quotidien
  const big = nv(24, 64);
  assert.equal(big.daily, "gemma4:26b-a4b-it-qat");
  assert.equal(big.modes.reflechi, "qwen3.8:27b"); // tient entier sur 24 Go
  assert.equal(big.modes.deep, "qwen4:35b-a3b");

  // 16 Go : Gemma 12B au quotidien, gpt-oss pour réfléchir
  const sixteen = nv(16, 32);
  assert.equal(sixteen.daily, "gemma4:12b-it-qat");
  assert.equal(sixteen.modes.reflechi, "gpt-oss:20b");

  // Machine minuscule : toujours au moins un modèle
  const tiny = chooseProfile({ gpu: "none", vramGb: 0, ramGb: 4 });
  assert.equal(tiny.daily, "qwen3.5:0.8b");
  assert.ok(tiny.pack.length >= 2);
  assert.equal(chooseProfile({ gpu: "apple", vramGb: 8, ramGb: 8 }).daily, "qwen3.5:4b");
  assert.equal(chooseProfile({ gpu: "none", vramGb: 0, ramGb: 8 }).daily, "qwen3.5:2b"); // PC sans GPU, 8 Go

  // Preset imposé par l'utilisateur
  const forced = chooseProfile({ gpu: "nvidia", vramGb: 12, ramGb: 40 }, "nvidia-8");
  assert.equal(forced.preset, "nvidia-8");
  assert.ok(forced.forced);
  assert.equal(forced.contextTokens, 16384); // calculé pour une carte de 8 Go
  assert.equal(forced.hardware.vramGb, 12); // la vraie machine reste affichée
  assert.equal(presetFor({ gpu: "nvidia", vramGb: 12, ramGb: 40 }).id, "nvidia-12");

  // Mac : mémoire unifiée, rien ne déborde
  const mac = (gb: number) => chooseProfile({ gpu: "apple", gpuName: "Apple M3 Pro", vramGb: gb, ramGb: gb });
  assert.equal(mac(16).daily, "qwen3.5:9b");
  assert.equal(mac(16).coder, undefined);
  assert.equal(mac(36).coder, "qwen3.6:35b-a3b-coding");
  assert.equal(mac(36).deep, undefined);
  assert.equal(mac(64).deep, "qwen4:35b-a3b");

  // Sans GPU : petit modèle, et on prévient
  const cpu = chooseProfile({ gpu: "none", vramGb: 0, ramGb: 32 });
  assert.equal(cpu.daily, "qwen3.5:4b");
  assert.ok(cpu.notes.some((n) => n.key === "cpu"));

  // Chaque modèle choisi existe dans le catalogue, et chaque palier affiche ses cartes
  for (const p of [me, eight, big, sixteen, tiny, mac(16), mac(24), mac(36), mac(64), cpu]) for (const id of p.pack) assert.ok(CATALOG.some((c) => c.id === id || `${c.id}:latest` === id), id);
  assert.ok(cardsFor({ gpu: "nvidia", vramGb: 16, ramGb: 32 }).cards.includes("RTX 5080"));
});

test("presets : chaque modèle cité existe au catalogue et a ses besoins mémoire", () => {
  for (const p of PRESETS) {
    for (const ids of Object.values(p.pick)) {
      for (const id of ids) {
        assert.ok(NEEDS[id], `${p.id} : besoins mémoire manquants pour ${id}`);
        assert.ok(CATALOG.some((c) => c.id === id), `${p.id} : ${id} absent du catalogue`);
      }
    }
    assert.ok(p.pick.daily.length > 0, `${p.id} : pas de modèle du quotidien`);
  }
});

test("i18n : mêmes clés en français et en anglais, variables remplacées", () => {
  assert.deepEqual(Object.keys(DICT.en).sort(), Object.keys(DICT.fr).sort());
  assert.equal(translate("en", "pack.download", { size: 42 }), "Download everything (42 GB)");
  assert.equal(translate("fr", "pack.download", { size: 42 }), "Tout télécharger (42 Go)");
  assert.equal(langFromNavigator("fr-FR"), "fr");
  assert.equal(langFromNavigator("en-US"), "en");
  assert.equal(langFromNavigator(undefined), "en");
});

test("fitFor : étiquette tient / déborde / lent / trop gros", () => {
  const me = { gpu: "nvidia" as const, vramGb: 12, ramGb: 40 };
  assert.equal(fitFor(me, "qwen3.5:9b"), "whole");
  assert.equal(fitFor(me, "gemma4:26b-a4b-it-qat"), "spill"); // MoE en VRAM + RAM
  assert.equal(fitFor(me, "qwen3.8:27b"), "slow"); // dense qui déborde
  assert.equal(fitFor({ ...me, ramGb: 16 }, "qwen4:35b-a3b"), "too-big");
  const mac16 = { gpu: "apple" as const, vramGb: 16, ramGb: 16 };
  assert.equal(fitFor(mac16, "qwen3.5:9b"), "whole");
  assert.equal(fitFor(mac16, "gpt-oss:20b"), "too-big"); // Mac : pas de débordement
  assert.equal(fitFor({ gpu: "none", vramGb: 0, ramGb: 8 }, "qwen3.5:2b"), "whole");
  assert.equal(fitFor(me, "inconnu:7b"), undefined);
  assert.equal(fitFor(me, "inconnu:7b", 4.7), "whole"); // estimation par la taille du fichier
  // Le profil choisi est cohérent : ses modèles ne sont jamais « trop gros »
  for (const hw of [me, mac16, { gpu: "none" as const, vramGb: 0, ramGb: 32 }]) {
    const p = chooseProfile(hw);
    for (const id of p.pack.filter((m) => m !== "embeddinggemma")) assert.notEqual(fitFor(hw, id), "too-big", `${id} sur ${hw.gpu}`);
  }
});

test("i18n : chaque mode et chaque modèle du catalogue a sa traduction anglaise", () => {
  for (const m of [AUTO_MODE, ...DEFAULT_MODES]) {
    assert.ok(m.labelEn.trim() && m.hintEn.trim(), `mode ${m.id} sans anglais`);
    assert.equal(modeLabel(m, "en"), m.labelEn);
    assert.equal(modeLabel(m, "fr"), m.label);
    assert.equal(modeHint(m, "en"), m.hintEn);
  }
  for (const c of CATALOG) {
    assert.ok(c.blurbEn.trim(), `modèle ${c.id} sans anglais`);
    assert.notEqual(c.blurbEn, c.blurb, `modèle ${c.id} : texte anglais identique au français`);
    assert.equal(modelBlurb(c, "en"), c.blurbEn);
    assert.equal(modelBlurb(c, "fr"), c.blurb);
  }
  // Ancien objet sans champ anglais (ex. réponse d'un serveur pas à jour) : repli sur le français
  assert.equal(modeLabel({ label: "Rapide" }, "en"), "Rapide");
});

test("i18n : statuts passagers reconnus dans les deux langues, langue de la requête", () => {
  for (const lang of ["fr", "en"] as const) {
    assert.ok(isTransientStatus(translate(lang, "status.compacting")));
    assert.ok(isTransientStatus(translate(lang, "status.loading", { model: "qwen3.5:9b" })));
    assert.ok(isTransientStatus(translate(lang, "status.auto", { mode: "Code", reason: "x" })));
    assert.ok(!isTransientStatus(translate(lang, "status.cutOff")));
  }
  assert.ok(!isTransientStatus(null));
  assert.equal(asLang("en"), "en");
  assert.equal(asLang("de"), "fr");
  assert.equal(asLang(undefined), "fr");
});

test("i18n : pluriels (fr : 0 et 1 au singulier, en : seulement 1), chaque .one a son .other", () => {
  for (const k of Object.keys(DICT.fr)) {
    if (k.endsWith(".one")) assert.ok(k.replace(/\.one$/, ".other") in DICT.fr, `${k} sans .other`);
  }
  assert.equal(translatePlural("fr", "common.files", 0), "0 fichier");
  assert.equal(translatePlural("fr", "common.files", 1), "1 fichier");
  assert.equal(translatePlural("fr", "common.files", 3), "3 fichiers");
  assert.equal(translatePlural("en", "common.files", 0), "0 files");
  assert.equal(translatePlural("en", "common.files", 1), "1 file");
  assert.equal(translatePlural("en", "thread.memories", 2), "2 memories");
});

test("rolesByModel : un modèle qui sert plusieurs rôles n'apparaît qu'une fois", () => {
  const me = chooseProfile({ gpu: "nvidia", vramGb: 12, ramGb: 40 });
  assert.deepEqual(rolesByModel(me).map((r) => r.roles.length), [1, 1, 1, 1]); // 4 modèles distincts
  const mac16 = chooseProfile({ gpu: "apple", vramGb: 16, ramGb: 16 });
  assert.deepEqual(rolesByModel(mac16), [
    { id: "qwen3.5:9b", roles: ["daily"] },
    { id: "gemma4:12b-it-qat", roles: ["reasoner", "coder", "deep"] },
  ]);
  const tiny = chooseProfile({ gpu: "none", vramGb: 0, ramGb: 4 });
  assert.deepEqual(rolesByModel(tiny), [{ id: "qwen3.5:0.8b", roles: ["daily", "reasoner", "coder", "deep"] }]);
  // Chaque preset a son nom anglais, sans « Go »
  for (const p of PRESETS) assert.ok(p.labelEn && !/ Go\b|Sans/.test(p.labelEn), p.id);
});
