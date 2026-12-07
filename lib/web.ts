/**
 * Web search without an extra service: DuckDuckGo (HTML, then the lite version as a fallback),
 * or your SearXNG if SEARXNG_URL is set. Page reading with Readability, anti-SSRF guard.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { config } from "./config";
import { getSetting } from "./db";

/** Search region and page language follow the interface language (French → French results; otherwise no region). */
function searchLang() {
  const fr = getSetting<string | null>("uiLang", null) === "fr";
  return { kl: fr ? "fr-fr" : "wt-wt", accept: fr ? "fr,en;q=0.8" : "en,fr;q=0.8" };
}

export type SearchResult = { title: string; url: string; snippet: string; date?: string };

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** DuckDuckGo links go through //duckduckgo.com/l/?uddg=<url>. Pure, tested. */
export function decodeDdgHref(href: string): string | null {
  try {
    const u = new URL(href, "https://duckduckgo.com");
    if (u.hostname.endsWith("duckduckgo.com") && u.pathname === "/l/") {
      const target = u.searchParams.get("uddg");
      return target && /^https?:\/\//.test(target) ? target : null;
    }
    if (u.hostname.endsWith("duckduckgo.com")) return null; // ads and internal links
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** html.duckduckgo.com page. Pure, tested. */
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

/** lite.duckduckgo.com page (table). Pure, tested. */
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
 * DuckDuckGo's anti-bot page (202 response, "anomaly"): it shows up after just a few requests
 * close together. Pure, tested.
 */
export const isDdgChallenge = (html: string) => /anomaly-modal|bots use DuckDuckGo|challenge-form/i.test(html);

const DDG_BLOCKED = "DuckDuckGo is blocking automated searches (anti-bot page). Try again later, or check that the SearXNG of the compose is running.";

async function ddg(query: string): Promise<SearchResult[]> {
  const body = new URLSearchParams({ q: query, kl: searchLang().kl });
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
    /* try the lite version */
  }
  const r = await fetch("https://lite.duckduckgo.com/lite/", { method: "POST", body, headers, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`DuckDuckGo ${r.status}`);
  const html = await r.text();
  const results = parseDdgLite(html);
  // Nothing and an anti-bot page: it's a block, not a lack of results
  if (!results.length && (blocked || isDdgChallenge(html))) throw new Error(DDG_BLOCKED);
  return results;
}

async function searxng(query: string): Promise<SearchResult[]> {
  const url = new URL(`${config.searxngUrl}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`SearXNG ${r.status} (is the json format enabled?)`);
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

// ── Page reading ─────────────────────────────────────────────────────────────

/** Private, local or reserved IP. Pure, tested. */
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

/** Refuses anything that isn't a public http(s) URL (local Ollama and home network included). */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http(s) URLs are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host.includes(".") && isIP(host) === 0) throw new Error("Internal host refused");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("Private or local address refused");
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
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5", "Accept-Language": searchLang().accept },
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
  if (/pdf|image|video|audio|octet-stream|zip/i.test(type)) throw new Error(`Unreadable content (${type.split(";")[0]})`);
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
