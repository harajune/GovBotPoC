// data/faq_links.csv の取得の対象（go.jp、lg.jp）と data/extra_pages.csv のページを取得し、本文を data/pages.csv に書き出す。
import { createHash } from "node:crypto";
import robotsParser from "robots-parser";
import { readCsv, writeCsv } from "./csv.ts";
import { decodeHtml, extractHtml, extractPdf, isoDateInJapan } from "./extract.ts";
import { isGovUrl, normalizeUrl, type FaqLink } from "./faq.ts";

export type Page = {
  id: string;
  url: string;
  final_url: string;
  status: string;
  content_type: string;
  title: string;
  site: string;
  last_modified: string;
  body_updated_on: string;
  fetched_at: string;
  text: string;
};

// FAQ のリンク以外に取り込むページと、その分野。
export type ExtraPage = { url: string; category_id: string };

export const USER_AGENT = "Mozilla/5.0 (compatible; faq-link-fetcher/0.1)";
const MAX_REDIRECTS = 5;
const MAX_BYTES = 50 * 1024 * 1024;

type Options = {
  fetch?: typeof fetch;
  minIntervalMs?: number;
  hostConcurrency?: number;
  timeoutMs?: number;
  onPage?: (page: Page, done: number) => void;
};

export function fetchTargets(links: FaqLink[], extraPages: ExtraPage[]): string[] {
  return [...new Set([...links.filter((l) => l.fetch === "yes").map((l) => l.url), ...extraPages.map((p) => p.url)].map(normalizeUrl))];
}

export function pageId(url: string): string {
  return `page:${createHash("sha256").update(url).digest("hex").slice(0, 12)}`;
}

export async function fetchPages(urls: string[], options: Options = {}): Promise<Page[]> {
  const { fetch: http = fetch, minIntervalMs = 1000, hostConcurrency = 8, timeoutMs = 30_000 } = options;
  const gate = new HostGate();
  const robots = new Map<string, Promise<{ allowed: (url: string) => boolean; intervalMs: number }>>();

  // 同じホストへの要求は1つずつ、前の要求が終わってから間隔をあけて送る。
  function request(url: string, init: RequestInit = {}): Promise<{ res: Response; body: Uint8Array }> {
    const host = new URL(url).host;
    return gate.run(host, async () => {
      const res = await http(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": USER_AGENT, "accept-language": "ja", accept: "text/html,application/pdf;q=0.9,*/*;q=0.5" },
        ...init,
      });
      if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("too large");
      return { res, body: new Uint8Array(await res.arrayBuffer()) };
    }, async () => (await robotsFor(url)).intervalMs);
  }

  // robots.txt が 4xx なら全て許可、取得できなければ全て不許可とする（RFC 9309）。
  function robotsFor(url: string) {
    const origin = new URL(url).origin;
    let entry = robots.get(origin);
    if (!entry) {
      entry = gate
        .run(new URL(url).host, async () => {
          try {
            const res = await http(`${origin}/robots.txt`, { signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": USER_AGENT } });
            return { status: res.status, text: res.ok ? await res.text() : "" };
          } catch {
            return { status: 0, text: "" };
          }
        }, async () => minIntervalMs)
        .then(({ status, text }) => {
          if (status >= 400 && status < 500) return { allowed: () => true, intervalMs: minIntervalMs };
          if (status < 200 || status >= 300) return { allowed: () => false, intervalMs: minIntervalMs };
          const parsed = robotsParser(`${origin}/robots.txt`, text);
          const delay = (parsed.getCrawlDelay(USER_AGENT) ?? 0) * 1000;
          return { allowed: (u: string) => parsed.isAllowed(u, USER_AGENT) !== false, intervalMs: Math.max(minIntervalMs, delay) };
        });
      robots.set(origin, entry);
    }
    return entry;
  }

  async function fetchPage(url: string): Promise<Page> {
    const page: Page = { id: pageId(url), url, final_url: url, status: "", content_type: "", title: "", site: "", last_modified: "", body_updated_on: "", fetched_at: new Date().toISOString(), text: "" };
    try {
      let current = url;
      for (let hop = 0; ; hop++) {
        if (hop > MAX_REDIRECTS) return { ...page, status: "too_many_redirects" };
        if (!isGovUrl(current)) return { ...page, final_url: current, status: "not_gov" };
        if (!(await robotsFor(current)).allowed(current)) return { ...page, final_url: current, status: "robots" };
        const { res, body } = await request(current);
        page.final_url = current;
        const location = res.headers.get("location");
        if (res.status >= 300 && res.status < 400 && location) {
          current = new URL(location, current).href;
          continue;
        }
        if (!res.ok) return { ...page, status: `http_${res.status}` };
        page.last_modified = staticLastModified(res.headers);
        const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        if (type === "application/pdf" || (!type && current.toLowerCase().endsWith(".pdf"))) {
          const pdf = await extractPdf(body);
          return withText({ ...page, content_type: "pdf", title: pdf.title, body_updated_on: pdf.updatedOn ?? "" }, pdf.text);
        }
        if (type === "text/html" || type === "application/xhtml+xml") {
          const html = await extractHtml(decodeHtml(body, res.headers.get("content-type")), current);
          return withText({ ...page, content_type: "html", title: html.title, site: html.site, body_updated_on: html.updatedOn ?? "" }, html.text);
        }
        return { ...page, status: `unsupported:${type || "unknown"}` };
      }
    } catch (error) {
      return { ...page, status: `error:${error instanceof Error ? error.message : String(error)}` };
    }
  }

  const byHost = Map.groupBy([...new Set(urls)], (url) => new URL(url).host);
  const queue = [...byHost.values()];
  const pages: Page[] = [];
  await Promise.all(
    Array.from({ length: hostConcurrency }, async () => {
      for (let hostUrls = queue.shift(); hostUrls; hostUrls = queue.shift()) {
        for (const url of hostUrls) {
          const page = await fetchPage(url);
          pages.push(page);
          options.onPage?.(page, pages.length);
        }
      }
    }),
  );
  return pages.sort((a, b) => urls.indexOf(a.url) - urls.indexOf(b.url));
}

function withText(page: Page, text: string): Page {
  return { ...page, text, status: text ? "ok" : "empty" };
}

// 要求のたびに作られる（Date とほぼ同じ）Last-Modified は、ページの更新日ではないので使わない。
function staticLastModified(headers: Headers): string {
  const lastModified = Date.parse(headers.get("last-modified") ?? "");
  if (Number.isNaN(lastModified)) return "";
  const date = Date.parse(headers.get("date") ?? "");
  if (!Number.isNaN(date) && Math.abs(date - lastModified) < 60_000) return "";
  return isoDateInJapan(new Date(lastModified));
}

class HostGate {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(host: string, task: () => Promise<T>, intervalMs: () => Promise<number>): Promise<T> {
    const result = (this.tails.get(host) ?? Promise.resolve()).then(task);
    const pause = async () => {
      const ms = await intervalMs();
      await new Promise((resolve) => setTimeout(resolve, ms));
    };
    this.tails.set(host, result.then(pause, pause));
    return result;
  }
}

if (import.meta.main) {
  const [dataDir = "data"] = process.argv.slice(2);
  const urls = fetchTargets(readCsv<FaqLink>(`${dataDir}/faq_links.csv`), readCsv<ExtraPage>(`${dataDir}/extra_pages.csv`));
  const started = Date.now();
  const pages = await fetchPages(urls, {
    onPage: (page, done) => {
      if (done % 25 === 0 || done === urls.length) console.log(`${done}/${urls.length} ${Math.round((Date.now() - started) / 1000)}秒 ${page.status} ${page.url}`);
    },
  });
  writeCsv<Page>(`${dataDir}/pages.csv`, ["id", "url", "final_url", "status", "content_type", "title", "site", "last_modified", "body_updated_on", "fetched_at", "text"], pages);
  const count = Map.groupBy(pages, (p) => p.status.split(":")[0]);
  console.log([...count].map(([status, ps]) => `${status} ${ps.length}`).join("、"));
}
