/**
 * Recherche web sans service supplémentaire : DuckDuckGo (HTML, puis version lite en secours),
 * ou ton SearXNG si SEARXNG_URL est défini. Lecture de pages par Readability, garde anti-SSRF.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { config } from "./config";

export type SearchResult = { title: string; url: string; snippet: string; date?: string };

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Les liens de DuckDuckGo passent par //duckduckgo.com/l/?uddg=<url>. Pur, testé. */
export function decodeDdgHref(href: string): string | null {
  try {
    const u = new URL(href, "https://duckduckgo.com");
    if (u.hostname.endsWith("duckduckgo.com") && u.pathname === "/l/") {
      const target = u.searchParams.get("uddg");
      return target && /^https?:\/\//.test(target) ? target : null;
    }
    if (u.hostname.endsWith("duckduckgo.com")) return null; // pubs et liens internes
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Page html.duckduckgo.com. Pure, testée. */
export function parseDdgHtml(html: string): SearchResult[] {
  const { document } = parseHTML(html);
  const out: SearchResult[] = [];
  for (const el of document.querySelectorAll(".result")) {
    if (el.classList.contains("result--ad")) continue;
    const a = el.querySelector("a.result__a");
    const url = a ? decodeDdgHref(a.getAttribute("href") ?? "") : null;
    if (!a || !url) continue;
    out.push({ title: clean(a.textContent), url, snippet: clean(el.querySelector(".result__snippet")?.textContent).slice(0, 400) });
  }
  return out;
}

/** Page lite.duckduckgo.com (tableau). Pure, testée. */
export function parseDdgLite(html: string): SearchResult[] {
  const { document } = parseHTML(html);
  const out: SearchResult[] = [];
  const links = [...document.querySelectorAll("a.result-link")];
  const snippets = [...document.querySelectorAll("td.result-snippet")];
  links.forEach((a, i) => {
    const url = decodeDdgHref(a.getAttribute("href") ?? "");
    if (url) out.push({ title: clean(a.textContent), url, snippet: clean(snippets[i]?.textContent).slice(0, 400) });
  });
  return out;
}

/**
 * Page anti-robot de DuckDuckGo (réponse 202, « anomaly ») : elle arrive dès quelques requêtes
 * rapprochées. Pure, testée.
 */
export const isDdgChallenge = (html: string) => /anomaly-modal|bots use DuckDuckGo|challenge-form/i.test(html);

const DDG_BLOCKED = "DuckDuckGo bloque les recherches automatiques (page anti-robot). Réessaie plus tard, ou vérifie que le SearXNG du compose tourne.";

async function ddg(query: string): Promise<SearchResult[]> {
  const body = new URLSearchParams({ q: query, kl: "fr-fr" });
  const headers = { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", Accept: "text/html" };
  let blocked = false;
  try {
    const r = await fetch("https://html.duckduckgo.com/html/", { method: "POST", body, headers, signal: AbortSignal.timeout(15_000) });
    if (r.ok) {
      const html = await r.text();
      blocked = isDdgChallenge(html);
      const results = parseDdgHtml(html);
      if (results.length) return results;
    }
  } catch {
    /* on tente la version lite */
  }
  const r = await fetch("https://lite.duckduckgo.com/lite/", { method: "POST", body, headers, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`DuckDuckGo ${r.status}`);
  const html = await r.text();
  const results = parseDdgLite(html);
  // Rien et une page anti-robot : c'est un blocage, pas une absence de résultats
  if (!results.length && (blocked || isDdgChallenge(html))) throw new Error(DDG_BLOCKED);
  return results;
}

async function searxng(query: string): Promise<SearchResult[]> {
  const url = new URL(`${config.searxngUrl}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`SearXNG ${r.status} (format json activé ?)`);
  const data = (await r.json()) as { results?: Array<{ title?: string; url?: string; content?: string; publishedDate?: string }> };
  return (data.results ?? [])
    .filter((x) => x.url)
    .map((x) => ({ title: clean(x.title) || x.url!, url: x.url!, snippet: clean(x.content).slice(0, 400), date: x.publishedDate ?? undefined }));
}

export async function webSearch(query: string, max = 6): Promise<{ results: SearchResult[]; engine: string }> {
  let results: SearchResult[] = [];
  let engine = "duckduckgo";
  if (config.searxngUrl) {
    try {
      results = await searxng(query);
      engine = "searxng";
    } catch (err) {
      console.warn("[atelier] SearXNG indisponible, repli DuckDuckGo :", (err as Error).message);
    }
  }
  if (!results.length) results = await ddg(query);
  const seen = new Set<string>();
  return {
    engine,
    results: results.filter((r) => !seen.has(r.url) && seen.add(r.url)).slice(0, max),
  };
}

// ── Lecture de pages ─────────────────────────────────────────────────────────

/** IP privée, locale ou réservée. Pure, testée. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 10 || a === 127 || a === 0 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

/** Refuse tout ce qui n'est pas une URL http(s) publique (Ollama local et réseau domestique compris). */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("URL invalide");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Seules les URL http(s) sont autorisées");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host.includes(".") && isIP(host) === 0) throw new Error("Hôte interne refusé");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("Adresse privée ou locale refusée");
  return u;
}

export type FetchedPage = { url: string; title: string; text: string; truncated: boolean };

export async function fetchPage(raw: string, maxChars = 14_000): Promise<FetchedPage> {
  let url = await assertPublicUrl(raw);
  let res: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5", "Accept-Language": "fr,en;q=0.8" },
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      url = await assertPublicUrl(new URL(loc, url).toString());
      continue;
    }
    break;
  }
  if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? "?"}`);
  const type = res.headers.get("content-type") ?? "";
  if (/pdf|image|video|audio|octet-stream|zip/i.test(type)) throw new Error(`Contenu non lisible (${type.split(";")[0]})`);
  const body = (await res.text()).slice(0, 3_000_000);

  let title = url.hostname;
  let text: string;
  if (/html|xml/i.test(type) || /^\s*</.test(body)) {
    const { document } = parseHTML(body);
    title = clean(document.querySelector("title")?.textContent) || title;
    const article = new Readability(document as unknown as Document).parse();
    text = article?.textContent ?? document.body?.textContent ?? "";
    if (article?.title) title = clean(article.title);
  } else {
    text = body;
  }
  text = text.replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
  return { url: url.toString(), title, text: text.slice(0, maxChars), truncated: text.length > maxChars };
}
